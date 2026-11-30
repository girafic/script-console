/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { SNode } from "../protocol";

/** SNode → plain JSON, the way you would want to paste it somewhere. */
export function toPlain(node: SNode): unknown {
  switch (node.t) {
    case "prim":
      return node.v;
    case "undef":
      return null;
    case "num":
    case "bigint":
    case "symbol":
    case "date":
      return node.v;
    case "fn":
      return `[Function ${node.name}]`;
    case "err":
      return `${node.name}: ${node.message}`;
    case "arr":
      return node.items.map(toPlain);
    case "obj":
      return Object.fromEntries(node.entries.map(([k, v]) => [k, toPlain(v)]));
    case "ref":
      return { id: node.id, name: node.name, type: node.type ?? node.cls };
    case "bytes":
      return { __type: "base64", data: node.base64 };
    case "circular":
      return "[Circular]";
    case "depth":
      return "[…]";
  }
}

export function toJson(node: SNode): string {
  const plain = toPlain(node);
  return typeof plain === "string" ? plain : JSON.stringify(plain, null, 2);
}

/** One line, as a console shows a value inline. */
export function inline(node: SNode, budget = 80): string {
  switch (node.t) {
    case "prim":
      return typeof node.v === "string" ? JSON.stringify(node.v) : String(node.v);
    case "undef":
      return "undefined";
    case "num":
      return node.v;
    case "bigint":
      return `${node.v}n`;
    case "symbol":
      return node.v;
    case "fn":
      return `ƒ ${node.name}()`;
    case "err":
      return `${node.name}: ${node.message}`;
    case "date":
      return node.v;
    case "ref":
      return refLabel(node);
    case "bytes":
      return `Uint8Array(${node.length})`;
    case "circular":
      return "[Circular]";
    case "depth":
      return "[…]";
    case "arr": {
      const head = node.cls ?? `Array(${node.items.length + (node.more ?? 0)})`;
      if (budget < 20) return head;
      const parts: string[] = [];
      let used = head.length + 4;
      for (const item of node.items) {
        const s = inline(item, Math.min(30, budget - used));
        if (used + s.length > budget) {
          parts.push("…");
          break;
        }
        parts.push(s);
        used += s.length + 2;
      }
      return `${head} [${parts.join(", ")}]`;
    }
    case "obj": {
      const head = node.cls ? `${node.cls} ` : "";
      if (budget < 20) return `${head}{…}`;
      const parts: string[] = [];
      let used = head.length + 4;
      for (const [k, v] of node.entries) {
        const s = `${k}: ${inline(v, Math.min(30, budget - used))}`;
        if (used + s.length > budget) {
          parts.push("…");
          break;
        }
        parts.push(s);
        used += s.length + 2;
      }
      return `${head}{${parts.join(", ")}}`;
    }
  }
}

export function refLabel(node: Extract<SNode, { t: "ref" }>): string {
  const kind = node.type ?? node.cls ?? "object";
  return node.name !== undefined ? `${kind} "${node.name}"` : `${kind} ${node.id ?? ""}`.trim();
}

export function isExpandable(node: SNode): node is Extract<SNode, { t: "arr" | "obj" }> {
  return (node.t === "arr" && node.items.length > 0) || (node.t === "obj" && node.entries.length > 0);
}
