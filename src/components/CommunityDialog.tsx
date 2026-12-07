/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { COMMUNITY_REPO, fetchCommunity, type CommunityScript } from "../ui/community";

interface Props {
  /** Open it in the editor, unsaved. */
  onOpen: (script: CommunityScript) => void;
  /** Put it into My scripts. */
  onSave: (script: CommunityScript) => void;
  onClose: () => void;
}

/** Scripts others shared in the community folder on GitHub: read one, open it or keep it. */
export function CommunityDialog({ onOpen, onSave, onClose }: Props) {
  const [scripts, setScripts] = useState<CommunityScript[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetchCommunity().then(
      (list) => !cancelled && setScripts(list),
      (e) => !cancelled && setError(e instanceof Error ? e.message : String(e)),
    );
    input.current?.focus();
    return () => {
      cancelled = true;
    };
  }, []);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (scripts ?? []).filter((s) => words.every((w) => `${s.name} ${s.description} ${s.author}`.toLowerCase().includes(w)));
  }, [scripts, query]);
  const current = shown.find((s) => s.file === chosen) ?? shown[0] ?? null;

  return (
    <>
      <div className="dialog-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        className="dialog quick-run community-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Community scripts"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <div className="dialog-head">
          <h2>Community scripts</h2>
          <a className="link-button" href={COMMUNITY_REPO} target="_blank" rel="noopener noreferrer">
            Share yours ↗
          </a>
        </div>
        <input
          ref={input}
          className="input quick-input"
          type="search"
          spellCheck={false}
          placeholder="Find a script"
          aria-label="Find a community script"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="community-body">
          <ul className="quick-list community-list" role="listbox" aria-label="Community scripts">
            {error && <li className="quick-empty">Could not load them: {error}</li>}
            {!scripts && !error && <li className="quick-empty">Loading the scripts from GitHub…</li>}
            {scripts && shown.length === 0 && <li className="quick-empty">No script matches.</li>}
            {shown.map((s) => (
              <li
                key={s.file}
                role="option"
                aria-selected={s === current}
                className={s === current ? "quick-item active" : "quick-item"}
                onClick={() => setChosen(s.file)}
              >
                <span className="quick-text">
                  <span className="quick-name">{s.name}</span>
                  {s.description && <span className="quick-desc">{s.description}</span>}
                </span>
                {s.author && <span className="quick-group">{s.author}</span>}
              </li>
            ))}
          </ul>
          {current && (
            <div className="community-preview">
              <pre aria-label={`The code of ${current.name}`}>{current.code}</pre>
              <div className="files-actions">
                <span className="files-meta">
                  Read it before you run it.{" "}
                  <a className="link-button" href={current.page} target="_blank" rel="noopener noreferrer">
                    On GitHub ↗
                  </a>
                </span>
                <button type="button" data-appearance="secondary" onClick={() => onSave(current)}>
                  Save to My scripts
                </button>
                <button type="button" data-appearance="primary" onClick={() => onOpen(current)}>
                  Open
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
