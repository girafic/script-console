/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { Board, Shape } from "@penpot/plugin-types";

// Script Console's small standard library: helpers a script gets as globals
// next to the MCP's. They only use the plugin API; nothing here is needed by
// MCP scripts, which keep running unchanged.

// --- data -------------------------------------------------------------------

/** JSON.stringify, pretty by default. */
export function jsonfmt(value: unknown, pretty: number | boolean = true): string {
  const indent = pretty === true ? 2 : pretty === false ? 0 : pretty;
  return JSON.stringify(value, null, indent) ?? "undefined";
}

/** JSON.parse that also takes comments and trailing commas. */
export function jsonparse(text: string): unknown {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === "\\") out += text[++i] ?? "";
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
    } else {
      out += c;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

export const Base64 = {
  encode(data: Uint8Array | ArrayBuffer | string): string {
    const bytes =
      typeof data === "string" ? utf8(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : data;
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000) as unknown as number[]);
    }
    return btoa(binary);
  },
  decode(encoded: string): Uint8Array {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  },
};

function utf8(text: string): Uint8Array {
  const out: number[] = [];
  for (const ch of text) {
    let c = ch.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else {
      out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
  }
  return new Uint8Array(out);
}

/**
 * Bytes from a list of numbers, a buffer, or a description such as
 * "FF a7 0x9, 4" (hex, whitespace and commas ignored).
 */
export function Bytes(input: string | ArrayLike<number> | ArrayBuffer | Iterable<number>): Uint8Array {
  if (typeof input === "string") {
    const parts = input.split(/[\s,]+/).filter(Boolean);
    return new Uint8Array(parts.map((p) => parseInt(p.replace(/^0x/i, ""), 16)));
  }
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  return Uint8Array.from(input as Iterable<number>);
}

interface FileTypeInfo {
  type: string;
  exts: string[];
  description?: string;
}

const SIGNATURES: { bytes: number[]; info: FileTypeInfo }[] = [
  { bytes: [0x89, 0x50, 0x4e, 0x47], info: { type: "image/png", exts: ["png"] } },
  { bytes: [0xff, 0xd8, 0xff], info: { type: "image/jpeg", exts: ["jpg", "jpeg"] } },
  { bytes: [0x47, 0x49, 0x46, 0x38], info: { type: "image/gif", exts: ["gif"] } },
  { bytes: [0x25, 0x50, 0x44, 0x46], info: { type: "application/pdf", exts: ["pdf"] } },
  { bytes: [0x50, 0x4b, 0x03, 0x04], info: { type: "application/zip", exts: ["zip"] } },
  { bytes: [0x52, 0x49, 0x46, 0x46], info: { type: "image/webp", exts: ["webp"], description: "RIFF (WebP)" } },
];

const EXT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  json: "application/json",
  js: "text/javascript",
  ts: "text/typescript",
  txt: "text/plain",
  csv: "text/csv",
  html: "text/html",
  css: "text/css",
  zip: "application/zip",
};

/** The type of data (from its first bytes) or of a file name (from its extension). */
export function fileType(data: string | ArrayLike<number> | ArrayBuffer): FileTypeInfo | null {
  if (typeof data === "string") {
    const ext = Path.ext(data).toLowerCase();
    return EXT_TYPES[ext] ? { type: EXT_TYPES[ext], exts: [ext] } : null;
  }
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
  for (const { bytes: sig, info } of SIGNATURES) {
    if (sig.every((b, i) => bytes[i] === b)) return info;
  }
  const head = String.fromCharCode(...Array.from({ length: Math.min(bytes.length, 200) }, (_, i) => bytes[i]))
    .trimStart()
    .toLowerCase();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) {
    return { type: "image/svg+xml", exts: ["svg"] };
  }
  return null;
}

export const Path = {
  ext(name: string): string {
    const base = Path.base(name);
    const i = base.lastIndexOf(".");
    return i > 0 ? base.slice(i + 1) : "";
  },
  dir(path: string): string {
    const clean = Path.clean(path);
    const i = clean.lastIndexOf("/");
    return i < 0 ? "." : i === 0 ? "/" : clean.slice(0, i);
  },
  base(path: string): string {
    const parts = path.split("/").filter(Boolean);
    return parts.length ? parts[parts.length - 1] : path.startsWith("/") ? "/" : "";
  },
  clean(path: string): string {
    const abs = path.startsWith("/");
    const out: string[] = [];
    for (const part of path.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (out.length && out[out.length - 1] !== "..") out.pop();
        else if (!abs) out.push("..");
      } else {
        out.push(part);
      }
    }
    return (abs ? "/" : "") + out.join("/") || (abs ? "/" : ".");
  },
  isAbs(path: string): boolean {
    return path.startsWith("/");
  },
  join(...paths: (string | string[])[]): string {
    return Path.clean(paths.flat().join("/"));
  },
  split(path: string): string[] {
    return path.split(/\/+/);
  },
};

