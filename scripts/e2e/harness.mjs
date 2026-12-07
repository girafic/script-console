// Drives Script Console inside a real Penpot (the devenv at https://localhost:3449
// by default) with system Chrome through playwright-core.
//
//   PENPOT_URL     Penpot to test against (default https://localhost:3449)
//   PLUGIN_URL     where `vite preview` serves the build (default http://localhost:4410)
//   HEADED=1       show the browser
//
// The login comes from ~/.config/penpot-harness/account.json ({ email, password }).
// It is read here and typed into the login form; it is never printed.

import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const PENPOT_URL = process.env.PENPOT_URL ?? "https://localhost:3449";
export const PLUGIN_URL = process.env.PLUGIN_URL ?? "http://localhost:4410";

let failures = 0;
export function report(ok, what, got) {
  if (!ok) failures++;
  const detail = got === undefined ? "" : `: ${typeof got === "string" ? got : JSON.stringify(got)}`;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail}`);
}
export function failed() {
  return failures;
}

/**
 * While Penpot's own code is being changed, the devenv's shadow-cljs shows
 * compile warnings in a bar over the lower part of the page, on top of the
 * plugin's panel, where it catches the clicks: hide it in every page.
 */
export async function hideDevBars(context) {
  await context.addInitScript(() => {
    const hide = () => {
      const style = document.createElement("style");
      style.textContent =
        "#shadow-hud-container, #shadow-hud-loading-container, #shadow-connection-error { display: none !important; }";
      document.head.append(style);
    };
    if (document.head) hide();
    else document.addEventListener("DOMContentLoaded", hide);
  });
}

export async function launch() {
  // The devenv's certificate is self-signed; skipping the check also avoids
  // ERR_CERT_VERIFIER_CHANGED, which breaks loading when the system's
  // certificate settings change while the browser runs.
  const browser = await chromium.launch({
    channel: "chrome",
    headless: !process.env.HEADED,
    args: ["--ignore-certificate-errors", "--disable-component-update"],
  });
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  await hideDevBars(context);
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log("  [page error]", e.message));
  return { browser, context, page };
}

export async function login(page) {
  const account = JSON.parse(readFileSync(join(homedir(), ".config/penpot-harness/account.json"), "utf8"));
  // The devenv's login page now and then does not render (its many script
  // files fail to load, e.g. with ERR_CERT_VERIFIER_CHANGED): load it again,
  // really again (the same URL alone would not reload), up to three times.
  for (let attempt = 1; ; attempt++) {
    try {
      if (attempt > 1) await page.goto("about:blank");
      await page.goto(`${PENPOT_URL}/#/auth/login`);
      await page.locator("input[name=email]").fill(account.email, { timeout: 30_000 });
      await page.locator("input[name=password]").fill(account.password);
      await page.locator("button[type=submit]").click();
      await page.waitForURL(/dashboard/, { timeout: 30_000 });
      return;
    } catch (e) {
      if (attempt >= 3) throw e;
    }
  }
}

