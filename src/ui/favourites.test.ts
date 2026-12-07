import { describe, expect, test } from "bun:test";
import { moveFavourite, shiftFavourite, toggleFavourite } from "./favourites";

describe("favourites", () => {
  test("toggle adds at the end and takes off", () => {
    expect(toggleFavourite(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleFavourite(["a", "b"], "a")).toEqual(["b"]);
  });

  test("move puts it before the one it was dropped on, or at the end", () => {
    expect(moveFavourite(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(moveFavourite(["a", "b", "c"], "a", "c")).toEqual(["b", "a", "c"]);
    expect(moveFavourite(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"]);
    expect(moveFavourite(["a", "b"], "x", "a")).toEqual(["a", "b"]);
  });

  test("shift: one place up or down, not past the ends", () => {
    expect(shiftFavourite(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(shiftFavourite(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
    expect(shiftFavourite(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    expect(shiftFavourite(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
    expect(shiftFavourite(["a", "b", "c"], "a", 1)).toEqual(["b", "a", "c"]);
  });
});
