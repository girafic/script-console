import { describe, expect, test } from "bun:test";
import { fill, hex, hexColor, shapes, stroke } from "./helpers";

describe("colours", () => {
  test("short hex is written out; Penpot reads #eee as #000eee", () => {
    expect(hexColor("#eee")).toEqual({ color: "#eeeeee", alpha: 1 });
    expect(hexColor("#ABC")).toEqual({ color: "#aabbcc", alpha: 1 });
    expect(hexColor("#6911D4")).toEqual({ color: "#6911d4", alpha: 1 });
  });

  test("alpha in #rgba and #rrggbbaa becomes opacity", () => {
    expect(hexColor("#0008").alpha).toBeCloseTo(0.533, 2);
    expect(hexColor("#ff000080")).toEqual({ color: "#ff0000", alpha: 128 / 255 });
  });

  test("CSS names, rgb() and hsl() become hex; Penpot refuses names", () => {
    expect(hex("white")).toBe("#ffffff");
    expect(hex("RebeccaPurple")).toBe("#663399");
    expect(hexColor("transparent")).toEqual({ color: "#000000", alpha: 0 });
    expect(hex("rgb(255, 128, 0)")).toBe("#ff8000");
    expect(hexColor("rgba(0 0 0 / 50%)")).toEqual({ color: "#000000", alpha: 0.5 });
    expect(hex("rgb(100%, 0%, 0%)")).toBe("#ff0000");
    expect(hex("hsl(120, 100%, 25%)")).toBe("#008000");
    expect(hexColor("hsla(0 100% 50% / 0.25)")).toEqual({ color: "#ff0000", alpha: 0.25 });
  });

  test("anything else stays as it is", () => {
    expect(hexColor("var(--brand)")).toEqual({ color: "var(--brand)", alpha: 1 });
  });

  test("fill() and stroke() use it", () => {
    expect(fill("#eee")).toEqual({ fillColor: "#eeeeee", fillOpacity: 1 });
    expect(fill("#00000080", 0.5).fillOpacity).toBeCloseTo(0.25, 2);
    expect(stroke("#fff", 2)).toMatchObject({ strokeColor: "#ffffff", strokeWidth: 2, strokeOpacity: 1 });
    expect(fill("white")).toEqual({ fillColor: "#ffffff", fillOpacity: 1 });
  });
});

describe("Board() and Group()", () => {
  // Just enough of penpot for the two helpers.
  const fake = () => {
    const made: Record<string, unknown>[] = [];
    (globalThis as Record<string, unknown>).penpot = {
      createBoard: () => {
        const board = {
          type: "board",
          inside: [] as unknown[],
          appendChild(child: unknown) {
            this.inside.push(child);
          },
          resize(width: number, height: number) {
            Object.assign(this, { width, height });
          },
        };
        made.push(board);
        return board;
      },
      group: (members: unknown[]) => ({ type: "group", members }),
    };
    return made;
  };
  const shape = (name: string) => ({ type: "rectangle", name });

  test("children: [...] in the props are put in, not assigned", () => {
    fake();
    const a = shape("a");
    const b = shape("b");
    const c = shape("c");
    const board = shapes.Board({ name: "Card", width: 100, height: 50, children: [a, b] }, c) as unknown as Record<string, unknown>;
    expect(board.inside).toEqual([a, b, c]);
    expect("children" in board).toBe(false);
    expect(board).toMatchObject({ name: "Card", width: 100, height: 50 });
  });

  test("Group() takes children in the props too", () => {
    fake();
    const a = shape("a");
    const b = shape("b");
    const group = shapes.Group({ name: "Pair", children: [a] }, b) as unknown as Record<string, unknown>;
    expect(group.members).toEqual([a, b]);
    expect(group.name).toBe("Pair");
  });
});
