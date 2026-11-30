// bun test src
// The runner against a stand-in for Penpot whose layout never settles, as
// after a crash of Penpot's renderer.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { PluginToUi } from "../protocol";
import { ScriptRunner } from "./runner";

let settles: boolean;
const sent: PluginToUi[] = [];

beforeEach(() => {
  settles = true;
  sent.length = 0;
  (globalThis as Record<string, unknown>).penpot = {
    flags: { naturalChildOrdering: false, throwValidationErrors: false },
    selection: [],
    history: { undoBlockBegin: () => Symbol("block"), undoBlockFinish: () => {} },
    waitForLayoutUpdate: () => (settles ? Promise.resolve() : new Promise(() => {})),
  };
});

afterEach(() => {
  delete (globalThis as Record<string, unknown>).penpot;
});

describe("ScriptRunner", () => {
  test("runs a script and restores the MCP flags", async () => {
    const runner = new ScriptRunner((m) => sent.push(m));
    const out = await runner.run("return penpot.flags.throwValidationErrors;", 1, null);
    expect(out.ok).toBe(true);
    expect(out.result).toEqual({ t: "prim", v: true });
    expect((globalThis as { penpot: { flags: { throwValidationErrors: boolean } } }).penpot.flags.throwValidationErrors).toBe(false);
  });

  test("a layout that never settles: the script still runs after the wait, with a warning", async () => {
    settles = false;
    const runner = new ScriptRunner((m) => sent.push(m), 150);
    const t0 = Date.now();
    const out = await runner.run("return 42;", 2, null);
    expect(out.ok).toBe(true);
    expect(out.result).toEqual({ t: "prim", v: 42 });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(out.warnings.join()).toContain("did not settle");
    expect(sent.filter((m) => m.type === "run-phase").map((m) => (m as { phase: string }).phase)).toEqual(["layout", "script"]);
  });

  test("Stop works while waiting for the layout", async () => {
    settles = false;
    const runner = new ScriptRunner((m) => sent.push(m), 60_000);
    const pending = runner.run("return 'never';", 3, null);
    setTimeout(() => runner.stop(3), 50);
    const t0 = Date.now();
    const out = await pending;
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(out.ok).toBe(false);
    expect(out.error?.name).toBe("Stopped");
  });
});
