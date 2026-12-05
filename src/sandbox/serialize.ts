/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { SNode } from "../protocol";

// Turns whatever a script returns or logs into plain data for postMessage.
//
// Penpot API objects (shapes, pages, components …) are proxies that cannot be
// cloned, and reading every getter of a shape would be slow and huge. They are
// sent as { id, name, type } instead. Cycles, very deep values and very long
// lists are cut off, so a careless `return penpot` never hangs the panel.

const MAX_DEPTH = 12;
const MAX_ITEMS = 500;
const MAX_STRING = 20_000;

export function serialize(value: unknown): SNode {
  return walk(value, 0, new Set());
}

function walk(value: unknown, depth: number, ancestors: Set<object>): SNode {
  switch (typeof value) {
    case "string":
      return {
        t: "prim",
        v: value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}… (${value.length} chars)` : value,
      };
    case "boolean":
      return { t: "prim", v: value };
    case "number":
      if (Number.isNaN(value)) return { t: "num", v: "NaN" };
      if (value === Infinity) return { t: "num", v: "Infinity" };
      if (value === -Infinity) return { t: "num", v: "-Infinity" };
      return { t: "prim", v: value };
    case "undefined":
      return { t: "undef" };
    case "bigint":
      return { t: "bigint", v: value.toString() };
    case "symbol":
      return { t: "symbol", v: value.toString() };
    case "function":
      return { t: "fn", name: value.name || "anonymous" };
  }
  if (value === null) return { t: "prim", v: null };

  const obj = value as object;
  if (ancestors.has(obj)) return { t: "circular" };
  if (depth >= MAX_DEPTH) return { t: "depth" };

  if (obj instanceof Error) {
    return { t: "err", name: safe(() => obj.name) ?? "Error", message: safe(() => obj.message) ?? "" };
  }
  if (obj instanceof Date) {
    const time = obj.getTime();
    return { t: "date", v: Number.isNaN(time) ? "Invalid Date" : obj.toISOString() };
  }
  if (obj instanceof Uint8Array) {
    return { t: "bytes", length: obj.length, base64: bytesToBase64(obj) };
  }
  if (obj instanceof ArrayBuffer) {
    return { t: "bytes", length: obj.byteLength, base64: bytesToBase64(new Uint8Array(obj)) };
  }

  ancestors.add(obj);
  try {
    if (Array.isArray(obj)) {
      return list(obj, depth, ancestors);
    }
    if (ArrayBuffer.isView(obj)) {
      return list(Array.from(obj as unknown as ArrayLike<number>), depth, ancestors, className(obj));
    }
    if (obj instanceof Map) {
      const entries: [string, SNode][] = [];
      let more = 0;
      for (const [k, v] of obj) {
        if (entries.length >= MAX_ITEMS) {
          more++;
          continue;
        }
        entries.push([keyLabel(k), walk(v, depth + 1, ancestors)]);
      }
      return { t: "obj", cls: `Map(${obj.size})`, entries, more: more || undefined };
    }
    if (obj instanceof Set) {
      return list([...obj], depth, ancestors, `Set(${obj.size})`);
    }
    if (isPlain(obj)) {
      return record(obj, depth, ancestors);
    }
    const ref = penpotRef(obj);
    if (ref) return ref;
    return record(obj, depth, ancestors, className(obj));
  } finally {
    ancestors.delete(obj);
  }
}

function list(items: unknown[], depth: number, ancestors: Set<object>, cls?: string): SNode {
  const shown = items.slice(0, MAX_ITEMS).map((item) => walk(item, depth + 1, ancestors));
  const more = items.length - shown.length;
  return { t: "arr", cls, items: shown, more: more > 0 ? more : undefined };
}

function record(obj: object, depth: number, ancestors: Set<object>, cls?: string): SNode {
  const keys = safe(() => Object.keys(obj)) ?? [];
  const entries: [string, SNode][] = [];
  for (const key of keys.slice(0, MAX_ITEMS)) {
    let child: unknown;
    try {
      child = (obj as Record<string, unknown>)[key];
    } catch (e) {
      entries.push([key, { t: "err", name: "Getter threw", message: String(e) }]);
      continue;
    }
    entries.push([key, walk(child, depth + 1, ancestors)]);
  }
  const more = keys.length - entries.length;
  return { t: "obj", cls, entries, more: more > 0 ? more : undefined };
}

function isPlain(obj: object): boolean {
  const proto = safe(() => Object.getPrototypeOf(obj));
  return proto === null || proto === Object.prototype;
}

/**
 * Penpot API objects have an `id` and a `name` or a `type` behind getters on
 * their prototype; plain data never looks like that.
 */
function penpotRef(obj: object): SNode | null {
  const o = obj as Record<string, unknown>;
  const id = safe(() => o.id);
  if (typeof id !== "string") return null;
  const name = safe(() => o.name);
  const type = safe(() => o.type);
  if (typeof name !== "string" && typeof type !== "string") return null;
  // A shape's page, so the panel can select it there: Penpot keeps it as
  // `$page` (a UUID object; not in the plugin types, so read it carefully).
  const page = typeof type === "string" ? safe(() => (o.$page as { uuid?: unknown } | undefined)?.uuid) : undefined;
  return {
    t: "ref",
    cls: className(obj) ?? kindOf(o),
    id,
    name: typeof name === "string" ? name : undefined,
    type: typeof type === "string" ? type : undefined,
    ...(typeof page === "string" ? { page } : {}),
  };
}

/** Penpot's proxies have generated class names, so tell the common ones apart by shape. */
function kindOf(o: Record<string, unknown>): string | undefined {
  const has = (key: string) => safe(() => key in o) === true;
  if (has("root") && has("getShapeById")) return "Page";
  if (has("mainInstance") && has("instance")) return "LibraryComponent";
  if (has("pages") && has("export")) return "File";
  if (has("components") && has("colors") && has("typographies")) return "Library";
  return undefined;
}

function className(obj: object): string | undefined {
  const name = safe(() => (obj as { constructor?: { name?: unknown } }).constructor?.name);
  if (typeof name !== "string" || name === "" || name === "Object") return undefined;
  // ClojureScript gensyms (G__123) and the generic proxy say nothing to a reader.
  if (/^G__\d+$/.test(name) || name.includes("$")) return undefined;
  return name;
}

function keyLabel(key: unknown): string {
  if (typeof key === "string") return key;
  if (key !== null && typeof key === "object") {
    const ref = penpotRef(key);
    if (ref && ref.t === "ref") return `${ref.type ?? ref.cls ?? "object"} ${ref.name ?? ref.id}`;
    return "[object]";
  }
  return String(key);
}

function safe<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

/** Same chunked encoding as the MCP runner, so large arrays don't blow the stack. */
export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk as unknown as number[]);
  }
  return btoa(binary);
}
