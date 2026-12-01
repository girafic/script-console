/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useState } from "react";
import type { Lang } from "../protocol";
import type { RunView } from "./OutputPanel";

/** A run as the history keeps it: the code that ran and what came out. */
export interface HistoryEntry {
  id: number;
  at: number;
  name: string;
  sourceId: string | null;
  lang: Lang;
  code: string;
  view: RunView;
}

export const timeOf = (at: number) =>
  new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(at);

function mark(view: RunView): { sign: string; label: string } {
  if (view.ok) return { sign: "✓", label: "done" };
  if (view.error?.name === "Stopped") return { sign: "■", label: "stopped" };
  return { sign: "✕", label: "failed" };
}

/** The last runs, newest first: pick one to see its output again. */
export function HistoryDialog({
  entries,
  onPick,
  onClose,
}: {
  entries: HistoryEntry[];
  onPick: (entry: HistoryEntry) => void;
  onClose: () => void;
}) {
  const [active, setActive] = useState(0);
  return (
    <>
      <div className="dialog-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        className="dialog quick-run"
        role="dialog"
        aria-modal="true"
        aria-label="Earlier runs"
        tabIndex={-1}
        ref={(el) => el?.focus()}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(entries.length - 1, i + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(0, i - 1));
          } else if (e.key === "Enter" && entries[active]) {
            e.preventDefault();
            onPick(entries[active]);
          } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <div className="dialog-head">
          <h2>Earlier runs</h2>
        </div>
        <ul className="quick-list" role="listbox" aria-label="Earlier runs">
          {entries.map((entry, i) => {
            const m = mark(entry.view);
            return (
              <li
                key={entry.id}
                role="option"
                aria-selected={i === active}
                className={i === active ? "quick-item active" : "quick-item"}
                onMouseMove={() => setActive(i)}
                onClick={() => onPick(entry)}
              >
                <span className={`history-mark history-${m.label}`} aria-label={m.label}>
                  {m.sign}
                </span>
                <span className="quick-name">{entry.name}</span>
                <span className="quick-group">
                  {timeOf(entry.at)} · {entry.view.ms} ms
                </span>
              </li>
            );
          })}
        </ul>
        <div className="quick-hint">↩ show its output · ↑↓ choose · esc close · kept until the plugin closes</div>
      </div>
    </>
  );
}
