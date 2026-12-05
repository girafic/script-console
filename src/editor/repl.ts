/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { parse } from "acorn";

// A line typed in the console under the output runs as a script of its own.
// As in a browser's console, its last expression is the result:
// `selection().length` returns the number, `const s = selection(); s[0]`
// returns the first layer, and `{ a: 1 }` is an object, not a block.

type Parsed = { body: { type: string; start: number; end: number; expression?: { start: number; end: number } }[] };

const OPTIONS = {
  ecmaVersion: "latest",
  sourceType: "script",
  allowReturnOutsideFunction: true,
  allowAwaitOutsideFunction: true,
} as const;

/** The script a console line runs as, or the reason it does not parse. */
export function lineScript(line: string): { code: string } | { error: string } {
  const text = line.trim();
  if (text.startsWith("{")) {
    try {
      parse(`(${text}\n)`, OPTIONS);
      return { code: `return (${text}\n);` };
    } catch {
      // A block after all.
    }
  }
  let ast: Parsed;
  try {
    ast = parse(text, OPTIONS) as unknown as Parsed;
  } catch (e) {
    return { error: String((e as Error).message ?? e).replace(/\s*\(\d+:\d+\)$/, "") };
  }
  const last = ast.body.at(-1);
  if (!last || last.type !== "ExpressionStatement" || !last.expression) return { code: text };
  const { start, end } = last.expression;
  return { code: `${text.slice(0, start)}return (${text.slice(start, end)}\n);${text.slice(last.end)}` };
}

const KEY = "script-console:console-lines";
const MAX = 100;

/** The lines typed before, oldest first (kept in this browser). */
export function loadLines(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(list) ? list.filter((s): s is string => typeof s === "string").slice(-MAX) : [];
  } catch {
    return [];
  }
}

/** `lines` plus `line`, without an earlier copy of it. */
export function addLine(lines: string[], line: string): string[] {
  const next = [...lines.filter((l) => l !== line), line].slice(-MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Private mode or full: the lines last as long as the panel.
  }
  return next;
}
