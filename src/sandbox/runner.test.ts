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
    // Events, as Penpot's plugin API has them: on() gives an id, off() takes it.
    on: (type: string, callback: (payload: unknown) => void) => {
      const id = Symbol(type);
      listeners.set(id, { type, callback });
      return id;
    },
    off: (id: symbol) => listeners.delete(id),
  };
  listeners.clear();
});

const listeners = new Map<symbol, { type: string; callback: (payload: unknown) => void }>();
const fire = (type: string, payload: unknown) => {
  for (const l of [...listeners.values()]) if (l.type === type) l.callback(payload);
};
const logText = () =>
  sent
    .filter((m) => m.type === "run-log")
    .flatMap((m) => (m as { entries: { parts: { v?: unknown }[] }[] }).entries)
    .map((e) => e.parts.map((p) => p.v).join(" "));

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

  test("on(): the run listens after its code is done, until Stop; handlers get the selection", async () => {
    const runner = new ScriptRunner((m) => sent.push(m));
    const pending = runner.run(`on("selection", layers => print("picked", layers.length)); return "set";`, 4, null);
    await new Promise((r) => setTimeout(r, 50));
    expect(sent.some((m) => m.type === "run-phase" && (m as { phase: string }).phase === "listening")).toBe(true);
    expect(listeners.size).toBe(1);
    (globalThis as { penpot: { selection: unknown[] } }).penpot.selection = [{ id: "a" }, { id: "b" }];
    fire("selectionchange", ["a", "b"]);
    await new Promise((r) => setTimeout(r, 150));
    expect(logText()).toContain("picked 2");
    runner.stop(4);
    const out = await pending;
    expect(out.error?.name).toBe("Stopped");
    expect(listeners.size).toBe(0);
  });

  test("on(): off() ends the run; a failing handler logs and keeps listening; console.clear() clears the panel", async () => {
    const runner = new ScriptRunner((m) => sent.push(m));
    const pending = runner.run(
      `let n = 0;
const l = on("page", () => {
  n++;
  if (n === 1) throw new Error("boom");
  console.clear();
  print("page", n);
  if (n === 3) l.off();
});
return "done";`,
      5,
      null,
    );
    await new Promise((r) => setTimeout(r, 50));
    for (let i = 0; i < 3; i++) fire("pagechange", {});
    const out = await pending;
    expect(out.ok).toBe(true);
    expect(out.result).toEqual({ t: "prim", v: "done" });
    expect(listeners.size).toBe(0);
    expect(out.log.map((e) => e.parts.map((p) => (p as { v?: unknown }).v).join(" "))).toEqual(["page 3"]);
    expect(sent.some((m) => m.type === "run-log" && (m as { clear?: boolean }).clear)).toBe(true);
  });

  test("on(): an unknown event fails with the names it knows", async () => {
    const runner = new ScriptRunner((m) => sent.push(m));
    const out = await runner.run(`on("click", () => {});`, 6, null);
    expect(out.ok).toBe(false);
    expect(out.error?.message).toContain('use "selection", "page"');
  });
});

describe("saving (Penpot 2.20+: waitForSave)", () => {
  const penpotMock = () => (globalThis as { penpot: Record<string, unknown> }).penpot;

  test("an older Penpot cannot tell: no save check", () => {
    expect(new ScriptRunner(null).canWaitForSave()).toBe(false);
  });

  test("saved, and the code Penpot gives when it could not save", async () => {
    let fail: { code?: string; message: string } | null = null;
    penpotMock().waitForSave = (timeout?: number) => {
      expect(timeout).toBe(30_000);
      if (!fail) return Promise.resolve();
      return Promise.reject(Object.assign(new Error(fail.message), fail.code ? { code: fail.code } : {}));
    };
    const runner = new ScriptRunner(null);
    expect(runner.canWaitForSave()).toBe(true);
    expect(await runner.waitForSave()).toEqual({ saved: true });
    fail = { code: "rolled-back", message: "The server refused the changes" };
    expect(await runner.waitForSave()).toEqual({ saved: false, code: "rolled-back", message: "The server refused the changes" });
    fail = { message: "Something else" };
    expect(await runner.waitForSave()).toEqual({ saved: false, code: "save-failed", message: "Something else" });
  });
});

describe("a script that opens another file (penpotMgmt)", () => {
  test("gets no change report: the files cannot be compared", async () => {
    const page = (id: string, file: string) => {
      const root: Record<string, unknown> = { id: `${id}-root`, name: "root", type: "frame", children: [] };
      return { file, page: { id, name: id, root } };
    };
    const one = page("p1", "file-1"), two = page("p2", "file-2");
    const mock = (globalThis as { penpot: Record<string, unknown> }).penpot;
    const open = (f: typeof one) => {
      mock.currentPage = f.page;
      mock.currentFile = { id: f.file, pages: [f.page] };
    };
    open(one);
    (globalThis as Record<string, unknown>).switchFile = () => open(two);
    const runner = new ScriptRunner(null);
    const same = await runner.run("return 1;", 1, null, {}, true);
    expect(same.changes).toEqual(expect.objectContaining({ changed: 0, created: 0, deleted: 0 }));
    const moved = await runner.run("globalThis.switchFile(); return 1;", 2, null, {}, true);
    expect(moved.ok).toBe(true);
    expect(moved.changes).toBeUndefined();
    delete (globalThis as Record<string, unknown>).switchFile;
  });
});

describe("console helpers", () => {
  test("$0 … $4: the selected layer, then the ones selected before", async () => {
    const shapes: Record<string, { id: string; name: string }> = {
      a: { id: "a", name: "A" },
      b: { id: "b", name: "B" },
      c: { id: "c", name: "C" },
    };
    const g = globalThis as Record<string, any>;
    g.penpot.currentPage = { getShapeById: (id: string) => shapes[id] ?? null };
    g.penpot.selection = [shapes.c];
    const runner = new ScriptRunner((m) => sent.push(m));
    runner.noteSelection(["a"]);
    runner.noteSelection(["b", "a"]);
    runner.noteSelection(["c"]);
    runner.noteSelection(["gone"]);
    const out = await runner.run("return [$0?.name, $1?.name, $2?.name, $3, $4];", 1, null);
    expect(out.ok && out.result).toEqual({ t: "arr", items: [{ t: "prim", v: "C" }, { t: "prim", v: "B" }, { t: "prim", v: "A" }, { t: "prim", v: null }, { t: "prim", v: null }] });
  });

  test("copy() sends the value to the panel and returns it", async () => {
    const runner = new ScriptRunner((m) => sent.push(m));
    const out = await runner.run('return copy("hello");', 1, null);
    expect(out.ok && out.result).toEqual({ t: "prim", v: "hello" });
    expect(sent.find((m) => m.type === "copy")).toEqual({ type: "copy", value: { t: "prim", v: "hello" } });
  });
});
