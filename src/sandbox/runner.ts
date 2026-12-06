/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 *
 * Adapted from the Penpot repository, mcp/packages/plugin/src/task-handlers/
 * ExecuteCodeTaskHandler.ts (https://github.com/penpot/penpot), as of commit
 * 4c8fd0dc26 of the Penpot Motion fork. A script sees the same globals and
 * the same flags as with the MCP `execute_code` tool, so it runs unchanged.
 * Changes: returns { result, log, error } instead of answering an MCP task;
 * the result and log are serialized for display; a Penpot without
 * `penpot.flags` runs the script with a warning instead of refusing; the code
 * goes on its own line inside the wrapper (so a trailing `// comment` cannot
 * swallow the closing brace), and runtime errors carry the script's line.
 */

import type { Ask, ChangeReport, LogEntry, PluginToUi, RunError, SNode } from "../protocol";
import { compare, takeSnapshot, type Snapshot } from "./changes";
import { ConsoleCapture } from "./console-capture";
import { serialize } from "./serialize";
import { PenpotUtils } from "./vendor/PenpotUtils";
import { WorkerBroker } from "./workers";
import {
  assert,
  Base64,
  Bytes,
  COLORS,
  fileType,
  fill,
  find,
  findOne,
  guards,
  hsl,
  jsonfmt,
  jsonparse,
  Path,
  range,
  rgb,
  shapes,
  stroke,
  hex,
  visit,
} from "./helpers";
import { LiveHelpers } from "./live";
import { paramValue } from "./params";
import { editImage, type EditSettings } from "./images";
import { downloadPayload } from "./download";
import { outlineText } from "./outline";

declare const penpotMgmt: unknown;

/** The name scripts carry in stack traces. */
const SCRIPT_URL = "script-console:///script.js";

export interface RunOutcome {
  ok: boolean;
  result?: SNode;
  log: LogEntry[];
  error?: RunError;
  ms: number;
  warnings: string[];
  /** What the run changed (when asked); null: the file was too big to compare. */
  changes?: ChangeReport | null;
}

/**
 * The check the UI puts into every loop (src/editor/instrument.ts, TICK).
 * Kept as its own constant so plugin.js imports nothing from the UI bundle.
 */
export const TICK = "__scriptConsoleTick";

/** One run: what Stop and the time limit need to know. */
interface RunState {
  runId: number;
  /** Stop when the script has not paused for this long; null = never. */
  limitMs: number | null;
  /** Last time the event loop was free (a heartbeat timer ran). */
  lastBeat: number;
  stopReason: string | null;
  ended: boolean;
  timeouts: Set<number>;
  intervals: Set<number>;
  onStop: (() => void) | null;
  /** Questions from confirm()/prompt() that wait for the panel. */
  asks: Map<number, (value: unknown) => void>;
  /** Lines of the code that ran, to tell its frames from others. */
  lines: number;
  /** Timers, animations, sliders and the viewport of this run. */
  live?: LiveHelpers;
  /** What the panel's settings bar holds, by param() label. */
  params: Record<string, unknown>;
  /** on() handlers: Penpot's listener ids. The run lasts while there are any. */
  listeners: Set<symbol>;
  /** Called when the last listener is gone. */
  onIdle: (() => void) | null;
}

/** on()'s event names, short and Penpot's own. */
const EVENTS: Record<string, "selectionchange" | "pagechange" | "shapechange" | "contentsave" | "filechange" | "themechange"> = {
  selection: "selectionchange",
  selectionchange: "selectionchange",
  page: "pagechange",
  pagechange: "pagechange",
  shape: "shapechange",
  shapechange: "shapechange",
  save: "contentsave",
  contentsave: "contentsave",
  file: "filechange",
  filechange: "filechange",
  theme: "themechange",
  themechange: "themechange",
};

type Handler = (...args: unknown[]) => void;

const RECENT = ["$0", "$1", "$2", "$3", "$4"] as const;
type Recent = (typeof RECENT)[number];

export class ScriptRunner {
  /** The globals a script sees. `storage` lives as long as the plugin is open. */
  private readonly context: {
    penpot: typeof penpot;
    penpotMgmt: unknown;
    storage: Record<string, unknown>;
    console: ConsoleCapture;
    penpotUtils: typeof PenpotUtils;
  };

  /** How many lines the engine puts before the script's first line; null = unknown. */
  private lineOffset: number | null | undefined = undefined;
  private evalSite: string | null = null;
  private current: RunState | null = null;
  private askSeq = 0;
  /** What the last run returned (not undefined): `_` in the next run. */
  private lastValue: unknown = undefined;
  /** What console lines declared, for the next lines (editor/repl.ts). */
  private readonly consoleVars: Record<string, unknown> = {};
  /** The layers selected lately, newest first ($0 … $4). */
  private selected: string[] = [];
  private readonly workers: WorkerBroker | null;

  /**
   * `send` reaches the UI: live console lines and questions go through it.
   * `layoutWaitMs`: how long to wait for Penpot's layout before a run.
   */
  constructor(
    private readonly send: ((message: PluginToUi) => void) | null = null,
    private readonly layoutWaitMs = 10_000,
  ) {
    this.workers = send ? new WorkerBroker(send) : null;
    this.context = {
      penpot: penpot,
      penpotMgmt: typeof penpotMgmt === "undefined" ? null : penpotMgmt,
      storage: {},
      console: new ConsoleCapture(),
      penpotUtils: PenpotUtils,
    };
  }

  resetStorage(): void {
    this.context.storage = {};
  }

  /**
   * Whether a file is open. Always, unless Penpot says it shows the
   * dashboard: Script Console as a global plugin (Penpot 2.20+) runs on
   * there, with `penpotMgmt` but without a page to work on.
   */
  workspaceReady(): boolean {
    const management = this.context.penpotMgmt as { workspace?: { status?: string } } | null;
    return !management || management.workspace?.status === "ready";
  }

  /** Whether this Penpot can tell when changes are saved (2.20 and later). */
  canWaitForSave(): boolean {
    if (!this.workspaceReady()) return false;
    try {
      return typeof (penpot as { waitForSave?: unknown }).waitForSave === "function";
    } catch {
      return false;
    }
  }

  /**
   * Waits until Penpot has saved what the run changed (at once when there
   * is nothing to save). When it could not, the code says why:
   * save-timeout, rolled-back (the server refused and Penpot undid the
   * changes), save-retrying, save-failed or the server's own.
   */
  async waitForSave(timeoutMs = 30_000): Promise<{ saved: boolean; code?: string; message?: string }> {
    try {
      await penpot.waitForSave(timeoutMs);
      return { saved: true };
    } catch (e) {
      const code = (e as { code?: unknown } | null)?.code;
      return { saved: false, code: typeof code === "string" ? code : "save-failed", message: errorText(e) };
    }
  }

  /** Another file is open now: the layers selected before are not here. */
  forgetSelection(): void {
    this.selected = [];
  }

  /**
   * The function parameters a script gets: the MCP's globals, timers that
   * Stop can clear, and the loop check. The order of the keys is the
   * parameter order, so it must not depend on the run.
   */
  private globalsFor(state: RunState): Record<string, unknown> {
    const timers = {
      setTimeout: (handler: Handler, ms?: number, ...args: unknown[]) => {
        const id: number = setTimeout(() => {
          state.timeouts.delete(id);
          handler(...args);
        }, ms);
        state.timeouts.add(id);
        return id;
      },
      clearTimeout: (id: number | undefined) => {
        if (id !== undefined) state.timeouts.delete(id);
        clearTimeout(id);
      },
      setInterval: (handler: Handler, ms?: number, ...args: unknown[]) => {
        const id: number = setInterval(() => handler(...args), ms);
        state.intervals.add(id);
        return id;
      },
      clearInterval: (id: number | undefined) => {
        if (id !== undefined) state.intervals.delete(id);
        clearInterval(id);
      },
    };
    state.live ??= new LiveHelpers({
      runId: state.runId,
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout,
      checkStopped: () => {
        if (state.stopReason) throw stopError(state.stopReason);
      },
      send: this.send,
    });
    // The order of these keys is the order of the script's parameters:
    // keep it the same for every run (no conditional keys).
    return {
      ...this.context,
      ...timers,
      // Script Console's own helpers (the MCP has none of these).
      print: (...values: unknown[]) => this.context.console.write("log", "print", values),
      selection: (index?: number) => {
        const selected = penpot.selection;
        return index === undefined ? selected : (selected.at(index) ?? null);
      },
      setSelection: (shapes: unknown) => {
        const list = (Array.isArray(shapes) ? shapes : [shapes]).filter(Boolean);
        penpot.selection = list as typeof penpot.selection;
        return shapes;
      },
      confirm: (question: unknown) =>
        this.ask(state, { kind: "confirm", question: String(question) }).then((v) => v === true),
      prompt: (question: unknown, initial?: unknown, options?: { secret?: unknown }) =>
        this.ask(state, {
          kind: "prompt",
          question: String(question),
          initial: initial === undefined || initial === null ? undefined : String(initial),
          secret: Boolean(options?.secret),
        }).then((v) => (typeof v === "string" ? v : null)),
      param: (label: unknown, value: unknown) => paramValue(state.params, label, value),
      on: (event: unknown, handler: unknown, target?: unknown) => this.listen(state, event, handler, target),
      openInEditor: (code: unknown, name?: unknown, lang?: unknown) =>
        this.send?.({
          type: "open-code",
          runId: state.runId,
          code: String(code ?? ""),
          name: name === undefined || name === null ? "New script" : String(name),
          lang: lang === "ts" ? "ts" : "js",
        }),
      // As in a browser's console: the clipboard, and the layers selected lately.
      copy: (value: unknown) => {
        if (!this.send) throw new Error("copy() needs the plugin window.");
        this.send({ type: "copy", value: serialize(value) });
        return value;
      },
      ...this.recentLayers(),
      download: (name: unknown, data: unknown, type?: unknown) => {
        if (!this.send) throw new Error("download() needs the plugin window.");
        const file = downloadPayload(name, data);
        this.send({ type: "download", ...file, mime: type === undefined || type === null ? undefined : String(type) });
      },
      // Workers, windows and fetch through the plugin window (sandbox/workers.ts).
      createWorker: (a: never, b?: never) => this.broker().createWorker(this.workerRun(state), a, b),
      createWindow: (a: never, b?: never) => this.broker().createWindow(this.workerRun(state), a, b),
      fetchText: (url: unknown, init?: unknown) => this.broker().fetch(url, init, "text"),
      fetchJson: (url: unknown, init?: unknown) => this.broker().fetch(url, init, "json"),
      fetchData: (url: unknown, init?: unknown) => this.broker().fetch(url, init, "bytes"),
      editImage: (layer: unknown, edit: unknown, settings?: EditSettings) =>
        editImage(
          (source) => this.broker().createWorker(this.workerRun(state), source as never) as never,
          (bytes) => this.context.console.write("log", "print", [bytes]),
          layer,
          edit,
          settings,
        ),
      outlineText: (svg: unknown) =>
        outlineText((source) => this.broker().createWorker(this.workerRun(state), source as never) as never, svg),
      // The small standard library (sandbox/helpers.ts) and what lives with
      // the run: timers, animate, viewport, slider, notify (sandbox/live.ts).
      assert,
      jsonfmt,
      jsonparse,
      Base64,
      Bytes,
      fileType,
      Path,
      range,
      rgb,
      hsl,
      fill,
      stroke,
      hex,
      ...COLORS,
      ...shapes,
      ...guards,
      find,
      findOne,
      visit,
      ...state.live.globals(),
      // The last result, as in a browser's console (for the console line).
      _: this.lastValue,
      // What console lines declared (VARS in editor/repl.ts, the same name).
      __consoleVars: this.consoleVars,
      [TICK]: () => this.check(state),
    };
  }

  /** Penpot's selection changed: its first layer joins the recent ones. */
  noteSelection(ids: string[]): void {
    const first = ids[0];
    if (!first) return;
    this.selected = [first, ...this.selected.filter((id) => id !== first)].slice(0, 5);
  }

  /** $0 … $4: the selected layer, then the ones selected before it (on this page). */
  private recentLayers(): Record<Recent, unknown> {
    const out: Record<Recent, unknown> = { $0: null, $1: null, $2: null, $3: null, $4: null };
    try {
      const page = penpot.currentPage;
      const now = penpot.selection[0]?.id;
      const ids = [...new Set([...(now ? [now] : []), ...this.selected])];
      const shapes = ids.map((id) => page?.getShapeById(id)).filter(Boolean).slice(0, 5);
      shapes.forEach((s, i) => (out[RECENT[i]] = s));
    } catch {
      // No page open: all null.
    }
    return out;
  }

  private broker(): WorkerBroker {
    if (!this.workers) throw new Error("Workers and fetchText/Json/Data need the plugin window.");
    return this.workers;
  }

  private workerRun(state: RunState) {
    return {
      runId: state.runId,
      log: (level: LogEntry["level"], text: string) => {
        if (!state.ended) this.context.console.write(level, "worker", [text]);
      },
    };
  }

  /** A slider in the panel moved, or was closed. */
  inputValue(runId: number, inputId: number, value: number): void {
    if (this.current?.runId === runId) this.current.live?.inputValue(inputId, value);
  }

  inputClosed(runId: number, inputId: number): void {
    if (this.current?.runId === runId) this.current.live?.inputClosed(inputId);
  }

  /** Reports from the plugin window about workers and fetches. */
  workerEvent(workerId: number, event: Parameters<WorkerBroker["event"]>[1]): void {
    this.workers?.event(workerId, event);
  }

  fetchResult(result: Parameters<WorkerBroker["fetchResult"]>[0]): void {
    this.workers?.fetchResult(result);
  }

  /**
   * on(event, handler): calls handler on each Penpot event of that kind for
   * as long as the run lasts. A script that still listens when its code is
   * done keeps running ("Listening") until Stop, or until off() is called.
   */
  private listen(state: RunState, event: unknown, handler: unknown, target?: unknown): { off: () => void } {
    const type = EVENTS[String(event)];
    if (!type) {
      throw new Error(`on(): unknown event "${String(event)}"; use "selection", "page", "shape", "save", "file" or "theme".`);
    }
    if (typeof handler !== "function") throw new Error("on(): the second argument must be a function.");
    if (state.ended || state.stopReason) return { off: () => {} };
    let props: { shapeId: string } | undefined;
    if (type === "shapechange") {
      const id = typeof target === "string" ? target : (target as { id?: unknown } | undefined)?.id;
      if (typeof id !== "string") throw new Error('on("shape", handler, shape): name the layer to watch.');
      props = { shapeId: id };
    }
    const console = this.context.console;
    const call = (payload: unknown) => {
      if (state.ended || state.stopReason) return;
      // Each event is a pause: the time limit starts over.
      state.lastBeat = Date.now();
      // The selection comes as ids; a script wants the layers.
      const arg = type === "selectionchange" ? penpot.selection : payload;
      const fail = (e: unknown) => {
        if (state.stopReason) return;
        const at = e instanceof Error ? this.positionInScript(e.stack, state.lines)?.line : undefined;
        console.error(`on("${String(event)}"): ${errorText(e)}${at ? ` (line ${at})` : ""}`);
      };
      try {
        const result = (handler as (arg: unknown) => unknown)(arg);
        if (result && typeof (result as Promise<unknown>).then === "function") (result as Promise<unknown>).catch(fail);
      } catch (e) {
        fail(e);
      }
    };
    const id = (penpot.on as (t: string, cb: (p: unknown) => void, props?: object) => symbol)(type, call, props);
    state.listeners.add(id);
    const off = () => {
      if (!state.listeners.delete(id)) return;
      penpot.off(id);
      if (state.listeners.size === 0) state.onIdle?.();
    };
    return { off };
  }

  private removeListeners(state: RunState): void {
    for (const id of state.listeners) {
      try {
        penpot.off(id);
      } catch {
        // Penpot may have dropped it already.
      }
    }
    state.listeners.clear();
  }

  /** Shows a question in the panel and waits for the answer. */
  private ask(state: RunState, question: Omit<Ask, "askId">): Promise<unknown> {
    if (state.stopReason) return Promise.reject(stopError(state.stopReason));
    if (state.ended || !this.send) return Promise.resolve(null);
    const askId = ++this.askSeq;
    return new Promise((resolve) => {
      state.asks.set(askId, resolve);
      this.send!({ type: "ask", runId: state.runId, askId, ...question });
    });
  }

  answer(runId: number, askId: number, value: unknown): void {
    const state = this.current;
    const resolve = state && state.runId === runId ? state.asks.get(askId) : undefined;
    if (!state || !resolve) return;
    state.asks.delete(askId);
    // Answering is a pause: the time limit starts over.
    state.lastBeat = Date.now();
    resolve(value);
  }

  /** Runs in every loop iteration of a script. */
  private check(state: RunState): void {
    if (state.stopReason) throw stopError(state.stopReason);
    if (state.ended || state.limitMs === null) return;
    if (Date.now() - state.lastBeat > state.limitMs) {
      this.halt(
        state,
        `The script ran for ${seconds(state.limitMs)} without a pause, which freezes Penpot. ` +
          "To allow longer, put `// @timeout 60` (seconds) or `// @timeout off` in the script.",
      );
      throw stopError(state.stopReason!);
    }
  }

  /**
   * Stops the run with this id. An async script stops at once; a loop that
   * blocks Penpot cannot even receive this message, so the time limit is
   * what ends it.
   */
  stop(runId: number): void {
    const state = this.current;
    if (state && state.runId === runId && !state.stopReason) this.halt(state, "Stopped.");
  }

  private halt(state: RunState, reason: string): void {
    state.stopReason = reason;
    for (const id of state.timeouts) clearTimeout(id);
    for (const id of state.intervals) clearInterval(id);
    state.timeouts.clear();
    state.intervals.clear();
    state.asks.clear();
    this.removeListeners(state);
    this.workers?.endRun(state.runId);
    state.live?.end();
    state.onStop?.();
  }

  async run(
    code: string,
    runId = 0,
    limitMs: number | null = null,
    params: Record<string, unknown> = {},
    reportChanges = false,
  ): Promise<RunOutcome> {
    const warnings: string[] = [];
    const console = this.context.console;
    console.resetLog();

    // Same as the MCP: natural child order and validation errors that throw
    // while the script runs, restored afterwards. In the dashboard (a global
    // plugin with no file open) Penpot answers nothing about a file: no flags.
    const inFile = this.workspaceReady();
    const flags = inFile ? readFlags() : null;
    let originalNaturalChildOrdering: boolean | undefined;
    let originalThrowValidationErrors: boolean | undefined;
    if (flags) {
      originalNaturalChildOrdering = flags.naturalChildOrdering;
      originalThrowValidationErrors = flags.throwValidationErrors;
      flags.naturalChildOrdering = true;
      flags.throwValidationErrors = true;
    } else if (inFile) {
      warnings.push(
        "This Penpot has no penpot.flags, so child order and validation may differ from the MCP.",
      );
    }

    const state: RunState = {
      runId,
      limitMs,
      lastBeat: Date.now(),
      stopReason: null,
      ended: false,
      timeouts: new Set(),
      intervals: new Set(),
      onStop: null,
      asks: new Map(),
      lines: code.split("\n").length,
      params,
      listeners: new Set(),
      onIdle: null,
    };
    this.current = state;

    // Console lines carry the script line that wrote them, and go to the
    // panel while the script runs (whenever the event loop is free).
    const live: LogEntry[] = [];
    let flushTimer: number | null = null;
    const flush = () => {
      flushTimer = null;
      if (live.length > 0 && !state.ended) this.send?.({ type: "run-log", runId, entries: live.splice(0) });
    };
    console.locate = () => this.callerLine(state);
    console.onEntry = (entry) => {
      live.push(entry);
      flushTimer ??= setTimeout(flush, 100);
    };
    // console.clear() empties the panel's output too (handy in on() handlers).
    console.onClear = () => {
      live.length = 0;
      if (!state.ended) this.send?.({ type: "run-log", runId, entries: [], clear: true });
    };
    // Runs whenever the event loop is free; a blocking loop starves it.
    const heartbeat = setInterval(() => {
      state.lastBeat = Date.now();
    }, 50);

    const started = Date.now();
    let undoBlock: Symbol | null = null;
    let changesOf: () => ChangeReport | null | undefined = () => undefined;
    // Stop works from here on, also while waiting for Penpot below.
    const stopped = new Promise<never>((_, reject) => {
      state.onStop = () => reject(stopError(state.stopReason ?? "Stopped."));
    });
    stopped.catch(() => {});
    try {
      // Like the MCP: let Penpot finish pending layout work first. Penpot
      // waits up to 30 s by itself; a Penpot whose renderer broke may never
      // settle, so wait less, say so, and run anyway.
      if (this.workspaceReady() && penpot.waitForLayoutUpdate) {
        this.send?.({ type: "run-phase", runId, phase: "layout" });
        let timer: number | undefined;
        try {
          await Promise.race([
            penpot.waitForLayoutUpdate(this.layoutWaitMs),
            // Older Penpot versions may ignore the timeout argument.
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error("timeout")), this.layoutWaitMs + 500);
            }),
            stopped,
          ]);
        } catch (e) {
          if (state.stopReason) throw e;
          warnings.push(
            `Penpot's layout did not settle within ${seconds(this.layoutWaitMs)} (${errorText(e)}); ` +
              "the script ran anyway. If this keeps happening, reload Penpot.",
          );
        } finally {
          clearTimeout(timer);
        }
        this.send?.({ type: "run-phase", runId, phase: "script" });
      }

      let fn: (...args: unknown[]) => Promise<unknown>;
      try {
        fn = this.compile(code);
      } catch (e) {
        // A syntax error: the engine names no line for code made by
        // `new Function`; the editor marks it before the run.
        return { ok: false, error: this.describeError(e, null), log: console.getEntries(), ms: 0, warnings };
      }
      // The file as it was, to tell afterwards what the run changed.
      let before: Snapshot | null | undefined;
      if (reportChanges && inFile) before = safely(takeSnapshot);
      changesOf = () => {
        if (before === undefined) return undefined;
        if (before === null) return null;
        if (!this.workspaceReady()) return undefined;
        const after = safely(takeSnapshot);
        // The script opened another file: there is nothing to compare with.
        if (after && after.file !== before.file) return undefined;
        return after && after.scope === before.scope ? compare(before, after) : null;
      };
      // One run, one undo step: ⌘Z takes back everything the script changed,
      // also when it failed or was stopped half-way. Penpot nests these
      // blocks, drops an empty one, and closes one after 20 s by itself.
      undoBlock = inFile ? beginUndo(warnings) : null;
      state.lastBeat = Date.now();
      const running = fn(...Object.values(this.globalsFor(state)));
      // When Stop wins the race, the script's own promise may still settle.
      running.catch(() => {});
      const value = await Promise.race([running, stopped]);
      // Still listening with on(): the run goes on until Stop or off().
      if (state.listeners.size > 0) {
        this.send?.({ type: "run-phase", runId, phase: "listening" });
        flush();
        await Promise.race([new Promise<void>((resolve) => (state.onIdle = resolve)), stopped]);
      }
      const ms = Date.now() - started;
      if (value !== undefined) this.lastValue = value;
      return { ok: true, result: serialize(value), log: console.getEntries(), ms, warnings, changes: changesOf() };
    } catch (e) {
      const ms = Date.now() - started;
      return { ok: false, error: this.describeError(e, code), log: console.getEntries(), ms, warnings, changes: changesOf() };
    } finally {
      if (undoBlock) endUndo(undoBlock);
      if (flushTimer !== null) clearTimeout(flushTimer);
      console.locate = null;
      console.onEntry = null;
      console.onClear = null;
      this.removeListeners(state);
      // A question nobody answered counts as "no" / cancel.
      for (const resolve of state.asks.values()) resolve(null);
      state.asks.clear();
      // Workers and windows live as long as the run (`await w` keeps it going).
      this.workers?.endRun(state.runId);
      state.live?.end();
      state.ended = true;
      clearInterval(heartbeat);
      if (this.current === state) this.current = null;
      if (flags) {
        // The script may have left the file (penpotMgmt): then there is nothing to restore.
        try {
          flags.naturalChildOrdering = originalNaturalChildOrdering!;
          flags.throwValidationErrors = originalThrowValidationErrors!;
        } catch {
          // Gone with the file.
        }
      }
    }
  }

  private compile(code: string): (...args: unknown[]) => Promise<unknown> {
    return this.compileBody(`return (async () => {\n${code}\n})();`) as (...args: unknown[]) => Promise<unknown>;
  }

  /**
   * Scripts and the line probe both go through here. The sourceURL names the
   * script in stack traces, so its frames differ from the plugin's own code,
   * which the SES sandbox also evaluates.
   */
  private compileBody(body: string): (...args: unknown[]) => unknown {
    return new Function(...Object.keys(this.globalsFor(PROBE_STATE)), `${body}\n//# sourceURL=${SCRIPT_URL}`) as (
      ...args: unknown[]
    ) => unknown;
  }

  /** The script line that called into the runner (for console calls). */
  private callerLine(state: RunState): number | undefined {
    return this.positionInScript(new Error().stack, state.lines)?.line;
  }

  /** `code` is the script that ran, or null when it did not compile. */
  private describeError(e: unknown, code: string | null): RunError {
    if (!(e instanceof Error)) {
      return { name: "Thrown value", message: describeThrown(e) };
    }
    const error: RunError = {
      name: e.name || "Error",
      message: e.message,
      stack: typeof e.stack === "string" ? e.stack : undefined,
    };
    const position = code === null ? null : this.positionInScript(error.stack, code.split("\n").length);
    if (position) {
      error.line = position.line;
      error.column = position.column;
    }
    return error;
  }

  /**
   * Finds the script's line in a stack trace. Engines and the SES sandbox put
   * a different number of lines before the code, so a probe that makes an
   * Error on line 1 measures that offset once, through `compileBody`.
   */
  private positionInScript(stack: string | undefined, lines: number): { line: number; column: number } | null {
    if (!stack) return null;
    if (this.lineOffset === undefined) this.measureOffset();
    const offset = this.lineOffset;
    if (offset === null || offset === undefined || this.evalSite === null) return null;
    for (const raw of stack.split("\n")) {
      const frame = parseFrame(raw);
      if (frame && frame.site === this.evalSite) {
        const line = frame.line - offset;
        // Without a working sourceURL the plugin's own frames share the
        // site; a line outside the script cannot be the script's.
        if (line >= 1 && line <= lines) return { line, column: frame.column };
      }
    }
    return null;
  }

  private measureOffset(): void {
    this.lineOffset = null;
    try {
      // The same layout as `compile`, with the Error made on the script's
      // line 1. Synchronous, because only the stack is needed.
      const probe = this.compileBody(`return (() => {\nreturn new Error('probe');\n})();`);
      const made = probe(...Object.values(this.globalsFor(PROBE_STATE)));
      const stack = made instanceof Error ? (made.stack ?? "") : "";
      for (const raw of stack.split("\n")) {
        const frame = parseFrame(raw);
        if (frame) {
          this.evalSite = frame.site;
          this.lineOffset = frame.line - 1;
          return;
        }
      }
    } catch {
      this.lineOffset = null;
    }
  }
}

