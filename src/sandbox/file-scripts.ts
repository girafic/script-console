/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { Lang, Script } from "../protocol";

// Scripts kept in the Penpot file itself, as shared plugin data under the
// namespace "script-console". Anyone who opens the file sees them, and any
// plugin can read and write them: also the Penpot MCP's execute_code, so an
// agent can leave a script here that a person reruns without the agent.
//
//   key   "script:<id>"   (id: letters, digits, "-" and "_")
//   value JSON { name, lang: "js" | "ts", code, updatedAt?, updatedBy? }
//
// The plugin API cannot remove a key; an empty value means deleted.
// The key "about" says this in plain words for whoever looks at the data.

export const NAMESPACE = "script-console";
const PREFIX = "script:";
/** Ids of file scripts in the UI carry this prefix, apart from My scripts. */
export const FILE_ID_PREFIX = "file:";

const ABOUT =
  "Scripts for the Script Console plugin. Each key script:<id> holds JSON " +
  '{ "name": string, "lang": "js" | "ts", "code": string }. The code is the body of an async ' +
  "function with the globals of the Penpot MCP's execute_code (penpot, penpotUtils, storage, " +
  'console). An empty value means the script was deleted.';

// Penpot applies a write a moment later; until a read shows it, the list
// takes the written value from here.
const recent = new Map<string, string>();

function file() {
  return penpot.currentFile;
}

function parse(key: string, raw: string | null | undefined): Script | null {
  if (typeof raw !== "string" || raw === "") return null;
  try {
    const v = JSON.parse(raw) as { name?: unknown; lang?: unknown; code?: unknown; updatedAt?: unknown };
    if (typeof v?.code !== "string") return null;
    const id = key.slice(PREFIX.length);
    const lang: Lang = v.lang === "ts" ? "ts" : "js";
    const name = typeof v.name === "string" && v.name.trim() ? v.name.trim() : id;
    return { id: FILE_ID_PREFIX + id, name, lang, code: v.code, updatedAt: Number(v.updatedAt) || 0 };
  } catch {
    return null;
  }
}

/** The scripts in the open file, by name. */
export function loadFileScripts(): Script[] {
  const f = file();
  if (!f) return [];
  const keys = new Set(f.getSharedPluginDataKeys(NAMESPACE).filter((k) => k.startsWith(PREFIX)));
  for (const key of recent.keys()) if (key.startsWith(PREFIX)) keys.add(key);
  const scripts: Script[] = [];
  for (const key of keys) {
    const stored = f.getSharedPluginData(NAMESPACE, key);
    const written = recent.get(key);
    if (written !== undefined) {
      if (stored === written) recent.delete(key);
      const s = parse(key, written);
      if (s) scripts.push(s);
      continue;
    }
    const s = parse(key, stored);
    if (s) scripts.push(s);
  }
  return scripts.sort((a, b) => a.name.localeCompare(b.name));
}

/** A key-safe id: from the script's id, or made from its name. */
function keyFor(script: Script): string {
  const own = script.id.startsWith(FILE_ID_PREFIX) ? script.id.slice(FILE_ID_PREFIX.length) : "";
  if (/^[\w-]+$/.test(own)) return PREFIX + own;
  const slug =
    script.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "script";
  const taken = new Set(file()?.getSharedPluginDataKeys(NAMESPACE) ?? []);
  let key = PREFIX + slug;
  for (let n = 2; taken.has(key) && (file()?.getSharedPluginData(NAMESPACE, key) ?? "") !== ""; n++) {
    key = `${PREFIX}${slug}-${n}`;
  }
  return key;
}

function write(key: string, value: string): void {
  const f = file();
  if (!f) throw new Error("No file is open.");
  f.setSharedPluginData(NAMESPACE, key, value);
  recent.set(key, value);
}

/** Saves into the file; returns the script as stored and the new list. */
export function saveFileScript(script: Script): { saved: Script; scripts: Script[] } {
  const key = keyFor(script);
  let updatedBy: string | undefined;
  try {
    updatedBy = penpot.currentUser?.name ?? undefined;
  } catch {
    // Without user:read there is no name; the script is saved anyway.
  }
  const updatedAt = Date.now();
  write(key, JSON.stringify({ name: script.name, lang: script.lang, code: script.code, updatedAt, updatedBy }));
  if ((file()?.getSharedPluginData(NAMESPACE, "about") ?? "") === "") write("about", ABOUT);
  const saved: Script = { ...script, id: FILE_ID_PREFIX + key.slice(PREFIX.length), updatedAt };
  return { saved, scripts: loadFileScripts() };
}

export function deleteFileScript(id: string): Script[] {
  if (id.startsWith(FILE_ID_PREFIX)) write(PREFIX + id.slice(FILE_ID_PREFIX.length), "");
  return loadFileScripts();
}
