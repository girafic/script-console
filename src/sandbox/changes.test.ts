import { afterEach, describe, expect, test } from "bun:test";
import { compare, takeSnapshot } from "./changes";

// A small stand-in for a Penpot file: plain objects shaped like layers.
type Layer = Record<string, unknown> & { id: string; name: string; type: string; children?: Layer[] };
function layer(id: string, props: Partial<Layer> = {}, children: Layer[] = []): Layer {
  const l: Layer = { id, name: id, type: "rectangle", x: 0, y: 0, width: 10, height: 10, fills: [], children, ...props };
  for (const c of children) c.parent = l;
  return l;
}
function file(pages: { id: string; name: string; root: Layer }[]) {
  (globalThis as Record<string, unknown>).penpot = {
    currentPage: pages[0],
    currentFile: { pages },
  };
}

afterEach(() => {
  delete (globalThis as Record<string, unknown>).penpot;
});

describe("changes", () => {
  test("reports what changed, what is new and what is gone", () => {
    const a = layer("a", { fills: [{ fillColor: "#ff0000" }] });
    const b = layer("b");
    const gone = layer("gone");
    const root = layer("root", { type: "frame" }, [a, b, gone]);
    file([{ id: "p1", name: "Page 1", root }]);
    const before = takeSnapshot()!;

    a.fills = [{ fillColor: "#00aa66" }];
    a.x = 40;
    const made = layer("made", { type: "board" }, [layer("made-child")]);
    made.parent = root;
    root.children = [a, b, made];
    const after = takeSnapshot()!;

    const report = compare(before, after);
    expect([report.changed, report.created, report.deleted]).toEqual([1, 1, 1]);
    const changed = report.items.find((i) => i.kind === "changed")!;
    expect(changed.name).toBe("a");
    expect(changed.props).toEqual([
      { key: "x", from: "0", to: "40" },
      { key: "fills", from: "#ff0000", to: "#00aa66" },
    ]);
    // A new board counts once, with what it holds.
    expect(report.items.find((i) => i.kind === "created")).toMatchObject({ name: "made", inside: 1 });
    expect(report.items.find((i) => i.kind === "deleted")?.name).toBe("gone");
  });

  test("a layer that moved with its board is not listed; the board is", () => {
    const child = layer("child", { x: 5, y: 5 });
    const board = layer("board", { type: "board" }, [child]);
    const root = layer("root", { type: "frame" }, [board]);
    file([{ id: "p1", name: "Page 1", root }]);
    const before = takeSnapshot()!;
    board.x = 100;
    child.x = 105;
    const report = compare(before, takeSnapshot()!);
    expect(report.items.map((i) => i.name)).toEqual(["board"]);
  });

  test("deleting a layer does not list the ones above it; reordering does", () => {
    const [a, b, c, d] = ["a", "b", "c", "d"].map((id, i) => layer(id, { parentIndex: i }));
    const root = layer("root", { type: "frame" }, [a, b, c, d]);
    file([{ id: "p1", name: "Page 1", root }]);
    const before = takeSnapshot()!;
    root.children = [a, c, d];
    c.parentIndex = 1;
    d.parentIndex = 2;
    expect(compare(before, takeSnapshot()!).items.map((i) => `${i.kind}:${i.name}`)).toEqual(["deleted:b"]);
    const before2 = takeSnapshot()!;
    a.parentIndex = 2;
    d.parentIndex = 0;
    const report = compare(before2, takeSnapshot()!);
    // a and d swapped places; c stayed in the middle and is not listed.
    expect(report.items.map((i) => [i.name, i.props?.map((p) => `${p.key} ${p.from}→${p.to}`).join()])).toEqual([
      ["a", "order 1→3"],
      ["d", "order 3→1"],
    ]);
  });

  test("one layer brought to the front is one change, not every sibling", () => {
    const list = Array.from({ length: 10 }, (_, i) => layer(`l${i}`, { parentIndex: i }));
    const root = layer("root", { type: "frame" }, list);
    file([{ id: "p1", name: "Page 1", root }]);
    const before = takeSnapshot()!;
    list[0].parentIndex = 10;
    const report = compare(before, takeSnapshot()!);
    expect(report.items.map((i) => `${i.name} ${i.props?.map((p) => `${p.key} ${p.from}→${p.to}`).join()}`)).toEqual(["l0 order 1→10"]);
  });

  test("nothing changed: an empty report", () => {
    const root = layer("root", { type: "frame" }, [layer("a")]);
    file([{ id: "p1", name: "Page 1", root }]);
    const report = compare(takeSnapshot()!, takeSnapshot()!);
    expect(report.items).toEqual([]);
    expect(report.scope).toBe("file");
  });

  test("a file too big for all pages is compared on the open page; too big for that: null", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => layer(`l${i}`));
    file([
      { id: "p1", name: "Page 1", root: layer("r1", { type: "frame" }, many(3000)) },
      { id: "p2", name: "Page 2", root: layer("r2", { type: "frame" }, many(3000)) },
    ]);
    expect(takeSnapshot()?.scope).toBe("page");
    file([{ id: "p1", name: "Page 1", root: layer("r1", { type: "frame" }, many(5000)) }]);
    expect(takeSnapshot()).toBeNull();
  });
});
