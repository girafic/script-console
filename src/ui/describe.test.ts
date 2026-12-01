import { describe, expect, test } from "bun:test";
import { byFolder, describeScript, splitName } from "./describe";

describe("describeScript", () => {
  test("takes the first sentence of the comment the script starts with", () => {
    expect(describeScript("// Hides boards from view mode. More here.\n// And here.\nreturn 1;")).toBe("Hides boards from view mode.");
    expect(describeScript("\n// Lists the boards\n// on this page\nreturn 1;")).toBe("Lists the boards on this page");
    expect(describeScript("/*\nWelcome to Script Console.\n\nScripts are …\n*/\nprint(1);")).toBe("Welcome to Script Console.");
    expect(describeScript("// @timeout 60\n// Waits a long time.\n")).toBe("Waits a long time.");
    expect(describeScript("return 1; // not at the start")).toBe("");
  });

  test("cuts a long one", () => {
    expect(describeScript(`// ${"word ".repeat(60)}`).length).toBe(138);
  });
});

describe("folders", () => {
  test("a name with / is filed in a folder", () => {
    expect(splitName("Brand / Colours / Swap")).toEqual({ folder: "Brand / Colours", leaf: "Swap" });
    expect(splitName("Swap")).toEqual({ folder: "", leaf: "Swap" });
    expect(splitName("Brand/Swap")).toEqual({ folder: "Brand", leaf: "Swap" });
  });

  test("scripts without a folder come first, then the folders A–Z", () => {
    const groups = byFolder([{ name: "Zoom" }, { name: "Brand / Swap" }, { name: "Admin / Clean" }, { name: "Brand / Check" }, { name: "Align" }]);
    expect(groups.map((g) => [g.folder, g.items.map((i) => i.name)])).toEqual([
      ["", ["Align", "Zoom"]],
      ["Admin", ["Admin / Clean"]],
      ["Brand", ["Brand / Check", "Brand / Swap"]],
    ]);
  });
});
