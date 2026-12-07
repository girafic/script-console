// End-to-end check of Script Console inside a real Penpot (the devenv by
// default), through its UI. Needs `vite preview` (npm run preview) and the
// harness account (see harness.mjs). Creates its own files and deletes them.
import {
  createFile,
  deleteFile,
  failed,
  launch,
  loadPlugin,
  login,
  openWorkspace,
  report,
  rpc,
  ui,
  waitPersisted,
  PLUGIN_URL,
} from "./harness.mjs";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";

const NEW = "__new";

// The script from the forum post, verbatim.
const FORUM_SCRIPT = `let n = 0;
for (const p of penpotUtils.getPages()) {
  const page = penpotUtils.getPageById(p.id);
  const boards = penpotUtils.findShapes(
    s => s.type === 'board' && s.showInViewMode && !s.name.startsWith('v6 / iPad Mini'),
    page.root);
  for (const b of boards) { b.showInViewMode = false; n++; }
}
const remaining = penpotUtils.getPages().flatMap(p =>
  penpotUtils.findShapes(s => s.type === 'board' && s.showInViewMode,
    penpotUtils.getPageById(p.id).root).map(b => b.name));
return { changed: n, remaining };`;

const { browser, page } = await launch();
page.on("dialog", (d) => void d.accept());
if (process.env.DEBUG) {
  page.on("response", async (r) => {
    if (r.url().includes("/api/") && r.status() >= 400) {
      console.log("  [http]", r.status(), r.url().split("/api/")[1], (await r.text().catch(() => "")).slice(0, 400));
    }
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.log("  [console error]", m.text().slice(0, 300));
  });
}
const files = [];
const stamp = Date.now();

async function open(file) {
  await openWorkspace(page, file);
  const frame = await loadPlugin(page);
  await frame.locator(".script-editor .monaco-editor").waitFor({ timeout: 30_000 });
  await frame.locator(".output").waitFor();
  return { frame, u: ui(page, frame) };
}

