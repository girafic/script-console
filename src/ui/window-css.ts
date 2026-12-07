/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// The styles of a script's window (createWindow): Penpot's plugin-styles,
// so `<button data-appearance="primary">`, `.input`, `.select`, the
// checkboxes and the --background-…/--accent-… colours look and switch
// like Penpot's, light or dark. Without plugin-styles' reset (no borders,
// no margins, no list bullets anywhere): plain elements keep looking as
// they do in a browser, so windows written before still look the same.

/** The reset rules at the top of plugin-styles, as 1.7.0 has them. */
const RESET = [
  /html,body\{font-family:[^}]*\}/,
  /body,h1,h2,h3,h4,h5,p,pre\{margin:0\}/,
  /\*,:before,:after\{box-sizing:border-box;border-width:0;border-style:solid\}/,
  /ul\{list-style:none;margin:0;padding:0\}/,
];

/** plugin-styles without its reset; throws when a rule is not where it was (a new version). */
export function withoutReset(css: string): string {
  let out = css;
  for (const rule of RESET) {
    if (!rule.test(out)) throw new Error(`plugin-styles changed: no ${rule.source}`);
    out = out.replace(rule, "");
  }
  return out;
}

/** Work Sans, Penpot's typeface, from data: URLs: a window's page has no origin to load files from. */
export function fontFaces(fonts: Record<number, string>): string {
  return Object.entries(fonts)
    .map(
      ([weight, url]) =>
        `@font-face{font-family:"Work Sans";font-style:normal;font-display:swap;font-weight:${weight};src:url(${url}) format("woff2")}`,
    )
    .join("");
}

/** The whole <style> of a window page. */
export function windowCss(pluginStyles: string, fonts: Record<number, string>): string {
  return `${fontFaces(fonts)}${withoutReset(pluginStyles)}
html,body{margin:0;font:13px/1.4 "Work Sans",system-ui,sans-serif}
body{color:var(--foreground-primary)}`;
}
