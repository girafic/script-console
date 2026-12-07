// Checks the UI on its own, without Penpot: `vite preview` must be running.
// Without a sandbox, the UI's messages to `parent` come back to the page
// itself, so a run can be inspected as the message it would send.
//   SHOTS=dir  also saves screenshots there
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { PLUGIN_URL, paste } from "./harness.mjs";

let bad = 0;
const report = (ok, what, got) => {
  if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${got === undefined ? "" : `: ${JSON.stringify(got)}`}`);
};
const browser = await chromium.launch({ channel: "chrome", headless: !process.env.HEADED });
const context = await browser.newContext({ viewport: { width: 640, height: 760 } });
// Copy share link and friends write to the clipboard; the test reads it back.
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: PLUGIN_URL });
const page = await context.newPage();
page.on("pageerror", (e) => console.log("  [page error]", e.message));
let dialogs = 0;
page.on("dialog", (d) => {
  dialogs++;
  void d.accept();
});
page.on("response", (r) => { if (r.status() >= 400) console.log("  [http]", r.status(), r.url()); });
await page.addInitScript(() => {
  window.__sent = [];
  window.addEventListener("message", (e) => window.__sent.push(e.data));
});

const mod = process.platform === "darwin" ? "Meta" : "Control";
async function setCode(code) {
  await page.locator(".script-editor .monaco-editor").first().click({ position: { x: 140, y: 14 } });
  await page.keyboard.press(`${mod}+KeyA`);
  await page.keyboard.press("Delete");
  await paste(page, code);
}
const lastRun = () => page.evaluate(() => window.__sent.filter((m) => m?.type === "run").at(-1) ?? null);
/** Answers the last run the way the sandbox would. */
async function answer(fields) {
  const run = await lastRun();
  await page.evaluate(
    (msg) => window.postMessage(msg, "*"),
    { type: "run-result", runId: run.runId, ok: true, log: [], ms: 3, warnings: [], ...fields },
  );
  await page.waitForTimeout(200);
}

try {
  await page.goto(`${PLUGIN_URL}/?theme=dark`);
  await page.locator(".script-editor .monaco-editor").waitFor({ timeout: 20_000 });
  await page.locator(".offline").waitFor({ timeout: 5_000 });
  report(true, "the editor loads and says it is not connected outside Penpot");
  report(
    (await page.evaluate(() => document.body.dataset.theme)) === "dark",
    "?theme=dark sets the dark theme",
  );
  const bg = await page.locator(".monaco-editor .monaco-editor-background").first().evaluate((el) => getComputedStyle(el).backgroundColor);
  report(bg === "rgb(24, 24, 26)", "the editor uses Penpot's dark background", bg);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/ui-dark.png` });

  // --- autocompletion ---
  async function suggestions(code) {
    // Typing the last character (e.g. ".") opens the list as it does for a user.
    await setCode(code.slice(0, -1));
    await page.keyboard.type(code.slice(-1));
    const rows = page.locator(".suggest-widget.visible .monaco-list-row");
    try {
      await rows.first().waitFor({ timeout: 5_000 });
    } catch {
      await page.keyboard.press("Control+Space");
      await rows.first().waitFor({ timeout: 15_000 });
    }
    await page.waitForTimeout(300);
    const labels = await rows.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.textContent));
    await page.keyboard.press("Escape");
    return labels.join(" | ");
  }
  let s = await suggestions("penpot.");
  report(/createBoard/.test(s), "penpot. suggests the plugin API", s.slice(0, 100));
  s = await suggestions("penpot.currentP");
  report(/currentPage/.test(s), "… and narrows as you type (currentPage)", s.slice(0, 60));
  s = await suggestions("penpotUtils.findS");
  report(/findShapes/.test(s), "penpotUtils. suggests the MCP helpers", s.slice(0, 80));
  s = await suggestions("const page = penpotUtils.getPageById('x');\npage.root.chil");
  report(/children/.test(s), "types flow through variables (page.root.children)", s.slice(0, 80));
  s = await suggestions("storage.n = 1;\nconsole.tab");
  report(/table/.test(s), "console. suggests the captured console", s.slice(0, 80));
  s = await suggestions("docu");
  report(!/document\b/.test(s), "no DOM globals (the sandbox has none)", s.slice(0, 80));

  // --- JS run message ---
  await setCode("let n = 0;\nreturn { n };");
  await page.keyboard.press(`${mod}+Enter`);
  await page.waitForTimeout(500);
  let run = await lastRun();
  report(run?.code === "let n = 0;\nreturn { n };", "⌘↩ sends JavaScript as written", run?.code);
  await answer({
    result: { t: "obj", entries: [["n", { t: "prim", v: 0 }], ["page", { t: "ref", id: "p1", name: "Icons", cls: "Page" }]] },
    log: [{ level: "warn", method: "warn", depth: 0, parts: [{ t: "prim", v: "careful" }] }],
  });
  const out = await page.locator(".output-body").innerText();
  report(/careful/.test(out) && /Page "Icons"/.test(out) && /n: 0/.test(out), "the answer shows log, result and Penpot objects", out);
  report(/Done · 3 ms/i.test(await page.locator(".status").innerText()), "and the status with the time");

  // --- TypeScript ---
  await page.getByRole("radio", { name: "TS" }).click();
  await setCode("interface P { n: number }\nconst p: P = { n: 2 };\nawait 0;\nreturn p.n as number;");
  await page.waitForTimeout(800);
  const markers = await page.locator(".script-editor .squiggly-error").count();
  report(markers === 0, "top-level return and await are not flagged in TS", markers);
  await page.getByRole("button", { name: /^Run/ }).click();
  await page.waitForTimeout(800);
  run = await lastRun();
  report(
    !!run && !/interface|: P|as number/.test(run.code) && /return p\.n/.test(run.code),
    "TypeScript is sent as JavaScript",
    run?.code,
  );
  // A runtime error on the JS line that holds `return p.n` maps back to TS line 4.
  const jsLine = run.code.split("\n").findIndex((l) => l.includes("return p.n")) + 1;
  await page.evaluate(
    (msg) => window.postMessage(msg, "*"),
    { type: "run-result", runId: run.runId, ok: false, log: [], ms: 2, warnings: [], error: { name: "TypeError", message: "boom", line: jsLine, column: 1 } },
  );
  await page.locator(".error-block").waitFor();
  const err = await page.locator(".error-block").innerText();
  report(/line 4/.test(err), `a runtime error on JS line ${jsLine} points at TS line 4`, err);

  // --- syntax errors stop the run and name the line ---
  await page.getByRole("radio", { name: "JS" }).click();
  const before = (await page.evaluate(() => window.__sent.filter((m) => m?.type === "run").length));
  await page.getByRole("button", { name: "Clear" }).click();
  await setCode("const a = 1;\nreturn a +;\n");
  await page.keyboard.press(`${mod}+Enter`);
  await page.locator(".error-block").waitFor({ timeout: 5_000 });
  const text = await page.locator(".error-block").innerText();
  const after = await page.evaluate(() => window.__sent.filter((m) => m?.type === "run").length);
  report(/line 2/.test(text) && after === before, "a syntax error is shown with its line and nothing runs", text);
  await page.getByRole("button", { name: /line 2/ }).click();
  report(true, "the line link is clickable");

  // --- examples load ---
  await page.getByRole("button", { name: /^Menu/ }).click();
  await page.locator(".sidebar").waitFor();
  await page.locator('.sidebar [data-id="example:hide-boards"]').click();
  const confirmText = await page.locator(".confirm-dialog").innerText().catch(() => "");
  if (confirmText) {
    dialogs++;
    await page.locator(".confirm-dialog button[data-appearance=primary]").click();
  }
  await page
    .waitForFunction(() => /KEEP/.test(document.querySelector(".script-editor .view-lines")?.textContent ?? ""), null, { timeout: 5_000 })
    .catch(() => {});
  const value = await page.locator(".script-editor .view-lines").innerText();
  report(/KEEP/.test(value) && dialogs === 1, "picking an example asks before dropping the edits, then loads it", { dialogs });
  report((await page.locator("#script-name").inputValue()) === "Hide boards from view mode", "and its name");

  // --- light theme ---
  await page.evaluate(() => window.postMessage({ type: "theme", content: "light" }, "*"));
  await page.waitForTimeout(300);
  const bgLight = await page.locator(".monaco-editor .monaco-editor-background").first().evaluate((el) => getComputedStyle(el).backgroundColor);
  report(bgLight === "rgb(255, 255, 255)", "a themechange message switches to light", bgLight);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/ui-light.png` });

  // --- loops get the check; the time limit comes from // @timeout ---
  await setCode("// @timeout 3\nfor (const b of penpot.selection) b.name = 'x';\nreturn 1;");
  await page.keyboard.press(`${mod}+Enter`);
  await page.waitForTimeout(600);
  run = await lastRun();
  report(
    /for \(const b of penpot\.selection\) \{__scriptConsoleTick\(\);b\.name = 'x';\}/.test(run?.code ?? "") &&
      run.code.split("\n").length === 3 && run.limitMs === 3000,
    "the loop gets the check on its own line, and // @timeout 3 sets 3 s",
    { code: run?.code, limitMs: run?.limitMs },
  );

  // --- Stop: the Run button turns into Stop; ⌘. sends stop ---
  const stopButton = page.getByRole("button", { name: /^Stop/ });
  report(await stopButton.isVisible(), "while a script runs, Run turns into Stop");
  await page.locator(".script-editor .monaco-editor").first().click({ position: { x: 140, y: 14 } });
  await page.keyboard.press(`${mod}+Period`);
  await page.waitForTimeout(300);
  const stopMsg = await page.evaluate(() => window.__sent.filter((m) => m?.type === "stop").at(-1) ?? null);
  report(stopMsg?.runId === run.runId, "⌘. sends Stop for the running script", stopMsg);
  report(/stopping/i.test(await stopButton.innerText()), "and the button says Stopping… until the sandbox answers");
  await page.evaluate(
    (msg) => window.postMessage(msg, "*"),
    { type: "run-result", runId: run.runId, ok: false, log: [], ms: 1200, warnings: [], error: { name: "Stopped", message: "Stopped.", line: 2, column: 40 } },
  );
  await page.waitForTimeout(200);
  report(/Stopped · 1200 ms/i.test(await page.locator(".status").innerText()), "the status says Stopped");
  report(await page.getByRole("button", { name: /^Run/ }).isVisible(), "and Run is back");
  const stopErr = await page.locator(".error-block").innerText();
  report(/line 2, column 35/.test(stopErr), "the stop points at the loop body, as written before the check was added", stopErr);

  // --- live output, a question, values next to the lines ---
  await page.getByRole("radio", { name: "JS" }).click();
  await setCode("print('a');\nconst ok = await confirm('Go?');\nfor (const x of [1, 2]) console.warn(x);");
  await page.keyboard.press(`${mod}+Enter`);
  await page.waitForTimeout(500);
  run = await lastRun();
  const post = (msg) => page.evaluate((m) => window.postMessage(m, "*"), { runId: run.runId, ...msg });
  await post({ type: "run-log", entries: [{ level: "log", method: "print", depth: 0, parts: [{ t: "prim", v: "a" }], line: 1 }] });
  await post({ type: "ask", askId: 7, kind: "confirm", question: "Go?" });
  await page.waitForTimeout(300);
  report(/\ba\b/.test(await page.locator(".output-body").innerText()), "live lines show while running");
  report((await page.locator(".sc-inline").allInnerTexts()).map((t) => t.trim()).join() === "a", "and next to their line, live");
  report(await page.locator(".ask-block").isVisible(), "a question shows in the panel");
  await page.locator(".ask-block").getByRole("button", { name: "No", exact: true }).click();
  await page.waitForTimeout(200);
  const ans = await page.evaluate(() => window.__sent.filter((m) => m?.type === "answer").at(-1) ?? null);
  report(ans?.askId === 7 && ans.value === false && ans.runId === run.runId, "No answers false", ans);
  report((await page.locator(".ask-block").count()) === 0, "and the question goes away");
  await post({
    type: "run-result", ok: true, ms: 5, warnings: [], result: { t: "undef" },
    log: [
      { level: "log", method: "print", depth: 0, parts: [{ t: "prim", v: "a" }], line: 1 },
      { level: "warn", method: "warn", depth: 0, parts: [{ t: "prim", v: 1 }], line: 3 },
      { level: "warn", method: "warn", depth: 0, parts: [{ t: "prim", v: 2 }], line: 3 },
    ],
  });
  await page.waitForTimeout(300);
  const vals = (await page.locator(".sc-inline").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  report(vals.join("|") === "a|×2 2" && (await page.locator(".sc-inline-warn").count()) === 1, "after the run: one value per line, ×2 for the loop", vals);
  await setCode("return 1;");
  await page.waitForTimeout(200);
  report((await page.locator(".sc-inline").count()) === 0, "editing the code removes the values");

  // --- API reference ---
  await page.getByRole("button", { name: "API", exact: true }).click();
  await page.locator(".reference .monaco-editor").waitFor({ timeout: 10_000 });
  await page.waitForTimeout(300);
  const tabs = await page.getByRole("tab").allInnerTexts();
  report(tabs.join("|") === "Penpot API|penpotUtils|Script Console", "the API button opens the reference with three tabs", tabs);
  await page.getByRole("tab", { name: "Script Console" }).click();
  await page.waitForTimeout(300);
  report(/globals a Script Console script sees/.test((await page.locator(".reference .view-lines").innerText()).replace(/\u00a0/g, " ")), "the Script Console tab shows its typings");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  report(!(await page.locator(".reference").isVisible()), "Esc goes back to the script");
  await setCode("const n = penpot.selection.length;");
  // Monaco merges tokens of one colour into a span; put the cursor by keys.
  await page.keyboard.press("Home");
  for (let i = 0; i < 19; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("F12");
  await page.locator(".reference").waitFor({ state: "visible", timeout: 10_000 });
  await page.waitForTimeout(500);
  const hit = (await page.locator(".reference .view-line", { has: page.locator(".sc-reference-hit") }).allInnerTexts().catch(() => [])).join(" ");
  const hitLines = await page.locator(".reference .sc-reference-hit").count();
  const active = await page.locator(".reference-tab.active").innerText();
  const cur = (await page.locator(".reference .view-lines").innerText()).replace(/\u00a0/g, " ");
  report(active === "Penpot API" && hitLines > 0 && /selection/.test(cur), "F12 on penpot.selection jumps to it in the reference", { active, hitLines });
  await page.getByRole("button", { name: "Back to script" }).click();
  await page.waitForTimeout(200);

  // --- the ☰ menu and the settings ---
  await page.locator(".script-editor .monaco-editor").first().click({ position: { x: 140, y: 14 } });
  await page.keyboard.press("Control+KeyM");
  await page.locator(".sidebar").waitFor({ timeout: 5_000 });
  report(true, "⌃M opens the menu");
  const groups = await page.locator(".sidebar h3").allInnerTexts();
  const exampleCount = await page.locator('.sidebar [data-id^="example:"]').count();
  report(
    groups.join("|") === "Penpot|Basics|Input|HTTP|Images|Workers|Misc" && exampleCount === 169,
    "it lists the examples in groups",
    { groups, exampleCount },
  );
  // ☆ makes a script a favourite: a section at the top of the menu, kept after a reload.
  const favEntry = page.locator(".sidebar .side-entry", { has: page.locator('[data-id="example:sunflower"]') });
  await favEntry.hover();
  await favEntry.locator(".side-fav").click();
  await page.locator('.sidebar [data-id="example:dot-grid"]').hover();
  await page.locator(".sidebar .side-entry", { has: page.locator('[data-id="example:dot-grid"]') }).locator(".side-fav").click();
  const favSection = await page.locator('.sidebar section[aria-label="Favourites"] .side-item-label').allInnerTexts();
  report(favSection.join("|") === "Sunflower spiral|Dot grid", "☆ in the menu makes scripts favourites: a section at the top of the menu", favSection);
  // Drag one before the other; ⌥↓ takes it back down.
  const favRow = (n) => page.locator('.sidebar section[aria-label="Favourites"] .side-entry', { hasText: n });
  await favRow("Dot grid").dragTo(favRow("Sunflower spiral"));
  const favDragged = await page.locator('.sidebar section[aria-label="Favourites"] .side-item-label').allInnerTexts();
  await favRow("Dot grid").locator(".side-item").focus();
  await page.keyboard.press("Alt+ArrowDown");
  await page.waitForTimeout(200);
  const favShifted = await page.locator('.sidebar section[aria-label="Favourites"] .side-item-label').allInnerTexts();
  const favFocused = await page.evaluate(() => document.activeElement?.getAttribute("data-favourite"));
  report(favDragged.join("|") === "Dot grid|Sunflower spiral" && favShifted.join("|") === "Sunflower spiral|Dot grid" && favFocused === "example:dot-grid",
    "the order of the favourites: drag in the menu, or ⌥↑ ⌥↓ (the focus stays on it)", { favDragged, favShifted, favFocused });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  report((await page.locator(".sidebar").count()) === 0, "Esc closes it");
  await page.reload();
  await page.locator(".script-editor .monaco-editor").first().waitFor();
  await page.waitForTimeout(800);
  // ⌘K: the favourites under their own heading, first.
  await page.locator(".script-editor .monaco-editor").first().click({ position: { x: 140, y: 14 } });
  await page.keyboard.press(`${mod}+KeyK`);
  const sections = await page.locator(".quick-list .quick-section").allInnerTexts();
  const firstTwo = await page.locator(".quick-list .quick-item .quick-name").evaluateAll((els) => els.slice(0, 2).map((e) => e.textContent));
  // ⇧↩ opens the first one; ⋯ takes it off the favourites.
  await page.keyboard.press("Shift+Enter");
  await page.waitForTimeout(400);
  const favOpened = await page.locator("#script-name").inputValue();
  report(sections.slice(0, 2).map((t) => t.toLowerCase()).join("|") === "favourites|scripts" && firstTwo.join("|") === "★ Sunflower spiral|★ Dot grid" && favOpened === "Sunflower spiral",
    "⌘K: the favourites first, under their own heading, also after a reload", { sections, firstTwo, favOpened });
  await page.getByRole("button", { name: "Scripts menu" }).click();
  await page.getByRole("menuitem", { name: "Take off the favourites" }).click();
  await page.getByRole("button", { name: /^Menu/ }).click();
  const favLeft = await page.locator('.sidebar section[aria-label="Favourites"] .side-item-label').allInnerTexts();
  report(favLeft.join("|") === "Dot grid", "⋯ › Take off the favourites", favLeft);
  await page.locator(".sidebar .side-entry", { has: page.locator('[data-id="example:dot-grid"]') }).locator(".side-fav").click();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: /^Menu/ }).click();
  await page.locator(".sidebar .side-item", { hasText: "penpotUtils" }).click();
  await page.waitForTimeout(400);
  report((await page.locator(".reference-tab.active").innerText()) === "penpotUtils", "the menu opens the API reference");
  await page.getByRole("button", { name: "Back to script" }).click();

  const fontSize = () => page.locator(".script-editor .view-lines").first().evaluate((el) => getComputedStyle(el).fontSize);
  const before12 = await fontSize();
  await page.locator(".script-editor .monaco-editor").first().click({ position: { x: 140, y: 14 } });
  await page.keyboard.press(`${mod}+Equal`);
  await page.waitForTimeout(300);
  const bigger = await fontSize();
  await page.keyboard.press(`${mod}+Digit0`);
  await page.waitForTimeout(300);
  report(before12 === "12px" && bigger === "13px" && (await fontSize()) === "12px", "⌘+ makes the text bigger, ⌘0 resets it", [before12, bigger, await fontSize()]);

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("dialog", { name: "Settings" }).locator(".side-check", { hasText: "Line numbers" }).locator("input").click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  report((await page.getByRole("dialog", { name: "Settings" }).count()) === 0, "the ⚙ button opens the settings, Esc closes them");
  report((await page.locator(".script-editor .line-numbers").count()) === 0, "switching off line numbers hides them");
  await page.reload();
  await page.locator(".script-editor .view-lines").first().waitFor();
  await page.waitForTimeout(1800);
  report((await page.locator(".script-editor .line-numbers").count()) === 0, "settings are remembered");
  await page.locator(".script-editor .monaco-editor").first().click({ position: { x: 140, y: 14 } });
  await page.keyboard.press(`${mod}+Comma`);
  await page.getByRole("dialog", { name: "Settings" }).locator(".side-check", { hasText: "Line numbers" }).locator("input").click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  report((await page.locator(".script-editor .line-numbers").count()) > 0, "⌘, opens them too; line numbers back on");
  report((await page.locator(".script-editor .minimap").count()) > 0, "the minimap is on by default");

  // --- community scripts: the list from GitHub (answered here), a preview, Open ---
  const wordCount = readFileSync(new URL("../../community/word-count.js", import.meta.url), "utf8");
  await page.route("https://api.github.com/repos/girafic/script-console/contents/community**", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify([
        { name: "README.md", type: "file", download_url: "https://raw.githubusercontent.com/x/README.md", html_url: "https://github.com/x/README.md" },
        { name: "word-count.js", type: "file", download_url: "https://raw.githubusercontent.com/girafic/script-console/main/community/word-count.js", html_url: "https://github.com/girafic/script-console/blob/main/community/word-count.js" },
      ]),
    }),
  );
  await page.route("https://raw.githubusercontent.com/girafic/script-console/main/community/word-count.js", (route) =>
    route.fulfill({ contentType: "text/plain", body: wordCount }),
  );
  await page.getByRole("button", { name: /^Menu/ }).click();
  await page.locator('.sidebar section[aria-label="Community"]').getByRole("button", { name: "Browse…" }).click();
  const community = page.getByRole("dialog", { name: "Community scripts" });
  await community.locator(".quick-item").first().waitFor({ timeout: 10_000 });
  const listed = await community.locator(".quick-item").allInnerTexts();
  const preview = await community.locator("pre").innerText();
  await community.getByRole("button", { name: "Open", exact: true }).click();
  await page.waitForTimeout(400);
  const openedName = await page.locator("#script-name").inputValue();
  report(
    listed.length === 1 && /Word count/.test(listed[0]) && /Counts the words/.test(listed[0]) && /girafic/.test(listed[0]) && /@name Word count/.test(preview) && openedName === "Word count",
    "Community: the scripts from GitHub (not the README), a preview, Open puts it in the editor",
    { listed, openedName },
  );
  // Back to an untitled script for what follows (the editor now holds "Word count", unsaved).
  await page.locator("#script-name").fill("");

  // --- menu: export this script (a download) ---
  await setCode("return 1;");
  await page.getByRole("button", { name: "Scripts menu" }).click();
  const items = await page.getByRole("menuitem").allInnerTexts();
  report(
    items.join("|") ===
      "Import scripts…|Import from URL…|Export this script|Export all scripts (0)|Copy share link|Copy as Markdown|Earlier versions…|Add to the favourites|Save a copy in this file|Delete this script",
    "the menu",
    items,
  );

  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Export this script" }).click(),
  ]);
  const saved = await file.path().then((p) => import("node:fs").then((fs) => fs.readFileSync(p, "utf8")));
  report(file.suggestedFilename() === "Untitled.js" && saved === "return 1;", "Export this script saves the editor's code as a .js file", [file.suggestedFilename(), saved]);
  await page.keyboard.press("Escape");

  // --- import: files go to the sandbox as new scripts ---
  await page.locator("[data-testid=import-input]").setInputFiles([
    { name: "first.js", mimeType: "text/javascript", buffer: Buffer.from("return 1;") },
    { name: "second.ts", mimeType: "text/plain", buffer: Buffer.from("const n: number = 2;\nreturn n;") },
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") },
  ]);
  await page.waitForTimeout(400);
  const imp = await page.evaluate(() => window.__sent.filter((m) => m?.type === "scripts-import").at(-1) ?? null);
  report(
    imp?.scripts.map((s) => `${s.name}.${s.lang}`).join(",") === "first.js,second.ts",
    "Import sends .js and .ts files as new scripts",
    imp?.scripts.map((s) => s.name),
  );
  report(/Imported 2 scripts; skipped notes\.txt/.test(await page.locator(".notice").innerText()), "and says what it did");

  // --- param(): fields above the editor, their values go with the run ---
  await setCode(`const keep = param("Keep", /^v6/i);
