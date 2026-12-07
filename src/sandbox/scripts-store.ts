/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { Draft, Script, ScriptVersion } from "../protocol";

// Saved scripts and the unsaved draft, in `penpot.localStorage`: per user,
// scoped to this plugin, kept across files and sessions.
// Needs the manifest permission `allow:localstorage`.

const SCRIPTS_KEY = "script-console:scripts";
const DRAFT_KEY = "script-console:draft";
const WINDOW_KEY = "script-console:window";
/** Earlier versions of one saved script, newest first. */
const versionsKey = (id: string) => `script-console:versions:${id}`;
/** How many earlier versions a script keeps. */
export const MAX_VERSIONS = 20;

export function storageAvailable(): boolean {
  try {
    return typeof penpot.localStorage?.getItem === "function";
  } catch {
    return false;
  }
}

function read(key: string): unknown {
  try {
    const raw = penpot.localStorage?.getItem(key);
    return typeof raw === "string" && raw !== "" ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    penpot.localStorage?.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.warn("[script-console] could not write", key, e);
  }
}

function isScript(value: unknown): value is Script {
  const s = value as Script;
  return (
    !!s &&
    typeof s.id === "string" &&
    typeof s.name === "string" &&
    typeof s.code === "string" &&
    (s.lang === "js" || s.lang === "ts")
  );
}

export function loadScripts(): Script[] {
  const value = read(SCRIPTS_KEY);
  if (!Array.isArray(value)) return [];
  return value.filter(isScript).map((s) => ({ ...s, updatedAt: Number(s.updatedAt) || 0 }));
}

export function saveScript(script: Script): Script[] {
  const scripts = loadScripts();
  const i = scripts.findIndex((s) => s.id === script.id);
  const next = { ...script, updatedAt: Date.now() };
  // What it was before, as an earlier version (when the code or name changed).
  const before = i >= 0 ? scripts[i] : null;
  if (before && (before.code !== script.code || before.name !== script.name || before.lang !== script.lang)) {
    keepVersion(script.id, { name: before.name, lang: before.lang, code: before.code, savedAt: before.updatedAt || Date.now() });
  }
  if (i >= 0) scripts[i] = next;
  else scripts.push(next);
  write(SCRIPTS_KEY, scripts);
  return scripts;
}

/** Adds several scripts in one write; an id that exists is replaced. */
export function importScripts(incoming: Script[]): Script[] {
  const scripts = loadScripts();
  const now = Date.now();
  for (const script of incoming.filter(isScript)) {
    const next = { ...script, updatedAt: now };
    const i = scripts.findIndex((s) => s.id === script.id);
    if (i >= 0) scripts[i] = next;
    else scripts.push(next);
  }
  write(SCRIPTS_KEY, scripts);
  return scripts;
}

export function deleteScript(id: string): Script[] {
  const scripts = loadScripts().filter((s) => s.id !== id);
  write(SCRIPTS_KEY, scripts);
  try {
    penpot.localStorage?.removeItem(versionsKey(id));
  } catch {
    // Nothing kept then.
  }
  return scripts;
}

/** The earlier versions of a saved script, newest first. */
export function loadVersions(id: string): ScriptVersion[] {
  const value = read(versionsKey(id));
  if (!Array.isArray(value)) return [];
  return value.filter(
    (v): v is ScriptVersion => !!v && typeof v.code === "string" && typeof v.name === "string" && (v.lang === "js" || v.lang === "ts"),
  );
}

function keepVersion(id: string, version: ScriptVersion): void {
  const versions = loadVersions(id).filter((v) => v.code !== version.code || v.name !== version.name);
  write(versionsKey(id), [version, ...versions].slice(0, MAX_VERSIONS));
}

export function loadDraft(): Draft | null {
  const d = read(DRAFT_KEY) as Draft | null;
  if (!d || typeof d.code !== "string" || (d.lang !== "js" && d.lang !== "ts")) return null;
  return {
    sourceId: typeof d.sourceId === "string" ? d.sourceId : null,
    name: typeof d.name === "string" ? d.name : "",
    lang: d.lang,
    code: d.code,
  };
}

export function saveDraft(draft: Draft): void {
  write(DRAFT_KEY, draft);
}

/** The plugin window's last size, as the user left it. */
export function loadWindowSize(): { width: number; height: number } | null {
  const v = read(WINDOW_KEY) as { width?: unknown; height?: unknown } | null;
  const width = Number(v?.width);
  const height = Number(v?.height);
  return width >= 320 && height >= 320 && width <= 4000 && height <= 4000 ? { width, height } : null;
}

export function saveWindowSize(size: { width: number; height: number }): void {
  write(WINDOW_KEY, { width: Math.round(size.width), height: Math.round(size.height) });
}
