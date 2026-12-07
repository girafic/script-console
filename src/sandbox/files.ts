/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// Other files, through Penpot's management API (penpotMgmt, Penpot 2.20+,
// for a global plugin): list them, open one, run a script in several.

import type { PenpotMgmt, Project } from "@penpot/plugin-types";
import type { FileInfo, FileRef, LogEntry, PluginToUi, RunError, SNode, Workspace } from "../protocol";
import type { RunOutcome, ScriptRunner } from "./runner";

/** Penpot's management API, or null where Penpot gives the plugin none. */
export function management(): PenpotMgmt | null {
  return typeof penpotMgmt === "undefined" || !penpotMgmt ? null : penpotMgmt;
}

/** Where Penpot is: the open file, or none (the dashboard). */
export function currentWorkspace(): Workspace | undefined {
  try {
    const w = management()?.workspace;
    return w ? { status: w.status, fileId: w.fileId, fileName: w.fileName } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Every file of every team, newest first. Without the manage:teams
 * permission Penpot lists no teams: then the current team's files.
 */
export async function listFiles(): Promise<FileInfo[]> {
  const mgmt = management();
  if (!mgmt) throw new Error("Listing files needs penpotMgmt: Penpot 2.20 or later, with Script Console installed as a global plugin, which Penpot allows for now only from localhost or penpot.app.");
  let groups: [string, Project[]][];
  try {
    const teams = await mgmt.listTeams();
    groups = await Promise.all(teams.map(async (t) => [t.name, await t.listProjects()] as [string, Project[]]));
  } catch {
    groups = [["", await mgmt.listProjects()]];
  }
  const lists = await Promise.all(
    groups.flatMap(([team, projects]) =>
      projects.map(async (project) =>
        (await project.listFiles()).map(
          (f): FileInfo => ({
            id: f.id,
            teamId: f.teamId,
            name: f.name,
            project: project.name,
            projectId: project.id,
            team,
            modified: f.modifiedAt,
          }),
        ),
      ),
    ),
  );
  return lists.flat().sort((a, b) => String(b.modified).localeCompare(String(a.modified)));
}

/** Opens a file and resolves once its workspace and page are ready. */
export async function openFile(file: { id: string; teamId: string }): Promise<void> {
  const mgmt = management();
  if (!mgmt) throw new Error("Opening other files needs penpotMgmt: Penpot 2.20 or later, with Script Console installed as a global plugin, which Penpot allows for now only from localhost or penpot.app.");
  if (mgmt.workspace.fileId === file.id && mgmt.workspace.status === "ready") return;
  await mgmt.openFile(file.id, { teamId: file.teamId });
}

const text = (v: string): SNode => ({ t: "prim", v });
const line = (level: LogEntry["level"], depth: number, ...parts: SNode[]): LogEntry => ({ level, method: level, depth, parts });

/** What one file's run gave: its result, or its error with the line. */
function outcomeNode(outcome: RunOutcome): SNode {
  if (outcome.ok) return outcome.result ?? { t: "undef" };
  const e = outcome.error;
  return { t: "err", name: e?.name ?? "Error", message: `${e?.message ?? "failed"}${e?.line ? ` (line ${e.line})` : ""}` };
}

export interface Batch {
  runId: number;
  stopped: boolean;
}

/**
 * Runs a script in each file in turn: opens it, runs, waits until Penpot
 * has saved, goes on; at the end it opens the file it started in again.
 * The output has a heading per file, its console lines and its result;
 * the result is all results by file name.
 */
export async function runOnFiles(
  runner: ScriptRunner,
  send: (message: PluginToUi) => void,
  batch: Batch,
  code: string,
  files: FileRef[],
  limitMs: number | null,
  params: Record<string, unknown>,
): Promise<RunOutcome> {
  const started = Date.now();
  const log: LogEntry[] = [];
  const warnings: string[] = [];
  const results: [string, SNode][] = [];
  const failed: string[] = [];
  let firstError: RunError | undefined;
  const say = (entry: LogEntry) => {
    log.push(entry);
    send({ type: "run-log", runId: batch.runId, entries: [entry] });
  };
  const mgmt = management();
  if (!mgmt) {
    return {
      ok: false,
      log,
      warnings,
      ms: 0,
      error: { name: "Error", message: "Running a script in other files needs penpotMgmt: Penpot 2.20 or later, with Script Console installed as a global plugin, which Penpot allows for now only from localhost or penpot.app." },
    };
  }
  const start = { id: mgmt.workspace.fileId, teamId: mgmt.workspace.teamId };
  let done = 0;
  for (const [i, file] of files.entries()) {
    if (batch.stopped) break;
    say(line("info", 0, text(`${i + 1}/${files.length} · ${file.name}`)));
    try {
      await openFile(file);
    } catch (e) {
      const message = `Could not open it: ${e instanceof Error ? e.message : String(e)}`;
      say(line("error", 1, text(message)));
      results.push([file.name, { t: "err", name: "Error", message }]);
      failed.push(file.name);
      continue;
    }
    if (batch.stopped) break;
    const outcome = await runner.run(code, batch.runId, limitMs, params, false);
    // Its console lines went to the panel while it ran; keep them in order.
    log.push(...outcome.log.map((entry) => ({ ...entry, depth: entry.depth + 1 })));
    warnings.push(...outcome.warnings.map((w) => `${file.name}: ${w}`));
    if (runner.canWaitForSave()) {
      const saved = await runner.waitForSave();
      if (!saved.saved) warnings.push(`${file.name}: not saved (${saved.code}${saved.message ? `: ${saved.message}` : ""}).`);
    }
    const node = outcomeNode(outcome);
    say(line(outcome.ok ? "log" : "error", 1, text("→"), node));
    results.push([file.name, node]);
    done++;
    if (!outcome.ok) {
      failed.push(file.name);
      if (outcome.error?.name === "Stopped") {
        batch.stopped = true;
        break;
      }
      firstError ??= { ...outcome.error!, message: `${file.name}: ${outcome.error!.message}` };
    }
  }
  // Back to the file it started in; from the dashboard, it stays in the last one.
  if (start.id && start.teamId) {
    try {
      await openFile({ id: start.id, teamId: start.teamId });
    } catch (e) {
      warnings.push(`Could not open the file it started in again: ${e instanceof Error ? e.message : String(e)}`);
    }
  } else if (done > 0) {
    warnings.push("It started in the dashboard, so the last file stays open.");
  }
  const ms = Date.now() - started;
  const result: SNode = { t: "obj", cls: "Files", entries: results };
  if (batch.stopped) {
    return { ok: false, log, warnings, ms, result, error: { name: "Stopped", message: `Stopped after ${done} of ${files.length} files.` } };
  }
  if (failed.length > 0) {
    const error: RunError = firstError ?? { name: "Error", message: "" };
    return {
      ok: false,
      log,
      warnings,
      ms,
      result,
      error: { ...error, message: `Failed in ${failed.length} of ${files.length} files (${failed.join(", ")}). ${error.message}`.trim() },
    };
  }
  return { ok: true, log, warnings, ms, result };
}
