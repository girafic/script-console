/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { describe, expect, it } from "bun:test";
import { addLine, lineScript } from "./repl";

const run = async (line: string, globals: Record<string, unknown> = {}) => {
  const out = lineScript(line);
  if ("error" in out) throw new Error(out.error);
  const fn = new Function(...Object.keys(globals), `return (async () => {\n${out.code}\n})();`);
  return fn(...Object.values(globals));
};

describe("lineScript", () => {
  it("returns the value of an expression", async () => {
    expect(await run("1 + 2")).toBe(3);
    expect(await run("  [1, 2].map(n => n * 2)  ")).toEqual([2, 4]);
  });

  it("returns the last expression after statements", async () => {
    expect(await run("const a = 2; let b = 3; a * b")).toBe(6);
    expect(await run("const a = 2; a;")).toBe(2);
  });

  it("returns nothing for a statement", async () => {
    expect(await run("const a = 2")).toBeUndefined();
    expect(await run("for (const x of [1]) {}")).toBeUndefined();
  });

  it("reads braces as an object", async () => {
    expect(await run("{ a: 1, b: [2] }")).toEqual({ a: 1, b: [2] });
    expect(await run("{ const a = 1; }")).toBeUndefined();
  });

  it("awaits", async () => {
    expect(await run("await Promise.resolve(5)")).toBe(5);
  });

  it("keeps a comment at the end out of the way", async () => {
    expect(await run("1 + 1 // two")).toBe(2);
  });

  it("uses the globals", async () => {
    expect(await run("_.length", { _: [1, 2, 3] })).toBe(3);
  });

  it("says why a line does not parse", () => {
    expect(lineScript("1 +")).toEqual({ error: expect.stringMatching(/^Unexpected token$/) });
  });
});

describe("addLine", () => {
  it("moves a repeated line to the end", () => {
    expect(addLine(["a", "b", "c"], "a")).toEqual(["b", "c", "a"]);
  });
});
