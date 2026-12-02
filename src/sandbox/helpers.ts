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
// CSS colour names, as "name:rrggbb" pairs.
const NAMED = new Map(
  [
    "aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc",
    "bisque:ffe4c4 black:000000 blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a",
    "burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00 chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed",
    "cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b darkcyan:008b8b darkgoldenrod:b8860b",
    "darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b darkmagenta:8b008b darkolivegreen:556b2f",
    "darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b",
    "darkslategray:2f4f4f darkslategrey:2f4f4f darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff",
    "dimgray:696969 dimgrey:696969 dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22",
    "fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080",
    "green:008000 greenyellow:adff2f grey:808080 honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c",
    "indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5 lawngreen:7cfc00",
    "lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff lightgoldenrodyellow:fafad2 lightgray:d3d3d3",
    "lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa",
    "lightslategray:778899 lightslategrey:778899 lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32",
    "linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa mediumblue:0000cd mediumorchid:ba55d3",
    "mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee mediumspringgreen:00fa9a mediumturquoise:48d1cc mediumvioletred:c71585",
    "midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead navy:000080",
    "oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6",
    "palegoldenrod:eee8aa palegreen:98fb98 paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9",
    "peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6 purple:800080 rebeccapurple:663399",
    "red:ff0000 rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460",
    "seagreen:2e8b57 seashell:fff5ee sienna:a0522d silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd",
    "slategray:708090 slategrey:708090 snow:fffafa springgreen:00ff7f steelblue:4682b4 tan:d2b48c",
    "teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee wheat:f5deb3",
    "white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32",
  ]
    .join(" ")
    .split(" ")
    .map((pair) => pair.split(":") as [string, string]),
);

const byteHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

/** "50%" → 0.5 · 255 for colour channels, "0.5" stays 0.5 for alpha. */
function channel(part: string, scale: number): number {
  const p = part.trim();
  return p.endsWith("%") ? (parseFloat(p) / 100) * scale : parseFloat(p);
}

/**
 * A colour as Penpot wants it: "#rrggbb", and its alpha. Penpot only takes
 * six hex digits: it reads "#eee" as "#000eee" (a bright blue) and refuses
 * "white". So short hex, "#rrggbbaa", CSS colour names, rgb()/rgba() and
 * hsl()/hsla() are turned into it. Anything else comes back as it is.
 */
export function hexColor(color: string): { color: string; alpha: number } {
  const c = String(color).trim().toLowerCase();
  let m = c.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])([0-9a-f])?$/);
  if (m) return { color: `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`, alpha: m[4] ? parseInt(m[4] + m[4], 16) / 255 : 1 };
  m = c.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/);
  if (m) return { color: `#${m[1]}`, alpha: m[2] ? parseInt(m[2], 16) / 255 : 1 };
  const named = NAMED.get(c);
  if (named) return { color: `#${named}`, alpha: 1 };
  if (c === "transparent") return { color: "#000000", alpha: 0 };
  m = c.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const [r, g, b, a] = m[1].split(/[\s,/]+/).filter(Boolean);
    return { color: `#${byteHex(channel(r, 255))}${byteHex(channel(g, 255))}${byteHex(channel(b, 255))}`, alpha: a === undefined ? 1 : channel(a, 1) };
  }
  m = c.match(/^hsla?\(([^)]+)\)$/);
  if (m) {
    const [hRaw, sRaw, lRaw, a] = m[1].split(/[\s,/]+/).filter(Boolean);
    const h = (((parseFloat(hRaw) % 360) + 360) % 360) / 360;
    const s = parseFloat(sRaw) / 100;
    const l = parseFloat(lRaw) / 100;
    const k = (n: number) => (n + h * 12) % 12;
    const f = (n: number) => l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return { color: `#${byteHex(f(0) * 255)}${byteHex(f(8) * 255)}${byteHex(f(4) * 255)}`, alpha: a === undefined ? 1 : channel(a, 1) };
  }
  return { color: String(color).trim(), alpha: 1 };
}

/** A colour as "#rrggbb" (see hexColor): hex("white") is "#ffffff". */
export function hex(color: string): string {
  return hexColor(color).color;
}

export function fill(color: string, opacity = 1) {
  const { color: hex, alpha } = hexColor(color);
  return { fillColor: hex, fillOpacity: opacity * alpha };
}

/** A solid stroke for `shape.strokes`. */
export function stroke(color: string, width = 1, opacity = 1) {
  const { color: hex, alpha } = hexColor(color);
  return {
    strokeColor: hex,
    strokeWidth: width,
    strokeOpacity: opacity * alpha,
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

// Penpot's `children` setter only reorders the layers already inside, so a
// `children` list in the props of Board() or Group() means "put these in".
function splitChildren(props: Props | null | undefined): { children: Shape[]; rest: Props | null } {
  if (!props || !("children" in props)) return { children: [], rest: props ?? null };
  const { children, ...rest } = props as Props & { children?: unknown };
  const list = Array.isArray(children) ? (children.flat() as Shape[]) : children ? [children as Shape] : [];
  return { children: list, rest };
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
  /**
   * penpot.createShapeFromSvg, but the new layer lands on the page itself.
   * Penpot puts it at the page's 0,0, inside whatever board is there, even
   * a component copy, which it could not leave again. A tiny board on top
   * there catches it first, and goes again.
   */
  fromSvg: (svg: string) => {
    const page = penpot.currentPage;
    if (!page) throw new Error("No page is open.");
    const catcher = penpot.createBoard();
    catcher.name = "svg catcher";
    catcher.x = 0;
    catcher.y = 0;
    catcher.resize(1, 1);
    catcher.fills = [];
    try {
      const shape = penpot.createShapeFromSvg(String(svg));
      if (!shape) return null;
      (page.root as Board).appendChild(shape);
      return shape;
    } finally {
      catcher.remove();
    }
  },
  /** Board({ name, width, height }, child, child…); children: [...] in the props works too. */
  Board: (props?: Props | null, ...children: Shape[]) => {
    const { children: listed, rest } = splitChildren(props);
    const board = assign(penpot.createBoard(), rest);
    adopt(board, [...listed, ...children]);
    return board;
  },
  /** Group(shape, shape…) or Group({ name }, shape, shape…); children: [...] in the props works too. */
  Group: (...args: (Props | Shape | null)[]) => {
    const first = args[0];
    const hasProps = first === null || (typeof first === "object" && !("type" in (first as object)));
    const { children: listed, rest } = splitChildren(hasProps ? (first as Props | null) : null);
    const members = [...listed, ...((hasProps ? args.slice(1) : args) as Shape[])];
    const group = penpot.group(members.flat());
    if (!group) throw new Error("Penpot could not group these layers.");
    return assign(group, rest);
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
