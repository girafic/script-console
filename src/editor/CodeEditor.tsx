/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { Lang, LogLevel } from "../protocol";
import { monaco, replaceModel, setTheme } from "./monaco";
import { registerSnippets } from "./snippets";

/** A value shown after the end of a line. */
export interface InlineValue {
  line: number;
  text: string;
  /** Markdown for the hover. */
  hover: string;
  level: LogLevel;
}

/** Part of the script to run on its own: the selection, or the cursor's line. */
export interface CodePart {
  text: string;
  start: { line: number; column: number };
  /** "selection" or "line 12", for the history. */
  label: string;
}

export interface CodeEditorHandle {
  /** The selection, or else the cursor's line when it has code; null otherwise. */
  part(): CodePart | null;
  showValues(values: InlineValue[]): void;
  clearValues(): void;
  /** Replaces the script in the editor (new model, empty undo history). */
  load(lang: Lang, code: string): void;
  model(): monaco.editor.ITextModel | null;
  markError(line: number, column: number | undefined, message: string): void;
  clearErrors(): void;
  jump(line: number, column?: number): void;
  focus(): void;
}

interface Props {
  theme: string;
  options: monaco.editor.IEditorOptions;
  modelOptions: monaco.editor.ITextModelUpdateOptions;
  /** While true, ⌘. / Ctrl+. stops the script (otherwise it stays Quick Fix). */
  running: boolean;
  onChange: (code: string) => void;
  onRun: () => void;
  /** ⌘⇧↩: runs the selection, or the cursor's line. */
  onRunPart?: () => void;
  onStop: () => void;
  onSave: () => void;
  /** ⌘K / ⌘P: find and run a script by name. */
  onQuickRun?: () => void;
  /** ⌘P: find a file to open (falls back to onQuickRun). */
  onQuickOpen?: () => void;
}

const RUN_MARKERS = "script-console-run";

