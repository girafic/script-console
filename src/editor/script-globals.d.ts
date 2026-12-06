// The globals a Script Console script sees. They are the same as in the
// Penpot MCP `execute_code` tool, so scripts move between the two unchanged.
// This file is fed to Monaco only (see monaco.ts); the app's own tsconfig
// excludes it.

// `penpot` itself is declared by @penpot/plugin-types.

/**
 * Helpers from the Penpot MCP: find shapes and pages, read structures,
 * work with tokens. For example
 * `penpotUtils.findShapes(s => s.type === "board", penpot.root)`.
 */
declare const penpotUtils: typeof import("@script-console/penpot-utils").PenpotUtils;

/**
 * An object kept between runs while the plugin is open.
 * Put anything here, e.g. `storage.ids = penpot.selection.map(s => s.id)`.
 */
declare const storage: Record<string, any>;

/**
 * What the last run returned, as in a browser's console: run `selection()`,
 * then `_.map(s => s.name)` in the console line under the output.
 */
declare const _: any;

/** The selected layer (the first one), or null. As `$0` in a browser's console. */
declare const $0: import("@penpot/plugin-types").Shape | null;
/** The layer selected before `$0` (on this page), or null. */
declare const $1: import("@penpot/plugin-types").Shape | null;
/** The layer selected before `$1`, or null. */
declare const $2: import("@penpot/plugin-types").Shape | null;
/** The layer selected before `$2`, or null. */
declare const $3: import("@penpot/plugin-types").Shape | null;
/** The layer selected before `$3`, or null. */
declare const $4: import("@penpot/plugin-types").Shape | null;

/**
 * Puts `value` on the clipboard: text as it is, anything else as JSON
 * (layers as their summary). Returns `value`. `copy($0.name)`
 */
declare function copy<T>(value: T): T;

// `penpotMgmt` (teams, projects and files) is declared by @penpot/plugin-types
// too. The console passes it on where Penpot gives it to the plugin (Penpot
// 2.20 and later); elsewhere it is null.

/** Writes to the Script Console output panel. */
declare const console: {
  log(...data: any[]): void;
  info(...data: any[]): void;
  warn(...data: any[]): void;
  error(...data: any[]): void;
  debug(...data: any[]): void;
  trace(...data: any[]): void;
  dir(value: any): void;
  table(data: any): void;
  time(label?: string): void;
  timeLog(label?: string, ...data: any[]): void;
  timeEnd(label?: string): void;
  group(...label: any[]): void;
  groupCollapsed(...label: any[]): void;
  groupEnd(): void;
  count(label?: string): void;
  countReset(label?: string): void;
  assert(condition?: boolean, ...data: any[]): void;
  /** Clears what the current run has logged so far. */
  clear(): void;
};

// Script Console's own helpers. The MCP has none of these, so a script that
// uses them runs here only.

/** Writes values to the output, and next to this line in the editor. Like console.log. */
declare function print(...values: any[]): void;

/**
 * The selected layers: `selection()` gives all of them, `selection(0)` the
 * first (or null), `selection(-1)` the last.
 */
declare function selection(): import("@penpot/plugin-types").Shape[];
declare function selection(index: number): import("@penpot/plugin-types").Shape | null;

/**
 * Asks a yes/no question in the Script Console panel and waits for the
 * answer: `if (!(await confirm("Hide 12 boards?"))) return;`
 */
declare function confirm(question: string): Promise<boolean>;

/**
 * Asks for a line of text in the panel; null when cancelled. With
 * `{ secret: true }` the field hides what is typed (a password or token).
 */
declare function prompt(question: string, initial?: string | null, options?: { secret?: boolean }): Promise<string | null>;

/**
 * A setting of the script, shown as a field above the editor:
 * `const keep = param("Keep boards named", /^v6/)`. Returns what the field
 * holds, as the type of `value`: a checkbox for true/false, a number field,
 * a colour for "#rrggbb", a list with `{ choices }`, a pattern for a RegExp,
 * else a text field. The label and the value must be written out in the
 * code (literals), so the panel can find them before the script runs.
 */
declare function param(label: string, value: boolean): boolean;
declare function param(label: string, value: number, options?: { min?: number; max?: number; step?: number }): number;
declare function param(label: string, value: RegExp): RegExp;
declare function param<C extends string>(label: string, value: C, options: { choices: readonly C[] }): C;
declare function param(label: string, value: string): string;

