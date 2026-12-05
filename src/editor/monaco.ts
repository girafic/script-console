/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import * as monaco from "monaco-editor/editor/editor.api.js";
import * as tsLanguage from "monaco-editor/languages/features/typescript/register.js";
import "./monaco-features";

import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import TsWorker from "monaco-editor/languages/features/typescript/ts.worker.js?worker";

import pluginTypes from "@penpot/plugin-types/index.d.ts?raw";
import penpotUtilsTypes from "./generated/PenpotUtils.d.ts?raw";
import scriptGlobals from "./script-globals.d.ts?raw";

import type { Lang } from "../protocol";
import { mapLine, type SourceMap } from "./sourcemap";

export { monaco };

self.MonacoEnvironment = {
  getWorker(_workerId: string, label: string) {
    return label === "typescript" || label === "javascript" ? new TsWorker() : new EditorWorker();
  },
};

/** TS error codes a script may ignore: it runs inside an async function. */
const IGNORED_DIAGNOSTICS = [
  1108, // A 'return' statement can only be used within a function body.
  1375, // 'await' expressions are only allowed at the top level of a file when that file is a module …
  1378, // Top-level 'await' expressions are only allowed when the 'module' option is set to …
  2697, // An async function or method must return a 'Promise' …
  80005, // 'require' call may be converted to an import.
];

const { typescriptDefaults, javascriptDefaults, ScriptTarget, ModuleKind, ModuleResolutionKind } = tsLanguage;

/** The typings the editor knows, which the API reference shows as they are. */
export const REFERENCE_DOCS = [
  { id: "penpot", label: "Penpot API", uri: "file:///node_modules/@penpot/plugin-types/index.d.ts", content: pluginTypes },
  {
    id: "utils",
    label: "penpotUtils",
    uri: "file:///node_modules/@script-console/penpot-utils/index.d.ts",
    content: penpotUtilsTypes,
  },
  { id: "console", label: "Script Console", uri: "file:///script-console-globals.d.ts", content: scriptGlobals },
] as const;

/**
 * The model of a reference file. Monaco itself makes models at these URIs
 * when it goes to a definition in them, so the TypeScript service treats
 * them as the same files as the extra libs, not as new ones.
 */
export function referenceModel(uri: string): monaco.editor.ITextModel | null {
  const parsed = monaco.Uri.parse(uri);
  const existing = monaco.editor.getModel(parsed);
  if (existing) return existing;
  const doc = REFERENCE_DOCS.find((d) => d.uri === uri);
  return doc ? monaco.editor.createModel(doc.content, "typescript", parsed) : null;
}

type OpenHandler = (uri: string, target: monaco.IRange | monaco.IPosition | null) => boolean;
let openHandler: OpenHandler | null = null;

/**
 * Go to definition (⌘-click, F12) into another file, such as the Penpot
 * typings, lands here; the app shows it in the API reference.
 */
export function onOpenDefinition(handler: OpenHandler | null): void {
  openHandler = handler;
}

monaco.editor.registerEditorOpener({
  openCodeEditor(_source, resource, selectionOrPosition) {
    // toString(true): no percent-encoding, so "@penpot" matches REFERENCE_DOCS.
    return openHandler?.(resource.toString(true), selectionOrPosition ?? null) ?? false;
  },
});

for (const defaults of [typescriptDefaults, javascriptDefaults]) {
  defaults.setCompilerOptions({
    target: ScriptTarget.ES2020,
    module: ModuleKind.ESNext,
    moduleResolution: ModuleResolutionKind.NodeJs,
    // The sandbox has no DOM: keep `document` & co out of the suggestions.
    lib: ["es2022"],
    allowNonTsExtensions: true,
    allowJs: true,
    checkJs: false,
    strict: false,
    noImplicitAny: false,
    sourceMap: true,
    removeComments: false,
    noEmitOnError: false,
  });
  defaults.setDiagnosticsOptions({
    noSemanticValidation: false,
    noSyntaxValidation: false,
    diagnosticCodesToIgnore: IGNORED_DIAGNOSTICS,
  });
  defaults.setEagerModelSync(true);
  defaults.addExtraLib(pluginTypes, "file:///node_modules/@penpot/plugin-types/index.d.ts");
  defaults.addExtraLib(
    JSON.stringify({ name: "@penpot/plugin-types", types: "index.d.ts" }),
    "file:///node_modules/@penpot/plugin-types/package.json",
  );
  defaults.addExtraLib(penpotUtilsTypes, "file:///node_modules/@script-console/penpot-utils/index.d.ts");
  defaults.addExtraLib(
    JSON.stringify({ name: "@script-console/penpot-utils", types: "index.d.ts" }),
    "file:///node_modules/@script-console/penpot-utils/package.json",
  );
  defaults.addExtraLib(scriptGlobals, REFERENCE_DOCS[2].uri);
}

// Penpot's own panel colors (plugin-styles: --db-* dark, --lb-* light).
monaco.editor.defineTheme("penpot-dark", {
  base: "vs-dark",
  inherit: true,
  rules: [],
  colors: {
    "editor.background": "#18181a",
    "editorGutter.background": "#18181a",
    "editor.lineHighlightBackground": "#212426",
    "editorLineNumber.foreground": "#5e6569",
    "editorLineNumber.activeForeground": "#aab5ba",
    "editorWidget.background": "#212426",
    "editorSuggestWidget.background": "#212426",
    "editorHoverWidget.background": "#212426",
    focusBorder: "#00000000",
  },
});
monaco.editor.defineTheme("penpot-light", {
  base: "vs",
  inherit: true,
  rules: [],
  colors: {
    "editor.background": "#ffffff",
    "editorGutter.background": "#ffffff",
    "editor.lineHighlightBackground": "#f3f4f6",
    "editorLineNumber.foreground": "#b1b2b5",
    "editorLineNumber.activeForeground": "#495e74",
    focusBorder: "#00000000",
  },
});

