/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { FileInfo, FileRef } from "../protocol";

interface Props {
  /** null while Penpot lists them. */
  files: FileInfo[] | null;
  error: string | null;
  /** The open file. */
  current: string | null;
  /** The files ticked, by id: kept while the plugin is open. */
  picked: Set<string>;
  onPicked: (picked: Set<string>) => void;
  scriptName: string;
  running: boolean;
  onRun: (files: FileRef[]) => void;
  onClose: () => void;
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** Run the script in several files: tick them by project, then Run. */
export function FilesDialog({ files, error, current, picked, onPicked, scriptName, running, onRun, onClose }: Props) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  // Projects (with their team) and their files, filtered by the words typed.
  const projects = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const groups = new Map<string, { key: string; team: string; project: string; files: FileInfo[] }>();
    for (const f of files ?? []) {
      if (!words.every((w) => `${f.name} ${f.project} ${f.team}`.toLowerCase().includes(w))) continue;
      const key = f.projectId;
      const group = groups.get(key) ?? { key, team: f.team, project: f.project, files: [] };
      group.files.push(f);
      groups.set(key, group);
    }
    return [...groups.values()]
      .map((g) => ({ ...g, files: g.files.sort((a, b) => byName(a.name, b.name)) }))
      .sort((a, b) => byName(a.team, b.team) || byName(a.project, b.project));
  }, [files, query]);

  const chosen = (files ?? []).filter((f) => picked.has(f.id));
  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onPicked(next);
  };
  const run = () => {
    if (chosen.length === 0 || running) return;
    // In the order they are listed.
    const order = projects.flatMap((p) => p.files.map((f) => f.id));
    const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
    onRun(
      [...chosen].sort((a, b) => rank(a.id) - rank(b.id)).map(({ id, teamId, name }) => ({ id, teamId, name })),
    );
  };

  return (
    <>
      <div className="dialog-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        className="dialog quick-run files-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Run in several files"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <div className="dialog-head">
          <h2>Run “{scriptName}” in several files</h2>
        </div>
        <input
          ref={input}
          className="input quick-input"
          type="search"
          spellCheck={false}
          placeholder="Find a file, project or team"
          aria-label="Find files"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              run();
            }
          }}
        />
        <div className="files-list">
          {error && <p className="files-note">{error}</p>}
          {!files && !error && <p className="files-note">Listing your files…</p>}
          {files && projects.length === 0 && <p className="files-note">No file matches.</p>}
          {projects.map((p) => {
            const ids = p.files.map((f) => f.id);
            const on = ids.filter((id) => picked.has(id)).length;
            return (
              <fieldset key={p.key} className="files-project">
                <label className="files-row files-project-row">
                  <input
                    type="checkbox"
                    checked={on === ids.length}
                    ref={(el) => {
                      if (el) el.indeterminate = on > 0 && on < ids.length;
                    }}
                    onChange={(e) => toggle(ids, e.target.checked)}
                  />
                  <span className="files-name">{p.project}</span>
                  <span className="files-meta">{[p.team, `${ids.length} ${ids.length === 1 ? "file" : "files"}`].filter(Boolean).join(" · ")}</span>
                </label>
                {p.files.map((f) => {
                  const date = new Date(f.modified);
                  return (
                    <label key={f.id} className="files-row">
                      <input type="checkbox" checked={picked.has(f.id)} onChange={(e) => toggle([f.id], e.target.checked)} />
                      <span className="files-name">{f.name}</span>
                      <span className="files-meta">{f.id === current ? "open now" : isNaN(date.getTime()) ? "" : when.format(date)}</span>
                    </label>
                  );
                })}
              </fieldset>
            );
          })}
        </div>
        <div className="files-actions">
          <span className="files-meta">
            {chosen.length === 0
              ? "Tick the files to run it in. Each opens in turn; then the file you are in opens again."
              : `${chosen.length} ${chosen.length === 1 ? "file" : "files"}`}
          </span>
          {chosen.length > 0 && (
            <button type="button" data-appearance="secondary" onClick={() => onPicked(new Set())}>
              Clear
            </button>
          )}
          <button type="button" data-appearance="primary" disabled={chosen.length === 0 || running} onClick={run}>
            {chosen.length > 1 ? `Run in ${chosen.length} files` : "Run"}
          </button>
        </div>
      </div>
    </>
  );
}