/** An image's pixels: RGBA, 4 numbers (0–255) per pixel, row by row. */
interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Edits a layer as an image: exports it, runs `edit` on its pixels in a
 * worker, and puts the result into Penpot as a new layer next to it (or,
 * with `replace: true`, into the layer's fill). `edit` changes
 * `image.data` in place, or returns `{ data, width, height }` for another
 * size. It runs in the worker, so it sees only its arguments: pass values
 * as `options`. The result shows in the output unless `preview: false`.
 *
 * ```
 * await editImage(selection(0), (image, { amount }) => {
 *   const px = image.data;
 *   for (let i = 0; i < px.length; i += 4) px[i] = Math.min(255, px[i] + amount);
 * }, { options: { amount: 40 } });
 * ```
 */
declare function editImage<O = any>(
  layer: import("@penpot/plugin-types").Shape,
  edit: (image: Pixels, options: O) => Pixels | void | Promise<Pixels | void>,
  settings?: {
    options?: O;
    /** Pixels per layer unit to work at (default 2). */
    scale?: number;
    format?: "png" | "jpeg" | "webp";
    /** 0–1, for jpeg and webp (default 0.9). */
    quality?: number;
    replace?: boolean;
    name?: string;
    preview?: boolean;
  },
): Promise<import("@penpot/plugin-types").Shape>;

/**
 * Puts `code` into the editor as a new, unsaved script when the run ends,
 * e.g. a script that a script wrote. (It asks first if the editor has
 * unsaved changes.)
 */
declare function openInEditor(code: string, name?: string, lang?: "js" | "ts"): void;

/**
 * The text of an SVG that Penpot exported, as paths: it then looks the same
 * where its fonts can't load (another app, a website, a printer). The fonts
 * come from the SVG's @font-face rules; each text keeps the width Penpot
 * measured. Text whose font can't be loaded stays text (see `missing`).
 *
 * ```
 * const svg = await layer.export({ type: "svg" });
 * const { svg: outlined, converted } = await outlineText(svg);
 * ```
 */
declare function outlineText(svg: string | Uint8Array): Promise<{ svg: string; converted: number; missing: string[] }>;

/**
 * Saves a file, the way the browser saves any download:
 * `download("board.png", await layer.export({ type: "png" }))` or
 * `download("names.txt", text)`. An object of file names and contents
 * becomes a zip: `download("boards.zip", { "a.png": bytes, "b.svg": text })`
 * (a "/" in a name makes a folder). The type follows the extension unless
 * you pass one.
 */
declare function download(
  name: string,
  data: Uint8Array | ArrayBuffer | string | Record<string, Uint8Array | ArrayBuffer | string>,
  type?: string,
): void;

/** What on() returns: off() stops listening (the run ends when none is left). */
interface ScriptListener {
  off(): void;
}

/**
 * Calls `handler` on every such event in Penpot while the run lasts. A
 * script that still listens when its code is done keeps running
 * ("Listening") until you press Stop or call off(). `console.clear()` in a
 * handler starts the output afresh.
 *
 * ```
 * on("selection", layers => {
 *   console.clear();
 *   print(layers.map(s => s.name));
 * });
 * ```
 */
declare function on(event: "selection", handler: (layers: import("@penpot/plugin-types").Shape[]) => any): ScriptListener;
declare function on(event: "page", handler: (page: import("@penpot/plugin-types").Page) => any): ScriptListener;
/** A change to one layer (its id, or the layer). */
declare function on(
  event: "shape",
  handler: (shape: import("@penpot/plugin-types").Shape) => any,
  shape: import("@penpot/plugin-types").Shape | string,
): ScriptListener;
/** Penpot saved the file. */
declare function on(event: "save", handler: () => any): ScriptListener;
declare function on(event: "file", handler: (file: import("@penpot/plugin-types").File) => any): ScriptListener;
declare function on(event: "theme", handler: (theme: import("@penpot/plugin-types").Theme) => any): ScriptListener;

/** Sets the selection: one layer or a list. Returns what it got. */
declare function setSelection<T>(shapes: T): T;

// --- checks, timing, notices ---------------------------------------------------

/** Throws (and so stops the script) when `condition` is false. */
declare function assert(condition: any, ...message: any[]): asserts condition;

/** Waits `ms` milliseconds: `await sleep(500)`. Stop cancels it. */
declare function sleep(ms: number): Promise<void>;

/** A promise you can cancel. */
interface Cancellable<T = void> extends Promise<T> {
  cancel(): void;
}
/** A timer that resolves after `ms`; `t.cancel()` ends it early (it then rejects). */
declare function timer(ms: number, handler?: (canceled: boolean) => any): Cancellable<void>;
/** `promise`'s value, or "TIMEOUT" after `ms` (cancelling it, if it can be). */
declare function withTimeout<T>(promise: PromiseLike<T> & { cancel?(): void }, ms: number): Promise<T | "TIMEOUT">;

/** A short message at the bottom of the panel; the script goes on. */
declare function notify(message: any): void;
/** Like notify, as a warning. */
declare function alert(message: any): void;

// --- data -------------------------------------------------------------------

/** JSON, pretty by default: jsonfmt(value, false) for one line. */
declare function jsonfmt(value: any, pretty?: number | boolean): string;
/** JSON.parse that also takes comments and trailing commas. */
declare function jsonparse<T = any>(json: string): T;

declare namespace Base64 {
  function encode(data: Uint8Array | ArrayBuffer | string): string;
  function decode(encoded: string): Uint8Array;
}

/** Bytes from numbers, a buffer, or "FF a7 0x9, 4" (hex). */
declare function Bytes(input: string | ArrayLike<number> | ArrayBuffer | Iterable<number>): Uint8Array;

/** The type of data by its first bytes, or of a file name by its extension. */
declare function fileType(data: string | ArrayLike<number> | ArrayBuffer): { type: string; exts: string[]; description?: string } | null;

declare namespace Path {
  /** "a/b.png" → "png" */
  function ext(name: string): string;
  /** "/a/b/c" → "/a/b" */
  function dir(path: string): string;
  /** "/a/b" → "b" */
  function base(path: string): string;
  /** "a/c//b/.." → "a/c" */
  function clean(path: string): string;
  function isAbs(path: string): boolean;
  function join(...paths: (string | string[])[]): string;
  function split(path: string): string[];
}

/** Numbers from 0 (or start) up to end, not included: range(5), range(2, 10, 2). */
declare function range(end: number): NumberSequence;
declare function range(start: number, end: number, step?: number): NumberSequence;
interface NumberSequence extends Iterable<number> {
  readonly length: number;
  at(index: number): number | undefined;
  array(): number[];
  map<R>(f: (value: number, index: number) => R): R[];
  join(glue?: string): string;
}

// --- colours -----------------------------------------------------------------

/** "#rrggbb" from 0–255 values. */
declare function rgb(r: number, g: number, b: number): string;
/** "#rrggbb" from hue 0–360, saturation and lightness 0–100. */
declare function hsl(h: number, s: number, l: number): string;
/** A solid fill: `shape.fills = [fill("#ff0000", 0.5)]`. */
declare function fill(color: string, opacity?: number): import("@penpot/plugin-types").Fill;
/** A solid stroke: `shape.strokes = [stroke("#000", 2)]`. */
declare function stroke(color: string, width?: number, opacity?: number): import("@penpot/plugin-types").Stroke;
/**
 * Any CSS colour as "#rrggbb", the only form Penpot takes: hex("white"),
 * hex("#eee"), hex("rgb(255 0 0)"), hex("hsl(200 50% 40%)"). (Penpot reads
 * "#eee" as "#000eee" and refuses "white".) fill() and stroke() use it.
 */
declare function hex(color: string): string;
declare const BLACK: string;
declare const WHITE: string;
declare const GREY: string;
declare const GRAY: string;
declare const RED: string;
declare const GREEN: string;
declare const BLUE: string;
declare const CYAN: string;
declare const MAGENTA: string;
declare const YELLOW: string;
declare const ORANGE: string;

// --- shapes ------------------------------------------------------------------

type ShapeProps<T> = Partial<Omit<T, "type" | "id">> & { width?: number; height?: number };
/** A rectangle with props: Rectangle({ x: 0, y: 0, width: 100, height: 50, fills: [fill(RED)] }) */
declare function Rectangle(props?: ShapeProps<import("@penpot/plugin-types").Rectangle> | null): import("@penpot/plugin-types").Rectangle;
declare function Ellipse(props?: ShapeProps<import("@penpot/plugin-types").Ellipse> | null): import("@penpot/plugin-types").Ellipse;
/** A text layer: Text("Hello", { x: 10, y: 10, fontSize: "24" }) */
declare function Text(characters: string, props?: ShapeProps<import("@penpot/plugin-types").Text> | null): import("@penpot/plugin-types").Text;
/**
 * A board with props and children: Board({ name: "Card", width: 200, height: 120 }, child, …).
 * The children can also go in the props: Board({ name: "Card", children: [a, b] }).
 */
declare function Board(
  props?: ShapeProps<import("@penpot/plugin-types").Board> | null,
  ...children: import("@penpot/plugin-types").Shape[]
): import("@penpot/plugin-types").Board;
/**
 * An SVG as layers on the open page (or null if Penpot cannot read it).
 * Use it instead of penpot.createShapeFromSvg, which puts the new layer at
 * the page's 0,0 inside whatever board is there, even a component copy.
 */
declare function fromSvg(svg: string): import("@penpot/plugin-types").Group | null;
/** Groups layers: Group(a, b), Group({ name: "Icons" }, a, b) or Group({ name: "Icons", children: [a, b] }) */
declare function Group(...shapes: import("@penpot/plugin-types").Shape[]): import("@penpot/plugin-types").Group;
declare function Group(
  props: ShapeProps<import("@penpot/plugin-types").Group> | null,
  ...shapes: import("@penpot/plugin-types").Shape[]
): import("@penpot/plugin-types").Group;

// --- type checks --------------------------------------------------------------
type AnyShape = import("@penpot/plugin-types").Shape | null | undefined;
declare function isBoard(s: AnyShape): s is import("@penpot/plugin-types").Board;
declare function isRect(s: AnyShape): s is import("@penpot/plugin-types").Rectangle;
declare function isRectangle(s: AnyShape): s is import("@penpot/plugin-types").Rectangle;
declare function isEllipse(s: AnyShape): s is import("@penpot/plugin-types").Ellipse;
declare function isText(s: AnyShape): s is import("@penpot/plugin-types").Text;
declare function isGroup(s: AnyShape): s is import("@penpot/plugin-types").Group;
declare function isPath(s: AnyShape): s is import("@penpot/plugin-types").Path;
declare function isBool(s: AnyShape): s is import("@penpot/plugin-types").Boolean;
declare function isSvg(s: AnyShape): s is import("@penpot/plugin-types").SvgRaw;
/** An image layer, or a layer with an image fill. */
declare function isImage(s: AnyShape): boolean;
/** Has children: boards, groups, booleans. */
declare function isContainer(s: AnyShape): boolean;
declare function isComponentCopy(s: AnyShape): boolean;
declare function isComponentMain(s: AnyShape): boolean;

// --- finding -------------------------------------------------------------------
type Scope = import("@penpot/plugin-types").Shape | import("@penpot/plugin-types").Shape[] | null;
/** Every layer under `scope` (default: the open page) for which `predicate` is true. */
declare function find(predicate: (s: import("@penpot/plugin-types").Shape) => any, scope?: Scope): import("@penpot/plugin-types").Shape[];
/** The first such layer, or null. */
declare function findOne(predicate: (s: import("@penpot/plugin-types").Shape) => any, scope?: Scope): import("@penpot/plugin-types").Shape | null;
/** Calls `visitor` for every layer under `scope`; return false to skip a layer's children. */
declare function visit(scope: Scope, visitor: (s: import("@penpot/plugin-types").Shape) => any): void;

// --- animation and the view --------------------------------------------------------

type Easing = (t: number) => number;
interface Animate {
  /**
   * Calls f(seconds since start) about 60 times a second until it returns
   * (or throws) "STOP", you cancel it, or the run ends. Each frame changes
   * Penpot, so keep the number of layers small.
   */
  (f: (t: number) => void | "STOP" | undefined): Cancellable<void>;
  /** f(progress 0–1) over `seconds`, eased (default easeInOut); ends with f(1). */
  transition(seconds: number, f: (progress: number) => void): Cancellable<void>;
  transition(seconds: number, easing: Easing | null, f: (progress: number) => void): Cancellable<void>;
  readonly linear: Easing;
  readonly easeIn: Easing;
  readonly easeOut: Easing;
  readonly easeInOut: Easing;
  readonly easeInCubic: Easing;
  readonly easeOutCubic: Easing;
  readonly easeInOutCubic: Easing;
  readonly easeInSine: Easing;
  readonly easeOutSine: Easing;
  readonly easeInOutSine: Easing;
  readonly easeInExpo: Easing;
  readonly easeOutExpo: Easing;
  readonly easeInBack: Easing;
  readonly easeOutBack: Easing;
  readonly easeInOutBack: Easing;
  readonly easeOutElastic: Easing;
  readonly easeInOutElastic: Easing;
  readonly easeInBounce: Easing;
  readonly easeOutBounce: Easing;
}
declare const animate: Animate;

interface ViewState {
  center: { x: number; y: number };
  zoom: number;
}
/** penpot.viewport, plus save/restore, focus and animated moves. */
declare const viewport: {
  center: { x: number; y: number };
  zoom: number;
  readonly bounds: { x: number; y: number; width: number; height: number };
  zoomReset(): void;
  zoomToFitAll(): void;
  zoomIntoView(shapes: import("@penpot/plugin-types").Shape[]): void;
  /** Remembers the view; with autorestore (default) it comes back when the run ends. */
  save(autorestore?: boolean): ViewState;
  /** Back to the last save(), or to `state`. */
  restore(state?: ViewState | null): void;
  set(center: { x: number; y: number } | null, zoom?: number | null): void;
  /** Zooms to one or more layers. */
  focus(shapes: import("@penpot/plugin-types").Shape | import("@penpot/plugin-types").Shape[]): void;
  /** Moves (and zooms) over `seconds`. */
  setAnimated(center: { x: number; y: number } | null, zoom?: number | null, seconds?: number, easing?: Easing): Cancellable<void>;
  /** Zooms to layers over `seconds`. */
  focusAnimated(shapes: import("@penpot/plugin-types").Shape | import("@penpot/plugin-types").Shape[], seconds?: number, easing?: Easing): Cancellable<void>;
};

/** A slider in the panel; read it with `for await (const v of slider(…))`. */
interface Slider extends AsyncIterable<number> {
  /** The value now. */
  readonly value: number;
  /** Closes the slider; the loop over it ends. */
  close(): void;
}
/**
 * A slider in the panel. The loop gets each new value; when the script is
 * busy it skips to the newest. It ends with "Done" (or Stop).
 *
 * ```
 * for await (const size of slider({ label: "Size", min: 10, max: 200, value: 50 })) {
 *   rect.resize(size, size);
 * }
 * ```
 */
declare function slider(options?: { label?: string; min?: number; max?: number; step?: number; value?: number }): Slider;

// --- fetch through the plugin window ------------------------------------------

/** Options for fetchText, fetchJson and fetchData. */
interface FetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
}

