/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { parse } from "acorn";

// A line typed in the console under the output runs as a script of its own.
// As in a browser's console:
// - its last expression is the result: `selection().length` returns the
//   number, `{ a: 1 }` is an object, not a block;
// - what it declares stays for the next lines: `const s = selection()`,
//   then `s.length`. The declarations become assignments to an object the
//   sandbox keeps (VARS), and each line starts by taking out the names that
//   earlier lines left there and ends by putting them back.

/** The object the sandbox keeps for the console's names (the same name in sandbox/runner.ts). */
export const VARS = "__consoleVars";

interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

const OPTIONS = {
  ecmaVersion: "latest",
  sourceType: "script",
  allowReturnOutsideFunction: true,
  allowAwaitOutsideFunction: true,
} as const;

/** The names a declaration's pattern binds: `a`, `{ b, c: [d] }`, `...e`. */
function boundNames(node: Node | null | undefined, out: string[] = []): string[] {
  if (!node) return out;
  switch (node.type) {
    case "Identifier":
      out.push(node.name as string);
      break;
    case "ObjectPattern":
      for (const p of node.properties as Node[]) boundNames(p.type === "RestElement" ? p : (p.value as Node), out);
      break;
    case "ArrayPattern":
      for (const e of node.elements as (Node | null)[]) boundNames(e, out);
      break;
    case "RestElement":
      boundNames(node.argument as Node, out);
      break;
    case "AssignmentPattern":
      boundNames(node.left as Node, out);
      break;
  }
  return out;
}

export type LineScript = { code: string; names: string[] } | { error: string };

/**
 * The script a console line runs as, and the names it declares; or the
 * reason it does not parse. `known`: the names earlier lines declared.
 */
export function lineScript(line: string, known: readonly string[] = []): LineScript {
  const text = line.trim();
  const wrap = (body: string, names: string[]) => {
    const all = [...new Set([...known, ...names])];
    if (all.length === 0) return body;
    const list = all.join(", ");
    return `let { ${list} } = ${VARS};\ntry {\n${body}\n} finally {\n  Object.assign(${VARS}, { ${list} });\n}`;
  };
  if (text.startsWith("{")) {
    try {
      parse(`(${text}\n)`, OPTIONS);
      return { code: wrap(`return (${text}\n);`, []), names: [] };
    } catch {
      // A block after all.
    }
  }
  let ast: { body: Node[] };
  try {
    ast = parse(text, OPTIONS) as unknown as { body: Node[] };
  } catch (e) {
    return { error: String((e as Error).message ?? e).replace(/\s*\(\d+:\d+\)$/, "") };
  }
  const src = (n: Node) => text.slice(n.start, n.end);
  const names: string[] = [];
  // What replaces each top-level statement, from the last to the first.
  const edits: { start: number; end: number; text: string }[] = [];
  ast.body.forEach((s, i) => {
    if (s.type === "VariableDeclaration") {
      const parts = (s.declarations as Node[]).map((d) => {
        const id = d.id as Node;
        names.push(...boundNames(id));
        if (d.init) return `(${src(id)} = ${src(d.init as Node)})`;
        return id.type === "Identifier" ? `(${src(id)} = undefined)` : "undefined";
      });
      edits.push({ start: s.start, end: s.end, text: `${parts.join(", ")};` });
    } else if ((s.type === "FunctionDeclaration" || s.type === "ClassDeclaration") && s.id) {
      const name = (s.id as Node).name as string;
      names.push(name);
      edits.push({ start: s.start, end: s.end, text: `${name} = (${src(s)});` });
    } else if (s.type === "ExpressionStatement" && i === ast.body.length - 1) {
      const e = s.expression as Node;
      edits.push({ start: s.start, end: s.end, text: `return (${src(e)}\n);` });
    }
  });
  let body = text;
  for (const e of edits.reverse()) body = body.slice(0, e.start) + e.text + body.slice(e.end);
  return { code: wrap(body, names), names: [...new Set(names)] };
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
