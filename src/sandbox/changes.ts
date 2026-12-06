/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { Shape } from "@penpot/plugin-types";
import type { ChangeItem, ChangeReport } from "../protocol";

// What a run changed: a snapshot of the layers before the script and one
// after, compared. The plugin API cannot undo, so this only reports (⌘Z in
// Penpot takes the run back). Big files are compared on the open page only,
// or not at all, so a run does not wait long for its report.

/** Layers read at most, over all pages compared. */
const LIMIT = 4000;
/** Items in a report at most. */
const MAX_ITEMS = 200;

type Value = string | number | boolean | null;
interface Snap {
  page: string;
  pageName: string;
  name: string;
  type: string;
  parent: string | null;
  props: Record<string, Value>;
}
export interface Snapshot {
  /** The file it was taken in: a script may open another (penpotMgmt). */
  file: string | null;
  scope: "file" | "page";
  pages: string[];
  shapes: Map<string, Snap>;
}

const round = (n: unknown) => (typeof n === "number" ? Math.round(n * 100) / 100 : null);

function read<T>(f: () => T): T | null {
  try {
    const v = f();
    return v === undefined ? null : v;
  } catch {
    return null;
  }
}

const json = (v: unknown): Value => {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return v; // "mixed"
  try {
    return JSON.stringify(v);
  } catch {
    return null;
  }
};

function propsOf(s: Shape): Record<string, Value> {
  const any = s as unknown as Record<string, unknown>;
  const p: Record<string, Value> = {
    name: s.name,
    parent: read(() => s.parent?.id ?? null),
    index: read(() => s.parentIndex),
    x: round(s.x),
    y: round(s.y),
    width: round(s.width),
    height: round(s.height),
    rotation: round(read(() => s.rotation)),
    opacity: round(read(() => s.opacity)),
    hidden: read(() => s.hidden) as Value,
    blocked: read(() => s.blocked) as Value,
    fills: json(read(() => s.fills)),
    strokes: json(read(() => s.strokes)),
    shadows: json(read(() => s.shadows)),
    borderRadius: round(read(() => any.borderRadius)),
  };
  if (s.type === "text") {
    p.characters = read(() => any.characters) as Value;
    p.fontSize = json(read(() => any.fontSize));
    p.fontFamily = json(read(() => any.fontFamily));
    p.fontWeight = json(read(() => any.fontWeight));
  }
  if (s.type === "board") {
    p.showInViewMode = read(() => any.showInViewMode) as Value;
    p.layout = read(() => (any.flex ? "flex" : any.grid ? "grid" : "none")) as Value;
  }
  return p;
}

type PageLike = { id: string; name: string; root: Shape };

/** All layers under `root`, depth first; stops counting past `limit`. */
function collect(root: Shape, limit: number): Shape[] | null {
  const out: Shape[] = [];
  const walk = (s: Shape): boolean => {
    const children = read(() => (s as unknown as { children?: Shape[] }).children) ?? [];
    for (const child of children) {
      out.push(child);
      if (out.length > limit) return false;
      if (!walk(child)) return false;
    }
    return true;
  };
  return walk(root) ? out : null;
}

/** The layers of every page, or of the open page when the file is big; null when too big. */
export function takeSnapshot(): Snapshot | null {
  const current = penpot.currentPage as unknown as PageLike | null;
  if (!current) return null;
  const pages = (read(() => penpot.currentFile?.pages) ?? [current]) as unknown as PageLike[];
  const take = (list: PageLike[], scope: "file" | "page"): Snapshot | null => {
    const shapes = new Map<string, Snap>();
    let budget = LIMIT;
    for (const page of list) {
      const layers = collect(page.root, budget);
      if (!layers) return null;
      budget -= layers.length;
      for (const s of layers) {
        shapes.set(s.id, {
          page: page.id,
          pageName: page.name,
          name: s.name,
          type: s.type,
          parent: read(() => s.parent?.id ?? null),
          props: propsOf(s),
        });
      }
    }
    return { file: read(() => penpot.currentFile?.id ?? null), scope, pages: list.map((p) => p.id), shapes };
  };
  return take(pages, "file") ?? take([current], "page");
}

/** Colours of fills or strokes, for people: "#ff0000, gradient". */
function paints(v: Value): string {
  if (typeof v !== "string" || !v.startsWith("[")) return v === null ? "none" : String(v);
  try {
    const list = JSON.parse(v) as Record<string, unknown>[];
    if (list.length === 0) return "none";
    return list
      .map((f) =>
        f.fillImage ? "image" : f.fillColorGradient || f.strokeColorGradient ? "gradient" : String(f.fillColor ?? f.strokeColor ?? "?"),
      )
      .join(", ");
  } catch {
    return v;
  }
}

function show(key: string, v: Value): string {
  if (key === "fills" || key === "strokes") return paints(v);
  if (key === "shadows") {
    try {
      const n = typeof v === "string" ? (JSON.parse(v) as unknown[]).length : 0;
      return n === 0 ? "none" : `${n} shadow${n === 1 ? "" : "s"}`;
    } catch {
      return String(v);
    }
  }
  if (v === null) return "–";
  const s = typeof v === "string" ? JSON.stringify(v) : String(v);
  return s.length > 60 ? `${s.slice(0, 57)}…"` : s;
}