try {
  await login(page);

  // --- a library with one component, shared ---------------------------------
  const lib = await createFile(page, `sc-e2e library ${stamp}`);
  files.push(lib);
  await rpc(page, "set-file-shared", { id: lib.fileId, isShared: true });
  let { frame, u } = await open(lib);
  report((await frame.locator(".offline").count()) === 0, "the plugin opens in Penpot and connects");
  const made = await u.json(`const r = penpot.createRectangle();
r.name = "star"; r.resize(40, 40);
const c = penpot.library.local.createComponent([r]);
c.name = "star"; c.path = "Icon";
return JSON.stringify({ component: c.name, path: c.path });`);
  report(made.component === "star", "a component is made in the library file", made);

  // --- the test file ----------------------------------------------------------
  const file = await createFile(page, `sc-e2e file ${stamp}`);
  files.push(file);
  await rpc(page, "link-file-to-library", { fileId: file.fileId, libraryId: lib.fileId });
  ({ frame, u } = await open(file));

  const setup = await u.json(`const mk = (name, x, show) => {
  const b = penpot.createBoard(); b.name = name; b.x = x; b.y = 0; b.resize(100, 100);
  b.showInViewMode = show; return b; };
penpot.currentPage.name = "Screens";
mk("v6 / iPad Mini / Home", 0, true);
mk("Icon / star", 200, true);
mk("Icon / heart", 400, true);
mk("Draft", 600, false);
// The linked library's components may arrive a moment after the file opens.
let lib;
for (let i = 0; i < 150 && !(lib?.components.length > 0); i++) {
  lib = penpot.library.connected.find(l => l.name === "sc-e2e library ${stamp}");
  if (!(lib?.components.length > 0)) await new Promise(r => setTimeout(r, 200));
}
const copy = lib.components[0].instance();
copy.x = 0; copy.y = 300;
return JSON.stringify({ libs: penpot.library.connected.length, copy: copy.name });`);
  report(setup.libs >= 1 && !!setup.copy, "setup: boards and a copy of the library component", setup);


  // The forum case: a file with one page.
  let r = await u.run(FORUM_SCRIPT);
  report(
    r.ok && /changed: 2/.test(r.output) && /"v6 \/ iPad Mini \/ Home"/.test(r.output),
    "The forum script runs unchanged and returns { changed: 2, remaining: [Home] }",
    r.output.replace(/\n/g, " ").slice(0, 160),
  );
  // What the run changed: the two boards, each with the property that changed.
  const changeText = (await frame.locator(".changes").innerText().catch(() => "")).replace(/\n/g, " | ");
  report(
    /2 changed/.test(changeText) && /Icon \/ star/.test(changeText) && /showInViewMode\s*true\s*→\s*false/.test(changeText) && !/iPad Mini/.test(changeText),
    "the output lists what the run changed: the two boards and showInViewMode",
    changeText.slice(0, 200),
  );
  await frame.locator(".changes .change-item", { hasText: "Icon / star" }).click();
  await page.waitForTimeout(500);
  const picked = await u.json(`return JSON.stringify(penpot.selection.map(s => s.name));`);
  report(JSON.stringify(picked) === '["Icon / star"]', "clicking a changed layer selects it in Penpot", picked);

  // A board inside a board on this page, and a second page; then go back,
  // so the example has to switch pages when it does all of them.
  const two = await u.json(`const screens = penpot.currentPage;
const home = penpotUtils.findShape(s => s.name === "v6 / iPad Mini / Home", screens.root);
const badge = penpot.createBoard(); badge.name = "Icon / badge"; badge.resize(20, 20);
home.appendChild(badge); badge.showInViewMode = true;
const p2 = penpot.createPage(); p2.name = "Icons";
await penpot.openPage(p2);
for (const [name, x] of [["Icon / home", 0], ["v6 / iPad Mini / Icons", 100]]) {
  const b = penpot.createBoard(); b.name = name; b.x = x; b.resize(50, 50); b.showInViewMode = true;
}
await penpot.openPage(screens);
return JSON.stringify({ current: penpot.currentPage.name, pages: penpotUtils.getPages().length });`);
  report(two.current === "Screens" && two.pages === 2, "a second page with boards, back on page 1", two);

  await u.pick("example:hide-boards");
  // It asks first: No changes nothing, Yes hides; by default on the open page only.
  let before = await u.start();
  let asked = await u.question();
  await u.reply("No");
  r = await u.done(before);
  report(/Hide 1 board on 1 page from/.test(asked) && /"Nothing changed\."/.test(r.output), "example 'Hide boards' asks first; No changes nothing", asked);
  before = await u.start();
  await u.question();
  await u.reply("Yes");
  r = await u.done(before);
  report(
    r.ok && /"Icon \/ badge"/.test(r.output) && !/Icon \/ home/.test(r.output),
    "… Yes hides the board inside a board, on the open page only",
    r.output.replace(/\n/g, " ").slice(0, 200),
  );
  // "All pages" in the settings bar above the editor (the example's param()).
  const allPages = frame.getByRole("group", { name: "Script settings" }).getByRole("checkbox", { name: "All pages" });
  await allPages.check();
  before = await u.start();
  await u.question();
  await u.reply("Yes");
  r = await u.done(before);
  report(
    r.ok && /Icons/.test(r.output) && /"Icon \/ home"/.test(r.output) && !/iPad Mini \/ Icons/.test(r.output),
    "… with All pages checked it switches to page 2 and hides only 'Icon / home'",
    r.output.replace(/\n/g, " ").slice(0, 200),
  );
  await allPages.uncheck();
  const after = await u.json(`return JSON.stringify({ current: penpot.currentPage.name });`);
  report(after.current === "Screens", "… and returns to the page you were on", after);

  await u.pick("example:list-boards");
  r = await u.run();
  report(
    r.ok && /total: 2/.test(r.output) && /"v6 \/ iPad Mini \/ Home"/.test(r.output) && /"v6 \/ iPad Mini \/ Icons"/.test(r.output),
    "example 'List boards' shows the two that stay",
    r.output.replace(/\n/g, " ").slice(0, 200),
  );

  await u.pick("example:missing-mains");
  r = await u.run();
  report(r.ok && /0 copies without a main component/.test(r.output), "example 'Missing mains': none while linked", r.output.slice(0, 120));

  // --- the forum case's other problem: unlink the library ---------------------------
  // Penpot saves 3 s after the last change; the scripts above came faster.
  // Wait for the server to have both pages before reloading.
  await waitPersisted(page, file.fileId, (data) => Object.keys(data.pagesIndex ?? {}).length === 2);

  await rpc(page, "unlink-file-from-library", { fileId: file.fileId, libraryId: lib.fileId });
  await page.reload();
  ({ frame, u } = await open(file));

  await u.pick("example:missing-mains");
  r = await u.run();
  report(
    r.ok && /1 copies without a main component/.test(r.output),
    "after unlinking the library the example finds the copy",
    r.output.replace(/\n/g, " ").slice(0, 200),
  );

  // --- rename the selection ---------------------------------------------------
  await u.json(`const a = penpot.createRectangle(); a.name = "Rectangle"; a.x = 0; a.y = 500;
const b = penpot.createEllipse(); b.name = "Ellipse"; b.x = 100; b.y = 500;
penpot.selection = [a, b];
return JSON.stringify(penpot.selection.length);`);
  r = await u.run(`return [selection().length, selection(0).name, selection(-1).name, selection(5)];`);
  report(r.ok && /2/.test(r.output) && /"Rectangle"/.test(r.output) && /"Ellipse"/.test(r.output) && /null/.test(r.output), "selection(), selection(0), selection(-1), selection(5)", r.output.replace(/\n/g, " ").slice(0, 120));
  await u.pick("example:rename-selection");
  before = await u.start();
  asked = await u.question();
  report((await frame.locator(".ask-input").inputValue()) === "Item {n}", "example 'Rename' asks for the pattern, with a default", asked);
  await frame.locator(".ask-input").fill("Card {n}");
  await page.keyboard.press("Enter");
  r = await u.done(before);
  report(r.ok && /"Card 01"/.test(r.output) && /"Card 02"/.test(r.output), "… and renames the selection Card 01, Card 02", r.output.replace(/\n/g, " ").slice(0, 160));

  // --- live output, values next to the code, questions -------------------------
  before = await u.start(`console.log("first");\nawait new Promise(r => setTimeout(r, 1500));\nconsole.log("second");`);
  await page.waitForTimeout(700);
  const midway = await frame.locator(".output-body").innerText();
  report(/first/.test(midway) && !/second/.test(midway) && (await frame.locator(".status-running").count()) === 1, "console lines show while the script still runs", midway);
  await u.done(before);

  r = await u.run(`const n = 3;
print("hello", n);
for (let i = 0; i < 3; i++) console.log("i", i);
console.warn("careful");`);
  const inlineTexts = await frame.locator(".sc-inline").allInnerTexts();
  const flat = inlineTexts.map((t) => t.replace(/\s+/g, " ").trim());
  report(
    flat.includes("hello 3") && flat.includes("×3 i 2") && flat.includes("careful") && (await frame.locator(".sc-inline-warn").count()) === 1,
    "values show next to the lines that printed them (×3 for the loop)",
    flat,
  );
  const nbsp = (t) => t.replace(/\u00a0/g, " ");
  const printLine = nbsp(await frame.locator(".view-line", { has: frame.locator(".sc-inline", { hasText: "hello" }) }).innerText());
  report(/print\("hello", n\)/.test(printLine), "… on the right line", printLine);

  await frame.getByRole("radio", { name: "TS" }).click();
  r = await u.run(`interface P { n: number }
type Q = P;
const p: Q = { n: 7 };
print("typed", p.n);`);
  const tsLine = nbsp(await frame.locator(".view-line", { has: frame.locator(".sc-inline", { hasText: "typed" }) }).innerText().catch(() => ""));
  report(/print\("typed", p\.n\)/.test(tsLine), "… also in TypeScript, where lines move in the JavaScript", tsLine);
  await frame.getByRole("radio", { name: "JS" }).click();
  r = await u.run(`print("again");`);
  await u.setting("Show output next to the code");
  await page.waitForTimeout(300);
  let shown = await frame.locator(".sc-inline").count();
  report(shown === 0, "the menu switches the values off", shown);
  await u.setting("Show output next to the code");
  await page.waitForTimeout(300);
  shown = await frame.locator(".sc-inline").count();
  report(shown === 1, "and on again", shown);

  before = await u.start(`const a = await confirm("Go on?");\nconst b = await prompt("Your name?", "Ada");\nreturn [a, b];`);
  await u.question();
  await u.reply("Yes");
  await u.question();
  await frame.locator(".ask-input").fill("Grace");
  await u.reply("OK");
  r = await u.done(before);
  report(r.ok && /true/.test(r.output) && /"Grace"/.test(r.output), "confirm() and prompt() wait for the answer", r.output.replace(/\n/g, " ").slice(0, 100));
  before = await u.start(`return await prompt("Cancel me");`);
  await u.question();
  await page.keyboard.press("Escape");
  r = await u.done(before);
  report(r.ok && /null/.test(r.output), "Escape cancels a prompt (null)");
  before = await u.start(`await confirm("Stop me");\nreturn "not reached";`);
  await u.question();
  await frame.getByRole("button", { name: /^Stop/ }).click();
  r = await u.done(before, 10_000);
  report(!r.ok && /stopped/i.test(r.status) && (await frame.locator(".ask-block").count()) === 0, "Stop also ends a script that waits for an answer", r.status);

  // --- one run, one undo step ---------------------------------------------------
  const undoInPenpot = async () => {
    await page.locator(".viewport, [class*=viewport]").first().click({ position: { x: 40, y: 700 } });
    await page.keyboard.press("Escape");
    await page.keyboard.press(process.platform === "darwin" ? "Meta+KeyZ" : "Control+KeyZ");
    await page.waitForTimeout(800);
  };
  const namesNow = `const name = (pageIndex, id) => penpotUtils.getPageById(penpotUtils.getPages()[pageIndex].id).root.children.find(s => s.id === id)?.name;`;

  await u.json(`const bs = penpot.currentPage.root.children.filter(s => s.type === "board").slice(0, 3);
storage.u = bs.map(b => [b.id, b.name]);
return JSON.stringify(bs.length);`);
  r = await u.run(`for (const [id] of storage.u) penpot.currentPage.getShapeById(id).name = "renamed";\nreturn storage.u.length;`);
  await undoInPenpot();
  let undo = await u.json(`${namesNow}
return JSON.stringify(storage.u.map(([id, was]) => [was, name(0, id)]));`);
  report(r.ok && undo.length === 3 && undo.every(([was, now]) => was === now), "one ⌘Z takes back all changes of a run (3 renames)", undo);

  r = await u.run(`const start = penpot.currentPage;
const p2 = penpotUtils.getPageById(penpotUtils.getPages()[1].id);
const a = start.root.children.find(s => s.type === "board");
storage.m = [[0, a.id, a.name]];
a.name = "multi-1";
await penpot.openPage(p2);
const b = p2.root.children.find(s => s.type === "board");
storage.m.push([1, b.id, b.name]);
b.name = "multi-2";
await penpot.openPage(start);
return 1;`);
  await undoInPenpot();
  undo = await u.json(`${namesNow}
return JSON.stringify(storage.m.map(([p, id, was]) => [was, name(p, id)]));`);
  report(r.ok && undo.every(([was, now]) => was === now), "… also across two pages", undo);

  r = await u.run(`const a = penpot.currentPage.root.children.find(s => s.type === "board");
storage.f = [a.id, a.name];
a.name = "half-way";
throw new Error("failed half-way");`);
  await undoInPenpot();
  undo = await u.json(`${namesNow}\nreturn JSON.stringify([storage.f[1], name(0, storage.f[0])]);`);
  report(!r.ok && undo[0] === undo[1], "… and when the script failed half-way", undo);

  await u.run(`const a = penpot.currentPage.root.children.find(s => s.type === "board");
storage.g = [a.id, a.name];
a.name = "changed";`);
  await u.run(`return penpot.currentPage.root.children.length;`);
  await undoInPenpot();
  undo = await u.json(`${namesNow}\nreturn JSON.stringify([storage.g[1], name(0, storage.g[0])]);`);
  report(undo[0] === undo[1], "a script that only reads leaves no empty undo step", undo);

  // --- TypeScript ---------------------------------------------------------------
  await u.pick("example:count-by-type");
  r = await u.run();
  report(r.ok && /\bboard\b/.test(r.output), "the TypeScript example runs", r.output.replace(/\n/g, " ").slice(0, 160));
  // Another TS script, loaded without an edit, runs its own code: the
  // TypeScript service once gave the earlier script's output for it.
  await u.pick("example:ts-types");
  const other = await u.run();
  await u.pick("example:count-by-type");
  const again = await u.run();
  report(
    other.ok && !/\bboard\b/.test(other.output) && again.ok && /\bboard\b/.test(again.output),
    "switching between TypeScript scripts runs each one's own code",
    { other: other.output.replace(/\n/g, " ").slice(0, 80), again: again.output.replace(/\n/g, " ").slice(0, 80) },
  );

  await u.setCode(`interface Box { w: number }
const boxes: Box[] = [];
const first = boxes[0] as Box;
const w: number = first.w;
return w;`);
  r = await u.run();
  report(!r.ok && /line 4/.test(r.output), "a TS runtime error points at its TS line (4)", r.output.replace(/\n/g, " ").slice(0, 160));

  // --- output -----------------------------------------------------------------
  r = await u.run(`console.log("text", 1, { a: [1, 2] });
console.warn("careful");
console.error("bad");
console.group("g"); console.log("inside"); console.groupEnd();
return penpot.currentPage;`);
  report(
    r.ok && /careful/.test(r.output) && /bad/.test(r.output) && /inside/.test(r.output) && /Page "Screens"/.test(r.output),
    "console lines and a Penpot object as result",
    r.output.replace(/\n/g, " ").slice(0, 200),
  );
  report(
    (await frame.locator(".log-warn").count()) === 1 && (await frame.locator(".log-error").count()) === 1,
    "warn and error lines are marked",
  );

  // --- the console line under the output ---------------------------------------
  {
    const box = frame.locator(".console-editor .monaco-editor");
    const value = async () => (await frame.locator(".console-editor .view-lines").innerText()).replace(/ /g, " ");
    const runsNow = async () => Number(await frame.locator(".output").getAttribute("data-runs"));
    const enter = async (text) => {
      const before = await runsNow();
      await box.click();
      await page.keyboard.insertText(text);
      await page.waitForTimeout(400);
      await page.keyboard.press("Enter");
      await frame.waitForFunction((b) => Number(document.querySelector(".output")?.dataset.runs) > b, before, { timeout: 20_000 });
    };
    const editorBefore = await frame.locator(".script-editor .view-lines").innerText();
    await enter("const n = 6");
    await enter("n * 7");
    await enter("_ + 1");
    await enter("1 +");
    // ⇧↩: a second line, and ↩ runs both.
    const before = await runsNow();
    await box.click();
    await page.keyboard.insertText("const m = 2;");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.insertText("m * n");
    await page.waitForTimeout(400);
    await page.keyboard.press("Enter");
    await frame.waitForFunction((b) => Number(document.querySelector(".output")?.dataset.runs) > b, before, { timeout: 20_000 });
    const body = (await frame.locator(".output-body").innerText()).replace(/\n/g, " | ");
    // Suggestions from the typings: ↩ on a word typed halfway completes it.
    await page.keyboard.type("penpot.currentP");
    await frame.locator(".suggest-widget.visible").waitFor({ timeout: 5000 }).catch(() => {});
    const runsBefore = await runsNow();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    const completed = await value();
    const ranAnyway = (await runsNow()) !== runsBefore;
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    const cleared = await value();
    // ↑ brings back the two lines (the cursor at their end), ↑ ↑ the line before.
    await page.keyboard.press("ArrowUp");
    const up1 = await value();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    const up2 = await value();
    await page.keyboard.press("Escape");
    report(
      /careful/.test(body) && /n \* 7 \| 42/.test(body) && /_ \+ 1 \| 43/.test(body) && /SyntaxError/.test(body) && /m \* n \| 12/.test(body)
        && completed === "penpot.currentPage" && !ranAnyway && cleared.trim() === "" && up1 === "const m = 2;\nm * n" && up2 === "1 +"
        && (await frame.locator(".script-editor .view-lines").innerText()) === editorBefore,
      "console line: names stay for the next lines, the last expression is the result, _ the one before, ⇧↩ for two lines, ↩ completes a half word, Esc, ↑; the editor stays as it was",
      { body: body.slice(0, 400), completed, ranAnyway, cleared, up1, up2 },
    );
  }

  // --- ⌘⇧↩: the cursor's line, or the selection, runs on its own ----------------
  {
    const mod = process.platform === "darwin" ? "Meta" : "Control";
    const runsNow = async () => Number(await frame.locator(".output").getAttribute("data-runs"));
    const waitRun = (before) => frame.waitForFunction((b) => Number(document.querySelector(".output")?.dataset.runs) > b, before, { timeout: 30_000 });
    await u.setCode('print("one");\nprint("two");\nnope();\nreturn "whole";');
    // To a line by keys: Monaco's line elements are not in line order.
    const toLine = async (n) => {
      await frame.locator(".script-editor .monaco-editor").first().click({ position: { x: 140, y: 14 } });
      await page.keyboard.press(`${mod}+${process.platform === "darwin" ? "ArrowUp" : "Home"}`);
      await page.keyboard.press("Home");
      for (let i = 1; i < n; i++) await page.keyboard.press("ArrowDown");
    };
    await toLine(2);
    let before = await runsNow();
    await page.keyboard.press(`${mod}+Shift+Enter`);
    await waitRun(before);
    const lineTwo = (await frame.locator(".output-body").innerText()).replace(/\n/g, " | ");
    const inline = await frame.locator(".script-editor .sc-inline").allInnerTexts();
    await toLine(1);
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    before = await runsNow();
    await page.keyboard.press(`${mod}+Shift+Enter`);
    await waitRun(before);
    const firstTwo = (await frame.locator(".output-body").innerText()).replace(/\n/g, " | ");
    // Fresh code, so nothing of the selection is left.
    await u.setCode('print("one");\nprint("two");\nnope();\nreturn "whole";');
    await toLine(3);
    before = await runsNow();
    await page.keyboard.press(`${mod}+Shift+Enter`);
    await waitRun(before);
    const failed = (await frame.locator(".output-body").innerText()).replace(/\n/g, " | ");
    const marked = await frame.locator(".script-editor .squiggly-error").count();
    if (process.env.FAILSHOTS && !/nope is not/.test(failed)) await page.screenshot({ path: `${process.env.FAILSHOTS}/run-part.png` }).catch(() => {});
    report(
      /two/.test(lineTwo) && !/one \|/.test(lineTwo) && !/whole/.test(lineTwo) && inline.some((t) => /two/.test(t))
        && /one \| two/.test(firstTwo) && !/whole/.test(firstTwo) && /nope is not/.test(failed) && /line 3/.test(failed) && marked > 0,
      "⌘⇧↩ runs the cursor's line or the selection; its values and errors point at the editor's lines",
      { lineTwo: lineTwo.slice(0, 100), firstTwo: firstTwo.slice(0, 100), failed: failed.slice(0, 160), inline },
    );
  }

  // --- runner edge cases (same globals and wrapper as the MCP) ------------------
  r = await u.run(`return 1 // a trailing comment`);
  report(r.ok && /\b1\b/.test(r.output), "a trailing // comment does not break the wrapper", r.output.slice(0, 60));
  r = await u.run(`return await new Promise(r => setTimeout(() => r("later"), 50));`);
  report(r.ok && /"later"/.test(r.output), "await and setTimeout work", r.output.slice(0, 60));
  r = await u.run(`return new Uint8Array([1, 2, 3]);`);
  report(r.ok && /Uint8Array\(3\)/.test(r.output), "bytes come back (as base64, like the MCP)", r.output.slice(0, 60));
  r = await u.run(`throw "plain string";`);
  report(!r.ok && /plain string/.test(r.output), "a thrown string is shown", r.output.slice(0, 60));
  r = await u.run(`return penpot;`);
  report(r.ok, "even `return penpot` comes back", r.status);
  r = await u.run(`return penpot.flags ? "flags" : "no flags";`);
  report(r.ok && /"flags"/.test(r.output), "penpot.flags exists, so the MCP flags are set while a script runs");

  // --- Stop and the time limit -------------------------------------------------
  let t0 = Date.now();
  r = await u.run(`// @timeout 2\nlet i = 0;\nwhile (true) { i++; }`);
  let took = Date.now() - t0;
  report(
    !r.ok && /stopped/i.test(r.status) && /2 s without a pause/.test(r.output) && /line 3/.test(r.output) && took < 9000,
    "a loop that never ends is stopped by its time limit (2 s) and points at the loop",
    { took, output: r.output.replace(/\n/g, " ").slice(0, 160) },
  );
  r = await u.run(`return penpot.currentPage.name;`);
  report(r.ok && /"Screens"/.test(r.output), "Penpot works normally afterwards");

  before = await u.start(`await new Promise(r => setTimeout(r, 60000));\nreturn "never";`);
  await page.waitForTimeout(800);
  t0 = Date.now();
  await frame.getByRole("button", { name: /^Stop/ }).click();
  r = await u.done(before, 10_000);
  took = Date.now() - t0;
  report(!r.ok && /stopped/i.test(r.status) && took < 3000, "Stop ends a script that waits, at once", { took, status: r.status });

  before = await u.start(`// @timeout 1\nlet n = 0;\nwhile (true) {\n  n++;\n  await new Promise(r => setTimeout(r, 100));\n}`);
  await page.waitForTimeout(2500);
  const still = await frame.locator(".status-running").count();
  report(still === 1, "a loop that pauses is not stopped by the limit (ran 2.5 s with a 1 s limit)");
  await frame.locator(".script-editor .monaco-editor").first().click({ position: { x: 140, y: 14 } });
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Period" : "Control+Period");
  r = await u.done(before, 10_000);
  report(!r.ok && /stopped/i.test(r.status), "⌘. stops it", r.status);

  before = await u.start(`storage.ticks = 0;\nsetInterval(() => { storage.ticks++; }, 20);\nawait new Promise(() => {});`);
  await page.waitForTimeout(500);
  await frame.getByRole("button", { name: /^Stop/ }).click();
  await u.done(before, 10_000);
  const ticks = await u.json(`const a = storage.ticks;\nawait new Promise(r => setTimeout(r, 300));\nreturn JSON.stringify([a, storage.ticks]);`);
  report(ticks[0] > 0 && ticks[0] === ticks[1], "Stop also clears the script's timers", ticks);

  r = await u.run(FORUM_SCRIPT);
  report(r.ok, "The forum script still runs with the loop checks in it", r.status);

  // --- every example runs ----------------------------------------------------------
  const pageNo = await u.json(`const t = penpot.createText("  Hello   world  ");
t.name = "messy";
storage.messy = t.id;
// Layers the examples work on, out of the way of the other checks.
const mk = (name, x, y, color) => {
  const r = penpot.createRectangle(); r.name = name; r.x = x; r.y = y; r.resize(60, 40);
  r.fills = [{ fillColor: color, fillOpacity: 1 }];
  return r;
};
storage.loopA = mk("Loop A", 2000, 0, "#ff6fe0").id;
storage.loopB = mk("Loop B", 2080, 10, "#6911d4").id;
storage.loopC = mk("Loop C", 2160, 0, "#7efff5").id;
storage.loopComp = mk("Loop component", 2240, 0, "#fe4811").id;
const frac = mk("Loop fraction", 2000, 80.6, "#fe4811"); frac.resize(60.4, 40.3); storage.loopFrac = frac.id;
const face = penpot.createEllipse(); face.name = "Loop face"; face.x = 2080; face.y = 80; face.resize(64, 64); storage.loopFace = face.id;
const row = penpot.createBoard(); row.name = "Loop row"; row.x = 2000; row.y = 200; row.resize(300, 80);
for (let i = 0; i < 2; i++) { const c = penpot.createRectangle(); c.resize(40, 40); row.appendChild(c); }
storage.loopBoard = row.id;
penpot.selection = [t];
return JSON.stringify(penpotUtils.getPages().findIndex(p => p.id === penpot.currentPage.id) + 1);`);
  const ids = await (await u.openSidebar()).locator('[data-id^="example:"]').evaluateAll((els) => els.map((e) => e.dataset.id));
  await u.closeSidebar();
  // What some examples need before they run, and what to answer them.
  const select = (...keys) =>
    `penpot.selection = [${keys.map((k) => `penpot.currentPage.getShapeById(storage.${k})`).join(", ")}].filter(Boolean);
return JSON.stringify(penpot.selection.length);`;
  const setups = {
    "example:make-component": select("loopComp"),
    "example:align": select("loopA", "loopB", "loopC"),
    "example:flex": select("loopBoard"),
    "example:export-preview": select("loopA", "loopB"),
    "example:round-pixels": select("loopFrac"),
    "example:duplicate-grid": select("loopA"),
    "example:comment-selection": select("loopA"),
    "example:errors": select("loopC"),
    "example:slider-scale": select("loopC"),
    "example:two-sliders": select("loopB", "loopC"),
    "example:buttons-window": select("loopA", "loopB", "loopC"),
    "example:avatars": select("loopFace"),
    "example:photos": select("loopB"),
    "example:grayscale": select("loopA"),
    "example:remove-plain-background": select("loopA"),
    "example:adjust-image": select("loopFace"),
    "example:image-filters": select("loopFace"),
    "example:blur-sharpen": select("loopFace"),
    "example:trim-image": select("loopFace"),
    "example:compress-image": select("loopFace"),
    "example:image-palette": select("loopFace"),
    "example:sticker-outline": select("loopFace"),
    "example:remove-background": select("loopFace"),
    "example:export-layers": select("loopFace"),
    "example:svgo": select("loopFace"),
    "example:vectorize": select("loopFace"),
    // A harmless selection: the wireframe swap must not replace the test file's layers.
    "example:wireframe-swap": select("loopFace"),
    "example:csv-merge": select("loopFace"),
    "example:voronoi": select(),
    "example:gradients": select("loopA", "loopC"),
    "example:shuffle": select("loopA", "loopB", "loopC"),
    "example:arrange-grid": `storage.rects = [];
for (let i = 0; i < 5; i++) {
  const r = penpot.createRectangle(); r.name = "R" + i; r.x = 900 + i * 37; r.y = 700 + (i % 2) * 53; r.resize(30, 30);
  storage.rects.push(r.id);
}
penpot.selection = storage.rects.map(id => penpot.currentPage.getShapeById(id));
return JSON.stringify(1);`,
    "example:random-colours": `penpot.selection = storage.rects.map(id => penpot.currentPage.getShapeById(id));
return JSON.stringify(1);`,
    "example:sort-layers": `const board = penpot.currentPage.root.children.find(s => s.type === "board" && s.children?.some(c => c.name.startsWith("Swatch")));
storage.swatches = board.id;
penpot.selection = [board];
return JSON.stringify(1);`,
    "example:find-replace": select("messy"),
    "example:placeholder": select("messy"),
    "example:colour-vision": select("loopFace"),
    "example:responsive-preview": select("loopBoard"),
    "example:dark-mode": select("loopBoard"),
    "example:theme-previews": select("loopBoard"),
    "example:board-to-code": select("loopBoard"),
    "example:device-mockup": select("loopBoard"),
    "example:image-effects": select("loopBoard"),
    "example:isometric": select("loopBoard"),
    "example:handoff-spec": select("loopBoard"),
    "example:font-from-boards": select("loopBoard"),
    "example:icons-export": select("loopBoard"),
    "example:app-icons": select("loopBoard"),
    "example:visual-diff": select("loopA", "loopB"),
    "example:translate-texts": select("messy"),
    "example:pseudo-translate": `const t = penpot.createText("Save changes"); t.name = "Loop pseudo"; t.x = 2000; t.y = 320;
penpot.selection = [t];
return JSON.stringify(1);`,
  };
  // Prompts get their default, except these. "Pick from a list" opens the page we are on.
  // The token example gets a made-up token: GitHub answering 401 shows the
  // header got through (no CORS trouble), which is what we can check here.
  const answers = {
    "example:find-replace": ["Hello", "Hi"],
    "example:pick-list": [String(pageNo)],
    "example:token-api": ["not-a-real-token"],
  };
  const needsNetwork =
    /example:(fetch|send-json|web-images|people-cards|weather|releases|fetch-two-ways|iconify|avatars|wikipedia|photos|token-api|remove-background|worker-library|d3-chart|qr-code|voronoi|fuzzy-find|vectorize|spell-check|font-from-boards|icons-export|font-to-boards|text-on-circle|translate-local|depth-blur|ocr-text)$/;
  // A window gets one click on what it offers (a form's Create, a button,
  // a list item) and is then closed, unless it closed itself.
  const handleWindow = async () => {
    const inner = frame.frameLocator(".sc-window-frame").first();
    await inner.locator("button, li").first().waitFor({ timeout: 5_000 }).catch(() => {});
    let clicked = false;
    for (const name of ["Create", "Centre", "Apply"]) {
      const button = inner.getByRole("button", { name, exact: true });
      if ((await button.count().catch(() => 0)) > 0) {
        await button.first().click().catch(() => {});
        clicked = true;
        break;
      }
    }
    if (!clicked && (await inner.locator("li").count().catch(() => 0)) > 0) await inner.locator("li").first().click().catch(() => {});
    await page.waitForTimeout(600);
    if ((await frame.locator(".sc-window").count()) > 0) {
      await frame.locator(".sc-window").first().getByRole("button", { name: "Close window" }).click().catch(() => {});
    }
  };
  // Sliders move to the middle, then Done.
  const handleSliders = async () => {
    const ranges = frame.locator(".slider-block input[type=range]");
    for (let k = 0; k < (await ranges.count()); k++) {
      await ranges.nth(k).evaluate((el) => {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        set.call(el, String((Number(el.min) + Number(el.max)) / 2));
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }).catch(() => {});
    }
    await page.waitForTimeout(400);
    for (let k = 0; k < 4 && (await frame.locator(".slider-block").count()) > 0; k++) {
      // Its ✕ ("Close …") ends the slider's loop.
      await frame.locator(".slider-block button").first().click().catch(() => {});
      await page.waitForTimeout(150);
    }
  };
  for (const id of ids) {
    if (id === "example:redraw-svg") {
      report(true, `example ${id}: skipped, it downloads a 2.5 GB model and needs WebGPU`);
      continue;
    }
    if (id === "example:glyph-template") {
      report(true, `example ${id}: checked below, with three characters (it lays out a board for each of about 70)`);
      continue;
    }
    if (id === "example:colour-scale") {
      report(true, `example ${id}: checked below (its window would make library colours and tokens here)`);
      continue;
    }
    if (id === "example:flow-map") {
      report(true, `example ${id}: checked below (it draws on a page of its own and goes there)`);
      continue;
    }
    if (id === "example:open-file" || id === "example:every-file" || id === "example:release-snapshot") {
      // On Penpot 2.20+ they would open other files and leave this one.
      const r = await u.run(`return penpotMgmt === null ? "none" : "here";`);
      if (r.output.includes('"here"')) {
        report(true, `example ${id}: skipped, it opens other files (penpotMgmt is here)`);
        continue;
      }
    }
    if (id === "example:type-scale" || id === "example:outline-boards") {
      report(true, `example ${id}: checked below (its typographies or boards would meet other checks)`);
      continue;
    }
    if (id === "example:calendar") {
      report(true, `example ${id}: checked below, with one month (a whole year is twelve boards of 40 texts)`);
      continue;
    }
    if (id === "example:contents-board") {
      report(true, `example ${id}: checked below, on its own (it exports every board of the page)`);
      continue;
    }
    await u.pick(id);
    if (setups[id]) {
      await u.json(setups[id]);
      await u.pick(id); // the setup replaced the editor's script
    }
    const given = [...(answers[id] ?? [])];
    const before = await u.start();
    if (id === "example:timers") {
      await page.waitForTimeout(1500);
      await frame.getByRole("button", { name: /^Stop/ }).click();
    }
    // A live script: it listens until Stop. Select everything in Penpot
    // (⌘A on the canvas) and see the output follow.
    let watched = "";
    if (id === "example:watch-selection") {
      await frame.locator(".status-running", { hasText: "Listening" }).waitFor({ timeout: 10_000 }).catch(() => {});
      await page.locator(".viewport, [class*=viewport]").first().click({ position: { x: 30, y: 30 } });
      await page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+KeyA`);
      await page.waitForTimeout(1500);
      watched = await frame.locator(".output").innerText();
      await frame.getByRole("button", { name: /^Stop/ }).click();
    }
    // The AI example downloads its model (about 45 MB) on the first run.
    const deadline = Date.now() + (id === "example:remove-background" ? 180_000 : 45_000);
    while (Date.now() < deadline) {
      const done = await frame.evaluate((b) => Number(document.querySelector(".output")?.dataset.runs) > b, before);
      if (done) break;
      if ((await frame.locator(".slider-block").count()) > 0) {
        await handleSliders();
      } else if ((await frame.locator(".ask-block").count()) > 0) {
        // Answer with what is given, else the default: OK / Yes.
        if (given.length > 0 && (await frame.locator(".ask-input").count()) > 0) {
          await frame.locator(".ask-input").fill(given.shift());
        }
        await frame.locator(".ask-block button[data-appearance=primary]").first().click().catch(() => {});
        await page.waitForTimeout(150);
      } else if ((await frame.locator(".sc-window").count()) > 0) {
        await handleWindow();
      }
      await page.waitForTimeout(200);
    }
    r = await u.done(before, 5_000).catch((e) => ({ ok: false, status: "no answer", output: e.message }));
    if (r.status === "no answer" && process.env.FAILSHOTS) {
      // FAILSHOTS=dir: what the panel showed when an example hung.
      await page.screenshot({ path: `${process.env.FAILSHOTS}/${id.replace(/\W+/g, "-")}.png` }).catch(() => {});
    }
    if (r.status === "no answer") await frame.getByRole("button", { name: /^Stop/ }).click().catch(() => {});
    const text = r.output.replace(/\n/g, " ");
    if (id === "example:timers") {
      report(/stopped/i.test(r.status) && /tick 1/.test(text), `example ${id}: ticks, and Stop ends it`, r.status);
    } else if (id === "example:watch-selection") {
      report(
        /listening/i.test(watched) && / · \w+ · \d+ × \d+ at /.test(watched) && /stopped/i.test(r.status),
        `example ${id}: listens, shows what ⌘A selected in Penpot, and Stop ends it`,
        watched.replace(/\n/g, " | ").slice(0, 160),
      );
    } else if (id === "example:runaway") {
      report(/stopped/i.test(r.status) && /3 s without a pause/.test(text), `example ${id}: stopped by its 3 s limit`, r.status);
    } else if (id === "example:token-api" && /HTTP 401/.test(text)) {
      report(true, `example ${id}: GitHub got the token and refused the made-up one`, text.slice(0, 80));
    } else if (needsNetwork.test(id) && !r.ok && /fetch|network|HTTP|upload|import|CORS/i.test(text)) {
      report(true, `example ${id}: skipped, no network here`, text.slice(0, 80));
    } else {
      report(r.ok, `example ${id} runs`, `${r.status} ${text.slice(0, 90)}`);
    }
  }
  const state = await u.json(`const board = penpot.currentPage.getShapeById(storage.swatches);
const names = [...board.children].reverse().map(c => c.name);
const rects = storage.rects.map(id => penpot.currentPage.getShapeById(id));
return JSON.stringify({
  names,
  xs: rects.map(r => r.x),
  colors: rects.map(r => r.fills[0]?.fillColor),
  text: penpot.currentPage.getShapeById(storage.messy)?.characters,
});`);
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  report(
    JSON.stringify(state.names) === JSON.stringify([...state.names].sort(collator.compare)) && state.names[0] === "Swatch 1.1",
    "example 'Sort layers' puts the layers in natural name order, A at the top",
    state.names.slice(0, 4),
  );
  report(new Set(state.xs).size <= 3, "example 'Arrange in a grid' lines the layers up in columns", state.xs);
  report(state.colors.every((c) => /^#[0-9a-f]{6}$/i.test(c)) && new Set(state.colors).size > 1, "example 'Random colours' coloured them", state.colors);
  report(state.text === "Lorem ipsum", "examples 'Find and replace' and 'Lorem ipsum generator' changed the text, keeping its two words", state.text);

  // --- files from disk: icons from SVG files, an Excalidraw drawing ---------------------
  {
    const svg = (name, body) => ({
      name,
      mimeType: "image/svg+xml",
      buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">${body}</svg>`),
    });
    // Runs an example whose window asks for files; answers its question with Yes.
    const withFiles = async (id, files) => {
      await u.pick(id);
      const started = await u.start();
      await frame.locator(".sc-window").waitFor({ timeout: 15_000 });
      const inner = frame.frameLocator(".sc-window-frame");
      await inner.locator("button").first().waitFor();
      await inner.locator("input[type=file]").last().setInputFiles(files);
      const ask = frame.locator(".ask-block");
      await ask.waitFor({ timeout: 10_000 }).catch(() => {});
      if (await ask.count()) await u.reply("Yes");
      return u.done(started, 60_000);
    };
    const arrow = svg("e2e-arrow.svg", '<path d="M4 12h16" stroke="#000" stroke-width="2"/>');
    const star = svg("e2e-star.svg", '<path d="M12 2l3 7h7l-6 4 2 7-6-4-6 4 2-7-6-4h7z"/>');
    r = await withFiles("example:sync-icons", [arrow, star]);
    const first = await u.json(`const cs = penpot.library.local.components.filter(c => c.name.startsWith("e2e-"));
const copy = cs.find(c => c.name === "e2e-star").instance(); copy.name = "e2e star copy"; storage.e2eStarCopy = copy.id;
return JSON.stringify(cs.map(c => c.path + "/" + c.name + ":" + (c.getSharedPluginData("script-console", "svg-print") ? "print" : "none")));`);
    report(
      r.ok && JSON.stringify(first) === JSON.stringify(["Icons/e2e-arrow:print", "Icons/e2e-star:print"]),
      "icons from SVG files become components with a fingerprint",
      first,
    );
    r = await withFiles("example:sync-icons", [arrow, svg("e2e-star.svg", '<circle cx="12" cy="12" r="9" fill="#e5322d"/>'), svg("e2e-bell.svg", '<path d="M6 16V10a6 6 0 0112 0v6l2 2H4z"/>')]);
    const second = await u.json(`const has = (s, type) => !!penpotUtils.findShape(x => x.type === type, s);
const star = penpot.library.local.components.find(c => c.name === "e2e-star");
const copy = penpot.currentPage.getShapeById(storage.e2eStarCopy);
return JSON.stringify({ bell: penpot.library.local.components.some(c => c.name === "e2e-bell"), main: has(star.mainInstance(), "ellipse"), copy: !!copy && has(copy, "ellipse") });`);
    report(
      r.ok && /1 new, 1 changed, 1 the same/.test(r.output) && second.bell && second.main && second.copy,
      "the next run finds the new and the changed icon, updates it, and its copy follows",
      { second, out: r.output.replace(/\n/g, " ").slice(0, 100) },
    );
    const drawing = {
      type: "excalidraw",
      elements: [
        { type: "rectangle", x: 0, y: 0, width: 200, height: 120, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff", strokeWidth: 2, roundness: { type: 3 } },
        { type: "ellipse", x: 240, y: 10, width: 100, height: 100, strokeColor: "#e03131", backgroundColor: "transparent", strokeWidth: 2 },
        { type: "diamond", x: 380, y: 0, width: 120, height: 120, strokeColor: "black", backgroundColor: "#fe9", strokeWidth: 2 },
        { type: "text", x: 20, y: 150, width: 160, height: 25, text: "Login screen", fontSize: 20, strokeColor: "rgb(30, 30, 30)" },
        { type: "arrow", x: 200, y: 60, width: 40, height: 0, points: [[0, 0], [40, 0]], strokeColor: "#1e1e1e", strokeWidth: 2, endArrowhead: "arrow" },
        { type: "rectangle", x: 0, y: 0, width: 10, height: 10, isDeleted: true },
      ],
    };
    r = await withFiles("example:excalidraw", [{ name: "e2e-login.excalidraw", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(drawing)) }]);
    const wire = await u.json(`const b = penpotUtils.findShape(s => s.type === "board" && s.name === "e2e-login", penpot.currentPage.root);
if (!b) return JSON.stringify(null);
const rect = b.children.find(c => c.type === "rectangle");
const text = b.children.find(c => c.type === "text");
return JSON.stringify({ types: b.children.map(c => c.type).sort(), fill: rect?.fills[0]?.fillColor, font: text?.fontFamily });`);
    report(
      r.ok && /5 of 5 elements/.test(r.output) && JSON.stringify(wire?.types) === JSON.stringify(["ellipse", "group", "group", "rectangle", "text"]),
      "an Excalidraw drawing becomes a wireframe board (deleted elements left out)",
      wire,
    );
    report(
      wire?.fill?.toLowerCase() === "#a5d8ff" && wire?.font === "Architects Daughter",
      "with its colours, and Excalidraw's handwriting as Architects Daughter",
      wire,
    );
    const library = {
      type: "excalidrawlib",
      version: 2,
      libraryItems: [
        { status: "published", name: "e2e button", elements: [
          { type: "rectangle", x: 100, y: 100, width: 120, height: 40, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff", strokeWidth: 2, roundness: { type: 3 } },
          { type: "text", x: 130, y: 110, width: 60, height: 20, text: "Button", fontSize: 16, strokeColor: "#1e1e1e" },
        ] },
        { status: "published", elements: [
          { type: "diamond", x: 0, y: 0, width: 60, height: 60, strokeColor: "#1e1e1e", backgroundColor: "transparent", strokeWidth: 2 },
        ] },
      ],
    };
    r = await withFiles("example:excalidraw", [{ name: "e2e-kit.excalidrawlib", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(library)) }]);
    const kit = await u.json(`return JSON.stringify(penpot.library.local.components
  .filter(c => c.path === "Excalidraw / e2e-kit")
  .map(c => c.name + ":" + penpotUtils.findShapes(() => true, c.mainInstance()).map(s => s.type).sort().join("+")));`);
    report(
      r.ok && JSON.stringify(kit) === JSON.stringify(["e2e button:rectangle+text", "Item 2:group+path+rectangle"]),
      "an Excalidraw library becomes one component per item",
      { kit, out: r.output.replace(/\n/g, " ").slice(0, 160) },
    );
  }

  // --- export: the selection as files, several in one zip -----------------------------
  {
    await u.json(`const a = Board({ name: "e2e export / A", x: 5000, y: 0, width: 200, height: 120, fills: [fill("#e03131")] },
  Text("Hi", { x: 5020, y: 20, fontSize: "24" }));
const b = Board({ name: "e2e export B", x: 5300, y: 0, width: 200, height: 120 },
  Rectangle({ x: 5310, y: 10, width: 80, height: 40, fills: [fill("#2f9e44")] }));
penpot.selection = [a, b];
storage.exportBoards = [a.id, b.id];
return JSON.stringify(1);`);
    await u.pick("example:export-layers");
    const settings = frame.getByRole("group", { name: "Script settings" });
    const exportAs = async (format) => {
      await settings.getByLabel("Format").selectOption(format);
      const [file, r] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), u.run()]);
      return { name: file.suggestedFilename(), bytes: new Uint8Array(readFileSync(await file.path())), r };
    };
    const out = (r) => r.output.replace(/\n/g, " | ").slice(0, 200);
    let x = await exportAs("png");
    let zip = unzipSync(x.bytes);
    const png = zip["e2e export B@2x.png"];
    const width = png ? (png[16] << 24) | (png[17] << 16) | (png[18] << 8) | png[19] : 0;
    report(
      x.r.ok && Object.keys(zip).sort().join("|") === "e2e export - A@2x.png|e2e export B@2x.png" && width === 400,
      "Export: the selection as PNGs at 2x, in one zip",
      { name: x.name, files: Object.keys(zip), width },
    );
    x = await exportAs("svg");
    zip = unzipSync(x.bytes);
    report(
      x.r.ok && new TextDecoder().decode(zip["e2e export B.svg"] ?? new Uint8Array()).startsWith("<svg") && /→.*−\d+ %/.test(x.r.output),
      "Export: SVGs made smaller with SVGO",
      out(x.r),
    );
    await settings.getByLabel("Text as paths (SVG)").check();
    x = await exportAs("svg");
    zip = unzipSync(x.bytes);
    const outlinedA = new TextDecoder().decode(zip["e2e export - A.svg"] ?? new Uint8Array());
    report(
      x.r.ok && outlinedA.startsWith("<svg") && !/<text/.test(outlinedA) && /texts? as paths/.test(x.r.output),
      "Export: SVG with its text as paths",
      out(x.r),
    );
    await settings.getByLabel("Text as paths (SVG)").uncheck();
    x = await exportAs("pdf");
    report(
      x.r.ok && x.name.endsWith(".pdf") && new TextDecoder().decode(x.bytes.slice(0, 5)) === "%PDF-" && /2 pages/.test(x.r.output),
      "Export: one PDF for both boards",
      { name: x.name, out: out(x.r) },
    );
    await u.json(`for (const id of storage.exportBoards) penpot.currentPage.getShapeById(id)?.remove();
return JSON.stringify(1);`);
  }

  // --- SVGO in a window: sizes, a setting, Insert, settings kept -------------------------
  {
    await u.json(`const b = Board({ name: "e2e svgo", x: 5000, y: 400, width: 120, height: 80 },
  Ellipse({ x: 5010.123456, y: 410.987654, width: 40, height: 40, fills: [fill("#e03131")] }),
  Text("Hi", { x: 5060, y: 420, fontSize: "20" }));
penpot.selection = [b];
return JSON.stringify(1);`);
    await u.pick("example:svgo");
    const started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 20_000 });
    const win = frame.frameLocator(".sc-window-frame").first();
    await win.locator(".sizes").filter({ hasText: "→" }).waitFor({ timeout: 30_000 });
    const plugins = await win.locator(".settings label small").count();
    await win.locator("label", { has: win.locator("small", { hasText: /^removeDimensions$/ }) }).locator("input").check();
    await win.locator("label", { hasText: "Text as paths" }).locator("input").check();
    await win.locator(".flash", { hasText: "as paths" }).waitFor({ timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(800);
    await win.getByRole("button", { name: "Markup" }).click();
    const svgoMarkup = await win.locator("pre").innerText();
    await win.getByRole("button", { name: "Insert into Penpot" }).click();
    await win.locator(".flash", { hasText: "Inserted" }).waitFor({ timeout: 10_000 }).catch(() => {});
    await frame.locator(".sc-window").first().getByRole("button", { name: "Close window" }).click();
    r = await u.done(started, 30_000);
    const svgo = await u.json(`const s = JSON.parse(penpot.localStorage.getItem("example:svgo-settings") ?? "null");
const inserted = penpotUtils.findShapes(x => x.name === "e2e svgo (optimised)", penpot.currentPage.root);
for (const x of [...inserted, ...penpotUtils.findShapes(x => x.name === "e2e svgo", penpot.currentPage.root)]) x.remove();
penpot.localStorage.removeItem("example:svgo-settings");
return JSON.stringify({ removeDimensions: s?.plugins?.removeDimensions, outline: s?.outline, inserted: inserted.length });`);
    report(
      r.ok && plugins >= 45 && svgo.removeDimensions === true && svgo.inserted === 1,
      "SVGO window: every plugin to switch, Insert puts the result into Penpot, the settings are kept",
      { plugins, svgo },
    );
    report(
      svgo.outline === true && /<path/.test(svgoMarkup) && !/<text/.test(svgoMarkup),
      "SVGO window: Text as paths leaves no <text> in the SVG",
      svgoMarkup.slice(0, 120),
    );
  }

  // --- design system tools: design check, wireframe swap, component usage, CSV merge -------
  {
    const settings = frame.getByRole("group", { name: "Script settings" });
    const closeWindow = () => frame.locator(".sc-window").first().getByRole("button", { name: "Close window" }).click();
    const out = (x) => x.output.replace(/\n/g, " | ").slice(0, 200);
    await u.json(`const lib = penpot.library.local;
const blue = lib.createColor(); blue.name = "e2e blue"; blue.color = "#1971c3"; blue.opacity = 1;
const body = lib.createTypography(); body.name = "e2e body"; body.fontId = "sourcesanspro"; body.fontFamily = "sourcesanspro";
body.fontVariantId = "regular"; body.fontSize = "16"; body.fontWeight = "400";
const button = lib.createComponent([Board({ name: "e2e Button", x: 7000, y: 1000, width: 120, height: 40 }, Text("Button", { x: 7010, y: 1010, fontSize: "16" }))]);
button.name = "e2e Button";
const card = lib.createComponent([Rectangle({ name: "e2e Card", x: 7200, y: 1000, width: 160, height: 100 })]); card.name = "e2e Card";
const c1 = button.instance(); c1.x = 7000; c1.y = 1100;
const screen = Board({ name: "e2e Screen", x: 6000, y: 0, width: 400, height: 304, fills: [fill("#ffffff")] },
  Rectangle({ name: "Rectangle 12", x: 6013, y: 16, width: 120, height: 40, fills: [fill("#1971c3")] }),
  Ellipse({ name: "Dot", x: 6200, y: 16, width: 40, height: 40, fills: [fill("#123456")] }),
  Text("Hello", { x: 6016, y: 80, fontSize: "15" }));
const wfButton = Group({ name: "e2e Button" }, Rectangle({ x: 6510, y: 110, width: 140, height: 44 }), Text("Sign in", { x: 6520, y: 120, fontSize: "14" }));
const wf = Board({ name: "e2e Wireframe", x: 6500, y: 0, width: 300, height: 300 }, wfButton, Rectangle({ name: "field", x: 6510, y: 20, width: 200, height: 60 }));
const tName = Text("Name", { x: 6910, y: 410, fontSize: "16" }); tName.name = "name";
const tRole = Text("Role: {{role}}", { x: 6910, y: 440, fontSize: "14" });
const person = Board({ name: "e2e Person", x: 6900, y: 400, width: 200, height: 80 }, tName, tRole,
  Rectangle({ name: "colour", x: 7060, y: 410, width: 30, height: 30, fills: [fill("#cccccc")] }),
  Rectangle({ name: "photo", x: 7100, y: 410, width: 60, height: 60, fills: [fill("#cccccc")] }));
storage.ds = { screen: screen.id, wf: wf.id, person: person.id, button: button.id, card: card.id, blue: blue.id, body: body.id };
// An active token set with the dot's colour.
const tokenSet = lib.tokens.addSet({ name: "e2e tokens", active: true });
tokenSet.addToken({ type: "color", name: "e2e.dot", value: "#123456" });
return JSON.stringify(1);`);
    const selectDs = (key) => u.json(`penpot.selection = [penpot.currentPage.getShapeById(storage.ds.${key})]; return JSON.stringify(1);`);

    // The design check, on the selected screen.
    await selectDs("screen");
    await u.pick("example:design-check");
    await settings.getByLabel("Only the selection").check();
    let started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 20_000 });
    let win = frame.frameLocator(".sc-window-frame").first();
    await win.locator(".row").first().waitFor();
    const found = (await win.locator(".list").innerText()).replace(/\n/g, " | ");
    await win.locator(".row", { hasText: "Rectangle 12" }).first().click();
    await win.getByRole("button", { name: /^Fix 2$/ }).click();
    await win.locator(".list").filter({ hasNotText: "but not linked" }).waitFor({ timeout: 10_000 });
    await win.getByRole("button", { name: /^Snap 1 to the grid$/ }).click();
    await win.locator(".list").filter({ hasNotText: "off the 8 px grid" }).waitFor({ timeout: 10_000 });
    await closeWindow();
    r = await u.done(started, 30_000);
    const linked = await u.json(`const screen = penpot.currentPage.getShapeById(storage.ds.screen);
const s = penpotUtils.findShapes(x => x.name === "Rectangle 12", screen)[0];
const dot = penpotUtils.findShapes(x => x.name === "Dot", screen)[0];
return JSON.stringify({ sel: penpot.selection.map(x => x.name), ref: !!s.fills[0].fillColorRefId, x: s.x - screen.x, dot: dot.tokens?.fill ?? null });`);
    report(
      r.ok && /#1971c3 is "e2e blue", but not linked/.test(found) && /#123456 is the token "e2e.dot", but doesn't use it/.test(found)
        && /x 13 off the 8 px grid/.test(found) && /15\/400 matches no typography/.test(found) && /still named "Rectangle 12"/.test(found)
        && !/#ffffff/.test(found) && linked.ref && linked.dot === "e2e.dot" && linked.x === 16 && linked.sel.join() === "Rectangle 12"
        && /colours: 0/.test(r.output) && /tokens: 0/.test(r.output) && /grid: 0/.test(r.output),
      "Design check: colours, tokens, grid, text styles, default names; a click selects; Fix links and applies the token; Snap moves onto the grid",
      { found: found.slice(0, 300), linked, out: out(r) },
    );

    // Spacing tokens on a flex layout, and the nearest typography by a line's own button.
    await u.json(`const set = penpot.library.local.tokens.sets.find(s => s.name === "e2e tokens");
set.addToken({ type: "spacing", name: "e2e.space.s", value: "8" });
set.addToken({ type: "spacing", name: "e2e.space.m", value: "16" });
const card = Board({ name: "e2e Flex card", x: 6000, y: 600, width: 240, height: 160, fills: [fill("#ffffff")] });
const flex = card.addFlexLayout();
flex.dir = "column";
flex.rowGap = 8; flex.columnGap = 13;
flex.topPadding = 16; flex.rightPadding = 16; flex.bottomPadding = 16; flex.leftPadding = 16;
const t = Text("Hello there", { fontSize: "15" }); t.name = "greeting";
card.appendChild(t);
storage.ds.flexCard = card.id;
penpot.selection = [card];
return JSON.stringify(1);`);
    await u.pick("example:design-check");
    await settings.getByLabel("Only the selection").check();
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 20_000 });
    win = frame.frameLocator(".sc-window-frame").first();
    await win.locator(".row").first().waitFor();
    const spacing = (await win.locator(".list").innerText()).replace(/\n/g, " | ");
    await win.locator(".row", { hasText: "nearest" }).getByRole("button").click();
    await win.locator(".list").filter({ hasNotText: "nearest" }).waitFor({ timeout: 10_000 });
    await win.getByRole("button", { name: /^Fix 2$/ }).click();
    await win.locator(".list").filter({ hasNotText: "is the token" }).waitFor({ timeout: 10_000 });
    await closeWindow();
    r = await u.done(started, 30_000);
    const flexState = await u.json(`const card = penpot.currentPage.getShapeById(storage.ds.flexCard);
return JSON.stringify({ tokens: card.tokens, size: penpotUtils.findShapes(s => s.type === "text", card)[0].fontSize });`);
    report(
      r.ok && /row gap 8 is the token "e2e.space.s"/.test(spacing) && /top padding, right padding, bottom padding, left padding 16 is the token "e2e.space.m"/.test(spacing)
        && /column gap 13: no spacing token/.test(spacing) && /15\/400 matches no typography; nearest: "e2e body"/.test(spacing)
        && flexState.size === "16" && flexState.tokens?.rowGap === "e2e.space.s" && flexState.tokens?.paddingLeft === "e2e.space.m",
      "Design check: gaps and paddings that match spacing tokens; a text's own button applies the nearest typography",
      { spacing: spacing.slice(0, 300), flexState },
    );

    // The accessibility check: contrast against what lies behind, targets, text size.
    await u.json(`const other = Board({ name: "e2e Other", x: 7400, y: 600, width: 100, height: 100 });
const icon = Rectangle({ name: "Info", x: 7020, y: 720, width: 16, height: 16, fills: [fill("#3d5afe")] });
const back = Rectangle({ x: 7020, y: 660, width: 80, height: 20, fills: [fill("#3d5afe")] });
const label = Text("Sign in", { name: "Sign in", x: 7026, y: 662, fontSize: "14" }); label.fills = [fill("#ffffff")];
const button = Group({ name: "Button" }, back, label);
const grey = Text("Light grey hint", { name: "Light grey hint", x: 7020, y: 620, fontSize: "14" }); grey.fills = [fill("#aaaaaa")];
const tiny = Text("Tiny print", { name: "Tiny print", x: 7020, y: 760, fontSize: "10" }); tiny.fills = [fill("#000000")];
const screen = Board({ name: "e2e A11y screen", x: 7000, y: 600, width: 300, height: 200, fills: [fill("#ffffff")] }, grey, button, icon, tiny);
icon.addInteraction("click", { type: "navigate-to", destination: other });
storage.ds.a11y = screen.id;
penpot.selection = [screen];
return JSON.stringify(1);`);
    await u.pick("example:a11y-check");
    await settings.getByLabel("Only the selection").check();
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 20_000 });
    win = frame.frameLocator(".sc-window-frame").first();
    await win.locator(".row").first().waitFor();
    const a11y = (await win.locator("body").innerText()).replace(/\n/g, " | ");
    await win.getByRole("button", { name: /^Select all/ }).click();
    await page.waitForTimeout(400);
    await closeWindow();
    r = await u.done(started, 30_000);
    const a11ySel = await u.json(`return JSON.stringify(penpot.selection.map(s => s.name).sort());`);
    report(
      r.ok && /Light grey hint \| #aaaaaa on #ffffff: 2.32:1, needs 4.5:1/.test(a11y) && !/Sign in \| #ffffff/.test(a11y)
        && /Button \| 80 × 20, smaller than 24 × 24/.test(a11y) && /Info \| 16 × 16, smaller than 24 × 24 \(has an interaction\)/.test(a11y)
        && /Tiny print \| 10 px, smaller than 12 px/.test(a11y) && a11ySel.join() === "Button,Info,Light grey hint,Tiny print",
      "Accessibility check: contrast against what lies behind the text, small targets, small text; Select all",
      { a11y: a11y.slice(0, 400), a11ySel },
    );

    // The wireframe swap, on the selected wireframe, with a pair in "Map".
    await selectDs("wf");
    await u.pick("example:wireframe-swap");
    await settings.getByLabel("Map").fill("field = e2e Card");
    started = await u.start();
    const asked = await u.question();
    await u.reply("Yes");
    r = await u.done(started, 30_000);
    await settings.getByLabel("Map").fill("");
    const swapped = await u.json(`const wf = penpot.currentPage.getShapeById(storage.ds.wf);
return JSON.stringify({ copies: wf.children.filter(c => c.isComponentCopyInstance()).map(c => ({ comp: c.component()?.name, w: Math.round(c.width),
  text: penpotUtils.findShapes(s => s.type === "text", c)[0]?.characters ?? null })),
  hidden: wf.children.filter(c => !c.isComponentCopyInstance()).every(c => c.hidden) });`);
    const swappedButton = swapped.copies.find((c) => c.comp === "e2e Button");
    report(
      r.ok && /Replace 2 wireframe parts/.test(asked) && swappedButton?.text === "Sign in" && swappedButton.w === 140
        && swapped.copies.some((c) => c.comp === "e2e Card" && c.w === 200) && swapped.hidden,
      "Wireframe: the parts become copies of the components, sized like them, with their text; the wireframe is hidden",
      { asked, swapped },
    );

    // Where components are used, and a swap on this page.
    await u.pick("example:components-usage");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 20_000 });
    win = frame.frameLocator(".sc-window-frame").first();
    await win.locator(".row").first().waitFor();
    await win.locator("input[type=search]").fill("e2e");
    const row = win.locator(".row", { hasText: "e2e Button" }).first();
    const usage = (await row.innerText()).replace(/\n/g, " | ");
    await row.getByRole("button", { name: "Swap…" }).click();
    await row.locator("select").selectOption({ label: "e2e Card (This file)" });
    await row.getByRole("button", { name: "Swap on this page" }).click();
    await win.locator(".flash", { hasText: "swapped" }).waitFor({ timeout: 10_000 });
    const afterSwap = (await win.locator(".list").innerText()).replace(/\n/g, " | ");
    await closeWindow();
    r = await u.done(started, 30_000);
    report(
      r.ok && /2 copies/.test(usage) && /e2e Button \| unused/.test(afterSwap) && /e2e Card \| 3 copies/.test(afterSwap),
      "Components: copies counted with their pages; Swap puts another component in their place",
      { usage, afterSwap: afterSwap.slice(0, 200) },
    );

    // A CSV table into copies of the template.
    await selectDs("person");
    await u.pick("example:csv-merge");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 20_000 });
    win = frame.frameLocator(".sc-window-frame").first();
    // A picture from the web: Penpot's backend loads it (uploadMediaUrl).
    await win.locator("textarea").fill('name;role;colour;photo\nAda;Engineer;#e03131;https://picsum.photos/id/64/120/120.jpg\n"Linus T.";"Kernel; maintainer";#2f9e44;');
    await win.getByRole("button", { name: "Use this table" }).click();
    const merge = await u.question();
    await u.reply("Yes");
    r = await u.done(started, 30_000);
    const people = await u.json(`return JSON.stringify(penpotUtils.findShapes(s => s.name.startsWith("e2e Person – "), penpot.currentPage.root).map(b => ({
  name: b.name, texts: penpotUtils.findShapes(s => s.type === "text", b).map(t => t.characters).sort(),
  colour: penpotUtils.findShapes(s => s.name === "colour", b)[0]?.fills[0]?.fillColor,
  photo: !!penpotUtils.findShapes(s => s.name === "photo", b)[0]?.fills[0]?.fillImage })));`);
    const linus = people.find((p) => p.name === "e2e Person – Linus T.");
    const ada = people.find((p) => p.name === "e2e Person – Ada");
    report(
      r.ok && /Make 2 copies/.test(merge) && people.length === 2 && linus?.colour === "#2f9e44"
        && JSON.stringify(linus.texts) === JSON.stringify(["Linus T.", "Role: Kernel; maintainer"]) && ada?.photo && !linus.photo,
      "CSV: a copy per row, texts by layer name and {{column}}, colours and a picture from the web filled in",
      { people, out: out(r) },
    );

    // Tidy up: the layers and the library items.
    await u.json(`for (const s of penpotUtils.findShapes(s => /^e2e |^Rectangle 12$|^Dot$/.test(s.name) && s.parent?.id === penpot.currentPage.root.id, penpot.currentPage.root)) s.remove();
// component() throws for copies of the library the forum case unlinked.
const componentName = s => { try { return s.component()?.name ?? ""; } catch { return ""; } };
for (const s of penpotUtils.findShapes(s => s.isComponentCopyInstance() && s.componentHead()?.id === s.id && /^e2e /.test(componentName(s)), penpot.currentPage.root)) s.remove();
const lib = penpot.library.local;
for (const c of lib.components.filter(c => /^e2e /.test(c.name))) c.remove();
// Colours and typographies have no remove() in the plugin types; the test file goes at the end anyway.
for (const c of lib.colors.filter(c => c.name === "e2e blue")) c.remove?.();
for (const t of lib.typographies.filter(t => t.name === "e2e body")) t.remove?.();
for (const set of lib.tokens.sets.filter(set => set.name === "e2e tokens")) set.remove();
return JSON.stringify(1);`);
  }

  // --- console helpers, layers in the output, tokens out and in, library cleanup, translations,
  // --- spelling, responsive and dark copies ---------------------------------------------------
  {
    const settings = frame.getByRole("group", { name: "Script settings" });
    const closeWindow = () => frame.locator(".sc-window").first().getByRole("button", { name: "Close window" }).click();
    const out = (x) => x.output.replace(/\n/g, " | ").slice(0, 200);
    const windowOf = async (id) => {
      await u.pick(id);
      const started = await u.start();
      await frame.locator(".sc-window").waitFor({ timeout: 30_000 });
      return { started, win: frame.frameLocator(".sc-window-frame").first() };
    };
    const box = frame.locator(".console-editor .monaco-editor");
    const runsNow = async () => Number(await frame.locator(".output").getAttribute("data-runs"));
    const enter = async (text) => {
      const before = await runsNow();
      await box.click();
      await page.keyboard.insertText(text);
      await page.waitForTimeout(400);
      await page.keyboard.press("Enter");
      await frame.waitForFunction((b) => Number(document.querySelector(".output")?.dataset.runs) > b, before, { timeout: 20_000 });
    };

    // $0, $1 and copy(), and a layer in the output selects it.
    await u.json(`const a = Rectangle({ name: "e2e4 First", x: 9000, y: 0, width: 40, height: 40 });
const b = Rectangle({ name: "e2e4 Second", x: 9060, y: 0, width: 40, height: 40 });
storage.e4 = { ab: [a.id, b.id] };
return JSON.stringify(1);`);
    await u.json(`penpot.selection = [penpot.currentPage.getShapeById(storage.e4.ab[0])]; return JSON.stringify(1);`);
    await u.json(`penpot.selection = [penpot.currentPage.getShapeById(storage.e4.ab[1])]; return JSON.stringify(1);`);
    await frame.getByRole("button", { name: "Clear" }).click();
    await enter("[$0?.name, $1?.name]");
    await enter("copy($0.name)");
    const notice = await frame.locator(".notice").innerText().catch(() => "");
    const recent = (await frame.locator(".output-body").innerText()).replace(/\n/g, " | ");
    report(/"e2e4 Second" \| 1: "e2e4 First"/.test(recent) && /Copied to the clipboard|clipboard refused/.test(notice),
      "$0 is the selected layer, $1 the one before; copy() puts a value on the clipboard", { recent: recent.slice(0, 200), notice });
    await u.json(`penpot.selection = []; return JSON.stringify(1);`);
    await u.run(`return [penpot.currentPage.getShapeById(storage.e4.ab[0])];`);
    await frame.locator(".result-tree .v-ref-link").first().click();
    await page.waitForTimeout(500);
    const clicked = await u.json(`return JSON.stringify(penpot.selection.map(s => s.name));`);
    report(clicked.join() === "e2e4 First", "a layer in the output: a click selects it in Penpot", clicked);

    // Tokens out: CSS, DTCG and Tailwind 4, and a download.
    await u.json(`const set = penpot.library.local.tokens.addSet({ name: "e2e4 Brand", active: true });
set.addToken({ type: "color", name: "e2e4.blue", value: "#3d5afe" });
set.addToken({ type: "color", name: "e2e4.primary", value: "{e2e4.blue}" });
set.addToken({ type: "spacing", name: "e2e4.space.m", value: "16" });
set.addToken({ type: "borderRadius", name: "e2e4.radius.m", value: "8" });
return JSON.stringify(1);`);
    let { started, win } = await windowOf("example:tokens-export");
    await win.locator("pre").waitFor();
    const cssText = await win.locator("pre").innerText();
    await win.locator("select").selectOption("DTCG JSON (W3C)");
    const json = await win.locator("pre").innerText();
    await win.locator("select").selectOption("Tailwind 4 (@theme)");
    const tw4 = await win.locator("pre").innerText();
    const [tokenFile] = await Promise.all([page.waitForEvent("download"), win.getByRole("button", { name: "Download" }).click()]);
    const saved = readFileSync(await tokenFile.path(), "utf8");
    await closeWindow();
    r = await u.done(started, 30_000);
    report(
      r.ok && /--e2e4-primary: var\(--e2e4-blue\);/.test(cssText) && /--e2e4-space-m: 16px;/.test(cssText) && /"\$value": "\{e2e4.blue\}"/.test(json)
        && /--spacing-m: 16px;|--spacing-e2e4-space-m: 16px;/.test(tw4) && tokenFile.suggestedFilename() === "theme.css" && saved === `${tw4.trim()}\n`,
      "Export tokens: CSS variables with references, DTCG JSON, Tailwind 4, and the download",
      { cssText: cssText.slice(0, 200), tw4: tw4.slice(0, 200) },
    );

    // Tokens in: from what a card uses; alike colours merge, a token of the same name and value is reused.
    await u.json(`const card = Board({ name: "e2e4 Infer card", x: 9000, y: 200, width: 240, height: 160, fills: [fill("#ffffff")] });
const flex = card.addFlexLayout(); flex.dir = "column"; flex.rowGap = 16; flex.topPadding = 24; flex.leftPadding = 24; flex.rightPadding = 24; flex.bottomPadding = 24;
card.appendChild(Rectangle({ name: "A", width: 100, height: 30, fills: [fill("#3d5afe")], borderRadius: 8 }));
card.appendChild(Rectangle({ name: "B", width: 100, height: 30, fills: [fill("#3e5bfe")] }));
storage.e4.infer = card.id;
penpot.selection = [card];
return JSON.stringify(1);`);
    await u.pick("example:tokens-infer");
    await settings.getByLabel("Only the selection").check();
    ({ started, win } = await windowOf("example:tokens-infer"));
    await win.locator(".row").first().waitFor();
    const proposed = (await win.locator(".list").innerText()).replace(/\n/g, " | ");
    const names = await win.locator(".row input[type=text]").evaluateAll((els) => els.map((e) => e.value));
    await win.getByRole("button", { name: "Create and apply" }).click();
    await win.locator(".bottom", { hasText: "new tokens in" }).waitFor({ timeout: 10_000 });
    await closeWindow();
    r = await u.done(started, 30_000);
    const inferred = await u.json(`const card = penpot.currentPage.getShapeById(storage.e4.infer);
const kids = Object.fromEntries(card.children.map(c => [c.name, { tokens: c.tokens, fill: c.fills[0]?.fillColor }]));
return JSON.stringify({ card: card.tokens, kids });`);
    await u.pick("example:tokens-infer");
    await settings.getByLabel("Only the selection").uncheck();
    report(
      r.ok && /also #3e5bfe/.test(proposed) && names.includes("color.blue.600") && inferred.kids.B?.fill === "#3d5afe" && inferred.kids.B?.tokens?.fill === "color.blue.600"
        && inferred.card?.rowGap === "space.m" && inferred.card?.paddingTop === "space.l" && inferred.kids.A?.tokens?.borderRadiusTopLeft === "radius.m",
      "Make tokens: alike colours merged, named, made and applied to the layers that use them",
      { names, inferred },
    );

    // Library cleanup: what nothing uses, and Remove.
    await u.json(`const lib = penpot.library.local;
const used = lib.createColor(); used.name = "e2e4 Used"; used.color = "#123457";
const unused = lib.createColor(); unused.name = "e2e4 Unused"; unused.color = "#abcdef";
const r = Rectangle({ name: "e2e4 uses colour", x: 9000, y: 400, width: 20, height: 20 }); r.fills = [used.asFill()];
const comp = lib.createComponent([Rectangle({ name: "e2e4 Lonely", x: 9100, y: 400, width: 20, height: 20 })]); comp.name = "e2e4 Lonely";
return JSON.stringify(1);`);
    ({ started, win } = await windowOf("example:library-cleanup"));
    await win.locator(".row").first().waitFor();
    const unusedList = (await win.locator("body").innerText()).replace(/\n/g, " | ");
    await win.locator(".row", { hasText: "e2e4 Unused" }).getByRole("button", { name: "Remove" }).click();
    await win.locator("body").filter({ hasNotText: "e2e4 Unused" }).waitFor({ timeout: 10_000 });
    await closeWindow();
    r = await u.done(started, 30_000);
    const colours = await u.json(`return JSON.stringify(penpot.library.local.colors.map(c => c.name).filter(n => n.startsWith("e2e4")));`);
    report(
      r.ok && /e2e4 Unused/.test(unusedList) && !/e2e4 Used/.test(unusedList) && /e2e4 Lonely/.test(unusedList) && colours.join() === "e2e4 Used",
      "Library cleanup: lists colours and components nothing uses; Remove removes one",
      { colours, list: unusedList.slice(0, 300) },
    );

    // Translations: the texts out as CSV, back into a copy of the board.
    await u.json(`const b = Board({ name: "e2e4 Settings", x: 9000, y: 600, width: 240, height: 120, fills: [fill("#ffffff")] },
  Text("Save changes", { name: "save", x: 9010, y: 610 }), Text("Cancel", { name: "cancel", x: 9010, y: 640 }));
penpot.selection = [b];
return JSON.stringify(1);`);
    await u.pick("example:translate-texts");
    const [csvFile] = await Promise.all([page.waitForEvent("download"), u.run()]);
    const csv = readFileSync(await csvFile.path(), "utf8");
    const filled = csv.replace(/Save changes,\n/, "Save changes,Änderungen speichern\n").replace(/Cancel,\n/, "Cancel,Abbrechen\n");
    await settings.getByLabel("Do").selectOption("Import translations");
    ({ started, win } = await windowOf("example:translate-texts"));
    await win.locator("textarea").fill(filled);
    await win.getByRole("button", { name: "Import" }).click();
    r = await u.done(started, 30_000);
    const translated = await u.json(`const c = penpot.currentPage.root.children.find(s => s.name === "e2e4 Settings · de");
return JSON.stringify(c ? penpotUtils.findShapes(s => s.type === "text", c).map(t => t.characters).sort() : null);`);
    await u.pick("example:translate-texts");
    await settings.getByLabel("Do").selectOption("Export the texts");
    report(
      r.ok && /^id,board,layer,source,de\n/.test(csv) && JSON.stringify(translated) === JSON.stringify(["Abbrechen", "Änderungen speichern"]),
      "Translations: the texts out as CSV, the translations back into a copy of the board",
      { csv: csv.slice(0, 120), translated },
    );

    // Spelling: a word it doesn't know, a suggestion, and the fix.
    await u.json(`const t = Text("This has a mispeled word and an API", { name: "e2e4 Typo", x: 9000, y: 800 });
storage.e4.typo = t.id;
penpot.selection = [t];
return JSON.stringify(1);`);
    await u.pick("example:spell-check");
    await settings.getByLabel("Only the selection").check();
    ({ started, win } = await windowOf("example:spell-check"));
    await win.locator(".row").first().waitFor({ timeout: 60_000 });
    const spelling = (await win.locator("body").innerText()).replace(/\n/g, " | ");
    await win.locator(".row", { hasText: "mispeled" }).getByRole("button", { name: "misspelled" }).click();
    await win.locator("body", { hasText: "Nothing left" }).waitFor({ timeout: 10_000 });
    await closeWindow();
    r = await u.done(started, 30_000);
    const spelled = await u.json(`return JSON.stringify(penpot.currentPage.getShapeById(storage.e4.typo).characters);`);
    await u.pick("example:spell-check");
    await settings.getByLabel("Only the selection").uncheck();
    report(
      r.ok && /mispeled/.test(spelling) && !/\bAPI\b/.test(spelling) && spelled === "This has a misspelled word and an API",
      "Spelling: an unknown word with suggestions; a click puts one in (capitals skipped)",
      { spelling: spelling.slice(0, 200), spelled },
    );

    // Responsive copies, replaced on a second run; a dark copy.
    await u.json(`const b = Board({ name: "e2e4 Row", x: 9000, y: 1000, width: 600, height: 120, fills: [fill("#f8f9fa")] });
const flex = b.addFlexLayout(); flex.dir = "row"; flex.wrap = "wrap"; flex.columnGap = 10; flex.rowGap = 10;
for (let i = 0; i < 4; i++) b.appendChild(Rectangle({ name: "Box " + i, width: 140, height: 40, fills: [fill("#3d5afe")] }));
storage.e4.row = b.id;
penpot.selection = [b];
return JSON.stringify(1);`);
    await u.pick("example:responsive-preview");
    await u.run();
    await u.json(`penpot.selection = [penpot.currentPage.getShapeById(storage.e4.row)]; return JSON.stringify(1);`);
    await u.pick("example:responsive-preview");
    r = await u.run();
    const widths = await u.json(`return JSON.stringify(penpot.currentPage.root.children.filter(s => s.getPluginData("responsive-of") === storage.e4.row).map(s => [s.type, Math.round(s.width)]));`);
    report(
      r.ok && widths.length === 3 && widths.map((w) => w[1]).sort((a, b) => a - b).join() === "375,768,1440",
      "Responsive preview: a copy at each width; a second run replaces them",
      widths,
    );
    await u.json(`const title = Text("Hello", { name: "Title", x: 9020, y: 1420, fontSize: "20" }); title.fills = [fill("#212529")];
const button = Rectangle({ name: "Button", x: 9020, y: 1460, width: 120, height: 40, fills: [fill("#3d5afe")] });
const line = Rectangle({ name: "Line", x: 9020, y: 1520, width: 200, height: 1, fills: [fill("#dee2e6")] });
const b = Board({ name: "e2e4 Light", x: 9000, y: 1400, width: 260, height: 160, fills: [fill("#ffffff")] }, title, button, line);
penpot.selection = [b];
return JSON.stringify(1);`);
    await u.pick("example:dark-mode");
    r = await u.run();
    const darkened = await u.json(`const d = penpot.currentPage.root.children.find(s => s.name === "e2e4 Light · dark");
return JSON.stringify(d ? { board: d.fills[0].fillColor, kids: Object.fromEntries(d.children.map(c => [c.name, c.fills[0]?.fillColor])) } : null);`);
    report(
      r.ok && darkened?.board === "#161616" && darkened.kids.Title === "#dce1e7" && darkened.kids.Line === "#323639" && darkened.kids.Button === "#5175ff",
      "Dark mode copy: backgrounds dark, text light, borders dark, the brand colour a little lighter",
      darkened,
    );

    // Handoff notes on a board, replaced on a second run.
    await u.json(`const card = Board({ name: "e2e4 Card", x: 9000, y: 1700, width: 320, height: 200, fills: [fill("#ffffff")] },
  Text("Title", { name: "Title", x: 9024, y: 1724, fontSize: "20" }),
  Rectangle({ name: "Button", x: 9024, y: 1836, width: 120, height: 40, fills: [fill("#3d5afe")] }),
  Rectangle({ name: "Cancel", x: 9160, y: 1836, width: 100, height: 40, fills: [fill("#e9ecef")] }));
storage.e4.card = card.id;
penpot.selection = [card];
return JSON.stringify(1);`);
    await u.pick("example:handoff-spec");
    await u.run();
    await u.json(`penpot.selection = [penpot.currentPage.getShapeById(storage.e4.card)]; return JSON.stringify(1);`);
    await u.pick("example:handoff-spec");
    r = await u.run();
    const spec = await u.json(`const groups = penpot.currentPage.root.children.filter(s => s.getPluginData("spec-of") === storage.e4.card);
return JSON.stringify({ groups: groups.length, texts: groups[0] ? penpotUtils.findShapes(s => s.type === "text", groups[0]).map(t => t.characters) : [] });`);
    report(
      r.ok && spec.groups === 1 && spec.texts.includes("120 × 40 · #3d5afe") && spec.texts.includes("16") && !spec.texts.includes("160")
        && spec.texts.some((t) => /^sourcesanspro 20\/400/.test(t)) && spec.texts.includes("e2e4 Card · 320 × 200"),
      "Handoff notes: sizes and colours, distances to neighbours and edges, text styles; a second run replaces them",
      spec,
    );

    // Charts from the sample table: bars, lines, a donut.
    const chart = async (kind) => {
      await u.pick("example:chart-from-table");
      await settings.getByLabel("Chart").selectOption(kind);
      ({ started, win } = await windowOf("example:chart-from-table"));
      await win.getByRole("button", { name: "Make the chart" }).click();
      const done = await u.done(started, 30_000);
      const shapes = await u.json(`const b = penpot.selection[0];
const all = b ? penpotUtils.findShapes(() => true, b) : [];
return JSON.stringify({ board: b?.name, bars: all.filter(s => /^Bar · /.test(s.name)).length, lines: all.filter(s => s.type === "path" && /^Line · /.test(s.name)).length, slices: all.filter(s => s.type === "path" && /^Slice · /.test(s.name)).length });`);
      await u.json(`for (const s of penpot.selection) s.name = "e2e4 " + s.name; return JSON.stringify(1);`);
      return { ok: done.ok, ...shapes };
    };
    const bars = await chart("Bars");
    const lines = await chart("Lines");
    const donut = await chart("Donut");
    await u.pick("example:chart-from-table");
    await settings.getByLabel("Chart").selectOption("Bars");
    report(
      bars.ok && bars.bars === 12 && lines.lines === 2 && donut.slices === 6 && bars.board === "Chart · Sales, Costs",
      "Chart from a table: 12 bars, 2 lines, a donut of 6 slices",
      { bars, lines, donut },
    );

    // Pictures stored larger than shown: both layers of one picture get a smaller one.
    await u.json(`const w = createWorker(w => {
  w.onrequest = async () => {
    const c = new OffscreenCanvas(2000, 1500), g = c.getContext("2d");
    g.fillStyle = "#3d5afe"; g.fillRect(0, 0, 2000, 1500);
    for (let i = 0; i < 200; i++) { g.fillStyle = "hsl(" + (i * 37 % 360) + " 70% 50%)"; g.fillRect((i * 97) % 2000, (i * 53) % 1500, 40, 40); }
    return new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
  };
});
const bytes = await w.request(1);
w.terminate();
const img = await penpot.uploadMediaData("e2e4 big", bytes, "image/png");
const a = Rectangle({ name: "e2e4 Photo A", x: 9000, y: 2200, width: 200, height: 150, fills: [{ fillOpacity: 1, fillImage: img }] });
const b = Rectangle({ name: "e2e4 Photo B", x: 9220, y: 2200, width: 100, height: 75, fills: [{ fillOpacity: 1, fillImage: img }] });
storage.e4.photos = [a.id, b.id];
penpot.selection = [a, b];
return JSON.stringify(1);`);
    await u.pick("example:images-shrink");
    await settings.getByLabel("Only the selection").check();
    ({ started, win } = await windowOf("example:images-shrink"));
    await win.locator(".row").first().waitFor();
    const large = (await win.locator("body").innerText()).replace(/\n/g, " | ");
    await win.getByRole("button", { name: /^Shrink all/ }).click();
    await win.locator(".top", { hasText: "All done" }).waitFor({ timeout: 30_000 });
    await closeWindow();
    r = await u.done(started, 30_000);
    const shrunk = await u.json(`return JSON.stringify(storage.e4.photos.map(id => { const f = penpot.currentPage.getShapeById(id).fills[0].fillImage; return [f.width, f.height, f.id]; }));`);
    await u.pick("example:images-shrink");
    await settings.getByLabel("Only the selection").uncheck();
    report(
      r.ok && /2000 × 1500/.test(large) && /→ 400 × 300/.test(large) && shrunk.every((s) => s[0] === 400 && s[1] === 300) && shrunk[0][2] === shrunk[1][2],
      "Pictures larger than shown: found, made twice the largest shown size, the same new picture in both layers",
      { large: large.slice(0, 200), shrunk },
    );

    // A contents board: a linked picture of each board, replaced on a second run.
    // Every board of this page is exported: give it time.
    await u.pick("example:contents-board");
    r = await u.done(await u.start(), 420_000);
    r = await u.done(await u.start(), 420_000);
    const contents = await u.json(`const all = penpot.currentPage.root.children.filter(s => s.getPluginData("contents-of") === penpot.currentPage.id);
const boards = penpot.currentPage.root.children.filter(s => s.type === "board" && !s.hidden && !s.getPluginData("contents-of")).length;
const cells = all[0] ? all[0].children.filter(s => s.type === "board") : [];
return JSON.stringify({ count: all.length, boards, cells: cells.length, linked: cells.filter(c => c.interactions[0]?.action.destination?.name === c.name).length,
  pictures: cells.filter(c => penpotUtils.findShapes(s => s.name === "Picture", c)[0]?.fills[0]?.fillImage).length });`);
    report(
      r.ok && contents.count === 1 && contents.cells === contents.boards && contents.linked === contents.cells && contents.pictures === contents.cells,
      "Contents board: a picture of every board, each a link to it; a second run replaces it",
      contents,
    );

    // A font from boards: an OTF with a ring (a hole), a T, text and an icon.
    await u.json(`const X = 9000, Y = 2500;
Board({ name: "O", x: X, y: Y, width: 80, height: 100, fills: [] },
  Ellipse({ x: X + 5, y: Y + 10, width: 70, height: 80, fills: [fill("#000000")] }),
  Ellipse({ x: X + 20, y: Y + 25, width: 40, height: 50, fills: [fill("#000000")] }));
Board({ name: "T", x: X + 100, y: Y, width: 80, height: 100, fills: [] },
  Rectangle({ x: X + 105, y: Y + 10, width: 70, height: 14, fills: [fill("#000000")] }),
  Rectangle({ x: X + 133, y: Y + 10, width: 14, height: 80, fills: [fill("#000000")] }));
Board({ name: "g", x: X + 200, y: Y, width: 80, height: 100, fills: [] }, Text("g", { x: X + 215, y: Y + 10, fontSize: "72" }));
const tri = penpot.createPath(); tri.d = "M" + (X + 310) + "," + (Y + 20) + "L" + (X + 370) + "," + (Y + 50) + "L" + (X + 310) + "," + (Y + 80) + "Z"; tri.fills = [fill("#000000")];
const icon = Board({ name: "arrow-right", x: X + 300, y: Y, width: 80, height: 100, fills: [] });
icon.appendChild(tri);
const glyphs = penpot.currentPage.root.children.filter(s => ["O", "T", "g", "arrow-right"].includes(s.name) && s.y === Y);
for (const g of glyphs) g.setPluginData("e2e4", "glyph");
penpot.selection = glyphs;
return JSON.stringify(glyphs.length);`);
    await page.waitForTimeout(3000);
    await u.pick("example:font-from-boards");
    await settings.getByLabel("Units per em").selectOption("2048");
    const [fontZip, made] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), u.run()]);
    await settings.getByLabel("Units per em").selectOption("1000");
    const fontFiles = unzipSync(new Uint8Array(readFileSync(await fontZip.path())));
    const otf = fontFiles["My Font.otf"];
    // unitsPerEm, from the head table.
    const unitsPerEm = (() => {
      if (!otf) return null;
      const view = new DataView(otf.buffer, otf.byteOffset, otf.byteLength);
      for (let i = 0; i < view.getUint16(4); i++) {
        const at = 12 + 16 * i;
        if (String.fromCharCode(...otf.slice(at, at + 4)) === "head") return view.getUint16(view.getUint32(at + 8) + 18);
      }
      return null;
    })();
    const fontCss = new TextDecoder().decode(fontFiles["My Font.css"] ?? new Uint8Array());
    report(
      made.ok && Object.keys(fontFiles).sort().join() === "My Font.css,My Font.otf,preview.html" && otf && String.fromCharCode(...otf.slice(0, 4)) === "OTTO"
        && /\.my-font-arrow-right::before \{ content: "\\e000"; \}/.test(fontCss) && /4 glyphs/.test(made.output) && unitsPerEm === 2048,
      "Font from boards: a zip with the OTF (2048 units per em here), CSS with a class per icon, and a preview",
      { files: Object.keys(fontFiles), size: otf?.length, unitsPerEm, out: made.output.replace(/\n/g, " | ").slice(0, 160) },
    );

    // And back: the font's glyphs as boards, which make the same font again.
    await u.pick("example:font-to-boards");
    await settings.getByLabel("Characters (empty: all in the font)").fill("");
    const fontStarted = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 30_000 });
    await frame.frameLocator(".sc-window-frame").first().locator("input[type=file]").setInputFiles({ name: "My Font.otf", mimeType: "font/otf", buffer: Buffer.from(otf) });
    const asBoards = await u.done(fontStarted, 60_000);
    const fromFont = await u.json(`return JSON.stringify(penpot.currentPage.root.children.filter(s => s.getPluginData("font-to-boards")).map(b => [b.name, b.children.filter(c => c.name === "glyph").length, penpot.selection.some(s => s.id === b.id)]).sort());`);
    const printed = /Baseline above the bottom = (\d+), Em size = (\d+), Units per em = (\d+)/.exec(asBoards.output);
    await page.waitForTimeout(3000);
    await u.pick("example:font-from-boards");
    await settings.getByLabel("Baseline above the bottom (px)").fill(printed?.[1] ?? "0");
    await settings.getByLabel("Units per em").selectOption(printed?.[3] ?? "1000");
    await settings.getByLabel("Em size (px, 0: the tallest board)").fill(printed?.[2] ?? "0");
    const [againZip, again] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), u.run()]);
    await settings.getByLabel("Baseline above the bottom (px)").fill("0");
    await settings.getByLabel("Units per em").selectOption("1000");
    await settings.getByLabel("Em size (px, 0: the tallest board)").fill("0");
    const againOtf = unzipSync(new Uint8Array(readFileSync(await againZip.path())))["My Font.otf"];
    // Advances and outline boxes of both fonts, read with fontkit in a page.
    const view = await browser.newPage();
    await view.goto("data:text/html,<p>fonts</p>");
    const same = await view.evaluate(async ({ a, b }) => {
      const mod = await import("https://cdn.jsdelivr.net/npm/fontkit@3.0.0/+esm");
      const fontkit = mod.create ? mod : mod.default;
      const fa = fontkit.create(new Uint8Array(a)), fb = fontkit.create(new Uint8Array(b));
      return [..."OTg\ue000"].map((ch) => {
        const ga = fa.glyphForCodePoint(ch.codePointAt(0)), gb = fb.glyphForCodePoint(ch.codePointAt(0));
        const keys = ["minX", "minY", "maxX", "maxY"];
        return [ch, gb.name, Math.max(Math.abs(ga.advanceWidth - gb.advanceWidth), ...keys.map((k) => Math.abs(ga.path.bbox[k] - gb.path.bbox[k])))];
      });
    }, { a: [...otf], b: [...(againOtf ?? [])] }).catch((e) => e.message);
    await view.close();
    report(
      asBoards.ok && JSON.stringify(fromFont) === JSON.stringify([["O", 1, true], ["T", 1, true], ["arrow-right · U+E000", 1, true], ["g", 1, true]])
        && /Units per em = 2048/.test(asBoards.output) && again.ok && Array.isArray(same) && same.every(([, , diff]) => diff <= 1),
      "Font to boards: a board per glyph (an icon keeps its name), selected; with the printed settings they make the same font again",
      { fromFont, same, out: asBoards.output.replace(/\n/g, " | ").slice(0, 200) },
    );

    // A glyph template: boards with locked outline guides that the font leaves out.
    await u.pick("example:glyph-template");
    await settings.getByLabel("Characters").fill("ABo");
    r = await u.run();
    const template = await u.json(`const boards = penpot.currentPage.root.children.filter(s => s.getPluginData("glyph-template") === "board");
const a = boards.find(b => b.name === "A");
if (a) a.appendChild(Rectangle({ name: "stem", x: a.x + 40, y: a.y + 30, width: 30, height: 130, fills: [fill("#000000")] }));
penpot.selection = boards;
return JSON.stringify(boards.map(b => [b.name, b.children.filter(c => c.getPluginData("glyph-template") === "guide").length, b.children.every(c => !c.getPluginData("glyph-template") || (c.blocked && c.fills.length === 0))]).sort());`);
    await u.pick("example:glyph-template");
    await settings.getByLabel("Characters").fill("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,:;!?-'\"()&@");
    await page.waitForTimeout(3000);
    await u.pick("example:font-from-boards");
    const [templateZip, fromTemplate] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), u.run()]);
    report(
      r.ok && JSON.stringify(template) === JSON.stringify([["A", 5, true], ["B", 5, true], ["o", 5, true]]) && /Baseline above the bottom = 40/.test(r.output)
        && fromTemplate.ok && /B: nothing filled/.test(fromTemplate.output) && !/A: nothing filled/.test(fromTemplate.output) && templateZip.suggestedFilename() === "My Font.zip",
      "Glyph template: a board per character with locked outline guides, which a font made from it leaves out",
      { template, out: fromTemplate.output.replace(/\n/g, " | ").slice(0, 160) },
    );

    // Icons for code: SVGs, a sprite and React components; one colour becomes currentColor.
    await u.json(`const heart = penpot.createPath(); heart.d = "M9012 3021 C9005 3015 9002 3011 9002 3007.5 C9002 3005 9004 3003 9006.5 3003 C9008.5 3003 9010.5 3004.5 9012 3006.5 C9013.5 3004.5 9015.5 3003 9017.5 3003 C9020 3003 9022 3005 9022 3007.5 C9022 3011 9019 3015 9012 3021 Z";
heart.fills = [fill("#212529")]; heart.strokes = [];
const h = Board({ name: "e2e4 Heart", x: 9000, y: 3000, width: 24, height: 24, fills: [fill("#ffffff")] }); h.appendChild(heart);
const two = Board({ name: "e2e4 status ok", x: 9040, y: 3000, width: 24, height: 24, fills: [] },
  Ellipse({ x: 9042, y: 3002, width: 20, height: 20, fills: [fill("#2f9e44")] }), Rectangle({ x: 9048, y: 3011, width: 8, height: 2, fills: [fill("#ffffff")] }));
penpot.selection = [h, two];
return JSON.stringify(1);`);
    await page.waitForTimeout(3000);
    await u.pick("example:icons-export");
    const [iconZip, iconRun] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), u.run()]);
    const icons = unzipSync(new Uint8Array(readFileSync(await iconZip.path())));
    const asText = (b) => new TextDecoder().decode(b ?? new Uint8Array());
    const heartSvg = asText(icons["svg/e2e4-heart.svg"]), heartTsx = asText(icons["react/E2e4HeartIcon.tsx"]);
    report(
      iconRun.ok && Object.keys(icons).sort().join() === "preview.html,react/E2e4HeartIcon.tsx,react/E2e4StatusOkIcon.tsx,react/index.ts,sprite.svg,svg/e2e4-heart.svg,svg/e2e4-status-ok.svg"
        && /fill="currentColor"/.test(heartSvg) && !/#fff/i.test(heartSvg) && /#2f9e44/i.test(asText(icons["svg/e2e4-status-ok.svg"]))
        && /export function E2e4HeartIcon/.test(heartTsx) && /fill="none" \{\.\.\.props\}/.test(heartTsx) && /<symbol id="icon-e2e4-heart"/.test(asText(icons["sprite.svg"])),
      "Icons for code: optimised SVGs, a sprite, React components; a one-colour icon uses currentColor",
      { files: Object.keys(icons), heart: heartSvg.slice(0, 160) },
    );

    // App icons and favicons from one board.
    await u.json(`const b = Board({ name: "e2e4 App icon", x: 9000, y: 3100, width: 512, height: 512, fills: [fill("#3d5afe")] },
  Ellipse({ x: 9128, y: 3228, width: 256, height: 256, fills: [fill("#ffffff")] }));
penpot.selection = [b];
return JSON.stringify(1);`);
    await page.waitForTimeout(3000);
    await u.pick("example:app-icons");
    const [appZip, appRun] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), u.run()]);
    const app = unzipSync(new Uint8Array(readFileSync(await appZip.path())));
    const width = (b) => b && new DataView(b.buffer, b.byteOffset).getUint32(16);
    const manifest = JSON.parse(asText(app["site.webmanifest"]) || "{}");
    report(
      appRun.ok && [...app["favicon.ico"].slice(0, 6)].join() === "0,0,1,0,3,0" && width(app["apple-touch-icon.png"]) === 180 && width(app["ios/AppIcon-1024.png"]) === 1024
        && width(app["android/mipmap-xxxhdpi/ic_launcher.png"]) === 192 && manifest.icons?.length === 3 && Object.keys(app).length === 15,
      "App icons: favicon.ico with three sizes, Apple, iOS, PWA and Android PNGs, a manifest and the <link> tags",
      Object.keys(app),
    );

    // Two versions of a board, pixel by pixel.
    await u.json(`const make = (name, x, dx) => Board({ name, x, y: 3700, width: 300, height: 200, fills: [fill("#ffffff")] },
  Rectangle({ name: "Card", x: x + 20, y: 3720, width: 260, height: 60, fills: [fill("#e9ecef")] }),
  Rectangle({ name: "Button", x: x + 20 + dx, y: 3820, width: 120, height: 40, fills: [fill("#3d5afe")] }));
penpot.selection = [make("e2e4 Version 1", 9000, 0), make("e2e4 Version 2", 9340, 30)];
return JSON.stringify(1);`);
    await page.waitForTimeout(3000);
    await u.pick("example:visual-diff");
    r = await u.run();
    const diff = await u.json(`const g = penpot.currentPage.root.children.find(s => s.name === "Diff · e2e4 Version 1 ↔ e2e4 Version 2");
return JSON.stringify(g ? g.children.map(c => c.name).sort() : null);`);
    report(
      r.ok && /4\.00 % of the pixels differ, between x 20–170 and y 120–160/.test(r.output) && diff?.includes("Where it differs"),
      "Compare two layers: the share that differs, where, and a picture with the differences in red",
      { diff, out: r.output.replace(/\n/g, " | ").slice(0, 160) },
    );

    // A style guide board from the library and the tokens.
    await u.json(`const lib = penpot.library.local;
const add = (name, color) => { const c = lib.createColor(); c.name = name; c.path = "e2e4 Guide"; c.color = color; c.opacity = 1; };
add("e2e4 Primary", "#3d5afe"); add("e2e4 Paper", "#ffffff");
const font = penpot.fonts.findByName("Work Sans");
const t = lib.createTypography(); t.name = "e2e4 Heading"; t.fontSize = "32"; t.lineHeight = "1.2";
if (font) t.setFont(font, font.variants.find(v => v.fontWeight === "700") ?? font.variants[0]);
const set = lib.tokens.addSet({ name: "e2e4 Guide", active: true });
set.addToken({ type: "color", name: "e2e4.guide.ink", value: "#212529" });
set.addToken({ type: "spacing", name: "e2e4.guide.gap", value: "24" });
set.addToken({ type: "borderRadius", name: "e2e4.guide.round", value: "12" });
const btn = Board({ name: "e2e4 Guide button", x: 9000, y: 4200, width: 120, height: 40, fills: [fill("#3d5afe")] });
lib.createComponent([btn]);
return JSON.stringify(1);`);
    await page.waitForTimeout(1500);
    // The page holds what every test made by now: each new layer is slow there.
    await u.pick("example:style-guide");
    r = await u.done(await u.start(), 240_000);
    const guideOf = `const g = penpot.currentPage.root.children.filter(s => s.getPluginData("style-guide") === "board");
const kids = g[0] ? [...g[0].children].sort((a, b) => a.y - b.y).map(c => c.name) : null;
const swatches = g[0] ? penpotUtils.findShapes(s => s.name === "swatch", g[0]) : [];
return JSON.stringify({ count: g.length, x: g[0]?.x, y: g[0]?.y, kids, tokenised: swatches.filter(s => s.tokens?.fill).map(s => s.tokens.fill),
  radius: swatches.filter(s => s.tokens?.borderRadiusTopLeft === "e2e4.guide.round").length,
  copies: g[0] ? penpotUtils.findShapes(s => s.name === "e2e4 Guide button" && isComponentCopy(s), g[0]).length : 0,
  texts: g[0] ? penpotUtils.findShapes(s => s.type === "text" && /^(e2e4 Guide|#3D5AFE|e2e4 Heading|e2e4\\.guide\\.gap · 24px)$/.test(s.characters), g[0]).map(s => s.characters).sort() : [] });`;
    const guide = await u.json(guideOf);
    await u.pick("example:style-guide");
    const guideAgain = await u.done(await u.start(), 240_000);
    const kept = await u.json(guideOf);
    const order = guide.kids?.filter((k) => ["header", "Colours", "Colour tokens", "Typography", "Spacing", "Radius", "Components"].includes(k));
    report(
      guide.count === 1 && JSON.stringify(order) === JSON.stringify(["header", "Colours", "Colour tokens", "Typography", "Spacing", "Radius", "Components"])
        && guide.tokenised.includes("e2e4.guide.ink") && guide.radius === 1 && guide.copies === 1
        && ["#3D5AFE", "e2e4 Guide", "e2e4 Heading", "e2e4.guide.gap · 24px"].every((t) => guide.texts.includes(t))
        && r.ok && guideAgain.ok && kept.count === 1 && kept.x === guide.x && kept.y === guide.y,
      "Style guide board: colours by path with hex, colour tokens (the swatch uses the token), typographies, spacing, radii, a copy of each component; a second run replaces it",
      { guide, kept, out: r.output.replace(/\n/g, " | ").slice(0, 300) },
    );

    // A board in every token theme: a picture per theme, then the themes as they were.
    await u.json(`const cat = penpot.library.local.tokens;
const light = cat.addSet({ name: "e2e4 Light" }), dark = cat.addSet({ name: "e2e4 Dark" });
light.addToken({ type: "color", name: "e2e4.card.bg", value: "#ffffff" });
dark.addToken({ type: "color", name: "e2e4.card.bg", value: "#1a1b1e" });
const tl = cat.addTheme({ group: "e2e4 Mode", name: "Light" }); tl.addSet(light);
const td = cat.addTheme({ group: "e2e4 Mode", name: "Dark" }); td.addSet(dark);
tl.toggleActive();
return JSON.stringify(1);`);
    await page.waitForTimeout(1500);
    await u.json(`const bg = penpot.library.local.tokens.sets.flatMap(s => s.tokens).find(t => t.name === "e2e4.card.bg");
const card = Board({ name: "e2e4 Theme card", x: 9000, y: 4400, width: 200, height: 120, fills: [fill("#cccccc")] }, Text("Hi", { x: 9020, y: 4420, fontSize: "24" }));
card.applyToken(bg, ["fill"]);
penpot.selection = [card];
return JSON.stringify(1);`);
    await page.waitForTimeout(3000);
    await u.pick("example:theme-previews");
    const themesStarted = await u.start();
    r = await u.done(themesStarted, 180_000);
    const themed = await u.json(`const cat = penpot.library.local.tokens;
const g = penpot.currentPage.root.children.find(s => s.name === "Themes · e2e4 Theme card");
const pics = g ? g.children.filter(c => c.type === "rectangle").sort((a, b) => a.x - b.x) : [];
const w = createWorker(w => { w.onrequest = async ({ data }) => { const bm = await createImageBitmap(new Blob([data])); const c = new OffscreenCanvas(bm.width, bm.height).getContext("2d"); c.drawImage(bm, 0, 0); return [...c.getImageData(4, 4, 1, 1).data].slice(0, 3); }; });
const pixels = [];
for (const p of pics) {
  let png; for (let i = 0; i < 5 && !png; i++) { try { png = await p.export({ type: "png" }); } catch { await sleep(1500); } }
  pixels.push([p.name, await w.request(png)]);
}
w.terminate();
const card = penpot.currentPage.root.children.find(s => s.name === "e2e4 Theme card");
return JSON.stringify({ themes: cat.themes.filter(t => t.group === "e2e4 Mode").map(t => [t.name, t.active]), pixels, fill: card?.fills[0]?.fillColor });`);
    const near = (p, rgb) => Array.isArray(p) && p.every((v, i) => Math.abs(v - rgb[i]) <= 6);
    report(
      r.ok && themed.pixels.length === 2 && themed.pixels[0][0] === "Light" && near(themed.pixels[0][1], [255, 255, 255]) && near(themed.pixels[1][1], [26, 27, 30])
        && JSON.stringify(themed.themes) === JSON.stringify([["Light", true], ["Dark", false]]) && themed.fill === "#ffffff",
      "A board in every theme: a picture per theme in its colours, labelled; the theme switched back",
      { themed, out: r.output.replace(/\n/g, " | ").slice(0, 160) },
    );

    // --- code, clean-up, typographies, font pairs, a mockup, HTML in, a flow map ---
    const scWin = () => frame.frameLocator(".sc-window-frame").first();
    const closeScWin = () => frame.locator(".sc-window").first().getByRole("button", { name: "Close window" }).click();

    // A board as HTML, CSS and React.
    await u.json(`const card = Board({ name: "e2e4 Sign-in card", x: 9000, y: 5000, width: 320, height: 200, fills: [fill("#ffffff")] });
card.borderRadius = 12;
const l = card.addFlexLayout(); l.dir = "column"; l.rowGap = 12; l.topPadding = 24; l.leftPadding = 24;
l.appendChild(Text("Hello there", { fontSize: "24", fontWeight: "700" }));
const b = Rectangle({ name: "Button", width: 120, height: 40, fills: [fill("#3d5afe")] }); b.borderRadius = 8; l.appendChild(b);
penpot.selection = [card];
return JSON.stringify(1);`);
    await page.waitForTimeout(1500);
    await u.pick("example:board-to-code");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 30_000 });
    await scWin().locator("iframe[title=Preview]").waitFor();
    const previewDoc = await scWin().locator("iframe[title=Preview]").getAttribute("srcdoc");
    await scWin().getByRole("tab", { name: "HTML" }).click();
    const codeHtml = await scWin().locator("pre").innerText();
    await scWin().getByRole("tab", { name: "React" }).click();
    const codeReact = await scWin().locator("pre").innerText();
    const [codeZip] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), scWin().getByRole("button", { name: "Download zip" }).click()]);
    const codeFiles = unzipSync(new Uint8Array(readFileSync(await codeZip.path())));
    await closeScWin();
    r = await u.done(started, 30_000);
    report(
      r.ok && /Hello there/.test(previewDoc) && /Hello there/.test(codeHtml) && (codeHtml.match(/button-/g) ?? []).length === 1 && /export function E2e4SignInCard\(\)/.test(codeReact)
        && Object.keys(codeFiles).sort().join() === "E2e4SignInCard.jsx,index.html,styles.css" && /className=/.test(new TextDecoder().decode(codeFiles["E2e4SignInCard.jsx"])),
      "Board to code: a live preview, the HTML once, a React component, and all three in a zip",
      { files: Object.keys(codeFiles), html: codeHtml.slice(0, 120) },
    );

    // Layer clean-up, on the selection.
    await u.json(`const X = 9000, Y = 5400;
const single = Group(Rectangle({ name: "e2e4 alone", x: X, y: Y, width: 40, height: 40, fills: [fill("#3d5afe")] })); single.name = "e2e4 one-layer group";
const empty = Board({ name: "e2e4 empty board", x: X + 60, y: Y, width: 40, height: 40, fills: [] });
const masked = Group(Rectangle({ name: "e2e4 big mask", x: X + 120, y: Y, width: 100, height: 100, fills: [fill("#000000")] }), Ellipse({ name: "e2e4 dot", x: X + 140, y: Y + 20, width: 30, height: 30, fills: [fill("#e03131")] }));
masked.name = "e2e4 masked"; masked.makeMask();
const none = Rectangle({ name: "e2e4 nothing to draw", x: X + 240, y: Y, width: 40, height: 40, fills: [], strokes: [] });
const hid = Rectangle({ name: "e2e4 hidden one", x: X + 300, y: Y, width: 40, height: 40, fills: [fill("#2f9e44")] }); hid.hidden = true;
const clip = Board({ name: "e2e4 clipping board", x: X, y: Y + 200, width: 100, height: 100, fills: [fill("#f1f3f5")] });
clip.appendChild(Rectangle({ name: "e2e4 keep me", x: X + 10, y: Y + 210, width: 30, height: 30, fills: [fill("#212529")] }));
const far = Rectangle({ name: "e2e4 far away", x: X + 10, y: Y + 210, width: 30, height: 30, fills: [fill("#f59f00")] });
clip.appendChild(far); far.x = X + 300;
penpot.selection = [single, empty, masked, none, hid, clip];
return JSON.stringify(penpot.selection.length);`);
    await page.waitForTimeout(1000);
    await u.pick("example:layer-cleanup");
    await settings.getByLabel("Where").selectOption("The selection");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 30_000 });
    await scWin().locator(".row").first().waitFor();
    const cleanList = (await scWin().locator("body").innerText()).replace(/\n/g, " | ");
    await scWin().getByRole("button", { name: /^Clean up \d/ }).click();
    await scWin().locator(".bottom span", { hasText: /ungrouped|deleted|removed/ }).waitFor({ timeout: 15_000 });
    await closeScWin();
    r = await u.done(started, 30_000);
    await settings.getByLabel("Where").selectOption("This page");
    const cleaned = await u.json(`const names = penpotUtils.findShapes(() => true, penpot.currentPage.root).map(s => s.name);
return JSON.stringify(["alone", "one-layer group", "empty board", "big mask", "dot", "masked", "nothing to draw", "hidden one", "keep me", "far away"].map(n => [n, names.includes("e2e4 " + n)]));`);
    report(
      r.ok && JSON.stringify(cleaned) === JSON.stringify([["alone", true], ["one-layer group", false], ["empty board", false], ["big mask", false], ["dot", true], ["masked", true], ["nothing to draw", false], ["hidden one", true], ["keep me", true], ["far away", false]])
        && /Hidden layers \(1\)/i.test(cleanList),
      "Clean up layers: ungroups a single layer, deletes empty and unseen ones, drops a mask that cuts nothing; hidden ones stay",
      { cleaned, list: cleanList.slice(0, 200) },
    );

    // Typographies from the text styles of the selected texts.
    await u.json(`const X = 9000, Y = 5800;
const t = (chars, y, size, weight) => { const x = Text(chars, { name: "e2e4 typo " + chars, x: X, y: Y + y, fontSize: String(size), fontWeight: weight }); x.setPluginData("e2e4", "typo"); return x; };
penpot.selection = [t("Big welcome heading", 0, 32, "700"), t("Body text number one, quite long", 60, 16, "400"), t("Body text number two, also long", 90, 16, "400"),
  t("Body text three", 120, 16, "400"), t("A bold body line", 150, 16, "700"), t("tiny caption", 180, 12, "400")];
return JSON.stringify(1);`);
    await page.waitForTimeout(1000);
    await u.pick("example:typography-infer");
    await settings.getByLabel("Where").selectOption("The selection");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 30_000 });
    await scWin().locator(".row").first().waitFor();
    const typoNames = await scWin().locator(".row input[type=text]").evaluateAll((els) => els.map((e) => e.value));
    await scWin().getByRole("button", { name: "Create and apply" }).click();
    await scWin().locator(".bottom span", { hasText: "new typographies" }).waitFor({ timeout: 15_000 });
    const typoDone = await scWin().locator(".bottom span").innerText();
    await closeScWin();
    r = await u.done(started, 30_000);
    await settings.getByLabel("Where").selectOption("This page");
    report(
      r.ok && JSON.stringify(typoNames) === JSON.stringify(["Heading 1", "Body", "Body Bold", "Small"]) && /new typographies in "Text", applied to 6 texts/.test(typoDone),
      "Typographies from the text styles in use: Heading 1, Body, Body Bold, Small; made and applied",
      { typoNames, typoDone },
    );

    // Font pairs: a heading font and a text font, applied to the selection.
    await u.json(`const texts = penpotUtils.findShapes(s => s.getPluginData("e2e4") === "typo", penpot.currentPage.root);
penpot.selection = texts.filter(t => ["Big welcome heading", "Body text number one, quite long"].includes(t.characters));
return JSON.stringify(penpot.selection.length);`);
    await u.pick("example:font-pairs");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 30_000 });
    await scWin().locator(".pair").nth(1).waitFor();
    const pairCount = await scWin().locator(".pair").count();
    const pairLabel = await scWin().locator(".pair").nth(1).locator("small").innerText();
    await scWin().locator(".pair").nth(1).click();
    await scWin().getByRole("button", { name: "Apply to selection" }).click();
    await scWin().locator(".bottom span", { hasText: "headings in" }).waitFor({ timeout: 15_000 });
    await closeScWin();
    r = await u.done(started, 30_000);
    const paired = await u.json(`const texts = penpotUtils.findShapes(s => s.getPluginData("e2e4") === "typo", penpot.currentPage.root);
const f = c => texts.find(t => t.characters === c);
return JSON.stringify([f("Big welcome heading").fontFamily, f("Big welcome heading").fontWeight, f("Body text number one, quite long").fontFamily]);`);
    const [pairA, pairB] = pairLabel.split(" + ");
    report(
      r.ok && pairCount >= 5 && JSON.stringify(paired) === JSON.stringify([pairA, "700", pairB]),
      "Font pairs: a list of pairs; the heading gets the heading font in bold, the text the text font",
      { pairCount, pairLabel, paired },
    );

    // A board in a phone, as a picture.
    await u.json(`const b = Board({ name: "e2e4 Phone screen", x: 9000, y: 6200, width: 375, height: 812, fills: [fill("#e7f5ff")] },
  Rectangle({ name: "Hero", x: 9000, y: 6200, width: 375, height: 300, fills: [fill("#3d5afe")] }));
penpot.selection = [b];
return JSON.stringify(1);`);
    await page.waitForTimeout(2500);
    await u.pick("example:device-mockup");
    const [mockupPng, mockupRun] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), u.done(await u.start(), 120_000)]);
    const mockupBytes = readFileSync(await mockupPng.path());
    // (The examples loop left one for its own board.)
    const mockup = await u.json(`return JSON.stringify(penpot.currentPage.root.children.filter(s => s.getPluginData("mockup-of") && s.name.includes("e2e4")).map(s => [s.name, s.width, s.height, !!s.fills[0]?.fillImage]));`);
    report(
      mockupRun.ok && [mockupBytes.readUInt32BE(16), mockupBytes.readUInt32BE(20)].join() === "1600,1200" && JSON.stringify(mockup) === JSON.stringify([["Mockup · e2e4 Phone screen", 800, 600, true]]),
      "Mockup: a narrow board in a phone, a 1600 × 1200 PNG saved and placed next to it at half size",
      { mockup, out: mockupRun.output.replace(/\n/g, " | ").slice(0, 120) },
    );

    // HTML into layers: the sample card.
    await u.pick("example:html-import");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 30_000 });
    await scWin().getByRole("button", { name: "Import" }).click();
    r = await u.done(started, 120_000);
    const imported = await u.json(`const root = penpot.currentPage.root.children.find(s => s.name === "HTML");
const card = root && penpotUtils.findShapes(s => s.name === "div.card", root)[0];
const texts = root ? penpotUtils.findShapes(s => s.type === "text", root) : [];
const p = texts.find(t => t.characters.startsWith("Paste"));
const at = p ? p.characters.indexOf("bold") : -1;
if (root) root.setPluginData("e2e4", "html");
return JSON.stringify({ card: card && [card.flex?.dir, card.flex?.rowGap, card.borderRadiusTopLeft, card.shadows?.length], texts: texts.map(t => t.characters), bold: p && at >= 0 ? p.getRange(at, at + 4).fontWeight : null,
  tag: root ? penpotUtils.findShapes(s => s.name === "span.tag", root)[0]?.fills[0]?.fillColorGradient?.stops?.length ?? 0 : 0 });`);
    report(
      r.ok && JSON.stringify(imported.card) === JSON.stringify(["column", 12, 16, 1]) && imported.texts.includes("Hello from HTML") && imported.texts.includes("Get started") && imported.bold === "700" && imported.tag === 2,
      "HTML into layers: a flex card with its gap, radius and shadow, a gradient, texts with a bold word",
      imported,
    );

    // The prototype as a map, on a page of its own (then back, and the page goes).
    const flowPage = await u.json(`const X = 9000, Y = 7200;
const mk = (name, i, colour) => Board({ name, x: X + i * 420, y: Y, width: 375, height: 667, fills: [fill(colour)] }, Text(name, { x: X + i * 420 + 24, y: Y + 40, fontSize: "28" }));
const a = mk("e2e4 Home", 0, "#e7f5ff"), b = mk("e2e4 Details", 1, "#fff4e6"), c = mk("e2e4 Checkout", 2, "#ebfbee");
const btn = Rectangle({ name: "Buy", x: X + 24, y: Y + 500, width: 200, height: 48, fills: [fill("#3d5afe")] }); a.appendChild(btn);
btn.addInteraction("click", { type: "navigate-to", destination: b });
b.addInteraction("after-delay", { type: "navigate-to", destination: c }, 2000);
const back = Rectangle({ name: "Back home", x: X + 864, y: Y + 500, width: 200, height: 48, fills: [fill("#212529")] }); c.appendChild(back);
back.addInteraction("click", { type: "navigate-to", destination: a });
a.addInteraction("mouse-enter", { type: "open-overlay", destination: c });
return JSON.stringify(penpot.currentPage.name);`);
    await page.waitForTimeout(3000);
    await u.pick("example:flow-map");
    r = await u.done(await u.start(), 240_000);
    const flow = await u.json(`const g = penpot.currentPage.root.children.find(s => s.getPluginData("flow-map"));
const kids = g ? g.children : [];
const result = { page: penpot.currentPage.name, pictures: kids.filter(c => c.type === "rectangle").map(c => c.name).filter(n => n.startsWith("e2e4 ")).sort(),
  arrows: kids.filter(c => c.type === "path").map(c => c.name).filter(n => n.startsWith("e2e4 ")).sort(), labels: kids.filter(c => c.type === "text" && c.name.startsWith("link · e2e4")).map(c => c.characters).sort() };
const map = penpot.currentPage;
await penpot.openPage(penpot.currentFile.pages.find(p => p.name === ${JSON.stringify(flowPage)}));
for (let i = 0; i < 40 && penpot.currentPage.id === map.id; i++) await sleep(100);
map.remove();
return JSON.stringify(result);`);
    report(
      // Boards of earlier tests with links come along; these three must be there.
      r.ok && flow.page === `Flow map · ${flowPage}` && ["e2e4 Checkout", "e2e4 Details", "e2e4 Home"].every((n) => flow.pictures.includes(n))
        && ["e2e4 Checkout → e2e4 Home", "e2e4 Details → e2e4 Checkout", "e2e4 Home → e2e4 Checkout", "e2e4 Home → e2e4 Details"].every((n) => flow.arrows.includes(n))
        && ["Click · Buy", "After 2000 ms", "Click · Back home", "Hover"].every((l) => flow.labels.includes(l)),
      "Flow map: a page with a picture per board and a labelled arrow per link (dashed for an overlay)",
      { flow, out: r.output.replace(/\n/g, " | ").slice(0, 160) },
    );

    // --- a colour scale, colours replaced, a style pasted, DESIGN.md -------------------
    await u.pick("example:colour-scale");
    await settings.getByLabel("Name").fill("e2e4 sea");
    await settings.getByLabel("Token set").fill("e2e4 Scale");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 30_000 });
    await scWin().locator(".row").first().waitFor();
    const scaleHexes = await scWin().locator(".row code").allInnerTexts();
    await scWin().getByRole("button", { name: "Create" }).click();
    await scWin().locator(".bottom span", { hasText: "Made" }).waitFor({ timeout: 15_000 });
    await closeScWin();
    r = await u.done(started, 30_000);
    await settings.getByLabel("Name").fill("blue");
    await settings.getByLabel("Token set").fill("Colours");
    const scaleMade = await u.json(`const lib = penpot.library.local;
return JSON.stringify([lib.colors.filter(c => c.path === "e2e4-sea").length, lib.tokens.sets.find(s => s.name === "e2e4 Scale")?.tokens.filter(t => /^color\\.e2e4-sea\\.\\d+$/.test(t.name)).length ?? 0]);`);
    report(
      r.ok && scaleHexes.length === 11 && scaleHexes.includes("#3d5afe") && JSON.stringify(scaleMade) === "[11,11]",
      "Colour scale: 11 steps (the colour itself among them) as library colours and tokens",
      { scaleHexes, scaleMade },
    );

    // Replace colours in the selection: one to a library colour (linked), one to a new hex.
    await u.json(`const lib = penpot.library.local;
const blue = lib.createColor(); blue.path = "e2e4 Replace"; blue.name = "e2e4 Blue"; blue.color = "#3d5afe"; blue.opacity = 1;
const X = 9000, Y = 8200;
const a = Rectangle({ name: "e2e4 red fill", x: X, y: Y, width: 40, height: 40, fills: [fill("#ff0000", 0.5)] });
const b = Rectangle({ name: "e2e4 red stroke", x: X + 50, y: Y, width: 40, height: 40, fills: [fill("#ffffff")] }); b.strokes = [stroke("#ff0000", 2)];
const c = Rectangle({ name: "e2e4 red shadow", x: X + 100, y: Y, width: 40, height: 40, fills: [fill("#ffffff")] });
c.shadows = [{ style: "drop-shadow", offsetX: 0, offsetY: 4, blur: 8, spread: 0, color: { color: "#ff0000", opacity: 0.3 }, hidden: false }];
const t = Text("Hello red world", { name: "e2e4 red words", x: X, y: Y + 60, fontSize: "20" }); t.fills = [fill("#212529")]; t.getRange(6, 9).fills = [fill("#ff0000")];
const g = Rectangle({ name: "e2e4 green fill", x: X + 150, y: Y, width: 40, height: 40, fills: [fill("#00ff00")] });
penpot.selection = [a, b, c, t, g];
return JSON.stringify(1);`);
    await page.waitForTimeout(1000);
    await u.pick("example:colour-replace");
    await settings.getByLabel("Where").selectOption("The selection");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 30_000 });
    await scWin().locator(".row").first().waitFor();
    await scWin().getByRole("combobox", { name: "Library colour for #ff0000" }).selectOption({ label: "→ e2e4 Replace / e2e4 Blue (#3d5afe)" });
    await scWin().getByRole("textbox", { name: "New colour for #00ff00", exact: true }).fill("#123456");
    await scWin().getByRole("button", { name: /^Replace 2$/ }).click();
    await scWin().locator(".bottom span", { hasText: "replaced" }).waitFor({ timeout: 15_000 });
    await closeScWin();
    r = await u.done(started, 30_000);
    await settings.getByLabel("Where").selectOption("This page");
    const replaced = await u.json(`const get = n => penpotUtils.findShapes(s => s.name === n, penpot.currentPage.root)[0];
const blue = penpot.library.local.colors.find(c => c.name === "e2e4 Blue");
const t = get("e2e4 red words");
return JSON.stringify([get("e2e4 red fill").fills[0].fillColor, get("e2e4 red fill").fills[0].fillColorRefId === blue.id, get("e2e4 red fill").fills[0].fillOpacity,
  get("e2e4 red stroke").strokes[0].strokeColor, get("e2e4 red shadow").shadows[0].color.color, t.getRange(6, 9).fills[0]?.fillColor, t.getRange(0, 5).fills[0]?.fillColor, get("e2e4 green fill").fills[0].fillColor]);`);
    report(
      r.ok && JSON.stringify(replaced) === JSON.stringify(["#3d5afe", true, 0.5, "#3d5afe", "#3d5afe", "#3d5afe", "#212529", "#123456"]),
      "Replace colours: fills linked to a library colour (opacity kept), strokes, shadows and coloured words; another to a new hex",
      replaced,
    );

    // Paste a style: the first selected layer's onto the others, then onto one more alone.
    await u.json(`const set = penpot.library.local.tokens.addSet({ name: "e2e4 Paste", active: true });
const tok = set.addToken({ type: "color", name: "e2e4.paste.accent", value: "#e03131" });
const X = 9000, Y = 8400;
const src = Rectangle({ name: "e2e4 style source", x: X, y: Y, width: 80, height: 60, fills: [fill("#cccccc")] });
src.strokes = [stroke("#212529", 2)]; src.borderRadius = 12; src.opacity = 0.8;
src.shadows = [{ style: "drop-shadow", offsetX: 0, offsetY: 4, blur: 12, spread: 0, color: { color: "#000000", opacity: 0.2 }, hidden: false }];
tok.applyToShapes([src], ["fill"]);
const a = Rectangle({ name: "e2e4 style rect", x: X + 100, y: Y, width: 40, height: 40, fills: [fill("#ffffff")] });
const b = Board({ name: "e2e4 style board", x: X + 160, y: Y, width: 40, height: 40, fills: [fill("#ffffff")] });
Rectangle({ name: "e2e4 style later", x: X + 220, y: Y, width: 40, height: 40, fills: [fill("#ffffff")] });
penpot.selection = [src, a, b];
return JSON.stringify(1);`);
    await page.waitForTimeout(1500);
    await u.pick("example:paste-style");
    r = await u.run();
    await u.json(`penpot.selection = penpotUtils.findShapes(s => s.name === "e2e4 style later", penpot.currentPage.root); return JSON.stringify(1);`);
    await u.pick("example:paste-style");
    const pastedAlone = await u.run();
    const pasted = await u.json(`const get = n => penpotUtils.findShapes(s => s.name === n, penpot.currentPage.root)[0];
return JSON.stringify(["e2e4 style rect", "e2e4 style board", "e2e4 style later"].map(n => { const s = get(n); return [s.fills[0]?.fillColor, s.tokens?.fill ?? null, s.strokes[0]?.strokeWidth, s.borderRadiusTopLeft, s.shadows.length, s.opacity]; }));`);
    report(
      r.ok && pastedAlone.ok && /The style of \\?"e2e4 style source\\?" \(fill, stroke, corners, shadows, opacity\) on 2 layers/.test(r.output)
        && pasted.every((x) => JSON.stringify(x) === JSON.stringify(["#e03131", "e2e4.paste.accent", 2, 12, 1, 0.8])),
      "Paste a style: fill with its token, stroke, corners, shadow and opacity onto the others; kept for one more layer",
      { pasted, out: r.output.replace(/\n/g, " | ").slice(0, 160) },
    );

    // DESIGN.md of this file.
    await u.pick("example:design-md");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 180_000 });
    await scWin().locator("pre").waitFor();
    const designShown = await scWin().locator("pre").innerText();
    const [designDl] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), scWin().getByRole("button", { name: "Save DESIGN.md" }).click()]);
    const designSaved = readFileSync(await designDl.path(), "utf8");
    await closeScWin();
    r = await u.done(started, 30_000);
    report(
      r.ok && designDl.suggestedFilename() === "DESIGN.md" && designSaved === designShown && /^---\nname: /.test(designSaved) && /\ncolors:\n/.test(designSaved)
        && /e2e4-replace-e2e4-blue: "#3d5afe"/.test(designSaved) && /## Colours\n\n\| Name \| Value \| Token \| Used \|/.test(designSaved) && /## Components\n/.test(designSaved),
      "DESIGN.md: front matter and tables from the library, the tokens and the pages, saved as shown",
      designSaved.slice(0, 200),
    );

    // --- icons on keylines, text on a circle, shapes, backgrounds, print effects, an
    // --- isometric picture, Markdown, sticky notes, safe areas -----------------------
    const setting = async (label, value) => {
      const exact = settings.getByLabel(label, { exact: true });
      const field = (await exact.count()) ? exact : settings.getByLabel(label).first();
      if (typeof value === "boolean") await field.setChecked(value);
      else if ((await field.evaluate((e) => e.tagName)) === "SELECT") await field.selectOption(value);
      else await field.fill(String(value));
    };
    await u.pick("example:icon-grid");
    await setting("Icon names", "e2e4 a, e2e4 b");
    r = await u.run();
    await setting("Icon names", "home, search, settings, user, heart, star, bell, mail");
    const iconGrid = await u.json(`return JSON.stringify(penpot.currentPage.root.children.filter(s => /^e2e4 [ab]/.test(s.name) && s.getPluginData("icon-grid")).map(s => [s.name, s.blocked, s.children.length, s.guides?.length ?? 0]).sort((a, b) => a[0] < b[0] ? -1 : 1));`);
    report(
      r.ok && JSON.stringify(iconGrid) === JSON.stringify([["e2e4 a", false, 0, 0], ["e2e4 a · keylines", true, 7, 1], ["e2e4 b", false, 0, 0], ["e2e4 b · keylines", true, 7, 1]]),
      "Icon grid: an empty board per name on locked keylines with a pixel grid",
      iconGrid,
    );

    await u.json(`viewport.center = { x: 9000, y: 9000 }; return JSON.stringify(1);`);
    await u.pick("example:text-on-circle");
    await setting("Text (when no text is selected)", "E2E4 RING · ");
    r = await u.done(await u.start(), 120_000);
    await setting("Text (when no text is selected)", "SCRIPT CONSOLE · MADE IN PENPOT · ");
    const ring = await u.json(`const g = penpot.currentPage.root.children.find(s => s.name === "Text on a circle · E2E4 RING ·");
if (g) g.setPluginData("e2e4", "ring");
return JSON.stringify(g ? [g.children.length, Math.round(g.width / 10), Math.round(g.height / 10)] : null);`);
    report(r.ok && ring?.[0] === 9 && Math.abs(ring[1] - ring[2]) <= 1, "Text on a circle: a path per letter, round", { ring, out: r.output.replace(/\n/g, " | ").slice(0, 120) });

    await u.json(`penpot.selection = [Rectangle({ name: "e2e4 shape box", x: 9000, y: 9400, width: 160, height: 120, fills: [fill("#e03131")] })]; return JSON.stringify(1);`);
    await u.pick("example:shape-generator");
    r = await u.run();
    const squircle = await u.json(`const s = penpotUtils.findShapes(x => x.name === "e2e4 shape box", penpot.currentPage.root)[0]; return JSON.stringify([s?.type, Math.round(s?.width), Math.round(s?.height), s?.fills[0]?.fillColor]);`);
    report(r.ok && JSON.stringify(squircle) === JSON.stringify(["path", 160, 120, "#e03131"]), "Shapes: a squircle takes a rectangle's place, size and fill", squircle);

    await u.json(`penpot.selection = [Board({ name: "e2e4 bg board", x: 9000, y: 9600, width: 400, height: 240, fills: [fill("#ffffff")] })]; return JSON.stringify(1);`);
    await u.pick("example:backgrounds");
    r = await u.done(await u.start(), 120_000);
    const background = await u.json(`const b = penpot.currentPage.root.children.find(s => s.name === "e2e4 bg board"); return JSON.stringify(b.children.map(c => [c.name, !!c.fills[0]?.fillImage, Math.round(c.width)]));`);
    report(r.ok && JSON.stringify(background) === JSON.stringify([["Mesh gradient", true, 400]]), "Backgrounds: a mesh gradient as the board's backmost layer", background);

    await u.json(`penpot.selection = [Board({ name: "e2e4 photo", x: 9500, y: 9600, width: 160, height: 100, fills: [fill("#868e96")] }, Ellipse({ x: 9540, y: 9610, width: 80, height: 80, fills: [fill("#212529")] }))]; return JSON.stringify(1);`);
    await page.waitForTimeout(2500);
    await u.pick("example:image-effects");
    r = await u.done(await u.start(), 120_000);
    const halftone = await u.json(`const h = penpot.currentPage.root.children.find(s => s.name === "e2e4 photo (halftone)"); return JSON.stringify(h ? [h.type, !!h.fills[0]?.fillImage] : null);`);
    report(r.ok && JSON.stringify(halftone) === JSON.stringify(["rectangle", true]), "Print effects: a halftone picture next to the layer", halftone);

    await u.json(`penpot.selection = [Board({ name: "e2e4 iso one", x: 10000, y: 9600, width: 200, height: 400, fills: [fill("#3d5afe")] }), Board({ name: "e2e4 iso two", x: 10250, y: 9600, width: 200, height: 400, fills: [fill("#f59f00")] })]; return JSON.stringify(1);`);
    await page.waitForTimeout(2500);
    await u.pick("example:isometric");
    const [isoDl, isoRun] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), u.done(await u.start(), 120_000)]);
    const isoPng = readFileSync(await isoDl.path());
    report(isoRun.ok && [isoPng.readUInt32BE(16), isoPng.readUInt32BE(20)].join() === "1920,1080", "Isometric: two boards as a 1920 × 1080 picture, saved", isoRun.output.replace(/\n/g, " | ").slice(0, 120));

    await u.pick("example:markdown-import");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 30_000 });
    await scWin().locator("textarea").fill("# e2e4 Notes\n\nSome **bold** words.\n\n- one\n- two\n\n> A quote");
    await scWin().getByRole("button", { name: "Make layers" }).click();
    r = await u.done(started, 60_000);
    const markdown = await u.json(`const b = penpot.currentPage.root.children.find(s => s.name === "Markdown · e2e4 Notes");
const kids = b ? [...b.children].sort((a, c) => a.y - c.y) : [];
const p = kids.find(k => k.type === "text" && k.characters.startsWith("Some"));
return JSON.stringify({ kinds: kids.map(k => k.type === "text" ? "text" : k.name), bold: p ? p.getRange(5, 9).fontWeight : null, list: kids.find(k => k.type === "text" && k.characters.startsWith("•"))?.characters ?? null });`);
    report(
      r.ok && JSON.stringify(markdown.kinds) === JSON.stringify(["text", "text", "text", "quote"]) && markdown.bold === "700" && markdown.list === "•  one\n•  two",
      "Markdown: a heading, a paragraph with a bold word, a list and a quote as text layers",
      markdown,
    );

    await u.pick("example:sticky-notes");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 30_000 });
    await scWin().locator("textarea").fill("# e2e4 Column\nFirst note #tag\nSecond note #tag\nThird note");
    await scWin().getByRole("button", { name: "Make notes" }).click();
    r = await u.done(started, 60_000);
    const stickies = await u.json(`const g = penpot.currentPage.root.children.find(s => s.name === "Sticky notes · 3");
if (g) g.setPluginData("e2e4", "notes");
const notes = g ? g.children.filter(c => c.type === "board").sort((a, b) => a.y - b.y || a.x - b.x) : [];
return JSON.stringify(notes.map(n => n.fills[0]?.fillColor));`);
    report(r.ok && stickies.length === 3 && stickies[0] === stickies[1] && stickies[2] !== stickies[0], "Sticky notes: a note a line; the same tag, the same colour", stickies);

    await u.json(`penpot.selection = [Board({ name: "e2e4 iPhone", x: 10600, y: 9600, width: 393, height: 852, fills: [fill("#ffffff")] })]; return JSON.stringify(1);`);
    await u.pick("example:safe-areas");
    r = await u.run();
    const safe = await u.json(`const b = penpot.currentPage.root.children.find(s => s.name === "e2e4 iPhone"); const g = b.children.find(c => c.getPluginData("safe-areas"));
return JSON.stringify(g ? [g.getPluginData("safe-areas"), g.blocked, g.children.some(c => c.name === "Dynamic Island"), g.children.some(c => c.name === "home indicator")] : null);`);
    report(r.ok && JSON.stringify(safe) === JSON.stringify(["island", true, true, true]), "Safe areas: a locked group with the Dynamic Island and the home indicator", safe);

    // --- AI in the browser: a translation, a depth map (each loads its model) ----------
    await u.json(`penpot.selection = [Board({ name: "e2e4 Hello", x: 11200, y: 9600, width: 300, height: 140, fills: [fill("#ffffff")] },
  Text("Welcome back", { name: "title", x: 11220, y: 9620, fontSize: "24" }), Text("12,99 €", { name: "price", x: 11220, y: 9680, fontSize: "16" }))]; return JSON.stringify(1);`);
    await page.waitForTimeout(1000);
    await u.pick("example:translate-local");
    r = await u.done(await u.start(), 600_000);
    const translatedTexts = await u.json(`const c = penpot.currentPage.root.children.find(s => s.name === "e2e4 Hello · de");
return JSON.stringify(c ? penpotUtils.findShapes(s => s.type === "text", c).map(t => [t.name, t.characters]).sort() : null);`);
    report(
      r.ok && translatedTexts?.find((t) => t[0] === "title")?.[1] !== "Welcome back" && translatedTexts?.find((t) => t[0] === "price")?.[1] === "12,99 €",
      "Translate in the browser: a German copy of the board, the price left alone",
      { translatedTexts, out: r.output.replace(/\n/g, " | ").slice(-160) },
    );
    await u.json(`penpot.selection = [Board({ name: "e2e4 depth photo", x: 11600, y: 9600, width: 240, height: 160, fills: [{ fillOpacity: 1, fillColorGradient: { type: "linear", startX: 0, startY: 0, endX: 0, endY: 1, width: 1, stops: [{ color: "#a5d8ff", offset: 0 }, { color: "#2b8a3e", offset: 1 }] } }] },
  Ellipse({ x: 11680, y: 9650, width: 80, height: 100, fills: [fill("#e8590c")] }))]; return JSON.stringify(1);`);
    await page.waitForTimeout(2500);
    await u.pick("example:depth-blur");
    await setting("Effect", "Depth map");
    r = await u.done(await u.start(), 600_000);
    await setting("Effect", "Blur the background");
    const depthMap = await u.json(`const d = penpot.currentPage.root.children.find(s => s.name === "e2e4 depth photo (depth)"); return JSON.stringify(d ? [Math.round(d.width), !!d.fills[0]?.fillImage] : null);`);
    report(r.ok && JSON.stringify(depthMap) === "[240,true]", "Depth in the browser: the depth map as a picture next to the layer", { depthMap, out: r.output.replace(/\n/g, " | ").slice(-160) });

    // --- a calendar, a comment report, a font replaced in the whole file ---------------
    await u.pick("example:calendar");
    await setting("Year", 2028);
    await setting("Month", "March");
    await setting("Language", "English");
    r = await u.run();
    const march = await u.json(`const b = penpot.currentPage.root.children.find(s => s.name === "March 2028");
const result = b ? { days: b.children.filter(s => s.type === "text" && /^\\d+$/.test(s.characters) && s.name !== "week").length, marks: b.children.filter(s => /^mark ·/.test(s.name)).length,
  weeks: b.children.filter(s => s.name === "week").sort((a, c) => a.y - c.y).map(s => s.characters).join() } : null;
b?.remove();
return JSON.stringify(result);`);
    await u.pick("example:calendar");
    await setting("Year", 2027);
    await setting("Month", "Whole year");
    await setting("Language", "Deutsch");
    // March 2028 begins on a Wednesday: ISO weeks 9 to 13, no date marked (they are 2027's).
    report(r.ok && march?.days === 31 && march.marks === 0 && march.weeks === "Wk,9,10,11,12,13", "Calendar: March 2028 in English, 31 days, ISO week numbers", { march, out: r.output.replace(/\n/g, " | ").slice(0, 160) });

    const review = await u.json(`const b = Board({ name: "e2e4 Review", x: 12000, y: 9600, width: 320, height: 240, fills: [fill("#fff9db")] },
  Rectangle({ name: "e2e4 Review button", x: 12040, y: 9760, width: 240, height: 44, fills: [fill("#e8590c")] }));
const t = await penpot.currentPage.addCommentThread("e2e4 Make the button bigger", { x: 12160, y: 9782 });
return JSON.stringify(t.seqNumber);`);
    await page.waitForTimeout(1500);
    await u.pick("example:comment-report");
    const [reportZip, reportRun] = await Promise.all([page.waitForEvent("download", { timeout: 180_000 }), u.done(await u.start(), 180_000)]);
    const reportFiles = unzipSync(new Uint8Array(readFileSync(await reportZip.path())));
    const reportMd = new TextDecoder().decode(reportFiles["report.md"] ?? new Uint8Array());
    const reportHtml = new TextDecoder().decode(reportFiles["report.html"] ?? new Uint8Array());
    const reportPng = reportFiles[`images/comment-${review}.png`];
    await u.json(`const t = (await penpot.currentPage.findCommentThreads({ onlyYours: false, showResolved: true })).find(t => t.seqNumber === ${review});
if (t) await penpot.currentPage.removeCommentThread(t);
return JSON.stringify(1);`);
    report(
      reportRun.ok && new RegExp(`## #${review} · e2e4 Review · open\\n\\n!\\[#${review}\\]\\(images/comment-${review}\\.png\\)`).test(reportMd) && /> e2e4 Make the button bigger/.test(reportMd)
        && reportPng && String.fromCharCode(...reportPng.slice(1, 4)) === "PNG" && /<img src="data:image\/png;base64,/.test(reportHtml),
      "Comment report: the thread in report.md with its picture, report.html with the pictures inside",
      { file: reportZip.suggestedFilename(), md: reportMd.slice(0, 200), out: reportRun.output.replace(/\n/g, " | ").slice(-160) },
    );

    // A font nobody else here uses, on this page and on a page of its own.
    const fontPages = await u.json(`const mono = penpot.fonts.all.find(f => f.name === "Space Mono");
const home = penpot.currentPage;
const a = Text("e2e4 regular", { name: "e2e4 mono", x: 12400, y: 9600, fontSize: "20" });
mono.applyToText(a, mono.variants.find(v => v.fontWeight === "400" && v.fontStyle === "normal"));
const b = Text("e2e4 bold", { name: "e2e4 mono bold", x: 12400, y: 9640, fontSize: "20" });
mono.applyToText(b, mono.variants.find(v => v.fontWeight === "700" && v.fontStyle === "normal"));
const other = penpot.createPage();
other.name = "e2e4 fonts";
await penpot.openPage(other);
for (let i = 0; i < 40 && penpot.currentPage.id !== other.id; i++) await sleep(100);
const there = Text("e2e4 elsewhere", { name: "e2e4 mono there", x: 0, y: 0, fontSize: "20" });
mono.applyToText(there);
await sleep(2000);
const thereWidth = Math.round(there.width);
await penpot.openPage(home);
for (let i = 0; i < 40 && penpot.currentPage.id !== home.id; i++) await sleep(100);
return JSON.stringify({ home: home.id, other: other.id, thereWidth });`);
    await page.waitForTimeout(1500);
    await u.pick("example:font-replace");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 60_000 });
    await scWin().getByLabel("Replace Space Mono").check();
    await scWin().getByLabel("New font").fill("Roboto Mono");
    await scWin().getByLabel("New font").dispatchEvent("change");
    await scWin().getByLabel("New weight for 700 normal").waitFor({ timeout: 10_000 });
    const fontRows = await scWin().locator(".font", { hasText: "Space Mono" }).innerText();
    await scWin().getByRole("button", { name: "Replace" }).click();
    await scWin().getByText(/Space Mono → Roboto Mono/).waitFor({ timeout: 120_000 });
    const fontStatus = await scWin().locator(".bottom span").innerText();
    await closeScWin();
    r = await u.done(started, 30_000);
    const fontSwap = await u.json(`const mine = penpotUtils.findShapes(s => /^e2e4 mono/.test(s.name), penpot.currentPage.root).map(t => [t.name, t.fontFamily, t.fontWeight]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
const other = penpotUtils.getPageById(${JSON.stringify(fontPages.other)});
const thereText = penpotUtils.findShapes(s => s.type === "text", other.root);
const there = thereText.map(t => t.fontFamily), thereWidth = Math.round(thereText[0]?.width ?? 0);
const back = penpot.currentPage.id === ${JSON.stringify(fontPages.home)};
penpot.currentFile.pages.find(p => p.id === ${JSON.stringify(fontPages.other)})?.remove();
return JSON.stringify({ mine, there, thereWidth, back });`);
    report(
      r.ok && fontSwap.back && JSON.stringify(fontSwap.mine) === JSON.stringify([["e2e4 mono", "Roboto Mono", "400"], ["e2e4 mono bold", "Roboto Mono", "700"]]) && fontSwap.there.join() === "Roboto Mono"
        && /3 uses · .*e2e4 fonts/.test(fontRows) && /3 texts\.$/.test(fontStatus) && fontSwap.thereWidth !== fontPages.thereWidth,
      "Replace a font: Space Mono → Roboto Mono on two pages (set again in it there too), the bold one to 700, back on the page it started on",
      { fontSwap, fontPages, fontRows, fontStatus },
    );

    // --- a window in Penpot's look (plugin-styles, Work Sans), dark with Penpot -------
    await u.pick("example:form-window");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 30_000 });
    const formWin = scWin();
    await formWin.locator("button").waitFor();
    const windowLook = async () => formWin.locator("body").evaluate(async (b) => {
      await document.fonts.ready;
      return { theme: b.dataset.theme, workSans: document.fonts.check('400 13px "Work Sans"'), button: getComputedStyle(b.querySelector("button")).backgroundColor, background: getComputedStyle(b).backgroundColor };
    });
    const lookBefore = await windowLook();
    const other = lookBefore.theme === "dark" ? "light" : "dark";
    await frame.evaluate((t) => window.postMessage({ type: "theme", content: t }, "*"), other);
    await page.waitForTimeout(500);
    const lookAfter = await windowLook();
    await frame.evaluate((t) => window.postMessage({ type: "theme", content: t }, "*"), lookBefore.theme);
    await closeScWin();
    await u.done(started, 30_000);
    report(lookBefore.workSans && lookBefore.button !== "rgba(0, 0, 0, 0)" && lookAfter.theme === other && lookAfter.background !== lookBefore.background && lookAfter.button !== lookBefore.button,
      "A window looks like Penpot (Work Sans, a primary button) and turns light or dark with it", { lookBefore, lookAfter });

    // --- a result as a table, earlier versions, contents, tokens in, variants, a type scale,
    // --- screens from an outline, text from a picture --------------------------------
    r = await u.run(`return [{ name: "Card", width: 320 }, { name: "Button", width: 48 }];`);
    const resultTable = frame.locator(".result .result-table");
    await resultTable.locator("th button", { hasText: "width" }).click();
    const sortedNames = await resultTable.locator("tbody tr td:nth-child(2)").allInnerTexts();
    const [tableCsv] = await Promise.all([page.waitForEvent("download"), resultTable.getByRole("button", { name: "CSV" }).click()]);
    const tableCsvText = readFileSync(await tableCsv.path(), "utf8");
    report(sortedNames.join("|") === "Button|Card" && tableCsvText === "#,name,width\n1,Button,48\n0,Card,320\n", "A result of rows shows as a table: sorted by a click, saved as CSV", { sortedNames, tableCsvText });

    const save = () => page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+KeyS`);
    await u.setCode("// e2e4 versions\nreturn 'one';");
    await save();
    await page.waitForTimeout(600);
    await frame.locator("#script-name").fill("e2e4 versions");
    for (const word of ["two", "three"]) {
      await u.setCode(`// e2e4 versions\nreturn '${word}';`);
      await save();
      await page.waitForTimeout(600);
    }
    await u.menu("Earlier versions…");
    const versionsDialog = frame.getByRole("dialog", { name: "Earlier versions" });
    await versionsDialog.locator(".quick-item").first().waitFor({ timeout: 10_000 });
    const versionCount = await versionsDialog.locator(".quick-item").count();
    await versionsDialog.locator(".quick-item").nth(1).click();
    await versionsDialog.getByRole("button", { name: "Back to this version" }).click();
    await page.waitForTimeout(400);
    const restoredCode = (await frame.locator(".script-editor .view-lines").innerText()).replace(/ /g, " ");
    report(versionCount === 2 && /return 'one';/.test(restoredCode), "Earlier versions: two kept, the first one back in the editor", { versionCount, restoredCode: restoredCode.slice(0, 60) });
    await u.menu("Delete this script");

    await u.pick("example:toc-markdown");
    r = await u.run();
    report(r.ok && /## /.test(r.output) && /- e2e4 /.test(r.output), "Contents as Markdown: pages and their boards", r.output.replace(/\n/g, " | ").slice(0, 160));

    await u.pick("example:tokens-import");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 30_000 });
    await scWin().getByLabel("Tokens", { exact: true }).fill(":root { --e2e4-accent: #e8590c; --e2e4-space-lg: 24px; --e2e4-brand: var(--e2e4-accent); }");
    await scWin().getByLabel("Set name").fill("e2e4 Import");
    await scWin().getByRole("button", { name: "Check" }).click();
    await scWin().getByRole("button", { name: "Import 3" }).click();
    await scWin().getByText(/3 created/).waitFor({ timeout: 10_000 });
    await closeScWin();
    await u.done(started, 30_000);
    const importedTokens = await u.json(`const set = penpot.library.local.tokens.sets.find(s => s.name === "e2e4 Import"); return JSON.stringify(set ? set.tokens.map(t => [t.name, t.type, t.value]).sort() : null);`);
    report(JSON.stringify(importedTokens) === JSON.stringify([["e2e4-accent", "color", "#e8590c"], ["e2e4-brand", "color", "{e2e4-accent}"], ["e2e4-space-lg", "spacing", "24px"]]), "Import design tokens: CSS variables, a reference typed by what it names", importedTokens);

    await u.json(`const b = Board({ name: "e2e4 Button", x: 12800, y: 9600, width: 140, height: 44, fills: [fill("#3d5afe")] }, Text("Label", { x: 12830, y: 9610, fontSize: "16" }));
penpot.selection = [penpot.library.local.createComponent([b]).mainInstance()]; return JSON.stringify(1);`);
    await page.waitForTimeout(800);
    await u.pick("example:variant-matrix");
    r = await u.done(await u.start(), 120_000);
    const matrix = await u.json(`const c = penpot.library.local.components.find(c => c.name === "e2e4 Button");
const comps = c?.variants?.variantComponents() ?? [];
return JSON.stringify({ properties: c?.variants?.properties, combos: new Set(comps.map(x => x.variantProps.Size + "/" + x.variantProps.State)).size, wrap: comps[0]?.mainInstance().parent.flex?.wrap });`);
    report(r.ok && matrix.properties?.join() === "Size,State" && matrix.combos === 12 && matrix.wrap === "wrap", "Variant matrix: Size × State, 12 variants in a wrapping grid", matrix);

    await u.pick("example:type-scale");
    r = await u.done(await u.start(), 60_000);
    const scale = await u.json(`return JSON.stringify(penpot.library.local.typographies.filter(y => y.path === "Type scale").map(y => Number(y.fontSize)).sort((a, b) => a - b));`);
    report(r.ok && scale.join() === "10,13,16,20,25,31,39,49", "Type scale: 16 × 1.25 as typographies, with a board that shows them", scale);

    await u.pick("example:outline-boards");
    r = await u.done(await u.start(), 120_000);
    const outline = await u.json(`const boards = penpot.currentPage.root.children.filter(s => s.getPluginData("outline-screen"));
const welcome = boards.find(b => b.name === "Welcome");
return JSON.stringify({ boards: boards.length, links: welcome?.children.filter(c => c.interactions[0]?.action?.destination).length, flow: penpot.currentPage.flows.some(f => f.name === "Outline" && f.startingBoard.name === "Welcome") });`);
    report(r.ok && outline.boards === 7 && outline.links === 2 && outline.flow, "Screens from an outline: boards, buttons that navigate, a flow", outline);

    await u.json(`penpot.selection = [Board({ name: "e2e4 Scan", x: 13200, y: 9600, width: 520, height: 160, fills: [fill("#ffffff")] }, Text("Invoice 2027", { x: 13230, y: 9640, fontSize: "40", fontWeight: "700" }))]; return JSON.stringify(1);`);
    await page.waitForTimeout(1500);
    await u.pick("example:ocr-text");
    r = await u.done(await u.start(), 300_000);
    const ocr = await u.json(`const g = penpot.currentPage.root.children.find(s => s.name === "Text from e2e4 Scan"); return JSON.stringify(g ? g.children.map(t => t.characters) : null);`);
    report(r.ok && JSON.stringify(ocr) === JSON.stringify(["Invoice 2027"]), "Text from a picture (OCR, in the browser): a text layer per line", { ocr, out: r.output.replace(/\n/g, " | ").slice(0, 160) });

    // Tidy up.
    await u.json(`for (const s of penpot.currentPage.root.children.filter(s => /^e2e4 /.test(s.name) || s.getPluginData("e2e4") || s.getPluginData("contents-of") || s.getPluginData("glyph-template") || s.getPluginData("font-to-boards") || s.getPluginData("style-guide") || s.getPluginData("themes-of") || s.getPluginData("mockup-of") || s.getPluginData("isometric-of") || s.getPluginData("type-scale") || s.getPluginData("outline-screen") || /^(Diff · e2e4 |Markdown · e2e4 |Text from e2e4 )/.test(s.name))) s.remove();
for (const f of penpot.currentPage.flows.filter(f => f.name === "Outline")) f.remove();
const lib = penpot.library.local;
for (const c of lib.components.filter(c => /^e2e4 /.test(c.name))) c.remove();
for (const c of lib.colors.filter(c => /^e2e4 /.test(c.name) || c.path === "e2e4-sea")) c.remove?.();
for (const t of lib.typographies.filter(t => /^e2e4 /.test(t.name) || t.path === "Text" || t.path === "Type scale")) t.remove?.();
for (const t of lib.tokens.themes.filter(t => t.group === "e2e4 Mode")) t.remove();
for (const set of lib.tokens.sets.filter(set => /^(e2e4 (Brand|Guide|Light|Dark|Scale|Paste|Import)|Inferred|Type scale)$/.test(set.name))) set.remove();
return JSON.stringify(1);`);
  }

  // --- workers: what the examples made, logs, errors, Stop, fetch errors -------------------
  const workerMade = await u.json(`const all = penpotUtils.findShapes(() => true, penpot.currentPage.root);
const chart = all.find(s => s.name === "Colours on this page");
const scale = all.find(s => s.name === "Colour scale");
const tiles = all.filter(s => s.name.startsWith("Tile ")).length;
return JSON.stringify({
  chart: chart ? penpotUtils.findShapes(() => true, chart).length : 0,
  scale: scale ? scale.children.length : 0,
  tiles,
});`);
  report(workerMade.chart > 5, "the D3 colour chart arrived in Penpot as shapes", workerMade.chart);
  report(workerMade.scale === 9, "chroma-js made the 9 colours of the scale", workerMade.scale);
  report(workerMade.tiles >= 6, "the form window's Create made the tiles", workerMade.tiles);

  r = await u.run(`const w = createWorker(w => { console.log("hello from the worker"); w.send(1); });
await w.recv();
await new Promise(r => setTimeout(r, 100));
return "ok";`);
  report(r.ok && /\[worker\] hello from the worker/.test(r.output), "console.log in a worker shows in the output", r.output.replace(/\n/g, " ").slice(0, 120));
  r = await u.run(`const w = createWorker(w => { throw new Error("boom"); });
await w.recv();`);
  report(!r.ok && /Worker error: .*boom/.test(r.output), "an error in the worker fails the waiting script", r.output.replace(/\n/g, " ").slice(0, 160));
  r = await u.run(`const w = createWorker(w => { w.onrequest = () => new Promise(() => {}); });
await w.request(1, 300);`);
  report(!r.ok && /did not answer within 300 ms/.test(r.output), "request() with a timeout gives up", r.output.slice(0, 100));
  before = await u.start(`const w = createWorker(w => { while (true) {} });
await w.recv();`);
  await page.waitForTimeout(1200);
  report((await frame.locator(".status-running").count()) === 1, "a worker that never ends does not freeze Penpot or the script");
  await frame.getByRole("button", { name: /^Stop/ }).click();
  r = await u.done(before, 10_000);
  report(/stopped/i.test(r.status), "Stop ends it", r.status);
  r = await u.run(`return await fetchJson("https://jsonplaceholder.typicode.com/no-such-thing");`);
  report(!r.ok && /HTTP 404/.test(r.output), "fetchJson throws on an HTTP error", r.output.slice(0, 100));
  r = await u.run(`const bytes = await fetchData("https://cdn.jsdelivr.net/npm/d3@7.9.0/package.json");
return [bytes instanceof Uint8Array, bytes.length > 100];`);
  report(r.ok && /true[\s\S]*true/.test(r.output), "fetchData returns bytes", r.output.replace(/\n/g, " ").slice(0, 80));

  // --- scripts in the file: what an agent leaves there, ⌘S, copies, delete -----------------
  {
    const inFile = () => frame.locator('section[aria-label="Scripts in this file"] .side-item-label').allInnerTexts();
    // An agent writes with execute_code; a script here does the same.
    await u.json(`penpot.currentFile.setSharedPluginData("script-console", "script:agent-hello",
  JSON.stringify({ name: "Hello from the agent", lang: "js", code: 'return "hello " + penpot.currentPage.name;' }));
return JSON.stringify(1);`);
    let side = await u.openSidebar();
    // The menu reads the file's scripts when it opens; the answer comes a moment later.
    await side
      .locator('section[aria-label="Scripts in this file"] .side-item', { hasText: "Hello from the agent" })
      .waitFor({ timeout: 5_000 })
      .catch(() => {});
    const listed = await inFile();
    report(listed.includes("Hello from the agent"), "a script an agent put in the file shows under In this file", listed);
    await side.locator('section[aria-label="Scripts in this file"] .side-item', { hasText: "Hello from the agent" }).click();
    await u.acceptConfirm();
    r = await u.run();
    report(r.ok && /hello /.test(r.output), "it opens and runs", r.output.replace(/\n/g, " ").slice(0, 80));
    await u.setCode('return "changed";');
    await page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+KeyS`);
    await page.waitForTimeout(800);
    const stored = await u.json(`return JSON.stringify(JSON.parse(penpot.currentFile.getSharedPluginData("script-console", "script:agent-hello")));`);
    report(stored.code === 'return "changed";' && stored.name === "Hello from the agent", "⌘S saves it back into the file", stored.code);

    await u.pick(NEW);
    await frame.locator("#script-name").fill("Count boards");
    await u.setCode('return penpotUtils.findShapes(s => s.type === "board").length;');
    await frame.getByRole("button", { name: "Scripts menu" }).click();
    await frame.locator("[role=menu] button", { hasText: "Save a copy in this file" }).click();
    await page.waitForTimeout(800);
    // Check the editor before u.json below, which puts its own code in it.
    const savedState = await frame
      .waitForFunction(
        () => [...document.querySelectorAll(".toolbar button")].find((b) => b.textContent.trim() === "Save")?.disabled === true,
        null,
        { timeout: 5_000 },
      )
      .then(() => true, () => false);
    const keys = await u.json(`return JSON.stringify(penpot.currentFile.getSharedPluginDataKeys("script-console"));`);
    report(
      keys.includes("script:count-boards") && keys.includes("about") && savedState,
      "Save a copy in this file: a key from the name, an about key, and the editor counts it as saved",
      { keys, savedState },
    );
    await frame.getByRole("button", { name: "Scripts menu" }).click();
    await frame.locator("[role=menu] button", { hasText: "Save a copy in My scripts" }).click();
    await page.waitForTimeout(600);
    const mine = await u.saved();
    report(mine.includes("Count boards"), "Save a copy in My scripts", mine);

    side = await u.openSidebar();
    await side.locator('section[aria-label="Scripts in this file"] .side-item', { hasText: "Hello from the agent" }).click();
    await u.acceptConfirm();
    await u.menu("Delete this script");
    await page.waitForTimeout(800);
    const emptied = await u.json(`return JSON.stringify(penpot.currentFile.getSharedPluginData("script-console", "script:agent-hello"));`);
    await u.openSidebar();
    const left = await inFile();
    report(emptied === "" && left.join() === "Count boards", "Delete empties it in the file and the menu drops it", { emptied, left });
    await frame.getByRole("button", { name: "Copy instructions for an agent" }).click();
    await page.waitForTimeout(400);
    report(/Copied: paste it/.test(await frame.locator("body").innerText()), "Copy for an agent puts the instructions on the clipboard");
    await u.closeSidebar();
    await waitPersisted(page, file.fileId, (data) => JSON.stringify(data).includes("script:count-boards"));
    report(true, "Penpot saved the file's script with the file");
    // Leave My scripts as the later checks expect them.
    await u.pickByName("Count boards");
    await u.menu("Delete this script");
  }

  // --- whole scripts pasted as they are: workers, libraries, D3 in an iframe ---------------
  const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
  await frame.getByRole("radio", { name: "JS" }).click();
  r = await u.run(fixture("worker-messages.ts"));
  const langNow = await frame.locator(".segment.active").innerText();
  report(
    r.ok && /PENPOT/.test(r.output) && /5 words/.test(r.output) && /area 84/.test(r.output) &&
      /squares 1,4,9\b/.test(r.output) && /squares 1,4,9,16,25,36/.test(r.output) && langNow === "TS",
    "worker messages: switched to TS; send/recv, a worker as a string, await w, typed messages, requests",
    { lang: langNow, output: r.output.replace(/\n/g, " ").slice(0, 160) },
  );
  await frame.getByRole("radio", { name: "JS" }).click();
  r = await u.run(fixture("worker-libraries.js"));
  report(
    r.ok && /3 boards, 1 layer, page/.test(r.output) && /chroma: function #[0-9a-f]{6}, d3-array: object 6/.test(r.output),
    "w.import(\"pluralize\") and w.importAll(UMD from unpkg, \"d3-array\")",
    r.output.replace(/\n/g, " ").slice(0, 160),
  );
  r = await u.run(fixture("d3-scatter.ts"));
  report(r.ok && /shapes: ([6-9]\d|[1-9]\d\d)/.test(r.output), "a D3 scatter plot (iframe worker) lands in Penpot", r.output.replace(/\n/g, " ").slice(0, 160));

  // --- the window size setting --------------------------------------------------------
  const iframe = page.locator(`iframe[src^="${PLUGIN_URL}"]`);
  const box0 = await iframe.boundingBox();
  let side = await u.openSettings();
  await side.locator("select").selectOption("l");
  await page.waitForTimeout(600); // the window resizes first
  await u.closeSettings();
  await page.waitForTimeout(600);
  const box1 = await iframe.boundingBox();
  side = await u.openSettings();
  await side.locator("select").selectOption("m");
  await page.waitForTimeout(600); // the window resizes first
  await u.closeSettings();
  await page.waitForTimeout(600);
  const box2 = await iframe.boundingBox();
  report(
    box1.width > box0.width + 100 && Math.abs(box2.width - box0.width) < 5,
    "the Window setting resizes the plugin window",
    [box0.width, box1.width, box2.width].map(Math.round),
  );

  // --- saved scripts and the draft survive closing the plugin ------------------
  await u.pick(NEW);
  await u.setCode(`storage.hits = (storage.hits ?? 0) + 1;\nreturn storage.hits;`);
  await frame.getByRole("radio", { name: "JS" }).click();
  await frame.locator("#script-name").fill("E2E counter");
  await frame.getByRole("button", { name: "Save" }).click();
  await page.waitForTimeout(500);
  report((await u.saved()).includes("E2E counter"), "Save puts the script under My scripts", await u.saved());
  r = await u.run();
  r = await u.run();
  report(/2/.test(await frame.locator(".result-tree").innerText()), "storage keeps values between runs");
  await u.pick(NEW);
  await u.setCode(`// a TypeScript one\nconst n: number = 1;\nreturn n;`);
  await frame.getByRole("radio", { name: "TS" }).click();
  await frame.locator("#script-name").fill("E2E typed");
  await frame.getByRole("button", { name: "Save" }).click();
  await page.waitForTimeout(500);

  // --- export all, delete, import the zip ---------------------------------------
  const [zipDownload] = await Promise.all([page.waitForEvent("download"), u.menu("Export all scripts (2)")]);
  const zipPath = await zipDownload.path();
  const entries = Object.keys(unzipSync(new Uint8Array(readFileSync(zipPath))));
  report(
    zipDownload.suggestedFilename() === "script-console-scripts.zip" && entries.sort().join(",") === "E2E counter.js,E2E typed.ts",
    "Export all saves a zip with one file per script",
    entries,
  );
  const [one] = await Promise.all([page.waitForEvent("download"), u.menu("Export this script")]);
  report(one.suggestedFilename() === "E2E typed.ts", "Export this script saves E2E typed.ts", one.suggestedFilename());

  for (const name of ["E2E typed", "E2E counter"]) {
    await u.pickByName(name);
    await u.menu("Delete this script");
    await page.waitForTimeout(400);
  }
  report((await u.saved()).length === 0, "Delete (in the menu) removes them", await u.saved());

  await frame.locator("[data-testid=import-input]").setInputFiles(zipPath);
  await page.waitForTimeout(800);
  report(
    (await u.saved()).sort().join(",") === "E2E counter,E2E typed",
    "Import of the zip brings both back",
    await u.saved(),
  );
  report(/Imported 2 scripts/.test(await frame.locator(".notice").innerText()), "and says so");
  await frame.locator("[data-testid=import-input]").setInputFiles(zipPath);
  await page.waitForTimeout(800);
  report((await u.saved()).length === 2, "importing the same files again adds nothing", await u.saved());
  await u.pickByName("E2E typed");
  report((await frame.getByRole("radio", { name: "TS" }).getAttribute("aria-checked")) === "true", "an imported .ts file opens as TypeScript");

  // --- the draft and the window size survive closing the plugin --------------------
  // A script resizes the window as a drag by hand would: the iframe changes size.
  await u.run(`penpot.ui.resize(700, 820);`);
  await page.waitForTimeout(1200);
  const resizedBox = await page.locator(`iframe[src^="${PLUGIN_URL}"]`).boundingBox();
  await u.setCode("return 'draft text';");
  await page.waitForTimeout(900);
  await u.start(`penpot.closePlugin();`);
  await page.waitForTimeout(1500);
  ({ frame, u } = await open(file));
  await page.waitForTimeout(800);
  const reopenedBox = await page.locator(`iframe[src^="${PLUGIN_URL}"]`).boundingBox();
  report(
    Math.abs(reopenedBox.width - resizedBox.width) < 3 && Math.abs(reopenedBox.height - resizedBox.height) < 3,
    "the plugin opens again at the size it was left at",
    [resizedBox, reopenedBox].map((b) => `${Math.round(b.width)}×${Math.round(b.height)}`),
  );
  const settingsDialog = await u.openSettings();
  const shownSize = await settingsDialog.locator("select").inputValue();
  report(shownSize === "custom", "the settings show it as the size you left it at", shownSize);
  await settingsDialog.locator("select").selectOption("m"); // back to the default for the next run
  await page.waitForTimeout(800);
  await u.closeSettings();
  const reopened = await u.saved();
  const editorText = await frame.locator(".script-editor .view-lines").innerText();
  report(reopened.length === 2, "after reopening, the saved scripts are still there", reopened);
  report(/draft.text/.test(editorText), "and the editor holds the last draft", editorText.slice(0, 80));
  // Clean up so reruns start alike.
  for (const name of ["E2E typed", "E2E counter"]) {
    await u.pickByName(name);
    await u.menu("Delete this script");
    await page.waitForTimeout(400);
  }
  report((await u.saved()).length === 0, "cleaned up", await u.saved());

  // --- a global plugin (Penpot 2.20+): other files, a project, the dashboard -------
  // Last, because it leaves the test file.
  const where = () => u.json(`return JSON.stringify({ file: penpot.currentFile?.name ?? null, status: penpotMgmt?.workspace.status ?? null });`);
  if ((await where()).status !== "ready") {
    report(true, "global plugin: skipped, this Penpot gives no penpotMgmt");
  } else {
    const stamp = Date.now();
    const settings = frame.getByRole("group", { name: "Script settings" });
    const other = await createFile(page, `sc-e2e other ${stamp}`);
    files.push(other);
    const home = await where();
    // Find and open a file, then back with penpotMgmt.openFile.
    await u.pick("example:open-file");
    let started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 60_000 });
    const openWin = frame.frameLocator(".sc-window-frame").first();
    await openWin.getByLabel("Find a file").fill(`sc-e2e other ${stamp}`);
    await openWin.getByLabel("Find a file").press("Enter");
    await openWin.getByText(`Opened sc-e2e other ${stamp}.`).waitFor({ timeout: 60_000 });
    await frame.locator(".sc-window").first().getByRole("button", { name: "Close window" }).click();
    let r = await u.done(started, 30_000);
    const opened = await where();
    report(r.ok && opened.file === `sc-e2e other ${stamp}` && page.url().includes(other.fileId), "global plugin: Open a file opens it, the console stays open", opened);

    // Every file of a project: a project of two files made through penpotMgmt.
    const project = await u.json(`// @timeout 120
const [team] = (await penpotMgmt.listTeams()).filter(t => t.isDefault);
const p = await team.createProject({ name: "sc-e2e project ${stamp}" });
const back = { id: penpotMgmt.workspace.fileId, teamId: penpotMgmt.workspace.teamId };
for (const name of ["One", "Two"]) {
  const f = await p.createFile({ name });
  await penpotMgmt.openFile(f.id, { teamId: f.teamId });
  Board({ name: \`\${name} screen\`, x: 0, y: 0, width: 360, height: 400, fills: [fill("#ffffff")] },
    Text(\`Pricing for \${name}\`, { name: "title", x: 20, y: 20, fontSize: "24" }),
    Rectangle({ name: "CTA", x: 20, y: 300, width: 200, height: 44, fills: [fill(name === "One" ? "#3d5afe" : "#e8590c")] }));
  await sleep(3500);
}
await penpotMgmt.openFile(back.id, { teamId: back.teamId });
return JSON.stringify(p.id);`);
    await u.pick("example:every-file");
    await settings.getByLabel("Project (empty: the one of the open file)").fill(`sc-e2e project ${stamp}`);
    r = await u.done(await u.start(), 180_000);
    await settings.getByLabel("Project (empty: the one of the open file)").fill("");
    const afterAll = await where();
    // The rows show as a table: a "file" column with both names.
    report(r.ok && /\bfile\b/.test(r.output) && /\bOne\b/.test(r.output) && /\bTwo\b/.test(r.output) && afterAll.file === opened.file,
      "global plugin: every file of a project, back in the file it started in", { afterAll, out: r.output.replace(/\n/g, " | ").slice(0, 200) });

    // Run in several files: the editor's script, in each ticked file.
    await u.setCode(`if (penpot.currentFile.name === "Two" && storage.failTwo) throw new Error("boom in Two");
console.log("in", penpot.currentFile.name);
return penpotUtils.findShapes(s => s.type === "text", penpot.root).map(t => t.characters);`);
    const runInFiles = async () => {
      await u.menu("Run in several files…");
      const dialog = frame.getByRole("dialog", { name: "Run in several files" });
      await dialog.getByLabel("Find files").fill(`sc-e2e project ${stamp}`);
      await dialog.locator(".files-project", { hasText: "Two" }).locator(".files-project-row input").check();
      const before = Number(await frame.locator(".output").getAttribute("data-runs"));
      await dialog.getByRole("button", { name: "Run in 2 files" }).click();
      return u.done(before, 120_000);
    };
    r = await runInFiles();
    const afterRound = await where();
    report(r.ok && /1\/2 · (One|Two)/.test(r.output) && /Pricing for One/.test(r.output) && /Pricing for Two/.test(r.output) && /in\s*One/.test(r.output) && afterRound.file === opened.file,
      "global plugin: Run in several files, a heading, console lines and a result per file, back where it started", { afterRound, out: r.output.replace(/\n/g, " | ").slice(0, 240) });
    await u.json(`storage.failTwo = true; return JSON.stringify(1);`);
    // json() left its own code in the editor: the script again.
    await u.setCode(`if (penpot.currentFile.name === "Two" && storage.failTwo) throw new Error("boom in Two");
return penpot.currentFile.name;`);
    r = await runInFiles();
    await u.json(`delete storage.failTwo; return JSON.stringify(1);`);
    report(!r.ok && /Failed in 1 of 2 files \(Two\)/.test(r.output) && /boom in Two/.test(r.output), "global plugin: a file where it fails does not stop the others; the error names it", r.output.replace(/\n/g, " | ").slice(0, 240));

    // Search every file of the project.
    await u.pick("example:search-files");
    await settings.getByLabel("Find", { exact: true }).fill("pricing");
    await settings.getByLabel("Project (empty: the one of the open file)").fill(`sc-e2e project ${stamp}`);
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 120_000 });
    const searchWin = frame.frameLocator(".sc-window-frame").first();
    await searchWin.locator(".row").first().waitFor();
    const finds = await searchWin.locator(".row").allInnerTexts();
    await searchWin.locator(".row", { hasText: "Two screen" }).first().click();
    await searchWin.getByText(/^Two › /).waitFor({ timeout: 60_000 });
    await frame.locator(".sc-window").first().getByRole("button", { name: "Close window" }).click();
    r = await u.done(started, 30_000);
    await settings.getByLabel("Find", { exact: true }).fill("");
    await settings.getByLabel("Project (empty: the one of the open file)").fill("");
    const found = await u.json(`return JSON.stringify({ file: penpot.currentFile.name, selected: penpot.selection.map(s => s.name) });`);
    report(r.ok && finds.length === 2 && finds.every((t) => /text: Pricing for (One|Two)$/.test(t)) && found.file === "Two" && found.selected.join() === "title",
      "global plugin: Search every file finds the text in both, a click opens the file and selects the layer", { finds, found });

    // ⌘P: back to the file it started in, through the palette; the chip names it.
    await frame.locator(".script-editor .monaco-editor").first().click({ position: { x: 140, y: 14 } });
    await page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+KeyP`);
    const palette = frame.getByRole("dialog", { name: "Open a file" });
    await palette.getByRole("combobox").fill(opened.file);
    await palette.locator(".quick-item", { hasText: opened.file }).first().waitFor({ timeout: 15_000 });
    await palette.getByRole("combobox").press("Enter");
    await frame.locator(".file-chip", { hasText: opened.file }).waitFor({ timeout: 30_000 });
    report((await where()).file === opened.file, "global plugin: ⌘P finds a file by name and opens it; the chip shows it", await where());

    // The examples across a project's files. A setting by its field's id (param-<label>).
    const param = async (label, value) => {
      const byId = settings.locator(`#param-${label.replace(/\W+/g, "-")}`);
      const f = (await byId.count()) ? byId : settings.getByLabel(label, { exact: true });
      if (typeof value === "boolean") await f.setChecked(value);
      else if ((await f.evaluate((e) => e.tagName)) === "SELECT") await f.selectOption(value);
      else await f.fill(String(value));
    };
    const inProject = (code) => u.json(`// @timeout 120
const back = { id: penpotMgmt.workspace.fileId, teamId: penpotMgmt.workspace.teamId };
const p = (await penpotMgmt.listProjects()).find(p => p.id === ${JSON.stringify(project)});
const out = {};
for (const f of await p.listFiles()) {
  await penpotMgmt.openFile(f.id, { teamId: f.teamId });
  for (let i = 0; i < 20 && penpot.library.connected.length < 2; i++) await sleep(150);
  out[f.name] = await (async () => { ${code} })();
}
await penpotMgmt.openFile(back.id, { teamId: back.teamId });
return JSON.stringify(out);`);
    const projectLabel = "Project (empty: the one of the open file)";

    await u.pick("example:project-report");
    await param("Only this project (empty: all)", `sc-e2e project ${stamp}`);
    await param("Open each file for what is inside (slower)", true);
    r = await u.done(await u.start(), 240_000);
    await param("Only this project (empty: all)", "");
    await param("Open each file for what is inside (slower)", false);
    const reportRows = await frame.locator(".result .result-table tbody tr").allInnerTexts();
    report(r.ok && reportRows.length === 2 && reportRows.every((t) => /\t1\t1\t/.test(t)), "global plugin: a report on a project's files, with what is inside", reportRows);

    await u.pick("example:replace-in-files");
    await param("Find", "Pricing");
    await param("Replace with", "Prices");
    await param(projectLabel, `sc-e2e project ${stamp}`);
    r = await u.done(await u.start(), 240_000);
    const counted = r.output;
    await param("Replace (off: only count)", true);
    r = await u.done(await u.start(), 240_000);
    await param("In", "Colours");
    await param("Find", "#3d5afe");
    await param("Replace with", "#e8590c");
    const r2 = await u.done(await u.start(), 240_000);
    for (const [label, value] of [["Replace (off: only count)", false], ["In", "Texts"], ["Find", ""], ["Replace with", ""], [projectLabel, ""]]) await param(label, value);
    const replaced = await inProject(`return [penpotUtils.findShapes(s => s.type === "text", penpot.currentPage.root)[0]?.characters, penpotUtils.findShapes(s => s.name === "CTA", penpot.currentPage.root)[0]?.fills[0]?.fillColor];`);
    report(/2 × "Pricing" in 2 of 2 files · nothing changed/.test(counted) && r.ok && r2.ok && replaced.One?.[0] === "Prices for One" && replaced.Two?.[1] === "#e8590c",
      "global plugin: replace in every file of a project, counted first, then texts and a colour", replaced);

    const lib = await createFile(page, `sc-e2e lib ${stamp}`);
    files.push(lib);
    await rpc(page, "set-file-shared", { id: lib.fileId, isShared: true });
    await u.pick("example:connect-library");
    await param("Library", `sc-e2e lib ${stamp}`);
    await param(projectLabel, `sc-e2e project ${stamp}`);
    r = await u.done(await u.start(), 240_000);
    await param("Library", "");
    await param(projectLabel, "");
    const connected = await inProject(`return penpot.library.connected.some(l => l.name === "sc-e2e lib ${stamp}");`);
    report(r.ok && connected.One === true && connected.Two === true, "global plugin: a library connected to every file of a project", connected);

    await u.pick("example:release-snapshot");
    await param("Name", "e2e release");
    await param(projectLabel, `sc-e2e project ${stamp}`);
    r = await u.done(await u.start(), 240_000);
    await param("Name", "Release");
    await param(projectLabel, "");
    const versions = await inProject(`return (await penpot.currentFile.findVersions()).some(v => /^e2e release · /.test(v.label));`);
    report(r.ok && versions.One === true && versions.Two === true, "global plugin: a named version in every file of a project", versions);

    const twoId = await u.json(`const p = (await penpotMgmt.listProjects()).find(p => p.id === ${JSON.stringify(project)}); return JSON.stringify((await p.listFiles()).find(f => f.name === "Two").id);`);
    await rpc(page, "delete-file", { id: twoId });
    await u.pick("example:trash");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 60_000 });
    const trashWin = frame.frameLocator(".sc-window-frame").first();
    await trashWin.locator("label", { hasText: "Two" }).first().locator("input").check();
    await trashWin.getByRole("button", { name: "Restore" }).click();
    await trashWin.getByText(/^Restored 1/).waitFor({ timeout: 30_000 });
    await frame.locator(".sc-window").first().getByRole("button", { name: "Close window" }).click();
    r = await u.done(started, 30_000);
    const restored = await u.json(`const p = (await penpotMgmt.listProjects()).find(p => p.id === ${JSON.stringify(project)}); return JSON.stringify((await p.listFiles()).map(f => f.name).sort());`);
    report(r.ok && restored.join() === "One,Two", "global plugin: a deleted file brought back from the trash", restored);
    await rpc(page, "delete-project", { id: project }).catch((e) => console.log("  [cleanup]", e.message));

    // A new project from an outline: files, pages, a shared library connected to the others.
    await u.pick("example:project-template");
    started = await u.start();
    await frame.locator(".sc-window").waitFor({ timeout: 60_000 });
    const tplWin = frame.frameLocator(".sc-window-frame").first();
    await tplWin.getByLabel("Project name").fill(`sc-e2e template ${stamp}`);
    await tplWin.getByLabel("Files and pages").fill("Library*: Cover, Components\nScreens: Cover, Home");
    await tplWin.getByRole("button", { name: "Create the project" }).click();
    await tplWin.getByText(/connected to the others\.$/).waitFor({ timeout: 180_000 });
    await frame.locator(".sc-window").first().getByRole("button", { name: "Close window" }).click();
    r = await u.done(started, 30_000);
    const tpl = await u.json(`// @timeout 120
const back = { id: penpotMgmt.workspace.fileId, teamId: penpotMgmt.workspace.teamId };
const project = (await penpotMgmt.listProjects()).find(p => p.name === "sc-e2e template ${stamp}");
const out = { id: project?.id, files: {} };
for (const f of await project.listFiles()) {
  await penpotMgmt.openFile(f.id, { teamId: f.teamId });
  for (let i = 0; i < 30 && penpot.library.connected.length < 2 && f.name !== "Library"; i++) await sleep(200);
  out.files[f.name] = { shared: f.shared, pages: penpotUtils.getPages().map(p => p.name), connected: penpot.library.connected.map(l => l.name), colours: penpot.library.local.colors.length };
}
await penpotMgmt.openFile(back.id, { teamId: back.teamId });
return JSON.stringify(out);`);
    if (tpl.id) await rpc(page, "delete-project", { id: tpl.id }).catch((e) => console.log("  [cleanup]", e.message));
    report(r.ok && tpl.files.Library?.shared && tpl.files.Library.colours === 8 && tpl.files.Library.pages.join() === "Cover,Components"
      && tpl.files.Screens?.pages.join() === "Cover,Home" && tpl.files.Screens.connected.includes("Library"),
      "global plugin: a project from an outline, the library shared and connected", tpl.files);

    // The dashboard: the console stays, says no file is open, and scripts run there.
    await page.evaluate((team) => { location.hash = `#/dashboard/recent?team-id=${team}`; }, other.teamId);
    await page.waitForTimeout(4000);
    const note = await frame.locator(".workspace-note").innerText({ timeout: 15_000 }).catch(() => null);
    const there = await where().catch((e) => ({ error: e.message }));
    report(/No file open/.test(note ?? "") && there.status === "none", "global plugin: in the dashboard the console says no file is open, scripts run", { note, there });
    await u.json(`await penpotMgmt.openFile(${JSON.stringify(file.fileId)}, { teamId: ${JSON.stringify(file.teamId)} }); return JSON.stringify(1);`);
    await page.waitForTimeout(2000);
    const back = await where();
    report(back.file === home.file && (await frame.locator(".workspace-note").count()) === 0, "global plugin: penpotMgmt.openFile from the dashboard, the note goes", back);
  }
} catch (e) {
  const where = (e.stack ?? "").split("\n").find((l) => l.includes("devenv.mjs")) ?? "";
  report(false, "harness", `${e.message}\n  at ${where.trim()}`);
  await page.screenshot({ path: "e2e-failure.png" }).catch(() => {});
} finally {
  for (const f of files) await deleteFile(page, f.fileId);
  await browser.close();
}
console.log(failed() ? `\n${failed()} failed` : "\nall passed");
process.exit(failed() ? 1 : 0);
