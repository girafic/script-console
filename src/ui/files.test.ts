// bun test src
import { describe, expect, test } from "bun:test";
import { TICK as UI_TICK } from "../editor/instrument";
import { TICK as SANDBOX_TICK } from "../sandbox/runner";
import type { Script } from "../protocol";
import { strFromU8, unzipSync } from "fflate";
import { fileName, readFiles, scriptDownload, typeFor, zipScripts } from "./files";

const script = (name: string, lang: "js" | "ts", code: string): Script => ({ id: name, name, lang, code, updatedAt: 0 });

describe("files", () => {
  test("file names are safe and keep the language", () => {
    expect(fileName("Hide boards / view mode", "js")).toBe("Hide boards - view mode.js");
    expect(fileName("  ", "ts")).toBe("Untitled.ts");
    expect(fileName('a:b*c?"d"<e>|f', "js")).toBe("a-b-c-d-e-f.js");
  });

  test("zip and read back, with clashing names kept apart", async () => {
    const zip = zipScripts([script("One", "js", "return 1;"), script("one", "js", "return 2;"), script("Two", "ts", "const x: number = 2;")]);
    const { scripts, skipped } = await readFiles([new File([zip as BlobPart], "all.zip")]);
    expect(skipped).toEqual([]);
    expect(scripts.map((s) => [s.name, s.lang, s.code])).toEqual([
      ["One", "js", "return 1;"],
      ["one (2)", "js", "return 2;"],
      ["Two", "ts", "const x: number = 2;"],
    ]);
  });

  test("a zip without its extension is still a zip", async () => {
    const zip = zipScripts([script("One", "js", "return 1;")]);
    const { scripts } = await readFiles([new File([zip as BlobPart], "download")]);
    expect(scripts.map((s) => s.name)).toEqual(["One"]);
  });

  test("single files; other files are skipped", async () => {
    const { scripts, skipped } = await readFiles([
      new File(["return 3;"], "three.mjs"),
      new File(["x"], "notes.txt"),
    ]);
    expect(scripts).toEqual([{ name: "three", lang: "js", code: "return 3;" }]);
    expect(skipped).toEqual(["notes.txt"]);
  });

  test("the loop check has the same name in the UI and the sandbox", () => {
    expect(UI_TICK).toBe(SANDBOX_TICK);
  });
});

describe("download() from a script", () => {
  test("the type follows the extension; text gets a charset", () => {
    expect(typeFor("board.png", false)).toBe("image/png");
    expect(typeFor("Board.SVG", true)).toBe("image/svg+xml;charset=utf-8");
    expect(typeFor("notes", true)).toBe("text/plain;charset=utf-8");
    expect(typeFor("blob", false)).toBe("application/octet-stream");
  });

  test("a file stays as it is; an object of files becomes a zip", () => {
    const bytes = new Uint8Array([1, 2]);
    expect(scriptDownload("a.pdf", bytes)).toEqual({ data: bytes, type: "application/pdf" });
    expect(scriptDownload("a.txt", "hi", "text/x-custom")).toEqual({ data: "hi", type: "text/x-custom" });
    const zip = scriptDownload("boards.zip", { "a.svg": "<svg/>", "b/c.png": bytes });
    expect(zip.type).toBe("application/zip");
    const files = unzipSync(zip.data as Uint8Array);
    expect(Object.keys(files).sort()).toEqual(["a.svg", "b/c.png"]);
    expect(strFromU8(files["a.svg"])).toBe("<svg/>");
    expect(files["b/c.png"]).toEqual(bytes);
  });
});
