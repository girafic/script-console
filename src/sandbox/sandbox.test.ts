// bun test src
import { describe, expect, test } from "bun:test";
import { ConsoleCapture } from "./console-capture";
import { parseFrame } from "./runner";
import { serialize } from "./serialize";

describe("serialize", () => {
  test("plain data stays readable", () => {
    expect(serialize({ a: 1, b: ["x", true, null] })).toEqual({
      t: "obj",
      cls: undefined,
      more: undefined,
      entries: [
        ["a", { t: "prim", v: 1 }],
        [
          "b",
          { t: "arr", cls: undefined, more: undefined, items: [{ t: "prim", v: "x" }, { t: "prim", v: true }, { t: "prim", v: null }] },
        ],
      ],
    });
  });

  test("special numbers, undefined, bigint and functions", () => {
    expect(serialize(NaN)).toEqual({ t: "num", v: "NaN" });
    expect(serialize(-Infinity)).toEqual({ t: "num", v: "-Infinity" });
    expect(serialize(undefined)).toEqual({ t: "undef" });
    expect(serialize(10n)).toEqual({ t: "bigint", v: "10" });
    expect(serialize(function named() {})).toEqual({ t: "fn", name: "named" });
  });

  test("cycles are cut", () => {
    const a: Record<string, unknown> = { name: "a" };
    a.self = a;
    const s = serialize(a);
    expect(s.t === "obj" && s.entries[1]).toEqual(["self", { t: "circular" }]);
  });

  test("a value seen twice but not in a cycle is shown twice", () => {
    const shared = { x: 1 };
    const s = serialize([shared, shared]);
    expect(s.t === "arr" && s.items.every((i) => i.t === "obj")).toBe(true);
  });

  test("Penpot-like objects (class instances with id and name) become refs", () => {
    class Proxyish {
      get id() {
        return "123";
      }
      get name() {
        return "Board 1";
      }
      get type() {
        return "board";
      }
      get parent() {
        throw new Error("must not be read");
      }
    }
    expect(serialize(new Proxyish())).toEqual({ t: "ref", cls: "Proxyish", id: "123", name: "Board 1", type: "board" });
  });

  test("a layer brings its page along, so the panel can select it there", () => {
    const layer = { id: "1", name: "Card", type: "board", $page: { uuid: "p-1" } };
    expect(serialize(Object.create({ get id() { return layer.id; }, get name() { return layer.name; }, get type() { return layer.type; }, get $page() { return layer.$page; } })))
      .toMatchObject({ t: "ref", id: "1", type: "board", page: "p-1" });
  });

  test("bytes as base64, like the MCP", () => {
    expect(serialize(new Uint8Array([1, 2, 3]))).toEqual({ t: "bytes", length: 3, base64: "AQID" });
  });

  test("long arrays are cut with a count", () => {
    const s = serialize(Array.from({ length: 600 }, (_, i) => i));
    expect(s.t === "arr" && [s.items.length, s.more]).toEqual([500, 100]);
  });

  test("Map and Set", () => {
    const m = serialize(new Map([["k", 1]]));
    expect(m.t === "obj" && [m.cls, m.entries]).toEqual(["Map(1)", [["k", { t: "prim", v: 1 }]]]);
    const set = serialize(new Set([1]));
    expect(set.t === "arr" && set.cls).toBe("Set(1)");
  });

  test("a throwing getter does not break the result", () => {
    const o = Object.defineProperty({}, "bad", {
      enumerable: true,
      get() {
        throw new Error("nope");
      },
    });
    const s = serialize(o);
    expect(s.t === "obj" && s.entries[0][1].t).toBe("err");
  });
});

describe("ConsoleCapture", () => {
  test("levels, groups, counters and assert", () => {
    const c = new ConsoleCapture();
    c.log("a", 1);
    c.group("g");
    c.warn("w");
    c.groupEnd();
    c.count();
    c.count();
    c.assert(false, "x");
    c.assert(true, "never");
    const e = c.getEntries();
    expect(e.map((x) => [x.level, x.method, x.depth])).toEqual([
      ["log", "log", 0],
      ["log", "group", 0],
      ["warn", "warn", 1],
      ["log", "count", 0],
      ["log", "count", 0],
      ["error", "assert", 0],
    ]);
    expect(e[4].parts[0]).toEqual({ t: "prim", v: "default: 2" });
  });

  test("each line carries the caller's line and is passed on as it comes", () => {
    const c = new ConsoleCapture();
    const seen: number[] = [];
    let line = 4;
    c.locate = () => line++;
    c.onEntry = (e) => seen.push(e.line ?? -1);
    c.log("a");
    c.write("log", "print", ["b"]);
    expect(seen).toEqual([4, 5]);
    expect(c.getEntries().map((e) => e.method)).toEqual(["log", "print"]);
  });

  test("resetLog starts a new run", () => {
    const c = new ConsoleCapture();
    c.log("x");
    c.resetLog();
    expect(c.getEntries()).toEqual([]);
  });

  test("a runaway loop is capped", () => {
    const c = new ConsoleCapture();
    for (let i = 0; i < 2100; i++) c.log(i);
    const e = c.getEntries();
    expect(e.length).toBe(2001);
    expect(e[2000].parts[0]).toEqual({ t: "prim", v: "100 more console lines were dropped." });
  });
});

describe("parseFrame", () => {
  test("Chrome frames with a sourceURL", () => {
    expect(parseFrame("    at eval (script-console:///script.js:5:9)")).toEqual({
      site: "script-console:///script.js",
      line: 5,
      column: 9,
    });
    expect(parseFrame("    at Array.forEach (<anonymous>)")).toBeNull();
  });

  test("Chrome eval frames", () => {
    expect(
      parseFrame("    at mk (eval at <anonymous> (eval at makeEvaluate (https://x/libs.js:1:2)), <anonymous>:5:66)"),
    ).toEqual({ site: "eval at <anonymous> (eval at makeEvaluate (https://x/libs.js:1:2)), <anonymous>", line: 5, column: 66 });
  });

  test("Firefox frames", () => {
    expect(parseFrame("mk@script-console:///script.js:7:3")).toEqual({
      site: "script-console:///script.js",
      line: 7,
      column: 3,
    });
  });
});