export function setTheme(theme: string) {
  monaco.editor.setTheme(theme === "dark" ? "penpot-dark" : "penpot-light");
}

/**
 * A new name for each model. The TypeScript service keeps what it compiled
 * by file name and version, and a new model starts again at version 1: a
 * model with the name of an earlier one would get the earlier one's output.
 */
let modelSeq = 0;
const freshUri = (name: string, ext: string) => monaco.Uri.parse(`file:///${name}-${++modelSeq}.${ext}`);
const SCRIPT_MODEL = /^\/script-\d+\.(js|ts)$/;

/**
 * The one script model. A single model keeps top-level names of one script
 * from clashing with another's in the TypeScript service.
 */
export function replaceModel(lang: Lang, code: string): monaco.editor.ITextModel {
  for (const model of monaco.editor.getModels()) {
    if (SCRIPT_MODEL.test(model.uri.path)) model.dispose();
  }
  return monaco.editor.createModel(code, lang === "ts" ? "typescript" : "javascript", freshUri("script", lang));
}

export interface Compiled {
  code: string;
  /** Maps a line of `code` back to the editor; null for JavaScript. */
  map: SourceMap | null;
  /** Set when only part of the script ran (⌘⇧↩): where that part starts in the editor. */
  start?: { line: number; column: number };
}

/** JavaScript runs as written; TypeScript goes through Monaco's TS worker first. */
export async function compile(model: monaco.editor.ITextModel): Promise<Compiled> {
  if (model.getLanguageId() !== "typescript") return { code: model.getValue(), map: null };
  const getWorker = await tsLanguage.getTypeScriptWorker();
  const worker = await getWorker(model.uri);
  const output = await worker.getEmitOutput(model.uri.toString());
  const js = output.outputFiles.find((f) => f.name.endsWith(".js"));
  const map = output.outputFiles.find((f) => f.name.endsWith(".js.map"));
  if (!js) throw new Error("TypeScript produced no JavaScript.");
  return {
    code: js.text.replace(/\n\/\/# sourceMappingURL=.*\s*$/, "\n"),
    map: map ? (JSON.parse(map.text) as SourceMap) : null,
  };
}

/** A line in the code that ran → the line in the editor. */
export function editorLine(compiled: Compiled, line: number, column = 1): { line: number; column: number } {
  const at = (compiled.map && mapLine(compiled.map, line, column)) || { line, column };
  const start = compiled.start;
  if (!start) return at;
  return { line: at.line + start.line - 1, column: at.line === 1 ? at.column + start.column - 1 : at.column };
}

/**
 * Part of the script (the selection, or a line) as a script of its own, in
 * the script's language: its syntax errors, or what runs. Lines and columns
 * point into the editor.
 */
export async function compilePart(
  language: string,
  text: string,
  start: { line: number; column: number },
): Promise<{ problems: SyntaxProblem[]; compiled: Compiled | null }> {
  const part = monaco.editor.createModel(text, language, freshUri("script-part", language === "typescript" ? "ts" : "js"));
  try {
    const problems = (await syntaxProblems(part)).map((p) => ({
      ...p,
      line: p.line + start.line - 1,
      column: p.line === 1 ? p.column + start.column - 1 : p.column,
    }));
    if (problems.length > 0) return { problems, compiled: null };
    return { problems, compiled: { ...(await compile(part)), start } };
  } finally {
    part.dispose();
  }
}

export interface SyntaxProblem {
  message: string;
  line: number;
  column: number;
}

/**
 * Syntax errors in the script, asked from the TS worker directly: the
 * editor's markers lag behind typing, and the engine names no line for a
 * syntax error in code made by `new Function`. Type errors never block a run.
 */
export async function syntaxProblems(model: monaco.editor.ITextModel): Promise<SyntaxProblem[]> {
  const getWorker =
    model.getLanguageId() === "typescript"
      ? await tsLanguage.getTypeScriptWorker()
      : await tsLanguage.getJavaScriptWorker();
  const worker = await getWorker(model.uri);
  const diagnostics = await worker.getSyntacticDiagnostics(model.uri.toString());
  return diagnostics
    .filter((d) => !IGNORED_DIAGNOSTICS.includes(d.code))
    .map((d) => {
      const position = model.getPositionAt(d.start ?? 0);
      return { message: flatten(d.messageText), line: position.lineNumber, column: position.column };
    });
}

/**
 * Whether `code` has no syntax errors as TypeScript. Scripts from elsewhere
 * are often TypeScript (`recv<number>()`), which is a syntax error in JS.
 */
export async function parsesAsTypeScript(code: string): Promise<boolean> {
  const probe = monaco.editor.createModel(code, "typescript", freshUri("script-console-probe", "ts"));
  try {
    return (await syntaxProblems(probe)).length === 0;
  } finally {
    probe.dispose();
  }
}

type MessageChain = string | { messageText: string; next?: MessageChain[] };

function flatten(chain: MessageChain): string {
  if (typeof chain === "string") return chain;
  return [chain.messageText, ...(chain.next ?? []).map(flatten)].join(" ");
}
