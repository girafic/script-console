import { describe, expect, test } from "bun:test";
import { downloadPayload } from "./download";

describe("downloadPayload", () => {
  test("text and bytes pass through; buffers and views become Uint8Array", () => {
    expect(downloadPayload("a.txt", "hi")).toEqual({ name: "a.txt", data: "hi" });
    const bytes = new Uint8Array([1, 2, 3]);
    expect(downloadPayload("a.bin", bytes).data).toBe(bytes);
    expect(downloadPayload("a.bin", bytes.buffer).data).toEqual(bytes);
    const view = new DataView(new Uint8Array([9, 8, 7, 6]).buffer, 1, 2);
    expect(downloadPayload("a.bin", view).data).toEqual(new Uint8Array([8, 7]));
  });

  test("an object of files stays an object, for the zip", () => {
    const out = downloadPayload(" boards.zip ", { "a.svg": "<svg/>", "b.png": new Uint8Array([1]) });
    expect(out.name).toBe("boards.zip");
    expect(out.data).toEqual({ "a.svg": "<svg/>", "b.png": new Uint8Array([1]) });
  });

  test("a name, and text or bytes, are required", () => {
    expect(() => downloadPayload("", "x")).toThrow("give the file a name");
    expect(() => downloadPayload("a.txt", 42)).toThrow("not text or bytes");
    expect(() => downloadPayload("a.zip", { "a.txt": 1 })).toThrow('"a.txt" is not text or bytes');
    expect(() => downloadPayload("a.zip", {})).toThrow("no files");
  });
});
