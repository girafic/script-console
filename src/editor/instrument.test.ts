// bun test src
import { describe, expect, test } from "bun:test";
import { DEFAULT_LIMIT_MS, instrument, originalColumn, timeLimitMs, TICK } from "./instrument";

describe("instrument", () => {
  test("every kind of loop gets the check, on its own line", () => {
    const code = [
      "for (let i = 0; i < 3; i++) { a(); }",
      "for (const k in o) b();",
      "for (const v of xs) c();",
      "while (x) {}",
      "do { d(); } while (y);",
      "for await (const v of it) ;",
    ].join("\n");
    const out = instrument(code);
    expect(out.code.split("\n").length).toBe(6);
    expect(out.code.split(`${TICK}();`).length - 1).toBe(6);
    expect(out.code).toContain(`for (const k in o) {${TICK}();b();}`);
    expect(out.code).toContain(`while (x) {${TICK}();}`);
    expect(out.code).toContain(`for await (const v of it) {${TICK}();;}`);
  });

  test("MCP scripts keep working: top-level return and await parse", () => {
    const code = "const r = await penpot.openPage(p);\nfor (const b of bs) b.x = 1;\nreturn r;";
    const out = instrument(code);
    expect(out.insertions.length).toBe(2);
    expect(out.code).toContain("return r;");
  });

  test("loops in nested functions and callbacks too", () => {
    const out = instrument("xs.forEach(x => { while (x--) {} });\nfunction f() { for (;;) {} }");
    expect(out.insertions.length).toBe(2);
  });

  test("code that does not parse is left alone", () => {
    expect(instrument("return 1 +;")).toEqual({ code: "return 1 +;", insertions: [] });
  });

  test("no loops, no change", () => {
    expect(instrument("return penpot.selection;").insertions).toEqual([]);
  });
});

describe("originalColumn", () => {
  test("columns after an insertion on the same line move back", () => {
    const code = "for (const s of xs) { s.boom.x; }";
    const out = instrument(code);
    const original = code.indexOf("s.boom") + 1;
    const shifted = out.code.indexOf("s.boom") + 1;
    expect(originalColumn(out.insertions, 1, shifted)).toBe(original);
  });

  test("a column inside the added check maps to where it was added", () => {
    const code = "for (const b of xs) b.name = 'x';";
    const out = instrument(code);
    const body = code.indexOf("b.name") + 1;
    expect(originalColumn(out.insertions, 1, body + 5)).toBe(body);
  });

  test("other lines and columns before the insertion stay", () => {
    const out = instrument("for (;;) { x(); }");
    expect(originalColumn(out.insertions, 1, 3)).toBe(3);
    expect(originalColumn(out.insertions, 2, 30)).toBe(30);
  });
});

describe("timeLimitMs", () => {
  test("default, seconds and off", () => {
    expect(timeLimitMs("return 1;")).toBe(DEFAULT_LIMIT_MS);
    expect(timeLimitMs("// @timeout 60\nreturn 1;")).toBe(60_000);
    expect(timeLimitMs("const a = 1;\n  // @timeout 2.5")).toBe(2_500);
    expect(timeLimitMs("// @timeout off")).toBeNull();
    expect(timeLimitMs("x = '// @timeout 5'")).toBe(DEFAULT_LIMIT_MS);
  });
});
