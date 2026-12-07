/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { Lang } from "../protocol";

export interface QuickItem {
  id: string;
  name: string;
  /** Where it comes from: "My scripts", "In this file", "Example · Penpot" … */
  group: string;
  lang: Lang;
  /** What it does: the comment it starts with. */
  description: string;
  /** A file to open (Penpot 2.20+) rather than a script to run. */
  kind?: "script" | "file";
  /** The heading it comes under while nothing is typed: "Favourites", "Scripts", "Files". */
  section?: string;
  /** A favourite: ★ before its name. */
  favourite?: boolean;
}

interface Props {
  items: QuickItem[];
  /** A script runs now: ↩ then only opens. */
  running: boolean;
  onPick: (id: string, run: boolean) => void;
  onClose: () => void;
  /** ⌘K: scripts to run. ⌘P: files to open (Penpot 2.20+). */
  mode?: "scripts" | "files";
  /** Files mode, while Penpot lists them. */
  loading?: boolean;
}

/** How well `item` matches: lower is better; null is no match. */
function rank(item: QuickItem, words: string[]): number | null {
  if (words.length === 0) return 0;
  const name = item.name.toLowerCase();
  const all = `${name} ${item.group.toLowerCase()} ${item.description.toLowerCase()}`;
  if (!words.every((w) => all.includes(w))) return null;
  const query = words.join(" ");
  if (name.startsWith(query)) return 0;
  if (name.split(/[\s/()·-]+/).some((part) => part.startsWith(words[0]))) return 1;
  if (name.includes(query)) return 2;
  // Found through its group or description only.
  return words.every((w) => `${name} ${item.group.toLowerCase()}`.includes(w)) ? 3 : 4;
}

/** ⌘K: find a script by name; ↩ runs it, ⇧↩ only opens it. ⌘P: find a file; ↩ opens it. */
export function QuickRun({ items, running, onPick, onClose, mode = "scripts", loading = false }: Props) {
  const files = mode === "files";
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return items
      .map((item, order) => ({ item, order, score: rank(item, words) }))
      .filter((x): x is { item: QuickItem; order: number; score: number } => x.score !== null)
      .sort((a, b) => a.score - b.score || a.order - b.order)
      .slice(0, 60)
      .map((x) => x.item);
  }, [items, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (index: number, run: boolean) => {
    const item = shown[index];
    if (item) onPick(item.id, run && !running);
  };

  return (
    <>
      <div className="dialog-backdrop" onClick={onClose} aria-hidden="true" />
      <div className="dialog quick-run" role="dialog" aria-modal="true" aria-label={files ? "Open a file" : "Run a script"}>
        <input
          className="input quick-input"
          type="text"
          autoFocus
          spellCheck={false}
          placeholder={files ? "Open a file… (name, project or team)" : "Run a script…"}
          aria-label={files ? "Find a file" : "Find a script"}
          role="combobox"
          aria-expanded="true"
          aria-controls="quick-list"
          aria-activedescendant={shown[active] ? `quick-${active}` : undefined}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => Math.min(shown.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              choose(active, !e.shiftKey);
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
        />
        <ul className="quick-list" id="quick-list" role="listbox" ref={list}>
          {shown.length === 0 && (
            <li className="quick-empty">{files ? (loading ? "Listing your files…" : "No file matches.") : "No script matches."}</li>
          )}
          {shown.map((item, i) => [
            // Headings while nothing is typed: favourites, scripts, files.
            !query.trim() && item.section && item.section !== shown[i - 1]?.section ? (
              <li key={`section-${item.section}`} className="quick-section" role="presentation">
                {item.section}
              </li>
            ) : null,
            <li
              key={item.id}
              id={`quick-${i}`}
              data-index={i}
              data-id={item.id}
              role="option"
              aria-selected={i === active}
              className={i === active ? "quick-item active" : "quick-item"}
              onMouseMove={() => setActive(i)}
              onClick={(e) => choose(i, !e.shiftKey)}
            >
              <span className="quick-text">
                <span className="quick-name">
                  {item.favourite && (
                    <span className="quick-star" aria-label="favourite">
                      ★{" "}
                    </span>
                  )}
                  {item.name}
                </span>
                {item.description && <span className="quick-desc">{item.description}</span>}
              </span>
              {item.kind !== "file" && item.lang === "ts" && <span className="side-item-extra">TS</span>}
              <span className="quick-group">{item.group}</span>
            </li>,
          ])}
        </ul>
        <div className="quick-hint">
          {shown[active]?.kind === "file"
            ? "↩ open the file"
            : running
              ? "A script is running: ↩ opens"
              : "↩ run · ⇧↩ open"}{" "}
          · ↑↓ choose · esc close
        </div>
      </div>
    </>
  );
}
