/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useEffect, useRef, useState } from "react";
import { monaco } from "../editor/monaco";
import type { Lang, ScriptVersion } from "../protocol";

interface Props {
  /** null while the sandbox looks them up. */
  versions: ScriptVersion[] | null;
  /** What the editor holds now. */
  current: { name: string; lang: Lang; code: string };
  onRestore: (version: ScriptVersion) => void;
  onClose: () => void;
}

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const language = (lang: Lang) => (lang === "ts" ? "typescript" : "javascript");
let modelSeq = 0;

/** Earlier versions of the script: what changed since one of them, and back to it. */
export function VersionsDialog({ versions, current, onRestore, onClose }: Props) {
  const [chosen, setChosen] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const version = versions?.[chosen] ?? null;

  // The difference: that version on one side, the editor's code on the other.
  useEffect(() => {
    if (!host.current || !version) return;
    const n = ++modelSeq;
    const before = monaco.editor.createModel(version.code, language(version.lang), monaco.Uri.parse(`file:///versions/${n}/before.${version.lang}`));
    const now = monaco.editor.createModel(current.code, language(current.lang), monaco.Uri.parse(`file:///versions/${n}/now.${current.lang}`));
    const diff = monaco.editor.createDiffEditor(host.current, {
      readOnly: true,
      originalEditable: false,
      renderSideBySide: false,
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      renderOverviewRuler: false,
      fontSize: 12,
      lineNumbers: "off",
    });
    diff.setModel({ original: before, modified: now });
    return () => {
      diff.dispose();
      before.dispose();
      now.dispose();
    };
  }, [version, current.code, current.lang]);

  return (
    <>
      <div className="dialog-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        className="dialog quick-run versions-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Earlier versions"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <div className="dialog-head">
          <h2>Earlier versions of “{current.name || "Untitled"}”</h2>
        </div>
        {versions === null && <p className="files-note">Looking them up…</p>}
        {versions && versions.length === 0 && (
          <p className="files-note">No earlier versions yet: each ⌘S that changes the script keeps the one before (up to 20).</p>
        )}
        {versions && versions.length > 0 && (
          <>
            <ul className="quick-list versions-list" role="listbox" aria-label="Versions">
              {versions.map((v, i) => (
                <li
                  key={`${v.savedAt}-${i}`}
                  role="option"
                  aria-selected={i === chosen}
                  className={i === chosen ? "quick-item active" : "quick-item"}
                  onClick={() => setChosen(i)}
                >
                  <span className="quick-text">
                    <span className="quick-name">{when.format(new Date(v.savedAt))}</span>
                    <span className="quick-desc">
                      {v.code.split("\n").length} lines{v.name !== current.name ? ` · named “${v.name}”` : ""}
                      {v.lang !== current.lang ? ` · ${v.lang.toUpperCase()}` : ""}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="versions-diff" ref={host} aria-label="What changed since this version" />
            <div className="files-actions">
              <span className="files-meta">Red: only in that version. Green: in the editor now.</span>
              <button type="button" data-appearance="secondary" onClick={onClose}>
                Close
              </button>
              <button type="button" data-appearance="primary" disabled={!version} onClick={() => version && onRestore(version)}>
                Back to this version
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
