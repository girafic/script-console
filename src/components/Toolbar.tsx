/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { Lang } from "../protocol";
import { MoreMenu, type MenuItem } from "./MoreMenu";

interface Props {
  menuOpen: boolean;
  onMenu: () => void;
  name: string;
  lang: Lang;
  dirty: boolean;
  running: boolean;
  /** Stop was pressed and the sandbox has not answered yet. */
  stopping: boolean;
  canSave: boolean;
  /** Where Save puts the script: My scripts, or the open file. */
  saveTo: "mine" | "file";
  menu: MenuItem[];
  onName: (name: string) => void;
  onLang: (lang: Lang) => void;
  onSave: () => void;
  onRun: () => void;
  onStop: () => void;
  referenceOpen: boolean;
  onReference: () => void;
  onSettings: () => void;
  onNew: () => void;
  /** Penpot 2.20+: the open file ("" in the dashboard); undefined: not shown. */
  fileName?: string;
  /** Find and open another file (⌘P). */
  onFiles?: () => void;
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
export const RUN_KEYS = isMac ? "⌘↩" : "Ctrl+↩";
export const RUN_PART_KEYS = isMac ? "⌘⇧↩" : "Ctrl+Shift+↩";
export const STOP_KEYS = isMac ? "⌘." : "Ctrl+.";

export function Toolbar(p: Props) {
  return (
    <header className="toolbar">
      <div className="toolbar-row">
        <button
          type="button"
          data-appearance="secondary"
          className={p.menuOpen ? "compact menu-toggle active" : "compact menu-toggle"}
          aria-expanded={p.menuOpen}
          aria-label="Menu: scripts, examples, API reference"
          title={`Scripts, examples and the API reference (${isMac ? "⌃M" : "Ctrl+M"})`}
          onClick={p.onMenu}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
        <label className="visually-hidden" htmlFor="script-name">
          Name
        </label>
        <input
          id="script-name"
          className="input name"
          type="text"
          value={p.name}
          placeholder="Untitled"
          spellCheck={false}
          onChange={(e) => p.onName(e.target.value)}
        />
        {p.dirty && (
          <span className="dirty" title="Unsaved changes" aria-label="Unsaved changes">
            ●
          </span>
        )}
        {p.fileName !== undefined && (
          <button
            type="button"
            data-appearance="secondary"
            className="compact file-chip"
            title={`Open another file (${isMac ? "⌘P" : "Ctrl+P"})`}
            aria-label={p.fileName ? `Open file: ${p.fileName}. Open another file` : "No file open. Open a file"}
            onClick={p.onFiles}
          >
            {p.fileName || "No file open"}
          </button>
        )}
      </div>
      <div className="toolbar-row">
        <div className="segmented" role="radiogroup" aria-label="Language">
          {(["js", "ts"] as const).map((lang) => (
            <button
              key={lang}
              type="button"
              role="radio"
              aria-checked={p.lang === lang}
              className={p.lang === lang ? "segment active" : "segment"}
              onClick={() => p.onLang(lang)}
              title={lang === "js" ? "JavaScript" : "TypeScript"}
            >
              {lang.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="spacer" />
        <button
          type="button"
          data-appearance="secondary"
          className="compact icon-only"
          onClick={p.onNew}
          aria-label="New script"
          title="New script"
        >
          <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 2.5v11M2.5 8h11" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        <button
          type="button"
          data-appearance="secondary"
          className="compact icon-only"
          onClick={p.onSettings}
          aria-label="Settings"
          title={`Settings (${isMac ? "⌘," : "Ctrl+,"})`}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
        <button
          type="button"
          data-appearance="secondary"
          className={p.referenceOpen ? "compact api active" : "compact api"}
          aria-pressed={p.referenceOpen}
          onClick={p.onReference}
          title="API reference: everything a script can use (⌘-click a name in the script to jump there)"
        >
          API
        </button>
        <MoreMenu label="Scripts menu" items={p.menu} />
        <button
          type="button"
          data-appearance="secondary"
          className="compact"
          onClick={p.onSave}
          disabled={!p.canSave}
          title={`${p.saveTo === "file" ? "Save in this file" : "Save to My scripts"} (${isMac ? "⌘S" : "Ctrl+S"})`}
        >
          Save
        </button>
        {p.running ? (
          <button
            type="button"
            data-appearance="primary"
            className="compact run stop"
            onClick={p.onStop}
            disabled={p.stopping}
            title={`Stop the script (${STOP_KEYS})`}
          >
            {p.stopping ? "Stopping…" : "Stop"} <kbd>{STOP_KEYS}</kbd>
          </button>
        ) : (
          <button
            type="button"
            data-appearance="primary"
            className="compact run"
            onClick={p.onRun}
            title={`Run (${RUN_KEYS}); only the selection or the cursor's line: ${RUN_PART_KEYS}`}
          >
            Run <kbd>{RUN_KEYS}</kbd>
          </button>
        )}
      </div>
    </header>
  );
}
