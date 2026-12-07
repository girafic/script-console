/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";
import type { Lang } from "../protocol";

// Sharing scripts without a server: a share link carries the script itself,
// compressed, after "#s=" (the part of a URL that is never sent to a server).
// Import from URL takes such a link, or a script's address: a raw file, a
// GitHub file page or a gist.

export interface SharedScript {
  name: string;
  lang: Lang;
  code: string;
}

const MAX_BYTES = 500_000;

/** Longer links are cut off or not linked by many chats and forums. */
export const LONG_LINK = 8000;

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/** A link that opens `script`: `base` is where Script Console is hosted. */
export function shareLink(base: string, script: SharedScript): string {
  const json = JSON.stringify({ v: 1, n: script.name, l: script.lang, c: script.code });
  return `${base}#s=${toBase64Url(deflateSync(strToU8(json), { level: 9 }))}`;
}

/** The script in a share link, or null if it is not one. */
export function readShareLink(url: string): SharedScript | null {
  const at = url.indexOf("#");
  if (at < 0) return null;
  const data = new URLSearchParams(url.slice(at + 1)).get("s");
  if (!data) return null;
  try {
    const v = JSON.parse(strFromU8(inflateSync(fromBase64Url(data)))) as { n?: unknown; l?: unknown; c?: unknown };
    if (typeof v.c !== "string") return null;
    return {
      name: typeof v.n === "string" && v.n.trim() ? v.n.trim() : "Shared script",
      lang: v.l === "ts" ? "ts" : "js",
      code: v.c,
    };
  } catch {
    return null;
  }
}

/**
 * The script as Markdown, for a forum post or an issue. A link too long to
 * travel well is left out: the code block is enough to copy it.
 */
export function toMarkdown(script: SharedScript, link: string): string {
  let fence = "```";
  while (script.code.includes(fence)) fence += "`";
  const code = script.code.endsWith("\n") ? script.code : `${script.code}\n`;
  const title = link.length <= LONG_LINK ? `**${script.name}** · [open in Script Console](${link})` : `**${script.name}**`;
  return `${title}\n\n${fence}${script.lang}\n${code}${fence}\n`;
}

function fromName(fileName: string, code: string): SharedScript {
  const base = decodeURIComponent(fileName.split("/").pop() || "") || "Imported script";
  const m = base.match(/^(.*)\.(js|mjs|cjs|ts|mts|cts)$/i);
  return { name: (m ? m[1] : base).trim() || "Imported script", lang: m && /ts$/i.test(m[2]) ? "ts" : "js", code };
}

export async function get(url: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error("Could not load it: offline, a wrong address, or the server does not allow it (CORS).");
  }
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response;
}

export async function getText(url: string): Promise<string> {
  const text = await (await get(url)).text();
  if (text.length > MAX_BYTES) throw new Error("That file is too big for a script.");
  return text;
}

/**
 * The scripts at `address`: a share link, a gist (all its .js/.ts files),
 * a GitHub file page, or any address that gives the script as text.
 */
export async function fetchScripts(address: string): Promise<SharedScript[]> {
  const shared = readShareLink(address.trim());
  if (shared) return [shared];
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    throw new Error("That is not a web address.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only http and https addresses work.");

  const gist = url.hostname === "gist.github.com" ? url.pathname.match(/^\/(?:[^/]+\/)?([0-9a-f]{8,})\/?$/i) : null;
  if (gist) {
    const data = (await (await get(`https://api.github.com/gists/${gist[1]}`)).json()) as {
      files?: Record<string, { filename: string; content?: string; truncated?: boolean; raw_url: string }>;
    };
    const scripts: SharedScript[] = [];
    for (const file of Object.values(data.files ?? {})) {
      if (!/\.(js|mjs|cjs|ts|mts|cts)$/i.test(file.filename)) continue;
      const code = file.truncated || file.content === undefined ? await getText(file.raw_url) : file.content;
      scripts.push(fromName(file.filename, code));
    }
    if (scripts.length === 0) throw new Error("That gist has no .js or .ts file.");
    return scripts;
  }

  // A file page on GitHub: its raw file.
  const blob = url.hostname === "github.com" ? url.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/(.+)$/) : null;
  const target = blob ? `https://raw.githubusercontent.com/${blob[1]}/${blob[2]}/${blob[3]}` : url.toString();
  const text = await getText(target);
  if (/^\s*<(!doctype|html)/i.test(text)) {
    throw new Error("That address gives a web page, not a script. Use the link to the raw file.");
  }
  return [fromName(new URL(target).pathname, text)];
}
