/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { parse } from "acorn";
import { simple } from "acorn-walk";

// A script runs on Penpot's main thread, so a loop that never ends freezes
// Penpot, and no Stop message can reach the sandbox until it ends. Every loop
// therefore gets a call to a function the runner provides; it throws when the
// user pressed Stop (async scripts) or when the script has not paused for too
// long (sync loops). The call goes on the loop's own line: line numbers stay
// as they were, and only columns after it move (see `originalColumn`).

/** The name of the check the runner passes in; nobody writes this by hand. */
export const TICK = "__scriptConsoleTick";

export interface Insertion {
  /** 1-based line and column in the original code where text was added. */
  line: number;
  column: number;
  length: number;
}

export interface Instrumented {
  code: string;
  insertions: Insertion[];
}

type LoopNode = { body: { type: string; start: number; end: number } };

/** Adds the check to every loop. Code that does not parse is returned as is. */
export function instrument(code: string): Instrumented {
  let ast;
  try {
    ast = parse(code, {
      ecmaVersion: "latest",
      sourceType: "script",
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
      allowHashBang: true,
    });
  } catch {
    return { code, insertions: [] };
  }

  const edits: { at: number; text: string }[] = [];
  const call = `${TICK}();`;
  const loop = (node: LoopNode) => {
    const body = node.body;
    if (body.type === "BlockStatement") {
      edits.push({ at: body.start + 1, text: call });
    } else {
      edits.push({ at: body.start, text: `{${call}` }, { at: body.end, text: "}" });
    }
  };
  simple(ast, {
    ForStatement: loop as never,
    ForInStatement: loop as never,
    ForOfStatement: loop as never,
    WhileStatement: loop as never,
    DoWhileStatement: loop as never,
  });
  if (edits.length === 0) return { code, insertions: [] };

  edits.sort((a, b) => a.at - b.at);
  const lineStarts = [0];
  for (let i = 0; i < code.length; i++) if (code[i] === "\n") lineStarts.push(i + 1);
  const position = (offset: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - lineStarts[lo] + 1 };
  };

  let out = "";
  let last = 0;
  const insertions: Insertion[] = [];
  for (const edit of edits) {
    out += code.slice(last, edit.at) + edit.text;
    last = edit.at;
    insertions.push({ ...position(edit.at), length: edit.text.length });
  }
  out += code.slice(last);
  return { code: out, insertions };
}

/**
 * A column in the instrumented code → the column in the original code. A
 * column inside an added check (where Stop throws) maps to the loop body.
 */
export function originalColumn(insertions: Insertion[], line: number, column: number): number {
  let shift = 0;
  for (const ins of insertions) {
    if (ins.line !== line) continue;
    const start = ins.column + shift;
    if (column < start) break;
    if (column < start + ins.length) return ins.column;
    shift += ins.length;
  }
  return Math.max(1, column - shift);
}

/**
 * How long a script may run without pausing before it is stopped, from a
 * `// @timeout 60` (seconds) or `// @timeout off` line. Default 10 s.
 */
export function timeLimitMs(code: string): number | null {
  const m = code.match(/^[ \t]*\/\/[ \t]*@timeout[ \t]+(off|\d+(?:\.\d+)?)\b/m);
  if (!m) return DEFAULT_LIMIT_MS;
  if (m[1] === "off") return null;
  return Math.max(100, Math.round(Number(m[1]) * 1000));
}

export const DEFAULT_LIMIT_MS = 10_000;