const all = param("All pages", false);
const n = param("Columns", 5, { min: 1, max: 20 });
const c = param("Colour", "#6911d4");
const s = param("Shape", "square", { choices: ["square", "circle"] });
return [keep, all, n, c, s];`);
  const bar = page.getByRole("group", { name: "Script settings" });
  await bar.waitFor({ timeout: 5_000 });
  const labels = await bar.locator(".param").allInnerTexts();
  report(labels.map((l) => l.split("\n")[0].trim()).join("|") === "Keep|All pages|Columns|Colour|Shape", "param() calls show as fields", labels);
  await bar.getByRole("checkbox", { name: "All pages" }).check();
  await bar.getByLabel("Columns").fill("8");
  await bar.getByLabel("Keep").fill("^Icon");
  await bar.getByLabel("Shape").selectOption("circle");
  await page.keyboard.press(`${mod}+Enter`);
  await page.waitForTimeout(400);
  const ran = await lastRun();
  report(
    JSON.stringify(ran?.params) === JSON.stringify({ Keep: "^Icon", "All pages": true, Columns: 8, Shape: "circle" }),
    "a run sends what the fields hold (only what was changed)",
    ran?.params,
  );
  await answer({});
  await bar.getByRole("button", { name: "Reset" }).click();
  await page.waitForTimeout(200);
  const afterReset = [await bar.getByRole("checkbox", { name: "All pages" }).isChecked(), await bar.getByLabel("Columns").inputValue(), await bar.getByLabel("Keep").inputValue()];
  report(afterReset.join() === "false,5,^v6", "Reset puts the code's values back", afterReset);

  // --- ⌘K: run a script by name ---
  await page.locator(".script-editor .monaco-editor").first().click({ position: { x: 140, y: 14 } });
  await page.keyboard.press(`${mod}+KeyK`);
  const quick = page.getByRole("dialog", { name: "Run a script" });
  await quick.waitFor({ timeout: 3_000 });
  await page.keyboard.type("zoom sel");
  const firstHit = await quick.locator(".quick-item").first().getAttribute("data-id");
  report(firstHit === "example:zoom", "⌘K in the editor opens Run a script; typing finds it", firstHit);
  let runsBefore = await page.evaluate(() => window.__sent.filter((m) => m?.type === "run").length);
  await page.keyboard.press("Enter");
  // The editor still holds the settings test's code: it asks before dropping it.
  const discard = page.locator(".confirm-dialog");
  await discard.waitFor({ timeout: 2_000 });
  report(/not saved/.test(await discard.innerText()), "with unsaved edits it asks first");
  await discard.locator("button[data-appearance=primary]").click();
  await page.waitForTimeout(500);
  const quickRun = await lastRun();
  report(
    (await quick.count()) === 0 &&
      (await page.evaluate(() => window.__sent.filter((m) => m?.type === "run").length)) === runsBefore + 1 &&
      /zoomIntoView|viewport/.test(quickRun?.code ?? "") &&
      (await page.locator("#script-name").inputValue()) === "Zoom to the selection",
    "↩ opens the script and runs it",
  );
  await answer({});
  await page.locator(".output").click();
  await page.keyboard.press(`${mod}+KeyK`);
  await quick.waitFor({ timeout: 3_000 });
  await page.keyboard.type("introduction");
  runsBefore = await page.evaluate(() => window.__sent.filter((m) => m?.type === "run").length);
  await page.keyboard.press("Shift+Enter");
  await page.waitForTimeout(400);
  report(
    (await page.locator("#script-name").inputValue()) === "Introduction" &&
      (await page.evaluate(() => window.__sent.filter((m) => m?.type === "run").length)) === runsBefore,
    "⇧↩ only opens it (⌘K also works outside the editor)",
  );
  await page.keyboard.press(`${mod}+KeyK`);
  await quick.waitFor({ timeout: 3_000 });
  await page.keyboard.press("Escape");
  report((await quick.count()) === 0, "Esc closes it");

  // --- ▶ in the menu: run an entry at once ---
  await page.getByRole("button", { name: /^Menu/ }).click();
  const entry = page.locator('.sidebar .side-entry:has([data-id="example:shapes"])');
  await entry.hover();
  const play = entry.getByRole("button", { name: "Run Shapes in one call" });
  report(await play.isVisible(), "hovering an entry in the menu shows ▶");
  let runsNow = await page.evaluate(() => window.__sent.filter((m) => m?.type === "run").length);
  await play.click();
  await page.locator(".confirm-dialog button[data-appearance=primary]").click({ timeout: 1_000 }).catch(() => {});
  await page.waitForTimeout(500);
  report(
    (await page.locator(".sidebar").count()) === 0 &&
      (await page.locator("#script-name").inputValue()) === "Shapes in one call" &&
      (await page.evaluate(() => window.__sent.filter((m) => m?.type === "run").length)) === runsNow + 1,
    "▶ opens the script and runs it",
  );
  const shapesRun = await lastRun();
  report(shapesRun?.changes === true, "a run asks for the list of changes (the setting is on)");

  // --- what a run changed: a list; a click selects the layer in Penpot ---
  await answer({
    changes: {
      scope: "file",
      changed: 1,
      created: 1,
      deleted: 1,
      truncated: 0,
      items: [
        { id: "a", page: "p1", pageName: "Page 1", name: "Card", type: "board", kind: "changed", props: [{ key: "x", from: "0", to: "40" }] },
        { id: "b", page: "p1", pageName: "Page 1", name: "Badge", type: "rectangle", kind: "created", inside: 0 },
        { id: "c", page: "p1", pageName: "Page 1", name: "Old", type: "text", kind: "deleted" },
      ],
    },
  });
  const changes = page.locator(".changes");
  report(
    /1 changed · 1 created · 1 deleted/.test(await changes.innerText()) && /x\s*0\s*→\s*40/.test(await changes.innerText()),
    "the output lists what the run changed",
    (await changes.innerText()).replace(/\n/g, " | ").slice(0, 120),
  );
  await changes.getByRole("button", { name: /Card/ }).click();
  await page.waitForTimeout(200);
  const selectMsg = await page.evaluate(() => window.__sent.filter((m) => m?.type === "select").at(-1) ?? null);
  report(JSON.stringify(selectMsg?.ids) === '["a"]' && selectMsg?.pageId === "p1", "clicking a layer selects it in Penpot", selectMsg);
  await changes.getByRole("button", { name: "Select" }).click();
  await page.waitForTimeout(200);
  const selectAll = await page.evaluate(() => window.__sent.filter((m) => m?.type === "select").at(-1) ?? null);
  report(JSON.stringify(selectAll?.ids) === '["a","b"]', "Select picks all changed and new layers (not the deleted)", selectAll?.ids);

  // --- history: earlier runs, their output, their code ---
  await page.getByRole("button", { name: "History" }).click();
  const hist = page.getByRole("dialog", { name: "Earlier runs" });
  await hist.waitFor({ timeout: 3_000 });
  const rows = await hist.locator(".quick-item .quick-name").allInnerTexts();
  report(rows[0] === "Shapes in one call" && rows.length >= 3, "History lists the runs, newest first", rows.slice(0, 4));
  await hist.locator(".quick-item").nth(1).click();
  const pastBar = page.locator(".past-run");
  await pastBar.waitFor({ timeout: 2_000 });
  report(new RegExp(rows[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(await pastBar.innerText()), "picking one shows its output, with its time and name", await pastBar.innerText());
  await pastBar.getByRole("button", { name: "Open its code" }).click();
  await page.waitForTimeout(300);
  report((await page.locator("#script-name").inputValue()) === rows[1], "Open its code puts that run's code in the editor", await page.locator("#script-name").inputValue());
  await pastBar.getByRole("button", { name: "Latest" }).click();
  report((await page.locator(".past-run").count()) === 0 && (await page.locator(".changes").count()) === 1, "Latest goes back to the newest run");

  // --- code templates: a name and ⇥ ---
  await setCode("");
  await page.locator(".script-editor .monaco-editor").first().click({ position: { x: 140, y: 14 } });
  await page.keyboard.type("forsel");
  await page.waitForTimeout(400);
  await page.keyboard.press("Tab");
  await page.waitForTimeout(300);
  const expanded = (await page.locator(".script-editor .view-lines").innerText()).replace(/\u00a0/g, " ");
  report(/for \(const shape of selection\(\)\) \{/.test(expanded), "forsel then ⇥ puts in the loop over the selection", expanded.slice(0, 60));

  // --- folders and descriptions: "Brand / Swap" files under Brand ---
  await page.evaluate(() =>
    window.postMessage(
      {
        type: "scripts",
        scripts: [
          { id: "s1", name: "Brand / Swap colours", lang: "js", code: "// Swaps the old brand colour for the new one.\nreturn 1;", updatedAt: 1 },
          { id: "s2", name: "Brand / Check contrast", lang: "js", code: "return 2;", updatedAt: 1 },
          { id: "s3", name: "Align all", lang: "js", code: "return 3;", updatedAt: 1 },
        ],
      },
      "*",
    ),
  );
  await page.getByRole("button", { name: /^Menu/ }).click();
  const mine = page.locator(".sidebar section", { has: page.locator("h2", { hasText: "My scripts" }) });
  // The ☆ of each entry (favourites) is not part of its name.
  const mineText = (await mine.innerText()).replace(/\n?☆/g, "").replace(/\n+/g, "|");
  const swapTitle = await mine.locator('[data-id="s1"]').getAttribute("title");
  report(
    /Align all\|Brand\|Check contrast\|Swap colours/.test(mineText) && swapTitle === "Swaps the old brand colour for the new one.",
    "My scripts: no folder first, then the folder; the first comment is the tooltip",
    { mineText, swapTitle },
  );
  await page.keyboard.press("Escape");
  await page.locator(".script-editor .monaco-editor").first().click({ position: { x: 140, y: 14 } });
  await page.keyboard.press(`${mod}+KeyK`);
  await page.getByRole("dialog", { name: "Run a script" }).waitFor({ timeout: 3_000 });
  await page.keyboard.type("brand colour");
  const quickTop = page.locator(".quick-item").first();
  report(
    (await quickTop.getAttribute("data-id")) === "s1" && /Swaps the old brand colour/.test(await quickTop.innerText()),
    "⌘K finds a script by its description too, and shows it",
    await quickTop.innerText(),
  );
  await page.keyboard.press("Escape");

  // --- "Keep the menu open": the menu as a column next to the editor ---
  const setDocked = async (on) => {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const box = page.getByRole("dialog", { name: "Settings" }).locator(".side-check", { hasText: "Keep the menu open" }).locator("input");
    if ((await box.isChecked()) !== on) await box.click();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  };
  await setDocked(true);
  const side = page.locator(".sidebar");
  const sideBox = await side.boundingBox().catch(() => null);
  const editorBox = await page.locator(".script-editor").boundingBox();
  report(
    !!sideBox && (await page.locator(".side-backdrop").count()) === 0 && editorBox.x >= sideBox.x + sideBox.width - 1,
    "with the setting on, the menu stays open beside the editor, not over it",
    { side: sideBox && Math.round(sideBox.width), editorX: Math.round(editorBox.x) },
  );
  await side.locator('[data-id="example:zoom"]').click();
  await page.locator(".confirm-dialog button[data-appearance=primary]").click({ timeout: 1_000 }).catch(() => {});
  await page.waitForTimeout(300);
  report(
    (await side.count()) === 1 && (await page.locator("#script-name").inputValue()) === "Zoom to the selection",
    "picking a script keeps it open",
  );
  // Its width: drag the edge; ← → on the edge; kept after a reload.
  const edge = page.getByRole("separator", { name: "Resize the menu" });
  const widthBefore = (await side.boundingBox()).width;
  const at = await edge.boundingBox();
  await page.mouse.move(at.x + at.width / 2, at.y + 200);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 60, at.y + 200, { steps: 5 });
  await page.mouse.up();
  const dragged = (await side.boundingBox()).width;
  await edge.focus();
  await page.keyboard.press("ArrowLeft");
  const keyed = (await side.boundingBox()).width;
  const editorNow = await page.locator(".script-editor").boundingBox();
  report(
    Math.abs(dragged - widthBefore - 60) <= 3 && Math.abs(dragged - keyed - 16) <= 1 && editorNow.x >= keyed - 1,
    "dragging the menu's edge (or ← →) changes its width, and the editor moves along",
    { before: Math.round(widthBefore), dragged: Math.round(dragged), keyed: Math.round(keyed) },
  );
  await page.reload();
  await page.locator(".script-editor .monaco-editor").waitFor({ timeout: 20_000 });
  await side.waitFor({ timeout: 5_000 });
  report(Math.abs((await side.boundingBox()).width - keyed) <= 1, "the width is kept for next time", Math.round((await side.boundingBox()).width));
  await page.getByRole("button", { name: /^Menu/ }).click();
  report((await side.count()) === 0, "☰ still hides it");
  await page.getByRole("button", { name: /^Menu/ }).click();
  await setDocked(false);
  report((await side.count()) === 0, "switching the setting off closes it");

  // --- openInEditor(): code a script wrote opens in the editor, unsaved ---
  await setCode("return 'edited';");
  await page.evaluate(() =>
    window.postMessage({ type: "open-code", runId: 9999, code: "// Written for you\nreturn 7;", name: "From a script", lang: "js" }, "*"),
  );
  const askOpen = page.locator(".confirm-dialog");
  await askOpen.waitFor({ timeout: 3_000 });
  report(/The run wrote a script, "From a script"/.test(await askOpen.innerText()), "with unsaved edits it asks before opening the script a run wrote");
  await askOpen.locator("button[data-appearance=primary]").click();
  await page.waitForTimeout(300);
  report(
    (await page.locator("#script-name").inputValue()) === "From a script" &&
      /return 7;/.test((await page.locator(".script-editor .view-lines").innerText()).replace(/\u00a0/g, " ")),
    "then opens it, unsaved",
  );

  // --- download(): a file a script saves; an object of files is a zip ---
  const scriptDownload = page.waitForEvent("download", { timeout: 5_000 }).catch(() => null);
  await page.evaluate(() =>
    window.postMessage({ type: "download", name: "boards.zip", data: { "a.svg": "<svg/>", "b/c.txt": "hi" } }, "*"),
  );
  const zipped = await scriptDownload;
  const zipBytes = zipped ? new Uint8Array(readFileSync(await zipped.path())) : new Uint8Array();
  report(
    zipped?.suggestedFilename() === "boards.zip" && zipBytes[0] === 0x50 && zipBytes[1] === 0x4b,
    "download() with an object of files saves a zip",
    zipped?.suggestedFilename(),
  );

  // --- share link: copy it, open it, import it ---
  await setCode("// shared\nreturn 42;");
  await page.locator("#script-name").fill("Answer");
  await page.getByRole("button", { name: "Scripts menu" }).click();
  await page.getByRole("menuitem", { name: "Copy share link" }).click();
  await page.waitForTimeout(300);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  report(link.startsWith(`${PLUGIN_URL}/#s=`), "Copy share link puts a link with the script in it on the clipboard", link.slice(0, 60));
  const viewer = await context.newPage();
  await viewer.goto(link);
  await viewer.locator(".script-editor .monaco-editor").waitFor({ timeout: 20_000 });
  await viewer.locator(".notice").waitFor({ timeout: 5_000 });
  const opened = [
    await viewer.locator("#script-name").inputValue(),
    (await viewer.locator(".script-editor .view-lines").innerText()).replace(/\u00a0/g, " "),
    await viewer.locator(".notice").innerText(),
  ];
  report(opened[0] === "Answer" && /return 42;/.test(opened[1]) && /A shared script/.test(opened[2]), "the link opened in a browser shows the script", opened);
  await viewer.close();
  await setCode("return 'something else';");
  await page.getByRole("button", { name: "Scripts menu" }).click();
  await page.getByRole("menuitem", { name: "Import from URL…" }).click();
  await page.getByRole("textbox", { name: "Address" }).fill(link);
  await page.locator(".confirm-dialog button[data-appearance=primary]").click();
  // The editor had changes: it asks before it drops them.
  await page.locator(".confirm-dialog button[data-appearance=primary]").click();
  await page.waitForTimeout(500);
  const imported = [
    await page.locator("#script-name").inputValue(),
    (await page.locator(".script-editor .view-lines").innerText()).replace(/\u00a0/g, " "),
    await page.locator(".notice").innerText().catch(() => ""),
  ];
  report(
    imported[0] === "Answer" && /return 42;/.test(imported[1]) && /Opened "Answer" from the link/.test(imported[2]),
    "Import from URL with a share link opens the script, unsaved",
    imported,
  );
  await page.getByRole("button", { name: "Scripts menu" }).click();
  await page.getByRole("menuitem", { name: "Copy as Markdown" }).click();
  await page.waitForTimeout(300);
  const md = await page.evaluate(() => navigator.clipboard.readText());
  report(/^\*\*Answer\*\* · \[open in Script Console\]\(http/.test(md) && md.includes("```js\n// shared\nreturn 42;\n```"), "Copy as Markdown", md.slice(0, 80));
} catch (e) {
  report(false, "harness", e.message);
} finally {
  await browser.close();
}
console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
