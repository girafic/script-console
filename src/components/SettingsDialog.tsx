/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useEffect, useRef } from "react";
import { WINDOW_SIZES, type Settings, type WindowSize } from "../ui/settings";

interface Props {
  settings: Settings;
  /** The plugin window's size now; it is kept for next time. */
  windowSize: { width: number; height: number } | null;
  onChange: (patch: Partial<Settings>) => void;
  onWindow: (size: WindowSize) => void;
  onClose: () => void;
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

/** The editor and window settings, in a dialog of their own (⚙ / ⌘,). */
export function SettingsDialog({ settings, windowSize, onChange, onWindow, onClose }: Props) {
  const preset = (Object.keys(WINDOW_SIZES) as WindowSize[]).find(
    (k) => windowSize && WINDOW_SIZES[k].width === windowSize.width && WINDOW_SIZES[k].height === windowSize.height,
  );
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    panel.current?.querySelector<HTMLElement>("input, select")?.focus();
  }, []);

  const check = (key: keyof Settings, label: string) => (
    <label className="side-check">
      <input
        type="checkbox"
        checked={settings[key] as boolean}
        onChange={(e) => onChange({ [key]: e.target.checked })}
      />
      {label}
    </label>
  );

  return (
    <>
      <div className="dialog-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        className="dialog settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        ref={panel}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <div className="dialog-head">
          <h2 id="settings-title">Settings</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close settings" title="Close (Esc)">
            ✕
          </button>
        </div>
        <div className="dialog-body">
          {check("lineNumbers", "Line numbers")}
          {check("wordWrap", "Word wrap")}
          {check("minimap", "Minimap")}
          {check("hoverCards", "Hover cards")}
          {check("quickSuggestions", "Suggestions while typing")}
          {settings.quickSuggestions && (
            <label className="side-field indent">
              after
              <input
                type="number"
                min={0}
                max={2000}
                step={50}
                value={settings.quickSuggestionsDelay}
                onChange={(e) => onChange({ quickSuggestionsDelay: Number(e.target.value) })}
              />
              ms
            </label>
          )}
          {check("showWhitespace", "Show whitespace")}
          {check("indentationGuides", "Indentation guides")}
          {check("inlineValues", "Show output next to the code")}
          {check("reportChanges", "List what a run changed")}
          {check("menuDocked", "Keep the menu open next to the editor")}
          {check("insertSpaces", "Tab inserts spaces")}
          <label className="side-field">
            Tab size
            <input
              type="number"
              min={1}
              max={8}
              value={settings.tabSize}
              onChange={(e) => onChange({ tabSize: Number(e.target.value) })}
            />
          </label>
          <label className="side-field">
            Text size
            <input
              type="number"
              min={50}
              max={250}
              step={10}
              value={settings.zoom}
              onChange={(e) => onChange({ zoom: Number(e.target.value) })}
            />
            % <span className="side-hint">{isMac ? "⌘+ ⌘− ⌘0" : "Ctrl+ Ctrl− Ctrl0"}</span>
          </label>
          <label className="side-field">
            Window
            <select
            className="select"
            value={preset ?? "custom"}
            onChange={(e) => onWindow(e.target.value as WindowSize)}
          >
            {!preset && (
              <option value="custom">
                {windowSize ? `As you left it (${windowSize.width} × ${windowSize.height})` : "As you left it"}
              </option>
            )}
            {(Object.keys(WINDOW_SIZES) as WindowSize[]).map((k) => (
              <option key={k} value={k}>
                {WINDOW_SIZES[k].label}
              </option>
            ))}
          </select>
          </label>
        </div>
      </div>
    </>
  );
}
