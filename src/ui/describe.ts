/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// What a script is about, and where it is filed, from what it already has:
// the comment it starts with, and a name like "Brand / Swap colours".

/** The first sentence of the comment a script starts with, or "". */
export function describeScript(code: string): string {
  const lines = code.split("\n");
  let i = 0;
  while (i < lines.length && lines[i].trim() === "") i++;
  const text: string[] = [];
  if (lines[i]?.trim().startsWith("/*")) {
    for (; i < lines.length; i++) {
      const line = lines[i].replace(/^\s*\/\*+/, "").replace(/\*+\/.*$/, "").replace(/^\s*\*\s?/, "");
      text.push(line);
      if (lines[i].includes("*/")) break;
    }
  } else {
    for (; i < lines.length && lines[i].trim().startsWith("//"); i++) {
      const line = lines[i].trim().replace(/^\/\/+\s?/, "");
      if (line.startsWith("@")) continue; // // @timeout 60
      text.push(line);
    }
  }
  const all = text.join(" ").replace(/\s+/g, " ").trim();
  const sentence = all.match(/^(.+?[.!?])(\s|$)/)?.[1] ?? all;
  return sentence.length > 140 ? `${sentence.slice(0, 137)}…` : sentence;
}

/** "Brand / Colours / Swap" → folder "Brand / Colours", leaf "Swap". */
export function splitName(name: string): { folder: string; leaf: string } {
  const parts = name
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 1) return { folder: "", leaf: name.trim() };
  return { folder: parts.slice(0, -1).join(" / "), leaf: parts[parts.length - 1] };
}

/** Scripts by folder: the ones without a folder first, then folders A–Z. */
export function byFolder<T extends { name: string }>(list: T[]): { folder: string; items: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const item of [...list].sort((a, b) => a.name.localeCompare(b.name))) {
    const { folder } = splitName(item.name);
    groups.set(folder, [...(groups.get(folder) ?? []), item]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)))
    .map(([folder, items]) => ({ folder, items }));
}
