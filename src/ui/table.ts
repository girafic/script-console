/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// A result as a table: an array of objects (or arrays), or an object of
// objects, the way console.table shows them. Sorting and CSV for the panel.

import type { SNode } from "../protocol";
import { inline, toPlain } from "./snode";

export interface Table {
  /** The first column's heading: "#" for an array, "key" for an object. */
  index: string;
  columns: string[];
  rows: { key: string; cells: (SNode | null)[] }[];
  /** Rows the result left out (a long array is cut short when it is sent). */
  more: number;
}

const MAX_COLUMNS = 40;

/** The fields of one row, or null when it is no object or array. */
function fields(node: SNode): [string, SNode][] | null {
  if (node.t === "obj") return node.entries;
  if (node.t === "arr") return node.items.map((item, i) => [String(i), item]);
  // Layers (selection() and the like) stay a tree of links to click.
  return null;
}

/** A table for `node`, or null when it is not one (fewer than one row, or rows that are not objects). */
export function tableOf(node: SNode | undefined): Table | null {
  if (!node) return null;
  let rows: [string, SNode][];
  let index: string;
  if (node.t === "arr") {
    rows = node.items.map((item, i) => [String(i), item]);
    index = "#";
  } else if (node.t === "obj") {
    rows = node.entries;
    index = "key";
  } else return null;
  if (rows.length === 0) return null;
  const parsed = rows.map(([key, value]) => ({ key, fields: fields(value) }));
  if (parsed.some((r) => r.fields === null)) return null;
  // An object whose values are plain fields is one record, not a table.
  if (node.t === "obj" && parsed.every((r) => r.fields!.length === 0)) return null;
  const columns: string[] = [];
  for (const r of parsed) for (const [k] of r.fields!) if (!columns.includes(k) && columns.length < MAX_COLUMNS) columns.push(k);
  if (columns.length === 0) return null;
  return {
    index,
    columns,
    rows: parsed.map((r) => {
      const map = new Map(r.fields!);
      return { key: r.key, cells: columns.map((c) => map.get(c) ?? null) };
    }),
    more: node.t === "arr" ? (node.more ?? 0) : (node.more ?? 0),
  };
}

/** What a cell shows: text as it is, numbers, names of layers; nested values in one line. */
export function cellText(node: SNode | null): string {
  if (!node) return "";
  switch (node.t) {
    case "prim":
      return node.v === null ? "null" : String(node.v);
    case "undef":
      return "";
    case "ref":
      return node.name ?? node.id ?? "";
    case "date":
    case "num":
    case "bigint":
      return node.v;
    case "err":
      return `${node.name}: ${node.message}`;
    default:
      return inline(node, 60);
  }
}

const numberOf = (node: SNode | null): number | null =>
  node && node.t === "prim" && typeof node.v === "number" ? node.v : null;

/** The rows sorted by a column (-1: by the index), numbers as numbers, text by the reader's language. */
export function sortRows(table: Table, column: number, descending: boolean): Table["rows"] {
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const value = (row: Table["rows"][number]) => (column < 0 ? null : row.cells[column]);
  const sorted = [...table.rows].sort((a, b) => {
    if (column < 0) return collator.compare(a.key, b.key);
    const x = value(a), y = value(b);
    const nx = numberOf(x), ny = numberOf(y);
    if (nx !== null && ny !== null) return nx - ny;
    // Empty cells last.
    const tx = cellText(x), ty = cellText(y);
    if (!tx !== !ty) return tx ? -1 : 1;
    return collator.compare(tx, ty);
  });
  return descending ? sorted.reverse() : sorted;
}

const csvCell = (text: string) => (/[",\n\r;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/** The table as CSV, with the index column first. */
export function toCsv(table: Table, rows = table.rows): string {
  const lines = [[table.index, ...table.columns], ...rows.map((r) => [r.key, ...r.cells.map(cellText)])];
  return lines.map((line) => line.map(csvCell).join(",")).join("\n") + "\n";
}

/** The table as JSON: an array of objects (with the key when it was an object of rows). */
export function toTableJson(table: Table, rows = table.rows): string {
  const records = rows.map((r) => {
    const record: Record<string, unknown> = table.index === "key" ? { key: r.key } : {};
    table.columns.forEach((c, i) => {
      const cell = r.cells[i];
      if (cell) record[c] = toPlain(cell);
    });
    return record;
  });
  return JSON.stringify(records, null, 2) + "\n";
}
