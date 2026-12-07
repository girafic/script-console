/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useEffect, useRef, useState } from "react";
import { REFERENCE_DOCS } from "../editor/monaco";
import { EXAMPLE_GROUPS, type Example } from "../examples";
import type { Script } from "../protocol";
import { byFolder, describeScript, splitName } from "../ui/describe";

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
  /** The favourites' ids; ★ on an entry makes it one or takes it off. */
  favourites: string[];
  onFavourite: (id: string) => void;
  /** Dragged onto another favourite (or the end of the list): the new order. */
  onMoveFavourite: (id: string, before: string | null) => void;
  /** ⌥↑ / ⌥↓ on a favourite: one place up or down. */
  onShiftFavourite: (id: string, by: -1 | 1) => void;
  /** Kept open on the left next to the editor (a setting), not over it. */
  docked: boolean;
  /** The menu's width in px, and a new one while its edge is dragged. */
  width: number;
  onResize: (width: number) => void;
  onNew: () => void;
  onReference: (uri: string) => void;
  onImport: () => void;
  onExportAll: () => void;
  /** Scripts others shared on GitHub. */
  onCommunity: () => void;
  onClose: () => void;
}

const ONLINE_DOCS = "https://help.penpot.app/plugins/api/";

/** The ☰ menu: scripts, examples and the API reference. */
export function Sidebar(p: Props) {
  const panel = useRef<HTMLElement>(null);
  /** A favourite being dragged, and the one it is over (it goes before that one). */
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const saved = byFolder(p.scripts);
  const inFile = byFolder(p.fileScripts);

  // Focus the current entry (or the first) when the menu opens over the
  // editor; a docked menu leaves the focus where it is.
  useEffect(() => {
    if (p.docked) return;
    const root = panel.current;
    (root?.querySelector<HTMLElement>("[aria-current=true]") ?? root?.querySelector<HTMLElement>("button"))?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The favourites, in the order they were added (those still there).
  const favourites = p.favourites
    .map((id) => {
      const script = p.scripts.find((s) => s.id === id) ?? p.fileScripts.find((s) => s.id === id);
      if (script) return { id, label: script.name || "Untitled", lang: script.lang, code: script.code };
      const example = p.examples.find((e) => e.id === id);
      return example ? { id, label: example.name, lang: example.lang, code: example.code } : null;
    })
    .filter((f): f is NonNullable<typeof f> => !!f);

  // `pinned`: the copy in Favourites (data-id stays unique to the entry in its own list).
  // A favourite can be dragged to another place in its list.
  const dragProps = (id: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      setDragged(id);
      e.dataTransfer.effectAllowed = "move";
    },
    onDragEnd: () => {
      setDragged(null);
      setOver(null);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!dragged) return;
      e.preventDefault();
      setOver(id);
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (dragged && dragged !== id) p.onMoveFavourite(dragged, id);
      setDragged(null);
      setOver(null);
    },
  });

  const item = (id: string, label: string, extra?: string, description?: string, pinned = false) => (
    <li
      key={id}
      className={["side-entry", pinned && dragged === id ? "dragged" : "", pinned && over === id && dragged !== id ? "drop-before" : ""].filter(Boolean).join(" ")}
      {...(pinned ? dragProps(id) : {})}
    >
      <button
        type="button"
        className="side-item"
        {...(pinned ? { "data-favourite": id } : { "data-id": id })}
        aria-current={p.currentId === id}
        title={pinned ? `${description ? `${description}\n\n` : ""}Drag, or ⌥↑ ⌥↓, to change the order` : description || undefined}
        onClick={() => p.onPick(id)}
        onKeyDown={(e) => {
          if (!pinned || !e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
          e.preventDefault();
          p.onShiftFavourite(id, e.key === "ArrowUp" ? -1 : 1);
          // Keep the focus on it in its new place.
          setTimeout(() => panel.current?.querySelector<HTMLElement>(`[data-favourite="${id}"]`)?.focus(), 0);
        }}
      >
        <span className="side-item-label">{label}</span>
        {p.currentId === id && p.dirty && <span className="dirty" aria-label="unsaved changes">●</span>}
        {extra && <span className="side-item-extra">{extra}</span>}
      </button>
      <button
        type="button"
        className={p.favourites.includes(id) ? "side-fav on" : "side-fav"}
        aria-label={`${p.favourites.includes(id) ? "Take off the favourites" : "Add to the favourites"}: ${label}`}
        aria-pressed={p.favourites.includes(id)}
        title={p.favourites.includes(id) ? "A favourite: click to take it off" : "Add to the favourites"}
        onClick={() => p.onFavourite(id)}
      >
        {p.favourites.includes(id) ? "★" : "☆"}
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
      {!p.docked && <div className="side-backdrop" onClick={p.onClose} aria-hidden="true" />}
      <aside
        className={p.docked ? "sidebar docked" : "sidebar"}
        ref={panel}
        aria-label="Menu"
        onKeyDown={(e) => {
          if (e.key === "Escape" && !p.docked) {
            e.preventDefault();
            p.onClose();
          }
        }}
      >
        {favourites.length > 0 && (
          <section aria-label="Favourites">
            <h2>Favourites</h2>
            <ul
              // Dropped below the last one: to the end.
              onDragOver={(e) => dragged && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragged) p.onMoveFavourite(dragged, null);
                setDragged(null);
                setOver(null);
              }}
            >
              {favourites.map((f) => item(f.id, f.label, f.lang === "ts" ? "TS" : undefined, describeScript(f.code), true))}
            </ul>
          </section>
        )}

        <section>
          <div className="side-heading">
            <h2>My scripts</h2>
            <button type="button" className="icon-button" onClick={p.onNew} title="New script" aria-label="New script">
              + New
            </button>
          </div>
          {p.scripts.length === 0 ? (
            <p className="side-empty">
              {p.connected ? "Nothing saved yet. Save the script in the editor with ⌘S." : "Open this from Penpot to save scripts."}
            </p>
          ) : (
            <ScriptList groups={saved} item={item} />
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
            <ScriptList groups={inFile} item={item} />
          )}
        </section>

        <section aria-label="Community">
          <div className="side-heading">
            <h2>Community</h2>
            <button type="button" className="icon-button" onClick={p.onCommunity} title="Scripts others shared on GitHub">
              Browse…
            </button>
          </div>
          <p className="side-empty">Scripts others shared: read one, open it or keep it in My scripts. Share yours with a pull request.</p>
        </section>

        <section>
          <h2>Examples</h2>
          {EXAMPLE_GROUPS.map((group) => {
            const list = p.examples.filter((e) => e.group === group);
            if (list.length === 0) return null;
            return (
              <div key={group} className="side-group">
                {list.length > 1 || list[0].name !== group ? <h3>{group}</h3> : null}
                <ul>{list.map((e) => item(e.id, e.name, e.lang === "ts" ? "TS" : undefined, describeScript(e.code)))}</ul>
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
      <div
        className={p.docked ? "side-resize docked" : "side-resize"}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the menu"
        aria-valuenow={Math.round(p.width)}
        tabIndex={0}
        onPointerDown={(e) => {
          const handle = e.currentTarget;
          handle.setPointerCapture(e.pointerId);
          const left = handle.parentElement?.getBoundingClientRect().left ?? 0;
          const move = (ev: PointerEvent) => p.onResize(ev.clientX - left);
          const up = () => {
            handle.removeEventListener("pointermove", move);
            handle.removeEventListener("pointerup", up);
          };
          handle.addEventListener("pointermove", move);
          handle.addEventListener("pointerup", up);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") p.onResize(p.width - 16);
          if (e.key === "ArrowRight") p.onResize(p.width + 16);
        }}
      />
    </>
  );
}

type ItemFn = (id: string, label: string, extra?: string, description?: string) => React.ReactNode;

/** Scripts without a folder, then one block per folder ("Brand / Swap" goes under Brand). */
function ScriptList({ groups, item }: { groups: { folder: string; items: Script[] }[]; item: ItemFn }) {
  const entry = (s: Script) =>
    item(s.id, splitName(s.name).leaf || "Untitled", s.lang === "ts" ? "TS" : undefined, describeScript(s.code));
  return (
    <>
      {groups.map((g) =>
        g.folder === "" ? (
          <ul key="">{g.items.map(entry)}</ul>
        ) : (
          <details key={g.folder} className="side-folder" open>
            <summary>{g.folder}</summary>
            <ul>{g.items.map(entry)}</ul>
          </details>
        ),
      )}
    </>
  );
}
