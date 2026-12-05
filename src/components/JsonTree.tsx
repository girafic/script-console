/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { createContext, useContext, useState } from "react";
import type { SNode } from "../protocol";
import { inline, isExpandable, refLabel } from "../ui/snode";

/**
 * Selects a layer in Penpot (and zooms to it) when a layer in the output is
 * clicked; the output panel provides it.
 */
export const SelectLayer = createContext<((id: string, page?: string) => void) | null>(null);

/** A foldable view of a value from the sandbox. */
export function JsonTree({
  node,
  label,
  depth = 0,
  startOpen,
}: {
  node: SNode;
  label?: string;
  depth?: number;
  /** Overrides the default: the root and small values near it start open. */
  startOpen?: boolean;
}) {
  const small =
    (node.t === "arr" && node.items.length <= 20) || (node.t === "obj" && node.entries.length <= 20);
  const [open, setOpen] = useState(startOpen ?? (depth === 0 || (depth < 3 && small)));

  const key = label !== undefined ? <span className="tree-key">{label}: </span> : null;

  if (!isExpandable(node)) {
    return (
      <div className="tree-row" style={{ paddingInlineStart: depth * 14 + 14 }}>
        {key}
        <Leaf node={node} />
      </div>
    );
  }

  const children: [string, SNode][] =
    node.t === "arr" ? node.items.map((item, i) => [String(i), item]) : node.entries;
  return (
    <div className="tree-node">
      <button
        type="button"
        className="tree-row tree-toggle"
        style={{ paddingInlineStart: depth * 14 }}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="tree-caret" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
        {key}
        <span className="tree-preview">{open ? summary(node) : inline(node, 70)}</span>
      </button>
      {open && (
        <div role="group">
          {children.map(([k, v]) => (
            <JsonTree key={k} node={v} label={k} depth={depth + 1} />
          ))}
          {node.more ? (
            <div className="tree-row tree-more" style={{ paddingInlineStart: (depth + 1) * 14 + 14 }}>
              … {node.more} more
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function summary(node: Extract<SNode, { t: "arr" | "obj" }>): string {
  if (node.t === "arr") return node.cls ?? `Array(${node.items.length + (node.more ?? 0)})`;
  return node.cls ?? "Object";
}

export function Leaf({ node }: { node: SNode }) {
  const select = useContext(SelectLayer);
  switch (node.t) {
    case "prim":
      if (typeof node.v === "string") return <span className="v-string">{JSON.stringify(node.v)}</span>;
      if (typeof node.v === "number") return <span className="v-number">{node.v}</span>;
      if (typeof node.v === "boolean") return <span className="v-bool">{String(node.v)}</span>;
      return <span className="v-null">null</span>;
    case "undef":
      return <span className="v-null">undefined</span>;
    case "ref":
      // A layer (it has a type): click it to select it in Penpot.
      if (select && node.id && node.type) {
        const id = node.id;
        return (
          <button
            type="button"
            className="v-ref v-ref-link"
            title="Select it in Penpot"
            onClick={(e) => {
              e.stopPropagation();
              select(id, node.page);
            }}
          >
            {refLabel(node)}
          </button>
        );
      }
      return (
        <span className="v-ref" title={node.id}>
          {refLabel(node)}
        </span>
      );
    case "err":
      return <span className="v-error">{inline(node)}</span>;
    case "bytes": {
      const image = imageType(node.base64);
      return (
        <span className="v-special" title={`${node.base64.slice(0, 200)}${node.base64.length > 200 ? "…" : ""}`}>
          {image ? `${image.replace("image/", "").toUpperCase()} image, ${node.length} bytes` : `Uint8Array(${node.length}) base64`}
          {image && (
            <img className="v-image" alt="" src={`data:${image};base64,${node.base64}`} />
          )}
        </span>
      );
    }
    default:
      return <span className="v-special">{inline(node)}</span>;
  }
}

/** Images by their first bytes (as base64): PNG, JPEG, GIF, WebP, SVG. */
function imageType(base64: string): string | null {
  if (base64.startsWith("iVBORw0KGgo")) return "image/png";
  if (base64.startsWith("/9j/")) return "image/jpeg";
  if (base64.startsWith("R0lGOD")) return "image/gif";
  if (base64.startsWith("UklGR")) return "image/webp";
  try {
    const head = atob(base64.slice(0, 400)).trimStart().toLowerCase();
    if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "image/svg+xml";
  } catch {
    // Not base64 of text.
  }
  return null;
}
