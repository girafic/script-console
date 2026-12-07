import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { deleteScript, loadVersions, MAX_VERSIONS, saveScript } from "./scripts-store";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as Record<string, unknown>).penpot = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  };
});
afterEach(() => {
  delete (globalThis as Record<string, unknown>).penpot;
});

const script = (code: string, name = "Tidy") => ({ id: "s1", name, lang: "js" as const, code, updatedAt: 0 });

describe("earlier versions of a saved script", () => {
  test("a save that changes it keeps the one before, newest first; the same code keeps nothing", () => {
    saveScript(script("a"));
    expect(loadVersions("s1")).toEqual([]);
    saveScript(script("b"));
    saveScript(script("b"));
    saveScript(script("c", "Tidy up"));
    expect(loadVersions("s1").map((v) => [v.code, v.name])).toEqual([["b", "Tidy"], ["a", "Tidy"]]);
  });

  test("at most a set number, and gone with the script", () => {
    for (let i = 0; i <= MAX_VERSIONS + 5; i++) saveScript(script(`v${i}`));
    expect(loadVersions("s1").length).toBe(MAX_VERSIONS);
    expect(loadVersions("s1")[0].code).toBe(`v${MAX_VERSIONS + 4}`);
    deleteScript("s1");
    expect(loadVersions("s1")).toEqual([]);
  });
});
