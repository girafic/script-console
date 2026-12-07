import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { windowCss, withoutReset } from "./window-css";

const css = readFileSync(new URL("../../node_modules/@penpot/plugin-styles/styles.css", import.meta.url), "utf8");

describe("window styles", () => {
  test("plugin-styles without its reset, the rest kept", () => {
    const out = withoutReset(css);
    expect(out).not.toContain("border-width:0;border-style:solid");
    expect(out).not.toContain("ul{list-style:none");
    expect(out).toContain("[data-theme=dark]{color-scheme:dark");
    expect(out).toContain("data-appearance=primary");
    expect(out.length).toBeGreaterThan(css.length - 400);
  });

  test("a version without those rules fails loudly", () => {
    expect(() => withoutReset("[data-theme]{color:red}")).toThrow(/plugin-styles changed/);
  });

  test("Work Sans from data: URLs, one face per weight", () => {
    const out = windowCss(css, { 400: "data:font/woff2;base64,AAA", 700: "data:font/woff2;base64,BBB" });
    expect(out.match(/@font-face/g)?.length).toBe(2);
    expect(out).toContain('font-weight:700;src:url(data:font/woff2;base64,BBB) format("woff2")');
    expect(out).toContain('"Work Sans",system-ui');
  });
});
