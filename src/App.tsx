/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OutputPanel, type RunView, type SliderInput } from "./components/OutputPanel";
import { ReferenceView, type ReferenceTarget } from "./components/ReferenceView";
import { Splitter } from "./components/Splitter";
import { ConfirmDialog, type ConfirmRequest } from "./components/ConfirmDialog";
import { ParamsBar } from "./components/ParamsBar";
import { QuickRun, type QuickItem } from "./components/QuickRun";
import { HistoryDialog, timeOf, type HistoryEntry } from "./components/HistoryDialog";
import { SettingsDialog } from "./components/SettingsDialog";
import { Sidebar } from "./components/Sidebar";
import { Toolbar } from "./components/Toolbar";
import { CodeEditor, type CodeEditorHandle, type CodePart, type InlineValue } from "./editor/CodeEditor";
import { instrument, originalColumn, timeLimitMs, type Insertion } from "./editor/instrument";
import { findParams, valuesForRun, type ParamSpec, type ParamValue } from "./editor/params";
import { lineScript } from "./editor/repl";
import {
  compile,
  compilePart,
  editorLine,
  onOpenDefinition,
  parsesAsTypeScript,
  REFERENCE_DOCS,
  syntaxProblems,
  type Compiled,
} from "./editor/monaco";
import { EXAMPLES, NEW_SCRIPT } from "./examples";
import type { Ask, Draft, FileInfo, FileRef, Lang, LogEntry, PluginToUi, Script, ScriptVersion, UiToPlugin, Workspace } from "./protocol";
import { FilesDialog } from "./components/FilesDialog";
import { CommunityDialog } from "./components/CommunityDialog";
import { VersionsDialog } from "./components/VersionsDialog";
import { loadFavourites, moveFavourite, saveFavourites, shiftFavourite, toggleFavourite } from "./ui/favourites";
import { copyText } from "./ui/clipboard";
import { AGENT_INSTRUCTIONS } from "./ui/agent-instructions";
import { fetchScripts, LONG_LINK, readShareLink, shareLink, toMarkdown } from "./ui/share";
import { describeScript } from "./ui/describe";
import { WorkerHost } from "./ui/worker-host";
import { download, fileName, readFiles, scriptDownload, zipScripts } from "./ui/files";
import { clamp, editorOptions, loadSettings, modelOptions, saveSettings, WINDOW_SIZES, type Settings } from "./ui/settings";
import { inline, toJson } from "./ui/snode";

function send(message: UiToPlugin) {
  parent.postMessage(message, "*");
}

/** What the editor holds, and what it held when last loaded or saved. */
interface Doc {
  sourceId: string | null;
  name: string;
  lang: Lang;
  code: string;
}

const EMPTY: Doc = { sourceId: null, name: "", lang: "js", code: NEW_SCRIPT };

/** The value of the picker entry for a new, unsaved script. */
const NEW_ID = "__new";
/** Ids of scripts kept in the open file (see sandbox/file-scripts.ts). */
const FILE_PREFIX = "file:";

/** One console line as plain text: strings as they are, values as a console shows them. */
function lineText(entry: LogEntry): string {
  return entry.parts
    .map((p) => (p.t === "prim" && typeof p.v === "string" ? p.v : inline(p, 60)))
    .join(" ")
    .replace(/\s*\n\s*/g, " ⏎ ");
}

const LEVEL_RANK = { debug: 0, log: 1, info: 1, warn: 2, error: 3 } as const;

/** Console lines → the values shown after the editor lines that wrote them. */
function inlineValues(log: LogEntry[], compiled: Compiled): InlineValue[] {
  const byLine = new Map<number, LogEntry[]>();
  for (const entry of log) {
    if (entry.line === undefined) continue;
    const line = editorLine(compiled, entry.line).line;
    const list = byLine.get(line) ?? [];
    list.push(entry);
    byLine.set(line, list);
  }
  return [...byLine].map(([line, entries]) => {
    const last = entries[entries.length - 1];
    let text = lineText(last);
    if (text.length > 80) text = `${text.slice(0, 79)}…`;
    if (entries.length > 1) text = `×${entries.length}  ${text}`;
    const level = entries.reduce((worst, e) => (LEVEL_RANK[e.level] > LEVEL_RANK[worst] ? e.level : worst), last.level);
    const shown = entries.slice(-20).map(lineText);
    const hover = [
      entries.length > 20 ? `Last 20 of ${entries.length}:` : "",
      "```",
      ...shown.map((t) => (t.length > 200 ? `${t.slice(0, 199)}…` : t)),
      "```",
    ]
      .filter(Boolean)
      .join("\n");
    return { line, text, hover, level };
  });
}

/** What a failed save means, by the code Penpot's waitForSave rejects with. */
function notSavedText(code: string | undefined, message: string | undefined): string {
  switch (code) {
    case "rolled-back":
      return "Penpot's server refused these changes, and Penpot undid them.";
    case "save-timeout":
      return "Penpot has not saved these changes within 30 s. It may still save them: watch its save indicator.";
    case "save-retrying":
      return "An earlier save failed and Penpot keeps trying: these changes are not saved yet.";
    default:
      return `Penpot could not save these changes (${code ?? "save-failed"}${message ? `: ${message}` : ""}).`;
  }
}

