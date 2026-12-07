/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// Messages between the UI iframe (main.tsx) and the sandbox (plugin.ts).
// This file holds types only, so importing it never puts code into
// plugin.js that the UI bundle shares (see vite.config.ts).

/** A value from the sandbox, made safe for postMessage and for display. */
export type SNode =
  | { t: "prim"; v: string | number | boolean | null }
  | { t: "undef" }
  | { t: "num"; v: "NaN" | "Infinity" | "-Infinity" }
  | { t: "bigint"; v: string }
  | { t: "symbol"; v: string }
  | { t: "fn"; name: string }
  | { t: "err"; name: string; message: string }
  | { t: "date"; v: string }
  | { t: "arr"; cls?: string; items: SNode[]; more?: number }
  | { t: "obj"; cls?: string; entries: [string, SNode][]; more?: number }
  /** A Penpot API object (shape, page, component …), shown as its summary. */
  | { t: "ref"; cls?: string; id?: string; name?: string; type?: string; page?: string }
  /** Bytes, as the MCP sends them: base64. */
  | { t: "bytes"; length: number; base64: string }
  | { t: "circular" }
  | { t: "depth" };

export type LogLevel = "log" | "info" | "warn" | "error" | "debug";

export interface LogEntry {
  level: LogLevel;
  /** The console method that wrote the line, e.g. "table" or "timeEnd". */
  method: string;
  /** Nesting from console.group(). */
  depth: number;
  parts: SNode[];
  /** The line of the code that ran (1-based) that made the call, when known. */
  line?: number;
}

/** A question a script asks with `confirm()` or `prompt()`. */
export interface Ask {
  askId: number;
  kind: "confirm" | "prompt";
  question: string;
  initial?: string;
  /** Hide what is typed (a password or token). */
  secret?: boolean;
}

export interface RunError {
  name: string;
  message: string;
  /** 1-based line in the code that was sent, when the stack names it. */
  line?: number;
  column?: number;
  stack?: string;
}

export type Lang = "js" | "ts";

/** How a worker runs: a Web Worker, a hidden iframe with a DOM, or a visible window. */
export type WorkerMode = "worker" | "iframe" | "window";

export interface WorkerSpec {
  workerId: number;
  mode: WorkerMode;
  /** JavaScript: either a function's source, or the body of one taking `w`. */
  source: string;
  isFunction: boolean;
  /** For iframes and windows: a web page to show instead of a script. */
  url?: string;
  title?: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
}

/** What a worker reports to the script. */
export type WorkerEvent =
  | { event: "message"; data: unknown }
  | { event: "response"; reqId: number; data?: unknown; error?: string }
  | { event: "log"; level: LogLevel; text: string }
  | { event: "error"; message: string; line?: number }
  | { event: "close" };

export interface FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
}

/** One layer a run changed, created or deleted (sandbox/changes.ts). */
export interface ChangeItem {
  id: string;
  page: string;
  pageName: string;
  name: string;
  type: string;
  kind: "changed" | "created" | "deleted";
  /** changed: each property, as people read it ("#ff0000", "12.5"). */
  props?: { key: string; from: string; to: string }[];
  /** created: how many layers it holds. */
  inside?: number;
}

/** What a run changed in the file. */
export interface ChangeReport {
  /** "file": all pages were compared; "page": only the open one (a big file). */
  scope: "file" | "page";
  changed: number;
  created: number;
  deleted: number;
  items: ChangeItem[];
  /** Items left out of a long list. */
  truncated: number;
}

export interface Script {
  id: string;
  name: string;
  lang: Lang;
  code: string;
  updatedAt: number;
}

/** What the editor held when the plugin was closed. */
export interface Draft {
  /** The saved script or example it came from, if any. */
  sourceId: string | null;
  name: string;
  lang: Lang;
  code: string;
}

export type UiToPlugin =
  | { type: "ready" }
  /** `limitMs`: stop the script when it runs this long without a pause; null = never. */
  /** `params`: what the settings bar holds for the script's param() calls, by label. */
  | {
      type: "run";
      runId: number;
      code: string;
      limitMs: number | null;
      params?: Record<string, boolean | number | string>;
      /** Compare the file before and after, and report what changed. */
      changes?: boolean;
      /** Run it in each of these files in turn (penpotMgmt, Penpot 2.20+), then go back. */
      files?: FileRef[];
    }
  | { type: "stop"; runId: number }
  /** The files of all teams (penpotMgmt): answered with "files". */
  | { type: "files-load" }
  /** The earlier versions of a saved script: answered with "script-versions". */
  | { type: "script-versions-load"; id: string }
  | { type: "open-file"; fileId: string; teamId: string }
  /** The answer to an Ask: true/false for confirm, a string or null for prompt. */
  | { type: "answer"; runId: number; askId: number; value: boolean | string | null }
  | { type: "scripts-import"; scripts: Script[] }
  | { type: "storage-reset" }
  | ({ type: "worker-event"; workerId: number } & WorkerEvent)
  | {
      type: "fetch-result";
      reqId: number;
      ok: boolean;
      status: number;
      statusText: string;
      url: string;
      /** Text or JSON value, or bytes packed as { __bytes: base64 }. */
      body?: unknown;
      /** Network or CORS failure: no response at all. */
      error?: string;
    }
  | { type: "resize"; width: number; height: number }
  /** The plugin window changed size (by hand or by resize); the sandbox stores it. */
  | { type: "window-resized" }
  | { type: "input-value"; runId: number; inputId: number; value: number }
  | { type: "input-close"; runId: number; inputId: number }
  | { type: "scripts-save"; script: Script }
  | { type: "scripts-delete"; id: string }
  /** Scripts kept in the open file (sandbox/file-scripts.ts); ids start with "file:". */
  | { type: "file-scripts-load" }
  | { type: "file-scripts-save"; script: Script }
  | { type: "file-scripts-delete"; id: string }
  | { type: "draft-save"; draft: Draft }
  /** Selects layers in Penpot (opening their page first) and zooms to them. */
  | { type: "select"; ids: string[]; pageId?: string };

