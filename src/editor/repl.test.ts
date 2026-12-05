/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { addLine, lineScript, VARS } from "./repl";

/** A console session: the names and the object they live in, as in the panel and sandbox. */
function session(globals: Record<string, unknown> = {}) {
  const vars: Record<string, unknown> = {};
  let known: string[] = [];
  return {
    vars,
    async run(line: string) {
      const out = lineScript(line, known);
      if ("error" in out) throw new Error(out.error);
      known = [...new Set([...known, ...out.names])];
      const all = { ...globals, [VARS]: vars };
      const fn = new Function(...Object.keys(all), `"use strict"; return (async () => {\n${out.code}\n})();`);
      return fn(...Object.values(all));
    },
  };
}
const run = (line: string, globals?: Record<string, unknown>) => session(globals).run(line);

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

  it("keeps what a line declares for the next lines", async () => {
    const s = session();
    await s.run("const n = 6");
    expect(await s.run("n * 7")).toBe(42);
    await s.run("let { a, b: [c], ...rest } = { a: 1, b: [2], d: 3 }");
    expect(await s.run("[a, c, rest]")).toEqual([1, 2, { d: 3 }]);
    await s.run("function twice(x) { return 2 * x }");
    expect(await s.run("twice(n)")).toBe(12);
    await s.run("class Box { constructor(v) { this.v = v } }");
    expect(await s.run("new Box(n).v")).toBe(6);
  });

  it("lets a later line change or declare a name again", async () => {
    const s = session();
    await s.run("const n = 1");
    await s.run("n = n + 1");
    expect(await s.run("n")).toBe(2);
    await s.run("const n = 10");
    expect(await s.run("n")).toBe(10);
    await s.run("let n");
    expect(await s.run("n")).toBeUndefined();
  });

  it("keeps a name set before a line failed", async () => {
    const s = session();
    await expect(s.run("const a = 1; throw new Error('no')")).rejects.toThrow("no");
    expect(await s.run("a")).toBe(1);
  });

  it("names declarations, not names inside blocks", () => {
    const out = lineScript("const a = 1; { const inner = 2 } for (let i = 0; i < 1; i++) {} var [b, , c = 3] = []");
    expect("names" in out && out.names).toEqual(["a", "b", "c"]);
  });
});

describe("the sandbox", () => {
  it("keeps the console's names under the same name", () => {
    expect(readFileSync(new URL("../sandbox/runner.ts", import.meta.url), "utf8")).toContain(`${VARS}: this.consoleVars`);
  });
});

describe("addLine", () => {
  it("moves a repeated line to the end", () => {
    expect(addLine(["a", "b", "c"], "a")).toEqual(["b", "c", "a"]);
  });
});
