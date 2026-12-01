/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { monaco } from "../editor/monaco";

// Editor and window settings. They belong to this browser, not to the file,
// so they live in the iframe's localStorage; without it the defaults apply.

export interface Settings {
  lineNumbers: boolean;
  wordWrap: boolean;
  minimap: boolean;
  hoverCards: boolean;
  quickSuggestions: boolean;
  quickSuggestionsDelay: number;
  showWhitespace: boolean;
  indentationGuides: boolean;
  insertSpaces: boolean;
  tabSize: number;
  /** Text size in percent of 12 px. */
  zoom: number;
  /** Values of print/console next to the lines that wrote them. */
  inlineValues: boolean;
  /** After a run, list the layers it changed. */
  reportChanges: boolean;
  /** The ☰ menu stays open on the left, next to the editor. */
  menuDocked: boolean;
}

/** Sizes to pick from; the window remembers any size, also one set by hand. */
export type WindowSize = "s" | "m" | "l" | "xl";

export const WINDOW_SIZES: Record<WindowSize, { label: string; width: number; height: number }> = {
  s: { label: "Small (520 × 640)", width: 520, height: 640 },
  m: { label: "Medium (640 × 760)", width: 640, height: 760 },
  l: { label: "Large (820 × 900)", width: 820, height: 900 },
  xl: { label: "Extra large (1040 × 1000)", width: 1040, height: 1000 },
};

export const DEFAULT_SETTINGS: Settings = {
  lineNumbers: true,
  wordWrap: false,
  minimap: true,
  hoverCards: true,
  quickSuggestions: true,
  quickSuggestionsDelay: 10,
  showWhitespace: false,
  indentationGuides: true,
  insertSpaces: true,
  tabSize: 2,
  zoom: 100,
  inlineValues: true,
  reportChanges: true,
  menuDocked: false,
};

const KEY = "script-console:settings";
/** The older key of the one setting that came first. */
const OLD_INLINE_KEY = "script-console:inline";

export function loadSettings(): Settings {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>;
    const { window: _old, ...rest } = stored as Partial<Settings> & { window?: unknown };
    const settings = { ...DEFAULT_SETTINGS, ...rest };
    if (!("inlineValues" in stored) && localStorage.getItem(OLD_INLINE_KEY) === "off") settings.inlineValues = false;
    return clamp(settings);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Not remembered then.
  }
}

export function clamp(s: Settings): Settings {
  return {
    ...s,
    zoom: Math.min(250, Math.max(50, Math.round(Number(s.zoom) || 100))),
    tabSize: Math.min(8, Math.max(1, Math.round(Number(s.tabSize) || 2))),
    quickSuggestionsDelay: Math.min(2000, Math.max(0, Math.round(Number(s.quickSuggestionsDelay) || 0))),
  };
}

/** Editor options for both editors (the script and the API reference). */
export function editorOptions(s: Settings): monaco.editor.IEditorOptions {
  const fontSize = Math.round((12 * s.zoom) / 100);
  return {
    lineNumbers: s.lineNumbers ? "on" : "off",
    wordWrap: s.wordWrap ? "on" : "off",
    minimap: { enabled: s.minimap },
    hover: { enabled: s.hoverCards ? "on" : "off" },
    quickSuggestions: s.quickSuggestions,
    quickSuggestionsDelay: s.quickSuggestionsDelay,
    renderWhitespace: s.showWhitespace ? "all" : "none",
    guides: { indentation: s.indentationGuides },
    fontSize,
    lineHeight: Math.round(fontSize * 1.5),
  };
}

/** Options of the script itself (Monaco keeps them on the model). */
export function modelOptions(s: Settings): monaco.editor.ITextModelUpdateOptions {
  return { insertSpaces: s.insertSpaces, tabSize: s.tabSize };
}
