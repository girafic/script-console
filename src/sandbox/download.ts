/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// download(name, data): what a script saves, made ready for the panel,
// which turns it into a file (and an object of files into a zip).

export type FileData = Uint8Array | string;
export type DownloadData = FileData | Record<string, FileData>;

// By its tag: bytes from a worker or the panel come from another realm.
const isArrayBuffer = (value: unknown): value is ArrayBuffer =>
  Object.prototype.toString.call(value) === "[object ArrayBuffer]";

function fileData(value: unknown, what: string): FileData {
  if (typeof value === "string" || value instanceof Uint8Array) return value;
  if (isArrayBuffer(value)) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new Error(`download(): ${what} is not text or bytes (a string, Uint8Array or ArrayBuffer).`);
}

/** Checks a download's name and data; an object of files stays an object (the panel zips it). */
export function downloadPayload(name: unknown, data: unknown): { name: string; data: DownloadData } {
  const fileName = String(name ?? "").trim();
  if (!fileName) throw new Error('download(name, data): give the file a name, e.g. "boards.zip".');
  if (data !== null && typeof data === "object" && !isArrayBuffer(data) && !ArrayBuffer.isView(data)) {
    const files: Record<string, FileData> = {};
    for (const [path, value] of Object.entries(data as Record<string, unknown>)) {
      files[path] = fileData(value, `"${path}"`);
    }
    if (Object.keys(files).length === 0) throw new Error("download(): the zip has no files.");
    return { name: fileName, data: files };
  }
  return { name: fileName, data: fileData(data, "the data") };
}