// --- sequences --------------------------------------------------------------

/** Numbers from start to end (not included), by step: range(5), range(2, 10, 2). */
export function range(start: number, end?: number, step = 1) {
  if (end === undefined) {
    end = start;
    start = 0;
  }
  if (step === 0) throw new Error("range: step cannot be 0");
  const from = start;
  const to = end;
  const length = Math.max(0, Math.ceil((to - from) / step));
  const at = (i: number) => (i >= 0 && i < length ? from + i * step : undefined);
  const seq = {
    length,
    *[Symbol.iterator]() {
      for (let i = 0; i < length; i++) yield from + i * step;
    },
    at,
    array: () => Array.from(seq),
    map: <R>(f: (value: number, index: number) => R) => Array.from(seq, (v, i) => f(v, i)),
    join: (glue = ",") => Array.from(seq).join(glue),
  };
  return seq;
}

// --- colours --------------------------------------------------------------------

const hex2 = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0");

/** A colour from 0–255 values: rgb(255, 128, 0) → "#ff8000". */
export function rgb(r: number, g: number, b: number): string {
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}

/** A colour from hue 0–360, saturation and lightness 0–100: hsl(200, 80, 50). */
export function hsl(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return rgb(f(0), f(8), f(4));
}

/** A solid fill for `shape.fills`. */
export function fill(color: string, opacity = 1) {
  return { fillColor: color, fillOpacity: opacity };
}

/** A solid stroke for `shape.strokes`. */
export function stroke(color: string, width = 1, opacity = 1) {
  return {
    strokeColor: color,
    strokeWidth: width,
    strokeOpacity: opacity,
    strokeStyle: "solid" as const,
    strokeAlignment: "center" as const,
  };
}

export const COLORS = {
  BLACK: "#000000",
  WHITE: "#ffffff",
  GREY: "#808080",
  GRAY: "#808080",
  RED: "#ff0000",
  GREEN: "#00ff00",
  BLUE: "#0000ff",
  CYAN: "#00ffff",
  MAGENTA: "#ff00ff",
  YELLOW: "#ffff00",
  ORANGE: "#ff8000",
};

// --- shapes -----------------------------------------------------------------------

type Props = Record<string, unknown>;

/** Sets props on a shape: width/height through resize, the rest as they are. */
function assign<T extends Shape>(shape: T, props: Props | null | undefined): T {
  if (!props) return shape;
  const { width, height, ...rest } = props as Props & { width?: number; height?: number };
  if (width !== undefined || height !== undefined) {
    shape.resize(Number(width ?? shape.width), Number(height ?? shape.height));
  }
  for (const [key, value] of Object.entries(rest)) {
    (shape as unknown as Props)[key] = value;
  }
  return shape;
}

function adopt(parent: Board, children: Shape[]): void {
  for (const child of children.flat()) parent.appendChild(child);
}

export const shapes = {
  /** Rectangle({ x, y, width, height, fills: [fill("#f00")], name }) */
  Rectangle: (props?: Props | null) => assign(penpot.createRectangle(), props),
  Ellipse: (props?: Props | null) => assign(penpot.createEllipse(), props),
  /** Text("Hello", { x, y, fontSize: "24" }) */
  Text: (characters: string, props?: Props | null) => {
    const text = penpot.createText(characters);
    if (!text) throw new Error("Penpot could not make the text layer.");
    return assign(text, props);
  },
  /** Board({ name, width, height }, child, child…) */
  Board: (props?: Props | null, ...children: Shape[]) => {
    const board = assign(penpot.createBoard(), props);
    adopt(board, children);
    return board;
  },
  /** Group(shape, shape…) or Group({ name }, shape, shape…) */
  Group: (...args: (Props | Shape | null)[]) => {
    const first = args[0];
    const hasProps = first === null || (typeof first === "object" && !("type" in (first as object)));
    const props = hasProps ? (first as Props | null) : null;
    const members = (hasProps ? args.slice(1) : args) as Shape[];
    const group = penpot.group(members.flat());
    if (!group) throw new Error("Penpot could not group these layers.");
    return assign(group, props);
  },
};

// --- type checks --------------------------------------------------------------

const typeIs = (type: string) => (s: unknown) => !!s && (s as Shape).type === type;

export const guards = {
  isBoard: typeIs("board"),
  isRect: typeIs("rectangle"),
  isRectangle: typeIs("rectangle"),
  isEllipse: typeIs("ellipse"),
  isText: typeIs("text"),
  isGroup: typeIs("group"),
  isPath: typeIs("path"),
  isBool: typeIs("boolean"),
  isSvg: typeIs("svg-raw"),
  /** An image layer, or a layer with an image fill. */
  isImage: (s: unknown) => {
    const shape = s as Shape | null;
    if (!shape) return false;
    if (shape.type === "image") return true;
    const fills = (shape as { fills?: unknown }).fills;
    return Array.isArray(fills) && fills.some((f) => f && (f as { fillImage?: unknown }).fillImage);
  },
  /** Has children: boards, groups, booleans. */
  isContainer: (s: unknown) => !!s && Array.isArray((s as { children?: unknown }).children),
  isComponentCopy: (s: unknown) => !!s && (s as Shape).isComponentCopyInstance?.() === true,
  isComponentMain: (s: unknown) => !!s && (s as Shape).isComponentMainInstance?.() === true,
};

