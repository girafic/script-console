import { describe, expect, test } from "bun:test";
import type { SNode } from "../protocol";
import { cellText, sortRows, tableOf, toCsv, toTableJson } from "./table";

const prim = (v: string | number | boolean | null): SNode => ({ t: "prim", v });
const obj = (entries: [string, SNode][]): SNode => ({ t: "obj", entries });

describe("table", () => {
  const rows: SNode = {
    t: "arr",
    items: [
      obj([["name", prim("Card")], ["width", prim(320)]]),
      obj([["name", prim("Button, big")], ["width", prim(48)], ["note", prim('say "hi"')]]),
      obj([["name", prim("avatar")], ["width", prim(1200)]]),
    ],
  };

  test("an array of objects: columns from all keys, in order", () => {
    const t = tableOf(rows)!;
    expect(t.index).toBe("#");
    expect(t.columns).toEqual(["name", "width", "note"]);
    expect(t.rows.map((r) => r.key)).toEqual(["0", "1", "2"]);
    expect(cellText(t.rows[0].cells[2])).toBe("");
  });

  test("an object of objects is keyed; a plain record or a list of numbers is no table", () => {
    const keyed = tableOf(obj([["a", obj([["x", prim(1)]])], ["b", obj([["x", prim(2)]])]]))!;
    expect(keyed.index).toBe("key");
    expect(keyed.rows.map((r) => r.key)).toEqual(["a", "b"]);
    expect(tableOf(obj([["a", prim(1)]]))).toBeNull();
    expect(tableOf({ t: "arr", items: [prim(1), prim(2)] })).toBeNull();
    expect(tableOf({ t: "arr", items: [] })).toBeNull();
  });

  test("a list of layers stays a tree (of links to click); a layer in a row is its name", () => {
    expect(tableOf({ t: "arr", items: [{ t: "ref", cls: "Board", id: "b1", name: "Home", type: "board" }] })).toBeNull();
    const t = tableOf({ t: "arr", items: [obj([["layer", { t: "ref", cls: "Board", id: "b1", name: "Home", type: "board" }], ["n", prim(2)]])] })!;
    expect(t.rows[0].cells.map(cellText)).toEqual(["Home", "2"]);
  });

  test("sorting: numbers as numbers, text naturally, descending too", () => {
    const t = tableOf(rows)!;
    expect(sortRows(t, 1, false).map((r) => r.key)).toEqual(["1", "0", "2"]);
    expect(sortRows(t, 0, false).map((r) => r.key)).toEqual(["2", "1", "0"]);
    expect(sortRows(t, 1, true).map((r) => r.key)).toEqual(["2", "0", "1"]);
  });

  test("CSV quotes what needs it; JSON keeps the values", () => {
    const t = tableOf(rows)!;
    expect(toCsv(t)).toBe('#,name,width,note\n0,Card,320,\n1,"Button, big",48,"say ""hi"""\n2,avatar,1200,\n');
    expect(JSON.parse(toTableJson(t))).toEqual([{ name: "Card", width: 320 }, { name: "Button, big", width: 48, note: 'say "hi"' }, { name: "avatar", width: 1200 }]);
  });
});