export type PluginToUi =
  | {
      type: "init";
      theme: string;
      scripts: Script[];
      /** The scripts kept in the open file. */
      fileScripts: Script[];
      draft: Draft | null;
      storageAvailable: boolean;
      windowSize: { width: number; height: number } | null;
      /** Where Penpot is (Penpot 2.20+); absent when it cannot say. */
      workspace?: Workspace;
    }
  /** Every file of the user's teams; `error` when they could not be listed. */
  | { type: "files"; files: FileInfo[]; error?: string }
  /** A short message for the panel, outside any run. */
  | { type: "flash"; text: string }
  | { type: "script-versions"; id: string; versions: ScriptVersion[] }
  /** Penpot opened another file, or the dashboard (Script Console runs on as a global plugin). */
  | { type: "workspace"; workspace: Workspace }
  | { type: "window-size"; width: number; height: number }
  /** notify()/alert(): a short message in the panel. */
  | { type: "notify"; runId: number; text: string; level: "info" | "warn" }
  /** openInEditor(): code for the editor, as a new unsaved script, once the run ends. */
  | { type: "open-code"; runId: number; code: string; name: string; lang: "js" | "ts" }
  /** copy(): a value for the clipboard (text as it is, anything else as JSON). */
  | { type: "copy"; value: SNode }
  /** download(): a file to save; an object of files becomes a zip. */
  | { type: "download"; name: string; data: Uint8Array | string | Record<string, Uint8Array | string>; mime?: string }
  /** slider(): a control in the panel that feeds values to the script. */
  | {
      type: "input-open";
      runId: number;
      inputId: number;
      label: string;
      min: number;
      max: number;
      step: number;
      value: number;
    }
  | { type: "input-close"; runId: number; inputId: number }
  | { type: "theme"; content: string }
  | { type: "scripts"; scripts: Script[] }
  /** The file's scripts; `saved` is the one just saved, `error` why it was not. */
  | { type: "file-scripts"; scripts: Script[]; saved?: Script; error?: string }
  /** Console lines while the script still runs; run-result has them all again. */
  /** `clear`: console.clear() ran; drop what came before these entries. */
  | { type: "run-log"; runId: number; entries: LogEntry[]; clear?: boolean }
  /** "layout": waiting for Penpot before the script starts; "script": running it. */
  /** "listening": the script's code is done, its on() handlers still run. */
  | { type: "run-phase"; runId: number; phase: "layout" | "script" | "listening" }
  | ({ type: "ask"; runId: number } & Ask)
  | ({ type: "worker-create"; runId: number } & WorkerSpec)
  | { type: "worker-post"; workerId: number; data: unknown }
  | { type: "worker-request"; workerId: number; reqId: number; data: unknown }
  | { type: "worker-terminate"; workerId: number }
  | { type: "worker-frame"; workerId: number; x?: number; y?: number; width?: number; height?: number }
  | { type: "fetch"; reqId: number; url: string; init: FetchInit; as: "text" | "json" | "bytes" }
  | {
      type: "run-result";
      runId: number;
      ok: boolean;
      result?: SNode;
      log: LogEntry[];
      error?: RunError;
      ms: number;
      warnings: string[];
      /** What the run changed; null when the file was too big to compare. */
      changes?: ChangeReport | null;
      /** A run-saved follows once Penpot has saved (or failed to). */
      saving?: boolean;
    }
  /** Whether Penpot saved what the run changed (penpot.waitForSave, Penpot 2.20+). */
  | { type: "run-saved"; runId: number; saved: boolean; code?: string; message?: string }
  /** Penpot's server rejected changes and Penpot undid them (contentrollback, Penpot 2.20+). */
  | { type: "rollback"; files: number; pages: number; shapes: number };

/** A saved script as it was before a later save. */
export interface ScriptVersion {
  name: string;
  lang: Lang;
  code: string;
  /** When this version was saved. */
  savedAt: number;
}

/** The open file, or none (the dashboard). */
export interface Workspace {
  status: "none" | "loading" | "ready";
  fileId: string | null;
  fileName: string | null;
}

/** A file to open: what penpotMgmt.openFile needs, and its name to show. */
export interface FileRef {
  id: string;
  teamId: string;
  name: string;
}

/** A file in a team's project, as the dashboard lists it. */
export interface FileInfo extends FileRef {
  project: string;
  projectId: string;
  /** Empty when Penpot did not say (no manage:teams: the current team only). */
  team: string;
  /** When it last changed (ISO date), for sorting. */
  modified: string;
}