export default function App() {
  const [theme, setTheme] = useState(() => new URLSearchParams(location.search).get("theme") ?? "light");
  const [scripts, setScripts] = useState<Script[]>([]);
  /** Scripts kept in the open file (ids start with "file:"). */
  const [fileScripts, setFileScripts] = useState<Script[]>([]);
  const [doc, setDoc] = useState<Doc>(EMPTY);
  const [baseline, setBaseline] = useState<Doc>(EMPTY);
  const [ready, setReady] = useState(false);
  const [connected, setConnected] = useState(false);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [startedAt, setStartedAt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [live, setLive] = useState<LogEntry[]>([]);
  const [phase, setPhase] = useState<"layout" | "script" | "listening">("script");
  const [ask, setAsk] = useState<Ask | null>(null);
  const [sliders, setSliders] = useState<SliderInput[]>([]);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [menuOpen, setMenuOpen] = useState(() => loadSettings().menuDocked);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** ⌘K: Run a script. */
  const [quickOpen, setQuickOpen] = useState(false);
  /** ⌘K: scripts to run. ⌘P: files to open (with Penpot 2.20+, else scripts too). */
  const [quickMode, setQuickMode] = useState<"scripts" | "files">("scripts");
  /** Every file of the user's teams (penpotMgmt), loaded when asked for. */
  const [files, setFiles] = useState<FileInfo[] | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [filesDialog, setFilesDialog] = useState(false);
  const [communityOpen, setCommunityOpen] = useState(false);
  /** Earlier versions of the saved script in the editor: null while loading, undefined when closed. */
  const [versions, setVersions] = useState<ScriptVersion[] | null | undefined>(undefined);
  const [filesPicked, setFilesPicked] = useState<Set<string>>(() => new Set());
  /** The favourite scripts' ids, in the order they were added; kept in this browser. */
  const [favourites, setFavouritesState] = useState<string[]>(() => loadFavourites());
  const setFavourites = useCallback((next: string[]) => {
    setFavouritesState(next);
    saveFavourites(next);
  }, []);
  /** The ☰ menu's width in px; drag its edge to change it. */
  const [menuWidth, setMenuWidth] = useState(loadMenuWidth);
  const resizeMenu = (width: number) => {
    const next = Math.round(Math.min(Math.max(width, 180), Math.max(220, window.innerWidth * 0.7)));
    setMenuWidth(next);
    saveMenuWidth(next);
  };
  const [confirmState, setConfirmState] = useState<
    (ConfirmRequest & { resolve: (ok: boolean, text?: string) => void }) | null
  >(null);
  /** Asks in the plugin window and resolves with the answer. */
  const askConfirm = useCallback(
    (request: ConfirmRequest) => new Promise<boolean>((resolve) => setConfirmState({ ...request, resolve })),
    [],
  );
  /** The dialog with a text field: the text, or null when cancelled. */
  const askText = useCallback(
    (request: ConfirmRequest) =>
      new Promise<string | null>((resolve) =>
        setConfirmState({ ...request, resolve: (ok, text) => resolve(ok ? (text ?? "") : null) }),
      ),
    [],
  );

  // --- param(): the script's settings, found in its code --------------------
  const [paramSpecs, setParamSpecs] = useState<ParamSpec[]>([]);
  /** What the user set, per script (its id, or "" for an unsaved one). */
  const [paramValues, setParamValues] = useState<Record<string, Record<string, ParamValue>>>(loadParamValues);
  const paramValuesRef = useRef(paramValues);
  paramValuesRef.current = paramValues;
  const [windowSize, setWindowSize] = useState<{ width: number; height: number } | null>(null);
  const inlineOn = settings.inlineValues;
  /** The API reference in place of the editor; null shows the script. */
  const [reference, setReference] = useState<ReferenceTarget | null>(null);
  /** Kept after closing, so the reference opens where it was left. */
  const [referenceMounted, setReferenceMounted] = useState(false);
  const referenceSeq = useRef(0);
  const inlineRef = useRef(inlineOn);
  inlineRef.current = inlineOn;
  /** The values of the last run, kept to show them again when switched on. */
  const values = useRef<InlineValue[]>([]);
  const [run, setRun] = useState<RunView | null>(null);
  const [runs, setRuns] = useState(0);
  const [copied, setCopied] = useState(false);

  const editor = useRef<CodeEditorHandle>(null);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  /** Workers, windows and fetches the scripts ask for (ui/worker-host.ts). */
  const workerHost = useMemo(() => new WorkerHost(send, () => themeRef.current), []);
  const pending = useRef<{
    runId: number;
    compiled: Compiled;
    insertions: Insertion[];
    live: LogEntry[];
    /** The script as it was when it ran, for the history. */
    source: { name: string; sourceId: string | null; lang: Lang; code: string };
    /** Set for a line typed in the console: it leaves the editor alone. */
    line?: string;
  } | null>(null);
  /** The last run with a result: Penpot's word on saving it comes later. */
  const lastRun = useRef<{ runId: number; entryId: number } | null>(null);
  /** Penpot 2.20+: the open file, or none (the dashboard, for a global plugin). */
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  /** Runs above the last one: what ran before the console lines. */
  const [earlier, setEarlier] = useState<RunView[]>([]);
  const [runningLine, setRunningLine] = useState<string | null>(null);
  /** The names console lines declared: each line gets them back (editor/repl.ts). */
  const consoleNames = useRef<string[]>([]);
  const lineNames = useCallback(() => consoleNames.current, []);
  /** Code a script asked to open (openInEditor), waiting for its run to end. */
  const openAfterRun = useRef<{ name: string; lang: Lang; code: string } | null>(null);
  const openAfterRunNow = useRef<() => void>(() => {});
  /** The last runs, newest first; kept while the plugin is open. */
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  /** The earlier run the panel shows, if any. */
  const [past, setPast] = useState<HistoryEntry | null>(null);
  const historySeq = useRef(0);
  const importInput = useRef<HTMLInputElement>(null);
  const runSeq = useRef(0);
  const docRef = useRef(doc);
  docRef.current = doc;

  useEffect(() => {
    document.body.dataset.theme = theme;
  }, [theme]);

  const showValues = useCallback((list: InlineValue[]) => {
    values.current = list;
    if (inlineRef.current) editor.current?.showValues(list);
  }, []);

  const openReference = useCallback((uri: string, at: ReferenceTarget["at"] = null) => {
    setReference({ uri, at, seq: ++referenceSeq.current });
    setReferenceMounted(true);
  }, []);

  const closeReference = useCallback(() => {
    setReference(null);
    setTimeout(() => editor.current?.focus(), 0);
  }, []);

  // ⌘-click / F12 on a name from the typings opens it in the reference.
  useEffect(() => {
    onOpenDefinition((uri, at) => {
      // A name in the script itself (or the console line): Monaco goes there.
      if (/^file:\/\/\/(script-\d+|script-part-\d+|console-line)\./.test(uri)) return false;
      openReference(uri, at);
      return true;
    });
    return () => onOpenDefinition(null);
  }, [openReference]);

  const lastReference = useRef<string>(REFERENCE_DOCS[0].uri);
  if (reference) lastReference.current = reference.uri;

  const load = useCallback((next: Doc, base: Doc = next) => {
    setDoc(next);
    setBaseline(base);
    editor.current?.load(next.lang, next.code);
  }, []);

  // --- messages from the sandbox ------------------------------------------
  useEffect(() => {
    const onMessage = (event: MessageEvent<PluginToUi>) => {
      const msg = event.data;
      switch (msg?.type) {
        case "init": {
          setConnected(true);
          setTheme(msg.theme);
          setWindowSize(msg.windowSize);
          setScripts(msg.scripts);
          setFileScripts(msg.fileScripts ?? []);
          setWorkspace(msg.workspace ?? null);
          const draft = msg.draft;
          if (draft) {
            const source =
              msg.scripts.find((s) => s.id === draft.sourceId) ??
              (msg.fileScripts ?? []).find((s) => s.id === draft.sourceId) ??
              EXAMPLES.find((e) => e.id === draft.sourceId);
            const base: Doc = source
              ? { sourceId: source.id, name: source.name, lang: source.lang, code: source.code }
              : { ...EMPTY, sourceId: null };
            load({ sourceId: source ? source.id : null, name: draft.name, lang: draft.lang, code: draft.code }, base);
          } else {
            load(EMPTY);
          }
          setReady(true);
          break;
        }
        case "theme":
          setTheme(msg.content);
          workerHost.setTheme(msg.content);
          break;
        case "window-size":
          setWindowSize({ width: msg.width, height: msg.height });
          break;
        case "scripts":
          setScripts(msg.scripts);
          break;
        case "open-code": {
          // Opened when the run is over, so the panel shows its result first.
          openAfterRun.current = { name: msg.name, lang: msg.lang, code: msg.code };
          if (!pending.current || pending.current.runId !== msg.runId) openAfterRunNow.current();
          break;
        }
        case "copy": {
          // copy() in a script: text as it is, anything else as JSON.
          const text = msg.value.t === "prim" && typeof msg.value.v === "string" ? msg.value.v : toJson(msg.value);
          void copyText(text).then((ok) =>
            flashRef.current(ok ? "Copied to the clipboard." : "The clipboard refused: copy the result with Copy result."),
          );
          break;
        }
        case "download": {
          // download() in a script: the browser saves it, like any download.
          const file = scriptDownload(msg.name, msg.data, msg.mime);
          download(msg.name, file.data, file.type);
          break;
        }
        case "file-scripts": {
          setFileScripts(msg.scripts);
          if (msg.error) flashRef.current(`Not saved in this file: ${msg.error}`);
          const saved = msg.saved;
          if (saved) {
            carryParamsRef.current(docRef.current.sourceId, saved.id);
            // The sandbox picks the id; what was typed since stays.
            setBaseline({ sourceId: saved.id, name: saved.name, lang: saved.lang, code: saved.code });
            setDoc((d) => ({ ...d, sourceId: saved.id }));
            flashRef.current(`Saved "${saved.name}" in this file.`);
          }
          break;
        }
        case "run-log": {
          const p = pending.current;
          if (!p || p.runId !== msg.runId) return;
          if (msg.clear) p.live = [];
          p.live.push(...msg.entries);
          setLive([...p.live]);
          showValues(inlineValues(p.live, p.compiled));
          break;
        }
        case "worker-create": {
          const { type: _t, runId, ...spec } = msg;
          workerHost.create(runId, spec);
          break;
        }
        case "worker-post":
          workerHost.post(msg.workerId, msg.data);
          break;
        case "worker-request":
          workerHost.request(msg.workerId, msg.reqId, msg.data);
          break;
        case "worker-terminate":
          workerHost.terminate(msg.workerId);
          break;
        case "worker-frame":
          workerHost.setFrame(msg.workerId, msg);
          break;
        case "fetch":
          void workerHost.fetch(msg.reqId, msg.url, msg.init, msg.as);
          break;
        case "notify":
          if (pending.current?.runId === msg.runId) flash(msg.text);
          break;
        case "input-open": {
          if (pending.current?.runId !== msg.runId) break;
          const { type: _t, runId: _r, ...input } = msg;
          setSliders((list) => [...list, input]);
          break;
        }
        case "input-close":
          setSliders((list) => list.filter((s) => s.inputId !== msg.inputId));
          break;
        case "workspace":
          setWorkspace(msg.workspace);
          break;
        case "files":
          setFiles(msg.files);
          setFilesError(msg.error ?? null);
          break;
        case "flash":
          flashRef.current(msg.text);
          break;
        case "script-versions":
          if (msg.id === docRef.current.sourceId) setVersions((v) => (v === undefined ? v : msg.versions));
          break;
        case "run-saved": {
          const last = lastRun.current;
          if (!last || last.runId !== msg.runId) return;
          const patch = (v: RunView): RunView =>
            msg.saved
              ? { ...v, saved: "saved" }
              : { ...v, saved: "failed", warnings: [...v.warnings, notSavedText(msg.code, msg.message)] };
          setRun((v) => (v ? patch(v) : v));
          setHistory((list) => list.map((e) => (e.id === last.entryId ? { ...e, view: patch(e.view) } : e)));
          break;
        }
        case "rollback": {
          const text =
            `Penpot's server refused changes and Penpot undid them (${msg.shapes} ${msg.shapes === 1 ? "layer" : "layers"}` +
            ` on ${msg.pages} ${msg.pages === 1 ? "page" : "pages"}). Look at what the script did, then run it again.`;
          setRun((v) => (v && !v.warnings.includes(text) ? { ...v, warnings: [...v.warnings, text] } : v));
          flashRef.current(text);
          break;
        }
        case "run-phase": {
          const p = pending.current;
          if (p && p.runId === msg.runId) setPhase(msg.phase);
          break;
        }
        case "ask": {
          const p = pending.current;
          if (!p || p.runId !== msg.runId) return;
          setAsk({ askId: msg.askId, kind: msg.kind, question: msg.question, initial: msg.initial, secret: msg.secret });
          break;
        }
        case "run-result": {
          const p = pending.current;
          if (!p || p.runId !== msg.runId) return;
          pending.current = null;
          setRunning(false);
          setStopping(false);
          setAsk(null);
          setSliders([]);
          setLive([]);
          setRunningLine(null);
          if (p.line === undefined) showValues(inlineValues(msg.log, p.compiled));
          let view: RunView = {
            ok: msg.ok,
            result: msg.result,
            log: msg.log,
            ms: msg.ms,
            warnings: msg.warnings,
            changes: msg.changes,
            ...(msg.saving ? { saved: "saving" as const } : {}),
            ...(p.line !== undefined ? { line: p.line } : {}),
          };
          if (msg.error && p.line !== undefined) {
            // A console line: no editor lines to point at.
            view = {
              ...view,
              error: { name: msg.error.name, problems: [{ message: msg.error.message }], stack: msg.error.stack },
            };
          } else if (msg.error) {
            // Runtime position → before the loop checks were added → the editor.
            const at =
              msg.error.line !== undefined
                ? editorLine(
                    p.compiled,
                    msg.error.line,
                    msg.error.column === undefined
                      ? undefined
                      : originalColumn(p.insertions, msg.error.line, msg.error.column),
                  )
                : null;
            view = {
              ...view,
              error: {
                name: msg.error.name,
                problems: [{ message: msg.error.message, line: at?.line, column: at?.column }],
                stack: msg.error.stack,
              },
            };
            if (at) editor.current?.markError(at.line, at.column, `${msg.error.name}: ${msg.error.message}`);
          }
          setRun(view);
          setRuns((n) => n + 1);
          const entry: HistoryEntry = { id: ++historySeq.current, at: Date.now(), ...p.source, view };
          setHistory((list) => [entry, ...list].slice(0, 20));
          lastRun.current = { runId: msg.runId, entryId: entry.id };
          if (openAfterRun.current) setTimeout(() => openAfterRunNow.current(), 0);
          break;
        }
      }
    };
    window.addEventListener("message", onMessage);
    send({ type: "ready" });
    // Opened outside Penpot (e.g. `vite preview` in a browser): no sandbox answers.
    const fallback = setTimeout(() => {
      setReady((was) => {
        if (!was) {
          // A share link opened in the browser: show its script.
          const shared = readShareLink(location.href);
          if (shared) {
            load({ sourceId: null, name: shared.name, lang: shared.lang, code: shared.code }, EMPTY);
            flashRef.current("A shared script. To use it, open Script Console in Penpot: ⋯ › Import from URL, with this page's address.");
          } else load(EMPTY);
        }
        return true;
      });
    }, 1500);
    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(fallback);
    };
  }, [load, showValues, workerHost]);

  // --- the draft survives closing the plugin -------------------------------
  useEffect(() => {
    if (!ready || !connected) return;
    const t = setTimeout(() => {
      const draft: Draft = { sourceId: doc.sourceId, name: doc.name, lang: doc.lang, code: doc.code };
      send({ type: "draft-save", draft });
    }, 500);
    return () => clearTimeout(t);
  }, [doc, ready, connected]);

  const dirty =
    doc.code !== baseline.code || doc.name !== baseline.name || doc.lang !== baseline.lang;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const savedSource = useMemo(
    () => scripts.find((s) => s.id === doc.sourceId) ?? fileScripts.find((s) => s.id === doc.sourceId) ?? null,
    [scripts, fileScripts, doc.sourceId],
  );
  const inFile = !!savedSource && savedSource.id.startsWith(FILE_PREFIX);

  // The script's param() calls, found again a moment after each change.
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      let js = doc.code;
      const model = editor.current?.model();
      if (doc.lang === "ts" && model) {
        try {
          js = (await compile(model)).code;
        } catch {
          return;
        }
      }
      if (!cancelled) setParamSpecs(findParams(js));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [doc.code, doc.lang]);

  const carryParamsRef = useRef<(from: string | null, to: string) => void>(() => {});
  const paramKey = doc.sourceId ?? "";
  const setParam = (label: string, value: ParamValue | undefined) => {
    setParamValues((all) => {
      const mine = { ...(all[paramKey] ?? {}) };
      if (value === undefined) delete mine[label];
      else mine[label] = value;
      const next = { ...all, [paramKey]: mine };
      saveParamValues(next);
      return next;
    });
  };
  const resetParams = () => {
    setParamValues((all) => {
      const next = { ...all };
      delete next[paramKey];
      saveParamValues(next);
      return next;
    });
  };
  /** A saved copy keeps the settings the unsaved script had. */
  const carryParams = (from: string | null, to: string) => {
    setParamValues((all) => {
      const old = all[from ?? ""];
      if (!old || all[to]) return all;
      const next = { ...all, [to]: old };
      saveParamValues(next);
      return next;
    });
  };

  carryParamsRef.current = carryParams;

  // The file's scripts can change while the plugin is open (an agent, a
  // teammate): read them again whenever the menu opens.
  useEffect(() => {
    if (menuOpen && connected) send({ type: "file-scripts-load" });
  }, [menuOpen, connected]);

  // --- actions -------------------------------------------------------------
  const runScript = useCallback(async (only?: CodePart, inFiles?: FileRef[]) => {
    let model = editor.current?.model();
    if (!model || pending.current) return;
    editor.current?.clearErrors();
    // ⌘⇧↩: the selection or a line, as a script of its own.
    let partCompiled: Compiled | null = null;
    if (only) {
      let out;
      try {
        out = await compilePart(model.getLanguageId(), only.text, only.start);
      } catch (e) {
        setRun({ ok: false, log: [], ms: 0, warnings: [], error: { name: "Error", problems: [{ message: String(e) }] } });
        return;
      }
      if (out.problems.length > 0) {
        const first = out.problems[0];
        editor.current?.markError(first.line, first.column, first.message);
        setRun({ ok: false, log: [], ms: 0, warnings: [], error: { name: "SyntaxError", problems: out.problems } });
        setRuns((n) => n + 1);
        return;
      }
      partCompiled = out.compiled;
    }
    let problems = partCompiled ? [] : await syntaxProblems(model);
    // JavaScript that does not parse but is fine TypeScript: switch to TS.
    if (problems.length > 0 && model.getLanguageId() === "javascript" && (await parsesAsTypeScript(model.getValue()))) {
      const next = { ...docRef.current, lang: "ts" as const };
      docRef.current = next;
      setDoc(next);
      editor.current?.load("ts", model.getValue());
      model = editor.current?.model() ?? model;
      problems = await syntaxProblems(model);
      flash("This script is TypeScript: switched to TS.");
    }
    if (problems.length > 0) {
      const first = problems[0];
      editor.current?.markError(first.line, first.column, first.message);
      setRun({ ok: false, log: [], ms: 0, warnings: [], error: { name: "SyntaxError", problems } });
      setRuns((n) => n + 1);
      return;
    }
    let compiled: Compiled;
    try {
      compiled = partCompiled ?? (await compile(model));
    } catch (e) {
      setRun({ ok: false, log: [], ms: 0, warnings: [], error: { name: "Error", problems: [{ message: String(e) }] } });
      return;
    }
    const runId = ++runSeq.current;
    const specs = findParams(compiled.code);
    // A part keeps the settings bar of the whole script.
    if (!only) setParamSpecs(specs);
    const params = valuesForRun(specs, paramValuesRef.current[docRef.current.sourceId ?? ""] ?? {});
    const { code, insertions } = instrument(compiled.code);
    const d = docRef.current;
    pending.current = {
      runId,
      compiled,
      insertions,
      live: [],
      source: {
        name: `${d.name.trim() || EXAMPLES.find((e) => e.id === d.sourceId)?.name || "Untitled"}${only ? ` (${only.label})` : ""}${inFiles ? ` (in ${inFiles.length} ${inFiles.length === 1 ? "file" : "files"})` : ""}`,
        sourceId: d.sourceId,
        lang: d.lang,
        code: only ? only.text : model.getValue(),
      },
    };
    setPast(null);
    setEarlier([]);
    setRunningLine(null);
    setLive([]);
    setSliders([]);
    setPhase("script");
    setAsk(null);
    values.current = [];
    editor.current?.clearValues();
    setRunning(true);
    setStopping(false);
    setStartedAt(Date.now());
    setCopied(false);
    send({
      type: "run",
      runId,
      code,
      limitMs: timeLimitMs(only ? only.text : model.getValue()),
      params,
      // In several files there is no one file to compare.
      changes: inFiles ? false : settingsRef.current.reportChanges,
      ...(inFiles ? { files: inFiles } : {}),
    });
  }, []);

  const runPart = useCallback(() => {
    const part = editor.current?.part();
    if (part) void runScript(part);
  }, [runScript]);

  /** A line typed in the console under the output: runs without the editor. */
  const runLine = useCallback(
    (line: string): boolean => {
      if (pending.current || !connected) return false;
      const out = lineScript(line, consoleNames.current);
      // What ran before stays above, the new line goes under it.
      const before = past ? null : run;
      if (before) setEarlier((list) => [...list, before].slice(-30));
      setPast(null);
      if ("error" in out) {
        setRun({ ok: false, log: [], ms: 0, warnings: [], line, error: { name: "SyntaxError", problems: [{ message: out.error }] } });
        setRuns((n) => n + 1);
        return true;
      }
      consoleNames.current = [...new Set([...consoleNames.current, ...out.names])];
      const runId = ++runSeq.current;
      const compiled: Compiled = { code: out.code, map: null };
      const { code, insertions } = instrument(out.code);
      pending.current = {
        runId,
        compiled,
        insertions,
        live: [],
        source: { name: "Console line", sourceId: null, lang: "js", code: line },
        line,
      };
      setRun(null);
      setRunningLine(line);
      setLive([]);
      setSliders([]);
      setPhase("script");
      setAsk(null);
      setRunning(true);
      setStopping(false);
      setStartedAt(Date.now());
      setCopied(false);
      send({ type: "run", runId, code, limitMs: timeLimitMs(out.code), params: {}, changes: settingsRef.current.reportChanges });
      return true;
    },
    [connected, past, run],
  );

  const stopScript = useCallback(() => {
    const p = pending.current;
    if (!p) return;
    setStopping(true);
    send({ type: "stop", runId: p.runId });
  }, []);

  const askRef = useRef(ask);
  askRef.current = ask;
  const answer = useCallback((value: boolean | string | null) => {
    const p = pending.current;
    const current = askRef.current;
    if (current && p) send({ type: "answer", runId: p.runId, askId: current.askId, value });
    askRef.current = null;
    setAsk(null);
  }, []);

  const changeSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((current) => {
      const next = clamp({ ...current, ...patch });
      saveSettings(next);
      if (patch.inlineValues !== undefined) {
        inlineRef.current = next.inlineValues;
        if (next.inlineValues) editor.current?.showValues(values.current);
        else editor.current?.clearValues();
      }
      return next;
    });
  }, []);

  const viewOptions = useMemo(() => editorOptions(settings), [settings]);
  const scriptModelOptions = useMemo(() => modelOptions(settings), [settings]);

  // Whenever the window changes size, by hand or by a pick in the settings,
  // the sandbox stores it; the plugin opens at that size next time.
  useEffect(() => {
    if (!connected) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => send({ type: "window-resized" }), 400);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      clearTimeout(timer);
    };
  }, [connected]);

  const flash = useCallback((text: string) => {
    setNotice(text);
    setTimeout(() => setNotice((n) => (n === text ? null : n)), 4000);
  }, []);
  const flashRef = useRef(flash);
  flashRef.current = flash;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  /** Closes the ☰ menu, unless the settings keep it open on the left. */
  const closeMenu = () => {
    if (!settingsRef.current.menuDocked) setMenuOpen(false);
  };
  // Switching "Keep the menu open" on opens it; off closes it.
  const docked = settings.menuDocked;
  useEffect(() => setMenuOpen(docked), [docked]);

  /** Opens a script; false when the user kept the edits instead. */
  const pick = async (id: string): Promise<boolean> => {
    closeMenu();
    const current = doc.sourceId ?? NEW_ID;
    // Picking what is open reloads it; that only matters with edits.
    if (id === current && !dirty) return true;
    if (dirty) {
      const title = id === NEW_ID ? "New script" : id === current ? "Reload" : "Open another script";
      const message =
        id === NEW_ID
          ? "Start a new script? The changes in the editor are not saved."
          : id === current
            ? "Load it again as it was? The changes in the editor are not saved."
            : "Open it? The changes in the editor are not saved.";
      if (!(await askConfirm({ title, message, confirmLabel: "Discard changes", danger: true }))) return false;
    }
    if (id === NEW_ID) {
      load(EMPTY);
      return true;
    }
    const source =
      scripts.find((s) => s.id === id) ?? fileScripts.find((s) => s.id === id) ?? EXAMPLES.find((e) => e.id === id);
    if (!source) return false;
    load({ sourceId: source.id, name: source.name, lang: source.lang, code: source.code });
    return true;
  };

  // --- ⌘K: run a script by name -----------------------------------------------
  const quickItems = useMemo<QuickItem[]>(
    () => [
      ...fileScripts.map((s) => ({
        id: s.id,
        name: s.name || "Untitled",
        group: "In this file",
        lang: s.lang,
        description: describeScript(s.code),
      })),
      ...[...scripts]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((s) => ({ id: s.id, name: s.name || "Untitled", group: "My scripts", lang: s.lang, description: describeScript(s.code) })),
      ...EXAMPLES.map((e) => ({
        id: e.id,
        name: e.name,
        group: `Example · ${e.group}`,
        lang: e.lang,
        description: describeScript(e.code),
      })),
    ],
    [scripts, fileScripts],
  );
  /** The script in the editor can be a favourite once it is saved (or an example). */
  const favouriteId = doc.sourceId && quickItems.some((q) => q.id === doc.sourceId) ? doc.sourceId : null;
  /** Penpot 2.20+ lets Script Console find and open files (penpotMgmt). */
  const canOpenFiles = workspace !== null;
  const fileItems = useMemo<QuickItem[]>(() => {
    const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
    return (files ?? []).map((f) => {
      const date = new Date(f.modified);
      return {
        id: `file:${f.id}`,
        kind: "file" as const,
        name: f.name,
        group: [f.team, f.project].filter(Boolean).join(" / ") || "File",
        lang: "js" as const,
        description: f.id === workspace?.fileId ? "Open now" : isNaN(date.getTime()) ? "" : `Changed ${when.format(date)}`,
      };
    });
  }, [files, workspace?.fileId]);
  const openQuickRun = useCallback(
    (mode: "scripts" | "files" = "scripts") => {
      if (!settingsRef.current.menuDocked) setMenuOpen(false);
      setSettingsOpen(false);
      setQuickMode(mode);
      setQuickOpen(true);
      if (connected && mode === "scripts") send({ type: "file-scripts-load" });
      if (connected && mode === "files") send({ type: "files-load" });
    },
    [connected, canOpenFiles],
  );
  const openQuickOpen = useCallback(() => openQuickRun(canOpenFiles ? "files" : "scripts"), [openQuickRun, canOpenFiles]);
  const openFilesDialog = useCallback(() => {
    setFilesDialog(true);
    if (connected) send({ type: "files-load" });
  }, [connected]);
  const quickPick = async (id: string, run: boolean) => {
    setQuickOpen(false);
    if (id.startsWith("file:")) {
      const file = files?.find((f) => `file:${f.id}` === id);
      if (!file) return;
      if (pending.current) {
        flash("A script is running: open the file when it is done.");
        return;
      }
      send({ type: "open-file", fileId: file.id, teamId: file.teamId });
      return;
    }
    // The script in the editor runs as it is, edits and all.
    const isCurrent = id === docRef.current.sourceId;
    if (!isCurrent && !(await pick(id))) return;
    if (!run) return setTimeout(() => editor.current?.focus(), 0);
    // Let the editor and the state take the new script first.
    setTimeout(() => void runScript(), 50);
  };

  const save = useCallback(() => {
    const current = docRef.current;
    const fromExample = EXAMPLES.find((e) => e.id === current.sourceId);
    // A script from the file goes back into the file.
    if (fileScripts.some((s) => s.id === current.sourceId)) {
      send({
        type: "file-scripts-save",
        script: { id: current.sourceId!, name: current.name.trim() || "Untitled", lang: current.lang, code: current.code, updatedAt: Date.now() },
      });
      return;
    }
    const isSaved = scripts.some((s) => s.id === current.sourceId);
    const script: Script = {
      id: isSaved && current.sourceId ? current.sourceId : newId(),
      name: current.name.trim() || fromExample?.name || "Untitled",
      lang: current.lang,
      code: current.code,
      updatedAt: Date.now(),
    };
    send({ type: "scripts-save", script });
    carryParams(current.sourceId, script.id);
    const next = { sourceId: script.id, name: script.name, lang: script.lang, code: script.code };
    setDoc(next);
    setBaseline(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scripts, fileScripts]);

  /** A copy of what is in the editor, kept in the open file. */
  const saveToFile = () => {
    const d = docRef.current;
    const name = d.name.trim() || EXAMPLES.find((e) => e.id === d.sourceId)?.name || "Untitled";
    send({ type: "file-scripts-save", script: { id: "", name, lang: d.lang, code: d.code, updatedAt: Date.now() } });
  };

  /** A copy of a file's script under My scripts. */
  const saveToMine = () => {
    const d = docRef.current;
    const script: Script = { id: newId(), name: d.name.trim() || "Untitled", lang: d.lang, code: d.code, updatedAt: Date.now() };
    send({ type: "scripts-save", script });
    carryParams(d.sourceId, script.id);
    const next = { sourceId: script.id, name: script.name, lang: script.lang, code: script.code };
    setDoc(next);
    setBaseline(next);
    flash(`Saved a copy of "${script.name}" in My scripts.`);
  };

  /** Where Script Console runs from: share links point there. */
  const shareBase = `${location.origin}${location.pathname}`;
  const currentShared = () => {
    const d = docRef.current;
    const name = d.name.trim() || EXAMPLES.find((e) => e.id === d.sourceId)?.name || "Untitled";
    return { name, lang: d.lang, code: d.code };
  };

  const copyShareLink = async () => {
    const link = shareLink(shareBase, currentShared());
    if (!(await copyText(link))) return flash("Could not copy to the clipboard.");
    const size = `${link.length.toLocaleString()} characters`;
    flash(
      link.length > LONG_LINK
        ? `Copied, but the link is long (${size}): chats and forums may cut it. A gist works better; Import from URL takes its address.`
        : `Copied a link with the script in it (${size}). Import it with ⋯ › Import from URL.`,
    );
  };

  const copyMarkdown = async () => {
    const script = currentShared();
    const link = shareLink(shareBase, script);
    if (!(await copyText(toMarkdown(script, link)))) return flash("Could not copy to the clipboard.");
    flash(
      link.length > LONG_LINK
        ? "Copied the script as Markdown; its link is too long for a post, so only the code is in it."
        : "Copied the script as Markdown, with its link.",
    );
  };

  /** Opens a script in the editor, unsaved, so it is read before it runs. */
  const openUnsaved = (script: { name: string; lang: Lang; code: string }) =>
    load({ sourceId: null, name: script.name, lang: script.lang, code: script.code }, EMPTY);

  const importFromUrl = async () => {
    const address = await askText({
      title: "Import from URL",
      message: "A share link, a gist, a GitHub file, or the address of a .js or .ts file.",
      confirmLabel: "Import",
      input: { label: "Address", placeholder: "https://…" },
    });
    if (!address) return;
    let found;
    try {
      found = await fetchScripts(address);
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e));
      return;
    }
    const from = readShareLink(address) ? "the link" : new URL(address).hostname;
    if (found.length === 1) {
      if (dirtyRef.current) {
        const ok = await askConfirm({
          title: "Open the script",
          message: "Open it? The changes in the editor are not saved.",
          confirmLabel: "Discard changes",
          danger: true,
        });
        if (!ok) return;
      }
      openUnsaved(found[0]);
      flash(`Opened "${found[0].name}" from ${from}. Read it before you run it; ⌘S saves it.`);
      return;
    }
    addScripts(found, `from ${from}`);
  };

  /** The code an earlier run ran, in the editor (unsaved if it differs from the saved script). */
  const openPastCode = async (entry: HistoryEntry) => {
    if (dirtyRef.current) {
      const ok = await askConfirm({
        title: "Open the code of that run",
        message: "Open it? The changes in the editor are not saved.",
        confirmLabel: "Discard changes",
        danger: true,
      });
      if (!ok) return;
    }
    const saved =
      scripts.find((s) => s.id === entry.sourceId) ??
      fileScripts.find((s) => s.id === entry.sourceId) ??
      EXAMPLES.find((e) => e.id === entry.sourceId);
    const base = saved ? { sourceId: saved.id, name: saved.name, lang: saved.lang, code: saved.code } : EMPTY;
    load({ sourceId: saved ? saved.id : null, name: entry.name, lang: entry.lang, code: entry.code }, base);
  };

  openAfterRunNow.current = async () => {
    const next = openAfterRun.current;
    openAfterRun.current = null;
    if (!next) return;
    if (dirtyRef.current) {
      const ok = await askConfirm({
        title: "Open the new script",
        message: `The run wrote a script, "${next.name}". Open it? The changes in the editor are not saved.`,
        confirmLabel: "Discard changes",
        danger: true,
      });
      if (!ok) return;
    }
    openUnsaved(next);
    flash(`Opened "${next.name}", unsaved. Read it before you run it.`);
  };

  const copyAgentInstructions = async () => {
    if (await copyText(AGENT_INSTRUCTIONS)) flash("Copied: paste it into your agent's chat.");
    else flash("Could not copy to the clipboard.");
  };

  const exportCurrent = () => {
    const d = docRef.current;
    const name = d.name.trim() || EXAMPLES.find((e) => e.id === d.sourceId)?.name || "Untitled";
    download(fileName(name, d.lang), d.code, "text/plain;charset=utf-8");
  };

  const exportAll = () => {
    if (scripts.length === 0) return;
    download("script-console-scripts.zip", zipScripts(scripts), "application/zip");
  };

  /** Adds scripts to My scripts; names that are taken get " (imported)". */
  const addScripts = (found: { name: string; lang: Lang; code: string }[], what: string, skipped: string[] = []) => {
    const names = new Set(scripts.map((s) => s.name.toLowerCase()));
    const same = new Set(scripts.map((s) => `${s.name.toLowerCase()}\u0000${s.code}`));
    const added: Script[] = [];
    let unchanged = 0;
    for (const f of found) {
      if (same.has(`${f.name.toLowerCase()}\u0000${f.code}`)) {
        unchanged++;
        continue;
      }
      // Never overwrite: a name that is taken gets " (imported)", " (imported 2)" …
      let name = f.name;
      for (let n = 1; names.has(name.toLowerCase()); n++) {
        name = `${f.name} (imported${n > 1 ? ` ${n}` : ""})`;
      }
      names.add(name.toLowerCase());
      added.push({ id: newId(), name, lang: f.lang, code: f.code, updatedAt: Date.now() });
    }
    if (added.length > 0) send({ type: "scripts-import", scripts: added });
    const parts = [`Imported ${added.length} script${added.length === 1 ? "" : "s"}${what ? ` ${what}` : ""}`];
    if (unchanged) parts.push(`${unchanged} already there`);
    if (skipped.length) parts.push(`skipped ${skipped.join(", ")}`);
    flash(`${parts.join("; ")}.`);
  };

  const importFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const { scripts: found, skipped } = await readFiles([...files]);
    addScripts(found, "", skipped);
  };

  const remove = async () => {
    if (!savedSource) return;
    const name = savedSource.name || "Untitled";
    const ok = await askConfirm({
      title: "Delete script",
      message: inFile
        ? `Delete "${name}" from this file? It is gone for everyone who opens the file.`
        : `Delete "${name}" from My scripts? This cannot be undone; export it first to keep a copy.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    send(inFile ? { type: "file-scripts-delete", id: savedSource.id } : { type: "scripts-delete", id: savedSource.id });
    load(EMPTY);
  };

  const changeLang = (lang: Lang) => {
    if (lang === doc.lang) return;
    setDoc({ ...doc, lang });
    editor.current?.load(lang, doc.code);
  };

  const copyResult = async () => {
    if (!run?.ok || run.result === undefined) return;
    if (await copyText(toJson(run.result))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  // ⌘↩ / ⌘S also when the focus is outside the editor (Monaco handles its own).
  useEffect(() => {
    const zoomBy = (zoom: (current: number) => number) =>
      setSettings((current) => {
        const next = clamp({ ...current, zoom: zoom(current.zoom) });
        saveSettings(next);
        return next;
      });
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      // ⌃M (Ctrl+M) shows or hides the menu, on every system.
      if (e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "m" || e.key === "M")) {
        e.preventDefault();
        setMenuOpen((open) => !open);
        return;
      }
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        openQuickRun();
        return;
      }
      if (e.key === "p" || e.key === "P") {
        e.preventDefault();
        openQuickOpen();
        return;
      }
      if (e.key === ",") {
        e.preventDefault();
        if (!settingsRef.current.menuDocked) setMenuOpen(false);
        setSettingsOpen((open) => !open);
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        zoomBy((z) => z + 10);
      } else if (e.key === "-") {
        e.preventDefault();
        zoomBy((z) => z - 10);
      } else if (e.key === "0") {
        e.preventDefault();
        zoomBy(() => 100);
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (!pending.current) void runScript();
      } else if (e.key === "." && pending.current) {
        e.preventDefault();
        stopScript();
      } else if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [runScript, stopScript, save, openQuickRun, openQuickOpen]);

  return (
    <div
      className={docked && menuOpen ? "app menu-docked" : "app"}
      style={{ "--menu-width": `${menuWidth}px` } as React.CSSProperties}
    >
      <Toolbar
        menuOpen={menuOpen}
        onMenu={() => setMenuOpen(!menuOpen)}
        name={doc.name}
        lang={doc.lang}
        dirty={dirty}
        running={running}
        stopping={stopping}
        canSave={connected && (dirty || !savedSource)}
        saveTo={inFile ? "file" : "mine"}
        menu={[
          { id: "import", label: "Import scripts…", disabled: !connected, onSelect: () => importInput.current?.click() },
          { id: "import-url", label: "Import from URL…", onSelect: () => void importFromUrl() },
          { id: "export", label: "Export this script", onSelect: exportCurrent },
          {
            id: "export-all",
            label: `Export all scripts (${scripts.length})`,
            disabled: scripts.length === 0,
            onSelect: exportAll,
          },
          { id: "share", label: "Copy share link", onSelect: () => void copyShareLink() },
          { id: "markdown", label: "Copy as Markdown", onSelect: () => void copyMarkdown() },
          ...(canOpenFiles
            ? [{ id: "run-files", label: "Run in several files…", disabled: !connected || running, onSelect: openFilesDialog }]
            : []),
          {
            id: "versions",
            label: "Earlier versions…",
            disabled: !connected || !scripts.some((s) => s.id === doc.sourceId),
            onSelect: () => {
              setVersions(null);
              send({ type: "script-versions-load", id: doc.sourceId! });
            },
          },
          {
            id: "favourite",
            label: favouriteId && favourites.includes(favouriteId) ? "Take off the favourites" : "Add to the favourites",
            disabled: !favouriteId,
            onSelect: () => favouriteId && setFavourites(toggleFavourite(favourites, favouriteId)),
          },
          inFile
            ? { id: "save-mine", label: "Save a copy in My scripts", disabled: !connected, onSelect: saveToMine }
            : { id: "save-file", label: "Save a copy in this file", disabled: !connected, onSelect: saveToFile },
          { id: "delete", label: "Delete this script", danger: true, disabled: !connected || !savedSource, onSelect: remove },
        ]}
        onName={(name) => setDoc({ ...doc, name })}
        onLang={changeLang}
        onSave={save}
        onRun={() => void runScript()}
        onStop={stopScript}
        referenceOpen={reference !== null}
        onReference={() => (reference ? closeReference() : openReference(lastReference.current))}
        onSettings={() => {
          closeMenu();
          setSettingsOpen(true);
        }}
        onNew={() => pick(NEW_ID)}
        fileName={canOpenFiles ? (workspace?.status === "ready" ? (workspace.fileName ?? "") : "") : undefined}
        onFiles={openQuickOpen}
      />
      {versions !== undefined && (
        <VersionsDialog
          versions={versions}
          current={{ name: doc.name, lang: doc.lang, code: doc.code }}
          onRestore={(v) => {
            setVersions(undefined);
            // Back in the editor, unsaved: ⌘S makes it the script again (and keeps what it replaces).
            load({ sourceId: doc.sourceId, name: v.name, lang: v.lang, code: v.code }, baseline);
            flash("The earlier version is in the editor; ⌘S saves it.");
            setTimeout(() => editor.current?.focus(), 0);
          }}
          onClose={() => {
            setVersions(undefined);
            setTimeout(() => editor.current?.focus(), 0);
          }}
        />
      )}
      {communityOpen && (
        <CommunityDialog
          onOpen={async (s) => {
            if (dirtyRef.current) {
              const ok = await askConfirm({
                title: "Open the script",
                message: "Open it? The changes in the editor are not saved.",
                confirmLabel: "Discard changes",
                danger: true,
              });
              if (!ok) return;
            }
            setCommunityOpen(false);
            openUnsaved({ name: s.name, lang: s.lang, code: s.code });
            flash(`Opened "${s.name}" from the community. Read it before you run it; ⌘S saves it.`);
          }}
          onSave={(s) => {
            setCommunityOpen(false);
            addScripts([{ name: s.name, lang: s.lang, code: s.code }], "from the community");
          }}
          onClose={() => {
            setCommunityOpen(false);
            setTimeout(() => editor.current?.focus(), 0);
          }}
        />
      )}
      {filesDialog && (
        <FilesDialog
          files={files}
          error={filesError}
          current={workspace?.fileId ?? null}
          picked={filesPicked}
          onPicked={setFilesPicked}
          scriptName={doc.name.trim() || EXAMPLES.find((e) => e.id === doc.sourceId)?.name || "Untitled"}
          running={running}
          onRun={(chosen) => {
            setFilesDialog(false);
            void runScript(undefined, chosen);
          }}
          onClose={() => {
            setFilesDialog(false);
            setTimeout(() => editor.current?.focus(), 0);
          }}
        />
      )}
      {historyOpen && (
        <HistoryDialog
          entries={history}
          onPick={(entry) => {
            setHistoryOpen(false);
            setPast(entry === history[0] ? null : entry);
            setEarlier([]);
            setRun(entry.view);
          }}
          onClose={() => setHistoryOpen(false)}
        />
      )}
      {quickOpen && (
        <QuickRun
          items={(() => {
            // ⌘P: the files. ⌘K: the scripts, favourites first under a heading of their own.
            if (quickMode === "files") return fileItems;
            const favs = favourites
              .map((id) => quickItems.find((q) => q.id === id))
              .filter((q): q is QuickItem => !!q)
              .map((q) => ({ ...q, favourite: true, section: "Favourites" }));
            const rest = quickItems.filter((q) => !favourites.includes(q.id)).map((q) => ({ ...q, section: "Scripts" }));
            return [...favs, ...rest];
          })()}
          mode={quickMode}
          loading={files === null}
          running={running}
          onPick={(id, run) => void quickPick(id, run)}
          onClose={() => {
            setQuickOpen(false);
            setTimeout(() => editor.current?.focus(), 0);
          }}
        />
      )}
      {confirmState && (
        <ConfirmDialog
          request={confirmState}
          onResult={(ok, text) => {
            confirmState.resolve(ok, text);
            setConfirmState(null);
            setTimeout(() => editor.current?.focus(), 0);
          }}
        />
      )}
      {settingsOpen && (
        <SettingsDialog
          settings={settings}
          windowSize={windowSize}
          onWindow={(size) => send({ type: "resize", width: WINDOW_SIZES[size].width, height: WINDOW_SIZES[size].height })}
          onChange={changeSettings}
          onClose={() => {
            setSettingsOpen(false);
            setTimeout(() => editor.current?.focus(), 0);
          }}
        />
      )}
      {menuOpen && (
        <Sidebar
          scripts={scripts}
          fileScripts={fileScripts}
          onAgentInstructions={() => void copyAgentInstructions()}
          examples={EXAMPLES}
          currentId={doc.sourceId}
          dirty={dirty}
          connected={connected}
          docked={docked}
          width={menuWidth}
          onResize={resizeMenu}
          onPick={pick}
          onRun={(id) => void quickPick(id, true)}
          favourites={favourites}
          onFavourite={(id) => setFavourites(toggleFavourite(favourites, id))}
          onMoveFavourite={(id, before) => setFavourites(moveFavourite(favourites, id, before))}
          onShiftFavourite={(id, by) => setFavourites(shiftFavourite(favourites, id, by))}
          onNew={() => pick(NEW_ID)}
          onReference={(uri) => {
            closeMenu();
            openReference(uri);
          }}
          onImport={() => importInput.current?.click()}
          onCommunity={() => {
            closeMenu();
            setCommunityOpen(true);
          }}
          onExportAll={exportAll}
          onClose={() => {
            setMenuOpen(false);
            setTimeout(() => editor.current?.focus(), 0);
          }}
        />
      )}
      <input
        ref={importInput}
        type="file"
        accept=".js,.mjs,.cjs,.ts,.mts,.cts,.zip"
        multiple
        hidden
        data-testid="import-input"
        onChange={(e) => {
          void importFiles(e.target.files);
          e.target.value = "";
        }}
      />
      {workspace && workspace.status !== "ready" && (
        <div className="workspace-note" role="status">
          {workspace.status === "loading"
            ? "Opening a file…"
            : "No file open. Scripts can find and open files with penpotMgmt; penpot.currentPage and the layers need an open file."}
        </div>
      )}
      {paramSpecs.length > 0 && !reference && (
        <ParamsBar specs={paramSpecs} values={paramValues[paramKey] ?? {}} onChange={setParam} onReset={resetParams} />
      )}
      <Splitter
        top={
          <>
            {referenceMounted && (
              <div className={reference ? "pane" : "pane hidden"}>
                <ReferenceView
                  options={viewOptions}
                  target={reference ?? { uri: lastReference.current, at: null, seq: -1 }}
                  theme={theme}
                  onPick={(uri) => openReference(uri)}
                  onClose={closeReference}
                  onRun={() => void runScript()}
                />
              </div>
            )}
            <div className={reference ? "pane hidden" : "pane"}>
          <CodeEditor
            ref={editor}
            theme={theme}
            options={viewOptions}
            modelOptions={scriptModelOptions}
            running={running}
            onChange={(code) => setDoc((d) => ({ ...d, code }))}
            onRun={() => void runScript()}
            onRunPart={runPart}
            onStop={stopScript}
            onSave={save}
            onQuickRun={() => openQuickRun()}
            onQuickOpen={openQuickOpen}
          />
            </div>
          </>
        }
        bottom={
          <OutputPanel
            running={running}
            phase={phase}
            live={live}
            ask={ask}
            onAnswer={answer}
            sliders={sliders}
            onSlider={(inputId, value) => {
              const p = pending.current;
              if (p) send({ type: "input-value", runId: p.runId, inputId, value });
            }}
            onSliderClose={(inputId) => {
              const p = pending.current;
              if (p) send({ type: "input-close", runId: p.runId, inputId });
              setSliders((list) => list.filter((s) => s.inputId !== inputId));
            }}
            startedAt={startedAt}
            run={run}
            runs={runs}
            copied={copied}
            onJump={(line, column) => editor.current?.jump(line, column)}
            onClear={() => {
              setRun(null);
              setPast(null);
              setEarlier([]);
            }}
            onCopy={() => void copyResult()}
            onSelect={(ids, pageId) => send({ type: "select", ids, pageId })}
            historyCount={history.length}
            onHistory={() => setHistoryOpen(true)}
            past={
              past
                ? {
                    label: `${timeOf(past.at)} · ${past.name}`,
                    onOpenCode: () => void openPastCode(past),
                    onLatest: () => {
                      setPast(null);
                      setRun(history[0]?.view ?? null);
                    },
                  }
                : null
            }
            earlier={past ? [] : earlier}
            runningLine={runningLine}
            onLine={runLine}
            lineOptions={viewOptions}
            lineNames={lineNames}
          />
        }
      />
      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}
      {!connected && ready && (
        <div className="offline" role="status">
          Not connected to Penpot: open this from Penpot's plugin manager to run scripts.
        </div>
      )}
    </div>
  );
}

const MENU_WIDTH_KEY = "script-console:menu-width";

/** The ☰ menu's width, as left last time; 260 px at first. */
function loadMenuWidth(): number {
  try {
    const n = Number(localStorage.getItem(MENU_WIDTH_KEY));
    return n >= 180 && n <= 2000 ? n : 260;
  } catch {
    return 260;
  }
}

function saveMenuWidth(width: number): void {
  try {
    localStorage.setItem(MENU_WIDTH_KEY, String(width));
  } catch {
    // Storage may be blocked; the width then lasts until the plugin closes.
  }
}

const PARAMS_KEY = "script-console:params";

/** The values set in the settings bar, per script; kept in this browser. */
function loadParamValues(): Record<string, Record<string, ParamValue>> {
  try {
    const v = JSON.parse(localStorage.getItem(PARAMS_KEY) ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

function saveParamValues(values: Record<string, Record<string, ParamValue>>): void {
  try {
    localStorage.setItem(PARAMS_KEY, JSON.stringify(values));
  } catch {
    // Storage may be blocked; the values then last until the plugin closes.
  }
}

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}
