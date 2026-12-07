/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// The sandbox: it has `penpot`, no DOM. Scripts run here; the UI iframe
// (main.tsx) only edits them and shows what comes back.

import type { PluginToUi, UiToPlugin } from "./protocol";
import { currentWorkspace, listFiles, openFile, runOnFiles, type Batch } from "./sandbox/files";
import { ScriptRunner } from "./sandbox/runner";
import {
  deleteScript,
  importScripts,
  loadDraft,
  loadScripts,
  loadVersions,
  loadWindowSize,
  saveDraft,
  saveWindowSize,
  saveScript,
  storageAvailable,
} from "./sandbox/scripts-store";
import { deleteFileScript, loadFileScripts, saveFileScript } from "./sandbox/file-scripts";

function send(message: PluginToUi): void {
  // Throw when Penpot cannot clone it (a shape sent to a worker, say), so
  // the script gets an error instead of silence.
  penpot.ui.sendMessage(message, true);
}

const runner = new ScriptRunner(send);

// Open at the size the user left the window at last time.
const windowSize = loadWindowSize() ?? { width: 640, height: 760 };
penpot.ui.open("Script Console", `?theme=${penpot.theme}`, windowSize);

penpot.on("themechange", (theme) => {
  send({ type: "theme", content: theme });
});

// The layers selected lately, for $0 … $4.
penpot.on("selectionchange", (ids) => runner.noteSelection((ids as string[] | undefined) ?? []));

// Penpot 2.20 and later; an older Penpot does not know these events.
listen(() =>
  // The server refused changes and Penpot undid them: say so in the panel.
  penpot.on("contentrollback", (undone) =>
    send({ type: "rollback", files: undone.fileIds.length, pages: undone.pageIds.length, shapes: undone.shapeIds.length }),
  ),
);
// As a global plugin, Script Console stays open when the user goes to the
// dashboard or another file: the file's scripts and the recent layers change.
listen(() =>
  penpot.on("workspacechange", (workspace) => {
    runner.forgetSelection();
    send({ type: "workspace", workspace: { status: workspace.status, fileId: workspace.fileId, fileName: workspace.fileName } });
    if (workspace.status !== "loading") send({ type: "file-scripts", scripts: safeFileScripts() });
  }),
);

// One script at a time: a second Run waits for the first to finish.
let queue: Promise<void> = Promise.resolve();
/** A script running in several files: Stop ends the whole round. */
let batch: Batch | null = null;

penpot.ui.onMessage<UiToPlugin>((msg) => {
  switch (msg?.type) {
    case "ready":
      send({
        type: "init",
        theme: penpot.theme,
        scripts: loadScripts(),
        fileScripts: safeFileScripts(),
        draft: loadDraft(),
        storageAvailable: storageAvailable(),
        windowSize: penpot.ui.size ?? windowSize,
        workspace: currentWorkspace(),
      });
      break;
    case "run": {
      const { runId, code, limitMs, params, changes, files } = msg;
      queue = queue.then(async () => {
        let outcome;
        if (files && files.length > 0) {
          batch = { runId, stopped: false };
          outcome = await runOnFiles(runner, send, batch, code, files, limitMs ?? null, params ?? {});
          batch = null;
        } else {
          outcome = await runner.run(code, runId, limitMs ?? null, params ?? {}, changes === true);
        }
        // Penpot 2.20+ tells when the changes are saved; the next run waits for that.
        const saving = runner.canWaitForSave();
        try {
          send({ type: "run-result", runId, ...outcome, saving });
        } catch (e) {
          // Should not happen, everything is serialized; but never leave the UI waiting.
          send({
            type: "run-result",
            runId,
            ok: false,
            log: [],
            ms: outcome.ms,
            warnings: outcome.warnings,
            error: { name: "Internal error", message: `Could not send the result: ${String(e)}` },
            saving,
          });
        }
        if (saving) send({ type: "run-saved", runId, ...(await runner.waitForSave()) });
      });
      break;
    }
    case "stop":
      if (batch?.runId === msg.runId) batch.stopped = true;
      runner.stop(msg.runId);
      break;
    case "script-versions-load":
      send({ type: "script-versions", id: msg.id, versions: loadVersions(msg.id) });
      break;
    case "files-load":
      listFiles().then(
        (files) => send({ type: "files", files }),
        (e) => send({ type: "files", files: [], error: errorText(e) }),
      );
      break;
    case "open-file":
      openFile({ id: msg.fileId, teamId: msg.teamId }).catch((e) => send({ type: "flash", text: `Could not open the file: ${errorText(e)}` }));
      break;
    case "worker-event": {
      const { type: _type, workerId, ...event } = msg;
      runner.workerEvent(workerId, event as never);
      break;
    }
    case "fetch-result":
      runner.fetchResult(msg);
      break;
    case "input-value":
      runner.inputValue(msg.runId, msg.inputId, msg.value);
      break;
    case "input-close":
      runner.inputClosed(msg.runId, msg.inputId);
      break;
    case "answer":
      runner.answer(msg.runId, msg.askId, msg.value);
      break;
    case "scripts-import":
      send({ type: "scripts", scripts: importScripts(msg.scripts) });
      break;
    case "resize":
      penpot.ui.resize(msg.width, msg.height);
      break;
    case "window-resized": {
      const size = penpot.ui.size;
      if (size) {
        saveWindowSize(size);
        send({ type: "window-size", width: size.width, height: size.height });
      }
      break;
    }
    case "storage-reset":
      runner.resetStorage();
      break;
    case "scripts-save":
      send({ type: "scripts", scripts: saveScript(msg.script) });
      break;
    case "scripts-delete":
      send({ type: "scripts", scripts: deleteScript(msg.id) });
      break;
    case "file-scripts-load":
      send({ type: "file-scripts", scripts: safeFileScripts() });
      break;
    case "file-scripts-save":
      try {
        const { saved, scripts } = saveFileScript(msg.script);
        send({ type: "file-scripts", scripts, saved });
      } catch (e) {
        send({ type: "file-scripts", scripts: safeFileScripts(), error: errorText(e) });
      }
      break;
    case "file-scripts-delete":
      try {
        send({ type: "file-scripts", scripts: deleteFileScript(msg.id) });
      } catch (e) {
        send({ type: "file-scripts", scripts: safeFileScripts(), error: errorText(e) });
      }
      break;
    case "draft-save":
      saveDraft(msg.draft);
      break;
    case "select":
      void selectLayers(msg.ids, msg.pageId);
      break;
  }
});

/** Registers a listener for an event this Penpot may not have. */
function listen(register: () => unknown): void {
  try {
    register();
  } catch {
    // An older Penpot: nothing to listen to.
  }
}

/** The file's scripts, or none when the file cannot be read. */
function safeFileScripts() {
  try {
    return loadFileScripts();
  } catch {
    return [];
  }
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Selects layers from a change report: opens their page if needed, zooms to them. */
async function selectLayers(ids: string[], pageId?: string) {
  try {
    if (pageId && penpot.currentPage?.id !== pageId) {
      const page = penpot.currentFile?.pages.find((p) => p.id === pageId);
      if (page) await penpot.openPage(page);
    }
    const page = penpot.currentPage;
    const shapes = ids.map((id) => page?.getShapeById(id)).filter((s): s is NonNullable<typeof s> => !!s);
    if (shapes.length === 0) return;
    penpot.selection = shapes;
    penpot.viewport.zoomIntoView(shapes);
  } catch {
    // The layers may be gone by now.
  }
}
