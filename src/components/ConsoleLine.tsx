/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useEffect, useRef } from "react";
import { monaco } from "../editor/monaco";
import { addLine, loadLines } from "../editor/repl";

interface Props {
  running: boolean;
  /** Runs the line; false when it could not start (then it stays). */
  onLine: (line: string) => boolean;
  /** The editor's font size, suggestions and hover settings. */
  options: monaco.editor.IEditorOptions;
  /** The names earlier lines declared, to suggest them. */
  names: () => string[];
}

/** Lines the console line grows to before it scrolls. */
const MAX_LINES = 8;
const PADDING = 5;

/**
 * JavaScript under the output, run with ↩ without touching the editor: a
 * small Monaco editor with the same typings, so `penpot.` suggests as in the
 * script, and the names earlier lines declared. ↩ runs it (or completes a
 * word first); ⇧↩ starts a new line; ↑ on the first line and ↓ on the last
 * go through the lines typed before (kept in this browser); Esc clears it.
 */
export function ConsoleLine({ running, onLine, options, names }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const onLineRef = useRef(onLine);
  onLineRef.current = onLine;
  const namesRef = useRef(names);
  namesRef.current = names;
  const runningKey = useRef<monaco.editor.IContextKey<boolean> | null>(null);

  useEffect(() => {
    // A model of its own: while a line is typed, its names share the
    // TypeScript service with the script's.
    const uri = monaco.Uri.parse("file:///console-line.js");
    monaco.editor.getModel(uri)?.dispose();
    const model = monaco.editor.createModel("", "javascript", uri);
    // The names earlier lines declared: TypeScript does not know them.
    const ownNames = monaco.languages.registerCompletionItemProvider("javascript", {
      provideCompletionItems(m, position) {
        if (m.uri.toString() !== uri.toString()) return { suggestions: [] };
        const word = m.getWordUntilPosition(position);
        // Not after a dot: `penpot.` lists penpot's members only.
        if (word.startColumn > 1 && m.getValueInRange(new monaco.Range(position.lineNumber, word.startColumn - 1, position.lineNumber, word.startColumn)) === ".") {
          return { suggestions: [] };
        }
        const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
        return {
          suggestions: namesRef.current().map((label) => ({
            label,
            kind: monaco.languages.CompletionItemKind.Variable,
            detail: "from an earlier line",
            insertText: label,
            range,
          })),
        };
      },
    });
    const ed = monaco.editor.create(host.current!, {
      model,
      automaticLayout: true,
      minimap: { enabled: false },
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      lineNumbers: "off",
      glyphMargin: false,
      folding: false,
      lineDecorationsWidth: 0,
      lineNumbersMinChars: 0,
      renderLineHighlight: "none",
      overviewRulerLanes: 0,
      overviewRulerBorder: false,
      hideCursorInOverviewRuler: true,
      scrollBeyondLastLine: false,
      wordWrap: "on",
      scrollbar: { vertical: "auto", horizontal: "hidden", useShadows: false, alwaysConsumeMouseWheel: false, verticalScrollbarSize: 6 },
      padding: { top: PADDING, bottom: PADDING },
      fixedOverflowWidgets: true,
      stickyScroll: { enabled: false },
      tabCompletion: "onlySnippets",
      suggest: { showWords: false },
      contextmenu: false,
      occurrencesHighlight: "off",
      selectionHighlight: false,
      guides: { indentation: false },
      ariaLabel: "Console line",
      placeholder: "JavaScript · ↩ runs it · ⇧↩ new line · ↑ earlier lines",
    });
    editor.current = ed;
    ed.createContextKey("scriptConsoleLine", true);
    const atTop = ed.createContextKey<boolean>("scriptConsoleLineTop", true);
    const atBottom = ed.createContextKey<boolean>("scriptConsoleLineBottom", true);
    // ⌘. stops the run here too (the script editor's command reads this key).
    runningKey.current = ed.createContextKey("scriptConsoleRunning", false);

    let lines = loadLines();
    /** Where ↑/↓ are in `lines`; lines.length is the line being typed. */
    let at = lines.length;
    /** What was typed before ↑, to come back to with ↓. */
    let draft = "";
    let navigating = false;
    const show = (text: string) => {
      navigating = true;
      model.setValue(text);
      navigating = false;
      const last = model.getLineCount();
      ed.setPosition({ lineNumber: last, column: model.getLineMaxColumn(last) });
      ed.revealLine(last);
    };
    const go = (to: number) => {
      if (to < 0 || to > lines.length) return;
      if (at === lines.length) draft = model.getValue();
      at = to;
      show(to === lines.length ? draft : lines[to]);
    };
    const fit = () => {
      const most = MAX_LINES * (ed.getOption(monaco.editor.EditorOption.lineHeight) as number) + 2 * PADDING;
      if (host.current) host.current.style.height = `${Math.min(ed.getContentHeight(), most)}px`;
      ed.layout();
    };
    const subscriptions = [
      ed.onDidContentSizeChange(fit),
      model.onDidChangeContent(() => {
        if (!navigating) at = lines.length;
      }),
      ed.onDidChangeCursorPosition((e) => {
        atTop.set(e.position.lineNumber === 1);
        atBottom.set(e.position.lineNumber === model.getLineCount());
      }),
    ];
    const free = "scriptConsoleLine && !suggestWidgetVisible && !parameterHintsVisible";
    const submit = () => {
      const line = model.getValue().trim();
      if (!line || !onLineRef.current(line)) return;
      lines = addLine(lines, line);
      at = lines.length;
      draft = "";
      show("");
    };
    // ↩ with suggestions open completes the word when that changes it
    // (penpot.currentP → currentPage); a word typed out in full runs the line.
    ed.addCommand(
      monaco.KeyCode.Enter,
      () => {
        const before = model.getValue();
        ed.trigger("console-line", "acceptSelectedSuggestion", {});
        if (model.getValue() === before) submit();
      },
      "scriptConsoleLine",
    );
    // ⌘↩ here runs the line too, not the script above.
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => submit(), "scriptConsoleLine");
    ed.addCommand(monaco.KeyCode.UpArrow, () => go(at - 1), `${free} && scriptConsoleLineTop`);
    ed.addCommand(monaco.KeyCode.DownArrow, () => go(at + 1), `${free} && scriptConsoleLineBottom`);
    ed.addCommand(
      monaco.KeyCode.Escape,
      () => {
        at = lines.length;
        draft = "";
        show("");
      },
      `${free} && !findWidgetVisible`,
    );
    fit();
    return () => {
      for (const s of subscriptions) s.dispose();
      ownNames.dispose();
      ed.dispose();
      model.dispose();
      editor.current = null;
    };
  }, []);

  useEffect(() => {
    const { fontSize, lineHeight, hover, quickSuggestions, quickSuggestionsDelay } = options;
    editor.current?.updateOptions({ fontSize, lineHeight, hover, quickSuggestions, quickSuggestionsDelay });
  }, [options]);
  useEffect(() => runningKey.current?.set(running), [running]);

  return (
    <div className={running ? "console-line running" : "console-line"}>
      <span className="console-prompt" aria-hidden="true">
        ›
      </span>
      <div ref={host} className="console-editor" />
    </div>
  );
}
