/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// Just enough of source map v3 to map a line of transpiled TypeScript back
// to the editor: TypeScript drops type-only lines, so the lines move.

export interface SourceMap {
  version: number;
  mappings: string;
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeVlq(segment: string): number[] {
  const values: number[] = [];
  let value = 0;
  let shift = 0;
  for (const char of segment) {
    const digit = BASE64.indexOf(char);
    if (digit < 0) return values;
    value += (digit & 31) << shift;
    if (digit & 32) {
      shift += 5;
    } else {
      values.push(value & 1 ? -(value >>> 1) : value >>> 1);
      value = 0;
      shift = 0;
    }
  }
  return values;
}

/**
 * Generated line/column (1-based) → original line/column (1-based), or null
 * when the line has no mapping. Picks the last segment at or before the
 * column, else the first segment of the line.
 */
export function mapLine(map: SourceMap, line: number, column = 1): { line: number; column: number } | null {
  const lines = map.mappings.split(";");
  let sourceLine = 0;
  let sourceColumn = 0;
  let found: { line: number; column: number } | null = null;
  for (let i = 0; i < lines.length && i < line; i++) {
    let generatedColumn = 0;
    let first: { line: number; column: number } | null = null;
    let best: { line: number; column: number } | null = null;
    for (const segment of lines[i].split(",")) {
      if (!segment) continue;
      const v = decodeVlq(segment);
      generatedColumn += v[0] ?? 0;
      if (v.length >= 4) {
        sourceLine += v[2];
        sourceColumn += v[3];
        const here = { line: sourceLine + 1, column: sourceColumn + 1 };
        first ??= here;
        if (generatedColumn <= column - 1) best = here;
      }
    }
    if (i === line - 1) found = best ?? first;
  }
  return found;
}