/**
 * Gets a URL as text. Unlike `fetch`, the request goes out from the plugin
 * window, without the empty Authorization header Penpot's sandbox adds, so
 * more servers allow it. Throws on HTTP errors.
 */
declare function fetchText(url: string, init?: FetchOptions): Promise<string>;
/** Gets a URL as JSON (see fetchText). */
declare function fetchJson<T = any>(url: string, init?: FetchOptions): Promise<T>;
/** Gets a URL as bytes (see fetchText). */
declare function fetchData(url: string, init?: FetchOptions): Promise<Uint8Array>;

// --- workers and windows ------------------------------------------------------------

/**
 * The script's handle on a worker. It is also a promise that settles when the
 * worker closes, so `await w` waits for that. Workers end with the run.
 */
interface ScriptWorker extends PromiseLike<void> {
  /** Messages from the worker, if you prefer events to recv(). */
  onmessage: ((event: { type: "message"; data: any; origin: string }) => void) | null;
  /** The worker failed; it is then closed. */
  onerror: ((error: { message: string; lineno?: number }) => void) | null;
  onclose: (() => void) | null;
  /** Sends a copy of `data` to the worker (no shapes or functions). */
  postMessage(data: any): void;
  /** Same as postMessage. */
  send<T = any>(data: T): void;
  /** The next message from the worker. */
  recv<T = any>(): Promise<T>;
  /**
   * Sends `data` and waits for the answer: the worker's `onrequest` result,
   * or else its next `send`. Rejects after `timeout` ms, if given.
   */
  request<In = any, Out = any>(data: In, timeout?: number): Promise<Out>;
  /** Ends the worker. */
  terminate(): this;
  catch(onRejected?: (reason: any) => any): Promise<void>;
  finally(onFinally?: () => void): Promise<void>;
}

