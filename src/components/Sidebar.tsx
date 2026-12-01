/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useEffect, useRef } from "react";
import { REFERENCE_DOCS } from "../editor/monaco";
import { EXAMPLE_GROUPS, type Example } from "../examples";
import type { Script } from "../protocol";

interface Props {
  scripts: Script[];
  /** Scripts kept in the open file, for everyone who opens it (and agents). */
  fileScripts: Script[];
  onAgentInstructions: () => void;
  examples: Example[];
  /** The saved script or example in the editor; null for a new one. */
  currentId: string | null;
  dirty: boolean;
  connected: boolean;
  onPick: (id: string) => void;
  /** ▶ on an entry: open it and run it at once. */
  onRun: (id: string) => void;
  onNew: () => void;
  onReference: (uri: string) => void;
  onImport: () => void;
  onExportAll: () => void;
  onClose: () => void;
}

const ONLINE_DOCS = "https://help.penpot.app/plugins/api/";

/** The ☰ menu: scripts, examples and the API reference. */
export function Sidebar(p: Props) {
  const panel = useRef<HTMLElement>(null);
  const saved = [...p.scripts].sort((a, b) => a.name.localeCompare(b.name));

  // Focus the current entry (or the first) when the menu opens.
  useEffect(() => {
    const root = panel.current;
    (root?.querySelector<HTMLElement>("[aria-current=true]") ?? root?.querySelector<HTMLElement>("button"))?.focus();
  }, []);

  const item = (id: string, label: string, extra?: string) => (
    <li key={id} className="side-entry">
      <button
        type="button"
        className="side-item"
        data-id={id}
        aria-current={p.currentId === id}
        onClick={() => p.onPick(id)}
      >
        <span className="side-item-label">{label}</span>
        {p.currentId === id && p.dirty && <span className="dirty" aria-label="unsaved changes">●</span>}
        {extra && <span className="side-item-extra">{extra}</span>}
      </button>
      <button
        type="button"
        className="side-run"
        aria-label={`Run ${label}`}
        title="Run it now"
        onClick={() => p.onRun(id)}
      >
        <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
          <path d="M4 2.5v11l9-5.5z" fill="currentColor" />
        </svg>
      </button>
    </li>
  );

  return (
    <>
      <div className="side-backdrop" onClick={p.onClose} aria-hidden="true" />
      <aside
        className="sidebar"
        ref={panel}
        aria-label="Menu"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            p.onClose();
          }
        }}
      >
        <section>
          <div className="side-heading">
            <h2>My scripts</h2>
            <button type="button" className="icon-button" onClick={p.onNew} title="New script" aria-label="New script">
              + New
            </button>
          </div>
          {saved.length === 0 ? (
            <p className="side-empty">
              {p.connected ? "Nothing saved yet. Save the script in the editor with ⌘S." : "Open this from Penpot to save scripts."}
            </p>
          ) : (
            <ul>{saved.map((s) => item(s.id, s.name || "Untitled", s.lang === "ts" ? "TS" : undefined))}</ul>
          )}
        </section>

        <section aria-label="Scripts in this file">
          <div className="side-heading">
            <h2>In this file</h2>
            <button
              type="button"
              className="icon-button"
              onClick={p.onAgentInstructions}
              title="Copy instructions for an AI agent (Penpot MCP): how to save scripts here"
              aria-label="Copy instructions for an agent"
            >
              Copy for an agent
            </button>
          </div>
          {p.fileScripts.length === 0 ? (
            <p className="side-empty">
              No scripts in this file yet. ⋯ › Save a copy in this file puts one here, for everyone who opens the
              file. An agent using the Penpot MCP can add scripts here too.
            </p>
          ) : (
            <ul>{p.fileScripts.map((s) => item(s.id, s.name || "Untitled", s.lang === "ts" ? "TS" : undefined))}</ul>
          )}
        </section>

        <section>
          <h2>Examples</h2>
          {EXAMPLE_GROUPS.map((group) => {
            const list = p.examples.filter((e) => e.group === group);
            if (list.length === 0) return null;
            return (
              <div key={group} className="side-group">
                {list.length > 1 || list[0].name !== group ? <h3>{group}</h3> : null}
                <ul>{list.map((e) => item(e.id, e.name, e.lang === "ts" ? "TS" : undefined))}</ul>
              </div>
            );
          })}
        </section>

        <section>
          <h2>API reference</h2>
          <ul>
            {REFERENCE_DOCS.map((doc) => (
              <li key={doc.id}>
                <button type="button" className="side-item" onClick={() => p.onReference(doc.uri)}>
                  <span className="side-item-label">{doc.label}</span>
                </button>
              </li>
            ))}
            <li>
              <a className="side-item" href={ONLINE_DOCS} target="_blank" rel="noopener noreferrer">
                <span className="side-item-label">Online docs ↗</span>
              </a>
            </li>
          </ul>
        </section>


        <section className="side-footer">
          <button type="button" data-appearance="secondary" className="compact" onClick={p.onImport} disabled={!p.connected}>
            Import…
          </button>
          <button
            type="button"
            data-appearance="secondary"
            className="compact"
            onClick={p.onExportAll}
            disabled={p.scripts.length === 0}
          >
            Export all scripts
          </button>
        </section>
      </aside>
    </>
  );
}