export const CodeEditor = forwardRef<CodeEditorHandle, Props>(function CodeEditor(
  { theme, options, modelOptions, running, onChange, onRun, onRunPart, onStop, onSave, onQuickRun, onQuickOpen },
  ref,
) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const model = useRef<monaco.editor.ITextModel | null>(null);
  // Monaco keeps the callbacks it was given; read the latest through a ref.
  const callbacks = useRef({ onChange, onRun, onRunPart, onStop, onSave, onQuickRun, onQuickOpen });
  callbacks.current = { onChange, onRun, onRunPart, onStop, onSave, onQuickRun, onQuickOpen };
  const runningKey = useRef<monaco.editor.IContextKey<boolean> | null>(null);
  const values = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);

  useEffect(() => {
    registerSnippets();
    const ed = monaco.editor.create(host.current!, {
      model: model.current,
      automaticLayout: true,
      // A snippet's name and ⇥ puts in its code (forsel, forpages, param …).
      tabCompletion: "onlySnippets",
      minimap: { enabled: false },
      fontSize: 12,
      lineHeight: 18,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      scrollBeyondLastLine: false,
      tabSize: 2,
      padding: { top: 8, bottom: 8 },
      fixedOverflowWidgets: true,
      stickyScroll: { enabled: false },
      lineNumbersMinChars: 3,
      folding: true,
      renderLineHighlight: "line",
      overviewRulerLanes: 0,
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
      suggest: { showWords: false },
      ariaLabel: "Script editor",
    });
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => callbacks.current.onRun());
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => callbacks.current.onSave());
    // Also in the editor's context menu.
    ed.addAction({
      id: "script-console.run-part",
      label: "Run the Selection (or This Line)",
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.Enter],
      contextMenuGroupId: "navigation",
      contextMenuOrder: 0,
      run: () => callbacks.current.onRunPart?.(),
    });
    // ⌘K is Monaco's chord key (⌘K ⌘C …); here it opens Run a script, as ⌘P does.
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyK, () => callbacks.current.onQuickRun?.());
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyP, () =>
      (callbacks.current.onQuickOpen ?? callbacks.current.onQuickRun)?.(),
    );
    runningKey.current = ed.createContextKey("scriptConsoleRunning", false);
    ed.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyCode.Period,
      () => callbacks.current.onStop(),
      "scriptConsoleRunning",
    );
    const changes = ed.onDidChangeModelContent(() => {
      const m = ed.getModel();
      if (m) monaco.editor.setModelMarkers(m, RUN_MARKERS, []);
      // The values belong to the code that ran, not to the edited code.
      values.current?.clear();
      callbacks.current.onChange(ed.getValue());
    });
    editor.current = ed;
    return () => {
      changes.dispose();
      ed.dispose();
      editor.current = null;
    };
  }, []);

  useEffect(() => setTheme(theme), [theme]);
  useEffect(() => editor.current?.updateOptions(options), [options]);
  const modelOptionsRef = useRef(modelOptions);
  modelOptionsRef.current = modelOptions;
  useEffect(() => model.current?.updateOptions(modelOptions), [modelOptions]);
  useEffect(() => runningKey.current?.set(running), [running]);

  useImperativeHandle(
    ref,
    () => ({
      load(lang, code) {
        model.current = replaceModel(lang, code);
        model.current.updateOptions(modelOptionsRef.current);
        // Markers belong to the URI, which the next script reuses.
        monaco.editor.setModelMarkers(model.current, RUN_MARKERS, []);
        editor.current?.setModel(model.current);
      },
      model: () => model.current,
      part() {
        const ed = editor.current;
        const m = model.current;
        if (!ed || !m) return null;
        const sel = ed.getSelection();
        if (sel && !sel.isEmpty()) {
          const text = m.getValueInRange(sel);
          if (text.trim()) return { text, start: { line: sel.startLineNumber, column: sel.startColumn }, label: "selection" };
        }
        const line = ed.getPosition()?.lineNumber ?? 1;
        const text = m.getLineContent(line);
        return text.trim() ? { text, start: { line, column: 1 }, label: `line ${line}` } : null;
      },
      showValues(list) {
        const m = model.current;
        const ed = editor.current;
        if (!m || !ed) return;
        values.current?.clear();
        values.current = ed.createDecorationsCollection(
          list
            .filter((v) => v.line >= 1 && v.line <= m.getLineCount())
            .map((v) => {
              const end = m.getLineMaxColumn(v.line);
              return {
                range: new monaco.Range(v.line, end, v.line, end),
                options: {
                  after: { content: `    ${v.text}`, inlineClassName: `sc-inline sc-inline-${v.level}` },
                  hoverMessage: { value: v.hover },
                  showIfCollapsed: true,
                },
              };
            }),
        );
      },
      clearValues() {
        values.current?.clear();
      },
      markError(line, column, message) {
        const m = model.current;
        if (!m || line < 1 || line > m.getLineCount()) return;
        const startColumn = Math.max(1, Math.min(column ?? m.getLineFirstNonWhitespaceColumn(line), m.getLineMaxColumn(line)));
        monaco.editor.setModelMarkers(m, RUN_MARKERS, [
          {
            severity: monaco.MarkerSeverity.Error,
            message,
            startLineNumber: line,
            startColumn,
            endLineNumber: line,
            endColumn: m.getLineMaxColumn(line),
          },
        ]);
      },
      clearErrors() {
        if (model.current) monaco.editor.setModelMarkers(model.current, RUN_MARKERS, []);
      },
      jump(line, column) {
        const ed = editor.current;
        if (!ed) return;
        ed.revealLineInCenterIfOutsideViewport(line);
        ed.setPosition({ lineNumber: line, column: column ?? 1 });
        ed.focus();
      },
      focus() {
        editor.current?.focus();
      },
    }),
    [],
  );

  return <div ref={host} className="editor-host script-editor" />;
});