/** A worker shown in a window over the panel. */
interface ScriptWindow extends ScriptWorker {
  /** Moves and sizes the window (inside the plugin panel). */
  setFrame(x?: number, y?: number, width?: number, height?: number): void;
  /** Closes the window; same as terminate(). */
  close(): void;
}

/** The worker's side, `w` in createWorker(w => …). */
interface WorkerEnv {
  /** Messages from the script, if you prefer events to recv(). */
  onmessage: ((event: { type: "message"; data: any; origin: string }) => void) | null;
  /** Answers request(): return (or resolve to) the answer. */
  onrequest: ((request: { id: string; data: any }) => any) | null;
  send<T = any>(data: T): void;
  postMessage(data: any): void;
  recv<T = any>(): Promise<T>;
  /** Closes this worker. */
  close(): void;
  /**
   * Loads a library by URL, or an npm package by name from jsDelivr:
   * `const d3 = await w.import("d3@7")`. ES modules load as modules;
   * CommonJS and UMD files run with module/exports. Returns the exports.
   */
  import(spec: string): Promise<any>;
  importAll(...specs: string[]): Promise<any[]>;
  /** Runs classic scripts (UMD builds) by URL, one after the other. */
  importScripts(...urls: string[]): Promise<void>;
  /** A CommonJS or UMD file by URL; its module.exports. (w.import() falls back to this.) */
  importCommonJS(url: string): Promise<any>;
}

