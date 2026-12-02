/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { Lang, Script } from "../protocol";

// Scripts as files: one script is a .js or .ts file named after it; all
// scripts are a zip of such files. Plain files, so they can live in git,
// be edited elsewhere and be imported again.

export interface ImportedFile {
  name: string;
  lang: Lang;
  code: string;
}

const EXT: Record<Lang, string> = { js: "js", ts: "ts" };

/** A file name for a script name: readable, safe on every OS. */
export function fileName(name: string, lang: Lang): string {
  const base =
    name
      .trim()
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")
      .replace(/\s+/g, " ")
      .replace(/^[.\s-]+|[.\s-]+$/g, "")
      .slice(0, 120) || "Untitled";
  return `${base}.${EXT[lang]}`;
}

/** The zip of all scripts; names that clash get " (2)", " (3)" … */
export function zipScripts(scripts: Script[]): Uint8Array {
  const used = new Set<string>();
  const entries: Record<string, Uint8Array> = {};
  for (const s of scripts) {
    let name = fileName(s.name, s.lang);
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      name = fileName(`${s.name} (${n})`, s.lang);
    }
    used.add(name.toLowerCase());
    entries[name] = strToU8(s.code);
  }
  return zipSync(entries, { level: 6 });
}

function fromPath(path: string, text: string): ImportedFile | null {
  const base = path.split("/").pop() ?? path;
  const m = base.match(/^(.*)\.(js|mjs|cjs|ts|mts|cts)$/i);
  if (!m || base.startsWith(".")) return null;
  return { name: m[1].trim() || "Untitled", lang: /ts$/i.test(m[2]) ? "ts" : "js", code: text };
}

/** Reads picked files: .js/.ts files, and zips of them. Other files are skipped. */
export async function readFiles(files: Iterable<File>): Promise<{ scripts: ImportedFile[]; skipped: string[] }> {
  const scripts: ImportedFile[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // A zip by its name or by its first bytes ("PK\x03\x04"), so a file
    // that lost its extension still imports.
    const isZip =
      /\.zip$/i.test(file.name) || (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4);
    if (isZip) {
      let entries: Record<string, Uint8Array>;
      try {
        entries = unzipSync(bytes);
      } catch {
        skipped.push(file.name);
        continue;
      }
      for (const [path, data] of Object.entries(entries)) {
        if (path.endsWith("/") || path.startsWith("__MACOSX/")) continue;
        const script = fromPath(path, strFromU8(data));
        if (script) scripts.push(script);
        else skipped.push(path);
      }
      continue;
    }
    const script = fromPath(file.name, strFromU8(bytes));
    if (script) scripts.push(script);
    else skipped.push(file.name);
  }
  return { scripts, skipped };
}

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  zip: "application/zip",
  json: "application/json",
  excalidraw: "application/json",
  csv: "text/csv",
  txt: "text/plain",
  md: "text/markdown",
  html: "text/html",
  css: "text/css",
  js: "text/javascript",
  ts: "text/plain",
};

/** A media type for a file by its extension; unknown text is plain text, unknown bytes are just bytes. */
export function typeFor(name: string, isText: boolean): string {
  const type = TYPES[name.split(".").pop()?.toLowerCase() ?? ""] ?? (isText ? "text/plain" : "application/octet-stream");
  return isText && !type.includes("charset") ? `${type};charset=utf-8` : type;
}

/** What a script's download() sends, ready to save: an object of files becomes a zip. */
export function scriptDownload(
  name: string,
  data: Uint8Array | string | Record<string, Uint8Array | string>,
  type?: string,
): { data: Uint8Array | string; type: string } {
  if (typeof data === "string" || ArrayBuffer.isView(data)) {
    return { data, type: type ?? typeFor(name, typeof data === "string") };
  }
  const entries: Record<string, Uint8Array> = {};
  for (const [path, value] of Object.entries(data)) entries[path] = typeof value === "string" ? strToU8(value) : value;
  return { data: zipSync(entries, { level: 6 }), type: type ?? "application/zip" };
}

/** Saves bytes or text as a file. Needs the manifest permission `allow:downloads`. */
export function download(name: string, data: Uint8Array | string, type: string): void {
  const blob = new Blob([data as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
