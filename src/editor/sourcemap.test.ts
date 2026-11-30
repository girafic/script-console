// bun test src
import { describe, expect, test } from "bun:test";
import { mapLine } from "./sourcemap";

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function vlq(n: number): string {
  let v = n < 0 ? (-n << 1) | 1 : n << 1;
  let out = "";
  do {
    let digit = v & 31;
    v >>>= 5;
    if (v > 0) digit |= 32;
    out += BASE64[digit];
  } while (v > 0);
  return out;
}

/** lines[i] = segments of generated line i+1 as [generatedColumn, sourceLine, sourceColumn] (0-based). */
function encode(lines: [number, number, number][][]): string {
  let srcLine = 0;
  let srcCol = 0;
  return lines
    .map((segments) => {
      let genCol = 0;
      return segments
        .map(([g, l, c]) => {
          const s = vlq(g - genCol) + vlq(0) + vlq(l - srcLine) + vlq(c - srcCol);
          genCol = g;
          srcLine = l;
          srcCol = c;
          return s;
        })
        .join(",");
    })
    .join(";");
}

describe("mapLine", () => {
  // Like TypeScript output for a script whose line 1 is an interface, which
  // the JavaScript drops: generated lines 1..3 come from source lines 2..4.
  const map = {
    version: 3,
    mappings: encode([
      [[0, 1, 0], [6, 1, 6]],
      [[0, 2, 0]],
      [[0, 3, 0], [7, 3, 7], [11, 3, 11]],
    ]),
  };

  test("a generated line maps to its source line", () => {
    expect(mapLine(map, 1)?.line).toBe(2);
    expect(mapLine(map, 2)?.line).toBe(3);
    expect(mapLine(map, 3)?.line).toBe(4);
  });

  test("the column picks the segment at or before it", () => {
    expect(mapLine(map, 3, 9)).toEqual({ line: 4, column: 8 });
    expect(mapLine(map, 3, 1)).toEqual({ line: 4, column: 1 });
  });

  test("a line without mappings gives null", () => {
    expect(mapLine({ version: 3, mappings: ";;" }, 2)).toBeNull();
  });
});