/** One stack line → where it points. Chrome: "at f (site:L:C)"; Firefox: "f@site:L:C". */
export function parseFrame(raw: string): { site: string; line: number; column: number } | null {
  const m = raw.match(/:(\d+):(\d+)\)?\s*$/);
  if (!m || m.index === undefined) return null;
  let head = raw.slice(0, m.index).trim();
  if (head.startsWith("at ")) {
    const paren = head.indexOf("(");
    head = paren >= 0 ? head.slice(paren + 1) : head.slice(3);
  } else {
    const at = head.indexOf("@");
    if (at >= 0) head = head.slice(at + 1);
  }
  return { site: head, line: Number(m[1]), column: Number(m[2]) };
}

const PROBE_STATE: RunState = {
  runId: -1,
  limitMs: null,
  lastBeat: 0,
  stopReason: null,
  ended: true,
  timeouts: new Set(),
  intervals: new Set(),
  onStop: null,
  asks: new Map(),
  lines: 0,
  params: {},
  listeners: new Set(),
  onIdle: null,
};

// Typed loosely: older Penpot versions may lack `history`.
type History = { undoBlockBegin?: () => Symbol; undoBlockFinish?: (id: Symbol) => void };

type Flags = { naturalChildOrdering: boolean; throwValidationErrors: boolean };

/** Penpot's flags, or null when this Penpot has none (or no file is open). */
function readFlags(): Flags | null {
  try {
    return (penpot as { flags?: Flags }).flags ?? null;
  } catch {
    return null;
  }
}

function beginUndo(warnings: string[]): Symbol | null {
  let history: History | undefined;
  try {
    history = (penpot as { history?: History }).history;
  } catch {
    return null;
  }
  if (!history?.undoBlockBegin) return null;
  try {
    return history.undoBlockBegin();
  } catch (e) {
    warnings.push(`Could not group the changes into one undo step: ${String(e)}`);
    return null;
  }
}

function endUndo(block: Symbol): void {
  try {
    (penpot as { history?: History }).history?.undoBlockFinish?.(block);
  } catch {
    // Penpot closes an open block by itself after 20 s.
  }
}

function stopError(reason: string): Error {
  const e = new Error(reason);
  e.name = "Stopped";
  return e;
}

function seconds(ms: number): string {
  const s = ms / 1000;
  return `${Number.isInteger(s) ? s : s.toFixed(1)} s`;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function describeThrown(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** A snapshot, or null when reading the file failed. */
function safely(take: () => Snapshot | null): Snapshot | null {
  try {
    return take();
  } catch {
    return null;
  }
}
