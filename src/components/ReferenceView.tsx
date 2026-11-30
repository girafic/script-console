/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useEffect, useRef } from "react";
import { monaco, REFERENCE_DOCS, referenceModel, setTheme } from "../editor/monaco";

export interface ReferenceTarget {
  uri: string;
  /** Where to go; null opens the file at its top (or where it was). */
  at: monaco.IRange | monaco.IPosition | null;
  /** Changes on every request, so the same target can be shown again. */
  seq: number;
}

interface Props {
  target: ReferenceTarget;
  options: monaco.editor.IEditorOptions;
  theme: string;
  onPick: (uri: string) => void;
  onClose: () => void;
  onRun: () => void;
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const ONLINE_DOCS = "https://help.penpot.app/plugins/api/";

/**
 * The typings of everything a script can use, read-only, in a second
 * editor: find (⌘F), go to a symbol (⌘⇧O), fold, and ⌘-click on a type.
 */
export function ReferenceView({ target, options, theme, onPick, onClose, onRun }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const highlight = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const callbacks = useRef({ onClose, onRun });
  callbacks.current = { onClose, onRun };

  useEffect(() => {
    const ed = monaco.editor.create(host.current!, {
      readOnly: true,
      domReadOnly: true,
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 12,
      lineHeight: 18,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      scrollBeyondLastLine: false,
      padding: { top: 8, bottom: 8 },
      fixedOverflowWidgets: true,
      stickyScroll: { enabled: true },
      lineNumbersMinChars: 4,
      renderValidationDecorations: "off",
      overviewRulerLanes: 0,
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
      ariaLabel: "API reference",
    });
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => callbacks.current.onRun());
    ed.addCommand(
      monaco.KeyCode.Escape,
      () => callbacks.current.onClose(),
      "!findWidgetVisible && !suggestWidgetVisible && !referenceSearchVisible && !inReferenceSearchEditor",
    );
    highlight.current = ed.createDecorationsCollection();
    editor.current = ed;
    return () => {
      ed.dispose();
      editor.current = null;
    };
  }, []);

  useEffect(() => setTheme(theme), [theme]);
  // The reader's settings, except those that only matter for typing.
  useEffect(() => {
    const { quickSuggestions: _q, quickSuggestionsDelay: _d, ...view } = options;
    editor.current?.updateOptions(view);
  }, [options]);

  // Show the file, then the place.
  useEffect(() => {
    const ed = editor.current;
    const model = referenceModel(target.uri);
    if (!ed || !model) return;
    if (ed.getModel() !== model) ed.setModel(model);
    const at = target.at;
    if (at && "startLineNumber" in at) {
      ed.setSelection(at);
      ed.revealRangeNearTop(at);
      highlight.current?.set([
        { range: at, options: { isWholeLine: true, className: "sc-reference-hit" } },
      ]);
    } else if (at) {
      ed.setPosition(at);
      ed.revealLineNearTop(at.lineNumber);
      highlight.current?.set([
        {
          range: new monaco.Range(at.lineNumber, 1, at.lineNumber, 1),
          options: { isWholeLine: true, className: "sc-reference-hit" },
        },
      ]);
    } else {
      highlight.current?.clear();
    }
    ed.focus();
  }, [target]);

  const known = REFERENCE_DOCS.some((d) => d.uri === target.uri);
  const extraName = known ? null : target.uri.split("/").pop();

  return (
    <div className="reference">
      <div className="reference-bar">
        <div className="reference-tabs" role="tablist" aria-label="API reference">
          {REFERENCE_DOCS.map((doc) => (
            <button
              key={doc.id}
              type="button"
              role="tab"
              aria-selected={doc.uri === target.uri}
              className={doc.uri === target.uri ? "reference-tab active" : "reference-tab"}
              onClick={() => onPick(doc.uri)}
            >
              {doc.label}
            </button>
          ))}
          {extraName && (
            <button type="button" role="tab" aria-selected className="reference-tab active">
              {extraName}
            </button>
          )}
        </div>
        <a className="reference-link" href={ONLINE_DOCS} target="_blank" rel="noopener noreferrer">
          Online docs ↗
        </a>
        <button type="button" className="icon-button" onClick={onClose} title="Back to the script (Esc)">
          Back to script
        </button>
      </div>
      <div className="reference-hint">
        {isMac ? "⌘F" : "Ctrl+F"} find · {isMac ? "⌘⇧O" : "Ctrl+Shift+O"} go to a name · {isMac ? "⌘" : "Ctrl"}-click a
        type to follow it · Esc back
      </div>
      <div ref={host} className="reference-editor" />
    </div>
  );
}
