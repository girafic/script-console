/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// Favourite scripts: their ids (saved scripts, the file's, examples), in the
// order they were added. They belong to this browser, like the settings.

const KEY = "script-console:favourites";

export function loadFavourites(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(stored) ? [...new Set(stored.filter((id): id is string => typeof id === "string"))] : [];
  } catch {
    return [];
  }
}

export function saveFavourites(ids: string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    // Not remembered then.
  }
}

/** Adds the script at the end, or takes it off. */
export function toggleFavourite(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

/** Moves `id` to where `before` is (dropped on it), or to the end. */
export function moveFavourite(ids: string[], id: string, before: string | null): string[] {
  if (!ids.includes(id) || id === before) return ids;
  const rest = ids.filter((x) => x !== id);
  const at = before === null ? rest.length : rest.indexOf(before);
  return at < 0 ? [...rest, id] : [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** One place up (-1) or down (1), as ⌥↑ / ⌥↓ in the menu do. */
export function shiftFavourite(ids: string[], id: string, by: -1 | 1): string[] {
  const at = ids.indexOf(id);
  if (at < 0) return ids;
  if (by < 0) return at === 0 ? ids : moveFavourite(ids, id, ids[at - 1]);
  return at === ids.length - 1 ? ids : moveFavourite(ids, id, ids[at + 2] ?? null);
}