/** The worker's side in an iframe or window: with a full DOM. */
interface FrameWorkerEnv extends WorkerEnv {
  document: any;
  window: any;
  /** createElement("button", { onclick: () => … }, "Click me") */
  createElement(name: string, attrs?: Record<string, any> | null, ...children: any[]): any;
}

interface FrameOptions {
  /** Show the iframe in a window over the panel. */
  visible?: boolean;
  title?: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
}

/**
 * Runs a function in a Web Worker in the plugin window: heavy work without
 * freezing Penpot, and npm libraries via w.import(). The function cannot see
 * the script's variables and cannot use `penpot`; send it data instead.
 *
 * ```
 * const w = createWorker(async w => {
 *   const n = await w.recv();
 *   w.send(n * 2);
 * });
 * w.send(21);
 * print(await w.recv()); // 42
 * ```
 */
declare function createWorker(fn: ((w: WorkerEnv) => any) | string): ScriptWorker;
/** A worker in a hidden iframe: it has a DOM (for libraries such as D3). */
declare function createWorker(
  options: { iframe: true | (FrameOptions & { visible?: false }) },
  fn: ((w: FrameWorkerEnv) => any) | string,
): ScriptWorker;
/** A worker in an iframe shown as a window over the panel. */
declare function createWorker(
  options: { iframe: FrameOptions & { visible: true } },
  fn: ((w: FrameWorkerEnv) => any) | string,
): ScriptWindow;
declare function createWorker(options: { iframe?: false | null } | null, fn: ((w: WorkerEnv) => any) | string): ScriptWorker;

/**
 * Opens a window over the panel with its own page (a DOM) and runs `fn` in
 * it: a small UI for a script, a chart, a preview. `await win` waits until
 * it is closed; it closes when the run ends.
 */
declare function createWindow(fn: ((w: FrameWorkerEnv) => any) | string): ScriptWindow;
declare function createWindow(
  options: Omit<FrameOptions, "visible"> | null,
  fn: ((w: FrameWorkerEnv) => any) | string,
): ScriptWindow;

// What else the Penpot plugin sandbox provides (no DOM).
declare function setTimeout(handler: (...args: any[]) => void, timeout?: number): number;
declare function clearTimeout(id: number | undefined): void;
declare function setInterval(handler: (...args: any[]) => void, timeout?: number): number;
declare function clearInterval(id: number | undefined): void;
declare function fetch(
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<{
  ok: boolean;
  status: number;
  statusText: string;
  url: string;
  text(): Promise<string>;
  json(): Promise<any>;
}>;
declare function atob(data: string): string;
declare function btoa(data: string): string;
declare function structuredClone<T>(value: T): T;
declare const devicePixelRatio: number;