/** Penpot's RPC API, called from the logged-in page. */
export async function rpc(page, command, params = {}) {
  return page.evaluate(
    async ({ command, params }) => {
      const res = await fetch(`/api/rpc/command/${command}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(params),
        credentials: "include",
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`${command}: ${res.status} ${text.slice(0, 300)}`);
      return text ? JSON.parse(text) : null;
    },
    { command, params },
  );
}

/** A new, empty file in the harness account's drafts; returns { teamId, fileId }. */
export async function createFile(page, name) {
  const profile = await rpc(page, "get-profile");
  const projectId = profile.defaultProjectId;
  const teamId = profile.defaultTeamId;
  const file = await rpc(page, "create-file", { name, projectId });
  return { teamId, fileId: file.id };
}

/**
 * Waits until the server's copy of the file passes `check(data)`. Penpot
 * saves 3 s after the last change, so scripts run back to back keep it from
 * saving; a reload before that may lose the changes.
 */
export async function waitPersisted(page, fileId, check, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const file = await rpc(page, "get-file", { id: fileId });
    if (file?.data && check(file.data)) return;
    await page.waitForTimeout(500);
  }
  throw new Error("Penpot did not save the file in time.");
}

export async function deleteFile(page, fileId) {
  try {
    await rpc(page, "delete-file", { id: fileId });
  } catch (e) {
    console.log("  [cleanup]", e.message);
  }
}

export async function openWorkspace(page, { teamId, fileId }) {
  await page.goto(`${PENPOT_URL}/#/workspace?team-id=${teamId}&file-id=${fileId}`);
  await page.waitForFunction(() => typeof globalThis.ɵloadPluginByUrl === "function", null, { timeout: 60_000 });
  // The workspace is usable once the viewport is there.
  await page.locator(".viewport, [class*=viewport]").first().waitFor({ timeout: 60_000 });
}

/**
 * Installs the plugin from PLUGIN_URL through Penpot's plugin manager, the way
 * a user does (permissions are only granted to installed plugins), opens it
 * and returns its iframe.
 */
export async function loadPlugin(page) {
  // Labels depend on the account's language, so use structure and both
  // English and German names.
  await page.locator('[aria-label^="Plugins"]').first().click();
  const dialog = page.locator("[class*=plugin-management]");
  const input = dialog.locator("input").first();
  await input.waitFor({ timeout: 15_000 });
  // The global manifest (Penpot 2.20+: across files and the dashboard); Penpot
  // allows it from localhost. MANIFEST=manifest.json tests the hosted one.
  const manifestUrl = `${PLUGIN_URL}/${process.env.MANIFEST ?? "global/manifest.json"}`;
  // Penpot knows a plugin by its name and address and keeps the first
  // manifest it installed: a Script Console installed from the other
  // manifest goes first, else it would stay without (or with) global scope.
  const profile = await rpc(page, "get-profile").catch(() => null);
  const entries = Object.values(profile?.props?.plugins?.data ?? {});
  // Any other Script Console (another manifest, or another address) goes too:
  // two of the same name, and the list opens the wrong one.
  if (entries.some((p) => p.name === "Script Console" && p.url !== manifestUrl)) {
    const row = page.locator("[class*=plugins-list-element]", { hasText: "Script Console" });
    for (let i = 0; i < 5 && (await row.count()) > 0; i++) {
      await row.first().locator("button[class*=icon-button]").click();
      // Penpot asks first: "Remove plugin" / "Plugin entfernen".
      await page.getByRole("button", { name: /^(Remove plugin|Plugin entfernen)$/ }).click({ timeout: 5_000 });
      await page.waitForTimeout(600);
    }
    // The confirmation closed the plugin manager: open it again.
    if ((await dialog.count()) === 0) await page.locator('[aria-label^="Plugins"]').first().click();
    await input.waitFor({ timeout: 15_000 });
  }
  await input.fill(manifestUrl);
  await dialog.getByRole("button", { name: /^(Install|Installieren)$/ }).click();
  const allow = page.getByRole("button", { name: /^(Allow|Erlauben)$/ });
  try {
    await allow.waitFor({ timeout: 8_000 });
    await allow.click();
  } catch {
    // Already installed with the same permissions: no dialog.
  }
  // Installing opens the plugin in current Penpot; if not, open it from the list.
  const open = page
    .locator("[class*=plugins-list-element]", { hasText: "Script Console" })
    .getByRole("button", { name: /^(Open|Öffnen)$/ });
  if (!page.frames().some((f) => f.url().startsWith(PLUGIN_URL))) {
    try {
      await open.click({ timeout: 5_000 });
    } catch {
      // It opened by itself in the meantime.
    }
  }
  const deadline = Date.now() + 30_000;
  let nextTry = Date.now() + 6_000;
  while (Date.now() < deadline) {
    const frame = page.frames().find((f) => f.url().startsWith(PLUGIN_URL));
    if (frame) {
      await frame.waitForLoadState("domcontentloaded");
      return frame;
    }
    // Now and then the plugin does not open (e.g. right after it closed
    // itself): open it again from the plugin list.
    if (Date.now() > nextTry) {
      nextTry = Date.now() + 6_000;
      if ((await dialog.count()) === 0) await page.locator('[aria-label^="Plugins"]').first().click().catch(() => {});
      await open.click({ timeout: 3_000 }).catch(() => {});
    }
    await page.waitForTimeout(200);
  }
  throw new Error("The plugin iframe did not appear.");
}

/** Drives the Script Console UI inside the plugin iframe. */
export function ui(page, frame) {
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const runs = async () => Number(await frame.locator(".output").getAttribute("data-runs"));
  return {
    async setCode(code) {
      await frame.locator(".script-editor .monaco-editor").first().click({ position: { x: 140, y: 14 } });
      await page.keyboard.press(`${mod}+KeyA`);
      await page.keyboard.press("Delete");
      await paste(frame, code);
    },
    /** Starts what is in the editor (or `code`) with ⌘↩ and returns at once. */
    async start(code) {
      if (code !== undefined) await this.setCode(code);
      const before = await runs();
      await frame.locator(".script-editor .monaco-editor").first().click({ position: { x: 140, y: 14 } });
      await page.keyboard.press(`${mod}+Enter`);
      return before;
    },
    /** Waits for the run started after `before` to finish; returns status and output text. */
    async done(before, timeout = 60_000) {
      await frame.waitForFunction(
        (b) => Number(document.querySelector(".output")?.dataset.runs) > b,
        before,
        { timeout },
      );
      return {
        ok: (await frame.locator(".status-ok").count()) > 0,
        status: await frame.locator(".status").innerText(),
        output: await frame.locator(".output-body").innerText(),
      };
    },
    /** Runs what is in the editor (or `code`) with ⌘↩; returns status and output text. */
    async run(code) {
      const before = await this.start(code);
      await frame.waitForFunction(
        (b) => Number(document.querySelector(".output")?.dataset.runs) > b,
        before,
        { timeout: 60_000 },
      );
      return {
        ok: (await frame.locator(".status-ok").count()) > 0,
        status: await frame.locator(".status").innerText(),
        output: await frame.locator(".output-body").innerText(),
      };
    },
    /** Runs code that returns JSON.stringify(...) and parses the shown result. */
    async json(code) {
      const r = await this.run(code);
      if (!r.ok) {
        const text = await frame.locator(".script-editor .view-lines").innerText();
        throw new Error(`script failed: ${r.output.slice(0, 300)}\n--- editor ---\n${text}`);
      }
      const shown = (await frame.locator(".result-tree").innerText()).trim();
      return JSON.parse(JSON.parse(shown));
    },
    /** Waits for a confirm()/prompt() question and returns its text. */
    async question() {
      const block = frame.locator(".ask-block");
      await block.waitFor({ timeout: 15_000 });
      return frame.locator(".ask-question").innerText();
    },
    async reply(label) {
      await frame.locator(".ask-block").getByRole("button", { name: label, exact: true }).click();
    },
    async menu(label) {
      await frame.getByRole("button", { name: "Scripts menu" }).click();
      // menuitem or menuitemcheckbox
      await frame.locator("[role=menu] button", { hasText: label }).click();
      await this.acceptConfirm();
    },
    /** Opens the ☰ menu (if closed) and returns its panel. */
    async openSidebar() {
      if ((await frame.locator(".sidebar").count()) === 0) {
        await frame.getByRole("button", { name: /^Menu/ }).click();
        await frame.locator(".sidebar").waitFor();
      }
      return frame.locator(".sidebar");
    },
    async closeSidebar() {
      if ((await frame.locator(".sidebar").count()) > 0) {
        // Click the dimmed area to the right of the menu, as a user would.
        const box = await frame.locator(".side-backdrop").boundingBox();
        await frame.locator(".side-backdrop").click({ position: { x: box.width - 10, y: box.height / 2 } });
        await frame.locator(".sidebar").waitFor({ state: "detached", timeout: 5_000 });
      }
    },
    /** The names under "My scripts". */
    async saved() {
      const side = await this.openSidebar();
      const names = await side.locator("section", { has: frame.locator("h2", { hasText: "My scripts" }) }).locator(".side-item .side-item-label").allInnerTexts();
      await this.closeSidebar();
      return names;
    },
    /** Answers the plugin's own confirm dialog with its confirm button, if it shows. */
    async acceptConfirm() {
      const dialog = frame.locator(".confirm-dialog");
      try {
        await dialog.waitFor({ timeout: 600 });
      } catch {
        return false;
      }
      await dialog.locator("button[data-appearance=primary]").click();
      await dialog.waitFor({ state: "detached" });
      return true;
    },
    /** Opens a saved script or an example by its id ("__new" for a new script). */
    async pick(id) {
      const side = await this.openSidebar();
      if (id === "__new") await side.getByRole("button", { name: "New script" }).click();
      else await side.locator(`[data-id="${id}"]`).click();
      await this.acceptConfirm();
      await page.waitForTimeout(300);
    },
    /** Opens a saved script by its name. */
    async pickByName(name) {
      const side = await this.openSidebar();
      await side.locator("section", { has: frame.locator("h2", { hasText: "My scripts" }) }).locator(".side-item", { hasText: name }).first().click();
      await this.acceptConfirm();
      await page.waitForTimeout(300);
    },
    /** Opens the settings dialog and returns it. */
    async openSettings() {
      await frame.getByRole("button", { name: "Settings", exact: true }).click();
      const dialog = frame.getByRole("dialog", { name: "Settings" });
      await dialog.waitFor();
      return dialog;
    },
    async closeSettings() {
      await frame.getByRole("button", { name: "Close settings" }).click();
      await frame.getByRole("dialog", { name: "Settings" }).waitFor({ state: "detached" });
    },
    /** Flips a checkbox in the settings. */
    async setting(label) {
      const dialog = await this.openSettings();
      await dialog.locator(".side-check", { hasText: label }).locator("input").click();
      await this.closeSettings();
    },
  };
}

/**
 * Puts text into the focused Monaco editor as a paste. Typed input (even
 * keyboard.insertText) goes through auto-indent and auto-closing brackets.
 */
export async function paste(frameOrPage, text) {
  await frameOrPage.evaluate((t) => {
    const data = new DataTransfer();
    data.setData("text/plain", t);
    document.activeElement.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, text);
}
