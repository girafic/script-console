import { describe, expect, test } from "bun:test";
import { findParams, valuesForRun } from "./params";
import { paramValue } from "../sandbox/params";

describe("findParams", () => {
  test("finds each kind, in order, from literals", () => {
    const specs = findParams(`
const a = param("All pages", false);
const n = param("Columns", 5, { min: 1, max: 20, step: 1 });
const neg = param("Offset", -8);
const c = param("Colour", "#6911D4");
const s = param("Shape", "square", { choices: ["square", "circle"] });
const t = param(\`Name\`, "Tile");
const r = param("Keep", /^v6 \\/ iPad/i);
`);
    expect(specs.map((s) => [s.label, s.kind, s.value])).toEqual([
      ["All pages", "boolean", false],
      ["Columns", "number", 5],
      ["Offset", "number", -8],
      ["Colour", "color", "#6911D4"],
      ["Shape", "choice", "square"],
      ["Name", "string", "Tile"],
      ["Keep", "regex", "^v6 \\/ iPad"],
    ]);
    expect(specs[1]).toMatchObject({ min: 1, max: 20, step: 1 });
    expect(specs[4].choices).toEqual(["square", "circle"]);
    expect(specs[6].flags).toBe("i");
  });

  test("skips what is not written out, keeps the first of a label, survives bad code", () => {
    expect(findParams(`const x = param(name, 1); const y = param("A", value); const z = other("B", 1);`)).toEqual([]);
    expect(findParams(`param("A", 1); param("A", "two");`).map((s) => s.kind)).toEqual(["number"]);
    expect(findParams(`param("A", 1`)).toEqual([]);
    // Nested, in functions and loops too.
    expect(findParams(`async function f() { for (;;) { await param("Deep", true); } }`).map((s) => s.label)).toEqual(["Deep"]);
  });

  test("a choice not in its list is added first", () => {
    expect(findParams(`param("M", "x", { choices: ["a", "b"] })`)[0].choices).toEqual(["x", "a", "b"]);
  });
});

describe("valuesForRun", () => {
  test("sends only set values of the same type, for params in the code", () => {
    const specs = findParams(`param("A", 1); param("B", true); param("C", "x");`);
    expect(valuesForRun(specs, { A: 3, B: "yes" as never, D: 1, C: "y" })).toEqual({ A: 3, C: "y" });
  });
});

describe("paramValue (sandbox)", () => {
  test("returns the panel's value as the type of the code's value", () => {
    expect(paramValue({ n: 7 }, "n", 1)).toBe(7);
    expect(paramValue({ n: "x" }, "n", 1)).toBe(1);
    expect(paramValue({ b: true }, "b", false)).toBe(true);
    expect(paramValue({ s: 12 }, "s", "a")).toBe("12");
    const r = paramValue({ r: "^Icon" }, "r", /x/gi) as RegExp;
    expect(r.source).toBe("^Icon");
    expect(r.flags).toBe("gi");
    expect(paramValue({}, "missing", "fallback")).toBe("fallback");
    expect(paramValue(undefined, " n ", 2)).toBe(2);
    expect(() => paramValue({ r: "(" }, "r", /x/)).toThrow(/not a valid pattern/);
  });
});
