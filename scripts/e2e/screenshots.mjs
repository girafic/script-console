// Screenshots of Script Console inside Penpot for the README, and the cover.
//   node scripts/e2e/screenshots.mjs [out-dir]     (default: docs)
//
// It makes a file in the Penpot at PENPOT_URL (see harness.mjs), runs a few
// examples there, takes the panel in light and dark, and deletes the file.
// The cover (scripts/cover.html) gets the dark panel and the pattern the
// Truchet example drew, exported by Penpot.
import { readFileSync } from "node:fs";
import { createFile, deleteFile, hideDevBars, loadPlugin, login, openWorkspace, PLUGIN_URL, ui } from "./harness.mjs";
import { chromium } from "playwright-core";

const out = process.argv[2] ?? "docs";
const browser = await chromium.launch({ channel: "chrome", headless: !process.env.HEADED });
const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await hideDevBars(context);
const page = await context.newPage();
page.on("dialog", (d) => void d.accept());
let file;
try {
  await login(page);
  file = await createFile(page, "Script Console demo");
  await openWorkspace(page, file);
  const frame = await loadPlugin(page);
  const u = ui(page, frame);
  await frame.locator(".script-editor .monaco-editor").waitFor();

  // The panel at its default size, in light.
  const theme = (name) => frame.evaluate((t) => window.postMessage({ type: "theme", content: t }, "*"), name);
  await theme("light");
  await u.json(`penpot.ui.resize(640, 760); return JSON.stringify(1);`);
  await page.waitForTimeout(800);

  await u.json(`const mk = (name, x, show) => { const b = penpot.createBoard(); b.name = name; b.x = x; b.y = 0; b.resize(160, 120); b.showInViewMode = show; return b; };
penpot.currentPage.name = "Screens";
mk("v6 / iPad Mini / Home", 0, true); mk("Icon / star", 200, true); mk("Icon / heart", 400, true);
mk("Icon / bell", 600, true); mk("Settings", 800, true); mk("Profile", 1000, true);
return JSON.stringify(1);`);

  // The modal is a custom element without a box of its own: take its
  // frame (Penpot's title bar and the iframe) from its shadow DOM.
  // With a name it is saved to out/, else only returned.
  const shot = async (name) => {
    await page.waitForTimeout(700);
    const clip = await page.evaluate(() => {
      // Penpot's modal for this plugin (the devenv may show other plugins
      // too): its .inner box holds the title bar and the iframe.
      const box = document
        .querySelector('plugin-modal[title="Script Console"]')
        ?.shadowRoot?.querySelector(".inner")
        ?.getBoundingClientRect();
      return box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
    });
    const target = clip ?? (await page.locator(`iframe[src^="${PLUGIN_URL}"]`).boundingBox());
    return page.screenshot({ path: name ? `${out}/${name}.png` : undefined, clip: target });
  };

  // 1. The forum case: hide boards from view mode, asking first.
  await u.pick("example:hide-boards");
  let before = await u.start();
  await u.question();
  await shot("script-console-ask");
  await u.reply("Yes");
  await u.done(before);
  await shot("script-console-light");
  await theme("dark");
  await shot("script-console-dark");
  await theme("light");

  const exampleCount = await (await u.openSidebar()).locator('[data-id^="example:"]').count();
  await u.closeSidebar();

  // 2. The menu: scripts, examples, reference; a script an agent left in the file.
  await u.json(`penpot.currentFile.setSharedPluginData("script-console", "script:list-boards", JSON.stringify({
  name: "List the boards on this page",
  lang: "js",
  code: 'return penpot.currentPage.root.children.filter(s => s.type === "board").map(b => b.name);',
}));
return JSON.stringify(1);`);
  await u.pick("example:hide-boards");
  const side = await u.openSidebar();
  await side.locator('section[aria-label="Scripts in this file"] .side-item').first().waitFor({ timeout: 5_000 });
  await shot("script-console-menu");
  await u.closeSidebar();

  // 3. A window over the panel: the layer finder, filtered.
  await u.pick("example:find-window");
  before = await u.start();
  const win = frame.locator(".sc-window");
  await win.waitFor({ timeout: 15_000 });
  const inner = frame.frameLocator(".sc-window-frame");
  await inner.locator("input").fill("icon");
  await shot("script-console-window");
  await win.getByRole("button", { name: "Close window" }).click();
  await u.done(before);

  // 4. Images: a badge, optimised in the SVGO window.
  await u.json(`const t = Text("Script Console", { x: 1508, y: 46, fontSize: "20" });
t.fontWeight = "700";
t.fills = [fill("#ffffff")];
const b = Board({ name: "Badge", x: 1400, y: 0, width: 280, height: 120, fills: [fill("#1c3d7a")] },
  Ellipse({ x: 1420, y: 20, width: 80, height: 80, fills: [fill("#7efff5")] }),
  Rectangle({ x: 1440, y: 40, width: 40, height: 40, fills: [fill("#1c3d7a")] }), t);
const c = Board({ name: "Badge, light", x: 1400, y: 160, width: 280, height: 120, fills: [fill("#e9f8f7")] },
  Ellipse({ x: 1420, y: 180, width: 80, height: 80, fills: [fill("#6911d4")] }));
storage.badges = [b.id, c.id];
penpot.selection = [b];
return JSON.stringify(1);`);
  await u.pick("example:svgo");
  before = await u.start();
  await win.waitFor({ timeout: 15_000 });
  const svgo = frame.frameLocator(".sc-window-frame");
  await svgo.locator(".sizes").filter({ hasText: "→" }).waitFor({ timeout: 30_000 });
  // The real lettering: an SVG shown as an image can't load its fonts.
  await svgo.locator("label", { hasText: "Text as paths" }).locator("input").check();
  await svgo.locator(".flash", { hasText: "as paths" }).waitFor({ timeout: 30_000 });
  await svgo.locator(".flash", { hasText: "as paths" }).waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
  await shot("script-console-svgo");
  await svgo.locator("label", { hasText: "Text as paths" }).locator("input").uncheck();
  await win.getByRole("button", { name: "Close window" }).click();
  await u.done(before);

  // 5. The export: both badges as optimised SVGs, each file with its size.
  await u.json(`penpot.selection = storage.badges.map(id => penpot.currentPage.getShapeById(id));
return JSON.stringify(1);`);
  await u.pick("example:export-layers");
  await frame.getByRole("group", { name: "Script settings" }).getByLabel("Format").selectOption("svg");
  await u.run();
  await shot("script-console-export");
  await frame.getByRole("group", { name: "Script settings" }).getByLabel("Format").selectOption("png");

  // 6. For the cover: the Truchet example, in dark, and what it drew.
  await theme("dark");
  await u.json(`penpot.viewport.center = { x: 3000, y: 3000 }; return JSON.stringify(1);`);
  await u.pick("example:truchet");
  before = await u.start();
  await u.done(before);
  // More code, less empty output.
  const handle = frame.getByRole("separator", { name: "Resize editor and output" });
  await handle.focus();
  for (let i = 0; i < 4; i++) await handle.press("ArrowDown");
  const panel = (await shot()).toString("base64");
  // The output shows long strings shortened, so read the PNG in pieces.
  const length = await u.json(`storage.art = Base64.encode(await penpot.selection[0].export({ type: "png", scale: 3 }));
return JSON.stringify(storage.art.length);`);
  let art = "";
  for (let at = 0; at < length; at += 8000) {
    art += await u.json(`return JSON.stringify(storage.art.slice(${at}, ${at + 8000}));`);
  }

  // The cover: scripts/cover.html with both images, 1200 × 630 at 2×.
  const cover = await context.newPage();
  await cover.setViewportSize({ width: 1200, height: 630 });
  const html = readFileSync(new URL("../cover.html", import.meta.url), "utf8")
    .replace("__PANEL__", `data:image/png;base64,${panel}`)
    .replace("__ART__", `data:image/png;base64,${art}`)
    .replace("__EXAMPLES__", String(exampleCount))
    .replace("__ICON__", `data:image/svg+xml;base64,${readFileSync(new URL("../../public/assets/icon.svg", import.meta.url)).toString("base64")}`);
  await cover.setContent(html, { waitUntil: "networkidle" });
  await cover.evaluate(() => document.fonts.ready);
  await cover.screenshot({ path: `${out}/cover.png` });
} finally {
  if (file) await deleteFile(page, file.fileId);
  await browser.close();
}
console.log("saved to", out, "from", PLUGIN_URL);
