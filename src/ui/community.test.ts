import { describe, expect, test } from "bun:test";
import { nameFromFile, readTags } from "./community";

describe("community scripts", () => {
  test("name and author from tags, else from the file name", () => {
    expect(readTags("// Counts words.\n// @name Word count\n// @author ada\nreturn 1;")).toEqual({ name: "Word count", author: "ada" });
    expect(readTags("return 1;")).toEqual({ name: undefined, author: undefined });
    expect(nameFromFile("count-words.js")).toBe("Count words");
    expect(nameFromFile("swap_two_layers.ts")).toBe("Swap two layers");
  });
});
