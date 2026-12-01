/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { parse } from "acorn";
import { simple } from "acorn-walk";

// Settings a script declares with param(): `const keep = param("Keep boards
// named", /^v6/)`. The panel finds the calls in the code before it runs and
// shows a field for each, above the editor; the run gets the values (see
// paramValue in sandbox/params.ts). Only calls with a literal label and a
// literal value count; others just return their value.

export type ParamKind = "boolean" | "number" | "string" | "color" | "choice" | "regex";

export interface ParamSpec {
  label: string;
  kind: ParamKind;
  /** The value in the code, as the field shows it (a pattern for regex). */
  value: boolean | number | string;
  /** regex: its flags, kept as in the code. */
  flags?: string;
  min?: number;
  max?: number;
  step?: number;
  /** choice: the values to pick from. */
  choices?: string[];
}

/** What the field holds: what the user set, or the value in the code. */
export type ParamValue = boolean | number | string;

interface Node {
  type: string;
  start: number;
  [key: string]: unknown;
}

function stringOf(node: Node | undefined): string | null {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral" && (node.expressions as Node[]).length === 0) {
    const quasi = (node.quasis as { value: { cooked: string | null } }[])[0];
    return quasi?.value.cooked ?? null;
  }
  return null;
}

function numberOf(node: Node | undefined): number | null {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "number") return node.value;
  if (node.type === "UnaryExpression" && node.operator === "-") {
    const n = numberOf(node.argument as Node);
    return n === null ? null : -n;
  }
  return null;
}

function optionsOf(node: Node | undefined): Pick<ParamSpec, "min" | "max" | "step" | "choices"> {
  const out: Pick<ParamSpec, "min" | "max" | "step" | "choices"> = {};
  if (!node || node.type !== "ObjectExpression") return out;
  for (const prop of node.properties as Node[]) {
    if (prop.type !== "Property") continue;
    const key = prop.key as Node;
    const name = key.type === "Identifier" ? (key.name as string) : stringOf(key);
    const value = prop.value as Node;
    if (name === "min" || name === "max" || name === "step") {
      const n = numberOf(value);
      if (n !== null) out[name] = n;
    } else if (name === "choices" && value.type === "ArrayExpression") {
      const list = (value.elements as Node[]).map(stringOf).filter((s): s is string => s !== null);
      if (list.length > 0) out.choices = list;
    }
  }
  return out;
}

function specOf(args: Node[]): ParamSpec | null {
  const label = stringOf(args[0])?.trim();
  if (!label) return null;
  const node = args[1];
  const options = optionsOf(args[2]);
  if (!node) return null;
  if (node.type === "Literal" && node.regex) {
    const { pattern, flags } = node.regex as { pattern: string; flags: string };
    return { label, kind: "regex", value: pattern, flags };
  }
  if (node.type === "Literal" && typeof node.value === "boolean") return { label, kind: "boolean", value: node.value };
  const n = numberOf(node);
  if (n !== null) {
    const { min, max, step } = options;
    return { label, kind: "number", value: n, min, max, step };
  }
  const s = stringOf(node);
  if (s !== null) {
    if (options.choices) {
      const choices = options.choices.includes(s) ? options.choices : [s, ...options.choices];
      return { label, kind: "choice", value: s, choices };
    }
    if (/^#[0-9a-f]{6}$/i.test(s)) return { label, kind: "color", value: s };
    return { label, kind: "string", value: s };
  }
  return null;
}

/** The param() calls in JavaScript, in the order they appear; [] if it does not parse. */
export function findParams(code: string): ParamSpec[] {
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
    return [];
  }
  const found: { at: number; spec: ParamSpec }[] = [];
  simple(ast, {
    CallExpression(node) {
      const call = node as unknown as Node;
      const callee = call.callee as Node;
      if (callee.type !== "Identifier" || callee.name !== "param") return;
      const spec = specOf(call.arguments as Node[]);
      if (spec) found.push({ at: call.start, spec });
    },
  });
  const seen = new Set<string>();
  return found
    .sort((a, b) => a.at - b.at)
    .map((f) => f.spec)
    .filter((s) => (seen.has(s.label) ? false : (seen.add(s.label), true)));
}

/** The values to send with a run: only what the user changed, for params in the code. */
export function valuesForRun(specs: ParamSpec[], stored: Record<string, ParamValue>): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const spec of specs) {
    const v = stored[spec.label];
    if (v !== undefined && typeof v === typeof spec.value) out[spec.label] = v;
  }
  return out;
}