/** What changed between two snapshots of the same pages. */
export function compare(before: Snapshot, after: Snapshot): ChangeReport {
  const items: ChangeItem[] = [];
  let changed = 0;
  let created = 0;
  let deleted = 0;
  // Layer order: among siblings that are there before and after, the fewest
  // layers that moved (all but the longest run that kept its order). So
  // one layer brought to the front is one change, not every sibling.
  const reordered = new Map<string, { from: number; to: number }>();
  const siblings = new Map<string, string[]>();
  for (const [id, a] of after.shapes) {
    const b = before.shapes.get(id);
    if (!b || !a.parent || a.parent !== b.parent) continue;
    const list = siblings.get(a.parent) ?? [];
    list.push(id);
    siblings.set(a.parent, list);
  }
  for (const ids of siblings.values()) {
    const byBefore = [...ids].sort((x, y) => Number(before.shapes.get(x)!.props.index) - Number(before.shapes.get(y)!.props.index));
    const byAfter = [...ids].sort((x, y) => Number(after.shapes.get(x)!.props.index) - Number(after.shapes.get(y)!.props.index));
    const rankBefore = new Map(byBefore.map((id, i) => [id, i]));
    const kept = new Set(longestIncreasing(byAfter.map((id) => rankBefore.get(id)!)).map((i) => byAfter[i]));
    // (Among equally long runs, keep the one where most layers stayed put.)
    byAfter.forEach((id, i) => {
      if (!kept.has(id)) reordered.set(id, { from: rankBefore.get(id)! + 1, to: i + 1 });
    });
  }
  const moved = new Map<string, { dx: number; dy: number }>();
  for (const [id, a] of after.shapes) {
    const b = before.shapes.get(id);
    if (!b) continue;
    const dx = Number(a.props.x) - Number(b.props.x);
    const dy = Number(a.props.y) - Number(b.props.y);
    if (dx || dy) moved.set(id, { dx, dy });
  }
  for (const [id, a] of after.shapes) {
    const b = before.shapes.get(id);
    if (!b) {
      // A new layer inside a new layer is part of it.
      if (a.parent && !before.shapes.has(a.parent) && after.shapes.has(a.parent)) continue;
      created++;
      const inside = [...after.shapes.values()].filter((s) => s.parent === id).length;
      items.push({ id, page: a.page, pageName: a.pageName, name: a.name, type: a.type, kind: "created", inside });
      continue;
    }
    const props: { key: string; from: string; to: string }[] = [];
    // A layer that moved with its parent did not move by itself.
    const own = moved.get(id);
    const withParent = own && a.parent && moved.get(a.parent);
    for (const key of Object.keys(a.props)) {
      if (a.props[key] === b.props[key]) continue;
      if ((key === "x" || key === "y") && withParent && withParent.dx === own.dx && withParent.dy === own.dy) continue;
      if (key === "index") continue;
      props.push({ key, from: show(key, b.props[key]), to: show(key, a.props[key]) });
    }
    const order = reordered.get(id);
    if (order) props.push({ key: "order", from: String(order.from), to: String(order.to) });
    if (props.length > 0) {
      changed++;
      items.push({ id, page: a.page, pageName: a.pageName, name: a.name, type: a.type, kind: "changed", props });
    }
  }
  for (const [id, b] of before.shapes) {
    if (after.shapes.has(id)) continue;
    if (b.parent && !after.shapes.has(b.parent) && before.shapes.has(b.parent)) continue;
    deleted++;
    items.push({ id, page: b.page, pageName: b.pageName, name: b.name, type: b.type, kind: "deleted" });
  }
  return {
    scope: before.scope,
    changed,
    created,
    deleted,
    items: items.slice(0, MAX_ITEMS),
    truncated: Math.max(0, items.length - MAX_ITEMS),
  };
}

/**
 * Positions in `values` (a permutation of 0..n-1: each layer's old place,
 * in the new order) of a longest increasing subsequence: the layers that
 * kept their order. Of several, the one with the most layers still at their
 * old place, so a swap of two lists the two, not a third that stayed.
 */
function longestIncreasing(values: number[]): number[] {
  const n = values.length;
  if (n > 2000) return fastLongestIncreasing(values);
  const length = new Array<number>(n).fill(1);
  const stayed: number[] = values.map((v, i) => (v === i ? 1 : 0));
  const previous = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < i; j++) {
      if (values[j] >= values[i]) continue;
      const len = length[j] + 1;
      const st = stayed[j] + (values[i] === i ? 1 : 0);
      if (len > length[i] || (len === length[i] && st > stayed[i])) {
        length[i] = len;
        stayed[i] = st;
        previous[i] = j;
      }
    }
  }
  let best = -1;
  for (let i = 0; i < n; i++) {
    if (best < 0 || length[i] > length[best] || (length[i] === length[best] && stayed[i] > stayed[best])) best = i;
  }
  const out: number[] = [];
  for (let i = best; i >= 0; i = previous[i]) out.push(i);
  return out.reverse();
}

/** The same for long sibling lists, in n log n, without the tie-break. */
function fastLongestIncreasing(values: number[]): number[] {
  const tails: number[] = [];
  const previous: number[] = new Array(values.length).fill(-1);
  for (let i = 0; i < values.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (values[tails[mid]] < values[i]) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) previous[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const out: number[] = [];
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = previous[i]) out.push(i);
  return out.reverse();
}