// --- finding ------------------------------------------------------------------------

const pageRoot = () => penpot.currentPage?.root ?? null;

/** Every layer under `scope` (default: the open page) for which `predicate` is true. */
export function find(predicate: (s: Shape) => unknown, scope?: Shape | Shape[] | null): Shape[] {
  const out: Shape[] = [];
  visit(scope ?? pageRoot(), (s) => {
    if (predicate(s)) out.push(s);
  });
  return out;
}

/** The first layer under `scope` (default: the open page) for which `predicate` is true. */
export function findOne(predicate: (s: Shape) => unknown, scope?: Shape | Shape[] | null): Shape | null {
  let found: Shape | null = null;
  visit(scope ?? pageRoot(), (s) => {
    if (found) return false;
    if (predicate(s)) {
      found = s;
      return false;
    }
    return undefined;
  });
  return found;
}

/**
 * Calls `visitor` for every layer under `scope` (not `scope` itself, unless
 * it is a list). Return false to skip a layer's children.
 */
export function visit(scope: Shape | Shape[] | null, visitor: (s: Shape) => unknown): void {
  const walk = (shape: Shape) => {
    const children = (shape as { children?: Shape[] }).children;
    if (!Array.isArray(children)) return;
    for (const child of children) {
      if (visitor(child) !== false) walk(child);
    }
  };
  if (Array.isArray(scope)) {
    for (const s of scope) if (visitor(s) !== false) walk(s);
  } else if (scope) {
    walk(scope);
  }
}

// --- checks ----------------------------------------------------------------------

/** Throws (and so stops the script) when `condition` is false. */
export function assert(condition: unknown, ...message: unknown[]): asserts condition {
  if (!condition) {
    const text = message.length ? message.map((m) => (typeof m === "string" ? m : jsonfmt(m, false))).join(" ") : "";
    const error = new Error(text ? `Assertion failed: ${text}` : "Assertion failed");
    error.name = "AssertionError";
    throw error;
  }
}

// --- easing (for animate.transition) ----------------------------------------------

const pow = Math.pow;
const c1 = 1.70158;
const c2 = c1 * 1.525;
const c3 = c1 + 1;
const c4 = (2 * Math.PI) / 3;
const c5 = (2 * Math.PI) / 4.5;
const bounceOut = (x: number) => {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
};

/** Timing functions: progress 0–1 in, position 0–1 out. See easings.net. */
export const easings = {
  linear: (x: number) => x,
  easeIn: (x: number) => x * x,
  easeOut: (x: number) => 1 - (1 - x) * (1 - x),
  easeInOut: (x: number) => (x < 0.5 ? 2 * x * x : 1 - pow(-2 * x + 2, 2) / 2),
  easeInCubic: (x: number) => x * x * x,
  easeOutCubic: (x: number) => 1 - pow(1 - x, 3),
  easeInOutCubic: (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - pow(-2 * x + 2, 3) / 2),
  easeInSine: (x: number) => 1 - Math.cos((x * Math.PI) / 2),
  easeOutSine: (x: number) => Math.sin((x * Math.PI) / 2),
  easeInOutSine: (x: number) => -(Math.cos(Math.PI * x) - 1) / 2,
  easeInExpo: (x: number) => (x === 0 ? 0 : pow(2, 10 * x - 10)),
  easeOutExpo: (x: number) => (x === 1 ? 1 : 1 - pow(2, -10 * x)),
  easeInBack: (x: number) => c3 * x * x * x - c1 * x * x,
  easeOutBack: (x: number) => 1 + c3 * pow(x - 1, 3) + c1 * pow(x - 1, 2),
  easeInOutBack: (x: number) =>
    x < 0.5
      ? (pow(2 * x, 2) * ((c2 + 1) * 2 * x - c2)) / 2
      : (pow(2 * x - 2, 2) * ((c2 + 1) * (x * 2 - 2) + c2) + 2) / 2,
  easeOutElastic: (x: number) =>
    x === 0 ? 0 : x === 1 ? 1 : pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1,
  easeInOutElastic: (x: number) =>
    x === 0
      ? 0
      : x === 1
        ? 1
        : x < 0.5
          ? -(pow(2, 20 * x - 10) * Math.sin((20 * x - 11.125) * c5)) / 2
          : (pow(2, -20 * x + 10) * Math.sin((20 * x - 11.125) * c5)) / 2 + 1,
  easeOutBounce: bounceOut,
  easeInBounce: (x: number) => 1 - bounceOut(1 - x),
};
