/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { Lang } from "../protocol";

export interface Example {
  id: string;
  name: string;
  /** The heading it is listed under in the menu. */
  group: string;
  lang: Lang;
  code: string;
}

/** What a new script starts with. */
export const NEW_SCRIPT = `// Script Console has the same globals as the Penpot MCP's execute_code:
// penpot, penpotUtils, storage and console. \`return\` a value to see it below.
// Run with ⌘↩, stop with ⌘. (Ctrl+↩ / Ctrl+. on Windows and Linux).
// The API button shows everything a script can use; ⌘-click a name to jump there.

return penpot.selection.map(s => ({ id: s.id, name: s.name, type: s.type }));
`;

const hideBoards = `// Hides boards from view mode (the prototype) on the open page: every
// board whose name matches "Hide" and not "Keep", also boards inside other
// boards. Set them in the bar above the editor (param() makes those fields).
// "All pages" does it on every page: Penpot lets a plugin change only the
// open page, so the script opens each page that needs a change and comes
// back to where you were.
// It asks before it changes anything; one ⌘Z in Penpot takes it all back.
const HIDE = param("Hide boards named", /.*/);              // e.g. ^Icon \\/
const KEEP = param("Keep", /^v6 \\/ iPad Mini/);
const ALL_PAGES = param("All pages", false);

// First find them all, then ask, then change.
const pages = ALL_PAGES
  ? penpotUtils.getPages().map(({ id }) => penpotUtils.getPageById(id))
  : [penpot.currentPage];
const plan = [];
for (const page of pages) {
  const boards = penpotUtils.findShapes(s =>
    s.type === "board" && s.showInViewMode && HIDE.test(s.name) && !KEEP.test(s.name), page.root);
  if (boards.length > 0) plan.push({ page, boards });
}
const count = plan.reduce((n, p) => n + p.boards.length, 0);
if (count === 0) return "Nothing to hide.";
print(plan.map(p => \`\${p.page.name}: \${p.boards.map(b => b.name).join(", ")}\`).join("\\n"));
const plural = (n, word) => \`\${n} \${word}\${n === 1 ? "" : "s"}\`;
if (!(await confirm(\`Hide \${plural(count, "board")} on \${plural(plan.length, "page")} from view mode?\`))) {
  return "Nothing changed.";
}

const start = penpot.currentPage;
for (const { page, boards } of plan) {
  await openPage(page);
  for (const board of boards) board.showInViewMode = false;
}
if (start && penpot.currentPage?.id !== start.id) await openPage(start);
return plan.map(p => ({ page: p.page.name, hidden: p.boards.map(b => b.name) }));

async function openPage(page) {
  await penpot.openPage(page);
  // Older Penpot versions return before the page has switched.
  for (let i = 0; i < 100 && penpot.currentPage?.id !== page.id; i++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
`;

const designCheck = `// Checks the open page, or the selected layers, the way a design system
// would, and lists what it finds in a window. Click a line to select that
// layer and zoom to it. It looks for:
// - colours from no library (fills and strokes), and colours, corner radii,
//   gaps and paddings that match a design token of an active set but don't
//   use it;
// - positions and sizes off the grid, measured from the board they are in
//   ("Grid" 1: not on whole pixels);
// - text whose font, size and weight match no typography of a library,
//   with the nearest one;
// - layers that still have a name Penpot gave them, like "Rectangle 12".
// "Fix" links the colours that match a library colour and applies the
// tokens that match; "Snap" moves and sizes the layers onto the grid. Each
// line has its own button too; the nearest typography is only given that
// way, one text at a time, since it changes how the text looks.
// Layers inside component copies are left out: their main is checked.
// It changes nothing unless you click one of those buttons.
const GRID = param("Grid (px)", 8, { min: 1, max: 32, step: 1 });
const ONLY_SELECTION = param("Only the selection", false);
const CHECK_COLOURS = param("Colours", true);
const CHECK_TOKENS = param("Tokens", true);
const IGNORE_BW = param("Ignore black and white", true);
const CHECK_GRID = param("Grid", true);
const CHECK_TEXT = param("Text styles", true);
const CHECK_NAMES = param("Default names", true);

const libraries = [penpot.library.local, ...penpot.library.connected];
const colourKey = (hex, opacity) => \`\${(hex ?? "").toLowerCase()}/\${Math.round((opacity ?? 1) * 100)}\`;
const libraryColours = new Map();
for (const library of libraries) {
  for (const c of library.colors) if (c.color) libraryColours.set(colourKey(c.color, c.opacity), c);
}
const typographies = libraries.flatMap(library => library.typographies);
const typographiesById = new Map(typographies.map(t => [t.id, t]));
// The library typography closest to a text: the same font first, then the
// nearest size, then the nearest weight.
const nearestTypography = (family, size, weight) => {
  let best = null, score = Infinity;
  for (const t of typographies) {
    const d = (t.fontFamily === family ? 0 : 1000) + Math.abs(Number(t.fontSize) - Number(size)) * 10 + Math.abs(Number(t.fontWeight) - Number(weight)) / 100;
    if (d < score) [best, score] = [t, d];
  }
  return best;
};
const named = c => (c.path ? \`\${c.path} / \${c.name}\` : c.name);
// The tokens of the active sets: colours by value, radii and spacing by number.
const tokens = (() => {
  try {
    return penpot.library.local.tokens.sets.filter(set => set.active).flatMap(set => set.tokens);
  } catch {
    return [];
  }
})();
const colourTokens = new Map();
const radiusTokens = new Map();
const spacingTokens = new Map();
for (const t of tokens) {
  const v = t.resolvedValue;
  if (t.type === "color" && typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)) colourTokens.set(v.toLowerCase(), t);
  if (t.type === "borderRadius" && typeof v === "number") radiusTokens.set(v, t);
  if (t.type === "spacing" && typeof v === "number") spacingTokens.set(v, t);
}
const tokensById = new Map(tokens.map(t => [t.id, t]));
const DEFAULT_NAME = /^(rectangle|ellipse|board|group|path|image|text|union|difference|intersection|exclude|flatten|line|arrow|curve|polygon|star|svg)(\\s*\\d+)?$/i;
const root = penpot.currentPage.root;

// The selection as it was at the start: clicking a finding selects that layer.
const scope = ONLY_SELECTION ? selection().map(s => s.id) : null;
const layersToCheck = () => {
  if (!scope) return find(() => true);
  const seen = new Map();
  for (const id of scope) {
    const s = penpot.currentPage.getShapeById(id);
    if (s) for (const x of [s, ...penpotUtils.findShapes(() => true, s)]) seen.set(x.id, x);
  }
  return [...seen.values()];
};
// Inside a component copy, but not its top: what the main says.
const insideCopy = s => s.isComponentCopyInstance() && s.componentHead()?.id !== s.id;
const boardOf = s => {
  for (let p = s.parent; p && p.id !== root.id; p = p.parent) if (p.type === "board") return p;
  return null;
};
const plain = hex => IGNORE_BW && /^#(000000|ffffff|000|fff)$/i.test(hex ?? "");
const onGrid = v => (GRID <= 1 ? Math.round(v) : Math.round(v / GRID) * GRID);
const offGrid = v => Math.abs(v - onGrid(v)) > (GRID <= 1 ? 0.01 : 0.001);
const short = v => String(Math.round(v * 100) / 100);

// A layout's spacing, the token property for it, and its name here.
const SPACING = [
  ["rowGap", "rowGap", "row gap"], ["columnGap", "columnGap", "column gap"],
  ["topPadding", "paddingTop", "top padding"], ["rightPadding", "paddingRight", "right padding"],
  ["bottomPadding", "paddingBottom", "bottom padding"], ["leftPadding", "paddingLeft", "left padding"],
];

function check() {
  const findings = [];
  const add = (kind, s, detail, fix = null) => findings.push({ kind, id: s.id, name: s.name, detail, fix });
  for (const s of layersToCheck()) {
    if (insideCopy(s)) continue;
    const applied = s.tokens ?? {};
    if (CHECK_COLOURS || CHECK_TOKENS) {
      const paints = [
        ...(Array.isArray(s.fills) ? s.fills : []).map((f, index) => ({ what: "fills", index, hex: f.fillColor, opacity: f.fillOpacity, ref: f.fillColorRefId, prop: "fill" })),
        ...(Array.isArray(s.strokes) ? s.strokes : []).map((f, index) => ({ what: "strokes", index, hex: f.strokeColor, opacity: f.strokeOpacity, ref: f.strokeColorRefId, prop: "strokeColor" })),
      ];
      for (const p of paints) {
        if (!p.hex || p.ref || plain(p.hex) || applied[p.prop]) continue;
        const label = p.what === "fills" ? "fill" : "stroke";
        // Only the first fill and stroke take a token.
        const token = CHECK_TOKENS && p.index === 0 ? colourTokens.get(p.hex.toLowerCase()) : null;
        const colour = libraryColours.get(colourKey(p.hex, p.opacity));
        if (token) add("token", s, \`\${label} \${p.hex} is the token "\${token.name}", but doesn't use it\`, { token: token.id, props: [p.prop] });
        else if (!CHECK_COLOURS) continue;
        else if (colour) add("colour", s, \`\${label} \${p.hex} is "\${named(colour)}", but not linked\`, { colour: colour.id, what: p.what, index: p.index });
        else add("colour", s, \`\${label} \${p.hex} is in no library\${colourTokens.size > 0 ? " and no token" : ""}\`);
      }
    }
    if (CHECK_TOKENS && radiusTokens.size > 0 && s.borderRadius > 0 && !applied.borderRadiusTopLeft) {
      const token = radiusTokens.get(s.borderRadius);
      add("token", s, token ? \`radius \${s.borderRadius} is the token "\${token.name}", but doesn't use it\` : \`radius \${s.borderRadius} matches no token\`,
        token ? { token: token.id, props: ["borderRadiusTopLeft", "borderRadiusTopRight", "borderRadiusBottomRight", "borderRadiusBottomLeft"] } : null);
    }
    // Gaps and paddings of a flex or grid layout.
    const layout = s.type === "board" ? (s.flex ?? s.grid) : null;
    if (CHECK_TOKENS && spacingTokens.size > 0 && layout) {
      const byToken = new Map();
      const loose = [];
      for (const [key, prop, label] of SPACING) {
        const v = layout[key];
        if (!(v > 0) || applied[prop]) continue;
        const token = spacingTokens.get(v);
        if (!token) loose.push(\`\${label} \${v}\`);
        else byToken.set(token, [...(byToken.get(token) ?? []), [prop, label, v]]);
      }
      for (const [token, list] of byToken) {
        add("token", s, \`\${list.map(([, label]) => label).join(", ")} \${list[0][2]} is the token "\${token.name}", but doesn't use it\`, { token: token.id, props: list.map(([prop]) => prop) });
      }
      if (loose.length > 0) add("token", s, \`\${loose.join(", ")}: no spacing token has \${loose.length === 1 ? "this value" : "these values"}\`);
    }
    if (CHECK_GRID && s.type !== "group" && s.type !== "path" && s.rotation % 90 === 0) {
      const board = boardOf(s);
      const ox = board?.x ?? 0, oy = board?.y ?? 0;
      const values = { x: s.x - ox, y: s.y - oy };
      if (["board", "rectangle", "ellipse", "image"].includes(s.type)) Object.assign(values, { width: s.width, height: s.height });
      const off = Object.entries(values).filter(([, v]) => offGrid(v));
      if (off.length > 0) {
        const snap = { x: ox + onGrid(values.x), y: oy + onGrid(values.y) };
        if ("width" in values) Object.assign(snap, { width: Math.max(GRID, onGrid(values.width)), height: Math.max(GRID, onGrid(values.height)) });
        add("grid", s, \`\${off.map(([k, v]) => \`\${k} \${short(v)}\`).join(", ")} \${GRID <= 1 ? "not on whole pixels" : \`off the \${GRID} px grid\`}\`, { snap });
      }
    }
    if (CHECK_TEXT && s.type === "text" && typographies.length > 0) {
      const { fontFamily, fontSize, fontWeight } = s;
      if ([fontFamily, fontSize, fontWeight].includes("mixed")) {
        add("text", s, "several styles in one text");
      } else if (!typographies.some(t => t.fontFamily === fontFamily && String(t.fontSize) === String(fontSize) && String(t.fontWeight) === String(fontWeight))) {
        const near = nearestTypography(fontFamily, fontSize, fontWeight);
        add("text", s, \`\${fontFamily} \${fontSize}/\${fontWeight} matches no typography\${near ? \`; nearest: "\${named(near)}", \${near.fontFamily} \${near.fontSize}/\${near.fontWeight}\` : ""}\`,
          near ? { typography: near.id, one: true } : null);
      }
    }
    if (CHECK_NAMES && DEFAULT_NAME.test(s.name.trim())) add("name", s, \`still named "\${s.name}"\`);
  }
  return findings;
}

// Links library colours and applies tokens, keeping the rest of each fill or stroke.
function fix(findings) {
  const colours = new Map(libraries.flatMap(library => library.colors.map(c => [c.id, c])));
  let fixed = 0;
  for (const f of findings) {
    const shape = f.fix && penpot.currentPage.getShapeById(f.id);
    if (!shape) continue;
    if (f.fix.typography) {
      const typography = typographiesById.get(f.fix.typography);
      if (!typography) continue;
      typography.applyToText(shape);
      fixed++;
    } else if (f.fix.token) {
      const token = tokensById.get(f.fix.token);
      if (!token) continue;
      token.applyToShapes([shape], f.fix.props);
      fixed++;
    } else if (f.fix.colour) {
      const colour = colours.get(f.fix.colour);
      if (!colour) continue;
      const list = [...shape[f.fix.what]];
      if (f.fix.what === "fills") {
        const { fillColor, fillOpacity, fillColorRefId, fillColorRefFile } = colour.asFill();
        list[f.fix.index] = { ...list[f.fix.index], fillColor, fillOpacity, fillColorRefId, fillColorRefFile };
      } else {
        const { strokeColor, strokeOpacity, strokeColorRefId, strokeColorRefFile } = colour.asStroke();
        list[f.fix.index] = { ...list[f.fix.index], strokeColor, strokeOpacity, strokeColorRefId, strokeColorRefFile };
      }
      shape[f.fix.what] = list;
      fixed++;
    }
  }
  return fixed;
}

// Moves and sizes the layers onto the grid.
function snap(findings) {
  let snapped = 0;
  for (const f of findings) {
    const shape = f.fix?.snap && penpot.currentPage.getShapeById(f.id);
    if (!shape) continue;
    const { x, y, width, height } = f.fix.snap;
    if (width !== undefined) shape.resize(width, height);
    shape.x = x;
    shape.y = y;
    snapped++;
  }
  return snapped;
}

if (scope && scope.length === 0) return "Select the layers to check, or switch \\"Only the selection\\" off.";
let findings = check();
const notes = [];
if (CHECK_TEXT && typographies.length === 0) notes.push("No typographies in the libraries, so text styles were not checked.");
if (CHECK_TOKENS && tokens.length === 0) notes.push("No active token sets, so tokens were not checked.");
const count = kind => findings.filter(f => f.kind === kind).length;
const summary = () => \`Colours \${count("colour")}, tokens \${count("token")}, grid \${count("grid")}, text styles \${count("text")}, default names \${count("name")}\`;
print(summary());
if (findings.length === 0) return notes.length > 0 ? \`Nothing found. \${notes.join(" ")}\` : "Nothing found.";

const win = createWindow({ title: \`Design check · \${findings.length} found\`, width: 480, height: 580 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    .top { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 10px 12px; border-bottom: 1px solid #8f9da355; }
    .top span { flex: 1; min-width: 150px; opacity: .75; }
    .list { overflow: auto; flex: 1; padding: 0 6px 12px; }
    h3 { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; opacity: .6; margin: 14px 8px 4px; }
    .row { padding: 5px 8px; border-radius: 6px; cursor: pointer; }
    .row:hover { background: #8f9da333; }
    .row b { font-weight: 600; }
    .row small { display: block; opacity: .7; }
    .note { padding: 8px 12px; opacity: .7; }
    button { font: inherit; padding: 5px 10px; border-radius: 6px; border: 1px solid #6911d4; background: #6911d4; color: #fff; cursor: pointer; }
    .row button { float: right; margin-left: 8px; padding: 2px 8px; font-size: 11px; background: transparent; color: inherit; border-color: #8f9da388; }
    .row button:hover { border-color: #6911d4; }
  \`));
  const TITLES = { colour: "Colours", token: "Tokens", grid: "Grid", text: "Text styles", name: "Default names" };
  const top = el("div", { class: "top" });
  const list = el("div", { class: "list" });
  w.document.body.append(top, list);
  const show = ({ findings, notes }) => {
    const fixable = findings.filter(f => f.fix && !f.fix.snap && !f.fix.one).length;
    const snappable = findings.filter(f => f.fix?.snap).length;
    top.replaceChildren(el("span", null, findings.length === 0 ? "Nothing left." : \`\${findings.length} found. Click one to select it.\`));
    if (fixable > 0) top.append(el("button", { onclick: () => w.send({ fix: true }) }, \`Fix \${fixable}\`));
    if (snappable > 0) top.append(el("button", { onclick: () => w.send({ snap: true }) }, \`Snap \${snappable} to the grid\`));
    list.replaceChildren(...notes.map(n => el("div", { class: "note" }, n)));
    for (const kind of Object.keys(TITLES)) {
      const some = findings.filter(f => f.kind === kind);
      if (some.length === 0) continue;
      list.append(el("h3", null, \`\${TITLES[kind]} (\${some.length})\`),
        ...some.map(f => {
          const own = !f.fix ? [] : [el("button", { onclick: e => { e.stopPropagation(); w.send({ one: f.i }); } },
            f.fix.snap ? "Snap" : f.fix.typography ? "Use it" : f.fix.token ? "Use the token" : "Link")];
          return el("div", { class: "row", onclick: () => w.send({ select: f.id }) }, ...own, el("b", null, f.name), el("small", null, f.detail));
        }));
    }
  };
  w.onmessage = ({ data }) => show(data);
});
const refresh = () => win.send({ findings: findings.map((f, i) => ({ ...f, i })), notes });
refresh();
win.onmessage = ({ data }) => {
  if (data.select) {
    const shape = penpot.currentPage.getShapeById(data.select);
    if (shape) {
      penpot.selection = [shape];
      viewport.focus(shape);
    }
  }
  if (data.one !== undefined) {
    const f = findings[data.one];
    if (f?.fix) {
      if (f.fix.snap) snap([f]);
      else fix([f]);
      print(\`\${f.name}: \${f.fix.snap ? "snapped to the grid" : f.fix.typography ? \`"\${named(typographiesById.get(f.fix.typography))}" applied\` : f.fix.token ? "token applied" : "colour linked"}\`);
    }
    findings = check();
    refresh();
  }
  if (data.fix || data.snap) {
    const done = data.fix ? fix(findings.filter(f => !f.fix?.one)) : snap(findings);
    print(data.fix ? \`Fixed \${done}: library colours linked, tokens applied.\` : \`Snapped \${done} to the grid.\`);
    findings = check();
    refresh();
  }
};
await win;
return { colours: count("colour"), tokens: count("token"), grid: count("grid"), textStyles: count("text"), defaultNames: count("name") };
`;

const componentsUsage = `// Where each component is used: the components of this file's library and
// of the connected ones, with how many copies each has in this file and on
// which pages; "unused" ones have none. Click a component to select its
// copies on this page (or its main, if that is here). "Swap" puts another
// component in place of all its copies on this page; Penpot keeps where
// they are. It reads every page, but changes only the open one.
const libraries = [penpot.library.local, ...penpot.library.connected];
const components = new Map();
for (const library of libraries) {
  for (const c of library.components) {
    components.set(c.id, { c, library: library.id === penpot.library.local.id ? "This file" : library.name });
  }
}
if (components.size === 0) return "There are no components in this file's library or the connected ones.";
const label = c => (c.path ? \`\${c.path} / \${c.name}\` : c.name);

// The top layer of each copy, with the component it comes from.
function copiesOn(page) {
  const found = [];
  for (const s of penpotUtils.findShapes(s => s.isComponentCopyInstance() && s.componentHead()?.id === s.id, page.root)) {
    let id = null;
    try {
      id = s.component()?.id ?? null;
    } catch {
      // A copy from a library that is no longer connected.
    }
    if (id) found.push({ shape: s, id });
  }
  return found;
}

function survey() {
  const uses = new Map([...components.keys()].map(id => [id, { total: 0, pages: new Map() }]));
  for (const { id } of penpotUtils.getPages()) {
    const page = penpotUtils.getPageById(id);
    for (const copy of copiesOn(page)) {
      const use = uses.get(copy.id);
      if (!use) continue;
      use.total++;
      use.pages.set(page.name, (use.pages.get(page.name) ?? 0) + 1);
    }
  }
  return [...components.values()]
    .map(({ c, library }) => {
      const use = uses.get(c.id);
      return {
        id: c.id,
        label: label(c),
        library,
        copies: use.total,
        pages: [...use.pages].map(([name, n]) => \`\${name} \${n}\`).join(", "),
      };
    })
    .sort((a, b) => (a.copies === 0) - (b.copies === 0) || a.library.localeCompare(b.library) || a.label.localeCompare(b.label));
}

let rows = survey();
const unused = rows.filter(r => r.copies === 0).length;
print(\`\${rows.length} components, \${unused} without copies in this file\`);

const win = createWindow({ title: "Components", width: 480, height: 580 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    .top { display: flex; gap: 10px; align-items: center; padding: 10px 12px; border-bottom: 1px solid #8f9da355; }
    .top input[type=search] { flex: 1; padding: 6px 8px; border-radius: 6px; border: 1px solid #8f9da3; font: inherit; }
    .list { overflow: auto; flex: 1; padding: 6px; }
    .row { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; padding: 6px 8px; border-radius: 6px; cursor: pointer; }
    .row:hover { background: #8f9da333; }
    .row small { grid-column: 1; opacity: .7; }
    .count { font-variant-numeric: tabular-nums; }
    .unused .count { color: #e03131; }
    .swap { grid-column: 1 / -1; display: flex; gap: 6px; margin-top: 4px; }
    select { flex: 1; font: inherit; }
    button { font: inherit; padding: 3px 9px; border-radius: 6px; border: 1px solid #8f9da3; background: none; color: inherit; cursor: pointer; }
    .flash { padding: 8px 12px; opacity: .75; }
  \`));
  let rows = [];
  let openSwap = null;
  const search = el("input", { type: "search", placeholder: "Filter by name…" });
  const onlyUnused = el("input", { type: "checkbox" });
  const flash = el("div", { class: "flash" });
  const list = el("div", { class: "list" });
  const render = () => {
    const q = search.value.toLowerCase();
    const shown = rows.filter(r => (!onlyUnused.checked || r.copies === 0) && r.label.toLowerCase().includes(q));
    list.replaceChildren(...shown.map(r => {
      const row = el("div", { class: r.copies === 0 ? "row unused" : "row", onclick: () => w.send({ select: r.id }) },
        el("span", null, r.label),
        el("span", { class: "count" }, r.copies === 0 ? "unused" : \`\${r.copies} \${r.copies === 1 ? "copy" : "copies"}\`),
        el("small", null, \`\${r.library}\${r.pages ? \` · \${r.pages}\` : ""}\`));
      if (r.copies > 0) {
        const swap = el("button", { onclick: e => { e.stopPropagation(); openSwap = openSwap === r.id ? null : r.id; render(); } }, "Swap…");
        row.append(swap);
        if (openSwap === r.id) {
          const choice = el("select", { onclick: e => e.stopPropagation() },
            ...rows.filter(o => o.id !== r.id).map(o => el("option", { value: o.id }, \`\${o.label} (\${o.library})\`)));
          row.append(el("div", { class: "swap" }, choice,
            el("button", { onclick: e => { e.stopPropagation(); w.send({ swap: { from: r.id, to: choice.value } }); } }, "Swap on this page")));
        }
      }
      return row;
    }));
  };
  search.addEventListener("input", render);
  onlyUnused.addEventListener("change", render);
  w.document.body.append(el("div", { class: "top" }, search, el("label", null, onlyUnused, " Unused only")), flash, list);
  w.onmessage = ({ data }) => {
    if (data.rows) { rows = data.rows; openSwap = null; render(); }
    if (data.say !== undefined) flash.textContent = data.say;
  };
});
win.send({ rows, say: \`\${rows.length} components, \${unused} unused. Click one to select its copies on this page.\` });
win.onmessage = ({ data }) => {
  if (data.select) {
    const here = copiesOn(penpot.currentPage).filter(c => c.id === data.select).map(c => c.shape);
    let main = null;
    try {
      main = components.get(data.select)?.c.mainInstance() ?? null;
    } catch {}
    const onThisPage = main && penpot.currentPage.getShapeById(main.id);
    const pick = here.length > 0 ? here : onThisPage ? [onThisPage] : [];
    if (pick.length > 0) {
      penpot.selection = pick;
      viewport.focus(pick);
    }
    win.send({ say: here.length > 0 ? \`\${here.length} selected on this page.\` : onThisPage ? "No copies here: its main is selected." : "Nothing of it on this page." });
  }
  if (data.swap) {
    const to = components.get(data.swap.to)?.c;
    const copies = copiesOn(penpot.currentPage).filter(c => c.id === data.swap.from);
    for (const { shape } of copies) shape.swapComponent(to);
    print(\`Swapped \${copies.length} copies of \${label(components.get(data.swap.from).c)} for \${label(to)}.\`);
    rows = survey();
    win.send({ rows, say: \`\${copies.length} swapped on this page.\` });
  }
};
await win;
return { components: rows.length, unused: rows.filter(r => r.copies === 0).length };
`;

const csvMerge = `// Fills a template from a table: one copy of the selected layer (a board,
// group or component) for each row of a CSV file, in a grid below it.
// In each copy:
// - a text layer named like a column gets that column's value;
// - "{{column}}" in any text is replaced by the value;
// - a layer named like a column whose value is a web address gets that
//   picture as its fill, one with a colour (#rrggbb) that colour.
// Choose a .csv file or paste the table; commas, semicolons and tabs work,
// and the first row names the columns. It asks before it makes the copies.
const PER_ROW = param("Copies per row", 4, { min: 1, max: 20, step: 1 });
const GAP = param("Gap", 40, { min: 0, max: 400, step: 4 });
const template = selection(0);
if (!template) return "Select the template first: a board or group with text layers named like the columns.";

const win = createWindow({ title: "Table for the template", width: 420, height: 360 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  const area = el("textarea", { placeholder: "name,role,photo\\nAda,Engineer,https://…", style: {
    width: "100%", height: "180px", boxSizing: "border-box", font: "12px ui-monospace, monospace" } });
  const input = el("input", { type: "file", accept: ".csv,.tsv,.txt,text/csv", style: { display: "none" } });
  input.addEventListener("change", async () => { if (input.files[0]) area.value = await input.files[0].text(); });
  const button = (text, onclick) => el("button", { onclick, style: { padding: "6px 12px" } }, text);
  w.document.body.append(el("div", { style: { display: "grid", gap: "10px", padding: "14px" } },
    el("div", { style: { display: "flex", gap: "8px", alignItems: "center" } },
      button("Choose a .csv file…", () => input.click()), el("span", { style: { opacity: ".7" } }, "or paste the table:")),
    area, input,
    button("Use this table", () => { w.send(area.value); w.close(); })));
});
const text = await win.recv().catch(() => null);
if (!text || !text.trim()) return "No table.";

// CSV with quotes ("a ""b""", line breaks inside quotes); the separator is
// the one the first line has most of.
function parseCsv(source) {
  const textIn = source.replace(/^﻿/, "");
  const firstLine = textIn.split(/\\r?\\n/, 1)[0];
  const sep = [",", ";", "\\t"].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows = [[]];
  let field = "", quoted = false;
  for (let i = 0; i < textIn.length; i++) {
    const ch = textIn[i];
    if (quoted) {
      if (ch === '"' && textIn[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === sep) { rows[rows.length - 1].push(field); field = ""; }
    else if (ch === "\\n" || ch === "\\r") {
      if (ch === "\\r" && textIn[i + 1] === "\\n") i++;
      rows[rows.length - 1].push(field); field = ""; rows.push([]);
    } else field += ch;
  }
  rows[rows.length - 1].push(field);
  const [head, ...body] = rows.filter(r => r.some(v => v.trim() !== ""));
  const columns = (head ?? []).map(c => c.trim());
  return { columns, rows: body.map(r => Object.fromEntries(columns.map((c, i) => [c, (r[i] ?? "").trim()]))) };
}

const { columns, rows } = parseCsv(text);
if (columns.length === 0 || rows.length === 0) return "The table needs a first row with the column names and at least one more row.";
const norm = s => s.trim().toLowerCase().replace(/^\\{\\{\\s*|\\s*\\}\\}$/g, "");
const columnOf = new Map(columns.map(c => [norm(c), c]));
print(\`\${rows.length} rows, columns: \${columns.join(", ")}\`);

// Which columns the template uses, by layer names and {{placeholders}}.
const parts = [template, ...penpotUtils.findShapes(() => true, template)];
const used = new Set();
for (const s of parts) {
  if (columnOf.has(norm(s.name))) used.add(columnOf.get(norm(s.name)));
  if (s.type === "text") for (const m of s.characters.matchAll(/\\{\\{\\s*([^}]+?)\\s*\\}\\}/g)) if (columnOf.has(norm(m[1]))) used.add(columnOf.get(norm(m[1])));
}
if (used.size === 0) {
  return \`No layer of the template is named like a column (\${columns.join(", ")}), and no text has {{column}} in it.\`;
}
const unusedColumns = columns.filter(c => !used.has(c));
if (unusedColumns.length > 0) print(\`Not in the template: \${unusedColumns.join(", ")}\`);
if (!(await confirm(\`Make \${rows.length} \${rows.length === 1 ? "copy" : "copies"} of "\${template.name}", filled from \${[...used].join(", ")}?\`))) {
  return "Nothing made.";
}

// A main component makes copies of itself; anything else is duplicated.
const makeOne = () => {
  if (!template.isComponentMainInstance()) return template.clone();
  const copy = template.component().instance();
  // Penpot before 2.20 puts a new copy into the board at 0,0 (#12086): next to the template instead.
  (template.parent ?? penpot.currentPage.root).appendChild(copy);
  return copy;
};
const COLOUR = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const pictures = new Map();
const made = [];
const failed = [];
for (const [i, row] of rows.entries()) {
  const copy = makeOne();
  copy.x = template.x + (i % PER_ROW) * (template.width + GAP);
  copy.y = template.y + template.height + GAP + Math.floor(i / PER_ROW) * (template.height + GAP);
  copy.name = \`\${template.name} – \${row[columns[0]] || i + 1}\`;
  for (const s of [copy, ...penpotUtils.findShapes(() => true, copy)]) {
    const column = columnOf.get(norm(s.name));
    if (s.type === "text") {
      if (column) s.characters = row[column] || " ";
      else if (/\\{\\{/.test(s.characters)) {
        s.characters = s.characters.replace(/\\{\\{\\s*([^}]+?)\\s*\\}\\}/g, (all, key) => (columnOf.has(norm(key)) ? row[columnOf.get(norm(key))] : all)) || " ";
      }
    } else if (column && s !== copy) {
      const value = row[column];
      if (COLOUR.test(value)) s.fills = [fill(value)];
      else if (/^https?:\\/\\//i.test(value)) {
        try {
          if (!pictures.has(value)) pictures.set(value, await penpot.uploadMediaUrl(column, value));
          s.fills = [{ fillOpacity: 1, fillImage: pictures.get(value) }];
        } catch (e) {
          failed.push(\`\${value} (\${e.message})\`);
        }
      }
    }
  }
  made.push(copy);
  if ((i + 1) % 10 === 0) print(\`\${i + 1} of \${rows.length}…\`);
}
if (failed.length > 0) print(\`Pictures that could not be loaded:\\n\${failed.join("\\n")}\`);
penpot.selection = made;
viewport.focus(made);
return \`\${made.length} copies of "\${template.name}"\`;
`;

const wireframeSwap = `// Turns a wireframe into your design system: each layer whose name matches
// a component (of this file's library or a connected one) is replaced by a
// copy of it, in the same place and, if you like, the same size. A layer
// "Button" matches the component "Button", also "Buttons / Button"; a
// number after the name ("Button 2") is fine. "Map" pairs other names,
// e.g. "btn = Buttons / Primary, field = Form / Input". The text of the
// wireframe part goes into the copy's first text. It works on the selected
// boards (or the open page), lists what it found and asks first. The
// wireframe parts stay, hidden, unless "Keep the wireframe" is off.
const MAP = param("Map", "");
const SAME_SIZE = param("Same size as the wireframe", true);
const KEEP_WIREFRAME = param("Keep the wireframe (hidden)", true);

const libraries = [penpot.library.local, ...penpot.library.connected];
const all = libraries.flatMap(library => library.components);
if (all.length === 0) return "There are no components in this file's library or the connected ones.";
const norm = s => s.toLowerCase().replace(/\\s+/g, " ").replace(/\\s*\\/\\s*/g, " / ").trim();
const full = c => norm(c.path ? \`\${c.path} / \${c.name}\` : c.name);
// Names to components: the full path first, then the name alone (the first one found wins).
const byName = new Map();
for (const c of all) if (!byName.has(full(c))) byName.set(full(c), c);
for (const c of all) if (!byName.has(norm(c.name))) byName.set(norm(c.name), c);
const mapped = new Map();
for (const pair of MAP.split(",")) {
  const [from, to] = pair.split("=").map(s => s && norm(s));
  if (!from || !to) continue;
  const c = byName.get(to);
  if (c) mapped.set(from, c);
  else print(\`Map: no component "\${to}"\`);
}
const componentFor = layer => {
  const name = norm(layer.name);
  const bare = name.replace(/\\s+\\d+$/, "");
  return mapped.get(name) ?? mapped.get(bare) ?? byName.get(name) ?? byName.get(bare) ?? null;
};

// The parts: layers that match, not looking inside a match; components
// themselves (mains and copies) are left alone.
const scopes = selection().length > 0 ? selection() : penpot.currentPage.root.children;
const parts = [];
const walk = layer => {
  if (layer.isComponentMainInstance() || layer.isComponentCopyInstance()) return;
  const c = componentFor(layer);
  if (c) parts.push({ layer, component: c });
  else for (const child of layer.children ?? []) walk(child);
};
for (const scope of scopes) {
  // A selected board is the wireframe: look at what is in it.
  if (selection().length > 0 && (scope.type === "board" || scope.type === "group") && !componentFor(scope)) {
    for (const child of scope.children) walk(child);
  } else walk(scope);
}
if (parts.length === 0) {
  return "No layer is named like a component. Rename the wireframe parts, or pair names with \\"Map\\".";
}
const label = c => (c.path ? \`\${c.path} / \${c.name}\` : c.name);
const summary = new Map();
for (const { layer, component } of parts) {
  const key = \`\${layer.name.replace(/\\s+\\d+$/, "")} → \${label(component)}\`;
  summary.set(key, (summary.get(key) ?? 0) + 1);
}
print([...summary].map(([k, n]) => \`\${k}\${n > 1 ? \` (\${n})\` : ""}\`).join("\\n"));
if (!(await confirm(\`Replace \${parts.length} wireframe \${parts.length === 1 ? "part" : "parts"} with components?\`))) {
  return "Nothing changed.";
}

const made = [];
for (const { layer, component } of parts) {
  const copy = component.instance();
  // Into the same board or group, just above the wireframe part.
  const parent = layer.parent;
  const index = parent?.children?.findIndex(c => c.id === layer.id) ?? -1;
  try {
    if (parent && index >= 0 && typeof parent.insertChild === "function") parent.insertChild(index + 1, copy);
    else parent?.appendChild?.(copy);
  } catch {
    parent?.appendChild?.(copy);
  }
  copy.x = layer.x;
  copy.y = layer.y;
  if (SAME_SIZE) copy.resize(layer.width, layer.height);
  // The wireframe's words go into the copy's first text.
  const words = layer.type === "text" ? layer : penpotUtils.findShapes(s => s.type === "text", layer)[0];
  const target = penpotUtils.findShapes(s => s.type === "text", copy)[0];
  if (words && target && words.characters.trim()) target.characters = words.characters;
  if (KEEP_WIREFRAME) layer.hidden = true;
  else layer.remove();
  made.push(copy);
}
penpot.selection = made;
return \`\${made.length} wireframe parts replaced\${KEEP_WIREFRAME ? " (the wireframe is hidden, not deleted)" : ""}\`;
`;

const prototypeCheck = `// Checks the prototype of the open page and lists what would not work in
// view mode, in a window: click a line to select that layer.
// - Interactions that go to a board that is gone, hidden, or not shown
//   in view mode ("Show in view mode" off), and links with no address.
// - Flows that start on such a board.
// - Boards shown in view mode that no flow starts on and no interaction
//   leads to: nobody gets there by clicking.
// It changes nothing.
const root = penpot.currentPage.root;
const boards = root.children.filter(s => s.type === "board");
const shown = b => b && !b.hidden && b.showInViewMode !== false;
const where = id => penpot.currentPage.getShapeById(id);

const problems = [];
const reached = new Set();
const add = (kind, shape, detail) => problems.push({ kind, id: shape.id, name: shape.name, detail });

// Every layer with interactions, boards included.
for (const s of [...boards, ...penpotUtils.findShapes(x => (x.interactions?.length ?? 0) > 0, root)]) {
  for (const i of s.interactions ?? []) {
    const a = i.action;
    if (!a) continue;
    if (a.type === "open-url") {
      if (!a.url || !/^(https?:|mailto:|tel:)/i.test(a.url)) add("link", s, \`\${i.trigger}: open a link, but the address is "\${a.url ?? ""}"\`);
      continue;
    }
    if (!("destination" in a)) continue;
    let target = null;
    try {
      target = a.destination ? where(a.destination.id) : null;
    } catch {
      // A destination that was deleted.
    }
    const verb = { "navigate-to": "go to", "open-overlay": "open", "toggle-overlay": "toggle" }[a.type] ?? a.type;
    if (!target) add("link", s, \`\${i.trigger}: \${verb} a board that is gone\`);
    else {
      reached.add(target.id);
      if (target.hidden) add("link", s, \`\${i.trigger}: \${verb} "\${target.name}", which is hidden\`);
      else if (target.type === "board" && target.showInViewMode === false) add("link", s, \`\${i.trigger}: \${verb} "\${target.name}", which view mode doesn't show\`);
    }
  }
}

const flows = penpot.currentPage.flows ?? [];
for (const flow of flows) {
  const start = flow.startingBoard ? where(flow.startingBoard.id) : null;
  if (start) reached.add(start.id);
  if (!start) problems.push({ kind: "flow", id: null, name: flow.name, detail: "starts on a board that is gone" });
  else if (!shown(start)) add("flow", start, \`the flow "\${flow.name}" starts here, but view mode doesn't show it\`);
}

// Boards view mode shows that nothing leads to (overlays count as reached).
if (flows.length > 0) {
  for (const b of boards) if (shown(b) && !reached.has(b.id)) add("orphan", b, "no flow starts here and no interaction leads here");
}

const count = kind => problems.filter(p => p.kind === kind).length;
const plural = (n, word) => \`\${n} \${word}\${n === 1 ? "" : "s"}\`;
print(\`\${plural(flows.length, "flow")}, \${plural(penpotUtils.findShapes(x => (x.interactions?.length ?? 0) > 0, root).length, "layer")} with interactions\`);
if (flows.length === 0) print("No flows on this page: view mode starts on the first board.");
if (problems.length === 0) return "Nothing found: every interaction leads to a board view mode shows.";

const win = createWindow({ title: \`Prototype check · \${problems.length} found\`, width: 460, height: 520 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; overflow: auto; padding: 0 6px 12px; }
    h3 { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; opacity: .6; margin: 14px 8px 4px; }
    .row { padding: 5px 8px; border-radius: 6px; cursor: pointer; }
    .row:hover { background: #8f9da333; }
    .row b { font-weight: 600; }
    .row small { display: block; opacity: .7; }
  \`));
  w.onmessage = ({ data: problems }) => {
    const TITLES = { link: "Interactions that go nowhere", flow: "Flows", orphan: "Boards nobody reaches" };
    for (const kind of Object.keys(TITLES)) {
      const some = problems.filter(p => p.kind === kind);
      if (some.length === 0) continue;
      w.document.body.append(el("h3", null, \`\${TITLES[kind]} (\${some.length})\`),
        ...some.map(p => el("div", { class: "row", onclick: () => p.id && w.send(p.id) }, el("b", null, p.name), el("small", null, p.detail))));
    }
  };
});
win.send(problems);
win.onmessage = ({ data: id }) => {
  const shape = where(id);
  if (shape) {
    penpot.selection = [shape];
    viewport.focus(shape);
  }
};
await win;
return { interactions: count("link"), flows: count("flow"), unreachable: count("orphan") };
`;

const a11yCheck = `// Checks the open page, or the selected layers, for three things people
// often trip over, and lists them in a window (click one to select it):
// - text contrast against what is behind it (WCAG 1.4.3: 4.5:1, or 3:1 for
//   large text: 24 px, or 18.66 px bold);
// - targets smaller than the size you choose: layers with a prototype
//   interaction, and layers named like controls (button, link, checkbox,
//   toggle, tab, input …). WCAG 2.2 asks for 24 × 24 px at least (2.5.8),
//   44 × 44 px is the stricter level (2.5.5) and Apple's guideline;
// - text smaller than the size you choose.
// It changes nothing.
const ONLY_SELECTION = param("Only the selection", false);
const TARGET = param("Smallest target", "24 px (WCAG AA)", { choices: ["24 px (WCAG AA)", "44 px (WCAG AAA, Apple)", "48 px (Material)"] });
const MIN_TEXT = param("Smallest text (px)", 12, { min: 8, max: 20, step: 1 });
const CHECK_CONTRAST = param("Contrast", true);
const CHECK_TARGETS = param("Targets", true);
const CHECK_TEXT = param("Text size", true);
const MIN_TARGET = parseInt(TARGET, 10);
const CONTROL = /\\b(button|btn|link|icon[ -]?button|checkbox|check box|radio|switch|toggle|tab|chip|input|field|text ?field|select|dropdown|menu ?item|close|nav ?item)\\b/i;

const root = penpot.currentPage.root;
const scope = ONLY_SELECTION ? selection() : [root];
if (scope.length === 0) return "Select the layers to check, or switch \\"Only the selection\\" off.";
const layers = [...new Map(scope.flatMap(s => [s, ...penpotUtils.findShapes(() => true, s)]).map(s => [s.id, s])).values()]
  .filter(s => s.id !== root.id && !hiddenUp(s));

const problems = [];
const add = (kind, s, detail) => problems.push({ kind, id: s.id, name: s.name, detail });

if (CHECK_CONTRAST || CHECK_TEXT) {
  for (const t of layers.filter(s => s.type === "text")) {
    const size = parseFloat(t.fontSize);
    if (CHECK_TEXT && size < MIN_TEXT) add("text", t, \`\${size} px, smaller than \${MIN_TEXT} px\`);
    if (!CHECK_CONTRAST) continue;
    const colour = solid(t.fills);
    if (!colour) continue;
    const behind = background(t);
    const ratio = contrast(colour, behind);
    const large = (size || 14) >= 24 || ((size || 14) >= 18.66 && Number(t.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    if (ratio < need) add("contrast", t, \`\${colour} on \${behind}: \${ratio.toFixed(2)}:1, \${large ? "large text " : ""}needs \${need}:1\`);
  }
}

if (CHECK_TARGETS) {
  const isTarget = s => (s.interactions?.length ?? 0) > 0 || (s.type !== "text" && CONTROL.test(s.name));
  for (const s of layers) {
    if (!isTarget(s)) continue;
    // A target inside another target counts as part of it.
    let inner = false;
    for (let p = s.parent; p && p.id !== root.id; p = p.parent) if (isTarget(p)) inner = true;
    if (inner) continue;
    const w = Math.round(s.width), h = Math.round(s.height);
    if (w < MIN_TARGET || h < MIN_TARGET) {
      add("target", s, \`\${w} × \${h}, smaller than \${MIN_TARGET} × \${MIN_TARGET}\${(s.interactions?.length ?? 0) > 0 ? " (has an interaction)" : ""}\`);
    }
  }
}

const count = kind => problems.filter(p => p.kind === kind).length;
print(\`Contrast \${count("contrast")}, targets \${count("target")}, text size \${count("text")}\`);
if (problems.length === 0) return "Nothing found.";

const win = createWindow({ title: \`Accessibility check · \${problems.length} found\`, width: 460, height: 540 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; overflow: auto; padding: 0 6px 12px; }
    .top { display: flex; gap: 8px; align-items: center; padding: 10px 8px 2px; }
    .top span { flex: 1; opacity: .75; }
    button { font: inherit; padding: 5px 10px; border-radius: 6px; border: 1px solid #6911d4; background: #6911d4; color: #fff; cursor: pointer; }
    h3 { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; opacity: .6; margin: 14px 8px 4px; }
    .row { padding: 5px 8px; border-radius: 6px; cursor: pointer; }
    .row:hover { background: #8f9da333; }
    .row b { font-weight: 600; }
    .row small { display: block; opacity: .7; }
  \`));
  w.onmessage = ({ data: problems }) => {
    const TITLES = { contrast: "Contrast", target: "Targets", text: "Text size" };
    w.document.body.append(el("div", { class: "top" },
      el("span", null, "Click one to select it."),
      el("button", { onclick: () => w.send({ all: true }) }, \`Select all \${problems.length}\`)));
    for (const kind of Object.keys(TITLES)) {
      const some = problems.filter(p => p.kind === kind);
      if (some.length === 0) continue;
      w.document.body.append(el("h3", null, \`\${TITLES[kind]} (\${some.length})\`),
        ...some.map(p => el("div", { class: "row", onclick: () => w.send({ select: p.id }) }, el("b", null, p.name), el("small", null, p.detail))));
    }
  };
});
win.send(problems);
win.onmessage = ({ data }) => {
  const shapes = (data.all ? problems.map(p => p.id) : [data.select]).map(id => penpot.currentPage.getShapeById(id)).filter(Boolean);
  if (shapes.length === 0) return;
  penpot.selection = shapes;
  viewport.focus(shapes);
};
await win;
return { contrast: count("contrast"), targets: count("target"), textSize: count("text") };

function hiddenUp(s) {
  for (let p = s; p && p.id !== root.id; p = p.parent) if (p.hidden) return true;
  return false;
}

function solid(fills) {
  if (!Array.isArray(fills)) return null;
  const fill = fills.find(f => f.fillColor && !f.fillImage && (f.fillOpacity ?? 1) > 0.5);
  return fill ? fill.fillColor.toLowerCase() : null;
}

// What is behind the text: the closest layer below it (in the same parent,
// then further up) that covers its middle and has a solid fill.
function background(shape) {
  const mx = shape.x + shape.width / 2, my = shape.y + shape.height / 2;
  const covers = k => !k.hidden && k.x <= mx && mx <= k.x + k.width && k.y <= my && my <= k.y + k.height;
  let node = shape;
  for (let p = shape.parent; p; node = p, p = p.parent) {
    const kids = p.children ?? [];
    for (let i = kids.findIndex(k => k.id === node.id) - 1; i >= 0; i--) {
      const k = kids[i];
      if (k.type === "text" || !covers(k)) continue;
      const colour = k.type === "group" ? null : solid(k.fills);
      if (colour) return colour;
    }
    if (p.id === root.id) break;
    const own = p.type === "group" ? null : solid(p.fills);
    if (own) return own;
  }
  return "#ffffff";
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function luminance(hex) {
  const n = parseInt(hex.slice(1, 7), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(v => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
`;

const tokensExport = `// Exports this file's design tokens for code, in a window: CSS variables,
// SCSS variables, Tailwind (3: a config, 4: an @theme block) or DTCG JSON
// (the W3C format Style Dictionary and others read). Pick the format there,
// then Copy or Download.
// A token that only points to another one ("{color.blue.500}") stays a
// reference where the format has them: var(--color-blue-500), $color-…,
// {color.blue.500}. When two sets have a token of the same name, the later
// set wins, as in Penpot.
const ONLY_ACTIVE = param("Only active sets", true);
const PREFIX = param("Prefix (CSS, SCSS)", "");

const catalog = penpot.library.local.tokens;
// Numbers in names sort as numbers (50 before 100); localeCompare's options don't work here.
const natural = new Intl.Collator(undefined, { numeric: true }).compare;
const byName = new Map();
for (const set of catalog.sets) {
  if (ONLY_ACTIVE && !set.active) continue;
  for (const t of set.tokens) byName.set(t.name, t);
}
const tokens = [...byName.values()].sort((a, b) => natural(a.name, b.name));
if (tokens.length === 0) return ONLY_ACTIVE ? "No tokens in the active sets." : "This file has no tokens.";

const PX = new Set(["dimension", "spacing", "sizing", "borderRadius", "borderWidth", "fontSizes", "letterSpacing"]);
const reference = t => {
  const m = /^\\{([^{}]+)\\}$/.exec(String(t.value ?? "").trim());
  return m && byName.has(m[1]) ? m[1] : null;
};
const px = n => (typeof n === "number" ? (n === 0 ? "0" : \`\${n}px\`) : String(n));
const family = list => (Array.isArray(list) ? list : [list]).map(f => (/\\s/.test(f) ? \`"\${f}"\` : f)).join(", ");
const shadowCss = list => list.map(s => \`\${s.inset ? "inset " : ""}\${px(s.offsetX)} \${px(s.offsetY)} \${px(s.blur)} \${px(s.spread)} \${s.color}\`).join(", ");
// The resolved value as CSS.
function css(t) {
  const v = t.resolvedValue;
  if (v === undefined || v === null) return null;
  if (PX.has(t.type)) return px(v);
  if (t.type === "rotation") return \`\${v}deg\`;
  if (t.type === "fontFamilies") return family(v);
  if (t.type === "shadow") return shadowCss(v);
  if (t.type === "typography") {
    const y = v[0];
    return y ? \`\${y.fontWeights ?? 400} \${px(y.fontSizes)}/\${y.lineHeight ?? "normal"} \${family(y.fontFamilies ?? [])}\` : null;
  }
  return String(v);
}
const slug = name => name.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
const cssName = name => \`--\${PREFIX ? \`\${slug(PREFIX)}-\` : ""}\${slug(name)}\`;
const scssName = name => \`$\${PREFIX ? \`\${slug(PREFIX)}-\` : ""}\${slug(name)}\`;
const skipped = [];

// One line per token (and its description above it), for CSS or SCSS.
const lines = (name, ref, comment, indent) => tokens.flatMap(t => {
  const r = reference(t);
  const value = r ? ref(r) : css(t);
  if (value === null) {
    skipped.push(t.name);
    return [];
  }
  return [...(t.description ? [indent + comment(t.description)] : []), \`\${indent}\${name(t.name)}: \${value};\`];
});
const cssVars = \`:root {\\n\${lines(cssName, r => \`var(\${cssName(r)})\`, d => \`/* \${d.replace(/\\*\\//g, "")} */\`, "  ").join("\\n")}\\n}\\n\`;
const scss = \`\${lines(scssName, r => scssName(r), d => \`// \${d.replace(/\\n/g, " ")}\`, "").join("\\n")}\\n\`;

// Tailwind: tokens sorted into its theme keys; a first name part that only
// says the kind ("color", "space" …) is left out: color.blue.500 → blue-500.
const KEYS = {
  color: "colors", spacing: "spacing", sizing: "spacing", dimension: "spacing", borderRadius: "borderRadius",
  borderWidth: "borderWidth", fontSizes: "fontSize", fontWeights: "fontWeight", fontFamilies: "fontFamily",
  letterSpacing: "letterSpacing", opacity: "opacity", shadow: "boxShadow",
};
const KIND = /^(colou?rs?|space|spacing|sizes?|sizing|dimensions?|radius|radii|rounded|border|borders|font|fonts|font-?size|font-?weight|weights?|text|tracking|opacity|shadows?|elevation)$/i;
const parts = name => {
  const p = name.split(".");
  return p.length > 1 && KIND.test(p[0]) ? p.slice(1) : p;
};
const theme = {};
for (const t of tokens) {
  const key = KEYS[t.type];
  const value = t.type === "fontFamilies" ? (t.resolvedValue ?? []) : css(t);
  if (!key || value === null) continue;
  let node = (theme[key] ??= {});
  const p = parts(t.name);
  p.slice(0, -1).forEach(k => (node = typeof node[k] === "object" ? node[k] : (node[k] = {})));
  node[p.at(-1)] = value;
}
// (The sandbox refuses the word import right before a bracket, even in a string.)
const TYPE = \`/** @type {\${"import"}('tailwindcss').Config} */\`;
const tailwind3 = \`\${TYPE}\\nmodule.exports = {\\n  theme: {\\n    extend: \${JSON.stringify(theme, null, 2).replace(/\\n/g, "\\n    ")},\\n  },\\n};\\n\`;
const TW4 = {
  colors: "color", spacing: "spacing", borderRadius: "radius", fontSize: "text", fontWeight: "font-weight",
  fontFamily: "font", letterSpacing: "tracking", boxShadow: "shadow", borderWidth: "border-width", opacity: "opacity",
};
const tw4 = [];
for (const t of tokens) {
  const key = KEYS[t.type];
  const value = css(t);
  if (!key || value === null) continue;
  tw4.push(\`  --\${TW4[key]}-\${slug(parts(t.name).join("-"))}: \${value};\`);
}
const tailwind4 = \`@theme {\\n\${tw4.join("\\n")}\\n}\\n\`;

// DTCG: groups by name, $type and $value; references stay references.
const DTCG = {
  color: "color", dimension: "dimension", spacing: "dimension", sizing: "dimension", borderRadius: "dimension",
  borderWidth: "dimension", fontSizes: "dimension", letterSpacing: "dimension", fontWeights: "fontWeight",
  fontFamilies: "fontFamily", opacity: "number", number: "number", rotation: "number", shadow: "shadow", typography: "typography",
};
function dtcgValue(t) {
  const r = reference(t);
  if (r) return \`{\${r}}\`;
  const v = t.resolvedValue;
  if (v === undefined || v === null) return null;
  // DTCG wants a unit on every dimension, 0 too.
  const px = n => (typeof n === "number" ? \`\${n}px\` : String(n));
  if (PX.has(t.type)) return px(v);
  if (t.type === "shadow") {
    const one = s => ({ color: s.color, offsetX: px(s.offsetX), offsetY: px(s.offsetY), blur: px(s.blur), spread: px(s.spread), inset: !!s.inset });
    return v.length === 1 ? one(v[0]) : v.map(one);
  }
  if (t.type === "typography") {
    const y = v[0] ?? {};
    return { fontFamily: y.fontFamilies, fontSize: px(y.fontSizes), fontWeight: y.fontWeights, letterSpacing: px(y.letterSpacing ?? 0), lineHeight: y.lineHeight };
  }
  return v;
}
const dtcg = {};
for (const t of tokens) {
  const value = dtcgValue(t);
  if (value === null) continue;
  let node = dtcg;
  const p = t.name.split(".");
  p.slice(0, -1).forEach(k => (node = node[k] ??= {}));
  node[p.at(-1)] = { ...(DTCG[t.type] ? { $type: DTCG[t.type] } : {}), $value: value, ...(t.description ? { $description: t.description } : {}) };
}
const json = \`\${JSON.stringify(dtcg, null, 2)}\\n\`;

const FORMATS = {
  "CSS variables": { file: "tokens.css", text: cssVars },
  "SCSS variables": { file: "_tokens.scss", text: scss },
  "Tailwind 4 (@theme)": { file: "theme.css", text: tailwind4 },
  "Tailwind 3 (config)": { file: "tailwind.tokens.js", text: tailwind3 },
  "DTCG JSON (W3C)": { file: "tokens.json", text: json },
};
const unresolved = [...new Set(skipped)];
if (unresolved.length > 0) print(\`No value in the active sets, left out: \${unresolved.join(", ")}\`);
print(\`\${tokens.length} tokens from \${catalog.sets.filter(s => !ONLY_ACTIVE || s.active).length} sets\`);

const win = createWindow({ title: \`Export tokens · \${tokens.length}\`, width: 560, height: 560 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    .top { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-bottom: 1px solid #8f9da355; }
    .top select { flex: 1; font: inherit; padding: 4px; }
    button { font: inherit; padding: 5px 10px; border-radius: 6px; border: 1px solid #6911d4; background: #6911d4; color: #fff; cursor: pointer; }
    pre { flex: 1; margin: 0; overflow: auto; padding: 10px 12px; font: 12px/1.5 ui-monospace, Menlo, monospace; white-space: pre; }
  \`));
  w.onmessage = ({ data: formats }) => {
    const pick = el("select", null, ...Object.keys(formats).map(f => el("option", { value: f }, f)));
    const code = el("pre");
    const show = () => (code.textContent = formats[pick.value].text);
    pick.addEventListener("change", show);
    w.document.body.append(el("div", { class: "top" }, pick,
      el("button", { onclick: () => w.send({ copy: pick.value }) }, "Copy"),
      el("button", { onclick: () => w.send({ download: pick.value }) }, "Download")), code);
    show();
  };
});
win.send(FORMATS);
win.onmessage = ({ data }) => {
  const format = FORMATS[data.copy ?? data.download];
  if (!format) return;
  if (data.copy) copy(format.text);
  else download(format.file, format.text);
};
await win;
return Object.fromEntries(Object.entries(FORMATS).map(([name, f]) => [name, \`\${f.text.split("\\n").length} lines\`]));
`;

const tokensInfer = `// Makes design tokens from what the open page (or the selection) uses:
// colours of fills and strokes, corner radii, and the gaps and paddings of
// flex and grid layouts. Colours that look almost the same are put together
// ("Merge colours closer than", in OKLab ×100: 1 catches near-copies like
// #3d5afe and #3e5bfe, 4 also close shades; 0 keeps all apart), and each value gets a
// name you can change: color.blue.500, radius.m, space.l …
// In the window, untick what you don't want, rename, and "Create" makes a
// token set with them and applies each token to the layers that use its
// value. Merged colours take the token's colour (the most used one). A
// token of the same name and value that exists already is used as it is.
// Values that already come from a library colour or a token are left out.
const ONLY_SELECTION = param("Only the selection", false);
const MERGE = param("Merge colours closer than", 1, { min: 0, max: 15, step: 0.5 });
const SET_NAME = param("Token set", "Inferred");

const root = penpot.currentPage.root;
const scope = ONLY_SELECTION ? selection() : [root];
if (scope.length === 0) return "Select the layers to take the values from, or switch \\"Only the selection\\" off.";
const layers = [...new Map(scope.flatMap(s => [s, ...penpotUtils.findShapes(() => true, s)]).map(s => [s.id, s])).values()]
  .filter(s => s.id !== root.id && !(s.isComponentCopyInstance() && s.componentHead()?.id !== s.id));

// What each layer uses: [value, layer, token property].
const colours = new Map(), radii = new Map(), spaces = new Map();
const use = (map, value, layer, prop) => {
  if (!map.has(value)) map.set(value, []);
  map.get(value).push([layer, prop]);
};
const SPACING = [["rowGap", "rowGap"], ["columnGap", "columnGap"], ["topPadding", "paddingTop"], ["rightPadding", "paddingRight"], ["bottomPadding", "paddingBottom"], ["leftPadding", "paddingLeft"]];
for (const s of layers) {
  const applied = s.tokens ?? {};
  const fill = Array.isArray(s.fills) ? s.fills[0] : null;
  if (fill?.fillColor && !fill.fillColorRefId && !fill.fillImage && (fill.fillOpacity ?? 1) === 1 && !applied.fill) use(colours, fill.fillColor.toLowerCase(), s, "fill");
  const line = Array.isArray(s.strokes) ? s.strokes[0] : null;
  if (line?.strokeColor && !line.strokeColorRefId && (line.strokeOpacity ?? 1) === 1 && !applied.strokeColor) use(colours, line.strokeColor.toLowerCase(), s, "strokeColor");
  if (typeof s.borderRadius === "number" && s.borderRadius > 0 && !applied.borderRadiusTopLeft) use(radii, s.borderRadius, s, "radius");
  const layout = s.type === "board" ? (s.flex ?? s.grid) : null;
  if (layout) for (const [key, prop] of SPACING) if (layout[key] > 0 && !applied[prop]) use(spaces, layout[key], s, prop);
}
if (colours.size + radii.size + spaces.size === 0) return "Nothing to make tokens of: no plain colours, radii or layout spacing here, or they use tokens already.";

// Colours as OKLab, to tell how alike two look; and their hue and lightness for a name.
function oklab(hex) {
  const n = parseInt(hex.slice(1, 7), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(v => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 100;
function colourName(hex) {
  const [L, a, b] = oklab(hex);
  const C = Math.hypot(a, b), h = (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
  if (C < 0.03) {
    if (L > 0.985) return "white";
    if (L < 0.08) return "black";
  }
  const family = C < 0.03 ? "grey" : [[12, "pink"], [45, "red"], [73, "orange"], [115, "yellow"], [160, "green"], [215, "teal"], [280, "blue"], [340, "purple"], [361, "pink"]].find(([to]) => h < to)[1];
  // About as Tailwind's scales: 50 the lightest, 500 the middle, 950 the darkest.
  const step = Math.min(950, Math.max(50, Math.round((0.97 - L) / 0.0657) * 100 || 50));
  return \`\${family}.\${step}\`;
}

// Most used first; each colour joins the first group it is close enough to.
const groups = [];
for (const [hex, uses] of [...colours].sort((x, y) => y[1].length - x[1].length)) {
  const lab = oklab(hex);
  const near = MERGE > 0 ? groups.find(g => distance(g.lab, lab) < MERGE) : null;
  if (near) {
    near.uses.push(...uses);
    near.merged.push(hex);
  } else groups.push({ hex, lab, uses: [...uses], merged: [] });
}
const SIZES = ["xs", "s", "m", "l", "xl", "2xl", "3xl", "4xl", "5xl", "6xl"];
const sizeNames = values => {
  const start = Math.max(0, Math.min(2, 2 - Math.floor((values.length - 1) / 2)));
  return values.map((v, i) => SIZES[start + i] ?? \`\${v}\`);
};
const unique = (names, taken = new Set()) => names.map(n => {
  let name = n, k = 2;
  while (taken.has(name)) name = \`\${n}-\${k++}\`;
  taken.add(name);
  return name;
});
// Tokens there are: one of the same name and value is used, not made again.
const existing = new Map(penpot.library.local.tokens.sets.filter(set => set.active).flatMap(set => set.tokens.map(t => [t.name, t])));
const sameValue = (t, value) => String(t.resolvedValue ?? "").toLowerCase() === String(value).toLowerCase();

const rows = [];
const colourNames = unique(groups.map(g => \`color.\${colourName(g.hex)}\`));
groups.forEach((g, i) => rows.push({ kind: "colour", type: "color", value: g.hex, name: colourNames[i], uses: g.uses, merged: g.merged }));
const radiusValues = [...radii.keys()].sort((a, b) => a - b);
const radiusNames = sizeNames(radiusValues.filter(v => v < 100));
radiusValues.forEach(v => rows.push({ kind: "radius", type: "borderRadius", value: v, name: v >= 100 ? "radius.full" : \`radius.\${radiusNames.shift()}\`, uses: radii.get(v), merged: [] }));
const spaceValues = [...spaces.keys()].sort((a, b) => a - b);
sizeNames(spaceValues).forEach((n, i) => rows.push({ kind: "spacing", type: "spacing", value: spaceValues[i], name: \`space.\${n}\`, uses: spaces.get(spaceValues[i]), merged: [] }));
rows.forEach((r, i) => {
  r.i = i;
  const there = existing.get(r.name);
  r.reuse = !!there && there.type === r.type && sameValue(there, r.value);
  r.taken = !!there && !r.reuse;
});
print(\`\${groups.length} colours (from \${colours.size}), \${radii.size} radii, \${spaces.size} spacing values\`);

const win = createWindow({ title: "Make tokens from this page", width: 520, height: 600 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    .list { flex: 1; overflow: auto; padding: 0 10px 10px; }
    h3 { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; opacity: .6; margin: 14px 2px 4px; }
    .row { display: grid; grid-template-columns: 18px 22px 1fr auto; gap: 8px; align-items: center; padding: 4px 2px; }
    .row input[type=text] { font: inherit; padding: 3px 6px; border: 1px solid #8f9da366; border-radius: 4px; background: transparent; color: inherit; min-width: 0; }
    .swatch { width: 20px; height: 20px; border-radius: 4px; border: 1px solid #8f9da366; display: grid; place-items: center; font-size: 10px; }
    small { opacity: .7; white-space: nowrap; }
    .note { grid-column: 3 / 5; font-size: 11px; opacity: .7; margin-top: -2px; }
    .bottom { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-top: 1px solid #8f9da355; }
    .bottom span { flex: 1; opacity: .8; }
    button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #6911d4; background: #6911d4; color: #fff; cursor: pointer; }
  \`));
  w.onmessage = ({ data }) => {
    if (data.done) {
      status.textContent = data.done;
      make.disabled = true;
      return;
    }
    const TITLES = { colour: "Colours", radius: "Corner radii", spacing: "Gaps and paddings" };
    const fields = new Map();
    for (const kind of Object.keys(TITLES)) {
      const some = data.filter(r => r.kind === kind);
      if (some.length === 0) continue;
      list.append(el("h3", null, \`\${TITLES[kind]} (\${some.length})\`));
      for (const r of some) {
        const on = el("input", { type: "checkbox" });
        on.checked = !r.taken;
        const name = el("input", { type: "text", value: r.name, "aria-label": \`Name for \${r.value}\` });
        fields.set(r.i, { on, name });
        const swatch = r.kind === "colour" ? el("span", { class: "swatch", style: { background: r.value } }) : el("span", { class: "swatch" }, String(r.value));
        list.append(el("div", { class: "row" }, on, swatch, name, el("small", null, \`\${r.kind === "colour" ? r.value : \`\${r.value} px\`} · \${r.uses} \${r.uses === 1 ? "use" : "uses"}\`)));
        const notes = [...(r.merged.length ? [\`also \${r.merged.join(", ")}\`] : []), ...(r.taken ? ["a token of this name has another value"] : []),
          ...(r.reuse ? ["uses the token there is"] : [])];
        if (notes.length) list.append(el("div", { class: "row" }, el("span"), el("span"), el("div", { class: "note" }, notes.join(" · "))));
      }
    }
    make.onclick = () => w.send({ create: [...fields].filter(([, f]) => f.on.checked).map(([i, f]) => ({ i, name: f.name.value.trim() })) });
  };
  const list = el("div", { class: "list" });
  const status = el("span", null, "Untick or rename, then create.");
  const make = el("button", null, "Create and apply");
  w.document.body.append(list, el("div", { class: "bottom" }, status, make));
});
win.send(rows.map(({ uses, ...r }) => ({ ...r, uses: uses.length })));
win.onmessage = ({ data }) => {
  if (!data.create) return;
  const chosen = data.create.filter(c => c.name && rows[c.i]);
  if (chosen.length === 0) return;
  const catalog = penpot.library.local.tokens;
  const set = catalog.sets.find(s => s.name === SET_NAME) ?? catalog.addSet({ name: SET_NAME, active: true });
  if (!set.active) set.toggleActive();
  let made = 0, applied = 0;
  const failed = [];
  for (const { i, name } of chosen) {
    const r = rows[i];
    try {
      const there = existing.get(name);
      const reuse = there && there.type === r.type && sameValue(there, r.value);
      const token = reuse ? there : set.addToken({ type: r.type, name, value: String(r.value) });
      if (!reuse) made++;
      // One call per property, with all its layers.
      const byProp = new Map();
      for (const [layer, prop] of r.uses) byProp.set(prop, [...(byProp.get(prop) ?? []), layer]);
      for (const [prop, list] of byProp) {
        const props = prop === "radius" ? ["borderRadiusTopLeft", "borderRadiusTopRight", "borderRadiusBottomRight", "borderRadiusBottomLeft"] : [prop];
        token.applyToShapes(list, props);
        applied += list.length;
      }
    } catch (e) {
      failed.push(\`\${name}: \${e.message}\`);
    }
  }
  if (failed.length) print(\`Not made:\\n\${failed.join("\\n")}\`);
  const done = \`\${made} new tokens in "\${set.name}", applied \${applied} times.\`;
  print(done);
  win.send({ done });
};
await win;
return { colours: groups.length, radii: radii.size, spacing: spaces.size };
`;

const libraryCleanup = `// Lists what this file's library has that nothing in the file uses, in a
// window, with a Remove button for each and for each kind:
// - colours no fill or stroke links to;
// - typographies whose font, size and weight no text has (the plugin API
//   doesn't tell which typography a text uses, so this goes by the values);
// - components without a copy on any page;
// - tokens no layer uses and no other token points to.
// Only this file is looked at: other files that use this library may still
// need what is listed here. Removing is one undo step with the rest of the
// run (⌘Z in Penpot).
const lib = penpot.library.local;
const pages = penpotUtils.getPages().map(({ id }) => penpotUtils.getPageById(id));
const label = x => (x.path ? \`\${x.path} / \${x.name}\` : x.name);

function survey() {
  const colourIds = new Set(), fonts = new Set(), copies = new Set(), tokenNames = new Set();
  for (const page of pages) {
    for (const s of penpotUtils.findShapes(() => true, page.root)) {
      for (const f of Array.isArray(s.fills) ? s.fills : []) if (f.fillColorRefId) colourIds.add(f.fillColorRefId);
      for (const f of Array.isArray(s.strokes) ? s.strokes : []) if (f.strokeColorRefId) colourIds.add(f.strokeColorRefId);
      if (s.type === "text" && ![s.fontFamily, s.fontSize, s.fontWeight].includes("mixed")) fonts.add(\`\${s.fontFamily}/\${s.fontSize}/\${s.fontWeight}\`);
      if (s.isComponentCopyInstance()) {
        try {
          const c = s.component();
          if (c) copies.add(c.id);
        } catch {
          // A copy of a component that is gone.
        }
      }
      for (const name of Object.values(s.tokens ?? {})) tokenNames.add(name);
    }
  }
  const tokens = lib.tokens.sets.flatMap(set => set.tokens.map(t => ({ t, set })));
  // A token another one points to counts as used: {color.blue.500}.
  for (const { t } of tokens) for (const m of String(t.value ?? "").matchAll(/\\{([^{}]+)\\}/g)) tokenNames.add(m[1]);
  return [
    ...lib.colors.filter(c => !colourIds.has(c.id)).map(c => ({ kind: "colour", id: c.id, name: label(c), detail: c.color ?? "gradient or image", swatch: c.color })),
    ...lib.typographies.filter(t => !fonts.has(\`\${t.fontFamily}/\${t.fontSize}/\${t.fontWeight}\`))
      .map(t => ({ kind: "typography", id: t.id, name: label(t), detail: \`\${t.fontFamily} \${t.fontSize}/\${t.fontWeight}: no text has these\` })),
    ...lib.components.filter(c => !copies.has(c.id)).map(c => ({ kind: "component", id: c.id, name: label(c), detail: "no copy on any page" })),
    ...tokens.filter(({ t }) => !tokenNames.has(t.name)).map(({ t, set }) => ({ kind: "token", id: t.id, name: t.name, detail: \`\${t.type} · \${set.name}\` })),
  ];
}

function remove(item) {
  const find = list => list.find(x => x.id === item.id);
  const target = item.kind === "colour" ? find(lib.colors)
    : item.kind === "typography" ? find(lib.typographies)
    : item.kind === "component" ? find(lib.components)
    : lib.tokens.sets.flatMap(s => s.tokens).find(t => t.id === item.id);
  if (!target || typeof target.remove !== "function") return false;
  target.remove();
  return true;
}

let unused = survey();
const count = kind => unused.filter(u => u.kind === kind).length;
print(\`Unused: \${count("colour")} colours, \${count("typography")} typographies, \${count("component")} components, \${count("token")} tokens\`);
if (unused.length === 0) return "Everything in this file's library is used in this file.";

const win = createWindow({ title: "Library: what nothing uses", width: 480, height: 560 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; overflow: auto; padding: 0 8px 12px; }
    .note { padding: 10px 6px 0; opacity: .7; }
    h3 { display: flex; align-items: center; gap: 8px; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; margin: 16px 6px 4px; }
    h3 span { flex: 1; opacity: .6; }
    .row { display: flex; gap: 8px; align-items: center; padding: 5px 6px; border-radius: 6px; }
    .row:hover { background: #8f9da322; }
    .row div { flex: 1; min-width: 0; }
    .row small { display: block; opacity: .7; }
    .swatch { width: 18px; height: 18px; border-radius: 4px; border: 1px solid #8f9da366; flex: none; }
    button { font: inherit; font-size: 11px; padding: 3px 9px; border-radius: 6px; border: 1px solid #8f9da388; background: transparent; color: inherit; cursor: pointer; }
    button:hover { border-color: #e5484d; color: #e5484d; }
    h3 button.sure { background: #e5484d; border-color: #e5484d; color: #fff; }
  \`));
  const TITLES = { colour: "Colours", typography: "Typographies", component: "Components", token: "Tokens" };
  w.onmessage = ({ data: items }) => {
    w.document.body.replaceChildren(el("div", { class: "note" }, items.length === 0
      ? "Nothing left that nothing uses."
      : "Only this file is checked: other files using this library may need these. ⌘Z in Penpot undoes the removals."));
    for (const kind of Object.keys(TITLES)) {
      const some = items.filter(i => i.kind === kind);
      if (some.length === 0) continue;
      // Remove all asks for a second click.
      const all = el("button", null, \`Remove all \${some.length}\`);
      all.onclick = () => {
        if (all.classList.contains("sure")) w.send({ remove: some.map(i => i.id) });
        else {
          all.classList.add("sure");
          all.textContent = \`Click again to remove \${some.length}\`;
        }
      };
      w.document.body.append(el("h3", null, el("span", null, \`\${TITLES[kind]} (\${some.length})\`), all),
        ...some.map(i => el("div", { class: "row" },
          ...(i.swatch ? [el("span", { class: "swatch", style: { background: i.swatch } })] : []),
          el("div", null, el("b", null, i.name), el("small", null, i.detail)),
          el("button", { onclick: () => w.send({ remove: [i.id] }) }, "Remove"))));
    }
  };
});
win.send(unused);
let removed = 0;
win.onmessage = ({ data }) => {
  if (!data.remove) return;
  for (const id of data.remove) {
    const item = unused.find(u => u.id === id);
    if (item && remove(item)) removed++;
  }
  unused = survey();
  win.send(unused);
};
await win;
return removed > 0 ? \`\${removed} removed; \${unused.length} unused left\` : \`\${unused.length} unused, nothing removed\`;
`;

const responsivePreview = `// Shows the selected board at other widths, side by side: a copy for each
// width in "Widths", to the right of it, named with its width. The layers
// inside follow their constraints and flex or grid layouts, so you see
// where a layout breaks before writing the code. With "Fit the height", a
// copy with a flex or grid layout grows or shrinks to its content. Run it
// again after a change: "Replace earlier copies" removes the last run's.
const WIDTHS = param("Widths", "375, 768, 1440");
const GAP = param("Gap", 80, { min: 0, max: 400, step: 10 });
const FIT = param("Fit the height", true);
const REPLACE = param("Replace earlier copies", true);
const KEY = "responsive-of";

const widths = WIDTHS.split(/[\\s,;]+/).map(Number).filter(n => n > 0);
if (widths.length === 0) return 'Write the widths like "375, 768, 1440".';
const boards = selection().filter(s => s.type === "board");
if (boards.length === 0) return "Select a board.";

const made = [];
for (const board of boards) {
  if (REPLACE) {
    for (const old of penpotUtils.findShapes(s => s.getPluginData(KEY) === board.id, penpot.currentPage.root)) old.remove();
  }
  let x = board.x + board.width + GAP;
  for (const width of widths) {
    const copy = board.clone();
    copy.name = \`\${board.name} · \${width}\`;
    copy.resize(width, board.height);
    copy.x = x;
    copy.y = board.y;
    const layout = copy.flex ?? copy.grid;
    if (FIT && layout) layout.verticalSizing = "auto";
    copy.setPluginData(KEY, board.id);
    made.push(copy);
    x += width + GAP;
  }
}
viewport.focus([...boards, ...made]);
return \`\${widths.length} widths of \${boards.map(b => \`"\${b.name}"\`).join(", ")}: \${widths.join(", ")} px\`;
`;

const darkMode = `// Makes a dark mode copy of the selected board, next to it, to judge how a
// dark theme could look. Colours change by how they look (in OKLCH):
// - greys and very light tints turn around: white backgrounds become dark,
//   dark text becomes light, light borders become dark ones;
// - stronger colours (a brand blue, a red) keep their hue and colourfulness
//   and get a little lighter, so they still stand out on dark;
// - "Map" sets colours of your own: "#ffffff = #17181a, #3d5afe = #6b83ff".
// Fills, strokes, gradients and text colours change; pictures stay. A copy
// is a starting point: the colours lose their link to library colours.
const MAP = param("Map", "");
const DARKEST = param("Darkest background (0-100)", 20, { min: 0, max: 40, step: 1 });

const boards = selection().filter(s => s.type === "board");
if (boards.length === 0) return "Select a board.";
const own = new Map(MAP.split(",").map(pair => pair.split("=").map(s => s.trim().toLowerCase())).filter(p => /^#[0-9a-f]{6}$/.test(p[0]) && /^#[0-9a-f]{6}$/.test(p[1] ?? "")));

// sRGB ⇄ OKLab
const toLinear = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = v => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
function toLab(hex) {
  const n = parseInt(hex.slice(1, 7), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(v => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function toHex([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return \`#\${rgb.map(v => Math.round(Math.min(1, Math.max(0, toSrgb(v))) * 255).toString(16).padStart(2, "0")).join("")}\`;
}
const LOW = DARKEST / 100;
function dark(hex) {
  const key = hex.slice(0, 7).toLowerCase();
  if (own.has(key)) return own.get(key);
  const [L, a, b] = toLab(key);
  const C = Math.hypot(a, b);
  // Greys and pale tints: lightness turned around, white to LOW and black
  // to 0.96, on a curve, so text stays bright and light borders stay dark.
  if (C < 0.04 || L > 0.9) {
    const k = C < 0.04 ? 1 : 0.6;
    return toHex([0.96 - (0.96 - LOW) * L * L, a * k, b * k]);
  }
  // Colours: the same hue and chroma, a bit lighter when dark.
  return toHex([Math.max(L, Math.min(0.75, L + 0.08)), a, b]);
}

const changeFill = f => {
  if (f.fillImage) return f;
  const out = { ...f };
  delete out.fillColorRefId;
  delete out.fillColorRefFile;
  if (f.fillColor) out.fillColor = dark(f.fillColor);
  if (f.fillColorGradient) out.fillColorGradient = { ...f.fillColorGradient, stops: f.fillColorGradient.stops.map(s => ({ ...s, color: dark(s.color) })) };
  return out;
};
const changeStroke = f => {
  const out = { ...f };
  delete out.strokeColorRefId;
  delete out.strokeColorRefFile;
  if (f.strokeColor) out.strokeColor = dark(f.strokeColor);
  if (f.strokeColorGradient) out.strokeColorGradient = { ...f.strokeColorGradient, stops: f.strokeColorGradient.stops.map(s => ({ ...s, color: dark(s.color) })) };
  return out;
};

const made = [];
const skipped = [];
let changed = 0;
for (const board of boards) {
  const copy = board.clone();
  copy.name = \`\${board.name} · dark\`;
  copy.x = board.x + board.width + 80;
  copy.y = board.y;
  for (const s of [copy, ...penpotUtils.findShapes(() => true, copy)]) {
    if (Array.isArray(s.fills) && s.fills.length > 0) {
      s.fills = s.fills.map(changeFill);
      changed++;
    } else if (s.fills === "mixed") skipped.push(s.name);
    if (Array.isArray(s.strokes) && s.strokes.length > 0) s.strokes = s.strokes.map(changeStroke);
  }
  made.push(copy);
}
if (skipped.length) print(\`Texts with several colours, left as they were: \${skipped.join(", ")}\`);
penpot.selection = made;
viewport.focus([...boards, ...made]);
return \`\${made.length} dark \${made.length === 1 ? "copy" : "copies"}, \${changed} layers recoloured\`;
`;

const handoffSpec = `// Annotates the selected board for handoff: each layer's size and colour,
// text styles, and the space to its neighbours and the board's edges. The
// notes go into one group on top of the board, not into it, so the design
// stays as it is: hide the group or delete it when you're done. Running it
// again replaces the board's notes. Colours show their token or library
// colour name when they have one.
const SIZES = param("Sizes and colours", true);
const DISTANCES = param("Distances", true);
const TEXT = param("Text styles", true);
const DEEP = param("Inside groups and boards too", false);
const INK = param("Colour of the distances", "#ff3366");
const KEY = "spec-of";

const boards = selection().filter(s => s.type === "board");
if (boards.length === 0) return "Select a board.";
const libraryColours = new Map([penpot.library.local, ...penpot.library.connected].flatMap(l => l.colors.map(c => [c.id, c])));
const colourName = s => {
  const f = Array.isArray(s.fills) ? s.fills.find(x => x.fillColor && !x.fillImage) : null;
  if (!f) return null;
  const named = s.tokens?.fill ?? (f.fillColorRefId ? libraryColours.get(f.fillColorRefId)?.name : null);
  return named ? \`\${f.fillColor} \${named}\` : f.fillColor;
};
const hidden = s => {
  for (let p = s; p; p = p.parent) if (p.hidden) return true;
  return false;
};

// A label: a small filled pill with white text, centred on (x, y).
function tag(text, x, y, colour) {
  const w = Math.ceil(text.length * 5.6 + 10), h = 15;
  const pill = Rectangle({ name: "tag", x: Math.round(x - w / 2), y: Math.round(y - h / 2), width: w, height: h, fills: [fill(colour)], borderRadius: 3 });
  const label = Text(text, { name: text, x: Math.round(x - w / 2) + 5, y: Math.round(y - h / 2) + 1, fontSize: "10" });
  label.fills = [fill("#ffffff")];
  label.fontWeight = "600";
  return [pill, label];
}
const line = (x, y, width, height) => Rectangle({ name: "line", x, y, width: Math.max(1, width), height: Math.max(1, height), fills: [fill(INK)] });
const short = v => String(Math.round(v * 10) / 10);

let notes = 0;
const made = [];
for (const board of boards) {
  for (const old of penpotUtils.findShapes(s => s.getPluginData(KEY) === board.id, penpot.currentPage.root)) old.remove();
  const parts = [...tag(\`\${board.name} · \${short(board.width)} × \${short(board.height)}\`, board.x + 80, board.y - 12, "#1f2933")];
  const items = (DEEP ? penpotUtils.findShapes(() => true, board) : board.children).filter(s => !hidden(s));
  // The board the distances of an item are measured in.
  const boardOf = s => {
    for (let p = s.parent; p; p = p.parent) if (p.type === "board") return p;
    return board;
  };
  const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height;
  for (const s of items) {
    const box = boardOf(s);
    // Penpot gives a new object for each parent, so layers compare by id.
    const others = items.filter(o => o.id !== s.id && boardOf(o).id === box.id && !inside(s, o) && !inside(o, s));
    const top = s.y, left = s.x, right = s.x + s.width, bottom = s.y + s.height;
    if (SIZES || (TEXT && s.type === "text")) {
      parts.push(Rectangle({ name: "outline", x: left, y: top, width: Math.max(1, s.width), height: Math.max(1, s.height), fills: [], strokes: [stroke(INK, 1, 0.5)] }));
      const colour = SIZES ? colourName(s) : null;
      const text = s.type === "text" && TEXT
        ? \`\${s.fontFamily} \${s.fontSize}/\${s.fontWeight}\${colour ? \` · \${colour}\` : ""}\`
        : SIZES ? \`\${short(s.width)} × \${short(s.height)}\${colour && s.type !== "text" ? \` · \${colour}\` : ""}\` : null;
      if (text) parts.push(...tag(text, left + s.width / 2, bottom + 10, "#1f2933"));
      notes++;
    }
    if (!DISTANCES) continue;
    const overlapsY = o => o.y < bottom && o.y + o.height > top;
    const overlapsX = o => o.x < right && o.x + o.width > left;
    // Vertical distances a quarter in, clear of the size tag in the middle.
    const midY = top + s.height / 2, midX = left + s.width / 4;
    // Left and above: to the nearest neighbour, else to the board's edge.
    const leftOf = others.filter(o => overlapsY(o) && o.x + o.width <= left + 0.5).map(o => o.x + o.width);
    const fromX = leftOf.length ? Math.max(...leftOf) : box.x;
    const above = others.filter(o => overlapsX(o) && o.y + o.height <= top + 0.5).map(o => o.y + o.height);
    const fromY = above.length ? Math.max(...above) : box.y;
    const gaps = [[fromX, left, "x"], [fromY, top, "y"]];
    // Right and below only to the board's edge, when nothing is in between.
    if (!others.some(o => overlapsY(o) && o.x >= right - 0.5)) gaps.push([right, box.x + box.width, "x"]);
    if (!others.some(o => overlapsX(o) && o.y >= bottom - 0.5)) gaps.push([bottom, box.y + box.height, "y"]);
    for (const [a, b, axis] of gaps) {
      const d = b - a;
      if (d < 0.5) continue;
      if (axis === "x") parts.push(line(a, Math.round(midY), d, 1), ...tag(short(d), a + d / 2, midY - 9, INK));
      else parts.push(line(Math.round(midX), a, 1, d), ...tag(short(d), midX + 14, a + d / 2, INK));
    }
  }
  const group = Group({ name: \`\${board.name} · spec\` }, ...parts);
  group.setPluginData(KEY, board.id);
  made.push(group);
}
penpot.selection = made;
viewport.focus(boards);
return \`\${notes} layers annotated on \${boards.length} \${boards.length === 1 ? "board" : "boards"}; the notes are in "\${made.map(g => g.name).join('", "')}"\`;
`;

const contentsBoard = `// Makes a contents board for this page: a small picture of every board,
// with its name, in a grid to the left of them. In view mode (the
// prototype) a click on a picture goes to that board; when the page has no
// flow yet, view mode starts on the contents. Running it again replaces
// the contents board, so pictures and names stay up to date.
const COLUMNS = param("Columns", 4, { min: 1, max: 10, step: 1 });
const WIDTH = param("Picture width", 240, { min: 80, max: 600, step: 20 });
const TITLE = param("Title", "Contents");
const LINK = param("Link to the boards", true);
const KEY = "contents-of";

const page = penpot.currentPage;
for (const old of page.root.children.filter(s => s.getPluginData(KEY) === page.id)) old.remove();
const boards = page.root.children.filter(s => s.type === "board" && !s.hidden).sort((a, b) => a.y - b.y || a.x - b.x);
if (boards.length === 0) return "There are no boards on this page.";

const GAP = 32, PAD = 40, BOX = Math.round(WIDTH * 0.75), LABEL = 28;
const columns = Math.min(COLUMNS, boards.length), rowsCount = Math.ceil(boards.length / columns);
const width = PAD * 2 + columns * WIDTH + (columns - 1) * GAP;
const height = PAD + 56 + rowsCount * (BOX + LABEL) + (rowsCount - 1) * GAP + PAD;
const X = Math.min(...boards.map(b => b.x)) - width - 200, Y = Math.min(...boards.map(b => b.y));

const exportPng = async (board, scale) => {
  // Penpot exports what it has saved: right after a change, wait a moment.
  for (let tries = 0; ; tries++) {
    try {
      return await board.export({ type: "png", scale });
    } catch (e) {
      if (tries >= 4) throw e;
      await sleep(1500);
    }
  }
};
const contents = Board({ name: TITLE, x: X, y: Y, width, height, fills: [fill("#ffffff")] });
contents.setPluginData(KEY, page.id);
const title = Text(TITLE, { name: "Title", x: X + PAD, y: Y + PAD - 8, fontSize: "28" });
title.fontWeight = "700";
title.fills = [fill("#212529")];
contents.appendChild(title);
for (const [i, b] of boards.entries()) {
  print(\`\${i + 1} of \${boards.length}: \${b.name}\`);
  const cx = X + PAD + (i % columns) * (WIDTH + GAP);
  const cy = Y + PAD + 56 + Math.floor(i / columns) * (BOX + LABEL + GAP);
  // The picture fits the box; twice the pixels, for sharp screens.
  const fit = Math.min(WIDTH / b.width, BOX / b.height);
  const bytes = await exportPng(b, Math.min(2, fit * 2));
  const img = await penpot.uploadMediaData(\`\${b.name} (contents)\`, bytes, "image/png");
  const pw = Math.round(b.width * fit), ph = Math.round(b.height * fit);
  const cell = Board({ name: b.name, x: cx, y: cy, width: WIDTH, height: BOX + LABEL, fills: [] },
    Rectangle({ name: "Box", x: cx, y: cy, width: WIDTH, height: BOX, fills: [fill("#f1f3f5")], borderRadius: 8 }),
    Rectangle({ name: "Picture", x: cx + Math.round((WIDTH - pw) / 2), y: cy + Math.round((BOX - ph) / 2), width: pw, height: ph, fills: [{ fillOpacity: 1, fillImage: img }] }));
  const label = Text(b.name, { name: "Name", x: cx, y: cy + BOX + 6, fontSize: "14" });
  label.fills = [fill("#495057")];
  cell.appendChild(label);
  contents.appendChild(cell);
  if (LINK) cell.addInteraction("click", { type: "navigate-to", destination: b });
}
penpot.selection = [contents];
viewport.focus(contents);
return \`"\${TITLE}" with \${boards.length} boards\${LINK ? ", each a link in view mode" : ""}\`;
`;

const visualDiff = `// Compares two selected layers pixel by pixel, say two versions of a
// board, or a board and a screenshot of the built app (paste it into
// Penpot as a picture). The result is a new picture next to them: the
// first one faded, and every pixel that differs in red. The output says how
// much differs and where (the box around the differences). When the sizes
// differ, the second is scaled to the first. "Tolerance" lets small
// colour differences (anti-aliasing, compression) pass.
const TOLERANCE = param("Tolerance (0–255)", 24, { min: 0, max: 128, step: 2 });
const SCALE = param("Scale", 1, { min: 0.25, max: 2, step: 0.25 });

const [a, b] = selection();
if (!a || !b || selection().length !== 2) return "Select exactly two layers to compare: first the one to compare with.";
const exportPng = async layer => {
  // Penpot exports what it has saved: right after a change, wait a moment.
  for (let tries = 0; ; tries++) {
    try {
      return await layer.export({ type: "png", scale: SCALE });
    } catch (e) {
      if (tries >= 4) throw e;
      await sleep(1500);
    }
  }
};
print(\`Comparing "\${a.name}" with "\${b.name}"…\`);
const [pa, pb] = [await exportPng(a), await exportPng(b)];

const w = createWorker(w => {
  w.onrequest = async ({ data }) => {
    const [ia, ib] = await Promise.all([data.a, data.b].map(p => createImageBitmap(new Blob([p], { type: "image/png" }))));
    const W = ia.width, H = ia.height;
    const pixels = img => {
      const c = new OffscreenCanvas(W, H), g = c.getContext("2d");
      g.drawImage(img, 0, 0, W, H);
      return g.getImageData(0, 0, W, H);
    };
    const da = pixels(ia), db = pixels(ib);
    const out = new ImageData(W, H);
    let changed = 0, minX = W, minY = H, maxX = -1, maxY = -1;
    for (let i = 0; i < da.data.length; i += 4) {
      const d = Math.max(...[0, 1, 2, 3].map(k => Math.abs(da.data[i + k] - db.data[i + k])));
      const p = i / 4, x = p % W, y = (p - x) / W;
      if (d > data.tolerance) {
        changed++;
        out.data.set([230, 40, 60, 255], i);
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      } else {
        // The first picture, faded to a light grey.
        const l = (da.data[i] * 0.3 + da.data[i + 1] * 0.59 + da.data[i + 2] * 0.11) * (da.data[i + 3] / 255) + 255 * (1 - da.data[i + 3] / 255);
        const v = Math.round(200 + l * 0.2);
        out.data.set([v, v, v, 255], i);
      }
    }
    const c = new OffscreenCanvas(W, H);
    c.getContext("2d").putImageData(out, 0, 0);
    const png = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
    return { png, width: W, height: H, changed, total: W * H, box: maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }, scaled: ib.width !== W || ib.height !== H };
  };
});
const r = await w.request({ a: pa, b: pb, tolerance: TOLERANCE });
w.terminate();

const share = (r.changed / r.total) * 100;
if (r.scaled) print(\`"\${b.name}" is another size: it was scaled to "\${a.name}".\`);
if (r.changed === 0) return \`No difference between "\${a.name}" and "\${b.name}" (tolerance \${TOLERANCE}).\`;
const img = await penpot.uploadMediaData(\`Diff \${a.name} ↔ \${b.name}\`, r.png, "image/png");
const x = Math.max(a.x + a.width, b.x + b.width) + 80;
const diff = Rectangle({ name: \`Diff · \${a.name} ↔ \${b.name}\`, x, y: a.y, width: a.width, height: a.height, fills: [{ fillOpacity: 1, fillImage: img }] });
const parts = [diff];
if (r.box) {
  // The box around everything that differs.
  const k = a.width / r.width;
  parts.push(Rectangle({ name: "Where it differs", x: x + r.box.x * k - 4, y: a.y + r.box.y * k - 4, width: r.box.width * k + 8, height: r.box.height * k + 8, fills: [], strokes: [stroke("#e62842", 2)] }));
}
const label = Text(\`\${share < 0.01 ? "< 0.01" : share.toFixed(2)} % differs\`, { name: "Share", x, y: a.y - 28, fontSize: "14" });
label.fills = [fill("#e62842")];
parts.push(label);
const group = Group({ name: \`Diff · \${a.name} ↔ \${b.name}\` }, ...parts);
penpot.selection = [group];
viewport.focus([a, b, group]);
const at = r.box ? \`, between x \${Math.round(r.box.x / SCALE)}–\${Math.round((r.box.x + r.box.width) / SCALE)} and y \${Math.round(r.box.y / SCALE)}–\${Math.round((r.box.y + r.box.height) / SCALE)}\` : "";
return \`\${share.toFixed(2)} % of the pixels differ\${at}\`;
`;

const styleGuide = `// Makes a style guide board from this file's library and tokens: the
// colours as swatches with their hex values, the colour tokens (their
// swatches use the token, so they follow the active theme), the
// typographies and typography tokens as samples set in them, spacing and
// radius tokens, and one copy of each component. The board is built with
// flex layouts, so it reflows when you change it. Running it again
// replaces it in the same place.
const TITLE = param("Title", "Style guide");
const SAMPLE = param("Sample text", "The quick brown fox jumps over the lazy dog");
const WIDTH = param("Width (px)", 1200, { min: 600, max: 4000, step: 50 });
const MAX_COMPONENTS = param("At most components", 60, { min: 0, max: 500, step: 1 });
const KEY = "style-guide";

const lib = penpot.library.local;
// Numbers in names sort as numbers (50 before 100); localeCompare's options don't work here.
const natural = new Intl.Collator(undefined, { numeric: true }).compare;
const byPath = (a, b) => (a.path ?? "").localeCompare(b.path ?? "") || natural(a.name, b.name);
const colours = [...lib.colors].sort(byPath);
// Typographies from the largest; spacing and radii from the smallest.
const typographies = [...lib.typographies].sort((a, b) => (a.path ?? "").localeCompare(b.path ?? "") || Number(b.fontSize) - Number(a.fontSize) || a.name.localeCompare(b.name));
const components = [...lib.components].sort(byPath);
// Tokens of the active sets; a later set wins, as in Penpot.
const tokens = new Map();
for (const set of lib.tokens.sets) if (set.active) for (const t of set.tokens) tokens.set(t.name, t);
const ofType = (...types) => [...tokens.values()].filter(t => types.includes(t.type)).sort((a, b) => natural(a.name, b.name));
const colourTokens = ofType("color");
const typeTokens = ofType("typography");
const bySize = list => list.filter(t => Number.isFinite(Number(t.resolvedValue))).sort((a, b) => Number(a.resolvedValue) - Number(b.resolvedValue));
const spacing = bySize(ofType("spacing", "dimension", "sizing"));
const radii = bySize(ofType("borderRadius"));
if (colours.length + typographies.length + components.length + colourTokens.length + typeTokens.length + spacing.length + radii.length === 0) {
  return "This file has no library colours, typographies, components or tokens yet.";
}

// --- building blocks: flex boards and text -----------------------------------
const INK = "#212529", MUTED = "#868e96", LINE = "#dee2e6";
function box(name, dir, { gap = 0, pad = 0, wrap = false, width = 0, background = null } = {}) {
  const b = Board({ name, width: width || 100, height: 100, fills: background ? [fill(background)] : [] });
  const l = b.addFlexLayout();
  l.dir = dir;
  l.wrap = wrap ? "wrap" : "nowrap";
  l.rowGap = gap;
  l.columnGap = gap;
  l.topPadding = pad;
  l.rightPadding = pad;
  l.bottomPadding = pad;
  l.leftPadding = pad;
  l.alignItems = "start";
  l.horizontalSizing = width ? "fix" : "auto";
  l.verticalSizing = "auto";
  return b;
}
// Puts shapes into a flex board, one after the other; "fill" ones as wide as it.
function put(parent, ...shapes) {
  for (const s of shapes.flat()) {
    if (!s) continue;
    parent.flex.appendChild(s);
    if (FILL.has(s.id)) s.layoutChild.horizontalSizing = "fill";
  }
  return parent;
}
const FILL = new Set();
const wide = s => (FILL.add(s.id), s);
function text(characters, size, { weight = "400", colour = INK, wrap = false } = {}) {
  if (!characters) return null;
  const t = Text(characters, { name: characters.slice(0, 40), fontSize: String(size), fontWeight: weight });
  t.fills = [fill(colour)];
  if (wrap) {
    t.growType = "auto-height";
    wide(t);
  }
  return t;
}
const section = (title, ...content) => wide(put(box(title, "column", { gap: 16 }), text(title, 24, { weight: "600" }), ...content));
const grid = (name, cards) => wide(put(box(name, "row", { gap: 24, wrap: true }), cards));
const groups = async (list, make) => {
  const out = [];
  for (const path of [...new Set(list.map(x => x.path ?? ""))]) {
    if (path) out.push(text(path, 13, { weight: "600", colour: MUTED }));
    out.push(await make(list.filter(x => (x.path ?? "") === path), path));
  }
  return out;
};

// A swatch card: the colour, a name and a value.
function card(name, value, paint) {
  const swatch = Rectangle({ name: "swatch", width: 140, height: 88 });
  swatch.borderRadius = 8;
  swatch.strokes = [{ ...stroke(LINE, 1), strokeAlignment: "inner" }];
  paint(swatch);
  return put(box(name, "column", { gap: 4, width: 140 }), swatch, text(name, 13, { weight: "600", wrap: true }), text(value, 12, { colour: MUTED, wrap: true }));
}
const valueOf = c => (c.color ? \`\${c.color.toUpperCase()}\${c.opacity !== undefined && c.opacity < 1 ? \` · \${Math.round(c.opacity * 100)} %\` : ""}\` : c.gradient ? "gradient" : c.image ? "picture" : "");
const tokenValue = t => \`\${t.resolvedValue}\${String(t.value) !== String(t.resolvedValue) ? \` · \${t.value}\` : ""}\`;
// A sample line: what it is on the left, the sample on the right.
const specimen = (name, spec, style) => {
  const sample = text(SAMPLE, 16, { wrap: true });
  style(sample);
  return wide(put(box(name, "row", { gap: 32 }),
    put(box(\`\${name} · about\`, "column", { gap: 4, width: 240 }), text(name, 13, { weight: "600", wrap: true }), text(spec, 12, { colour: MUTED, wrap: true })),
    sample));
};
const px = v => (typeof v === "number" || /^[\\d.]+$/.test(String(v)) ? \`\${v}px\` : String(v ?? ""));

// --- the sections ------------------------------------------------------------
// One by one, with a short pause now and then: Penpot stays responsive and
// a large library doesn't hit the time limit.
let rested = Date.now();
async function each(list, make) {
  const out = [];
  for (const x of list) {
    out.push(make(x));
    if (Date.now() - rested > 300) {
      await sleep(1);
      rested = Date.now();
    }
  }
  return out;
}
const parts = [];
// On a page with many layers each new one takes longer: say how far it got.
const step = name => print(\`\${name}…\`);
if (colours.length) {
  step("Colours");
  parts.push(section("Colours", ...(await groups(colours, async list =>
    grid("swatches", await each(list, c => card(c.name, valueOf(c), s => { s.fills = [c.asFill()]; })))))));
}
if (colourTokens.length) {
  step("Colour tokens");
  parts.push(section("Colour tokens", grid("swatches", await each(colourTokens, t => card(t.name, tokenValue(t), s => s.applyToken(t, ["fill"]))))));
}
if (typographies.length) {
  step("Typography");
  const spec = y => \`\${y.fontFamily} \${y.fontWeight}\${y.fontStyle === "italic" ? " italic" : ""} · \${px(y.fontSize)} / \${y.lineHeight}\${Number(y.letterSpacing) ? \` · \${px(y.letterSpacing)}\` : ""}\`;
  parts.push(section("Typography", ...(await groups(typographies, async list =>
    wide(put(box("samples", "column", { gap: 20 }), await each(list, y => specimen(y.name, spec(y), s => y.applyToText(s)))))))));
}
if (typeTokens.length) {
  step("Typography tokens");
  parts.push(section("Typography tokens", wide(put(box("samples", "column", { gap: 20 }), await each(typeTokens, t => {
    const v = (Array.isArray(t.resolvedValue) ? t.resolvedValue[0] : t.resolvedValue) ?? {};
    const family = [].concat(v.fontFamilies ?? []).join(", ");
    return specimen(t.name, [family, v.fontWeights, v.fontSizes && \`\${px(v.fontSizes)} / \${v.lineHeight ?? "auto"}\`].filter(Boolean).join(" · "), s => s.applyToken(t));
  })))));
}
if (spacing.length) {
  step("Spacing");
  parts.push(section("Spacing", wide(put(box("scale", "column", { gap: 10 }), await each(spacing, t => {
    const bar = Rectangle({ name: t.name, width: Math.max(1, Math.min(Number(t.resolvedValue), WIDTH - 400)), height: 16, fills: [fill("#74c0fc")] });
    return put(box(t.name, "row", { gap: 16 }), put(box("name", "column", { width: 240 }), text(\`\${t.name} · \${px(t.resolvedValue)}\`, 12, { wrap: true })), bar);
  })))));
}
if (radii.length) {
  step("Radius");
  parts.push(section("Radius", grid("corners", await each(radii, t => card(t.name, px(t.resolvedValue), s => {
    s.fills = [fill("#e7f5ff")];
    s.strokes = [stroke("#74c0fc", 1)];
    s.applyToken(t, ["borderRadiusTopLeft", "borderRadiusTopRight", "borderRadiusBottomRight", "borderRadiusBottomLeft"]);
  })))));
}
let left = 0;
if (components.length && MAX_COMPONENTS > 0) {
  step("Components");
  const shown = components.slice(0, MAX_COMPONENTS);
  left = components.length - shown.length;
  parts.push(section("Components", grid("components", await each(shown, c =>
    put(box(c.name, "column", { gap: 8 }), c.instance(), text([c.path, c.name].filter(Boolean).join(" / "), 12, { colour: MUTED }))))));
}

// --- the board: where the last one was, else right of everything ------------
const old = penpot.currentPage.root.children.find(s => s.getPluginData(KEY) === "board");
const all = penpot.currentPage.root.children.filter(s => s !== old && s.id !== old?.id);
const x = old ? old.x : all.length ? Math.round(Math.max(...all.map(s => s.x + s.width)) + 200) : 0;
const y = old ? old.y : all.length ? Math.round(Math.min(...all.map(s => s.y))) : 0;
old?.remove();
const file = penpot.currentFile?.name;
const header = wide(put(box("header", "column", { gap: 8 }),
  text(TITLE, 40, { weight: "700" }),
  text([file, new Date().toISOString().slice(0, 10)].filter(Boolean).join(" · "), 14, { colour: MUTED })));
const guide = put(box(TITLE, "column", { gap: 56, pad: 64, width: WIDTH, background: "#ffffff" }), header, parts);
guide.x = x;
guide.y = y;
guide.setPluginData(KEY, "board");
viewport.focus(guide);
if (left) print(\`\${left} more components left out: "At most components" is \${MAX_COMPONENTS}.\`);
const count = (n, one, many = \`\${one}s\`) => n && \`\${n} \${n === 1 ? one : many}\`;
return \`\${TITLE}: \${[
  count(colours.length, "colour"), count(colourTokens.length, "colour token"), count(typographies.length, "typography", "typographies"),
  count(typeTokens.length, "typography token"), count(spacing.length, "spacing token"), count(radii.length, "radius token", "radius tokens"),
  count(components.length - left, "component"),
].filter(Boolean).join(", ")}\`;
`;

const themePreviews = `// Shows the selected boards in every token theme, side by side. For each
// theme (one from each group, in every combination: Light and Dark ×
// Brand A and B) it switches to that theme, waits until Penpot has applied
// and saved the tokens, and exports a picture of each board. The pictures
// go under (or right of) the board, each labelled with its themes; the
// themes you had are switched back at the end. Running it again replaces
// the pictures.
const PLACE = param("Place", "Below the board", { choices: ["Below the board", "Right of the board"] });
const SCALE = param("Picture scale", "2×", { choices: ["1×", "2×"] });
const MAX = 16;
const KEY = "themes-of";

const boards = selection().filter(s => s.type === "board");
if (boards.length === 0) return "Select the boards to show in every theme.";
const catalog = penpot.library.local.tokens;
const themes = catalog.themes;
if (themes.length === 0) return "This file has no token themes. Make some in the Tokens panel under Themes (e.g. Light and Dark, each with its own sets).";

// One theme from each group, in every combination.
const groups = [...new Set(themes.map(t => t.group))].map(g => themes.filter(t => t.group === g));
let combos = [[]];
for (const list of groups) combos = combos.flatMap(c => list.map(t => [...c, t]));
if (combos.length > MAX) {
  print(\`\${combos.length} combinations of themes; the first \${MAX} are shown.\`);
  combos = combos.slice(0, MAX);
}
const label = combo => combo.map(t => (groups.length > 1 && t.group ? \`\${t.group}: \${t.name}\` : t.name)).join(" · ");

// What is active now, to switch back to at the end.
const before = { themes: themes.filter(t => t.active).map(t => t.id), sets: catalog.sets.filter(s => s.active).map(s => s.id) };
const activate = ids => {
  for (const t of catalog.themes) if (t.active && !ids.includes(t.id)) t.toggleActive();
  for (const t of catalog.themes) if (!t.active && ids.includes(t.id)) t.toggleActive();
};

// What the tokens change on a board: to see when Penpot has applied them.
const look = board => JSON.stringify([board, ...penpotUtils.findShapes(() => true, board)].map(s => [
  s.fills, s.strokes, s.width, s.height, s.opacity, s.borderRadius, s.type === "text" ? [s.fontFamily, s.fontSize, s.fontWeight] : null,
]));
// Penpot exports what it has saved: wait until the boards stop changing and
// a save came after the last change.
async function settle() {
  let saves = 0, mark = 0, last = null, still = 0;
  const listener = on("save", () => saves++);
  try {
    for (let i = 0; i < 40 && still < 3; i++) {
      await sleep(250);
      const now = boards.map(look).join();
      if (now === last) still++;
      else {
        still = 0;
        mark = saves;
      }
      last = now;
    }
    for (let i = 0; i < 24 && saves <= mark; i++) await sleep(250);
  } finally {
    listener.off();
  }
}
const picture = async board => {
  for (let tries = 0; ; tries++) {
    try {
      return await board.export({ type: "png", scale: SCALE === "2×" ? 2 : 1 });
    } catch (e) {
      if (tries >= 4) throw e;
      await sleep(1500);
    }
  }
};

const shots = boards.map(() => []);
try {
  for (const combo of combos) {
    print(\`\${label(combo)}…\`);
    activate(combo.map(t => t.id));
    await settle();
    for (const [i, board] of boards.entries()) shots[i].push({ name: label(combo), png: await picture(board) });
  }
} finally {
  // The themes and sets as they were.
  activate(before.themes);
  for (const set of catalog.sets) if (set.active !== before.sets.includes(set.id)) set.toggleActive();
}

// The pictures, labelled, in a group next to each board; earlier ones go.
const made = [];
for (const [i, board] of boards.entries()) {
  for (const old of penpot.currentPage.root.children.filter(s => s.getPluginData(KEY) === board.id)) old.remove();
  const below = PLACE === "Below the board";
  let x = below ? board.x : board.x + board.width + 80;
  const y = below ? board.y + board.height + 80 : board.y;
  const items = [];
  for (const shot of shots[i]) {
    const image = await penpot.uploadMediaData(\`\${board.name} · \${shot.name}\`, shot.png, "image/png");
    const caption = Text(shot.name, { name: "Theme", x, y, fontSize: "14", fontWeight: "600" });
    caption.fills = [fill("#495057")];
    const pic = Rectangle({ name: shot.name, x, y: y + 28, width: board.width, height: board.height, fills: [{ fillOpacity: 1, fillImage: image }] });
    items.push(caption, pic);
    x += board.width + 40;
  }
  const group = Group({ name: \`Themes · \${board.name}\` }, ...items);
  group.setPluginData(KEY, board.id);
  made.push(group);
}
viewport.focus([...boards, ...made]);
return \`\${boards.length === 1 ? \`"\${boards[0].name}"\` : \`\${boards.length} boards\`} in \${combos.length} \${combos.length === 1 ? "theme" : "themes"}: \${combos.map(label).join(", ")}\`;
`;

const htmlImport = `// Brings HTML into Penpot as layers you can edit: paste markup (with its
// <style>, or links to stylesheets) or choose an .html file, and the
// browser lays it out at the width you set. Every box with something to
// see becomes a board or rectangle (colours, gradients, borders, corners,
// shadows), text becomes text in the nearest font Penpot has (bold and
// coloured words included), inline SVG stays vector, pictures come along
// where the browser may read them. Flex boxes become flex layouts. Scripts
// in the HTML (such as the Tailwind CDN) run only if you allow it.
const WIDTH = param("Width (px)", 1280, { min: 240, max: 3840, step: 10 });
const FLEX = param("Flex layouts as in the HTML", true);
const SCRIPTS = param("Run the page's scripts", false);

const SAMPLE = \`<style>
  body { font-family: system-ui, sans-serif; background: #f1f3f5; margin: 0; padding: 48px; }
  .card { display: flex; flex-direction: column; gap: 12px; max-width: 360px; padding: 24px; background: #fff;
          border-radius: 16px; box-shadow: 0 8px 24px rgba(0, 0, 0, .08); }
  .tag { align-self: start; padding: 4px 10px; border-radius: 999px; background: linear-gradient(90deg, #6911d4, #3d5afe);
         color: #fff; font-size: 12px; font-weight: 600; }
  h2 { margin: 0; font-size: 24px; color: #212529; }
  p { margin: 0; color: #495057; line-height: 1.5; }
  button { padding: 10px 16px; border: 0; border-radius: 8px; background: #212529; color: #fff; font: 600 15px system-ui; }
</style>
<div class="card">
  <span class="tag">New</span>
  <h2>Hello from HTML</h2>
  <p>Paste your own markup here: <strong>bold</strong> and <a href="#">linked</a> words come along.</p>
  <button>Get started</button>
</div>\`;

const win = createWindow({ title: "HTML to layers", width: 600, height: 560 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    textarea { flex: 1; margin: 10px; padding: 8px; font: 12px/1.5 ui-monospace, Menlo, monospace; border: 1px solid #8f9da366; border-radius: 6px; background: transparent; color: inherit; resize: none; }
    .bottom { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-top: 1px solid #8f9da355; }
    .bottom span { flex: 1; opacity: .8; }
    button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #6911d4; background: transparent; color: inherit; cursor: pointer; }
    button.main { background: #6911d4; color: #fff; }
  \`));
  const area = el("textarea", { "aria-label": "HTML", spellcheck: "false" });
  const status = el("span", null, "Paste HTML, or choose a file.");
  const input = el("input", { type: "file", accept: ".html,.htm", style: { display: "none" } });
  input.onchange = async () => {
    if (input.files[0]) area.value = await input.files[0].text();
  };
  let options = null;
  w.onmessage = ({ data }) => {
    options = data;
    area.value = data.sample;
  };

  // --- reading the laid-out page ---------------------------------------------
  // This runs in the page's own frame (added to it as a script) and sends
  // what it found to the window: the window can't look into that frame.
  async function measure(opts) {
  try {
  if (document.readyState !== "complete") await new Promise(r => window.addEventListener("load", r, { once: true }));
  await document.fonts?.ready;
  await new Promise(r => setTimeout(r, opts.scripts ? 1500 : 300));
  const view = window, doc = document;
  // As tall as the page's content.
  const height = Math.ceil(Math.max(doc.documentElement.getBoundingClientRect().height, doc.body?.getBoundingClientRect().bottom ?? 0, 1));
  const canvas = doc.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const colours = new Map();
  // Any CSS colour (rgb, oklch, a name…) as hex and opacity; null if invisible.
  const colour = value => {
    if (!value || value === "transparent") return null;
    if (!colours.has(value)) {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = "#000";
      canvas.fillStyle = value;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
      colours.set(value, a === 0 ? null : { color: \`#\${[r, g, b].map(v => v.toString(16).padStart(2, "0")).join("")}\`, opacity: Math.round((a / 255) * 100) / 100 });
    }
    return colours.get(value);
  };
  const px = v => parseFloat(v) || 0;
  // "a, b(c, d), e" → ["a", "b(c, d)", "e"]
  const split = text => {
    const out = [];
    let depth = 0, cur = "";
    for (const ch of text) {
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      if (ch === "," && depth === 0) {
        out.push(cur.trim());
        cur = "";
      } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };
  const COLOUR_AT = /^((?:rgba?|hsla?|oklch|oklab|lab|lch|color|hwb)\\([^)]*\\)|#[0-9a-f]{3,8}|[a-z]+)\\s*/i;
  const shadows = value => (value && value !== "none" ? split(value) : []).map(s => {
    const inset = /\\binset\\b/.test(s);
    let rest = s.replace(/\\binset\\b/, "").trim();
    let c = null;
    const m = COLOUR_AT.exec(rest) ?? /\\s((?:rgba?|oklch|hsla?)\\([^)]*\\)|#[0-9a-f]{3,8})$/i.exec(rest);
    if (m) {
      c = colour(m[1]);
      rest = rest.replace(m[1], "").trim();
    }
    const [x = 0, y = 0, blur = 0, spread = 0] = rest.split(/\\s+/).map(px);
    return c && { style: inset ? "inner-shadow" : "drop-shadow", offsetX: x, offsetY: y, blur, spread, color: c };
  }).filter(Boolean);
  const SIDES = { top: 0, right: 90, bottom: 180, left: 270, "top right": 45, "right top": 45, "bottom right": 135, "right bottom": 135, "bottom left": 225, "left bottom": 225, "top left": 315, "left top": 315 };
  const gradient = value => {
    const m = /^linear-gradient\\((.*)\\)$/s.exec(value.trim());
    if (!m) return null;
    const parts = split(m[1]);
    let angle = 180;
    if (/^-?[\\d.]+deg$/.test(parts[0])) angle = parseFloat(parts.shift());
    else if (/^to /.test(parts[0])) angle = SIDES[parts.shift().slice(3).trim()] ?? 180;
    const stops = parts.map(p => {
      const c = COLOUR_AT.exec(p);
      const at = /([\\d.]+)%\\s*$/.exec(p);
      return c && colour(c[1]) ? { ...colour(c[1]), offset: at ? parseFloat(at[1]) / 100 : null } : null;
    }).filter(Boolean);
    if (stops.length < 2) return null;
    stops.forEach((s, i) => { if (s.offset === null) s.offset = i / (stops.length - 1); });
    const a = (angle * Math.PI) / 180, dx = Math.sin(a) / 2, dy = -Math.cos(a) / 2;
    return { type: "linear", startX: 0.5 - dx, startY: 0.5 - dy, endX: 0.5 + dx, endY: 0.5 + dy, width: 1, stops: stops.map(s => ({ color: s.color, opacity: s.opacity, offset: s.offset })) };
  };
  const fontOf = cs => ({
    family: cs.fontFamily, size: px(cs.fontSize), weight: String(Math.round(Number(cs.fontWeight) / 100) * 100 || 400), style: cs.fontStyle === "italic" ? "italic" : "normal",
    lineHeight: cs.lineHeight === "normal" ? 1.2 : Math.round((px(cs.lineHeight) / px(cs.fontSize)) * 100) / 100,
    letterSpacing: cs.letterSpacing === "normal" ? 0 : px(cs.letterSpacing), transform: cs.textTransform, align: cs.textAlign,
    decoration: (cs.textDecorationLine || "").includes("underline") ? "underline" : (cs.textDecorationLine || "").includes("line-through") ? "line-through" : null,
    colour: colour(cs.color),
  });
  const INLINE = /^inline$|^contents$/;
  const isText = n => n.nodeType === 3 && n.textContent.trim();
  // An element with only text and inline elements in it is one text layer.
  const textOnly = (e, view) => [...e.childNodes].every(n => n.nodeType === 3 || n.nodeType === 8 || (n.nodeType === 1 && (n.localName === "br" || (INLINE.test(view.getComputedStyle(n).display) && !boxed(n, view) && textOnly(n, view)))));
  // Something to see on the element itself.
  const boxed = (e, view) => {
    const cs = view.getComputedStyle(e);
    return !!colour(cs.backgroundColor) || cs.backgroundImage !== "none" || ["Top", "Right", "Bottom", "Left"].some(s => px(cs[\`border\${s}Width\`]) > 0 && cs[\`border\${s}Style\`] !== "none" && colour(cs[\`border\${s}Color\`]))
      || cs.boxShadow !== "none";
  };
  // The runs of a text block: its words with their own styles.
  const runs = (e, view) => {
    const out = [];
    const walk = (n, cs) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out.push({ text: c.textContent, font: fontOf(cs), ws: cs.whiteSpace });
        else if (c.nodeType === 1 && c.localName === "br") out.push({ text: "\\n", font: fontOf(cs), ws: "pre" });
        else if (c.nodeType === 1) walk(c, view.getComputedStyle(c));
      }
    };
    walk(e, view.getComputedStyle(e));
    // Spaces as the browser shows them: runs of white space are one space
    // (unless pre), none at the start or end.
    let text = "";
    const kept = [];
    for (const r of out) {
      let t = /^pre/.test(r.ws) ? r.text : r.text.replace(/\\s+/g, " ");
      if (!/^pre/.test(r.ws) && (text === "" || text.endsWith(" ") || text.endsWith("\\n"))) t = t.replace(/^ /, "");
      if (!t) continue;
      kept.push({ start: text.length, end: text.length + t.length, font: r.font });
      text += t;
    }
    const trimmed = text.replace(/[ \\n]+$/, "");
    return { text: trimmed, runs: kept.map(r => ({ ...r, end: Math.min(r.end, trimmed.length) })).filter(r => r.end > r.start) };
  };

    const pictures = [];
    const picture = async src => {
      try {
        const res = await fetch(src);
        if (!res.ok) return null;
        const bytes = new Uint8Array(await res.arrayBuffer());
        pictures.push({ bytes, type: res.headers.get("content-type") || "image/png" });
        return pictures.length - 1;
      } catch {
        return null;
      }
    };
    const rect = e => {
      const r = e.getBoundingClientRect();
      return { x: r.left + view.scrollX, y: r.top + view.scrollY, w: r.width, h: r.height };
    };
    const nameOf = e => e.getAttribute("aria-label") || e.getAttribute("data-name") || \`\${e.localName}\${e.id ? \`#\${e.id}\` : e.classList[0] ? \`.\${e.classList[0]}\` : ""}\`;
    const textLayer = (e, range, block) => {
      const r = range.getBoundingClientRect();
      const lines = new Set([...range.getClientRects()].map(q => Math.round(q.top))).size;
      if (!r.width || !block.text) return null;
      // Several lines: as wide as the element, so the words wrap the same.
      const box = lines > 1 ? { ...rect(e), y: r.top + view.scrollY, h: r.height } : { x: r.left + view.scrollX, y: r.top + view.scrollY, w: r.width, h: r.height };
      if (lines > 1) {
        const cs = view.getComputedStyle(e);
        box.x += px(cs.paddingLeft) + px(cs.borderLeftWidth);
        box.w -= px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth);
      }
      return { kind: "text", name: block.text.slice(0, 40), ...box, lines, text: block.text, runs: block.runs };
    };
    async function convert(e, forced) {
      const cs = view.getComputedStyle(e);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return null;
      const box = rect(e);
      if (box.w === 0 && box.h === 0 && cs.overflow === "visible" && !e.children.length) return null;
      const node = { kind: "box", name: nameOf(e), ...box, children: [] };
      const look = boxed(e, view);
      const c = colour(cs.backgroundColor);
      node.fills = c ? [{ fillColor: c.color, fillOpacity: c.opacity }] : [];
      for (const layer of split(cs.backgroundImage === "none" ? "" : cs.backgroundImage).reverse()) {
        const g = gradient(layer);
        if (g) node.fills.push({ fillColorGradient: g, fillOpacity: 1 });
        const url = /^url\\("?(.*?)"?\\)$/.exec(layer);
        if (url) {
          const i = await picture(url[1]);
          if (i !== null) node.fills.push({ picture: i });
        }
      }
      const widths = ["Top", "Right", "Bottom", "Left"].map(s => (cs[\`border\${s}Style\`] !== "none" ? px(cs[\`border\${s}Width\`]) : 0));
      const side = widths.findIndex(v => v > 0);
      const bc = side >= 0 ? colour(cs[\`border\${["Top", "Right", "Bottom", "Left"][side]}Color\`]) : null;
      node.stroke = bc ? { color: bc, widths, style: ["dashed", "dotted"].includes(cs.borderTopStyle) ? cs.borderTopStyle : "solid" } : null;
      node.radius = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"].map(k => Math.min(px(cs[\`border\${k}Radius\`]), box.w / 2, box.h / 2));
      node.shadows = shadows(cs.boxShadow);
      node.opacity = Number(cs.opacity);
      node.clip = cs.overflowX !== "visible" || cs.overflowY !== "visible";
      node.absolute = ["absolute", "fixed"].includes(cs.position);
      node.margins = [px(cs.marginTop), px(cs.marginRight), px(cs.marginBottom), px(cs.marginLeft)];
      // Pictures, SVG and form fields.
      if (e.localName === "img") {
        const i = await picture(e.currentSrc || e.src);
        return { ...node, kind: "image", picture: i, alt: e.alt, fit: cs.objectFit };
      }
      if (e.localName === "svg") {
        const copy = e.cloneNode(true);
        copy.setAttribute("width", String(box.w));
        copy.setAttribute("height", String(box.h));
        return { ...node, kind: "svg", svg: copy.outerHTML.replace(/currentColor/g, colour(cs.color)?.color ?? "#000000") };
      }
      if (["input", "textarea", "select"].includes(e.localName)) {
        const value = e.localName === "select" ? e.selectedOptions[0]?.textContent ?? "" : e.value || e.placeholder || "";
        const font = fontOf(cs);
        if (!e.value && e.placeholder) font.colour = colour(view.getComputedStyle(e, "::placeholder").color) ?? font.colour;
        const inner = { x: box.x + px(cs.paddingLeft) + px(cs.borderLeftWidth), w: box.w - px(cs.paddingLeft) - px(cs.paddingRight) };
        if (value) node.children.push({ kind: "text", name: value.slice(0, 40), ...inner, y: box.y + (box.h - font.size * font.lineHeight) / 2, h: font.size * font.lineHeight, lines: 1, text: value, runs: [{ start: 0, end: value.length, font }] });
        node.force = true;
        return node;
      }
      // Flex boxes keep their layout; their items all become layers.
      const flex = opts.flex && /flex$/.test(cs.display);
      if (flex) {
        node.layout = {
          dir: cs.flexDirection, wrap: cs.flexWrap === "nowrap" ? "nowrap" : "wrap",
          rowGap: cs.rowGap === "normal" ? 0 : px(cs.rowGap), columnGap: cs.columnGap === "normal" ? 0 : px(cs.columnGap),
          padding: [px(cs.paddingTop) + px(cs.borderTopWidth), px(cs.paddingRight) + px(cs.borderRightWidth), px(cs.paddingBottom) + px(cs.borderBottomWidth), px(cs.paddingLeft) + px(cs.borderLeftWidth)],
          alignItems: { center: "center", "flex-end": "end", end: "end", "flex-start": "start", start: "start", baseline: "start", "self-start": "start", "self-end": "end" }[cs.alignItems] ?? "stretch",
          justifyContent: { center: "center", "flex-end": "end", end: "end", "space-between": "space-between", "space-around": "space-around", "space-evenly": "space-evenly" }[cs.justifyContent] ?? "start",
        };
      }
      if (textOnly(e, view) && [...e.childNodes].some(isText)) {
        const range = doc.createRange();
        range.selectNodeContents(e);
        const t = textLayer(e, range, runs(e, view));
        if (t) node.children.push(t);
      } else {
        for (const n of e.childNodes) {
          if (isText(n)) {
            const range = doc.createRange();
            range.selectNodeContents(n);
            const t = textLayer(e, range, { text: n.textContent.replace(/\\s+/g, " ").trim(), runs: [] });
            if (t) {
              t.runs = [{ start: 0, end: t.text.length, font: fontOf(cs) }];
              node.children.push(t);
            }
          } else if (n.nodeType === 1 && !["script", "style", "link", "meta", "title", "template", "noscript"].includes(n.localName)) {
            const child = await convert(n, flex);
            if (child) node.children.push(child);
          }
        }
      }
      node.force = forced || flex || look || (node.clip && node.children.length > 0);
      return node;
    }
    const body = doc.body;
    const root = await convert(body, true);
    const bodyColour = colour(view.getComputedStyle(body).backgroundColor) ?? colour(view.getComputedStyle(doc.documentElement).backgroundColor) ?? { color: "#ffffff", opacity: 1 };
    Object.assign(root, { x: 0, y: 0, w: opts.width, h: height, name: doc.title || "HTML", fills: [{ fillColor: bodyColour.color, fillOpacity: bodyColour.opacity }], clip: true, layout: null, margins: [0, 0, 0, 0] });
    parent.postMessage({ htmlImport: { root, pictures } }, "*");
  } catch (e) {
    parent.postMessage({ htmlImportError: String(e && e.message || e) }, "*");
  }
  }

  // The page in a frame of the width asked for, with the script above at
  // its end; its own scripts only if allowed.
  function read(html, opts) {
    // Without a doctype the browser lays a page out the old way ("quirks").
    const body = opts.scripts ? html : html.replace(/<script\\b[\\s\\S]*?<\\/script\\s*>/gi, "");
    const page = /^\\s*<!doctype/i.test(body) ? body : \`<!doctype html>\\n\${body}\`;
    const frame = el("iframe", { style: { position: "fixed", left: "-20000px", top: "0", width: \`\${opts.width}px\`, height: "900px", border: "0" } });
    frame.setAttribute("sandbox", "allow-scripts");
    // Script Console puts a check into every loop of a script; in the
    // page's frame that check does nothing.
    frame.srcdoc = \`\${page}\\n<script>var __scriptConsoleTick = () => {};\\n(\${measure.toString()})(\${JSON.stringify(opts)});</\${"script"}>\`;
    return new Promise((resolve, reject) => {
      const answer = event => {
        if (event.source !== frame.contentWindow) return;
        w.window.removeEventListener("message", answer);
        frame.remove();
        if (event.data?.htmlImport) resolve(event.data.htmlImport);
        else reject(new Error(event.data?.htmlImportError ?? "no answer"));
      };
      w.window.addEventListener("message", answer);
      w.document.body.append(frame);
    });
  }

  const go = el("button", { class: "main" }, "Import");
  go.onclick = async () => {
    go.disabled = true;
    status.textContent = "Laying it out…";
    try {
      const result = await read(area.value, options);
      status.textContent = "Making the layers…";
      w.send(result);
    } catch (e) {
      status.textContent = \`Could not read it: \${e.message}\`;
      go.disabled = false;
    }
  };
  w.document.body.append(area, el("div", { class: "bottom" }, status, input, el("button", { onclick: () => input.click() }, "Choose a file…"), go));
});
win.send({ sample: SAMPLE, width: WIDTH, flex: FLEX, scripts: SCRIPTS });
const page = await win.recv().catch(() => null);
win.close();
if (!page) return "Nothing imported.";

// --- fonts: the first of the CSS list Penpot has, else a close one -----------
const all = penpot.fonts.all;
const byLower = new Map(all.map(f => [f.name.toLowerCase(), f]));
const first = (...names) => names.map(n => byLower.get(n.toLowerCase())).find(Boolean);
const SANS = first("Inter", "Roboto", "Open Sans", "Work Sans") ?? all[0];
const SERIF = first("Source Serif 4", "Merriweather", "Noto Serif", "Lora") ?? SANS;
const MONO = first("Source Code Pro", "Roboto Mono", "JetBrains Mono", "IBM Plex Mono") ?? SANS;
const fontCache = new Map();
const fontFor = family => {
  if (!fontCache.has(family)) {
    let found = null;
    for (const raw of family.split(",")) {
      const name = raw.trim().replace(/^["']|["']$/g, "");
      found = byLower.get(name.toLowerCase());
      if (found) break;
      if (/mono|courier|consol|menlo/i.test(name)) { found = MONO; break; }
      if (/^(serif|ui-serif)$|georgia|times|garamond|baskerville/i.test(name)) { found = SERIF; break; }
      if (/^(sans-serif|system-ui|ui-sans-serif|-apple-system|blinkmacsystemfont)$|segoe|helvetica|arial|verdana/i.test(name)) { found = SANS; break; }
    }
    fontCache.set(family, found ?? SANS);
  }
  return fontCache.get(family);
};
const variantFor = (font, weight, style) => font.variants.filter(v => v.fontStyle === style).concat(font.variants)
  .sort((a, b) => Math.abs(Number(a.fontWeight) - Number(weight)) - Math.abs(Number(b.fontWeight) - Number(weight)))[0];
const setFont = (target, f) => {
  const font = fontFor(f.family);
  if (target.type === "text") font.applyToText(target, variantFor(font, f.weight, f.style));
  else font.applyToRange(target, variantFor(font, f.weight, f.style));
  target.fontSize = String(Math.round(f.size * 100) / 100);
  target.lineHeight = String(f.lineHeight);
  target.letterSpacing = String(f.letterSpacing);
  if (["uppercase", "lowercase", "capitalize"].includes(f.transform)) target.textTransform = f.transform;
  if (f.decoration) target.textDecoration = f.decoration;
  if (f.colour) target.fills = [fill(f.colour.color, f.colour.opacity)];
};

// --- the layers ----------------------------------------------------------------
const uploads = [];
for (const [i, p] of page.pictures.entries()) {
  try {
    uploads[i] = await penpot.uploadMediaData(\`html picture \${i + 1}\`, p.bytes, p.type);
  } catch {
    uploads[i] = null;
  }
}
// Right of everything on the page.
const onPage = penpot.currentPage.root.children;
const X = onPage.length ? Math.round(Math.max(...onPage.map(s => s.x + s.width)) + 200) : 0;
const Y = onPage.length ? Math.round(Math.min(...onPage.map(s => s.y))) : 0;
let count = 0, rested = Date.now();
const breathe = async () => {
  if (Date.now() - rested > 300) {
    await sleep(1);
    rested = Date.now();
  }
};
const paint = (shape, n) => {
  shape.fills = n.fills.map(f => (f.picture !== undefined ? (uploads[f.picture] ? { fillOpacity: 1, fillImage: uploads[f.picture] } : null) : f)).filter(Boolean);
  if (n.stroke) {
    const [t, r, b, l] = n.stroke.widths;
    const s = { strokeColor: n.stroke.color.color, strokeOpacity: n.stroke.color.opacity, strokeStyle: n.stroke.style, strokeAlignment: "inner", strokeWidth: Math.max(t, r, b, l) };
    if (!(t === r && r === b && b === l) && ["board", "rectangle"].includes(shape.type)) Object.assign(s, { strokeWidthTop: t, strokeWidthRight: r, strokeWidthBottom: b, strokeWidthLeft: l });
    shape.strokes = [s];
  }
  const [tl, tr, br, bl] = n.radius;
  if (tl || tr || br || bl) Object.assign(shape, { borderRadiusTopLeft: tl, borderRadiusTopRight: tr, borderRadiusBottomRight: br, borderRadiusBottomLeft: bl });
  if (n.shadows.length) shape.shadows = n.shadows.map(s => ({ ...s, hidden: false }));
  if (n.opacity < 1) shape.opacity = n.opacity;
};
async function make(n, parent, layoutParent) {
  await breathe();
  let shape = null;
  if (n.kind === "text") {
    shape = Text(n.text, { name: n.name, x: X + n.x, y: Y + n.y });
    const base = n.runs[0]?.font;
    if (base) setFont(shape, base);
    if (base?.align && ["center", "right", "justify"].includes(base.align)) shape.align = base.align;
    for (const r of n.runs.slice(1)) {
      if (JSON.stringify(r.font) !== JSON.stringify(base)) setFont(shape.getRange(r.start, r.end), r.font);
    }
    // One line: as wide as it needs; several: the width the browser had.
    if (n.lines > 1 || base?.align === "center" || base?.align === "right") {
      shape.growType = "auto-height";
      shape.resize(Math.ceil(n.w + 2), Math.ceil(n.h));
    } else shape.growType = "auto-width";
  } else if (n.kind === "image") {
    shape = Rectangle({ name: n.alt || n.name, x: X + n.x, y: Y + n.y, width: Math.max(1, n.w), height: Math.max(1, n.h) });
    paint(shape, n);
    shape.fills = uploads[n.picture] ? [{ fillOpacity: 1, fillImage: uploads[n.picture] }] : [fill("#dee2e6")];
  } else if (n.kind === "svg") {
    shape = fromSvg(n.svg);
    if (shape) {
      shape.name = n.name;
      shape.x = X + n.x;
      shape.y = Y + n.y;
    }
  } else if (n.force || n.children.length === 0) {
    const leaf = n.children.length === 0 && !n.layout;
    if (leaf && !n.fills.length && !n.stroke && !n.shadows.length) return null;
    shape = leaf ? Rectangle({ name: n.name }) : Board({ name: n.name });
    shape.x = X + n.x;
    shape.y = Y + n.y;
    shape.resize(Math.max(1, n.w), Math.max(1, n.h));
    paint(shape, n);
    if (!leaf) shape.clipContent = n.clip;
  } else {
    // A box with nothing to see: its layers go straight into the parent.
    for (const c of n.children) await make(c, parent, layoutParent);
    return null;
  }
  if (!shape) return null;
  count++;
  if (count % 100 === 0) print(\`\${count} layers…\`);
  if (layoutParent) {
    layoutParent.flex.appendChild(shape);
    if (n.absolute) {
      shape.layoutChild.absolute = true;
      shape.x = X + n.x;
      shape.y = Y + n.y;
    }
    const [mt, mr, mb, ml] = n.margins ?? [0, 0, 0, 0];
    if (mt || mr || mb || ml) Object.assign(shape.layoutChild, { topMargin: mt, rightMargin: mr, bottomMargin: mb, leftMargin: ml });
  } else if (parent) parent.appendChild(shape);
  if (shape.type === "board" && n.kind === "box") {
    let flex = null;
    if (n.layout) {
      flex = shape.addFlexLayout();
      const l = n.layout;
      Object.assign(flex, { dir: l.dir, wrap: l.wrap, rowGap: l.rowGap, columnGap: l.columnGap, alignItems: l.alignItems, justifyContent: l.justifyContent,
        topPadding: l.padding[0], rightPadding: l.padding[1], bottomPadding: l.padding[2], leftPadding: l.padding[3], horizontalSizing: "fix", verticalSizing: "fix" });
    }
    for (const c of n.children) await make(c, shape, flex ? shape : null);
  }
  return shape;
}
const root = await make({ ...page.root, force: true }, null, null);
root.x = X;
root.y = Y;
viewport.focus(root);
return \`"\${root.name}": \${count} layers, \${Math.round(page.root.w)} × \${Math.round(page.root.h)}\`;
`;

const flowMap = `// Draws the prototype of this page as a map, on a page of its own: a
// picture of every board that a link leads to or from, in columns from
// where the flows start, with an arrow for each link, labelled with what
// starts it ("Click · Sign in"). Overlays get a dashed arrow. Running it
// again redraws the map. The output also names boards nothing leads to
// and boards that lead nowhere.
const SIZE = param("Picture height (px)", 260, { min: 80, max: 800, step: 20 });
const KEY = "flow-map";

const source = penpot.currentPage;
const boards = source.root.children.filter(s => s.type === "board");
const byId = new Map(boards.map(b => [b.id, b]));
// The board a layer is in, at the top of the page.
const topBoard = s => {
  let b = s;
  while (b.parent && b.parent.id !== source.root.id) b = b.parent;
  return byId.get(b.id) ?? null;
};
const WORDS = { click: "Click", "mouse-enter": "Hover", "mouse-leave": "Leave", "after-delay": "After" };
const edges = new Map();
for (const board of boards) {
  for (const s of [board, ...penpotUtils.findShapes(() => true, board)]) {
    for (const i of s.interactions ?? []) {
      const to = i.action.destination ? topBoard(i.action.destination) : null;
      if (!to || !["navigate-to", "open-overlay", "toggle-overlay"].includes(i.action.type)) continue;
      const key = \`\${board.id}>\${to.id}\`;
      const e = edges.get(key) ?? { from: board.id, to: to.id, labels: [], overlay: true };
      const when = i.trigger === "after-delay" ? \`After \${i.delay ?? 0} ms\` : WORDS[i.trigger] ?? i.trigger;
      e.labels.push(s.id === board.id ? when : \`\${when} · \${s.name}\`);
      e.overlay &&= i.action.type !== "navigate-to";
      edges.set(key, e);
    }
  }
}
if (edges.size === 0) return "No links between boards on this page: add interactions in the Prototype tab first.";

// Columns: how many links from where a flow starts (or from boards
// nothing leads to), the shortest way.
const used = boards.filter(b => [...edges.values()].some(e => e.from === b.id || e.to === b.id) || source.flows.some(f => f.startingBoard?.id === b.id));
const into = new Set([...edges.values()].map(e => e.to));
const starts = [...new Set([...source.flows.map(f => f.startingBoard?.id).filter(Boolean), ...used.filter(b => !into.has(b.id)).map(b => b.id)])];
const depth = new Map();
const walk = from => {
  const queue = [...from];
  while (queue.length) {
    const id = queue.shift();
    for (const e of edges.values()) {
      if (e.from === id && !depth.has(e.to)) {
        depth.set(e.to, depth.get(id) + 1);
        queue.push(e.to);
      }
    }
  }
};
starts.forEach(id => depth.has(id) || depth.set(id, 0));
walk(starts);
// Loops nothing leads into: from their top-left board.
for (const b of [...used].sort((a, c) => a.y - c.y || a.x - c.x)) {
  if (!depth.has(b.id)) {
    depth.set(b.id, 0);
    walk([b.id]);
  }
}

// Pictures of the boards, before going to the map's page.
const picture = async board => {
  const scale = Math.max(0.1, Math.min(2, (2 * SIZE) / board.height));
  for (let tries = 0; ; tries++) {
    try {
      return await board.export({ type: "png", scale });
    } catch (e) {
      if (tries >= 4) throw e;
      await sleep(1500);
    }
  }
};
const shots = new Map();
for (const b of used) {
  print(\`\${b.name}…\`);
  shots.set(b.id, { name: b.name, w: b.width, h: b.height, png: await picture(b) });
}
const flowsAt = new Map();
for (const f of source.flows) if (f.startingBoard) flowsAt.set(f.startingBoard.id, [...(flowsAt.get(f.startingBoard.id) ?? []), f.name]);
const noWayIn = used.filter(b => !into.has(b.id) && !flowsAt.has(b.id)).map(b => b.name);
const deadEnds = used.filter(b => ![...edges.values()].some(e => e.from === b.id)).map(b => b.name);

// The map's page: made once, emptied when the map is drawn again.
const NAME = \`Flow map · \${source.name}\`;
const mapPage = penpot.currentFile.pages.find(p => p.name === NAME) ?? penpot.createPage();
mapPage.name = NAME;
await penpot.openPage(mapPage);
for (let i = 0; i < 40 && penpot.currentPage?.id !== mapPage.id; i++) await sleep(100);
for (const s of penpot.currentPage.root.children.filter(s => s.getPluginData(KEY))) s.remove();

// Columns of pictures, each with the board's name above it.
const GAP_X = 240, GAP_Y = 110, LABEL = 30;
const cols = [];
for (const b of used) (cols[depth.get(b.id)] ??= []).push(b);
const place = new Map();
let x = 0;
for (const col of cols.filter(Boolean)) {
  col.sort((a, c) => a.y - c.y || a.x - c.x);
  const sizes = col.map(b => {
    const s = shots.get(b.id), k = Math.min(SIZE / s.h, (SIZE * 1.6) / s.w);
    return { w: Math.round(s.w * k), h: Math.round(s.h * k) };
  });
  let y = 0;
  col.forEach((b, i) => {
    place.set(b.id, { x, y: y + LABEL, ...sizes[i] });
    y += LABEL + sizes[i].h + GAP_Y;
  });
  x += Math.max(...sizes.map(s => s.w)) + GAP_X;
}
const made = [];
const mark = s => (s.setPluginData(KEY, "1"), made.push(s), s);
for (const b of used) {
  const p = place.get(b.id), shot = shots.get(b.id);
  const image = await penpot.uploadMediaData(\`flow · \${shot.name}\`, shot.png, "image/png");
  const pic = mark(Rectangle({ name: shot.name, x: p.x, y: p.y, width: p.w, height: p.h, fills: [{ fillOpacity: 1, fillImage: image }] }));
  pic.strokes = [stroke("#ced4da", 1)];
  pic.borderRadius = 6;
  const title = mark(Text(shot.name, { name: \`title · \${shot.name}\`, x: p.x, y: p.y - 24, fontSize: "14", fontWeight: "600" }));
  title.fills = [fill("#212529")];
  if (flowsAt.has(b.id)) {
    const flag = mark(Text(\`▶ \${flowsAt.get(b.id).join(", ")}\`, { name: "flow start", x: p.x, y: p.y - 44, fontSize: "12", fontWeight: "600" }));
    flag.fills = [fill("#6911d4")];
  }
}

// The arrows: forwards from the right edge to the left one; within a
// column straight down (or up); backwards, a curve below.
const n = v => Math.round(v * 10) / 10;
for (const e of edges.values()) {
  const a = place.get(e.from), b = place.get(e.to);
  let d, mid;
  if (b.x > a.x) {
    const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x - 4, y2 = b.y + b.h / 2, k = (x2 - x1) / 2;
    d = \`M\${n(x1)},\${n(y1)} C\${n(x1 + k)},\${n(y1)} \${n(x2 - k)},\${n(y2)} \${n(x2)},\${n(y2)}\`;
    mid = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
  } else if (b.x === a.x && e.from !== e.to) {
    const x = a.x + Math.min(a.w, b.w) / 2, down = b.y > a.y;
    const y1 = down ? a.y + a.h : a.y, y2 = down ? b.y - 4 : b.y + b.h + 4;
    d = \`M\${n(x)},\${n(y1)} L\${n(x)},\${n(y2)}\`;
    mid = { x: x + 70, y: (y1 + y2) / 2 };
  } else {
    const x1 = a.x + a.w / 2, y1 = a.y + a.h, x2 = b.x + b.w / 2 + (e.from === e.to ? 30 : 0), y2 = b.y + b.h + 4;
    const low = Math.max(y1, y2) + 70;
    d = \`M\${n(x1)},\${n(y1)} C\${n(x1)},\${n(low)} \${n(x2)},\${n(low)} \${n(x2)},\${n(y2)}\`;
    mid = { x: (x1 + x2) / 2, y: low - 16 };
  }
  const arrow = mark(penpot.createPath());
  arrow.name = \`\${shots.get(e.from).name} → \${shots.get(e.to).name}\`;
  arrow.d = d;
  arrow.fills = [];
  arrow.strokes = [{ strokeColor: "#6911d4", strokeOpacity: 1, strokeWidth: 2, strokeStyle: e.overlay ? "dashed" : "solid", strokeCapEnd: "triangle-arrow" }];
  const label = mark(Text(e.labels.join("\\n"), { name: \`link · \${arrow.name}\`, x: Math.round(mid.x - 60), y: Math.round(mid.y - 18 * e.labels.length), fontSize: "12" }));
  label.fills = [fill("#495057")];
}
const group = Group({ name: \`Flow map · \${source.name}\` }, ...made);
group.setPluginData(KEY, "1");
viewport.focus(group);

if (noWayIn.length) print(\`Nothing leads to: \${noWayIn.join(", ")}\`);
if (deadEnds.length) print(\`Lead nowhere: \${deadEnds.join(", ")}\`);
return \`\${used.length} boards, \${edges.size} \${edges.size === 1 ? "link" : "links"}, on the page "\${NAME}"\`;
`;

const boardToCode = `// Turns the selected board into code: the HTML and CSS of Penpot's code
// view, and the same as a React component, in a window with a live
// preview at the board's size. Copy each part, or download them as a zip
// (index.html, styles.css and the component). Fonts come with @font-face
// rules; pictures stay links to this Penpot. On Penpot 2.20 and later the
// CSS and the component say which board they come from, with a link.
const layer = selection().find(s => s.type === "board") ?? selection()[0];
if (!layer) return "Select a board (or any layer) to turn into code.";

const markup = penpot.generateMarkup([layer], { type: "html" });
const css = penpot.generateStyle([layer], { type: "css", withPrelude: false, includeChildren: true });
const fonts = await penpot.generateFontFaces([layer]);
// "Sign-in form" → SignInForm
const component = layer.name.replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : "")).replace(/^[^A-Za-z]+/, "").replace(/^./, c => c.toUpperCase()) || "Design";
const size = { width: Math.round(layer.width), height: Math.round(layer.height) };
// A link into this file, to a page or a board on it: Penpot 2.20 and later
// know their own address (penpot.location); older ones give no link.
const linkTo = (pageId, boardId) => {
  const href = penpot.location?.href;
  const q = href ? href.lastIndexOf("?") : -1;
  if (q < 0) return null;
  const keep = href.slice(q + 1).split("&").filter(p => p && !/^(page-id|board-id)=/.test(p));
  return \`\${href.slice(0, q + 1)}\${[...keep, \`page-id=\${pageId}\`, ...(boardId ? [\`board-id=\${boardId}\`] : [])].join("&")}\`;
};
const link = linkTo(penpot.currentPage.id, layer.type === "board" ? layer.id : undefined);

const win = createWindow({ title: \`Code · \${layer.name}\`, width: 760, height: 640 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    .tabs { display: flex; gap: 4px; padding: 8px 10px 0; border-bottom: 1px solid #8f9da355; }
    .tabs button { font: inherit; padding: 6px 12px; border: 0; border-bottom: 2px solid transparent; background: none; color: inherit; cursor: pointer; opacity: .7; }
    .tabs button[aria-selected=true] { border-color: #6911d4; opacity: 1; }
    .pane { flex: 1; overflow: auto; }
    pre { margin: 0; padding: 12px; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre; tab-size: 2; }
    .stage { padding: 12px; background: repeating-conic-gradient(#8f9da322 0 25%, transparent 0 50%) 0 0 / 16px 16px; min-height: 100%; box-sizing: border-box; }
    .stage iframe { border: 0; background: #fff; transform-origin: 0 0; box-shadow: 0 2px 12px #0002; }
    .bottom { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-top: 1px solid #8f9da355; }
    .bottom span { flex: 1; opacity: .8; }
    .bottom button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #6911d4; background: transparent; color: inherit; cursor: pointer; }
    .bottom button.main { background: #6911d4; color: #fff; }
  \`));
  w.onmessage = ({ data }) => {
    // Penpot's markup lists the children again after the board: the first
    // element is the board with everything in it. Its comments go.
    const doc = new w.window.DOMParser().parseFromString(data.markup, "text/html");
    const root = doc.body.firstElementChild;
    const walker = doc.createTreeWalker(root, w.window.NodeFilter.SHOW_COMMENT);
    const comments = [];
    while (walker.nextNode()) comments.push(walker.currentNode);
    for (const c of comments) {
      // With the line it stood on.
      if (c.previousSibling?.nodeType === 3 && !c.previousSibling.textContent.trim()) c.previousSibling.remove();
      c.remove();
    }
    const html = root.outerHTML;
    const prelude = \`* { box-sizing: border-box; }\\nbody { margin: 0; }\\n.text-node { background-clip: text !important; -webkit-background-clip: text !important; }\\n\`;
    // Each font with others to fall back on (Penpot's own Source Sans Pro
    // is Source Sans 3 on Google Fonts): its files are on this Penpot, and
    // another site may not be allowed to load them.
    const families = [...new Set([...data.css.matchAll(/font-family:\\s*"([^"]+)";/g)].map(m => m[1]))];
    const google = f => (f === "sourcesanspro" ? "Source Sans 3" : f);
    const css = data.css.replace(/font-family:\\s*"([^"]+)";/g, (_, f) => \`font-family: "\${f}"\${google(f) !== f ? \`, "\${google(f)}"\` : ""}, system-ui, sans-serif;\`);
    const source = data.link ? \`Made from the board "\${data.name}" in Penpot: \${data.link}\` : "";
    const styles = \`\${source ? \`/* \${source.replace(/\\*\\//g, "* /")} */\\n\\n\` : ""}\${data.fonts.trim()}\\n\\n\${prelude}\\n\${css.trim()}\\n\`;
    const weights = [...new Set([...data.css.matchAll(/font-weight:\\s*(\\d+)/g)].map(m => m[1]))].sort();
    const fontLinks = families.map(f => \`<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=\${encodeURIComponent(google(f))}\${weights.length ? \`:wght@\${weights.join(";")}\` : ""}&display=swap">\`).join("");
    const page = \`<!doctype html>\\n<html lang="en">\\n<head>\\n<meta charset="utf-8">\\n<meta name="viewport" content="width=device-width, initial-scale=1">\\n<title>\${data.name.replace(/</g, "&lt;")}</title>\\n<link rel="stylesheet" href="styles.css">\\n</head>\\n<body>\\n<main style="width: \${data.size.width}px; min-height: \${data.size.height}px; margin: 0 auto;">\\n\${html}\\n</main>\\n</body>\\n</html>\\n\`;

    // The same markup as JSX.
    const KEEP = /^(data-|aria-)/;
    const camel = n => n.replace(/[:-](\\w)/g, (_, c) => c.toUpperCase());
    const attrName = n => ({ class: "className", for: "htmlFor", tabindex: "tabIndex", readonly: "readOnly" })[n] ?? (KEEP.test(n) ? n : camel(n));
    const styleObject = text => \`{{ \${text.split(";").map(d => d.trim()).filter(Boolean).map(d => {
      const at = d.indexOf(":");
      return \`\${camel(d.slice(0, at).trim().replace(/^-ms-/, "ms-"))}: \${JSON.stringify(d.slice(at + 1).trim())}\`;
    }).join(", ")} }}\`;
    const jsx = (node, pad) => {
      if (node.nodeType === 3) {
        const t = node.textContent;
        if (!t.trim()) return "";
        return pad + (/[{}<>]/.test(t) ? \`{\${JSON.stringify(t)}}\` : t.trim());
      }
      if (node.nodeType !== 1) return "";
      const attrs = [...node.attributes].filter(a => a.name !== "xmlns" && !a.name.startsWith("xmlns:"))
        .map(a => (a.name === "style" ? \`style=\${styleObject(a.value)}\` : \`\${attrName(a.name)}=\${JSON.stringify(a.value)}\`));
      const open = \`<\${node.localName}\${attrs.length ? " " + attrs.join(" ") : ""}\`;
      const kids = [...node.childNodes].map(c => jsx(c, pad + "  ")).filter(Boolean);
      if (kids.length === 0) return \`\${pad}\${open} />\`;
      return \`\${pad}\${open}>\\n\${kids.join("\\n")}\\n\${pad}</\${node.localName}>\`;
    };
    const react = \`\${source ? \`// \${source}\\n\` : ""}import "./styles.css";\\n\\nexport function \${data.component}() {\\n  return (\\n\${jsx(root, "    ")}\\n  );\\n}\\n\`;

    const files = { "index.html": page, "styles.css": styles, [\`\${data.component}.jsx\`]: react };
    const pane = el("div", { class: "pane" });
    const status = el("span", null, \`\${data.size.width} × \${data.size.height} · \${html.length.toLocaleString()} characters of HTML\`);
    let current = "Preview";
    const show = name => {
      current = name;
      for (const b of tabs.children) b.setAttribute("aria-selected", String(b.textContent === name));
      copyButton.disabled = name === "Preview";
      pane.replaceChildren();
      if (name === "Preview") {
        const frame = el("iframe", { title: "Preview", sandbox: "allow-same-origin" });
        frame.srcdoc = \`<!doctype html><meta charset="utf-8">\${fontLinks}<style>\${styles}</style><body style="margin:0">\${html}</body>\`;
        const scale = Math.min(1, (w.window.innerWidth - 40) / data.size.width);
        frame.style.width = \`\${data.size.width}px\`;
        frame.style.height = \`\${data.size.height}px\`;
        frame.style.transform = \`scale(\${scale})\`;
        const holder = el("div", { style: { width: \`\${data.size.width * scale}px\`, height: \`\${data.size.height * scale}px\` } }, frame);
        pane.append(el("div", { class: "stage" }, holder));
      } else {
        pane.append(el("pre", null, { HTML: html, CSS: styles, React: react }[name]));
      }
    };
    const tabs = el("div", { class: "tabs", role: "tablist" }, ...["Preview", "HTML", "CSS", "React"].map(name =>
      el("button", { role: "tab", onclick: () => show(name) }, name)));
    const copyButton = el("button", {
      onclick: async () => {
        const text = { HTML: html, CSS: styles, React: react }[current];
        try {
          await w.window.navigator.clipboard.writeText(text);
        } catch {
          const area = el("textarea", { style: { position: "fixed", opacity: "0" } }, text);
          w.document.body.append(area);
          area.select();
          w.document.execCommand("copy");
          area.remove();
        }
        status.textContent = \`\${current} copied.\`;
      },
    }, "Copy");
    const save = el("button", { class: "main", onclick: () => w.send({ files }) }, "Download zip");
    w.document.body.append(tabs, pane, el("div", { class: "bottom" }, status, copyButton, save));
    show("Preview");
  };
});
win.send({ markup, css, fonts, component, size, name: layer.name, link });
win.onmessage = ({ data }) => {
  if (data.files) download(\`\${component}.zip\`, data.files);
};
await win;
return \`\${layer.name}: HTML, CSS and a React component\`;
`;

const typographyInfer = `// Makes library typographies from the text styles a page uses: every
// font, weight, size, line height, letter spacing and case that texts
// have, with names to edit (Display, Heading 1…, Body, Small, Caption; a
// weight or italic added where one size comes in several), in a window
// with a sample of each. "Create and apply" adds them to the library and
// gives each text its typography; a style the library already has is
// reused. Texts with mixed styles and copies of components are left out.
const WHERE = param("Where", "This page", { choices: ["This page", "The selection"] });
const PATH = param("Library path", "Text");
const MERGE = param("Merge sizes up to (px) apart", 0, { min: 0, max: 4, step: 0.5 });

const roots = WHERE === "The selection" ? selection() : [penpot.currentPage.root];
const texts = roots.flatMap(r => (r.type === "text" ? [r] : penpotUtils.findShapes(s => s.type === "text", r)));
const PROPS = ["fontId", "fontFamily", "fontWeight", "fontStyle", "fontSize", "lineHeight", "letterSpacing", "textTransform"];
const styles = new Map();
let mixed = 0, copies = 0;
for (const t of texts) {
  let inCopy = false;
  for (let p = t; p && !inCopy; p = p.parent) inCopy = isComponentCopy(p);
  if (inCopy) {
    copies++;
    continue;
  }
  const style = Object.fromEntries(PROPS.map(k => [k, t[k]]));
  if (Object.values(style).includes("mixed")) {
    mixed++;
    continue;
  }
  style.fontStyle ||= "normal";
  style.textTransform ||= "none";
  style.letterSpacing = String(Number(style.letterSpacing) || 0);
  style.lineHeight = String(Number(style.lineHeight) || 1.2);
  const key = PROPS.filter(k => k !== "fontFamily").map(k => style[k]).join("|");
  const entry = styles.get(key) ?? { style, texts: [], chars: 0 };
  entry.texts.push(t);
  entry.chars += t.characters.length;
  styles.set(key, entry);
}
if (styles.size === 0) return mixed ? \`\${mixed} texts, all with mixed styles.\` : "No texts here.";

// Sizes close together merge into the one most used.
let list = [...styles.values()].sort((a, b) => b.chars - a.chars);
if (MERGE > 0) {
  const kept = [];
  for (const s of list) {
    const same = kept.find(k => ["fontId", "fontWeight", "fontStyle", "textTransform"].every(p => k.style[p] === s.style[p])
      && Math.abs(Number(k.style.fontSize) - Number(s.style.fontSize)) <= MERGE);
    if (same) {
      same.texts.push(...s.texts);
      same.chars += s.chars;
      (same.merged ??= []).push(\`\${s.style.fontSize}px\`);
    } else kept.push(s);
  }
  list = kept;
}

// Names: the size most text has is Body; larger ones are headings (the
// largest Display if there are four or more and it is twice Body), smaller
// ones Small, Caption, Tiny. A size in several weights gets the weight.
const body = Number(list[0].style.fontSize);
const sizes = [...new Set(list.map(s => Number(s.style.fontSize)))].sort((a, b) => b - a);
const larger = sizes.filter(v => v > body), smaller = sizes.filter(v => v < body);
const sizeName = new Map();
larger.forEach((v, i) => sizeName.set(v, larger.length >= 4 && i === 0 && v >= 2 * body ? "Display" : \`Heading \${larger.length >= 4 && larger[0] >= 2 * body ? i : i + 1}\`));
sizeName.set(body, "Body");
smaller.forEach((v, i) => sizeName.set(v, ["Small", "Caption", "Tiny"][i] ?? \`Tiny \${i - 1}\`));
const WEIGHTS = { 100: "Thin", 200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold", 800: "ExtraBold", 900: "Black" };
const rows = [];
for (const size of sizes) {
  const here = list.filter(s => Number(s.style.fontSize) === size).sort((a, b) => b.chars - a.chars);
  const main = here[0].style;
  for (const s of here) {
    let name = sizeName.get(size);
    if (s !== here[0]) {
      const extra = [s.style.fontWeight !== main.fontWeight && WEIGHTS[s.style.fontWeight], s.style.fontStyle === "italic" && main.fontStyle !== "italic" && "Italic",
        s.style.textTransform !== main.textTransform && s.style.textTransform === "uppercase" && "Caps", s.style.fontFamily !== main.fontFamily && s.style.fontFamily].filter(Boolean);
      name += \` \${extra.join(" ") || "Alt"}\`;
    }
    while (rows.some(r => r.name === name)) name += " 2";
    rows.push({ ...s, name });
  }
}

// What the library has: the same style is reused, a name it has is flagged.
const lib = penpot.library.local;
const tidy = p => (p ?? "").split("/").map(x => x.trim()).filter(Boolean).join(" / ");
const sameStyle = (y, s) => y.fontId === s.fontId && String(y.fontWeight) === s.fontWeight && (y.fontStyle || "normal") === s.fontStyle
  && Number(y.fontSize) === Number(s.fontSize) && Number(y.lineHeight) === Number(s.lineHeight) && Number(y.letterSpacing || 0) === Number(s.letterSpacing) && (y.textTransform || "none") === s.textTransform;
rows.forEach((r, i) => {
  r.i = i;
  r.reuse = lib.typographies.find(y => sameStyle(y, r.style)) ?? null;
  r.taken = !r.reuse && lib.typographies.some(y => y.name === r.name && tidy(y.path) === tidy(PATH));
});
print(\`\${texts.length} texts, \${rows.length} styles\${mixed ? \`; \${mixed} with mixed styles left out\` : ""}\${copies ? \`; \${copies} in component copies left out\` : ""}\`);

const win = createWindow({ title: \`Typographies from \${rows.length} text styles\`, width: 560, height: 600 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    .list { flex: 1; overflow: auto; padding: 6px 10px 10px; }
    .row { display: grid; grid-template-columns: 18px 1fr; gap: 4px 10px; align-items: center; padding: 8px 2px; border-bottom: 1px solid #8f9da322; }
    .row input[type=text] { font: inherit; padding: 3px 6px; border: 1px solid #8f9da366; border-radius: 4px; background: transparent; color: inherit; width: 220px; }
    .sample { grid-column: 2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.2; }
    small { grid-column: 2; opacity: .7; }
    .bottom { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-top: 1px solid #8f9da355; }
    .bottom span { flex: 1; opacity: .8; }
    button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #6911d4; background: #6911d4; color: #fff; cursor: pointer; }
    button:disabled { opacity: .5; cursor: default; }
  \`));
  const list = el("div", { class: "list" });
  const status = el("span", null, "Untick or rename, then create.");
  const make = el("button", null, "Create and apply");
  w.onmessage = ({ data }) => {
    if (data.done) {
      status.textContent = data.done;
      make.disabled = true;
      return;
    }
    // The fonts, for the samples (those on Google Fonts; others fall back).
    const families = new Map();
    for (const r of data.rows) families.set(r.style.fontFamily, new Set([...(families.get(r.style.fontFamily) ?? []), \`\${r.style.fontStyle === "italic" ? 1 : 0},\${r.style.fontWeight}\`]));
    for (const [family, variants] of families) {
      const spec = [...variants].sort().join(";");
      w.document.head.append(el("link", { rel: "stylesheet", href: \`https://fonts.googleapis.com/css2?family=\${encodeURIComponent(family)}:ital,wght@\${spec}&display=swap\` }));
    }
    const fields = new Map();
    for (const r of data.rows) {
      const on = el("input", { type: "checkbox", "aria-label": \`Make \${r.name}\` });
      on.checked = !r.taken;
      const name = el("input", { type: "text", value: r.name, "aria-label": \`Name for \${r.style.fontSize}px \${r.style.fontFamily}\` });
      fields.set(r.i, { on, name });
      const sample = el("div", { class: "sample", style: {
        fontFamily: \`"\${r.style.fontFamily}", system-ui, sans-serif\`, fontWeight: r.style.fontWeight, fontStyle: r.style.fontStyle,
        fontSize: \`\${Math.min(40, Number(r.style.fontSize))}px\`, letterSpacing: \`\${r.style.letterSpacing}px\`, textTransform: r.style.textTransform,
      } }, r.example);
      const notes = [\`\${r.style.fontFamily} \${r.style.fontWeight}\${r.style.fontStyle === "italic" ? " italic" : ""} · \${r.style.fontSize}px / \${r.style.lineHeight}\`,
        Number(r.style.letterSpacing) ? \`\${r.style.letterSpacing}px apart\` : "", r.style.textTransform !== "none" ? r.style.textTransform : "",
        \`\${r.uses} \${r.uses === 1 ? "text" : "texts"}\`, r.merged ? \`also \${r.merged.join(", ")}\` : "",
        r.reuse ? \`the library has it: \${r.reuse}\` : "", r.taken ? "a typography of this name has other values" : ""].filter(Boolean);
      list.append(el("div", { class: "row" }, on, name, sample, el("small", null, notes.join(" · "))));
    }
    make.onclick = () => w.send({ create: [...fields].filter(([, f]) => f.on.checked).map(([i, f]) => ({ i, name: f.name.value.trim() })) });
  };
  w.document.body.append(list, el("div", { class: "bottom" }, status, make));
});
win.send({ rows: rows.map(r => ({
  i: r.i, name: r.name, style: r.style, uses: r.texts.length, merged: r.merged, taken: r.taken, reuse: r.reuse?.name ?? null,
  example: r.texts.map(t => t.characters.trim()).find(c => c.length > 3)?.slice(0, 60) ?? "The quick brown fox",
})) });
win.onmessage = ({ data }) => {
  if (!data.create) return;
  let made = 0, applied = 0;
  const failed = [];
  for (const { i, name } of data.create) {
    const r = rows[i];
    if (!r || !name) continue;
    try {
      let y = r.reuse;
      if (!y) {
        y = lib.createTypography();
        y.name = name;
        y.path = tidy(PATH);
        const font = penpot.fonts.findById(r.style.fontId) ?? penpot.fonts.findByName(r.style.fontFamily);
        const variant = font?.variants.find(v => v.fontWeight === r.style.fontWeight && v.fontStyle === r.style.fontStyle);
        if (font) y.setFont(font, variant);
        y.fontSize = r.style.fontSize;
        y.lineHeight = r.style.lineHeight;
        y.letterSpacing = r.style.letterSpacing;
        if (r.style.textTransform !== "none") y.textTransform = r.style.textTransform;
        made++;
      }
      for (const t of r.texts) {
        y.applyToText(t);
        applied++;
      }
    } catch (e) {
      failed.push(\`\${name}: \${e.message}\`);
    }
  }
  if (failed.length) print(\`Not made:\\n\${failed.join("\\n")}\`);
  const done = \`\${made} new typographies in "\${tidy(PATH)}", applied to \${applied} texts.\`;
  print(done);
  win.send({ done });
};
await win;
return \`\${rows.length} text styles in \${texts.length} texts\`;
`;

const fontPairs = `// Tries font pairs on your own words: a heading font and a text font, side
// by side in a window, from a list of pairs that work well and any two
// fonts Penpot has. Pick one, then "Apply to selection" sets the selected
// texts (and those in selected boards) in it: large or bold ones in the
// heading font, the rest in the text font, each in its nearest weight.
// "Make typographies" adds Heading and Body to the library. The samples
// load the fonts from Google Fonts in this browser.
const PATH = param("Library path", "Text");

const fonts = penpot.fonts;
// By the exact name: Penpot's own lookup also finds "Playfair Display SC" for "Playfair Display".
const byName = new Map(fonts.all.map(f => [f.name, f]));
const font = name => byName.get(name) ?? null;
// Pairs that work well; those Penpot has are shown.
const PAIRS = [
  ["Playfair Display", "Source Sans 3"], ["Montserrat", "Merriweather"], ["Poppins", "Lora"], ["Inter", "Source Serif 4"],
  ["DM Serif Display", "DM Sans"], ["Space Grotesk", "Inter"], ["Fraunces", "Manrope"], ["Oswald", "Open Sans"],
  ["Work Sans", "Libre Baskerville"], ["Archivo Black", "Archivo"], ["Bebas Neue", "Lato"], ["Raleway", "Roboto"],
  ["Cormorant Garamond", "Proza Libre"], ["Rubik", "Karla"], ["Syne", "Inter"], ["Josefin Sans", "Nunito"],
].filter(([a, b]) => font(a) && font(b));

// The texts to try it on: the selection's, else a sample.
const chosen = selection().flatMap(s => (s.type === "text" ? [s] : penpotUtils.findShapes(x => x.type === "text", s)));
const size = t => (t.fontSize === "mixed" ? 16 : Number(t.fontSize));
const weight = t => (t.fontWeight === "mixed" ? 400 : Number(t.fontWeight));
// A heading: among the largest sizes there are (when sizes differ), or bold.
const headingsOf = list => {
  const largest = Math.max(0, ...list.map(size)), smallest = Math.min(Infinity, ...list.map(size));
  return t => (largest > smallest && size(t) >= largest * 0.8) || weight(t) >= 600;
};
const isHeading = headingsOf(chosen);
const heading = chosen.filter(isHeading).sort((a, b) => size(b) - size(a))[0]?.characters.trim() || "A heading that sets the tone";
const text = chosen.filter(t => !isHeading(t)).sort((a, b) => b.characters.length - a.characters.length)[0]?.characters.trim()
  || "Text that people read for longer, in a size and weight that are easy on the eyes. Try a few pairs and see which one fits the voice of the design.";
// The fonts the selected texts have now, to compare with.
const nameOf = t => (t?.fontId && t.fontId !== "mixed" ? fonts.findById(t.fontId)?.name : null) ?? null;
const now = [nameOf(chosen.filter(isHeading).sort((a, b) => size(b) - size(a))[0]), nameOf(chosen.filter(t => !isHeading(t))[0])];
const variants = name => [...new Set(font(name)?.variants.filter(v => v.fontStyle === "normal").map(v => Number(v.fontWeight)) ?? [])].sort((a, b) => a - b);

const win = createWindow({ title: "Font pairs", width: 620, height: 640 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    .list { flex: 1; overflow: auto; padding: 10px; display: grid; gap: 10px; align-content: start; }
    .pair { border: 1px solid #8f9da355; border-radius: 10px; padding: 14px 16px; cursor: pointer; }
    .pair[aria-checked=true] { border-color: #6911d4; box-shadow: 0 0 0 1px #6911d4; }
    .pair h2 { margin: 0 0 6px; font-size: 26px; line-height: 1.15; }
    .pair p { margin: 0 0 8px; font-size: 15px; line-height: 1.5; }
    .pair small { opacity: .7; }
    .pick { display: flex; gap: 8px; margin-bottom: 8px; }
    .pick input { font: inherit; flex: 1; padding: 4px 8px; border: 1px solid #8f9da366; border-radius: 4px; background: transparent; color: inherit; min-width: 0; }
    .bottom { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-top: 1px solid #8f9da355; }
    .bottom span { flex: 1; opacity: .8; }
    button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #6911d4; background: transparent; color: inherit; cursor: pointer; }
    button.main { background: #6911d4; color: #fff; }
    button:disabled { opacity: .5; cursor: default; }
  \`));
  const loaded = new Set();
  const load = (name, weights) => {
    if (loaded.has(name) || !weights.length) return;
    loaded.add(name);
    w.document.head.append(el("link", { rel: "stylesheet", href: \`https://fonts.googleapis.com/css2?family=\${encodeURIComponent(name)}:wght@\${weights.join(";")}&display=swap\` }));
  };
  const list = el("div", { class: "list" });
  const status = el("span");
  const apply = el("button", { class: "main" }, "Apply to selection");
  const make = el("button", null, "Make typographies");
  let current = null;
  const cards = [];
  const choose = (card, pair) => {
    current = pair;
    for (const c of cards) c.setAttribute("aria-checked", String(c === card));
    status.textContent = \`\${pair[0]} + \${pair[1]}\`;
    apply.disabled = make.disabled = false;
  };
  const card = (pair, data, extra) => {
    const h = el("h2", { style: { fontFamily: \`"\${pair[0]}"\`, fontWeight: String(data.headingWeight(pair[0])) } }, data.heading);
    const p = el("p", { style: { fontFamily: \`"\${pair[1]}"\`, fontWeight: "400" } }, data.text);
    const label = el("small", null, \`\${pair[0]} + \${pair[1]}\`);
    const c = el("div", { class: "pair", role: "radio", tabindex: "0", "aria-checked": "false" }, ...(extra ? [extra] : []), h, p, label);
    c.onclick = () => choose(c, c.pair);
    c.pair = pair;
    c.show = next => {
      c.pair = next;
      load(next[0], data.weights[next[0]] ?? [400, 700]);
      load(next[1], data.weights[next[1]] ?? [400]);
      h.style.fontFamily = \`"\${next[0]}"\`;
      h.style.fontWeight = String(data.headingWeight(next[0]));
      p.style.fontFamily = \`"\${next[1]}"\`;
      label.textContent = \`\${next[0]} + \${next[1]}\`;
      if (current && c.getAttribute("aria-checked") === "true") choose(c, next);
    };
    cards.push(c);
    return c;
  };
  w.onmessage = ({ data }) => {
    if (data.done) {
      status.textContent = data.done;
      return;
    }
    data.headingWeight = name => {
      const ws = data.weights[name] ?? [700];
      return ws.includes(700) ? 700 : ws.filter(x => x >= 600)[0] ?? ws[ws.length - 1] ?? 700;
    };
    // Any two fonts, typed or picked; it starts with those the texts have now.
    const options = el("datalist", { id: "fonts" }, ...data.all.map(n => el("option", { value: n })));
    const a = el("input", { list: "fonts", value: data.now?.[0] ?? "Inter", "aria-label": "Heading font" });
    const b = el("input", { list: "fonts", value: data.now?.[1] ?? "Inter", "aria-label": "Text font" });
    const mine = card([a.value, b.value], data, el("div", { class: "pick" }, a, b));
    const update = () => {
      if (data.all.includes(a.value) && data.all.includes(b.value)) {
        w.send({ weightsFor: [a.value, b.value] });
      }
    };
    a.onchange = b.onchange = update;
    w.onmessage = ({ data: more }) => {
      if (more.done) {
        status.textContent = more.done;
        return;
      }
      Object.assign(data.weights, more.weights);
      mine.show([a.value, b.value]);
    };
    list.append(options, mine, ...data.pairs.map(pair => card(pair, data)));
    for (const c of cards) c.show(c.pair);
    status.textContent = data.count ? \`Pick a pair for the \${data.count} selected texts.\` : "Pick a pair; select texts to apply it to.";
    apply.disabled = make.disabled = true;
    if (!data.count) apply.title = "Select texts in Penpot first";
  };
  apply.onclick = () => current && w.send({ apply: current });
  make.onclick = () => current && w.send({ make: current });
  w.document.body.append(list, el("div", { class: "bottom" }, status, make, apply));
});
win.send({
  pairs: PAIRS, heading, text, count: chosen.length, now: now[0] || now[1] ? [now[0] ?? now[1], now[1] ?? now[0]] : null,
  all: [...byName.keys()].sort((a, b) => a.localeCompare(b)),
  weights: Object.fromEntries([...new Set([...PAIRS.flat(), ...now.filter(Boolean)])].map(n => [n, variants(n)])),
});

// The variant of a font nearest to a weight.
const nearest = (f, wanted) => f.variants.filter(v => v.fontStyle === "normal").sort((x, y) => Math.abs(Number(x.fontWeight) - wanted) - Math.abs(Number(y.fontWeight) - wanted))[0];
win.onmessage = ({ data }) => {
  if (data.weightsFor) {
    win.send({ weights: Object.fromEntries(data.weightsFor.map(n => [n, variants(n)])) });
    return;
  }
  const [headingFont, textFont] = (data.apply ?? data.make).map(font);
  if (!headingFont || !textFont) return;
  if (data.apply) {
    const live = penpot.selection.flatMap(s => (s.type === "text" ? [s] : penpotUtils.findShapes(x => x.type === "text", s)));
    const isHead = headingsOf(live);
    let headings = 0;
    for (const t of live) {
      const h = isHead(t);
      const f = h ? headingFont : textFont;
      f.applyToText(t, nearest(f, h ? Math.max(weight(t), 600) : weight(t)));
      if (h) headings++;
    }
    const done = live.length ? \`\${headings} headings in \${headingFont.name}, \${live.length - headings} texts in \${textFont.name}.\` : "Select the texts first, then apply.";
    print(done);
    win.send({ done });
  } else {
    const lib = penpot.library.local;
    const made = [["Heading", headingFont, 700, "32", "1.2"], ["Body", textFont, 400, "16", "1.5"]].map(([name, f, wanted, fontSize, lineHeight]) => {
      const y = lib.createTypography();
      y.name = name;
      y.path = PATH;
      y.setFont(f, nearest(f, wanted));
      y.fontSize = fontSize;
      y.lineHeight = lineHeight;
      return \`\${name} (\${f.name})\`;
    });
    const done = \`Made \${made.join(" and ")} in "\${PATH}".\`;
    print(done);
    win.send({ done });
  }
};
await win;
return \`\${PAIRS.length} pairs to try\`;
`;

const layerCleanup = `// Finds what the page carries but doesn't need, in a window: groups with
// just one layer in them, empty boards, masks that cut nothing away,
// layers nobody can see (fully transparent, nothing to draw, or outside
// the board that clips them) and hidden layers. A click on a name selects
// the layer; tick what should go, then clean up, as one undo step.
// Ungrouping keeps the layer where it is; a mask that cuts nothing goes
// with its shape. Hidden layers are listed but not ticked: they are often
// hidden on purpose. Copies of components are left alone.
const WHERE = param("Where", "This page", { choices: ["This page", "The selection"] });

const roots = WHERE === "The selection" ? selection() : penpot.currentPage.root.children;
if (roots.length === 0) return WHERE === "The selection" ? "Select the layers to look through." : "This page is empty.";

// Absolute bounds, and whether two overlap.
const box = s => ({ x: s.x, y: s.y, r: s.x + s.width, b: s.y + s.height });
const overlaps = (a, b) => a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b;
const inside = (a, b) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.r <= b.r + 0.5 && a.b <= b.b + 0.5;
const seen = paint => (paint ?? []).some(p => (p.fillOpacity ?? p.strokeOpacity ?? 1) > 0 && (p.strokeWidth === undefined || p.strokeWidth > 0));
const plain = s => (s.opacity ?? 1) === 1 && (!s.blendMode || s.blendMode === "normal") && !(s.shadows ?? []).length && !s.blur;

const found = [];
const add = (s, kind, why, ticked = true) => found.push({ id: s.id, name: s.name, kind, why, ticked });
function look(s, clip) {
  if (isComponentCopy(s)) return;
  const b = box(s);
  if (s.hidden) return add(s, "hidden", "hidden", false);
  if (clip && !overlaps(b, clip)) return add(s, "unseen", "outside the board that clips it");
  if ((s.opacity ?? 1) === 0) return add(s, "unseen", "opacity 0");
  const kids = s.children ?? [];
  if (s.type === "board" && kids.length === 0 && !seen(s.fills) && !seen(s.strokes) && !(s.shadows ?? []).length) return add(s, "empty", "an empty board with nothing to draw");
  if (["rectangle", "ellipse", "path"].includes(s.type) && !seen(s.fills) && !seen(s.strokes) && !(s.shadows ?? []).length) return add(s, "unseen", "no fill and no stroke");
  if (s.type === "text" && !s.characters?.trim()) return add(s, "unseen", "a text with no characters");
  if (s.type === "group" && s.isMask?.()) {
    // The mask is the layer at the back; it cuts nothing if a plain
    // rectangle holds everything else.
    const [mask, ...rest] = kids;
    if (mask?.type === "rectangle" && !mask.rotation && !mask.borderRadius && rest.length && rest.every(k => inside(box(k), box(mask)))) {
      add(s, "mask", \`its mask "\${mask.name}" cuts nothing away\`);
    }
  } else if (s.type === "group" && kids.length === 1 && plain(s)) {
    add(s, "single", \`only "\${kids[0].name}" in it\`);
  }
  const clipHere = s.type === "board" && s.clipContent !== false ? b : clip;
  for (const k of kids) look(k, clipHere && clip ? { x: Math.max(clipHere.x, clip.x), y: Math.max(clipHere.y, clip.y), r: Math.min(clipHere.r, clip.r), b: Math.min(clipHere.b, clip.b) } : clipHere);
}
// The clip of a selected layer's boards above it.
const clipAbove = s => {
  let clip = null;
  for (let p = s.parent; p && p.type !== "frame" && p.id !== penpot.currentPage.root.id; p = p.parent) {
    if (p.type === "board" && p.clipContent !== false) {
      const b = box(p);
      clip = clip ? { x: Math.max(b.x, clip.x), y: Math.max(b.y, clip.y), r: Math.min(b.r, clip.r), b: Math.min(b.b, clip.b) } : b;
    }
  }
  return clip;
};
for (const s of roots) look(s, WHERE === "The selection" ? clipAbove(s) : null);
if (found.length === 0) return "Nothing to clean up here.";

const TITLES = { single: "Groups with one layer (ungroup)", empty: "Empty boards", mask: "Masks that cut nothing", unseen: "Layers nobody can see", hidden: "Hidden layers" };
const win = createWindow({ title: \`Clean up · \${found.length} found\`, width: 480, height: 560 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    .list { flex: 1; overflow: auto; padding: 0 10px 10px; }
    h3 { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; opacity: .6; margin: 14px 2px 4px; }
    .row { display: grid; grid-template-columns: 18px 1fr; gap: 2px 8px; align-items: center; padding: 4px 2px; }
    .row a { cursor: pointer; text-decoration: underline; text-decoration-color: #8f9da388; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .row small { grid-column: 2; opacity: .7; }
    .bottom { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-top: 1px solid #8f9da355; }
    .bottom span { flex: 1; opacity: .8; }
    button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #6911d4; background: #6911d4; color: #fff; cursor: pointer; }
    button:disabled { opacity: .5; cursor: default; }
  \`));
  const list = el("div", { class: "list" });
  const status = el("span");
  const clean = el("button");
  const boxes = new Map();
  const count = () => {
    const n = [...boxes.values()].filter(b => b.checked).length;
    clean.textContent = \`Clean up \${n}\`;
    clean.disabled = n === 0;
  };
  w.onmessage = ({ data }) => {
    if (data.done) {
      status.textContent = data.done;
      for (const b of boxes.values()) b.disabled = true;
      clean.disabled = true;
      return;
    }
    for (const [kind, title] of Object.entries(data.titles)) {
      const some = data.found.filter(f => f.kind === kind);
      if (some.length === 0) continue;
      list.append(el("h3", null, \`\${title} (\${some.length})\`));
      for (const f of some) {
        const on = el("input", { type: "checkbox", "aria-label": \`Clean up \${f.name}\`, onchange: count });
        on.checked = f.ticked;
        boxes.set(f.id, on);
        list.append(el("div", { class: "row" }, on, el("a", { onclick: () => w.send({ select: f.id }) }, f.name), el("small", null, f.why)));
      }
    }
    count();
    status.textContent = "Click a name to select it.";
  };
  clean.onclick = () => w.send({ clean: [...boxes].filter(([, b]) => b.checked).map(([id]) => id) });
  w.document.body.append(list, el("div", { class: "bottom" }, status, clean));
});
win.send({ found, titles: TITLES });
win.onmessage = ({ data }) => {
  const get = id => penpot.currentPage.getShapeById(id);
  if (data.select) {
    const s = get(data.select);
    if (s) {
      penpot.selection = [s];
      viewport.focus(s);
    }
    return;
  }
  if (!data.clean) return;
  const done = { single: 0, empty: 0, mask: 0, unseen: 0, hidden: 0 };
  const failed = [];
  for (const id of data.clean) {
    const f = found.find(x => x.id === id), s = get(id);
    if (!f || !s) continue;
    try {
      if (f.kind === "single") penpot.ungroup(s);
      else if (f.kind === "mask") {
        const mask = s.children[0];
        s.removeMask();
        mask.remove();
      } else s.remove();
      done[f.kind]++;
    } catch (e) {
      failed.push(\`\${f.name}: \${e.message}\`);
    }
  }
  if (failed.length) print(\`Not cleaned:\\n\${failed.join("\\n")}\`);
  const parts = [
    done.single && \`\${done.single} ungrouped\`, done.mask && \`\${done.mask} masks removed\`,
    done.empty + done.unseen + done.hidden && \`\${done.empty + done.unseen + done.hidden} layers deleted\`,
  ].filter(Boolean);
  const text = parts.length ? \`\${parts.join(", ")}.\` : "Nothing changed.";
  print(text);
  win.send({ done: text });
};
await win;
return \`\${found.length} found\`;
`;

const colourScale = `// Makes a colour scale from one colour, 50 to 950, in OKLCH: each step a
// little darker than the last, at even steps for the eye, with the colour
// as rich as the screen can show. The colour you give takes the step
// nearest to it. A window shows the scale with its contrast against white
// and black; then it becomes library colours ("blue / 500"), tokens
// ("color.blue.500") or both. Running it again with the same name updates
// them.
const BASE = param("Colour", "#3d5afe");
const NAME = param("Name", "blue");
const STEPS = param("Steps", "50 to 950", { choices: ["50 to 950", "100 to 900"] });
const SET = param("Token set", "Colours");

// sRGB and OKLCH (Björn Ottosson's OKLab).
const lin = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const parse = hex => {
  let t = String(hex).trim().replace(/^#/, "");
  if (t.length === 3) t = t.replace(/(.)/g, "$1$1");
  if (!/^[0-9a-f]{6}$/i.test(t)) return null;
  return [0, 2, 4].map(i => lin(parseInt(t.slice(i, i + 2), 16) / 255));
};
function oklch([r, g, b]) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, C: Math.hypot(a, bb), h: Math.atan2(bb, a) };
}
function linear(L, C, h) {
  const a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}
const fits = rgb => rgb.every(v => v >= -1e-4 && v <= 1 + 1e-4);
// The colour at that lightness and hue, as rich as sRGB allows.
function colour(L, C, h) {
  if (!fits(linear(L, C, h))) {
    let lo = 0, hi = C;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (fits(linear(L, mid, h))) lo = mid;
      else hi = mid;
    }
    C = lo;
  }
  const rgb = linear(L, C, h).map(v => Math.min(1, Math.max(0, v)));
  return { hex: \`#\${rgb.map(v => Math.round(gam(v) * 255).toString(16).padStart(2, "0")).join("")}\`, rgb };
}
const luminance = rgb => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

const base = parse(BASE);
if (!base) return \`"\${BASE}" is not a colour: write it as #3d5afe.\`;
const name = NAME.trim().replace(/[\\s/.]+/g, "-").toLowerCase() || "colour";
// Lightness per step (close to Tailwind's), and how much of the colour's
// chroma each keeps: little at the light and dark ends.
const ALL = [[50, 0.97, 0.1], [100, 0.932, 0.22], [200, 0.882, 0.42], [300, 0.809, 0.68], [400, 0.707, 0.9], [500, 0.63, 1], [600, 0.555, 1], [700, 0.49, 0.92], [800, 0.425, 0.8], [900, 0.38, 0.68], [950, 0.282, 0.52]];
const steps = STEPS === "100 to 900" ? ALL.slice(1, -1) : ALL;
const { L, C, h } = oklch(base);
const nearest = steps.reduce((best, s) => (Math.abs(s[1] - L) < Math.abs(best[1] - L) ? s : best));
const scale = steps.map(([step, l, k]) => {
  const c = step === nearest[0] ? { hex: \`#\${String(BASE).trim().replace(/^#/, "").replace(/^(.)(.)(.)$/, "$1$1$2$2$3$3").toLowerCase()}\`, rgb: base } : colour(l, C * k, h);
  const lum = luminance(c.rgb);
  return { step, hex: c.hex, base: step === nearest[0], onWhite: Math.round(contrast(lum, 1) * 100) / 100, onBlack: Math.round(contrast(lum, 0) * 100) / 100 };
});

const win = createWindow({ title: \`Colour scale · \${name}\`, width: 460, height: 620 }, w => {
  const el = (tag, attrs, ...children) => w.createElement(tag, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    .list { flex: 1; overflow: auto; padding: 10px; }
    .row { display: grid; grid-template-columns: 44px 64px 1fr auto auto; gap: 10px; align-items: center; padding: 3px 0; font-variant-numeric: tabular-nums; }
    .chip { height: 34px; border-radius: 6px; display: grid; place-items: center; font-size: 11px; font-weight: 600; }
    .row b { font-weight: 600; }
    .tag { font-size: 11px; padding: 2px 6px; border-radius: 4px; border: 1px solid #8f9da355; white-space: nowrap; }
    .tag.ok { border-color: #2f9e44; color: #2f9e44; }
    .bottom { display: flex; gap: 10px; align-items: center; padding: 10px 12px; border-top: 1px solid #8f9da355; flex-wrap: wrap; }
    .bottom span { flex: 1; opacity: .8; min-width: 120px; }
    button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #6911d4; background: #6911d4; color: #fff; cursor: pointer; }
    button:disabled { opacity: .5; cursor: default; }
  \`));
  const list = el("div", { class: "list" });
  const status = el("span");
  const asColours = el("input", { type: "checkbox", checked: true });
  const asTokens = el("input", { type: "checkbox", checked: true });
  const make = el("button", null, "Create");
  w.onmessage = ({ data }) => {
    if (data.done) {
      status.textContent = data.done;
      return;
    }
    for (const s of data.scale) {
      // Text on the swatch in whichever of white or black reads better.
      const ink = s.onWhite >= s.onBlack ? "#ffffff" : "#000000";
      const tag = (label, ratio) => el("span", { class: \`tag\${ratio >= 4.5 ? " ok" : ""}\`, title: \`\${ratio}:1\` }, \`\${label} \${ratio >= 7 ? "AAA" : ratio >= 4.5 ? "AA" : ratio >= 3 ? "AA large" : "–"}\`);
      list.append(el("div", { class: "row" },
        el("b", null, String(s.step)),
        el("div", { class: "chip", style: { background: s.hex, color: ink, outline: s.base ? "2px solid #6911d4" : "none", outlineOffset: "2px" } }, s.base ? "yours" : ""),
        el("code", null, s.hex),
        tag("on white", s.onWhite), tag("on black", s.onBlack)));
    }
    status.textContent = \`\${data.name}: \${data.scale.length} steps\`;
  };
  make.onclick = () => w.send({ create: { colours: asColours.checked, tokens: asTokens.checked } });
  w.document.body.append(list, el("div", { class: "bottom" }, status,
    el("label", null, asColours, " Library colours"), el("label", null, asTokens, " Tokens"), make));
});
win.send({ scale, name });
win.onmessage = ({ data }) => {
  if (!data.create) return;
  const lib = penpot.library.local;
  let colours = 0, tokens = 0;
  if (data.create.colours) {
    for (const s of scale) {
      const there = lib.colors.find(c => c.path?.trim() === name && c.name === String(s.step));
      const c = there ?? lib.createColor();
      c.path = name;
      c.name = String(s.step);
      c.color = s.hex;
      c.opacity = 1;
      colours++;
    }
  }
  if (data.create.tokens) {
    const catalog = lib.tokens;
    const set = catalog.sets.find(x => x.name === SET) ?? catalog.addSet({ name: SET, active: true });
    if (!set.active) set.toggleActive();
    for (const s of scale) {
      const tokenName = \`color.\${name}.\${s.step}\`;
      const there = set.tokens.find(t => t.name === tokenName);
      if (there) there.value = s.hex;
      else set.addToken({ type: "color", name: tokenName, value: s.hex });
      tokens++;
    }
  }
  const done = [colours && \`\${colours} library colours in "\${name}"\`, tokens && \`\${tokens} tokens in "\${SET}"\`].filter(Boolean).join(" and ") || "Nothing ticked.";
  print(done);
  win.send({ done: \`Made \${done}.\` });
};
await win;
return scale.map(s => \`\${s.step} \${s.hex}\`).join(" · ");
`;

const designMd = `// Writes this file's design system down as DESIGN.md: a spec in Markdown
// for developers and AI coding tools, from what the file really has. YAML
// at the top (colours, typography, spacing, radii, components) and then
// tables: library colours and colour tokens with how often they are used,
// typographies, spacing and radius tokens, components with their size,
// variants and copies, and what the pages use without a library item or
// token (colours and text sizes) to tidy up. Shown in a window to copy,
// or saved as a file. It reads every page; it changes nothing.
const TITLE = param("Title", penpot.currentFile?.name ?? "Design system");

const lib = penpot.library.local;
// Numbers in names sort as numbers (50 before 100); localeCompare's options don't work here.
const natural = new Intl.Collator(undefined, { numeric: true }).compare;
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "item";
const px = v => (v === undefined || v === null || v === "" ? "" : /^-?[\\d.]+$/.test(String(v)) ? \`\${v}px\` : String(v));
const hexOf = c => String(c ?? "").toLowerCase();
const count = (n, one, many = \`\${one}s\`) => \`\${n} \${n === 1 ? one : many}\`;
// A font by its name ("Source Sans Pro"), not Penpot's id for it ("sourcesanspro").
const fontName = y => penpot.fonts.findById(y.fontId)?.name ?? y.fontFamily;
const cell = v => String(v ?? "").replace(/\\|/g, "\\\\|").replace(/\\n/g, " ");
const table = (head, rows) => rows.length ? \`| \${head.join(" | ")} |\\n|\${head.map(() => " --- ").join("|")}|\\n\${rows.map(r => \`| \${r.map(cell).join(" | ")} |\`).join("\\n")}\\n\` : "_None._\\n";

// --- what the pages use ------------------------------------------------------------
let rested = Date.now();
const breathe = async () => {
  if (Date.now() - rested > 300) {
    await sleep(1);
    rested = Date.now();
  }
};
const pages = penpotUtils.getPages();
const colourUse = new Map(), libUse = new Map(), copies = new Map(), textSizes = new Map(), boardsPer = [];
const bump = (map, k, n = 1) => map.set(k, (map.get(k) ?? 0) + n);
for (const p of pages) {
  const page = penpotUtils.getPageById(p.id);
  if (!page) continue;
  print(\`\${p.name}…\`);
  const all = penpotUtils.findShapes(() => true, page.root);
  boardsPer.push([p.name, page.root.children.filter(s => s.type === "board").length, all.length]);
  for (const s of all) {
    await breathe();
    const paints = [...(Array.isArray(s.fills) ? s.fills : []), ...(s.strokes ?? []).map(st => ({ fillColor: st.strokeColor, fillColorRefId: st.strokeColorRefId }))];
    for (const f of paints) {
      if (!f.fillColor) continue;
      if (f.fillColorRefId) bump(libUse, f.fillColorRefId);
      else if (!s.tokens?.fill) bump(colourUse, hexOf(f.fillColor));
    }
    if (s.type === "text" && s.fontSize !== "mixed") bump(textSizes, Number(s.fontSize));
    // A copy of a component counts once, at its root. (A copy whose main
    // component is gone makes Penpot throw: it is not counted.)
    try {
      if (s.isComponentCopyInstance() && s.isComponentRoot()) {
        const c = s.component();
        if (c) bump(copies, c.id);
      }
    } catch {}
  }
}

// --- the library and the tokens ------------------------------------------------------
const byPath = (a, b) => (a.path ?? "").localeCompare(b.path ?? "") || natural(a.name, b.name);
const colours = lib.colors.filter(c => c.color).sort(byPath);
const typographies = [...lib.typographies].sort((a, b) => Number(b.fontSize) - Number(a.fontSize));
const components = [...lib.components].sort(byPath);
const tokens = new Map();
for (const set of lib.tokens.sets) if (set.active) for (const t of set.tokens) tokens.set(t.name, t);
const ofType = (...types) => [...tokens.values()].filter(t => types.includes(t.type)).sort((a, b) => natural(a.name, b.name));
const colourTokens = ofType("color"), spacing = ofType("spacing", "dimension", "sizing"), radii = ofType("borderRadius");
const typeTokens = ofType("typography"), shadows = ofType("shadow"), others = ofType("opacity", "borderWidth", "fontSizes", "fontWeights", "fontFamilies", "lineHeight", "letterSpacing", "number");
const tokenFor = hex => colourTokens.find(t => hexOf(t.resolvedValue) === hex)?.name ?? "";
const libraryHexes = new Set([...colours.map(c => hexOf(c.color)), ...colourTokens.map(t => hexOf(t.resolvedValue))]);
const typoSizes = new Set(typographies.map(y => Number(y.fontSize)));
const name = c => [c.path, c.name].filter(Boolean).join(" / ");
const size = c => {
  const main = c.mainInstance?.();
  return main ? \`\${Math.round(main.width)} × \${Math.round(main.height)}\` : "";
};
const variants = c => Object.entries(c.variantProps ?? {}).map(([k, v]) => \`\${k}=\${v}\`).join(", ");

// --- DESIGN.md ---------------------------------------------------------------------
// Plain where YAML reads it as text (a word first); quoted otherwise ("#3d5afe" would be a comment).
const yaml = v => (/^[A-Za-z][\\w .()-]*$/.test(String(v)) && !/\\s$/.test(String(v)) ? String(v) : JSON.stringify(String(v)));
// A link into this file, to a page or a board on it: Penpot 2.20 and later
// know their own address (penpot.location); older ones give no link.
const linkTo = (pageId, boardId) => {
  const href = penpot.location?.href;
  const q = href ? href.lastIndexOf("?") : -1;
  if (q < 0) return null;
  const keep = href.slice(q + 1).split("&").filter(p => p && !/^(page-id|board-id)=/.test(p));
  return \`\${href.slice(0, q + 1)}\${[...keep, \`page-id=\${pageId}\`, ...(boardId ? [\`board-id=\${boardId}\`] : [])].join("&")}\`;
};
const fileLink = linkTo(penpot.currentPage.id)?.replace(/&page-id=[^&]*$/, "");
const front = [
  "---",
  \`name: \${yaml(TITLE)}\`,
  \`generated: \${new Date().toISOString().slice(0, 10)}\`,
  ...(fileLink ? [\`source: \${yaml(fileLink)}\`] : []),
  "colors:",
  ...(colours.length || colourTokens.length ? [...colours.map(c => \`  \${slug(name(c))}: \${yaml(hexOf(c.color))}\`), ...colourTokens.map(t => \`  \${slug(t.name)}: \${yaml(hexOf(t.resolvedValue))}\`)] : ["  {}"]),
  "typography:",
  ...(typographies.length ? typographies.map(y => \`  \${slug(name(y))}: { fontFamily: \${yaml(fontName(y))}, fontSize: \${px(y.fontSize)}, fontWeight: \${y.fontWeight}, lineHeight: \${y.lineHeight}\${Number(y.letterSpacing) ? \`, letterSpacing: \${px(y.letterSpacing)}\` : ""} }\`) : ["  {}"]),
  "spacing:",
  ...(spacing.length ? spacing.map(t => \`  \${slug(t.name)}: \${px(t.resolvedValue)}\`) : ["  {}"]),
  "rounded:",
  ...(radii.length ? radii.map(t => \`  \${slug(t.name)}: \${px(t.resolvedValue)}\`) : ["  {}"]),
  "components:",
  ...(components.length ? components.map(c => \`  \${slug(name(c))}: { size: \${yaml(size(c))}, copies: \${copies.get(c.id) ?? 0}\${variants(c) ? \`, variant: \${yaml(variants(c))}\` : ""} }\`) : ["  {}"]),
  "---",
].join("\\n");

const loose = [...colourUse].filter(([hex]) => !libraryHexes.has(hex)).sort((a, b) => b[1] - a[1]);
const looseSizes = [...textSizes].filter(([v]) => !typoSizes.has(v)).sort((a, b) => b[1] - a[1]);
const md = \`\${front}

# \${TITLE}

## Overview

\${fileLink ? \`Made from [the Penpot file](\${fileLink}).\\n\\n\` : ""}\${pages.length} \${pages.length === 1 ? "page" : "pages"}: \${boardsPer.map(([n, b, all]) => \`\${n} (\${b} boards, \${all} layers)\`).join(", ")}.
The library has \${count(colours.length, "colour")}, \${count(typographies.length, "typography", "typographies")} and \${count(components.length, "component")}; the active token sets have \${count(tokens.size, "token")}.

## Colours

\${table(["Name", "Value", "Token", "Used"], colours.map(c => [name(c), \`\\\`\${hexOf(c.color)}\\\`\${c.opacity !== undefined && c.opacity < 1 ? \` at \${Math.round(c.opacity * 100)} %\` : ""}\`, tokenFor(hexOf(c.color)), libUse.get(c.id) ?? 0]))}
\${colourTokens.length ? \`### Colour tokens\\n\\n\${table(["Token", "Value", "Resolves to"], colourTokens.map(t => [\`\\\`\${t.name}\\\`\`, \`\\\`\${t.value}\\\`\`, \`\\\`\${t.resolvedValue}\\\`\`]))}\` : ""}
## Typography

\${table(["Name", "Font", "Weight", "Size / line height", "Letter spacing", "Case"], typographies.map(y => [name(y), fontName(y), y.fontWeight, \`\${px(y.fontSize)} / \${y.lineHeight}\`, px(y.letterSpacing || 0), y.textTransform ?? ""]))}
\${typeTokens.length ? \`### Typography tokens\\n\\n\${table(["Token", "Value"], typeTokens.map(t => [\`\\\`\${t.name}\\\`\`, \`\\\`\${JSON.stringify(t.resolvedValue)}\\\`\`]))}\` : ""}
## Spacing and radii

\${table(["Token", "Kind", "Value"], [...spacing.map(t => [\`\\\`\${t.name}\\\`\`, t.type, px(t.resolvedValue)]), ...radii.map(t => [\`\\\`\${t.name}\\\`\`, "radius", px(t.resolvedValue)])])}
\${shadows.length || others.length ? \`### Other tokens\\n\\n\${table(["Token", "Kind", "Value"], [...shadows, ...others].map(t => [\`\\\`\${t.name}\\\`\`, t.type, \`\\\`\${t.resolvedValueString ?? t.value}\\\`\`]))}\` : ""}
## Components

\${table(["Component", "Size", "Variant", "Copies", "Notes"], components.map(c => [name(c), size(c), variants(c), copies.get(c.id) ?? 0, c.annotation ?? ""]))}
## In use without a library item or token

\${loose.length ? \`Colours: \${loose.slice(0, 20).map(([hex, n]) => \`\\\`\${hex}\\\` (\${n})\`).join(", ")}\${loose.length > 20 ? \` and \${loose.length - 20} more\` : ""}.\` : "Every colour comes from the library or a token."}
\${looseSizes.length ? \`Text sizes no typography has: \${looseSizes.map(([v, n]) => \`\${v}px (\${n})\`).join(", ")}.\` : "Every text size has a typography."}

## Using this file

Use the colours, typographies and tokens above by their names; when code and design differ, this file reflects the design as of the date at the top. Values listed under "In use without a library item or token" are not part of the system yet.
\`;

const win = createWindow({ title: "DESIGN.md", width: 720, height: 640 }, w => {
  const el = (tag, attrs, ...children) => w.createElement(tag, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    pre { flex: 1; margin: 0; padding: 12px; overflow: auto; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap; }
    .bottom { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-top: 1px solid #8f9da355; }
    .bottom span { flex: 1; opacity: .8; }
    button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #6911d4; background: transparent; color: inherit; cursor: pointer; }
    button.main { background: #6911d4; color: #fff; }
  \`));
  const pre = el("pre");
  const status = el("span");
  w.onmessage = ({ data }) => {
    pre.textContent = data.md;
    status.textContent = \`\${data.md.split("\\n").length} lines\`;
  };
  const copyButton = el("button", {
    onclick: async () => {
      try {
        await w.window.navigator.clipboard.writeText(pre.textContent);
      } catch {
        const area = el("textarea", { style: { position: "fixed", opacity: "0" } }, pre.textContent);
        w.document.body.append(area);
        area.select();
        w.document.execCommand("copy");
        area.remove();
      }
      status.textContent = "Copied.";
    },
  }, "Copy");
  w.document.body.append(pre, el("div", { class: "bottom" }, status, copyButton, el("button", { class: "main", onclick: () => w.send({ save: true }) }, "Save DESIGN.md")));
});
win.send({ md });
win.onmessage = ({ data }) => {
  if (data.save) download("DESIGN.md", md);
};
await win;
return \`DESIGN.md: \${count(colours.length, "colour")}, \${count(typographies.length, "typography", "typographies")}, \${count(tokens.size, "token")}, \${count(components.length, "component")}\`;
`;

const colourReplace = `// Replaces colours everywhere at once: every colour the page (or the
// selection) uses is listed in a window, most used first, with where it
// is used (fills, strokes, shadows, gradients, coloured words in texts).
// Give any of them a new colour, or a library colour to link it to, and
// replace them all in one step: for a new brand colour, a palette that
// changed, or loose colours that should be the library's. The opacity of
// each use stays. Copies of components are left alone.
const WHERE = param("Where", "This page", { choices: ["This page", "The selection"] });
const LONGEST = 3000;

const roots = WHERE === "The selection" ? selection() : penpot.currentPage.root.children;
if (roots.length === 0) return WHERE === "The selection" ? "Select the layers to look through." : "This page is empty.";
const inCopy = s => {
  for (let p = s; p; p = p.parent) if (isComponentCopy(p)) return true;
  return false;
};
const shapes = roots.flatMap(r => [r, ...penpotUtils.findShapes(() => true, r)]).filter(s => !inCopy(s));
const key = c => (c ? String(c).toLowerCase() : null);

// Every use of every colour.
const uses = new Map();
const note = (hex, use) => {
  const k = key(hex);
  if (!k) return;
  uses.set(k, [...(uses.get(k) ?? []), use]);
};
let long = 0;
for (const s of shapes) {
  if (s.type === "text" && s.fills === "mixed") {
    // Coloured words: runs of characters with the same fills.
    const length = s.characters.length;
    if (length > LONGEST) {
      long++;
      continue;
    }
    let start = 0, last = null;
    for (let i = 0; i <= length; i++) {
      const here = i < length ? JSON.stringify(s.getRange(i, i + 1).fills) : null;
      if (here !== last) {
        if (last !== null) JSON.parse(last).forEach((f, j) => note(f.fillColor, { id: s.id, kind: "words", start, end: i, index: j }));
        start = i;
        last = here;
      }
    }
    continue;
  }
  if (Array.isArray(s.fills)) {
    s.fills.forEach((f, i) => {
      if (f.fillColor) note(f.fillColor, { id: s.id, kind: s.type === "text" ? "text" : "fill", index: i });
      f.fillColorGradient?.stops.forEach((st, j) => note(st.color, { id: s.id, kind: "gradient", index: i, stop: j }));
    });
  }
  (s.strokes ?? []).forEach((st, i) => note(st.strokeColor, { id: s.id, kind: "stroke", index: i }));
  (s.shadows ?? []).forEach((sh, i) => note(sh.color?.color, { id: s.id, kind: "shadow", index: i }));
}
if (uses.size === 0) return "No colours here.";
const lib = penpot.library.local;
const library = lib.colors.filter(c => c.color).map(c => ({ id: c.id, label: [c.path, c.name].filter(Boolean).join(" / "), hex: key(c.color) }))
  .sort((a, b) => a.label.localeCompare(b.label));
const WORDS = { fill: "fills", text: "texts", words: "coloured words", stroke: "strokes", shadow: "shadows", gradient: "gradient stops" };
const rows = [...uses].sort((a, b) => b[1].length - a[1].length).map(([hex, list]) => {
  const kinds = {};
  for (const u of list) kinds[u.kind] = (kinds[u.kind] ?? 0) + 1;
  return { hex, count: list.length, kinds: Object.entries(kinds).map(([k, n]) => \`\${n} \${WORDS[k]}\`).join(", "), library: library.find(c => c.hex === hex)?.label ?? null };
});
print(\`\${uses.size} colours in \${shapes.length} layers\${long ? \`; \${long} long texts with coloured words left out\` : ""}\`);

const win = createWindow({ title: \`Replace colours · \${rows.length}\`, width: 520, height: 600 }, w => {
  const el = (tag, attrs, ...children) => w.createElement(tag, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    .list { flex: 1; overflow: auto; padding: 6px 10px 10px; }
    .row { display: grid; grid-template-columns: 26px 1fr 26px 92px; grid-template-rows: auto auto; gap: 2px 8px; align-items: center; padding: 7px 2px; border-bottom: 1px solid #8f9da322; }
    .chip { width: 24px; height: 24px; border-radius: 5px; border: 1px solid #8f9da366; grid-row: span 2; }
    .row small { grid-column: 2 / 5; opacity: .7; }
    .row select { grid-column: 2; font: inherit; min-width: 0; background: transparent; color: inherit; border: 1px solid #8f9da366; border-radius: 4px; padding: 2px 4px; }
    .row input[type=color] { width: 26px; height: 24px; padding: 0; border: 0; background: none; }
    .row input[type=text] { font: 12px ui-monospace, monospace; padding: 3px 5px; border: 1px solid #8f9da366; border-radius: 4px; background: transparent; color: inherit; width: 80px; }
    .bottom { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-top: 1px solid #8f9da355; }
    .bottom span { flex: 1; opacity: .8; }
    button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #6911d4; background: #6911d4; color: #fff; cursor: pointer; }
    button:disabled { opacity: .5; cursor: default; }
  \`));
  const list = el("div", { class: "list" });
  const status = el("span");
  const go = el("button", null, "Replace");
  const fields = [];
  const count = () => {
    const n = fields.filter(f => f.target()).length;
    go.textContent = n ? \`Replace \${n}\` : "Replace";
    go.disabled = n === 0;
  };
  w.onmessage = ({ data }) => {
    if (data.done) {
      status.textContent = data.done;
      return;
    }
    for (const r of data.rows) {
      const hexInput = el("input", { type: "text", placeholder: "new #hex", "aria-label": \`New colour for \${r.hex}\` });
      const picker = el("input", { type: "color", value: r.hex, "aria-label": \`Pick a new colour for \${r.hex}\` });
      const pick = el("select", { "aria-label": \`Library colour for \${r.hex}\` },
        el("option", { value: "" }, r.library ? \`\${r.hex} · \${r.library}\` : \`\${r.hex} · not in the library\`),
        ...data.library.map(c => el("option", { value: c.id }, \`→ \${c.label} (\${c.hex})\`)));
      picker.oninput = () => { hexInput.value = picker.value; pick.value = ""; count(); };
      hexInput.oninput = () => { pick.value = ""; count(); };
      pick.onchange = () => { hexInput.value = ""; count(); };
      const target = () => (pick.value ? { library: pick.value } : /^#?[0-9a-f]{6}$/i.test(hexInput.value.trim()) ? { hex: \`#\${hexInput.value.trim().replace(/^#/, "").toLowerCase()}\` } : null);
      fields.push({ hex: r.hex, target });
      list.append(el("div", { class: "row" }, el("div", { class: "chip", style: { background: r.hex } }), pick, picker, hexInput,
        el("small", null, \`\${r.count} \${r.count === 1 ? "use" : "uses"}: \${r.kinds}\`)));
    }
    count();
    status.textContent = "Pick a new colour or a library colour.";
  };
  go.onclick = () => w.send({ replace: fields.map(f => ({ hex: f.hex, to: f.target() })).filter(f => f.to) });
  w.document.body.append(list, el("div", { class: "bottom" }, status, go));
});
win.send({ rows, library });

win.onmessage = ({ data }) => {
  if (!data.replace) return;
  // What each old colour becomes: a hex, or a library colour (linked).
  const to = new Map(data.replace.map(r => [r.hex, r.to.library ? { lib: lib.colors.find(c => c.id === r.to.library) } : { hex: r.to.hex }]));
  // Without keys that have no value: Penpot takes those as wrong.
  const clean = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));
  const fillFor = (t, opacity) => clean(t.lib ? { ...t.lib.asFill(), fillOpacity: opacity ?? 1 } : { fillColor: t.hex, fillOpacity: opacity ?? 1 });
  const hexOf = t => (t.lib ? t.lib.color : t.hex);
  const byShape = new Map();
  for (const [hex, list] of uses) {
    if (!to.has(hex)) continue;
    for (const u of list) byShape.set(u.id, [...(byShape.get(u.id) ?? []), { ...u, target: to.get(hex) }]);
  }
  let changed = 0, tokensLost = 0;
  const failed = [];
  for (const [id, list] of byShape) {
    const s = penpot.currentPage.getShapeById(id);
    if (!s) continue;
    try {
      if (list.some(u => ["fill", "text", "gradient"].includes(u.kind)) && s.tokens?.fill) tokensLost++;
      // Fills and gradient stops.
      if (list.some(u => ["fill", "text", "gradient"].includes(u.kind))) {
        s.fills = s.fills.map((f, i) => {
          const mine = list.filter(u => u.index === i && ["fill", "text", "gradient"].includes(u.kind));
          if (mine.length === 0) return f;
          const plain = mine.find(u => u.kind !== "gradient");
          if (plain) return fillFor(plain.target, f.fillOpacity);
          const stops = f.fillColorGradient.stops.map((st, j) => {
            const u = mine.find(x => x.stop === j);
            return u ? { ...st, color: hexOf(u.target) } : st;
          });
          return { fillOpacity: f.fillOpacity, fillColorGradient: { ...f.fillColorGradient, stops } };
        });
      }
      const strokes = list.filter(u => u.kind === "stroke");
      if (strokes.length) {
        s.strokes = s.strokes.map((st, i) => {
          const u = strokes.find(x => x.index === i);
          if (!u) return st;
          const { strokeColorRefId, strokeColorRefFile, ...rest } = st;
          if (!u.target.lib) return clean({ ...rest, strokeColor: u.target.hex });
          const linked = u.target.lib.asStroke();
          return clean({ ...rest, strokeColor: linked.strokeColor, strokeColorRefId: linked.strokeColorRefId, strokeColorRefFile: linked.strokeColorRefFile });
        });
      }
      const shadows = list.filter(u => u.kind === "shadow");
      if (shadows.length) {
        s.shadows = s.shadows.map((sh, i) => {
          const u = shadows.find(x => x.index === i);
          return u ? clean({ ...sh, color: { color: hexOf(u.target), opacity: sh.color?.opacity ?? 1 } }) : sh;
        });
      }
      // Coloured words, run by run.
      for (const u of list.filter(x => x.kind === "words")) {
        const range = s.getRange(u.start, u.end);
        const fills = range.fills;
        if (Array.isArray(fills)) range.fills = fills.map((f, i) => (i === u.index ? fillFor(u.target, f.fillOpacity) : f));
      }
      changed++;
    } catch (e) {
      failed.push(\`\${s.name}: \${e.message}\`);
    }
  }
  if (failed.length) print(\`Not changed:\\n\${failed.join("\\n")}\`);
  if (tokensLost) print(\`\${tokensLost} layers had a colour token on their fill; it is replaced by the new colour.\`);
  const done = \`\${data.replace.length} colours replaced in \${changed} layers.\`;
  print(done);
  win.send({ done });
};
await win;
return \`\${uses.size} colours\`;
`;

const pasteStyle = `// Gives layers the style of another: select the layer to copy from first,
// then the others (shift-click), and run. Ticked in the settings is what
// comes along: fill (a text's colour), stroke, corners, shadows and blur,
// opacity, the text style, the flex layout, the size. Tokens applied to
// those come along as tokens. The style is kept: with one layer selected
// it is pasted onto that one, or copied from it ("With one layer").
const FILL = param("Fill", true);
const STROKE = param("Stroke", true);
const RADIUS = param("Corner radius", true);
const SHADOW = param("Shadows and blur", true);
const OPACITY = param("Opacity and blend mode", true);
const TEXT = param("Text style", true);
const LAYOUT = param("Flex layout (direction, gaps, padding)", true);
const SIZE = param("Size", false);
const ONE = param("With one layer", "Paste the last style onto it", { choices: ["Paste the last style onto it", "Copy its style"] });

const chosen = selection();
if (chosen.length === 0) return "Select the layer to copy from first, then the layers to give its style (shift-click).";

const TEXT_PROPS = ["fontSize", "lineHeight", "letterSpacing", "textTransform", "textDecoration", "align"];
const CORNERS = ["borderRadiusTopLeft", "borderRadiusTopRight", "borderRadiusBottomRight", "borderRadiusBottomLeft"];
const LAYOUT_PROPS = ["dir", "wrap", "rowGap", "columnGap", "alignItems", "justifyContent", "topPadding", "rightPadding", "bottomPadding", "leftPadding", "horizontalSizing", "verticalSizing"];
const read = s => ({
  name: s.name,
  type: s.type,
  fills: Array.isArray(s.fills) ? s.fills : null,
  strokes: s.strokes ?? [],
  corners: CORNERS.every(k => typeof s[k] === "number") ? CORNERS.map(k => s[k]) : null,
  shadows: s.shadows ?? [],
  blur: s.blur ?? null,
  opacity: s.opacity ?? 1,
  blendMode: s.blendMode ?? "normal",
  text: s.type === "text" ? { fontId: s.fontId, fontWeight: s.fontWeight, fontStyle: s.fontStyle, ...Object.fromEntries(TEXT_PROPS.map(k => [k, s[k]])) } : null,
  layout: s.flex ? Object.fromEntries(LAYOUT_PROPS.map(k => [k, s.flex[k]])) : null,
  size: [s.width, s.height],
  tokens: { ...(s.tokens ?? {}) },
});

let style, targets;
if (chosen.length === 1 && ONE === "Copy its style") {
  storage.pasteStyle = read(chosen[0]);
  return \`Copied the style of "\${chosen[0].name}". Select the layers to give it, and run again.\`;
}
if (chosen.length === 1) {
  style = storage.pasteStyle;
  if (!style) return \`No style copied yet: select the layer to copy from together with "\${chosen[0].name}" (that one first), or set "With one layer" to copy.\`;
  targets = chosen;
} else {
  style = read(chosen[0]);
  storage.pasteStyle = style;
  targets = chosen.slice(1);
}

// Which token properties belong to which setting.
const group = prop => {
  if (prop === "fill") return FILL;
  if (/^stroke/.test(prop)) return STROKE;
  if (/^borderRadius/.test(prop)) return RADIUS;
  if (prop === "shadow") return SHADOW;
  if (prop === "opacity") return OPACITY;
  if (/^(font|letterSpacing|lineHeight|textCase|textDecoration|typography)/.test(prop)) return TEXT;
  if (/^(padding|rowGap|columnGap|gap)/.test(prop)) return LAYOUT;
  if (/^(width|height|sizing|min|max)/i.test(prop)) return SIZE;
  return false;
};
const tokens = new Map();
for (const set of penpot.library.local.tokens.sets) if (set.active) for (const t of set.tokens) tokens.set(t.name, t);

let done = 0;
const failed = [];
for (const t of targets) {
  try {
    if (FILL && style.fills) t.fills = style.fills;
    if (STROKE) t.strokes = style.strokes;
    if (RADIUS && style.corners && ["rectangle", "board"].includes(t.type)) CORNERS.forEach((k, i) => { t[k] = style.corners[i]; });
    if (SHADOW) {
      t.shadows = style.shadows;
      if (style.blur) t.blur = style.blur;
    }
    if (OPACITY) {
      t.opacity = style.opacity;
      t.blendMode = style.blendMode;
    }
    if (TEXT && style.text && t.type === "text") {
      const font = style.text.fontId !== "mixed" ? penpot.fonts.findById(style.text.fontId) : null;
      if (font) font.applyToText(t, font.variants.find(v => v.fontWeight === style.text.fontWeight && v.fontStyle === (style.text.fontStyle || "normal")) ?? font.variants[0]);
      for (const k of TEXT_PROPS) if (style.text[k] && style.text[k] !== "mixed") t[k] = style.text[k];
    }
    if (LAYOUT && style.layout && t.type === "board") {
      const flex = t.flex ?? t.addFlexLayout();
      for (const k of LAYOUT_PROPS) if (style.layout[k] !== undefined) flex[k] = style.layout[k];
    }
    if (SIZE) t.resize(style.size[0], style.size[1]);
    // Tokens last, so the values stay linked to them.
    for (const [prop, name] of Object.entries(style.tokens)) {
      if (group(prop) && tokens.has(name)) tokens.get(name).applyToShapes([t], [prop]);
    }
    done++;
  } catch (e) {
    failed.push(\`\${t.name}: \${e.message}\`);
  }
}
if (failed.length) print(\`Not changed:\\n\${failed.join("\\n")}\`);
// What came along, of what the source has.
const what = [FILL && style.fills && "fill", STROKE && "stroke", RADIUS && style.corners && "corners", SHADOW && "shadows", OPACITY && "opacity",
  TEXT && style.text && "text style", LAYOUT && style.layout && "layout", SIZE && "size"].filter(Boolean);
return \`The style of "\${style.name}" (\${what.join(", ")}) on \${done} \${done === 1 ? "layer" : "layers"}\`;
`;

const markdownImport = `// Turns Markdown into text layers: paste it (or choose an .md file) and
// headings, paragraphs, lists, quotes, code blocks and rules become a
// board of texts in a flex layout, with **bold**, *italic*, \`code\` and
// [links](…) kept inside the lines. Library typographies named like
// "Heading 1", "H2", "Body" or "Code" are used where there are some;
// otherwise a plain set of sizes.
const WIDTH = param("Width (px)", 720, { min: 240, max: 2000, step: 10 });

const SAMPLE = \`# Release notes

Script Console **1.4** brings *seven* new examples and a faster editor.

## What's new

- Turn HTML into layers, or a board into \\\`HTML\\\`, CSS and React
- Draw the prototype as a [flow map](https://penpot.app)
- Try font pairs on your own words

> Every example is a script you can read, change and keep.

\\\`\\\`\\\`
penpot.selection.forEach(s => s.opacity = 0.5);
\\\`\\\`\\\`

---

Questions? Write in the forum.\`;

const win = createWindow({ title: "Markdown to layers", width: 560, height: 520 }, w => {
  const el = (tag, attrs, ...children) => w.createElement(tag, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    textarea { flex: 1; margin: 10px; padding: 8px; font: 12px/1.5 ui-monospace, Menlo, monospace; border: 1px solid #8f9da366; border-radius: 6px; background: transparent; color: inherit; resize: none; }
    .bottom { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-top: 1px solid #8f9da355; }
    .bottom span { flex: 1; opacity: .8; }
    button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #6911d4; background: transparent; color: inherit; cursor: pointer; }
    button.main { background: #6911d4; color: #fff; }
  \`));
  const area = el("textarea", { "aria-label": "Markdown", spellcheck: "false" });
  const input = el("input", { type: "file", accept: ".md,.markdown,.txt", style: { display: "none" } });
  input.onchange = async () => {
    if (input.files[0]) area.value = await input.files[0].text();
  };
  w.onmessage = ({ data }) => { area.value = data.sample; };
  w.document.body.append(area, el("div", { class: "bottom" }, el("span", null, "Paste Markdown, or choose a file."), input,
    el("button", { onclick: () => input.click() }, "Choose a file…"),
    el("button", { class: "main", onclick: () => w.send({ md: area.value }) }, "Make layers")));
});
win.send({ sample: SAMPLE });
const md = (await win.recv().catch(() => null))?.md;
win.close();
if (!md || !md.trim()) return "Nothing to make.";

// --- blocks ---------------------------------------------------------------------
const blocks = [];
const lines = md.replace(/\\r\\n?/g, "\\n").split("\\n");
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (/^\`\`\`/.test(line)) {
    const code = [];
    for (i++; i < lines.length && !/^\`\`\`/.test(lines[i]); i++) code.push(lines[i]);
    blocks.push({ kind: "code", text: code.join("\\n") });
  } else if (/^\\s*(---|\\*\\*\\*|___)\\s*$/.test(line)) blocks.push({ kind: "hr" });
  else if (/^#{1,6}\\s/.test(line)) blocks.push({ kind: \`h\${line.match(/^#+/)[0].length}\`, text: line.replace(/^#+\\s*/, "").replace(/\\s*#+\\s*$/, "") });
  else if (/^\\s*([-*+]|\\d+[.)])\\s+/.test(line)) {
    const items = [];
    for (; i < lines.length && /^\\s*([-*+]|\\d+[.)])\\s+/.test(lines[i]); i++) items.push(lines[i]);
    i--;
    blocks.push({ kind: "list", items: items.map((item, n) => ({ mark: /^\\s*\\d/.test(item) ? \`\${n + 1}.\` : "•", text: item.replace(/^\\s*([-*+]|\\d+[.)])\\s+/, "") })) });
  } else if (/^>\\s?/.test(line)) {
    const quote = [];
    for (; i < lines.length && /^>\\s?/.test(lines[i]); i++) quote.push(lines[i].replace(/^>\\s?/, ""));
    i--;
    blocks.push({ kind: "quote", text: quote.join(" ") });
  } else if (line.trim()) {
    const para = [];
    for (; i < lines.length && lines[i].trim() && !/^(#{1,6}\\s|\`\`\`|>|\\s*([-*+]|\\d+[.)])\\s)/.test(lines[i]); i++) para.push(lines[i].trim());
    i--;
    blocks.push({ kind: "p", text: para.join(" ") });
  }
}

// --- inline: **bold**, *italic*, \`code\`, [links](url) --------------------------------
const INLINE = /\\*\\*([^*]+)\\*\\*|__([^_]+)__|\\*([^*\\s][^*]*)\\*|_([^_\\s][^_]*)_|\`([^\`]+)\`|\\[([^\\]]+)\\]\\(([^)\\s]+)\\)/g;
function inline(source, offset = 0) {
  let text = "", last = 0;
  const marks = [];
  for (const m of source.matchAll(INLINE)) {
    text += source.slice(last, m.index);
    const [, b1, b2, i1, i2, code, label] = m;
    const inner = b1 ?? b2 ?? i1 ?? i2 ?? code ?? label;
    const kind = b1 || b2 ? "bold" : i1 || i2 ? "italic" : code ? "code" : "link";
    marks.push({ kind, start: offset + text.length, end: offset + text.length + inner.length });
    text += inner;
    last = m.index + m[0].length;
  }
  return { text: text + source.slice(last), marks };
}

// --- styles: library typographies by name, else defaults -------------------------------
const typo = (...names) => penpot.library.local.typographies.find(y => names.includes(y.name.trim().toLowerCase()));
const STYLES = {
  h1: { names: ["h1", "heading 1", "display", "title"], size: 36, weight: "700", line: 1.2 },
  h2: { names: ["h2", "heading 2", "heading"], size: 28, weight: "700", line: 1.25 },
  h3: { names: ["h3", "heading 3", "subheading"], size: 22, weight: "600", line: 1.3 },
  h4: { names: ["h4", "heading 4"], size: 18, weight: "600", line: 1.35 },
  h5: { names: ["h5", "heading 5"], size: 16, weight: "600", line: 1.4 },
  h6: { names: ["h6", "heading 6"], size: 14, weight: "600", line: 1.4 },
  p: { names: ["body", "paragraph", "text", "p"], size: 16, weight: "400", line: 1.6 },
  quote: { names: ["quote", "body"], size: 18, weight: "400", line: 1.6, colour: "#495057" },
  code: { names: ["code", "mono"], size: 14, weight: "400", line: 1.5, mono: true },
};
const MONO = ["Source Code Pro", "Roboto Mono", "JetBrains Mono", "IBM Plex Mono"].map(n => penpot.fonts.all.find(f => f.name === n)).find(Boolean);
const variant = (font, weight, italic) => font.variants.filter(v => v.fontStyle === (italic ? "italic" : "normal")).concat(font.variants)
  .sort((a, b) => Math.abs(Number(a.fontWeight) - Number(weight)) - Math.abs(Number(b.fontWeight) - Number(weight)))[0];
const FILL = new Set();
function text(chars, style, marks = []) {
  const t = Text(chars || " ", { name: (chars || "text").slice(0, 40) });
  const y = typo(...STYLES[style].names);
  if (y) y.applyToText(t);
  else {
    const s = STYLES[style];
    const font = s.mono && MONO ? MONO : penpot.fonts.findById(t.fontId);
    if (font) font.applyToText(t, variant(font, s.weight, false));
    t.fontSize = String(s.size);
    t.lineHeight = String(s.line);
    t.fills = [fill(s.colour ?? "#212529")];
  }
  // Bold, italic, code and links inside the line.
  const base = penpot.fonts.findById(t.fontId);
  for (const m of marks) {
    const range = t.getRange(m.start, m.end);
    if (m.kind === "bold" && base) base.applyToRange(range, variant(base, "700", false));
    if (m.kind === "italic" && base) base.applyToRange(range, variant(base, t.fontWeight, true));
    if (m.kind === "code" && MONO) MONO.applyToRange(range, variant(MONO, "400", false));
    if (m.kind === "link") {
      range.fills = [fill("#3d5afe")];
      range.textDecoration = "underline";
    }
  }
  t.growType = "auto-height";
  FILL.add(t.id);
  return t;
}
function box(name, dir, { gap = 0, pad = [0, 0, 0, 0], width = 0, background = null } = {}) {
  const b = Board({ name, width: width || 100, height: 100, fills: background ? [fill(background)] : [] });
  const l = b.addFlexLayout();
  Object.assign(l, { dir, rowGap: gap, columnGap: gap, topPadding: pad[0], rightPadding: pad[1], bottomPadding: pad[2], leftPadding: pad[3], alignItems: "start", horizontalSizing: width ? "fix" : "auto", verticalSizing: "auto" });
  return b;
}
const put = (parent, ...shapes) => {
  for (const s of shapes) {
    parent.flex.appendChild(s);
    if (FILL.has(s.id)) s.layoutChild.horizontalSizing = "fill";
  }
  return parent;
};

// --- the board, right of everything on the page ------------------------------------------
const onPage = penpot.currentPage.root.children;
const X = onPage.length ? Math.round(Math.max(...onPage.map(s => s.x + s.width)) + 200) : 0;
const Y = onPage.length ? Math.round(Math.min(...onPage.map(s => s.y))) : 0;
const title = blocks.find(b => /^h\\d$/.test(b.kind))?.text.replace(INLINE, "$1$2$3$4$5$6") ?? "Markdown";
const page = box(\`Markdown · \${title.slice(0, 40)}\`, "column", { gap: 14, pad: [48, 48, 48, 48], width: WIDTH, background: "#ffffff" });
let rested = Date.now();
for (const b of blocks) {
  if (Date.now() - rested > 300) {
    await sleep(1);
    rested = Date.now();
  }
  if (b.kind === "hr") {
    const rule = Rectangle({ name: "rule", width: 100, height: 1, fills: [fill("#dee2e6")] });
    FILL.add(rule.id);
    put(page, rule);
  } else if (b.kind === "code") {
    const block = box("code", "column", { pad: [16, 16, 16, 16], background: "#f1f3f5" });
    block.borderRadius = 8;
    FILL.add(block.id);
    put(page, put(block, text(b.text, "code")));
  } else if (b.kind === "quote") {
    // A bar on the left, as tall as the quote, then its text.
    const { text: chars, marks } = inline(b.text);
    const block = box("quote", "row", { gap: 14, pad: [2, 0, 2, 0] });
    FILL.add(block.id);
    const bar = Rectangle({ name: "bar", width: 3, height: 20, fills: [fill("#ced4da")] });
    const words = text(chars, "quote", marks);
    put(page, put(block, bar, words));
    // The text sets the height; the bar fills it.
    words.layoutChild.verticalSizing = "auto";
    bar.layoutChild.verticalSizing = "fill";
  } else if (b.kind === "list") {
    // One text, an item a line, after its bullet or number.
    let chars = "";
    const marks = [];
    b.items.forEach((item, n) => {
      const prefix = \`\${item.mark}  \`;
      const parsed = inline(item.text, chars.length + prefix.length);
      chars += prefix + parsed.text + (n < b.items.length - 1 ? "\\n" : "");
      marks.push(...parsed.marks);
    });
    put(page, text(chars, "p", marks));
  } else {
    const { text: chars, marks } = inline(b.text);
    put(page, text(chars, b.kind, marks));
  }
}
page.x = X;
page.y = Y;
viewport.focus(page);
return \`\${blocks.length} blocks from Markdown in "\${page.name}"\`;
`;

const safeAreas = `// Puts a phone's or tablet's system parts over the selected boards (or
// every board on the page of a known size): the status bar with the time,
// the notch or Dynamic Island, the home indicator or Android's gesture
// bar, and, if you like, the areas outside the safe area tinted. They are
// a locked group on top of each board; running it again replaces them,
// or takes them off ("Remove them"). The device comes from the board's
// size (portrait); unknown sizes get the fallback you choose.
const TINT = param("Tint the unsafe areas", true);
const CONTENT = param("Status bar content (time, battery)", true);
const STYLE = param("Indicators", "Dark", { choices: ["Dark", "Light"] });
const FALLBACK = param("For other sizes", "Leave them", { choices: ["Leave them", "iPhone with Dynamic Island", "iPhone with notch", "Android"] });
const REMOVE = param("Remove them", false);
const KEY = "safe-areas";

// Portrait sizes: [width, height, kind, status bar, bottom inset].
const DEVICES = [
  [375, 667, "home button", 20, 0], [414, 736, "home button", 20, 0],
  [375, 812, "notch", 44, 34], [414, 896, "notch", 48, 34], [390, 844, "notch", 47, 34], [428, 926, "notch", 47, 34],
  [393, 852, "island", 59, 34], [430, 932, "island", 59, 34], [402, 874, "island", 62, 34], [440, 956, "island", 62, 34],
  [360, 640, "android", 24, 24], [360, 800, "android", 24, 24], [384, 854, "android", 24, 24], [393, 873, "android", 24, 24],
  [412, 915, "android", 24, 24], [411, 914, "android", 24, 24], [412, 892, "android", 24, 24], [360, 780, "android", 24, 24],
  [744, 1133, "tablet", 24, 20], [768, 1024, "tablet button", 20, 0], [810, 1080, "tablet button", 20, 0], [820, 1180, "tablet", 24, 20],
  [834, 1194, "tablet", 24, 20], [1024, 1366, "tablet", 24, 20],
];
const FALLBACKS = { "iPhone with Dynamic Island": ["island", 59, 34], "iPhone with notch": ["notch", 47, 34], Android: ["android", 24, 24] };

const chosen = selection().filter(s => s.type === "board");
const boards = chosen.length ? chosen : penpot.currentPage.root.children.filter(s => s.type === "board");
const ink = STYLE === "Dark" ? "#000000" : "#ffffff";
const made = [], skipped = [];
for (const board of boards) {
  for (const old of board.children.filter(s => s.getPluginData(KEY))) old.remove();
  if (REMOVE) continue;
  const W = Math.round(board.width), H = Math.round(board.height);
  const known = DEVICES.find(d => d[0] === W && d[1] === H);
  const spec = known ? known.slice(2) : FALLBACKS[FALLBACK];
  if (!spec) {
    skipped.push(\`\${board.name} (\${W} × \${H})\`);
    continue;
  }
  const [kind, status, bottom] = spec;
  const X = board.x, Y = board.y;
  const parts = [];
  const shape = (s, name) => (s.name = name, parts.push(s), s);
  if (TINT) {
    shape(Rectangle({ x: X, y: Y, width: W, height: status, fills: [fill("#fa5252", 0.12)] }), "unsafe · top");
    if (bottom) shape(Rectangle({ x: X, y: Y + H - bottom, width: W, height: bottom, fills: [fill("#fa5252", 0.12)] }), "unsafe · bottom");
  }
  if (kind === "island") shape(Rectangle({ x: X + (W - 125) / 2, y: Y + 11, width: 125, height: 37, fills: [fill("#000000")], borderRadius: 18.5 }), "Dynamic Island");
  if (kind === "notch") {
    const n = penpot.createPath();
    const nw = 162, nh = 32, nx = X + (W - nw) / 2;
    n.d = \`M\${nx - 6},\${Y} C\${nx},\${Y} \${nx},\${Y + 2} \${nx},\${Y + 6} L\${nx},\${Y + nh - 12} C\${nx},\${Y + nh} \${nx + 8},\${Y + nh} \${nx + 20},\${Y + nh} L\${nx + nw - 20},\${Y + nh} C\${nx + nw - 8},\${Y + nh} \${nx + nw},\${Y + nh} \${nx + nw},\${Y + nh - 12} L\${nx + nw},\${Y + 6} C\${nx + nw},\${Y + 2} \${nx + nw},\${Y} \${nx + nw + 6},\${Y} Z\`;
    n.fills = [fill("#000000")];
    n.strokes = [];
    shape(n, "notch");
  }
  if (CONTENT) {
    // The time on the left, a battery on the right, in the middle of the bar.
    const android = kind === "android";
    const size = android ? 14 : 17;
    const middle = Y + (kind === "island" ? 11 + 37 / 2 : status / 2);
    const time = Text(android ? "12:30" : "9:41", { x: X + (android ? 16 : kind === "home button" || kind.startsWith("tablet") ? 8 : Math.round(W * 0.14)), y: Math.round(middle - size * 0.62), fontSize: String(size), fontWeight: "600" });
    time.fills = [fill(ink)];
    shape(time, "time");
    const bx = X + W - (android ? 16 : Math.round(W * 0.1)) - 25;
    const battery = Rectangle({ x: bx, y: Math.round(middle - 6), width: 25, height: 12, fills: [], borderRadius: 3.5 });
    battery.strokes = [{ strokeColor: ink, strokeOpacity: 0.4, strokeWidth: 1, strokeAlignment: "inner" }];
    shape(battery, "battery");
    shape(Rectangle({ x: bx + 2, y: Math.round(middle - 4), width: 18, height: 8, fills: [fill(ink)], borderRadius: 2 }), "battery level");
  }
  if (kind === "android") shape(Rectangle({ x: X + (W - 108) / 2, y: Y + H - 14, width: 108, height: 4, fills: [fill(ink, 0.8)], borderRadius: 2 }), "gesture bar");
  else if (bottom) {
    const width = kind.startsWith("tablet") ? 315 : 134;
    shape(Rectangle({ x: X + (W - width) / 2, y: Y + H - 13, width, height: 5, fills: [fill(ink)], borderRadius: 2.5 }), "home indicator");
  }
  const group = Group({ name: "Safe areas" }, ...parts);
  board.appendChild(group);
  group.setPluginData(KEY, kind);
  group.blocked = true;
  made.push(\`\${board.name} (\${kind})\`);
}
if (skipped.length) print(\`No device of this size (left alone): \${skipped.join(", ")}\`);
if (REMOVE) return \`Taken off \${boards.length} \${boards.length === 1 ? "board" : "boards"}.\`;
return made.length ? \`Safe areas on \${made.join(", ")}\` : "No board of a known device size: select boards, or choose a device for other sizes.";
`;

const fontReplace = `// Replaces one font with another in the whole file: every text, every
// word in that font inside other texts, and the library's typographies.
// A window lists the fonts the file uses, with how many texts on which
// pages; pick the one to replace and the new font, and each weight goes to
// the new font's nearest one (change any pair there). Penpot changes only
// the page that is open, so the pages are opened one by one; you end on
// the page you started on. Copies of components follow their main
// component and are not changed themselves.
const LONGEST = 3000;

const fonts = penpot.fonts;
const byId = new Map(fonts.all.map(f => [f.fontId, f]));
const nameOf = (id, family) => byId.get(id)?.name ?? family;
const inCopy = s => s.isComponentCopyInstance();

// Where each font is: whole texts, and runs of characters in mixed texts.
const uses = new Map(); // fontId → { name, pages: Map(pageId → [use]), weights: Map("400 normal" → n) }
const note = (fontId, family, pageId, use, weight, style) => {
  if (!fontId || fontId === "mixed") return;
  const u = uses.get(fontId) ?? { id: fontId, name: nameOf(fontId, family), pages: new Map(), weights: new Map(), texts: 0 };
  u.pages.set(pageId, [...(u.pages.get(pageId) ?? []), use]);
  const key = \`\${weight} \${style || "normal"}\`;
  u.weights.set(key, (u.weights.get(key) ?? 0) + 1);
  u.texts++;
  uses.set(fontId, u);
};
const pages = penpotUtils.getPages();
let long = 0, copies = 0, rested = Date.now();
// A pause now and then, so a big file does not hit the time limit.
const breathe = async () => {
  if (Date.now() - rested > 300) {
    await sleep(1);
    rested = Date.now();
  }
};
for (const p of pages) {
  const page = penpotUtils.getPageById(p.id);
  if (!page) continue;
  for (const t of penpotUtils.findShapes(s => s.type === "text", page.root)) {
    await breathe();
    if (inCopy(t)) {
      copies++;
      continue;
    }
    if (t.fontId !== "mixed" && t.fontWeight !== "mixed" && t.fontStyle !== "mixed") {
      note(t.fontId, t.fontFamily, p.id, { id: t.id }, t.fontWeight, t.fontStyle);
      continue;
    }
    if (t.characters.length > LONGEST) {
      long++;
      continue;
    }
    let start = 0, last = null;
    for (let i = 0; i <= t.characters.length; i++) {
      const r = i < t.characters.length ? t.getRange(i, i + 1) : null;
      const here = r ? \`\${r.fontId}|\${r.fontWeight}|\${r.fontStyle}|\${r.fontFamily}\` : null;
      if (here !== last) {
        if (last) {
          const [id, weight, style, family] = last.split("|");
          note(id, family, p.id, { id: t.id, start, end: i }, weight, style);
        }
        start = i;
        last = here;
      }
    }
  }
}
const typographies = penpot.library.local.typographies;
for (const y of typographies) note(y.fontId, y.fontFamily, "library", { typography: y.id }, y.fontWeight, y.fontStyle);
if (uses.size === 0) return "No texts in this file.";
const pageName = id => (id === "library" ? "Library typographies" : pages.find(p => p.id === id)?.name ?? id);
if (long) print(\`\${long} long texts with mixed fonts left out.\`);
if (copies) print(\`\${copies} texts in copies of components left out: they follow their main component.\`);

const win = createWindow({ title: "Replace a font", width: 560, height: 600 }, w => {
  const el = (tag, attrs, ...children) => w.createElement(tag, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    .list { flex: 1; overflow: auto; padding: 10px; }
    h3 { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; opacity: .6; margin: 14px 2px 6px; }
    .font { display: grid; grid-template-columns: 18px 1fr; gap: 2px 8px; padding: 6px 2px; border-bottom: 1px solid #8f9da322; cursor: pointer; }
    .font small { grid-column: 2; opacity: .7; }
    .pair { display: grid; grid-template-columns: 1fr 24px 1fr; gap: 8px; align-items: center; margin: 4px 0; }
    input, select { font: inherit; padding: 4px 6px; border: 1px solid #8f9da366; border-radius: 4px; background: transparent; color: inherit; min-width: 0; }
    .target { display: flex; gap: 8px; align-items: center; } .target input { flex: 1; }
    .bottom { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-top: 1px solid #8f9da355; }
    .bottom span { flex: 1; opacity: .8; }
    button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #6911d4; background: #6911d4; color: #fff; cursor: pointer; }
    button:disabled { opacity: .5; cursor: default; }
  \`));
  const list = el("div", { class: "list" });
  const status = el("span");
  const go = el("button", { disabled: true }, "Replace");
  let data = null, from = null, variants = [];
  const pairs = el("div");
  const target = el("input", { list: "all-fonts", placeholder: "New font", "aria-label": "New font" });
  const showPairs = () => {
    pairs.replaceChildren();
    if (!from || !variants.length) return;
    for (const [key, n] of from.weights) {
      const [weight, style] = key.split(" ");
      const pick = el("select", { "aria-label": \`New weight for \${key}\` }, ...variants.map(v => el("option", { value: v.id }, \`\${v.weight} \${v.style}\`)));
      // The nearest weight, in the same style if there is one.
      const best = variants.slice().sort((a, b) => (a.style !== style) - (b.style !== style) || Math.abs(a.weight - weight) - Math.abs(b.weight - weight))[0];
      pick.value = best.id;
      pick.dataset.key = key;
      pairs.append(el("div", { class: "pair" }, el("span", null, \`\${from.name} \${weight} \${style} · \${n}\`), el("span", null, "→"), pick));
    }
    go.disabled = false;
    const onPages = from.pages.filter(n => n !== "Library typographies").length;
    const where = [onPages ? \`on \${onPages} \${onPages === 1 ? "page" : "pages"}\` : "", onPages < from.pages.length ? "in the library" : ""].filter(Boolean).join(" and ");
    status.textContent = \`\${from.texts} \${from.texts === 1 ? "use" : "uses"} \${where}\`;
  };
  target.onchange = () => w.send({ variantsOf: target.value });
  w.onmessage = ({ data: msg }) => {
    if (msg.variants) {
      variants = msg.variants;
      if (!variants.length) status.textContent = \`Penpot has no font called "\${target.value}".\`;
      showPairs();
      return;
    }
    if (msg.done) {
      status.textContent = msg.done;
      go.disabled = true;
      return;
    }
    data = msg;
    list.append(el("datalist", { id: "all-fonts" }, ...data.all.map(n => el("option", { value: n }))));
    list.append(el("h3", null, "Fonts in this file"));
    for (const f of data.fonts) {
      const on = el("input", { type: "radio", name: "from", "aria-label": \`Replace \${f.name}\` });
      const row = el("label", { class: "font" }, on, el("b", null, f.name), el("small", null, \`\${f.texts} \${f.texts === 1 ? "use" : "uses"} · \${f.pages.join(", ")}\`));
      on.onchange = () => { from = f; showPairs(); };
      list.append(row);
    }
    list.append(el("h3", null, "Replace it with"), el("div", { class: "target" }, target), pairs);
    status.textContent = "Pick the font to replace and the new one.";
  };
  go.onclick = () => w.send({ replace: { from: from.id, to: target.value, pairs: [...pairs.querySelectorAll("select")].map(s => [s.dataset.key, s.value]) } });
  w.document.body.append(list, el("div", { class: "bottom" }, status, go));
});
win.send({
  all: [...new Set(fonts.all.map(f => f.name))].sort((a, b) => a.localeCompare(b)),
  fonts: [...uses.values()].sort((a, b) => b.texts - a.texts).map(u => ({ id: u.id, name: u.name, texts: u.texts, pages: [...u.pages.keys()].map(pageName), weights: [...u.weights] })),
});
win.onmessage = async ({ data }) => {
  if (data.variantsOf !== undefined) {
    const f = fonts.all.find(x => x.name === data.variantsOf);
    win.send({ variants: f ? f.variants.map(v => ({ id: v.fontVariantId, weight: Number(v.fontWeight), style: v.fontStyle })) : [] });
    return;
  }
  if (!data.replace) return;
  const target = fonts.all.find(x => x.name === data.replace.to);
  const source = uses.get(data.replace.from);
  if (!target || !source) return;
  const variantFor = new Map(data.replace.pairs.map(([key, id]) => [key, target.variants.find(v => v.fontVariantId === id)]));
  const keyOf = (weight, style) => \`\${weight} \${style || "normal"}\`;
  const back = penpot.currentPage;
  let texts = 0, runs = 0, typos = 0;
  // Penpot sets a text again in the new font once the font has loaded, and
  // only on the open page: leave a page before that and its texts keep
  // showing the old font. So wait on each page until the texts have changed
  // size (a fixed-size text cannot tell, so a short while for those), and
  // do the page you are on last.
  const settle = async sized => {
    const until = Date.now() + (sized.length ? 8000 : 1500);
    await sleep(300);
    while (Date.now() < until && sized.some(([t, w, h]) => t.width === w && t.height === h)) await sleep(150);
  };
  const order = [...source.pages].sort(([a], [b]) => (a === back.id) - (b === back.id));
  for (const [pageId, list] of order) {
    if (pageId === "library") {
      for (const u of list) {
        const y = typographies.find(x => x.id === u.typography);
        if (!y) continue;
        y.setFont(target, variantFor.get(keyOf(y.fontWeight, y.fontStyle)));
        typos++;
      }
      continue;
    }
    // Penpot changes the open page only.
    const page = penpotUtils.getPageById(pageId);
    if (penpot.currentPage.id !== pageId) {
      await penpot.openPage(page);
      for (let i = 0; i < 40 && penpot.currentPage.id !== pageId; i++) await sleep(100);
    }
    print(\`\${page.name}…\`);
    const changed = new Map();
    for (const u of list) {
      await breathe();
      const t = penpot.currentPage.getShapeById(u.id);
      if (!t) continue;
      if (!changed.has(t.id)) changed.set(t.id, [t, t.width, t.height]);
      if (u.start === undefined) {
        target.applyToText(t, variantFor.get(keyOf(t.fontWeight, t.fontStyle)));
        texts++;
      } else {
        const range = t.getRange(u.start, u.end);
        target.applyToRange(range, variantFor.get(keyOf(range.fontWeight, range.fontStyle)));
        runs++;
      }
    }
    await settle([...changed.values()].filter(([t]) => t.growType !== "fixed"));
  }
  if (penpot.currentPage.id !== back.id) await penpot.openPage(back);
  const count = (n, one, more) => \`\${n} \${n === 1 ? one : more}\`;
  const done = \`\${source.name} → \${target.name}: \${count(texts, "text", "texts")}\${runs ? \`, \${count(runs, "run", "runs")} in mixed texts\` : ""}\${typos ? \`, \${count(typos, "typography", "typographies")}\` : ""}.\`;
  print(done);
  win.send({ done });
};
await win;
return \`\${uses.size} \${uses.size === 1 ? "font" : "fonts"} in this file\`;
`;

const commentReport = `// Writes the comments of this page down as a report, for tickets or a
// review: each thread with its number, its board, who wrote what and when,
// and a picture of the spot (the board around the pin, the pin marked).
// You get a zip: report.md with its pictures in images/, and report.html
// with everything in one file to open or send. On Penpot 2.20 and later
// each thread links to its board in Penpot.
const RESOLVED = param("Resolved threads too", false);
const AROUND = param("Picture of the area around the pin (px)", 480, { min: 160, max: 2000, step: 20 });

const page = penpot.currentPage;
const threads = (await page.findCommentThreads({ onlyYours: false, showResolved: RESOLVED })).sort((a, b) => a.seqNumber - b.seqNumber);
if (threads.length === 0) return RESOLVED ? "No comments on this page." : "No open comments on this page.";

// The board each pin is in: the thread's own, else the top board under it.
// A pin outside every board names the page's root, which is no board here.
const boards = page.root.children.filter(s => s.type === "board");
const boardAt = p => boards.find(b => p.x >= b.x && p.y >= b.y && p.x <= b.x + b.width && p.y <= b.y + b.height) ?? null;
const boardOf = t => (t.board && t.board.id !== page.root.id ? t.board : boardAt(t.position));
// A link into this file, to a page or a board on it: Penpot 2.20 and later
// know their own address (penpot.location); older ones give no link.
const linkTo = (pageId, boardId) => {
  const href = penpot.location?.href;
  const q = href ? href.lastIndexOf("?") : -1;
  if (q < 0) return null;
  const keep = href.slice(q + 1).split("&").filter(p => p && !/^(page-id|board-id)=/.test(p));
  return \`\${href.slice(0, q + 1)}\${[...keep, \`page-id=\${pageId}\`, ...(boardId ? [\`board-id=\${boardId}\`] : [])].join("&")}\`;
};
const pictures = new Map();
const pictureOf = async board => {
  if (!pictures.has(board.id)) {
    const scale = Math.min(2, 3000 / Math.max(board.width, board.height));
    let png;
    for (let tries = 0; !png; tries++) {
      try {
        png = await board.export({ type: "png", scale });
      } catch (e) {
        if (tries >= 4) throw e;
        await sleep(1500);
      }
    }
    pictures.set(board.id, { png, scale });
  }
  return pictures.get(board.id);
};

// A worker cuts the area around each pin and marks it.
const w = createWorker(w => {
  w.onrequest = async ({ data: o }) => {
    const bitmap = await createImageBitmap(new Blob([o.png], { type: "image/png" }));
    const size = Math.min(o.around * o.scale, bitmap.width, bitmap.height);
    const px = o.x * o.scale, py = o.y * o.scale;
    const sx = Math.max(0, Math.min(bitmap.width - size, px - size / 2)), sy = Math.max(0, Math.min(bitmap.height - size, py - size / 2));
    const out = Math.round(Math.min(size, 960));
    const c = new OffscreenCanvas(out, out), g = c.getContext("2d");
    g.drawImage(bitmap, sx, sy, size, size, 0, 0, out, out);
    // The pin: a dot on the spot and the number beside it, up and to the
    // right (or wherever it fits), so what it points at stays visible.
    const k = out / size, mx = (px - sx) * k, my = (py - sy) * k, r = Math.max(14, Math.round(out / 36));
    const dx = mx + 2.4 * r < out ? 1 : -1, dy = my - 2.4 * r > 0 ? -1 : 1;
    const cx = mx + dx * 1.5 * r, cy = my + dy * 1.5 * r;
    g.shadowColor = "rgba(0, 0, 0, 0.4)";
    g.shadowBlur = r / 2;
    g.strokeStyle = "#6911d4";
    g.lineWidth = Math.max(2, r / 7);
    g.beginPath();
    g.moveTo(mx, my);
    g.lineTo(cx, cy);
    g.stroke();
    g.fillStyle = "#6911d4";
    g.beginPath();
    g.arc(mx, my, r / 4, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();
    g.shadowColor = "transparent";
    g.strokeStyle = "#ffffff";
    g.lineWidth = Math.max(2, r / 6);
    g.stroke();
    g.fillStyle = "#ffffff";
    g.font = \`bold \${Math.round(r * 0.95)}px system-ui, sans-serif\`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(String(o.number), cx, cy + 1);
    const bytes = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { bytes, base64: btoa(binary) };
  };
});

const pad = n => String(n).padStart(2, "0");
const when = d => {
  const t = d instanceof Date ? d : new Date(d);
  return \`\${t.getFullYear()}-\${pad(t.getMonth() + 1)}-\${pad(t.getDate())} \${pad(t.getHours())}:\${pad(t.getMinutes())}\`;
};
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const files = {};
const md = [], html = [];
let open = 0;
for (const t of threads) {
  print(\`#\${t.seqNumber}…\`);
  const comments = await t.findComments();
  const board = boardOf(t);
  if (!t.resolved) open++;
  const state = t.resolved ? "resolved" : "open";
  const link = linkTo(page.id, board?.id);
  md.push(\`## #\${t.seqNumber} · \${board?.name ?? "on the page"} · \${state}\\n\`);
  if (link) md.push(\`[Open in Penpot](\${link})\\n\`);
  html.push(\`<section><h2>#\${t.seqNumber} <small>\${esc(board?.name ?? "on the page")} · \${state}</small></h2>\`);
  if (link) html.push(\`<p><a href="\${esc(link)}">Open in Penpot</a></p>\`);
  if (board) {
    const pic = await pictureOf(board);
    const cut = await w.request({ png: pic.png, scale: pic.scale, x: t.position.x - board.x, y: t.position.y - board.y, around: AROUND, number: t.seqNumber });
    files[\`images/comment-\${t.seqNumber}.png\`] = cut.bytes;
    md.push(\`![#\${t.seqNumber}](images/comment-\${t.seqNumber}.png)\\n\`);
    html.push(\`<img src="data:image/png;base64,\${cut.base64}" alt="#\${t.seqNumber}">\`);
  }
  for (const c of comments) {
    md.push(\`**\${c.user?.name ?? "?"}** · \${when(c.date)}\\n\\n\${c.content.split("\\n").map(l => \`> \${l}\`).join("\\n")}\\n\`);
    html.push(\`<p class="who"><b>\${esc(c.user?.name ?? "?")}</b> · \${when(c.date)}</p><blockquote>\${esc(c.content).replace(/\\n/g, "<br>")}</blockquote>\`);
  }
  html.push("</section>");
}
w.terminate();
const title = \`Comments · \${page.name}\`;
const summary = \`\${open} open\${RESOLVED ? \`, \${threads.length - open} resolved\` : ""} · \${when(new Date())}\`;
files["report.md"] = \`# \${title}\\n\\n\${summary}\\n\\n\${md.join("\\n")}\`;
files["report.html"] = \`<!doctype html>\\n<meta charset="utf-8">\\n<title>\${esc(title)}</title>\\n<style>
  body { font: 15px/1.5 system-ui, sans-serif; color: #212529; max-width: 760px; margin: 2rem auto; padding: 0 1rem; }
  section { border-top: 1px solid #dee2e6; padding: 1rem 0 1.5rem; }
  h2 { font-size: 18px; margin: 0 0 .6rem; } h2 small { font-weight: 400; color: #868e96; }
  img { width: 480px; max-width: 100%; border: 1px solid #dee2e6; border-radius: 8px; }
  .who { margin: .8rem 0 .2rem; color: #495057; } blockquote { margin: 0; padding-left: .8rem; border-left: 3px solid #ced4da; }
</style>\\n<h1>\${esc(title)}</h1>\\n<p>\${esc(summary)}</p>\\n\${html.join("\\n")}\\n\`;
download(\`\${title.replace(/[\\\\/:*?"<>|]+/g, "-")}.zip\`, files);
return \`\${threads.length} \${threads.length === 1 ? "thread" : "threads"} in the report (\${summary})\`;
`;

const openFile = `// Finds a file in all your teams and opens it, from the dashboard or from
// another file: type part of its name (or its project's, or its team's)
// and pick it; Enter opens the first one. The console stays open while
// Penpot opens the file. This needs Penpot 2.20 or later, where Script
// Console runs as a global plugin and scripts get penpotMgmt (teams,
// projects and files).
if (!penpotMgmt) return "This needs penpotMgmt: Penpot 2.20 or later, with Script Console as a global plugin. For now Penpot allows that only for plugins installed from localhost or penpot.app, so install it from a local copy (see the README) for this.";

// Every team, when Penpot lets the plugin list them (manage:teams); else
// the team you are in.
let teams;
try {
  teams = await penpotMgmt.listTeams();
} catch {
  teams = null;
}
const groups = teams ? await Promise.all(teams.map(async t => [t.name, await t.listProjects()])) : [["", await penpotMgmt.listProjects()]];
const files = [];
for (const [team, projects] of groups) {
  for (const project of projects) {
    for (const f of await project.listFiles()) {
      files.push({ id: f.id, teamId: f.teamId, name: f.name, project: project.name, team, modified: f.modifiedAt, shared: f.shared });
    }
  }
}
if (files.length === 0) return "No files found.";
files.sort((a, b) => String(b.modified).localeCompare(String(a.modified)));
print(\`\${files.length} files in \${groups.reduce((n, [, p]) => n + p.length, 0)} projects\`);

const win = createWindow({ title: "Open a file", width: 520, height: 560 }, w => {
  const el = (tag, attrs, ...children) => w.createElement(tag, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    input { font: inherit; margin: 10px; padding: 8px 10px; border: 1px solid #8f9da366; border-radius: 6px; background: transparent; color: inherit; }
    ul { flex: 1; overflow: auto; margin: 0; padding: 0 6px 10px; list-style: none; }
    li { display: grid; grid-template-columns: 1fr auto; gap: 2px 10px; padding: 7px 8px; border-radius: 6px; cursor: pointer; }
    li:hover, li.first { background: #8f9da322; }
    li.here b::after { content: " · open now"; font-weight: 400; opacity: .6; }
    li small { opacity: .65; } li time { opacity: .65; font-size: 12px; }
    .status { padding: 8px 12px; border-top: 1px solid #8f9da355; opacity: .8; }
  \`));
  const search = el("input", { type: "search", placeholder: "Name of a file, project or team", "aria-label": "Find a file" });
  const list = el("ul");
  const status = el("div", { class: "status" });
  let files = [], here = null;
  const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
  const show = () => {
    const words = search.value.toLowerCase().split(/\\s+/).filter(Boolean);
    const hits = files.filter(f => words.every(word => \`\${f.name} \${f.project} \${f.team}\`.toLowerCase().includes(word)));
    list.replaceChildren(...hits.slice(0, 200).map((f, i) => {
      const date = new Date(f.modified);
      return el("li", { class: [i === 0 ? "first" : "", f.id === here ? "here" : ""].join(" "), onclick: () => open(f) },
        el("b", null, f.name), el("time", null, isNaN(date) ? "" : when.format(date)),
        el("small", null, [f.team, f.project].filter(Boolean).join(" / ") + (f.shared ? " · library" : "")));
    }));
    status.textContent = \`\${hits.length} of \${files.length} files\`;
    return hits;
  };
  const open = f => {
    status.textContent = \`Opening \${f.name}…\`;
    w.send({ open: f.id });
  };
  search.oninput = show;
  search.onkeydown = e => {
    if (e.key === "Enter") {
      const first = show()[0];
      if (first) open(first);
    }
  };
  w.onmessage = ({ data }) => {
    if (data.files) files = data.files;
    if ("here" in data) here = data.here;
    if (data.say) status.textContent = data.say;
    else show();
  };
  w.document.body.append(search, list, status);
  search.focus();
});
win.send({ files, here: penpotMgmt.workspace.fileId });
win.onmessage = async ({ data }) => {
  const f = files.find(x => x.id === data.open);
  if (!f) return;
  try {
    // Resolves once the file and its page are ready.
    await penpotMgmt.openFile(f.id, { teamId: f.teamId });
    win.send({ here: f.id });
    win.send({ say: \`Opened \${f.name}.\` });
  } catch (e) {
    win.send({ say: \`Could not open \${f.name}: \${e.message}\` });
  }
};
await win;
return \`\${files.length} files\`;
`;

const everyFile = `// Goes through every file of a project: opens each one, does something in
// it and collects the answers in a table; at the end you are back in the
// file you started in. Out of the box it counts the layers, lists the fonts
// or finds a text; write your own work into \`inEachFile\` below (and if it
// changes the files, it waits for each one to be saved before going on).
// This needs Penpot 2.20 or later, where Script Console runs as a global
// plugin and scripts get penpotMgmt (teams, projects and files).
const PROJECT = param("Project (empty: the one of the open file)", "");
const TASK = param("In each file", "Count the layers", { choices: ["Count the layers", "List the fonts", "Find a text"] });
const FIND = param("Text to find", "");

if (!penpotMgmt) return "This needs penpotMgmt: Penpot 2.20 or later, with Script Console as a global plugin. For now Penpot allows that only for plugins installed from localhost or penpot.app, so install it from a local copy (see the README) for this.";
const start = { fileId: penpotMgmt.workspace.fileId, teamId: penpotMgmt.workspace.teamId };

// The project: by its name, else the one of the open file.
const projects = await penpotMgmt.listProjects();
let project = null;
if (PROJECT.trim()) project = projects.find(p => p.name.toLowerCase() === PROJECT.trim().toLowerCase()) ?? null;
else if (start.fileId) {
  const open = await penpotMgmt.getFile(start.fileId);
  project = projects.find(p => p.id === open.projectId) ?? null;
}
if (!project) return PROJECT.trim() ? \`No project "\${PROJECT}" in this team. There are: \${projects.map(p => p.name).join(", ")}.\` : "Open a file of the project, or give the project's name.";
if (TASK === "Find a text" && !FIND.trim()) return "Say which text to find.";

// The work in each file, on the open file (penpot.currentFile). Return
// what goes into the table: an object becomes columns.
async function inEachFile() {
  const pages = penpotUtils.getPages().map(p => penpotUtils.getPageById(p.id)).filter(Boolean);
  const layers = pages.flatMap(p => penpotUtils.findShapes(() => true, p.root));
  const texts = layers.filter(s => s.type === "text");
  if (TASK === "List the fonts") {
    const fonts = new Set(texts.map(t => (t.fontId === "mixed" ? "mixed" : penpot.fonts.findById(t.fontId)?.name ?? t.fontFamily)));
    return { fonts: [...fonts].sort().join(", ") };
  }
  if (TASK === "Find a text") {
    const needle = FIND.trim().toLowerCase();
    const hits = pages.flatMap(p => penpotUtils.findShapes(s => s.type === "text" && s.characters.toLowerCase().includes(needle), p.root).map(s => \`\${p.name} › \${s.name}\`));
    return { found: hits.length, where: hits.slice(0, 5).join("; ") + (hits.length > 5 ? " …" : "") };
  }
  return {
    pages: pages.length,
    boards: layers.filter(s => s.type === "board").length,
    layers: layers.length,
    texts: texts.length,
    components: penpot.library.local.components.length,
  };
}

const files = await project.listFiles();
print(\`\${project.name}: \${files.length} \${files.length === 1 ? "file" : "files"}\`);
const rows = [];
for (const [i, f] of files.entries()) {
  print(\`\${i + 1}/\${files.length} · \${f.name}…\`);
  try {
    // Resolves once the file and its page are ready.
    if (penpotMgmt.workspace.fileId !== f.id) await penpotMgmt.openFile(f.id, { teamId: f.teamId });
    rows.push({ file: f.name, ...(await inEachFile()) });
    // When inEachFile changed something: saved before the next file opens.
    await penpot.waitForSave?.();
  } catch (e) {
    rows.push({ file: f.name, error: e.message });
  }
}
if (start.fileId && penpotMgmt.workspace.fileId !== start.fileId) await penpotMgmt.openFile(start.fileId, { teamId: start.teamId });
console.table(rows);
return rows;
`;

const searchFiles = `// Searches every file of a project: texts, layer names, components, or a
// colour (#3d5afe) in fills and strokes. Each file opens in turn; at the end
// you are back where you started, with what it found in a window. Click a
// find to open its file and page and select it; Copy gives the list as
// Markdown (with links into Penpot where it knows its address). This needs
// Penpot 2.20 or later, where Script Console runs as a global plugin and
// scripts get penpotMgmt (teams, projects and files).
const FIND = param("Find", "");
const PROJECT = param("Project (empty: the one of the open file)", "");
const IN = param("Look in", "Everything", { choices: ["Everything", "Texts", "Layer names", "Components", "Colours"] });

if (!penpotMgmt) return "This needs penpotMgmt: Penpot 2.20 or later, with Script Console as a global plugin. For now Penpot allows that only for plugins installed from localhost or penpot.app, so install it from a local copy (see the README) for this.";
const query = FIND.trim();
if (!query) return "Say what to find: Find, in the settings above.";
const hexMatch = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(query);
const hex = hexMatch ? \`#\${hexMatch[1].length === 3 ? [...hexMatch[1]].map(c => c + c).join("") : hexMatch[1]}\`.toLowerCase() : null;
const look = new Set(IN !== "Everything" ? [IN] : hex ? ["Colours", "Texts"] : ["Texts", "Layer names", "Components"]);
if (look.has("Colours") && !hex) return \`"\${query}" is no colour: write it as #3d5afe.\`;
const needle = query.toLowerCase();

// The project: by its name, else the one of the open file.
const start = { fileId: penpotMgmt.workspace.fileId, teamId: penpotMgmt.workspace.teamId };
const projects = await penpotMgmt.listProjects();
let project = null;
if (PROJECT.trim()) project = projects.find(p => p.name.toLowerCase() === PROJECT.trim().toLowerCase()) ?? null;
else if (start.fileId) {
  const open = await penpotMgmt.getFile(start.fileId);
  project = projects.find(p => p.id === open.projectId) ?? null;
}
if (!project) return PROJECT.trim() ? \`No project "\${PROJECT}" in this team. There are: \${projects.map(p => p.name).join(", ")}.\` : "Open a file of the project, or give the project's name.";

// A link to a board in a file: Penpot 2.20 and later know their address.
const linkTo = (fileId, pageId, boardId) => {
  const href = penpot.location?.href;
  const q = href ? href.lastIndexOf("?") : -1;
  if (q < 0) return null;
  const keep = href.slice(q + 1).split("&").filter(p => p && !/^(file-id|page-id|board-id)=/.test(p));
  return \`\${href.slice(0, q + 1)}\${[...keep, \`file-id=\${fileId}\`, \`page-id=\${pageId}\`, ...(boardId ? [\`board-id=\${boardId}\`] : [])].join("&")}\`;
};
let rested = Date.now();
const breathe = async () => {
  if (Date.now() - rested > 300) {
    await sleep(1);
    rested = Date.now();
  }
};
const MAX = 300;
const componentOf = s => {
  try {
    const main = s.isComponentMainInstance?.();
    const copy = !main && s.isComponentCopyInstance?.() && s.componentHead?.()?.id === s.id;
    return main || copy ? { name: s.component()?.name ?? s.name, main } : null;
  } catch {
    return null;
  }
};
const colourOf = c => (typeof c === "string" ? c.toLowerCase() : null);

// What one file has: a find per layer, with what matched.
async function searchHere(file) {
  const found = [];
  for (const p of penpotUtils.getPages()) {
    const page = penpotUtils.getPageById(p.id);
    if (!page) continue;
    for (const s of penpotUtils.findShapes(() => true, page.root)) {
      await breathe();
      const what = [];
      if (look.has("Texts") && s.type === "text" && s.characters.toLowerCase().includes(hex ?? needle)) {
        const at = s.characters.toLowerCase().indexOf(hex ?? needle);
        const from = Math.max(0, at - 30), to = at + query.length + 30;
        what.push(\`text: \${from > 0 ? "…" : ""}\${s.characters.slice(from, to).replace(/\\s+/g, " ")}\${to < s.characters.length ? "…" : ""}\`);
      }
      if (look.has("Layer names") && s.name.toLowerCase().includes(needle)) what.push("name");
      if (look.has("Components")) {
        const c = componentOf(s);
        if (c && c.name.toLowerCase().includes(needle)) what.push(c.main ? \`main component \${c.name}\` : \`copy of \${c.name}\`);
      }
      if (look.has("Colours")) {
        if ((s.fills ?? []).some(f => colourOf(f.fillColor) === hex)) what.push("fill");
        if ((s.strokes ?? []).some(f => colourOf(f.strokeColor) === hex)) what.push("stroke");
      }
      if (what.length === 0) continue;
      let top = s;
      while (top.parent && top.parent.id !== page.root.id) top = top.parent;
      const board = top.type === "board" ? top : null;
      found.push({ fileId: file.id, teamId: file.teamId, file: file.name, pageId: page.id, page: page.name, id: s.id, name: s.name, type: s.type, what: what.join(" · "), board: board?.name ?? null, link: linkTo(file.id, page.id, board?.id) });
      if (found.length >= MAX) return found;
    }
  }
  return found;
}

const files = await project.listFiles();
const hits = [];
for (const [i, f] of files.entries()) {
  print(\`\${i + 1}/\${files.length} · \${f.name}…\`);
  try {
    if (penpotMgmt.workspace.fileId !== f.id) await penpotMgmt.openFile(f.id, { teamId: f.teamId });
    const found = await searchHere(f);
    hits.push(...found);
    if (found.length) print(\`  \${found.length}\${found.length >= MAX ? "+" : ""} found\`);
  } catch (e) {
    print(\`  could not search it: \${e.message}\`);
  }
}
if (start.fileId && penpotMgmt.workspace.fileId !== start.fileId) await penpotMgmt.openFile(start.fileId, { teamId: start.teamId });
if (hits.length === 0) return \`"\${query}" is in none of the \${files.length} files of \${project.name}.\`;

const markdown = () => {
  const out = [\`# "\${query}" in \${project.name}\`, ""];
  for (const file of [...new Set(hits.map(h => h.file))]) {
    out.push(\`## \${file}\`, "");
    for (const h of hits.filter(x => x.file === file)) out.push(\`- \${h.link ? \`[\${h.name}](\${h.link})\` : h.name} (\${h.page}\${h.board && h.board !== h.name ? \` › \${h.board}\` : ""}): \${h.what}\`);
    out.push("");
  }
  return out.join("\\n");
};

const win = createWindow({ title: \`"\${query}" · \${hits.length} found\`, width: 560, height: 600 }, w => {
  const el = (tag, attrs, ...children) => w.createElement(tag, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    .list { flex: 1; overflow: auto; padding: 4px 8px 10px; }
    h3 { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; opacity: .6; margin: 14px 4px 4px; }
    .row { display: grid; grid-template-columns: 1fr auto; gap: 2px 10px; padding: 6px 8px; border-radius: 6px; cursor: pointer; }
    .row:hover { background: #8f9da322; }
    .row small { grid-column: 1 / -1; opacity: .7; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .row span { opacity: .6; font-size: 12px; }
    .bottom { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-top: 1px solid #8f9da355; }
    .bottom span { flex: 1; opacity: .8; }
    button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #6911d4; background: #6911d4; color: #fff; cursor: pointer; }
  \`));
  const list = el("div", { class: "list" });
  const status = el("span");
  w.onmessage = ({ data }) => {
    if (data.say) return (status.textContent = data.say);
    for (const file of [...new Set(data.hits.map(h => h.file))]) {
      list.append(el("h3", null, file));
      for (const [i, h] of data.hits.entries()) {
        if (h.file !== file) continue;
        list.append(el("div", { class: "row", title: "Open its file and page, and select it", onclick: () => { status.textContent = \`Opening \${h.name}…\`; w.send({ go: i }); } },
          el("b", null, h.name), el("span", null, [h.page, h.board && h.board !== h.name ? h.board : ""].filter(Boolean).join(" › ")),
          el("small", null, h.what)));
      }
    }
    status.textContent = \`\${data.hits.length} found in \${data.files} of \${data.total} files. Click one to go there.\`;
  };
  w.document.body.append(list, el("div", { class: "bottom" }, status, el("button", { onclick: () => w.send({ copy: true }) }, "Copy as Markdown")));
});
win.send({ hits, files: new Set(hits.map(h => h.fileId)).size, total: files.length });
win.onmessage = async ({ data }) => {
  if (data.copy) {
    copy(markdown());
    return win.send({ say: "Copied as Markdown." });
  }
  const h = hits[data.go];
  if (!h) return;
  try {
    if (penpotMgmt.workspace.fileId !== h.fileId) await penpotMgmt.openFile(h.fileId, { teamId: h.teamId });
    if (penpot.currentPage.id !== h.pageId) {
      await penpot.openPage(penpotUtils.getPageById(h.pageId));
      for (let i = 0; i < 40 && penpot.currentPage.id !== h.pageId; i++) await sleep(100);
    }
    const shape = penpot.currentPage.getShapeById(h.id);
    if (!shape) return win.send({ say: \`\${h.name} is not there any more.\` });
    penpot.selection = [shape];
    penpot.viewport.zoomIntoView([shape]);
    win.send({ say: \`\${h.file} › \${h.page} › \${h.name}\` });
  } catch (e) {
    win.send({ say: \`Could not go there: \${e.message}\` });
  }
};
await win;
return \`\${hits.length} found for "\${query}" in \${project.name}\`;
`;

const projectTemplate = `// Sets up a new project from an outline: its files, each with its pages
// (and a cover board if you like), and a library file, shared with the
// team, that starts with colours and type styles and is connected to the
// other files. One line a file: "Screens: Cover, Onboarding, Home"; a *
// after the name makes it the library. At the end you are back in the
// file you started in. This needs Penpot 2.20 or later, where Script
// Console runs as a global plugin and scripts get penpotMgmt.
if (!penpotMgmt) return "This needs penpotMgmt: Penpot 2.20 or later, with Script Console as a global plugin. For now Penpot allows that only for plugins installed from localhost or penpot.app, so install it from a local copy (see the README) for this.";

const OUTLINE = \`Design system*: Cover, Foundations, Components, Patterns
Screens: Cover, Onboarding, Home, Settings
Prototype: Cover, Flows
Handoff: Cover, Specs\`;

let teams = [];
try {
  teams = await penpotMgmt.listTeams();
} catch {
  return "Penpot did not list your teams: Script Console needs its manage:teams permission for this.";
}
const start = { fileId: penpotMgmt.workspace.fileId, teamId: penpotMgmt.workspace.teamId };
// This file's colours and type styles, for a library that starts with them.
const here = penpot.library.local;
const own = start.fileId
  ? {
      colours: here.colors.filter(c => c.color).map(c => ({ name: c.name, path: c.path, color: c.color, opacity: c.opacity ?? 1 })),
      typographies: here.typographies.map(t => ({ name: t.name, path: t.path, fontId: t.fontId, fontVariantId: t.fontVariantId, fontSize: t.fontSize, fontWeight: t.fontWeight, lineHeight: t.lineHeight, letterSpacing: t.letterSpacing, textTransform: t.textTransform })),
    }
  : { colours: [], typographies: [] };

// A small set to start with.
const BASIC = {
  colours: [
    ["Brand", "Primary", "#3d5afe"], ["Brand", "Secondary", "#f59f00"],
    ["Neutral", "0", "#ffffff"], ["Neutral", "100", "#f1f3f5"], ["Neutral", "500", "#868e96"], ["Neutral", "900", "#212529"],
    ["Feedback", "Success", "#2f9e44"], ["Feedback", "Error", "#e03131"],
  ].map(([path, name, color]) => ({ name, path, color, opacity: 1 })),
  typographies: [
    ["Display", "48", "700", "1.1"], ["Heading", "32", "700", "1.2"], ["Title", "20", "600", "1.3"], ["Body", "16", "400", "1.5"], ["Small", "13", "400", "1.4"],
  ].map(([name, fontSize, fontWeight, lineHeight]) => ({ name, path: "", fontId: "sourcesanspro", fontSize, fontWeight, lineHeight })),
};

// The plugin API does not say which teams let you make projects (a viewer
// cannot): the project is made first, so a refusal leaves nothing half
// done, and the window then marks that team and switches to your own.
// "Name*: page, page" → { name, pages, library }
const parse = text => text.split("\\n").map(l => l.trim()).filter(Boolean).map(line => {
  const at = line.indexOf(":");
  const head = (at < 0 ? line : line.slice(0, at)).trim();
  const pages = at < 0 ? [] : line.slice(at + 1).split(",").map(p => p.trim()).filter(Boolean);
  return { name: head.replace(/\\*$/, "").trim(), library: head.endsWith("*"), pages: pages.length ? pages : ["Page 1"] };
}).filter(f => f.name);

const saved = async () => {
  if (!penpot.waitForSave) return sleep(3500); // an older Penpot cannot tell: give it time
  try {
    await penpot.waitForSave();
  } catch (e) {
    print(\`  not saved: \${e.message}\`);
  }
};

// A cover on the first page: the file's name, the project, the date.
function cover(file, project) {
  const W = 1440, H = 900;
  const board = Board({ name: "Cover", x: 0, y: 0, width: W, height: H, fills: [fill("#14161a")] });
  const text = (chars, y, size, weight, colour, name) => {
    const t = Text(chars, { name, x: 120, y, fontSize: String(size), fontWeight: weight });
    t.fills = [fill(colour)];
    board.appendChild(t);
    return t;
  };
  text(project.toUpperCase(), 120, 22, "600", "#8f9dff", "project");
  text(file.name, 170, 96, "700", "#ffffff", "title");
  text(file.pages.slice(1).join(" · ") || " ", 320, 26, "400", "#aab2bd", "pages");
  // The status: a board whose flex layout keeps its text in the middle,
  // also when "Draft" becomes "In review".
  const pill = Board({ name: "status", x: 120, y: H - 170, width: 120, height: 40, fills: [fill("#f59f00")] });
  pill.borderRadius = 20;
  board.appendChild(pill);
  const flex = pill.addFlexLayout();
  flex.dir = "row";
  flex.alignItems = "center";
  flex.justifyContent = "center";
  flex.horizontalPadding = 20;
  const status = Text("Draft", { name: "status text", x: 0, y: 0, fontSize: "18", fontWeight: "700" });
  status.fills = [fill("#14161a")];
  pill.appendChild(status);
  text(new Intl.DateTimeFormat(undefined, { dateStyle: "long" }).format(new Date()), H - 162, 18, "400", "#aab2bd", "date").x = 270;
}

// The library's first colours and type styles, in the file that is open
// now: objects from the file before (penpot.library.local too) do not work
// after another file opened.
function fillLibrary(set) {
  const local = penpot.library.local;
  for (const c of set.colours) {
    const colour = local.createColor();
    colour.name = c.name;
    if (c.path) colour.path = c.path;
    colour.color = c.color;
    colour.opacity = c.opacity;
  }
  for (const t of set.typographies) {
    const typography = local.createTypography();
    typography.name = t.name;
    if (t.path) typography.path = t.path;
    const font = penpot.fonts.findById(t.fontId);
    if (font) typography.setFont(font, font.variants.find(v => v.fontVariantId === t.fontVariantId) ?? font.variants.find(v => v.fontWeight === String(t.fontWeight) && v.fontStyle === "normal"));
    typography.fontSize = String(t.fontSize);
    typography.fontWeight = String(t.fontWeight);
    typography.lineHeight = String(t.lineHeight);
    if (t.letterSpacing) typography.letterSpacing = String(t.letterSpacing);
    if (t.textTransform && t.textTransform !== "none") typography.textTransform = t.textTransform;
  }
}

async function build(o, say) {
  const team = teams.find(t => t.id === o.teamId) ?? teams.find(t => t.id === start.teamId) ?? teams[0];
  const files = parse(o.outline);
  if (!o.name.trim() || files.length === 0) throw new Error("give the project a name and at least one file.");
  if (files.filter(f => f.library).length > 1) throw new Error("only one file can be the library (one *).");
  // The library first: the other files connect to it as they are made.
  const order = [...files.filter(f => f.library), ...files.filter(f => !f.library)];
  let project;
  try {
    project = await team.createProject({ name: o.name.trim() });
  } catch (e) {
    // Penpot answers "not found" when you may only look at that team.
    print(\`Penpot refused the project in \${team.name}: \${e.message}\`);
    throw Object.assign(new Error(\`You can only view \${team.name}, so no project could be made there. Pick a team where you are an editor, admin or owner: your own team is picked now.\`), { refusedTeam: team.id });
  }
  say(\`\${project.name} in \${team.name}…\`);
  let library = null;
  const made = [];
  for (const spec of order) {
    say(\`\${spec.name}…\`);
    const file = await project.createFile({ name: spec.name });
    await penpotMgmt.openFile(file.id, { teamId: file.teamId });
    // A new file has one page: it becomes the first.
    penpot.currentPage.name = spec.pages[0];
    if (o.cover) cover(spec, project.name);
    for (const name of spec.pages.slice(1)) penpot.createPage().name = name;
    if (spec.library && o.start !== "Nothing") fillLibrary(o.start === "This file's colours and type styles" ? own : BASIC);
    if (library) await penpot.library.connectLibrary(library.id);
    await saved();
    if (spec.library) {
      // Shared with the team, so the other files can connect to it.
      file.shared = true;
      for (let i = 0; i < 50 && !(await penpotMgmt.getFile(file.id)).shared; i++) await sleep(200);
      library = file;
    }
    made.push(spec.name);
  }
  if (start.fileId) await penpotMgmt.openFile(start.fileId, { teamId: start.teamId });
  const done = \`\${project.name}: \${made.length} \${made.length === 1 ? "file" : "files"} (\${made.join(", ")})\${library ? \`; \${library.name} is the team's library, connected to the others\` : ""}.\`;
  print(done);
  say(done, true);
}

const win = createWindow({ title: "New project from an outline", width: 520, height: 560 }, w => {
  const el = (tag, attrs, ...children) => w.createElement(tag, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    form { flex: 1; overflow: auto; display: grid; gap: 12px; padding: 14px; align-content: start; }
    label { display: grid; gap: 4px; font-size: 12px; opacity: .85; }
    label.check { display: flex; align-items: center; gap: 8px; }
    input, select, textarea { font: inherit; font-size: 13px; padding: 6px 8px; border: 1px solid #8f9da366; border-radius: 6px; background: transparent; color: inherit; }
    textarea { min-height: 130px; font-family: ui-monospace, Menlo, monospace; font-size: 12px; line-height: 1.5; resize: vertical; }
    small { opacity: .65; }
    .bottom { display: flex; gap: 8px; align-items: center; padding: 10px 14px; border-top: 1px solid #8f9da355; }
    .bottom span { flex: 1; opacity: .85; }
    button { font: inherit; padding: 6px 14px; border-radius: 6px; border: 1px solid #6911d4; background: #6911d4; color: #fff; cursor: pointer; }
    button:disabled { opacity: .5; cursor: default; }
  \`));
  const name = el("input", { value: "New product", "aria-label": "Project name" });
  const team = el("select", { "aria-label": "Team" });
  const outline = el("textarea", { "aria-label": "Files and pages", spellcheck: "false" });
  const start = el("select", { "aria-label": "The library starts with" },
    ...["A basic set of colours and type styles", "This file's colours and type styles", "Nothing"].map(t => el("option", null, t)));
  const cover = el("input", { type: "checkbox", checked: true, "aria-label": "A cover board on each first page" });
  const status = el("span", null, "One line a file; a * after its name makes it the library.");
  const go = el("button", { type: "button" }, "Create the project");
  w.onmessage = ({ data }) => {
    if (data.setup) {
      team.replaceChildren(...data.setup.teams.map(t => el("option", { value: t.id }, t.name)));
      team.value = data.setup.team;
      outline.value = data.setup.outline;
      if (!data.setup.ownLibrary) start.options[1].disabled = true;
      return;
    }
    status.textContent = data.say;
    if (data.refusedTeam) {
      // That team only lets you look: mark it, and take your own.
      const option = [...team.options].find(o => o.value === data.refusedTeam);
      if (option) {
        option.disabled = true;
        option.textContent += " (view only: no new projects)";
      }
      if (data.personal) team.value = data.personal;
    }
    if (data.done) go.textContent = "Done";
    else if (data.error) go.disabled = false;
  };
  go.onclick = () => {
    go.disabled = true;
    w.send({ build: { name: name.value, teamId: team.value, outline: outline.value, start: start.value, cover: cover.checked } });
  };
  w.document.body.append(
    el("form", null,
      el("label", null, "Project name", name),
      el("label", null, "Team", team),
      el("label", null, "Files and pages", outline, el("small", null, "Name: page, page, page — one line a file; a * after the name: the library")),
      el("label", null, "The library starts with", start),
      el("label", { class: "check" }, cover, "A cover board on each first page")),
    el("div", { class: "bottom" }, status, go));
});
win.send({
  setup: {
    teams: teams.map(t => ({ id: t.id, name: t.name })),
    team: start.teamId ?? teams.find(t => t.isDefault)?.id,
    outline: OUTLINE,
    ownLibrary: own.colours.length + own.typographies.length > 0,
  },
});
win.onmessage = async ({ data }) => {
  if (!data.build) return;
  try {
    await build(data.build, (text, done) => win.send({ say: text, done }));
  } catch (e) {
    win.send({ say: e.refusedTeam ? e.message : \`Stopped: \${e.message}\`, error: true, refusedTeam: e.refusedTeam, personal: teams.find(t => t.isDefault)?.id });
    if (start.fileId && penpotMgmt.workspace.fileId !== start.fileId) await penpotMgmt.openFile(start.fileId, { teamId: start.teamId }).catch(() => {});
  }
};
await win;
return "Closed.";
`;

const tocMarkdown = `// Writes the contents of this file as Markdown: every page with its boards
// in reading order, each a link into Penpot (Penpot 2.20 and later know
// their address; before, the names only). For a wiki, a README or a
// ticket. It goes to the clipboard, and into a file if you like.
const BOARDS = param("Boards", "Top-level boards", { choices: ["Top-level boards", "Pages only"] });
const HIDDEN = param("Hidden boards too", false);
const SAVE = param("Also save as a .md file", false);

// A link to a page or a board on it, from where Penpot is now.
const linkTo = (pageId, boardId) => {
  const href = penpot.location?.href;
  const q = href ? href.lastIndexOf("?") : -1;
  if (q < 0) return null;
  const keep = href.slice(q + 1).split("&").filter(p => p && !/^(page-id|board-id)=/.test(p));
  return \`\${href.slice(0, q + 1)}\${[...keep, \`page-id=\${pageId}\`, ...(boardId ? [\`board-id=\${boardId}\`] : [])].join("&")}\`;
};
const linked = (text, url) => (url ? \`[\${text.replace(/[[\\]]/g, "\\\\$&")}](\${url})\` : text);

const file = penpot.currentFile;
const pages = penpotUtils.getPages().map(p => penpotUtils.getPageById(p.id)).filter(Boolean);
const out = [\`# \${file.name}\`, ""];
let boards = 0;
for (const page of pages) {
  out.push(\`## \${linked(page.name, linkTo(page.id))}\`, "");
  if (BOARDS === "Pages only") continue;
  // Reading order: row by row (boards whose tops are close share a row), then left to right.
  const list = page.root.children
    .filter(s => s.type === "board" && (HIDDEN || !s.hidden))
    .sort((a, b) => (Math.abs(a.y - b.y) > 40 ? a.y - b.y : a.x - b.x));
  for (const b of list) out.push(\`- \${linked(b.name, linkTo(page.id, b.id))}\`);
  if (list.length) out.push("");
  boards += list.length;
}
const md = out.join("\\n").trimEnd() + "\\n";
copy(md);
if (SAVE) download(\`\${file.name} · contents.md\`, md);
print(\`\${pages.length} \${pages.length === 1 ? "page" : "pages"}, \${boards} \${boards === 1 ? "board" : "boards"}\${penpot.location ? ", with links" : " (no links: Penpot before 2.20)"} · copied\`);
return md;
`;

const tokensImport = `// Imports design tokens into this file's token sets, the other way round
// from "Export design tokens": paste them or pick a file. It reads DTCG
// JSON ($value, $type, also on groups), Tokens Studio JSON (several sets
// at once when it has $metadata or $themes) and CSS variables (:root or
// Tailwind 4's @theme). The type comes from the file, else from the name
// (radius, spacing, font-size …) or the value; references like
// {color.blue.500} stay references. A token that is there already gets the
// new value. Check shows what it found before anything changes.

// --- reading ---------------------------------------------------------------------
const TYPES = new Set(["borderRadius", "shadow", "color", "dimension", "fontFamilies", "fontSizes", "fontWeights", "letterSpacing", "number", "opacity", "rotation", "sizing", "spacing", "borderWidth", "textCase", "textDecoration", "typography"]);
const ALIASES = { fontFamily: "fontFamilies", fontWeight: "fontWeights", fontSize: "fontSizes", boxShadow: "shadow", lineHeight: "number", lineHeights: "number", paragraphSpacing: "spacing", other: null };
const byName = name => {
  const n = name.toLowerCase();
  if (/radius|rounded/.test(n)) return "borderRadius";
  if (/font.?size|text.?size/.test(n)) return "fontSizes";
  if (/font.?weight/.test(n)) return "fontWeights";
  if (/font.?famil|typeface|font$/.test(n)) return "fontFamilies";
  if (/letter.?spacing|tracking/.test(n)) return "letterSpacing";
  if (/opacity|alpha/.test(n)) return "opacity";
  if (/border.?width|stroke.?width/.test(n)) return "borderWidth";
  if (/spacing|space|gap|padding|margin|inset/.test(n)) return "spacing";
  if (/size|width|height/.test(n)) return "sizing";
  if (/colou?r|background|foreground|fill|stroke/.test(n)) return "color";
  return null;
};
const byValue = value => {
  if (/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) || /^(rgb|hsl|oklch|oklab|lab|lch)a?\\(/i.test(value)) return "color";
  if (/^-?\\d*\\.?\\d+(px|rem|em|%)$/.test(value)) return "dimension";
  if (/^-?\\d*\\.?\\d+$/.test(value)) return "number";
  return null;
};
const typeOf = (type, name, value) => {
  if (type && TYPES.has(type)) return type === "dimension" ? byName(name) ?? "dimension" : type;
  if (type && type in ALIASES) return ALIASES[type];
  if (type) return null;
  return byName(name) ?? byValue(value);
};
// A token's value as Penpot takes it: text, a dimension object, a colour object, a font list.
const valueOf = v => {
  if (typeof v === "string" || typeof v === "number") return String(v).trim();
  if (Array.isArray(v)) return v.every(x => typeof x === "string") ? v.join(", ") : null;
  if (v && typeof v === "object") {
    if ("value" in v && "unit" in v) return \`\${v.value}\${v.unit}\`;
    if (typeof v.hex === "string") return v.hex;
  }
  return null;
};

function fromJson(data, setName) {
  const sets = new Map(), skipped = [];
  const add = (set, token) => sets.set(set, [...(sets.get(set) ?? []), token]);
  const walk = (node, path, inherited, set) => {
    for (const [key, val] of Object.entries(node)) {
      if (key.startsWith("$") || !val || typeof val !== "object" || Array.isArray(val)) continue;
      const name = [...path, key].join(".");
      const isToken = "$value" in val || ("value" in val && (typeof val.value !== "object" || Array.isArray(val.value) || "unit" in val.value || "hex" in val.value || "type" in val));
      if (!isToken) {
        walk(val, [...path, key], val.$type ?? val.type ?? inherited, set);
        continue;
      }
      const raw = "$value" in val ? val.$value : val.value;
      const value = valueOf(raw);
      const type = value === null ? null : typeOf(val.$type ?? val.type ?? inherited, name, value);
      if (value === null || !type) skipped.push(\`\${name}: \${value === null ? "a value Penpot has no token for" : \`no Penpot token type for \${val.$type ?? val.type ?? \`"\${value}"\`}\`}\`);
      else add(set, { name, type, value, description: val.$description ?? val.description ?? "" });
    }
  };
  // Tokens Studio with several sets: each top-level key is a set.
  if (data.$metadata || data.$themes) {
    for (const [key, val] of Object.entries(data)) if (!key.startsWith("$") && val && typeof val === "object") walk(val, [], null, key);
  } else walk(data, [], null, setName);
  return { sets, skipped };
}

function fromCss(text, setName) {
  const found = [], skipped = [];
  for (const m of text.matchAll(/--([A-Za-z0-9_-]+)\\s*:\\s*([^;}]+)[;}]/g)) {
    // var(--x) → {x}: a reference.
    found.push({ name: m[1], value: m[2].trim().replace(/^var\\(--([A-Za-z0-9_-]+)\\)$/, "{$1}") });
  }
  // A reference has the type of the token it names (when that one is here).
  const typed = new Map();
  for (let pass = 0; pass < 3; pass++) {
    for (const t of found) {
      if (typed.has(t.name)) continue;
      const ref = t.value.match(/^\\{(.+)\\}$/)?.[1];
      const type = ref ? typed.get(ref) ?? (pass === 2 ? byName(t.name) ?? "dimension" : null) : byName(t.name) ?? byValue(t.value);
      if (type) typed.set(t.name, type);
    }
  }
  const tokens = [];
  for (const t of found) {
    const type = typed.get(t.name);
    if (type) tokens.push({ name: t.name, type, value: t.value, description: "" });
    else skipped.push(\`\${t.name}: no token type for "\${t.value}"\`);
  }
  return { sets: new Map(tokens.length ? [[setName, tokens]] : []), skipped };
}

function read(text, setName) {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    let data;
    try {
      data = JSON.parse(trimmed);
    } catch (e) {
      throw new Error(\`That JSON does not parse: \${e.message}\`);
    }
    return fromJson(data, setName);
  }
  if (/--[A-Za-z0-9_-]+\\s*:/.test(trimmed)) return fromCss(trimmed, setName);
  throw new Error("That is neither JSON nor CSS variables.");
}

// --- writing ---------------------------------------------------------------------
function write(sets, active) {
  const catalog = penpot.library.local.tokens;
  let created = 0, updated = 0;
  const failed = [];
  for (const [name, tokens] of sets) {
    const set = catalog.sets.find(s => s.name === name) ?? catalog.addSet({ name, active });
    if (active && !set.active) set.toggleActive();
    for (const t of tokens) {
      try {
        const there = set.tokens.find(x => x.name === t.name);
        if (there && there.type === t.type) {
          if (there.value !== t.value) {
            there.value = t.value;
            updated++;
          }
        } else {
          there?.remove();
          const made = set.addToken({ type: t.type, name: t.name, value: t.value });
          if (t.description) made.description = t.description;
          created++;
        }
      } catch (e) {
        failed.push(\`\${name} › \${t.name}: \${e.message}\`);
      }
    }
  }
  return { created, updated, failed };
}

const summary = ({ sets, skipped }) => ({
  sets: [...sets].map(([name, tokens]) => ({
    name,
    count: tokens.length,
    types: Object.entries(tokens.reduce((m, t) => ({ ...m, [t.type]: (m[t.type] ?? 0) + 1 }), {})).map(([t, n]) => \`\${n} \${t}\`).join(", "),
    sample: tokens.slice(0, 6).map(t => \`\${t.name} = \${t.value}\`),
  })),
  skipped,
});

// --- the window ------------------------------------------------------------------
const win = createWindow({ title: "Import design tokens", width: 560, height: 640 }, w => {
  const el = (tag, attrs, ...children) => w.createElement(tag, attrs, ...children);
  w.document.body.style.cssText = "margin: 0; display: flex; flex-direction: column; height: 100vh";
  const text = el("textarea", { class: "input", placeholder: "Paste DTCG or Tokens Studio JSON, or CSS variables (:root { --color-brand: #3d5afe; })", "aria-label": "Tokens", spellcheck: "false", style: "flex: 1; min-height: 140px; font: 12px/1.5 ui-monospace, Menlo, monospace; resize: none" });
  const file = el("input", { type: "file", accept: ".json,.css,.txt", "aria-label": "A tokens file" });
  const setName = el("input", { class: "input", value: "Imported", "aria-label": "Set name" });
  const active = el("input", { type: "checkbox", checked: true, "aria-label": "Make the sets active" });
  const report = el("div", { class: "body-s", style: "max-height: 34%; overflow: auto; white-space: pre-wrap; font-size: 12px" });
  const check = el("button", { "data-appearance": "secondary", type: "button" }, "Check");
  const go = el("button", { "data-appearance": "primary", type: "button", disabled: true }, "Import");
  file.onchange = async () => {
    const f = file.files[0];
    if (!f) return;
    text.value = await f.text();
    if (setName.value === "Imported") setName.value = f.name.replace(/\\.\\w+$/, "");
    w.send({ check: text.value, setName: setName.value });
  };
  check.onclick = () => w.send({ check: text.value, setName: setName.value });
  go.onclick = () => {
    go.disabled = true;
    w.send({ import: text.value, setName: setName.value, active: active.checked });
  };
  text.oninput = () => (go.disabled = true);
  w.onmessage = ({ data }) => {
    if (data.error) {
      report.textContent = data.error;
      go.disabled = true;
      return;
    }
    if (data.done) {
      report.textContent = data.done;
      return;
    }
    const { sets, skipped } = data.summary;
    const total = sets.reduce((n, s) => n + s.count, 0);
    report.textContent = [
      total ? \`\${total} tokens in \${sets.length} \${sets.length === 1 ? "set" : "sets"}:\` : "No tokens found.",
      ...sets.map(s => \`• \${s.name}: \${s.types}\\n    \${s.sample.join("\\n    ")}\${s.count > s.sample.length ? "\\n    …" : ""}\`),
      ...(skipped.length ? [\`Left out (\${skipped.length}):\`, ...skipped.slice(0, 8).map(x => \`  \${x}\`), ...(skipped.length > 8 ? ["  …"] : [])] : []),
    ].join("\\n");
    go.disabled = total === 0;
    go.textContent = total ? \`Import \${total}\` : "Import";
  };
  const row = (...children) => el("div", { style: "display: flex; gap: 8px; align-items: center" }, ...children);
  w.document.body.append(
    el("div", { style: "flex: 1; display: flex; flex-direction: column; gap: 10px; padding: 12px; min-height: 0" },
      text,
      row(el("span", { class: "body-s" }, "or a file:"), file),
      row(el("label", { class: "body-s", style: "flex: 1; display: flex; gap: 8px; align-items: center" }, "Set", setName),
        el("label", { class: "body-s", style: "display: flex; gap: 6px; align-items: center" }, active, "active")),
      report),
    el("div", { style: "display: flex; gap: 8px; justify-content: flex-end; padding: 10px 12px; border-top: 1px solid var(--background-quaternary)" }, check, go));
});
win.onmessage = ({ data }) => {
  try {
    const name = String(data.setName ?? "").trim() || "Imported";
    if (data.check !== undefined) return win.send({ summary: summary(read(data.check, name)) });
    if (data.import !== undefined) {
      const found = read(data.import, name);
      const { created, updated, failed } = write(found.sets, data.active);
      const done = \`\${created} created, \${updated} updated\${failed.length ? \`, \${failed.length} refused by Penpot:\\n  \${failed.slice(0, 8).join("\\n  ")}\` : "."}\`;
      print(done);
      win.send({ done });
    }
  } catch (e) {
    win.send({ error: e.message });
  }
};
await win;
return "Closed.";
`;

const variantMatrix = `// Builds the variants of a component for every combination of its
// properties, e.g. Size (S, M, L) × State (Default, Hover, Pressed,
// Disabled): 12 variants in a grid, a row per value of the first property.
// Select a main component (or a variant set). Variants that are there
// already are kept and reused; the new ones start as copies of the first.
// "Suggest a look" tints Hover and Pressed a little darker, rings Focus and
// fades Disabled, as a start to design from.
const FIRST = param("First property", "Size: S, M, L");
const SECOND = param("Second property", "State: Default, Hover, Pressed, Disabled");
const THIRD = param("Third property (optional)", "");
const LOOK = param("Suggest a look for the states", true);
const GAP = param("Gap (px)", 24, { min: 0, max: 200, step: 4 });

// "Size: S, M, L" → { name: "Size", values: ["S", "M", "L"] }
const props = [FIRST, SECOND, THIRD]
  .map(text => {
    const at = text.indexOf(":");
    if (at < 0) return null;
    const values = [...new Set(text.slice(at + 1).split(",").map(v => v.trim()).filter(Boolean))];
    return values.length ? { name: text.slice(0, at).trim(), values } : null;
  })
  .filter(Boolean);
if (props.length === 0) return 'Write a property as "Name: value, value".';

// The component: a main one selected, or a variant set (or a variant in it).
const shape = selection(0);
if (!shape) return "Select a main component, or a variant set.";
const mainOf = s => (s.isVariantContainer?.() ? s.children[0] : s);
let component = (() => {
  try {
    return mainOf(shape).component();
  } catch {
    return null;
  }
})();
if (!component || !mainOf(shape).isComponentMainInstance()) return "Select a main component (not a copy), or a variant set.";
if (!component.isVariant()) {
  component.transformInVariant();
  component = penpot.library.local.components.find(c => c.id === component.id) ?? component;
}
const set = component.variants;
if (!set) return "Penpot did not make a variant set of it.";

// The properties: as many as asked, named as asked (others stay as they are).
while (set.properties.length < props.length) set.addProperty();
props.forEach((p, i) => set.renameProperty(i, p.name));

// Every combination, the first property changing slowest.
const combos = props.reduce((all, p) => all.flatMap(c => p.values.map(v => [...c, v])), [[]]);
const key = values => values.join("\\u0000");
const valuesOf = c => props.map(p => c.variantProps[p.name]);
const byCombo = new Map();
const spare = [];
for (const c of set.variantComponents()) {
  const k = key(valuesOf(c));
  if (!byCombo.has(k) && combos.some(x => key(x) === k)) byCombo.set(k, c);
  else spare.push(c);
}
const first = byCombo.values().next().value ?? spare[0];
let made = 0, reused = 0;
let rested = Date.now();
for (const combo of combos) {
  if (Date.now() - rested > 300) {
    await sleep(1);
    rested = Date.now();
  }
  if (byCombo.has(key(combo))) continue;
  let target = spare.shift();
  if (target) reused++;
  else {
    const before = new Set(set.variantComponents().map(c => c.id));
    first.addVariant();
    target = set.variantComponents().find(c => !before.has(c.id));
    if (!target) return "Penpot did not add a variant.";
    made++;
  }
  combo.forEach((value, i) => target.setVariantProperty(i, value));
  byCombo.set(key(combo), target);
}

// A look to start from: by the values, whatever property they are in.
const darker = (hex, by) => {
  const n = parseInt(hex.slice(1), 16);
  const ch = s => Math.max(0, Math.round(((n >> s) & 255) * (1 - by)));
  return \`#\${[16, 8, 0].map(s => ch(s).toString(16).padStart(2, "0")).join("")}\`;
};
if (LOOK) {
  for (const [k, c] of byCombo) {
    const main = c.mainInstance();
    const values = k.split("\\u0000").join(" ").toLowerCase();
    const base = first.mainInstance().fills?.[0]?.fillColor;
    if (/\\bhover/.test(values) && base) main.fills = [fill(darker(base, 0.08))];
    if (/\\b(pressed|active)\\b/.test(values) && base) main.fills = [fill(darker(base, 0.18))];
    if (/\\bfocus/.test(values)) main.strokes = [{ strokeColor: "#6911d4", strokeOpacity: 1, strokeWidth: 2, strokeAlignment: "outer", strokeStyle: "solid" }];
    if (/\\bdisabled\\b/.test(values)) main.opacity = 0.4;
  }
}

// A grid: a row per value of the first property, in the order of the combinations.
const container = first.mainInstance().parent;
for (const combo of combos) container.appendChild(byCombo.get(key(combo)).mainInstance());
const columns = combos.length / props[0].values.length;
const cell = Math.max(...combos.map(c => byCombo.get(key(c)).mainInstance().width));
if (container.flex) {
  container.flex.wrap = "wrap";
  container.flex.columnGap = GAP;
  container.flex.rowGap = GAP;
  const pad = (container.flex.leftPadding ?? 0) + (container.flex.rightPadding ?? 0);
  container.horizontalSizing = "fix";
  container.resize(Math.round(pad + columns * cell + (columns - 1) * GAP), container.height);
  container.verticalSizing = "auto";
}
penpot.selection = [container];
viewport.focus([container]);
return \`\${combos.length} variants of \${component.name} (\${props.map(p => \`\${p.name} \${p.values.length}\`).join(" × ")}): \${made} new, \${reused} reused, \${combos.length - made - reused} kept\`;
`;

const typeScale = `// Makes a type scale: font sizes that grow by one ratio from a base size
// (16 × 1.25 = 20, × 1.25 = 25 …), as library typographies named xs, sm,
// base, lg, xl, 2xl …, as font size tokens if you like, and a board that
// shows each size. Bigger sizes get the heading weight and a tighter line
// height. Run it again with other settings: same names, new values.
const BASE = param("Base size (px)", 16, { min: 8, max: 32, step: 1 });
const RATIO = param("Ratio", "1.25 · Major third", {
  choices: ["1.125 · Major second", "1.2 · Minor third", "1.25 · Major third", "1.333 · Perfect fourth", "1.414 · Augmented fourth", "1.5 · Perfect fifth", "1.618 · Golden ratio"],
});
const UP = param("Steps above the base", 5, { min: 1, max: 8, step: 1 });
const DOWN = param("Steps below the base", 2, { min: 0, max: 3, step: 1 });
const FONT = param("Font", "Source Sans Pro");
const HEADING_WEIGHT = param("Heading weight", 700, { min: 100, max: 900, step: 100 });
const BODY_WEIGHT = param("Body weight", 400, { min: 100, max: 900, step: 100 });
const TOKENS = param("Font size tokens too", false);
const PREVIEW = param("A board that shows them", true);

const ratio = Number(RATIO.split(" ")[0]);
const font = penpot.fonts.all.find(f => f.name === FONT.trim());
if (!font) return \`Penpot has no font called "\${FONT}".\`;
// The weight nearest to the one asked for, upright.
const variantFor = weight => font.variants
  .filter(v => v.fontStyle === "normal")
  .sort((a, b) => Math.abs(Number(a.fontWeight) - weight) - Math.abs(Number(b.fontWeight) - weight))[0] ?? font.variants[0];

const NAMES_DOWN = ["sm", "xs", "2xs"];
const NAMES_UP = ["lg", "xl", "2xl", "3xl", "4xl", "5xl", "6xl", "7xl"];
const steps = [
  ...Array.from({ length: DOWN }, (_, i) => ({ name: NAMES_DOWN[DOWN - 1 - i], n: -(DOWN - i) })),
  { name: "base", n: 0 },
  ...Array.from({ length: UP }, (_, i) => ({ name: NAMES_UP[i], n: i + 1 })),
].map(s => {
  const size = Math.round(BASE * ratio ** s.n);
  const heading = s.n >= 2;
  return { ...s, size, heading, weight: heading ? HEADING_WEIGHT : BODY_WEIGHT, lineHeight: size >= 32 ? 1.15 : size >= 20 ? 1.3 : 1.5 };
});

// Typographies: "Type scale / lg" …, the same ones again on a second run.
const lib = penpot.library.local;
const typographies = {};
for (const s of steps) {
  const t = lib.typographies.find(y => y.path === "Type scale" && y.name === s.name) ?? lib.createTypography();
  t.name = s.name;
  t.path = "Type scale";
  t.setFont(font, variantFor(s.weight));
  t.fontSize = String(s.size);
  t.lineHeight = String(s.lineHeight);
  typographies[s.name] = t;
}

if (TOKENS) {
  const catalog = lib.tokens;
  const set = catalog.sets.find(x => x.name === "Type scale") ?? catalog.addSet({ name: "Type scale", active: true });
  for (const s of steps) {
    const name = \`font-size.\${s.name}\`;
    const there = set.tokens.find(t => t.name === name);
    if (there) there.value = String(s.size);
    else set.addToken({ type: "fontSizes", name, value: String(s.size) });
  }
}

if (PREVIEW) {
  for (const old of penpot.currentPage.root.children.filter(s => s.getPluginData("type-scale"))) old.remove();
  const onPage = penpot.currentPage.root.children;
  const X = onPage.length ? Math.round(Math.max(...onPage.map(s => s.x + s.width)) + 200) : 0;
  const Y = onPage.length ? Math.round(Math.min(...onPage.map(s => s.y))) : 0;
  const board = Board({ name: \`Type scale · \${BASE}px × \${ratio}\`, x: X, y: Y, width: 960, height: 200, fills: [fill("#ffffff")] });
  board.setPluginData("type-scale", "1");
  const flex = board.addFlexLayout();
  flex.dir = "column";
  flex.rowGap = 20;
  flex.verticalPadding = 48;
  flex.horizontalPadding = 56;
  board.verticalSizing = "auto";
  for (const s of [...steps].reverse()) {
    const row = Board({ name: s.name, x: X, y: Y, width: 848, height: 10, fills: [] });
    board.appendChild(row);
    const rowFlex = row.addFlexLayout();
    rowFlex.dir = "row";
    rowFlex.alignItems = "center";
    rowFlex.columnGap = 24;
    row.layoutChild.horizontalSizing = "fill";
    row.verticalSizing = "auto";
    const label = Text(\`\${s.name} · \${s.size}\`, { name: "label", x: X, y: Y, fontSize: "12" });
    label.fills = [fill("#868e96")];
    label.growType = "fixed";
    label.resize(80, 18);
    row.appendChild(label);
    const sample = Text(s.heading ? "Design that reads well" : "The quick brown fox jumps over the lazy dog.", { name: "sample", x: X, y: Y });
    sample.fills = [fill("#212529")];
    row.appendChild(sample);
    typographies[s.name].applyToText(sample);
  }
  viewport.focus([board]);
}

return steps.map(s => ({ name: s.name, size: s.size, weight: s.weight, lineHeight: s.lineHeight }));
`;

const outlineBoards = `// Lays out screens from an outline, with the prototype already wired: a
// board per screen, a button per screen it leads to (a click goes there in
// view mode), and a flow that starts at the first one. A screen and where
// it leads: "Welcome -> Sign up, Log in", screens apart with ";" (or one a
// line). "# Name" starts a page of its own; links work within a page
// (Penpot's prototypes do not cross pages). Run it again after changing
// the outline: the boards it made are made anew.
const OUTLINE = param("Screens", "Welcome -> Sign up, Log in; Sign up -> Verify; Verify -> Home; Log in -> Home; Home -> Settings, Profile; Settings -> Home; Profile -> Home");
const SIZE = param("Size", "Phone (390 × 844)", { choices: ["Phone (390 × 844)", "Tablet (834 × 1194)", "Desktop (1440 × 900)"] });
const ACCENT = param("Button colour", "#6911d4");
const PER_ROW = param("Boards a row", 5, { min: 1, max: 12, step: 1 });

const [W, H] = SIZE.match(/(\\d+) × (\\d+)/).slice(1).map(Number);
const GAP = Math.round(W * 0.25);

// The outline: pages, each with its screens and where they lead.
const pages = [];
for (const raw of OUTLINE.split(/[;\\n]/)) {
  const line = raw.trim();
  if (!line) continue;
  if (line.startsWith("#")) {
    pages.push({ name: line.replace(/^#+\\s*/, ""), screens: new Map() });
    continue;
  }
  if (pages.length === 0) pages.push({ name: null, screens: new Map() });
  const [from, to = ""] = line.split(/->|→/);
  const name = from.trim();
  const page = pages[pages.length - 1];
  const targets = to.split(",").map(t => t.trim()).filter(Boolean);
  page.screens.set(name, [...(page.screens.get(name) ?? []), ...targets]);
  // A screen named only as a target gets a board too.
  for (const t of targets) if (!page.screens.has(t)) page.screens.set(t, []);
}
if (pages.every(p => p.screens.size === 0)) return 'Write one screen a line, like "Welcome -> Sign up, Log in".';

const start = penpot.currentPage;
const openPage = async page => {
  if (penpot.currentPage.id === page.id) return;
  await penpot.openPage(page);
  for (let i = 0; i < 40 && penpot.currentPage.id !== page.id; i++) await sleep(100);
};
let rested = Date.now();
const breathe = async () => {
  if (Date.now() - rested > 300) {
    await sleep(1);
    rested = Date.now();
  }
};

const report = [];
for (const spec of pages) {
  // A page by name (made if missing), or the open one when the outline names none.
  let page = start;
  if (spec.name) {
    const found = penpotUtils.getPages().find(p => p.name === spec.name);
    page = found ? penpotUtils.getPageById(found.id) : penpot.createPage();
    if (!found) page.name = spec.name;
  }
  await openPage(page);
  // What this script made here before goes; the rest stays.
  for (const old of penpot.currentPage.root.children.filter(s => s.getPluginData("outline-screen"))) old.remove();
  for (const flow of penpot.currentPage.flows.filter(f => f.name === (spec.name ?? "Outline"))) flow.remove();
  const onPage = penpot.currentPage.root.children;
  const X = onPage.length ? Math.round(Math.max(...onPage.map(s => s.x + s.width)) + 200) : 0;
  const Y = onPage.length ? Math.round(Math.min(...onPage.map(s => s.y))) : 0;

  const boards = new Map();
  [...spec.screens.keys()].forEach((name, i) => {
    const board = Board({ name, x: X + (i % PER_ROW) * (W + GAP), y: Y + Math.floor(i / PER_ROW) * (H + GAP), width: W, height: H, fills: [fill("#ffffff")] });
    board.setPluginData("outline-screen", "1");
    const title = Text(name, { name: "title", x: board.x + 32, y: board.y + 72, fontSize: String(Math.round(W / 14)), fontWeight: "700" });
    title.fills = [fill("#212529")];
    board.appendChild(title);
    boards.set(name, board);
  });
  let links = 0, outside = [];
  for (const [name, targets] of spec.screens) {
    await breathe();
    const board = boards.get(name);
    targets.forEach((target, i) => {
      const destination = boards.get(target);
      // A button at the bottom, one above the other.
      const bh = 52, by = board.y + H - 48 - (targets.length - i) * (bh + 12);
      const button = Board({ name: \`→ \${target}\`, x: board.x + 32, y: by, width: W - 64, height: bh, fills: [fill(destination ? ACCENT : "#adb5bd")] });
      button.borderRadius = 12;
      board.appendChild(button);
      const flex = button.addFlexLayout();
      flex.dir = "row";
      flex.alignItems = "center";
      flex.justifyContent = "center";
      const label = Text(target, { name: "label", x: button.x, y: button.y, fontSize: "17", fontWeight: "600" });
      label.fills = [fill("#ffffff")];
      button.appendChild(label);
      if (destination) {
        button.addInteraction("click", { type: "navigate-to", destination });
        links++;
      } else outside.push(target);
    });
  }
  // The flow: Penpot may have started one at the first board with its first
  // link ("Flow 1"); it gets the name, else a flow is made.
  const first = boards.values().next().value;
  const flowName = spec.name ?? "Outline";
  if (first) {
    const there = penpot.currentPage.flows.find(f => f.startingBoard?.id === first.id);
    if (there) there.name = flowName;
    else penpot.currentPage.createFlow(flowName, first);
  }
  report.push({ page: penpot.currentPage.name, boards: boards.size, links, "not on this page": outside.join(", ") });
  viewport.focus([...boards.values()]);
}
if (penpot.currentPage.id !== start.id && pages.length > 1) await openPage(start);
return report;
`;

const projectReport = `// A report on the projects and files of a team: when each file changed
// last and whether it is a shared library; with "Open each file" also what
// is inside (pages, boards, components, fonts, the libraries it uses),
// which opens every file in turn and takes you back. The rows show as a
// table, to sort and to save as CSV or JSON; or save the report as HTML.
// This needs penpotMgmt (Penpot 2.20 or later, Script Console as a global
// plugin).
const TEAM = param("Team (empty: the one you are in)", "");
const PROJECT = param("Only this project (empty: all)", "");
const INSIDE = param("Open each file for what is inside (slower)", false);
const HTML = param("Also save as HTML", false);

if (!penpotMgmt) return "This needs penpotMgmt: Penpot 2.20 or later, with Script Console as a global plugin. For now Penpot allows that only for plugins installed from localhost or penpot.app, so install it from a local copy (see the README) for this.";
let teams;
try {
  teams = await penpotMgmt.listTeams();
} catch {
  return "Penpot did not list your teams: this needs the manage:teams permission.";
}
const start = { fileId: penpotMgmt.workspace.fileId, teamId: penpotMgmt.workspace.teamId };
const team = TEAM.trim()
  ? teams.find(t => t.name.toLowerCase() === TEAM.trim().toLowerCase())
  : teams.find(t => t.id === start.teamId) ?? teams.find(t => t.isDefault);
if (!team) return \`No team "\${TEAM}". There are: \${teams.map(t => t.name).join(", ")}.\`;
const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const rows = [];
const projects = (await team.listProjects()).filter(p => !PROJECT.trim() || p.name.toLowerCase() === PROJECT.trim().toLowerCase());
if (projects.length === 0) return \`No project "\${PROJECT}" in \${team.name}.\`;
for (const project of projects) {
  for (const f of await project.listFiles()) {
    const date = new Date(f.modifiedAt);
    rows.push({ project: project.name, file: f.name, changed: isNaN(date) ? "" : when.format(date), library: f.shared ? "shared" : "", id: f.id, teamId: f.teamId });
  }
}
if (INSIDE) {
  for (const [i, row] of rows.entries()) {
    print(\`\${i + 1}/\${rows.length} · \${row.file}…\`);
    try {
      await penpotMgmt.openFile(row.id, { teamId: row.teamId });
      const pages = penpotUtils.getPages().map(p => penpotUtils.getPageById(p.id)).filter(Boolean);
      const all = pages.flatMap(p => penpotUtils.findShapes(() => true, p.root));
      const fonts = new Set(all.filter(s => s.type === "text" && s.fontId !== "mixed").map(t => penpot.fonts.findById(t.fontId)?.name ?? t.fontFamily));
      Object.assign(row, {
        pages: pages.length,
        boards: pages.reduce((n, p) => n + p.root.children.filter(s => s.type === "board").length, 0),
        components: penpot.library.local.components.length,
        fonts: [...fonts].sort().join(", "),
        libraries: penpot.library.connected.filter(l => l.id !== row.id).map(l => l.name).join(", "),
      });
    } catch (e) {
      row.error = e.message;
    }
  }
  if (start.fileId && penpotMgmt.workspace.fileId !== start.fileId) await penpotMgmt.openFile(start.fileId, { teamId: start.teamId });
}
for (const row of rows) {
  delete row.id;
  delete row.teamId;
}
if (HTML) {
  const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const columns = [...new Set(rows.flatMap(r => Object.keys(r)))];
  download(\`\${team.name} · files.html\`, \`<!doctype html>\\n<meta charset="utf-8">\\n<title>\${esc(team.name)}</title>\\n<style>body{font:14px system-ui,sans-serif;margin:2rem}table{border-collapse:collapse}td,th{border-bottom:1px solid #dee2e6;padding:4px 10px;text-align:left}th{background:#f1f3f5}</style>\\n<h1>\${esc(team.name)}</h1>\\n<p>\${rows.length} files · \${when.format(new Date())}</p>\\n<table><tr>\${columns.map(c => \`<th>\${esc(c)}</th>\`).join("")}</tr>\\n\${rows.map(r => \`<tr>\${columns.map(c => \`<td>\${esc(r[c])}</td>\`).join("")}</tr>\`).join("\\n")}</table>\\n\`);
}
const projectCount = new Set(rows.map(r => r.project)).size;
print(\`\${team.name}: \${rows.length} \${rows.length === 1 ? "file" : "files"} in \${projectCount} \${projectCount === 1 ? "project" : "projects"}\`);
return rows;
`;

const replaceInFiles = `// Replaces a text or a colour in every file of a project. First it only
// counts, file by file; switch on "Replace" to change them. Texts: a text
// that changes takes the style of its first character (as in "Find and
// replace in text layers"). Colours: fills and strokes of that exact
// colour (#rrggbb). Each file is saved before the next one opens, and you
// end where you started. This needs penpotMgmt (Penpot 2.20 or later,
// Script Console as a global plugin).
const FIND = param("Find", "");
const WITH = param("Replace with", "");
const IN = param("In", "Texts", { choices: ["Texts", "Colours"] });
const PROJECT = param("Project (empty: the one of the open file)", "");
const APPLY = param("Replace (off: only count)", false);

if (!penpotMgmt) return "This needs penpotMgmt: Penpot 2.20 or later, with Script Console as a global plugin. For now Penpot allows that only for plugins installed from localhost or penpot.app, so install it from a local copy (see the README) for this.";
if (!FIND) return "Say what to find.";
const hex = v => (/^#?[0-9a-f]{6}$/i.test(v.trim()) ? \`#\${v.trim().replace(/^#/, "").toLowerCase()}\` : null);
if (IN === "Colours" && (!hex(FIND) || (APPLY && !hex(WITH)))) return "Colours as #rrggbb, both of them.";
const start = { fileId: penpotMgmt.workspace.fileId, teamId: penpotMgmt.workspace.teamId };
const projects = await penpotMgmt.listProjects();
let project = PROJECT.trim() ? projects.find(p => p.name.toLowerCase() === PROJECT.trim().toLowerCase()) ?? null : null;
if (!project && !PROJECT.trim() && start.fileId) {
  const open = await penpotMgmt.getFile(start.fileId);
  project = projects.find(p => p.id === open.projectId) ?? null;
}
if (!project) return \`No project "\${PROJECT}". There are: \${projects.map(p => p.name).join(", ")}.\`;

const rows = [];
let rested = Date.now();
for (const f of await project.listFiles()) {
  print(\`\${f.name}…\`);
  try {
    await penpotMgmt.openFile(f.id, { teamId: f.teamId });
    let found = 0, layers = 0;
    for (const p of penpotUtils.getPages()) {
      const page = penpotUtils.getPageById(p.id);
      const hits = [];
      for (const s of penpotUtils.findShapes(() => true, page.root)) {
        if (Date.now() - rested > 300) {
          await sleep(1);
          rested = Date.now();
        }
        if (IN === "Texts") {
          if (s.type !== "text" || !s.characters.includes(FIND)) continue;
          found += s.characters.split(FIND).length - 1;
          hits.push(s);
        } else {
          const n = (s.fills ?? []).filter(x => x.fillColor?.toLowerCase() === hex(FIND)).length + (s.strokes ?? []).filter(x => x.strokeColor?.toLowerCase() === hex(FIND)).length;
          if (n) {
            found += n;
            hits.push(s);
          }
        }
      }
      layers += hits.length;
      if (!APPLY || hits.length === 0) continue;
      // Penpot changes the open page only.
      if (penpot.currentPage.id !== page.id) {
        await penpot.openPage(page);
        for (let i = 0; i < 40 && penpot.currentPage.id !== page.id; i++) await sleep(100);
      }
      for (const h of hits.map(x => penpot.currentPage.getShapeById(x.id)).filter(Boolean)) {
        if (IN === "Texts") h.characters = h.characters.split(FIND).join(WITH);
        else {
          if (h.fills?.length) h.fills = h.fills.map(x => (x.fillColor?.toLowerCase() === hex(FIND) ? { ...x, fillColor: hex(WITH) } : x));
          if (h.strokes?.length) h.strokes = h.strokes.map(x => (x.strokeColor?.toLowerCase() === hex(FIND) ? { ...x, strokeColor: hex(WITH) } : x));
        }
      }
    }
    if (APPLY && found) await (penpot.waitForSave ? penpot.waitForSave() : sleep(3500));
    rows.push({ file: f.name, found, layers, ...(APPLY ? { replaced: found } : {}) });
  } catch (e) {
    rows.push({ file: f.name, error: e.message });
  }
}
if (start.fileId && penpotMgmt.workspace.fileId !== start.fileId) await penpotMgmt.openFile(start.fileId, { teamId: start.teamId });
const total = rows.reduce((n, r) => n + (r.found ?? 0), 0);
print(\`\${total} × "\${FIND}" in \${rows.filter(r => r.found).length} of \${rows.length} files\${APPLY ? \` · replaced with "\${WITH}"\` : " · nothing changed (switch on Replace)"}\`);
return rows;
`;

const connectLibrary = `// Connects a shared library to every file of a project, e.g. a new design
// system: files that have it already are left alone. Name the library (a
// run without a name lists the ones you can use). Each file is saved
// before the next one opens, and you end where you started. This needs
// penpotMgmt (Penpot 2.20 or later, Script Console as a global plugin).
const LIBRARY = param("Library", "");
const PROJECT = param("Project (empty: the one of the open file)", "");

if (!penpotMgmt) return "This needs penpotMgmt: Penpot 2.20 or later, with Script Console as a global plugin. For now Penpot allows that only for plugins installed from localhost or penpot.app, so install it from a local copy (see the README) for this.";
const available = await penpot.library.availableLibraries();
if (!LIBRARY.trim()) return \`Name the library. Shared libraries you can use: \${available.map(l => l.name).join(", ") || "none"}.\`;
const library = available.find(l => l.name.toLowerCase() === LIBRARY.trim().toLowerCase());
if (!library) return \`No shared library "\${LIBRARY}". There are: \${available.map(l => l.name).join(", ") || "none"}.\`;
const start = { fileId: penpotMgmt.workspace.fileId, teamId: penpotMgmt.workspace.teamId };
const projects = await penpotMgmt.listProjects();
let project = PROJECT.trim() ? projects.find(p => p.name.toLowerCase() === PROJECT.trim().toLowerCase()) : null;
if (!project && !PROJECT.trim() && start.fileId) {
  const open = await penpotMgmt.getFile(start.fileId);
  project = projects.find(p => p.id === open.projectId);
}
if (!project) return \`No project "\${PROJECT}". There are: \${projects.map(p => p.name).join(", ")}.\`;
const rows = [];
for (const f of await project.listFiles()) {
  if (f.id === library.id) continue;
  print(\`\${f.name}…\`);
  try {
    await penpotMgmt.openFile(f.id, { teamId: f.teamId });
    if (penpot.library.connected.some(l => l.id === library.id)) {
      rows.push({ file: f.name, library: "had it already" });
      continue;
    }
    await penpot.library.connectLibrary(library.id);
    await (penpot.waitForSave ? penpot.waitForSave() : sleep(3500));
    rows.push({ file: f.name, library: "connected" });
  } catch (e) {
    rows.push({ file: f.name, library: \`not connected: \${e.message}\` });
  }
}
if (start.fileId && penpotMgmt.workspace.fileId !== start.fileId) await penpotMgmt.openFile(start.fileId, { teamId: start.teamId });
print(\`\${library.name}: connected to \${rows.filter(r => r.library === "connected").length} of \${rows.length} files\`);
return rows;
`;

const releaseSnapshot = `// Keeps a project as it is now, before a release or a big change: a named
// version in every file (it shows in each file's version history, to look
// at or restore), a copy of the whole project, or both. Each file is saved
// before its version is made, and you end where you started. This needs
// penpotMgmt (Penpot 2.20 or later, Script Console as a global plugin).
const NAME = param("Name", "Release");
const MAKE = param("Make", "A version in every file", { choices: ["A version in every file", "A copy of the project", "Both"] });
const PROJECT = param("Project (empty: the one of the open file)", "");

if (!penpotMgmt) return "This needs penpotMgmt: Penpot 2.20 or later, with Script Console as a global plugin. For now Penpot allows that only for plugins installed from localhost or penpot.app, so install it from a local copy (see the README) for this.";
const start = { fileId: penpotMgmt.workspace.fileId, teamId: penpotMgmt.workspace.teamId };
const projects = await penpotMgmt.listProjects();
let project = PROJECT.trim() ? projects.find(p => p.name.toLowerCase() === PROJECT.trim().toLowerCase()) : null;
if (!project && !PROJECT.trim() && start.fileId) {
  const open = await penpotMgmt.getFile(start.fileId);
  project = projects.find(p => p.id === open.projectId);
}
if (!project) return \`No project "\${PROJECT}". There are: \${projects.map(p => p.name).join(", ")}.\`;
const label = \`\${NAME.trim() || "Snapshot"} · \${new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date())}\`;
const rows = [];
if (MAKE !== "A copy of the project") {
  for (const f of await project.listFiles()) {
    print(\`\${f.name}…\`);
    try {
      await penpotMgmt.openFile(f.id, { teamId: f.teamId });
      await (penpot.waitForSave ? penpot.waitForSave() : sleep(1500));
      const version = await penpot.currentFile.saveVersion(label);
      rows.push({ file: f.name, version: version.label });
    } catch (e) {
      rows.push({ file: f.name, version: \`none: \${e.message}\` });
    }
  }
  if (start.fileId && penpotMgmt.workspace.fileId !== start.fileId) await penpotMgmt.openFile(start.fileId, { teamId: start.teamId });
}
let copy = null;
if (MAKE !== "A version in every file") {
  try {
    copy = await project.duplicate({ name: \`\${project.name} · \${label}\` });
  } catch (e) {
    print(\`No copy of the project: \${e.message}\`);
  }
}
print([rows.length ? \`\${rows.filter(r => !r.version.startsWith("none")).length} versions "\${label}"\` : "", copy ? \`a copy: \${copy.name}\` : ""].filter(Boolean).join(" · "));
return rows.length ? rows : copy?.name ?? "Nothing made.";
`;

const trashRestore = `// The files and projects deleted in a team that can still be brought back:
// tick them and Restore. A restored project comes back with its files.
// This needs penpotMgmt (Penpot 2.20 or later, Script Console as a global
// plugin).
const TEAM = param("Team (empty: the one you are in)", "");

if (!penpotMgmt) return "This needs penpotMgmt: Penpot 2.20 or later, with Script Console as a global plugin. For now Penpot allows that only for plugins installed from localhost or penpot.app, so install it from a local copy (see the README) for this.";
let teams;
try {
  teams = await penpotMgmt.listTeams();
} catch {
  return "Penpot did not list your teams: this needs the manage:teams permission.";
}
const team = TEAM.trim()
  ? teams.find(t => t.name.toLowerCase() === TEAM.trim().toLowerCase())
  : teams.find(t => t.id === penpotMgmt.workspace.teamId) ?? teams.find(t => t.isDefault);
if (!team) return \`No team "\${TEAM}". There are: \${teams.map(t => t.name).join(", ")}.\`;
let projects = await team.listDeletedProjects();
let files = (await team.listDeletedFiles()).filter(f => !projects.some(p => p.id === f.projectId));
if (projects.length + files.length === 0) return \`Nothing deleted in \${team.name} to bring back.\`;

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const items = () => [
  ...projects.map(p => ({ id: p.id, kind: "project", name: p.name, detail: \`\${p.fileCount} \${p.fileCount === 1 ? "file" : "files"}\` })),
  ...files.map(f => ({ id: f.id, kind: "file", name: f.name, detail: \`changed \${when.format(new Date(f.modifiedAt))}\` })),
];
const win = createWindow({ title: \`Deleted in \${team.name}\`, width: 460, height: 480 }, w => {
  const el = (tag, attrs, ...children) => w.createElement(tag, attrs, ...children);
  w.document.body.style.cssText = "margin: 0; display: flex; flex-direction: column; height: 100vh";
  const list = el("div", { style: "flex: 1; overflow: auto; padding: 8px 12px" });
  const status = el("span", { class: "body-s", style: "flex: 1" });
  const go = el("button", { "data-appearance": "primary", type: "button" }, "Restore");
  let shown = [];
  const render = () => {
    list.replaceChildren(...shown.map(item => el("label", { class: "checkbox-container", style: "display: flex; gap: 8px; padding: 6px 0" },
      el("input", { type: "checkbox", class: "checkbox-input", value: \`\${item.kind}:\${item.id}\` }),
      el("span", { style: "flex: 1" }, el("b", null, item.name), " ", el("span", { class: "body-s" }, \`\${item.kind} · \${item.detail}\`)))));
    status.textContent = shown.length ? \`\${shown.length} can come back\` : "Nothing left to bring back.";
  };
  go.onclick = () => {
    const ticked = [...list.querySelectorAll("input:checked")].map(i => i.value);
    if (ticked.length) {
      go.disabled = true;
      w.send({ restore: ticked });
    }
  };
  w.onmessage = ({ data }) => {
    if (data.items) shown = data.items;
    if (data.say) status.textContent = data.say;
    else render();
    go.disabled = false;
  };
  w.document.body.append(list, el("div", { style: "display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-top: 1px solid var(--background-quaternary)" }, status, go));
});
win.send({ items: items() });
win.onmessage = async ({ data }) => {
  if (!data.restore) return;
  const done = [], failed = [];
  for (const ref of data.restore) {
    const [kind, id] = ref.split(":");
    const target = kind === "project" ? projects.find(p => p.id === id) : files.find(f => f.id === id);
    try {
      await target.restore();
      done.push(target.name);
    } catch (e) {
      failed.push(\`\${target.name}: \${e.message}\`);
    }
  }
  projects = await team.listDeletedProjects();
  files = (await team.listDeletedFiles()).filter(f => !projects.some(p => p.id === f.projectId));
  print(\`Restored: \${done.join(", ") || "nothing"}\${failed.length ? \` · not: \${failed.join("; ")}\` : ""}\`);
  win.send({ items: items() });
  win.send({ say: \`Restored \${done.length}\${failed.length ? \`, \${failed.length} not\` : ""}.\` });
};
await win;
return "Closed.";
`;

const listBoards = `// Lists, page by page, the boards that view mode (the prototype) shows:
// boards with "Show in view mode" on, also boards inside other boards
// (with the board they are in). It changes nothing.
const pages = penpotUtils.getPages().map(({ id }) => {
  const page = penpotUtils.getPageById(id);
  const shown = penpotUtils.findShapes(s => s.type === "board" && s.showInViewMode, page.root);
  const label = b => (b.parent && b.parent.id !== page.root.id ? \`\${b.name} (in \${b.parent.name})\` : b.name);
  return { page: page.name, count: shown.length, boards: shown.map(label) };
});
return { total: pages.reduce((n, p) => n + p.count, 0), pages };
`;

const missingMains = `// Finds component copies whose main component cannot be found, for example
// after the library they came from was unlinked. "Show main component" and
// "Restore original component" do not work on these copies.
const broken = [];
for (const { id } of penpotUtils.getPages()) {
  const page = penpotUtils.getPageById(id);
  const copies = penpotUtils.findShapes(
    s => s.isComponentCopyInstance() && s.isComponentRoot(), page.root);
  for (const copy of copies) {
    let component = null;
    let main = null;
    try {
      component = copy.component();
      main = component ? component.mainInstance() : null;
    } catch {
      // Penpot throws here when the copy's library is no longer linked.
    }
    if (!component || !main) {
      broken.push({
        page: page.name,
        id: copy.id,
        name: copy.name,
        component: component ? component.name : null,
      });
    }
  }
}
console.log(\`\${broken.length} copies without a main component\`);
return broken;
`;

const renameSelection = `// Renames the selected layers, in the order they were selected.
// In the pattern, {name} is the old name and {n} the number.
const START = 1;
const DIGITS = 2;          // 2 → 01, 02, …

const layers = selection();
if (layers.length === 0) return "Select the layers to rename first.";
const PATTERN = await prompt(\`New name for \${layers.length} layers ({name} = old name, {n} = number)\`, "Item {n}");
if (PATTERN === null) return "Nothing changed.";
return layers.map((shape, i) => {
  const before = shape.name;
  const n = String(START + i).padStart(DIGITS, "0");
  shape.name = PATTERN.replaceAll("{name}", before).replaceAll("{n}", n);
  return { before, after: shape.name };
});
`;

const countByType = `// Counts the layers on the open page by type. Written in TypeScript:
// the editor checks the types; the script runs as JavaScript.
const counts: Record<string, number> = {};
const all: Shape[] = penpotUtils.findShapes(() => true, penpot.root);
for (const shape of all) {
  counts[shape.type] = (counts[shape.type] ?? 0) + 1;
}
return Object.entries(counts).sort((a, b) => b[1] - a[1]);

type Shape = import("@penpot/plugin-types").Shape;
`;

const introduction = `/*
Welcome to Script Console.

Scripts are JavaScript, or TypeScript (switch with JS / TS above). They run
in Penpot, on the open file, with the same globals as the Penpot MCP's
execute_code tool: penpot, penpotUtils, storage and console.

Run this script with ⌘↩ or the Run button.
*/
print(\`Today is \${new Date().toDateString()}\`);
if (penpot.currentPage) {
  print("This file:", penpot.currentFile?.name);
  print("This page:", penpot.currentPage.name);
  print("Selected layers:", selection().length);
  print("The viewport:", penpot.viewport.bounds);
} else {
  print("No file is open: ⌘P opens one.");
}

/*
How it works
• The ☰ menu lists your scripts, more examples and the API
  reference. ⚙ opens the settings.
• ☆ next to a script in the menu makes it a favourite: it comes first in
  the menu and in ⌘K. Drag favourites (or ⌥↑ ⌥↓) into your order.
• Type "penpot." to explore the API. Hover a name for its docs;
  ⌘-click it (or F12) to open it in the API reference.
• print() and console.log() show their values below, and next to
  the line that wrote them.
• \`return\` a value to see it below as a tree. Below it, the output lists
  the layers the run changed, created or deleted; click one to select it.
• The console line under the output runs a line on its own, e.g.
  selection().map(s => s.name). What it declares stays for the next line,
  _ is what the last run returned, $0 the selected layer, ↑ brings back
  earlier lines and ⇧↩ starts a new one. Click a layer in the output to
  select it in Penpot.
• \`await\` works at the top level. Ask with await confirm("…") or
  await prompt("…"); param("Name", "value") puts a setting above the editor.
• Code templates: type forsel, forpages, forfind, param, confirm, onsel,
  worker, window … and press ⇥ for ready-made code. A window
  (createWindow) looks like Penpot, light or dark.
• storage keeps values between runs while the plugin is open.
• A run is one undo step: ⌘Z in Penpot takes all of it back.
• Penpot lets a script change only the open page; open another
  with await penpot.openPage(page).
• Save a script with ⌘S. Export and import scripts in the menu.

On Penpot 2.20 and later, as a global plugin (for now Penpot allows that
only when Script Console is installed from localhost; see the README)
• Script Console stays open when you go to the dashboard or another file.
  The file's name is next to the script's: click it, or press ⌘P, to find
  any file in your teams and open it.
• ⋯ › Run in several files runs the script in each file you tick, one
  after another, and comes back to this file.
• Scripts get penpotMgmt: teams, projects and files (see the examples
  that search every file or make a project from an outline).
• The status line says when Penpot has saved what a run changed.

Keyboard shortcuts (Ctrl instead of ⌘ on Windows and Linux)
  Run the script                       ⌘↩
  Run the selection or the line        ⌘⇧↩
  Stop a running script                ⌘.
  Save the script                      ⌘S
  Run a script by name                 ⌘K
  Open a file (Penpot 2.20 and later)  ⌘P
  Show or hide the menu                ⌃M
  Settings                             ⌘,
  Text bigger / smaller / normal       ⌘+  ⌘−  ⌘0
  All editor commands                  F1
  Go to definition                     F12  or  ⌘-click
  Peek definition                      ⌥F12
  Find / replace                       ⌘F  /  ⌥⌘F
  Go to a name in the script           ⇧⌘O
*/
return "Hello from Script Console";
`;

const createShapes = `// Makes a board with a grid of coloured rectangles in the middle of the view.
const COLS = 6;
const ROWS = 4;
const SIZE = 40;
const GAP = 8;

const board = penpot.createBoard();
board.name = "Swatches";
board.resize(COLS * (SIZE + GAP) + GAP, ROWS * (SIZE + GAP) + GAP);
const center = penpot.viewport.center;
board.x = Math.round(center.x - board.width / 2);
board.y = Math.round(center.y - board.height / 2);

for (let row = 0; row < ROWS; row++) {
  for (let col = 0; col < COLS; col++) {
    const rect = penpot.createRectangle();
    board.appendChild(rect);
    rect.name = \`Swatch \${row + 1}.\${col + 1}\`;
    rect.resize(SIZE, SIZE);
    // x and y are on the page; parentX / parentY are inside the board.
    rect.x = board.x + GAP + col * (SIZE + GAP);
    rect.y = board.y + GAP + row * (SIZE + GAP);
    rect.borderRadius = 6;
    rect.fills = [{ fillColor: hsl((col / COLS) * 360, 70, 35 + row * 12), fillOpacity: 1 }];
  }
}
penpot.selection = [board];
return board;

function hsl(h, s, l) {
  s /= 100;
  l /= 100;
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, "0");
  };
  return \`#\${f(0)}\${f(8)}\${f(4)}\`;
}
`;

const selectImages = `// Selects every layer on this page that shows an image: image layers and
// layers with an image fill. Then zooms to them.
const images = penpotUtils.findShapes(
  s => s.type === "image" || (Array.isArray(s.fills) && s.fills.some(f => f.fillImage)),
  penpot.currentPage.root);
penpot.selection = images;
if (images.length > 0) penpot.viewport.zoomIntoView(images);
return \`\${images.length} layers with images selected\`;
`;

const zoomToSelection = `// Zooms to the selection, or to everything when nothing is selected.
const shapes = selection();
if (shapes.length === 0) {
  penpot.viewport.zoomToFitAll();
  print("Nothing selected: showing everything.");
} else {
  penpot.viewport.zoomIntoView(shapes);
}
return { zoom: penpot.viewport.zoom, center: penpot.viewport.center };
`;

const trimText = `// Tidies the text of text layers: no spaces at the start or end of a line,
// no double spaces. Works on the selection, or on the whole page.
// Note: a text with mixed styles gets the style of its first character.
const scope = selection().length > 0 ? selection() : [penpot.currentPage.root];
const texts = scope
  .flatMap(s => [s, ...penpotUtils.findShapes(() => true, s)])
  .filter(s => s.type === "text");

const changed = [];
for (const text of texts) {
  const tidy = text.characters
    .split("\\n")
    .map(line => line.replace(/[ \\t]+/g, " ").trim())
    .join("\\n")
    .trim();
  if (tidy !== text.characters) {
    changed.push({ before: text.characters, after: tidy });
    text.characters = tidy;
  }
}
print(\`\${changed.length} of \${texts.length} text layers changed\`);
return changed;
`;

const structure = `// Shows how the selected layers are built: names, types, layouts and the
// components they come from, three levels deep.
const shapes = selection();
if (shapes.length === 0) return "Select a layer first.";
return shapes.map(s => penpotUtils.shapeStructure(s, 3));
`;

const tokens = `// Lists the design tokens of this file by set and type.
const overview = penpotUtils.tokenOverview();
if (Object.keys(overview).length === 0) return "This file has no tokens.";
return overview;
`;

const timers = `// Counts to 10, once a second. Press Stop (⌘.) to end it early:
// Stop also cancels any timers the script set.
for (let i = 1; i <= 10; i++) {
  print(\`tick \${i}\`);
  await sleep(1000);
}
return "done";

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
`;

const storageExample = `// \`storage\` keeps its contents between runs while the plugin is open.
// Run this a few times.
storage.runs = (storage.runs ?? 0) + 1;
storage.firstRun ??= new Intl.DateTimeFormat(undefined, { timeStyle: "medium" }).format(new Date());
return storage;
`;

const consoleExample = `// What the console can do. Everything also shows next to its line.
console.log("A line with a value:", { a: 1, b: [1, 2, 3] });
console.info("Information");
console.warn("A warning");
console.error("An error (the script goes on)");

console.group("A group");
console.log("inside the group");
console.groupEnd();

console.time("loop");
let sum = 0;
for (let i = 0; i < 100000; i++) sum += i;
console.timeEnd("loop");

for (const name of ["a", "b", "a"]) console.count(name);
console.table([{ name: "Board", w: 100 }, { name: "Text", w: 40 }]);
console.assert(sum > 0, "never shown");
console.assert(sum < 0, "shown, because the assertion fails");
`;

const runaway = `// @timeout 3
// A loop that never ends. It freezes Penpot, so Script Console stops it
// after 3 s, as set in the first line (the default is 10 s), and points
// at the loop. \`// @timeout off\` would let it run.
let i = 0;
while (true) {
  i++;
}
`;

const dialogs = `// Asks in the panel below, then adds a text layer.
const words = await prompt("What should the text say?", "Hello, Penpot");
if (words === null) return "Cancelled.";
if (!(await confirm(\`Add a text layer "\${words}" to this page?\`))) return "Nothing added.";

const text = penpot.createText(words);
if (!text) throw new Error("Penpot could not make the text layer.");
const center = penpot.viewport.center;
text.x = Math.round(center.x - text.width / 2);
text.y = Math.round(center.y - text.height / 2);
penpot.selection = [text];
return text;
`;

const fetchExample = `// Gets JSON from the web. In Penpot's sandbox, fetch sends no cookies and
// always an empty Authorization header. So the server must allow requests
// from Penpot (CORS) including that header; most public APIs do.
const response = await fetch("https://jsonplaceholder.typicode.com/users");
if (!response.ok) throw new Error(\`HTTP \${response.status} \${response.statusText}\`);
const users = await response.json();
console.table(users.map(u => ({ name: u.name, city: u.address.city })));
return users.map(u => u.name);
`;

const scatter = `// Scatters circles with Poisson-disc sampling: random, but no two closer
// than R. Makes a new board in the middle of the view.
const W = 400;
const H = 300;
const R = 26;

const board = penpot.createBoard();
board.name = "Scatter";
board.resize(W, H);
const center = penpot.viewport.center;
board.x = Math.round(center.x - W / 2);
board.y = Math.round(center.y - H / 2);
board.fills = [{ fillColor: "#18181a", fillOpacity: 1 }];

const points = poissonDisc(W, H, R);
for (const [x, y] of points) {
  const d = 6 + Math.random() * 12;
  const dot = penpot.createEllipse();
  board.appendChild(dot);
  dot.resize(d, d);
  dot.x = board.x + x - d / 2;
  dot.y = board.y + y - d / 2;
  dot.fills = [{ fillColor: "#7efff5", fillOpacity: 0.4 + Math.random() * 0.6 }];
}
penpot.selection = [board];
return \`\${points.length} circles\`;

// Bridson's algorithm: grow from active points, try K candidates around each.
function poissonDisc(width, height, r, k = 30) {
  const cell = r / Math.SQRT2;
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const grid = new Array(cols * rows).fill(null);
  const result = [];
  const active = [];
  const add = (p) => {
    result.push(p);
    active.push(p);
    grid[Math.floor(p[1] / cell) * cols + Math.floor(p[0] / cell)] = p;
  };
  add([Math.random() * width, Math.random() * height]);
  while (active.length > 0) {
    const i = Math.floor(Math.random() * active.length);
    const [px, py] = active[i];
    let found = false;
    for (let n = 0; n < k; n++) {
      const a = Math.random() * 2 * Math.PI;
      const dist = r * (1 + Math.random());
      const x = px + Math.cos(a) * dist;
      const y = py + Math.sin(a) * dist;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const gx = Math.floor(x / cell);
      const gy = Math.floor(y / cell);
      let ok = true;
      for (let yy = Math.max(0, gy - 2); ok && yy <= Math.min(rows - 1, gy + 2); yy++) {
        for (let xx = Math.max(0, gx - 2); xx <= Math.min(cols - 1, gx + 2); xx++) {
          const q = grid[yy * cols + xx];
          if (q && (q[0] - x) ** 2 + (q[1] - y) ** 2 < r * r) {
            ok = false;
            break;
          }
        }
      }
      if (ok) {
        add([x, y]);
        found = true;
        break;
      }
    }
    if (!found) active.splice(i, 1);
  }
  return result;
}
`;

const sendJson = `// Sends JSON with POST and reads the answer. This test server echoes what
// it got and adds an id. Here it gets the names of the selected layers.
const response = await fetch("https://jsonplaceholder.typicode.com/posts", {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=UTF-8" },
  body: JSON.stringify({ title: "Layers", layers: selection().map(s => s.name) }),
});
if (!response.ok) throw new Error(\`HTTP \${response.status} \${response.statusText}\`);
return await response.json();
`;

const webImages = `// Puts photos from the web into rectangles. penpot.uploadMediaUrl lets
// Penpot's server get each image, so the site needs no CORS.
const COLS = 3;
const ROWS = 2;
const W = 160;
const H = 120;
const GAP = 12;

const board = penpot.createBoard();
board.name = "Photos";
board.resize(COLS * (W + GAP) + GAP, ROWS * (H + GAP) + GAP);
const center = penpot.viewport.center;
board.x = Math.round(center.x - board.width / 2);
board.y = Math.round(center.y - board.height / 2);

const uploads = [];
for (let i = 0; i < COLS * ROWS; i++) {
  const rect = penpot.createRectangle();
  board.appendChild(rect);
  rect.name = \`Photo \${i + 1}\`;
  rect.resize(W, H);
  rect.x = board.x + GAP + (i % COLS) * (W + GAP);
  rect.y = board.y + GAP + Math.floor(i / COLS) * (H + GAP);
  rect.borderRadius = 8;
  const url = \`https://picsum.photos/seed/penpot-\${i + 1}/\${W * 2}/\${H * 2}\`;
  uploads.push(
    penpot.uploadMediaUrl(rect.name, url).then(image => {
      rect.fills = [{ fillOpacity: 1, fillImage: image }];
    }),
  );
}
await Promise.all(uploads);
penpot.selection = [board];
return \`\${uploads.length} photos\`;
`;

const peopleCards = `// Turns JSON from a web API into a layout: one card per person, with
// photo, name and city. The people are made up, by randomuser.me.
const COUNT = 6;
const CARD_W = 190;
const CARD_H = 64;
const GAP = 12;

const response = await fetch(\`https://randomuser.me/api/?results=\${COUNT}&inc=name,picture,location&noinfo\`);
if (!response.ok) throw new Error(\`HTTP \${response.status} \${response.statusText}\`);
const { results } = await response.json();

const board = penpot.createBoard();
board.name = "People";
board.resize(2 * CARD_W + 3 * GAP, Math.ceil(COUNT / 2) * (CARD_H + GAP) + GAP);
const center = penpot.viewport.center;
board.x = Math.round(center.x - board.width / 2);
board.y = Math.round(center.y - board.height / 2);
board.fills = [{ fillColor: "#eef0f2", fillOpacity: 1 }];

for (const [i, person] of results.entries()) {
  const x = board.x + GAP + (i % 2) * (CARD_W + GAP);
  const y = board.y + GAP + Math.floor(i / 2) * (CARD_H + GAP);
  const card = penpot.createBoard();
  board.appendChild(card);
  card.name = \`\${person.name.first} \${person.name.last}\`;
  card.resize(CARD_W, CARD_H);
  card.x = x;
  card.y = y;
  card.borderRadius = 10;
  card.fills = [{ fillColor: "#ffffff", fillOpacity: 1 }];

  const photo = penpot.createEllipse();
  card.appendChild(photo);
  photo.name = "Photo";
  photo.resize(44, 44);
  photo.x = x + 10;
  photo.y = y + 10;
  photo.fills = [{ fillColor: "#d1d5db", fillOpacity: 1 }];
  try {
    const image = await penpot.uploadMediaUrl(card.name, person.picture.medium);
    photo.fills = [{ fillOpacity: 1, fillImage: image }];
  } catch (e) {
    console.warn(\`No photo for \${card.name}:\`, e);
  }

  const name = penpot.createText(card.name);
  card.appendChild(name);
  name.x = x + 66;
  name.y = y + 14;
  name.fontSize = "14";
  const city = penpot.createText(person.location.city);
  card.appendChild(city);
  city.x = x + 66;
  city.y = y + 34;
  city.fontSize = "12";
  city.fills = [{ fillColor: "#6b7280", fillOpacity: 1 }];
}
penpot.selection = [board];
return board;
`;

const weather = `// Writes the weather of a city into the selected text layer, or into a new
// one. The data comes from open-meteo.com; it needs no key. fetchJson asks
// from the plugin window, because the geocoding API refuses Penpot's fetch.
const city = await prompt("Weather for which city?", "Berlin");
if (!city) return "Cancelled.";

const found = await fetchJson(
  \`https://geocoding-api.open-meteo.com/v1/search?count=1&name=\${encodeURIComponent(city)}\`);
const place = found.results?.[0];
if (!place) return \`No place called "\${city}".\`;
const { current: now } = await fetchJson(
  \`https://api.open-meteo.com/v1/forecast?latitude=\${place.latitude}&longitude=\${place.longitude}\` +
  "&current=temperature_2m,wind_speed_10m");
const line = \`\${place.name}: \${Math.round(now.temperature_2m)} °C, wind \${Math.round(now.wind_speed_10m)} km/h\`;

let text = selection().find(s => s.type === "text");
if (text) {
  text.characters = line;
} else {
  text = penpot.createText(line);
  const center = penpot.viewport.center;
  text.x = Math.round(center.x - text.width / 2);
  text.y = Math.round(center.y - text.height / 2);
}
penpot.selection = [text];
return line;
`;

const releases = `// The latest Penpot releases, from GitHub's public API. It needs no key
// for a few requests an hour.
const response = await fetch("https://api.github.com/repos/penpot/penpot/releases?per_page=8");
if (!response.ok) throw new Error(\`HTTP \${response.status} \${response.statusText}\`);
const list = await response.json();
console.table(list.map(r => ({ version: r.tag_name, date: r.published_at.slice(0, 10), preview: r.prerelease })));
return list.map(r => \`\${r.tag_name} (\${r.published_at.slice(0, 10)})\`);
`;

const sunflower = `// Places dots on a sunflower spiral: each one turned by the golden angle.
// It pauses every 50 dots, so Penpot stays responsive and Stop works.
const N = 240;
const SCALE = 9;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

const size = Math.ceil(SCALE * Math.sqrt(N)) * 2 + 40;
const board = penpot.createBoard();
board.name = "Sunflower";
board.resize(size, size);
const center = penpot.viewport.center;
board.x = Math.round(center.x - size / 2);
board.y = Math.round(center.y - size / 2);
board.fills = [{ fillColor: "#18181a", fillOpacity: 1 }];

for (let i = 0; i < N; i++) {
  const r = SCALE * Math.sqrt(i);
  const a = i * GOLDEN;
  const d = 4 + (i / N) * 8;
  const dot = penpot.createEllipse();
  board.appendChild(dot);
  dot.resize(d, d);
  dot.x = board.x + size / 2 + Math.cos(a) * r - d / 2;
  dot.y = board.y + size / 2 + Math.sin(a) * r - d / 2;
  dot.fills = [{ fillColor: hsl(30 + (i / N) * 30, 90, 40 + (i / N) * 25), fillOpacity: 1 }];
  if (i % 50 === 49) await new Promise(resolve => setTimeout(resolve));
}
penpot.selection = [board];
return \`\${N} dots\`;

function hsl(h, s, l) {
  s /= 100;
  l /= 100;
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, "0");
  };
  return \`#\${f(0)}\${f(8)}\${f(4)}\`;
}
`;

const arrangeGrid = `// Arranges the selected layers in a grid, in reading order (top to bottom,
// left to right), from where the selection starts. Layers in a flex or
// grid layout keep their place: the layout decides there.
const layers = selection();
if (layers.length < 2) return "Select two or more layers.";
const answer = await prompt("Columns and gap, e.g. 4, 16", \`\${Math.ceil(Math.sqrt(layers.length))}, 16\`);
if (answer === null) return "Nothing changed.";
const [cols, gap] = answer.split(/[\\s,]+/).map(Number);
if (!(cols >= 1) || !(gap >= 0)) throw new Error(\`"\${answer}" is not "columns, gap".\`);

const sorted = [...layers].sort((a, b) => a.y - b.y || a.x - b.x);
const cellW = Math.max(...sorted.map(s => s.width));
const cellH = Math.max(...sorted.map(s => s.height));
const left = Math.min(...sorted.map(s => s.x));
const top = Math.min(...sorted.map(s => s.y));
sorted.forEach((s, i) => {
  s.x = left + (i % cols) * (cellW + gap);
  s.y = top + Math.floor(i / cols) * (cellH + gap);
});
return \`\${sorted.length} layers in \${cols} columns\`;
`;

const randomColours = `// Gives each selected layer a random fill colour. Run it again for others;
// one ⌘Z in Penpot takes a run back.
const layers = selection().filter(s => s.type !== "group");
if (layers.length === 0) return "Select some layers first.";
for (const shape of layers) {
  const color = hsl(Math.random() * 360, 60 + Math.random() * 25, 45 + Math.random() * 15);
  shape.fills = [{ fillColor: color, fillOpacity: 1 }];
}
return layers.map(s => ({ name: s.name, color: s.fills[0].fillColor }));

function hsl(h, s, l) {
  s /= 100;
  l /= 100;
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, "0");
  };
  return \`#\${f(0)}\${f(8)}\${f(4)}\`;
}
`;

const sortLayers = `// Sorts the layers inside the selected board or group by name, with A at
// the top of the layers panel. Numbers sort naturally: 2 before 10.
const parent = selection(0);
if (!parent || !("children" in parent)) return "Select a board or group.";
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const sorted = [...parent.children].sort((a, b) => byName.compare(a.name, b.name));
// \`children\` runs from back to front, so the last name goes in first.
sorted.reverse().forEach((child, i) => parent.insertChild(i, child));
// Front to back, as the layers panel lists them:
return [...parent.children].reverse().map(c => c.name);
`;

const pseudoTranslate = `// Pseudo-translation: makes the text of the selected layers (or of the
// whole page) look like a translation, to see where the layout breaks
// before the real one arrives. Letters get accents ("Śéttîñĝš"), words get
// longer (German and French often run about 35 % longer than English), and
// brackets show where text is cut off: "[Śéééttîñĝš]". The original words
// are kept on each layer: "Put the originals back" restores them. Texts with
// several styles are left alone, since replacing their text would lose them.
const MODE = param("Do", "Pseudo-translate", { choices: ["Pseudo-translate", "Put the originals back"] });
const LONGER = param("Longer by (%)", 35, { min: 0, max: 100, step: 5 });
const BRACKETS = param("Brackets", true);

const KEY = "pseudo-original";
const scope = selection();
const texts = scope.length > 0
  ? [...new Map(scope.flatMap(s => [s, ...penpotUtils.findShapes(() => true, s)]).map(s => [s.id, s])).values()].filter(s => s.type === "text")
  : find(s => s.type === "text");
if (texts.length === 0) return scope.length > 0 ? "There is no text in the selection." : "There is no text on this page.";

if (MODE === "Put the originals back") {
  let back = 0;
  for (const t of texts) {
    const original = t.getPluginData(KEY);
    if (!original) continue;
    t.characters = original;
    t.setPluginData(KEY, "");
    back++;
  }
  return back > 0 ? \`\${back} texts back as they were\` : "None of these texts was pseudo-translated.";
}

const ACCENTS = {
  a: "á", b: "ƀ", c: "ç", d: "ď", e: "é", f: "ƒ", g: "ĝ", h: "ĥ", i: "î", j: "ĵ", k: "ķ", l: "ļ", n: "ñ",
  o: "ö", r: "ŕ", s: "š", t: "ţ", u: "ü", w: "ŵ", y: "ý", z: "ž",
  A: "Å", C: "Ç", D: "Ď", E: "É", G: "Ĝ", H: "Ĥ", I: "Î", J: "Ĵ", K: "Ķ", L: "Ļ", N: "Ñ", O: "Ö",
  R: "Ŕ", S: "Š", T: "Ţ", U: "Ü", W: "Ŵ", Y: "Ý", Z: "Ž",
};
// Longer: the vowels of the words doubled in turn until there are enough
// extra letters, so lines break much as they would in a longer language.
function pseudo(text) {
  const extra = Math.round(text.replace(/\\s/g, "").length * LONGER / 100);
  const parts = text.split(/(\\s+)/);
  // Planned on the words as they are: round 1 doubles each word's first
  // vowel, round 2 its second, and so on.
  const plan = parts.map(p => (/\\s/.test(p) ? null : [...p.matchAll(/[aeiouyAEIOUY]/g)].map(m => ({ at: m.index, times: 0 }))));
  let added = 0;
  for (let round = 0; added < extra && round < 6; round++) {
    for (const vowels of plan) {
      if (!vowels || vowels.length === 0 || added >= extra) continue;
      vowels[round % vowels.length].times++;
      added++;
    }
  }
  const longer = parts.map((p, i) => {
    if (!plan[i]) return p;
    let out = "", last = 0;
    for (const v of plan[i]) {
      out += p.slice(last, v.at + 1) + p[v.at].toLowerCase().repeat(v.times);
      last = v.at + 1;
    }
    return out + p.slice(last);
  }).join("");
  const out = [...longer].map(ch => ACCENTS[ch] ?? ch).join("");
  return BRACKETS ? \`[\${out}]\` : out;
}

let changed = 0;
const skipped = [];
for (const t of texts) {
  if ([t.fontFamily, t.fontSize, t.fontWeight, t.fills].includes("mixed")) {
    skipped.push(t.name);
    continue;
  }
  // The original is kept once, so a second run starts from it again.
  const original = t.getPluginData(KEY) || t.characters;
  t.setPluginData(KEY, original);
  t.characters = pseudo(original);
  changed++;
}
if (skipped.length > 0) print(\`Left alone, several styles: \${skipped.join(", ")}\`);
return \`\${changed} texts pseudo-translated. "Put the originals back" restores them.\`;
`;

const colourVision = `// Shows the selected board (or any layer) the way people with a colour
// vision deficiency see it, side by side: red-blind (protanopia), green-
// blind (deuteranopia), blue-blind (tritanopia) and no colour at all
// (achromatopsia). About one man in twelve sees one of the first two.
// The pictures are made in this browser (Machado, Oliveira and Fernandes
// 2009, full severity, in linear RGB) and come as one group next to the
// layer, each with its name above it. They are pictures, not layers to edit.
// Each kind with its colour matrix (on linear red, green, blue).
const KINDS = [
  ["Protanopia (red-blind)", param("Protanopia", true),
    [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998]],
  ["Deuteranopia (green-blind)", param("Deuteranopia", true),
    [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881]],
  ["Tritanopia (blue-blind)", param("Tritanopia", true),
    [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039]],
  ["Achromatopsia (no colour)", param("Achromatopsia", true),
    [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722]],
];
const chosen = KINDS.filter(([, on]) => on);
const scale = param("Scale", 1, { min: 0.5, max: 3, step: 0.5 });
const layer = selection(0);
if (!layer) return "Select a board or layer to see in other colour vision.";
if (chosen.length === 0) return "Switch on at least one kind.";

// Runs in a worker: each pixel to linear RGB, through the matrix, and back.
const simulate = (image, { m }) => {
  const d = image.data;
  const lin = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    lin[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  const back = c => {
    const v = Math.min(1, Math.max(0, c));
    return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  };
  for (let i = 0; i < d.length; i += 4) {
    const r = lin[d[i]], g = lin[d[i + 1]], b = lin[d[i + 2]];
    d[i] = back(m[0] * r + m[1] * g + m[2] * b);
    d[i + 1] = back(m[3] * r + m[4] * g + m[5] * b);
    d[i + 2] = back(m[6] * r + m[7] * g + m[8] * b);
  }
};

const GAP = 40;
const parts = [];
for (const [i, [name, , m]] of chosen.entries()) {
  print(\`\${name}…\`);
  const picture = await editImage(layer, simulate, { options: { m }, scale, name: \`\${layer.name} · \${name}\`, preview: false });
  picture.x = layer.x + (i + 1) * (layer.width + GAP);
  picture.y = layer.y;
  const label = Text(name, { name, x: picture.x, y: layer.y - 28, fontSize: "14" });
  parts.push(picture, label);
}
const group = Group({ name: \`\${layer.name} · colour vision\` }, ...parts);
penpot.selection = [group];
viewport.focus([layer, group]);
return \`\${chosen.length} views of "\${layer.name}" next to it\`;
`;

const translateTexts = `// Translations, there and back:
// - "Export the texts" saves the text of the selected boards (or the whole
//   page) as a CSV or JSON file: one row per text layer with its id, board,
//   layer name, the text, and an empty column for the language below.
//   Fill that column (by hand, with a translator, or a translation tool).
// - "Import translations" reads such a file back (choose it or paste it)
//   and puts each translation in: into copies of the boards, one per
//   language, next to the originals ("Copies of the boards"), or into the
//   texts themselves.
// Texts with several styles are left alone: replacing their text would
// lose the styles. Rows with an empty translation are skipped.
const MODE = param("Do", "Export the texts", { choices: ["Export the texts", "Import translations"] });
const LANGUAGE = param("Language (column)", "de");
const FORMAT = param("Export as", "CSV", { choices: ["CSV", "JSON"] });
const INTO = param("Put translations into", "Copies of the boards", { choices: ["Copies of the boards", "The texts themselves"] });

const root = penpot.currentPage.root;
const scope = selection().length > 0 ? selection() : [root];
const textsIn = s => [s, ...penpotUtils.findShapes(() => true, s)].filter(x => x.type === "text");
const boardOf = s => {
  let top = null;
  for (let p = s.parent; p && p.id !== root.id; p = p.parent) if (p.type === "board") top = p;
  return top;
};
const mixed = t => [t.fontFamily, t.fontSize, t.fontWeight, t.fills].includes("mixed");

if (MODE === "Export the texts") {
  const texts = [...new Map(scope.flatMap(textsIn).map(t => [t.id, t])).values()];
  if (texts.length === 0) return "There is no text here.";
  const rows = texts.map(t => ({ id: t.id, board: boardOf(t)?.name ?? "", layer: t.name, source: t.characters, [LANGUAGE]: "" }));
  const name = \`\${penpot.currentPage.name} texts\`.replace(/[\\\\/:*?"<>|]+/g, "-");
  if (FORMAT === "JSON") {
    download(\`\${name}.json\`, \`\${JSON.stringify(rows, null, 2)}\\n\`);
  } else {
    const cell = v => (/[",\\n\\r;]/.test(v) ? \`"\${v.replace(/"/g, '""')}"\` : v);
    const columns = Object.keys(rows[0]);
    download(\`\${name}.csv\`, \`\${[columns, ...rows.map(r => columns.map(c => r[c]))].map(r => r.map(v => cell(String(v))).join(",")).join("\\n")}\\n\`);
  }
  const skipped = texts.filter(mixed).length;
  return \`\${texts.length} texts saved\${skipped ? \` (\${skipped} with several styles: they will not be replaced)\` : ""}. Fill the "\${LANGUAGE}" column, then "Import translations".\`;
}

// --- import --------------------------------------------------------------
const win = createWindow({ title: "Translations to import", width: 420, height: 360 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  const area = el("textarea", { placeholder: "The exported CSV or JSON, with the translations filled in", style: {
    width: "100%", height: "180px", boxSizing: "border-box", font: "12px ui-monospace, monospace" } });
  const input = el("input", { type: "file", accept: ".csv,.json,.tsv,.txt", style: { display: "none" } });
  input.addEventListener("change", async () => { if (input.files[0]) area.value = await input.files[0].text(); });
  const button = (text, onclick) => el("button", { onclick, style: { padding: "6px 12px" } }, text);
  w.document.body.append(el("div", { style: { display: "grid", gap: "10px", padding: "14px" } },
    el("div", { style: { display: "flex", gap: "8px", alignItems: "center" } },
      button("Choose the file…", () => input.click()), el("span", { style: { opacity: ".7" } }, "or paste it:")),
    area, input,
    button("Import", () => { w.send(area.value); w.close(); })));
});
const source = await win.recv().catch(() => null);
if (!source || !source.trim()) return "Nothing imported.";

function parseCsv(textIn) {
  textIn = textIn.replace(/^﻿/, "");
  const firstLine = textIn.split(/\\r?\\n/, 1)[0];
  const sep = [",", ";", "\\t"].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows = [[]];
  let field = "", quoted = false;
  for (let i = 0; i < textIn.length; i++) {
    const ch = textIn[i];
    if (quoted) {
      if (ch === '"' && textIn[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === sep) { rows[rows.length - 1].push(field); field = ""; }
    else if (ch === "\\n" || ch === "\\r") {
      if (ch === "\\r" && textIn[i + 1] === "\\n") i++;
      rows[rows.length - 1].push(field); field = ""; rows.push([]);
    } else field += ch;
  }
  rows[rows.length - 1].push(field);
  const [head, ...body] = rows.filter(r => r.some(v => v.trim() !== ""));
  const columns = (head ?? []).map(c => c.trim());
  return body.map(r => Object.fromEntries(columns.map((c, i) => [c, r[i] ?? ""])));
}
let rows;
try {
  rows = source.trim().startsWith("[") ? JSON.parse(source) : parseCsv(source);
} catch (e) {
  return \`This is not the exported file: \${e.message}\`;
}
const column = rows.length > 0 && LANGUAGE in rows[0] ? LANGUAGE : null;
if (!column) return \`The file has no "\${LANGUAGE}" column. Set "Language (column)" to the column with the translations.\`;
const wanted = new Map(rows.filter(r => r.id && String(r[column] ?? "").trim() !== "").map(r => [r.id, String(r[column])]));
if (wanted.size === 0) return \`The "\${column}" column is empty.\`;

const page = penpot.currentPage;
let changed = 0;
const missing = [], skipped = [], made = [];
if (INTO === "The texts themselves") {
  for (const [id, text] of wanted) {
    const t = page.getShapeById(id);
    if (!t || t.type !== "text") missing.push(id);
    else if (mixed(t)) skipped.push(t.name);
    else {
      t.characters = text;
      changed++;
    }
  }
} else {
  // A copy of each board the texts are in, to the right of it; the copy's
  // texts are found by their place in the board.
  const boards = new Map();
  for (const id of wanted.keys()) {
    const t = page.getShapeById(id);
    const board = t && boardOf(t);
    if (!t) missing.push(id);
    else if (!board) skipped.push(\`\${t.name} (not in a board)\`);
    else boards.set(board.id, board);
  }
  for (const board of boards.values()) {
    const copy = board.clone();
    copy.name = \`\${board.name} · \${column}\`;
    copy.x = board.x + board.width + 80;
    copy.y = board.y;
    const originals = penpotUtils.findShapes(() => true, board);
    const copies = penpotUtils.findShapes(() => true, copy);
    originals.forEach((o, i) => {
      const text = wanted.get(o.id);
      const c = copies[i];
      if (text === undefined || !c || c.type !== "text") return;
      if (mixed(c)) skipped.push(o.name);
      else {
        c.characters = text;
        changed++;
      }
    });
    made.push(copy);
  }
  if (made.length > 0) {
    penpot.selection = made;
    viewport.focus(made);
  }
}
if (missing.length) print(\`Not on this page any more: \${missing.length} rows\`);
if (skipped.length) print(\`Left alone: \${skipped.join(", ")}\`);
return \`\${changed} texts in "\${column}"\${made.length ? \`, in \${made.length} board \${made.length === 1 ? "copy" : "copies"}\` : ""}\`;
`;

const spellCheck = `// Checks the spelling of the texts on this page (or in the selection) and
// lists the words it doesn't know in a window, with suggestions: click a
// suggestion to put it in, "Ignore" to leave that word alone for this run,
// a line to select its text. In a text with several styles the suggestions
// are only shown: putting one in would lose the styles.
// The checking runs in this browser with nspell (MIT) and Hunspell
// dictionaries from jsDelivr: dictionary-en (MIT and BSD), dictionary-en-gb
// (MIT and BSD) and dictionary-de (GPL), about 0.5 to 1 MB each. German
// compound words ("Rechnungsadresse") count as known when their parts are.
const LANGUAGE = param("Language", "English (US)", { choices: ["English (US)", "English (GB)", "German"] });
const ONLY_SELECTION = param("Only the selection", false);
const SKIP_CAPS = param("Skip words in capitals (PDF, API)", true);
const IGNORE = param("Ignore", "Penpot");

const DICTIONARIES = { "English (US)": "dictionary-en@4.0.0", "English (GB)": "dictionary-en-gb@3.0.0", German: "dictionary-de@3.0.0" };
const root = penpot.currentPage.root;
const scope = ONLY_SELECTION ? selection() : [root];
const texts = [...new Map(scope.flatMap(s => [s, ...penpotUtils.findShapes(() => true, s)]).filter(s => s.type === "text").map(s => [s.id, s])).values()];
if (texts.length === 0) return "There is no text here.";

print(\`Loading the \${LANGUAGE} dictionary…\`);
const w = createWorker(async w => {
  const nspell = await w.import("nspell@2.1.5");
  let spell = null, german = false;
  // German: a word made of known words is known too (with a joining s).
  const known = (word, depth = 0) => {
    if (spell.correct(word)) return true;
    if (!german || depth > 2 || word.length < 8) return false;
    for (let i = 3; i <= word.length - 3; i++) {
      const left = word.slice(0, i), rest = word.slice(i);
      const right = rest[0].toUpperCase() + rest.slice(1);
      const heads = [left, left.endsWith("s") ? left.slice(0, -1) : null, left.endsWith("es") ? left.slice(0, -2) : null].filter(Boolean);
      if (heads.some(h => h.length >= 3 && spell.correct(h[0].toUpperCase() + h.slice(1))) && known(right, depth + 1)) return true;
    }
    return false;
  };
  w.onrequest = async ({ data }) => {
    if (data.dictionary) {
      const base = \`https://cdn.jsdelivr.net/npm/\${data.dictionary}\`;
      const [aff, dic] = await Promise.all(["index.aff", "index.dic"].map(f => fetch(\`\${base}/\${f}\`).then(r => r.text())));
      spell = nspell({ aff, dic });
      german = data.dictionary.startsWith("dictionary-de");
      return true;
    }
    const ignore = new Set(data.ignore.map(s => s.toLowerCase()));
    const found = [];
    const suggestions = new Map();
    for (const { id, text } of data.texts) {
      for (const m of text.matchAll(/[\\p{L}][\\p{L}'’-]*[\\p{L}]|\\p{L}/gu)) {
        const word = m[0].replace(/[’]/g, "'");
        if (word.length < 2 || ignore.has(word.toLowerCase())) continue;
        if (data.skipCaps && word === word.toUpperCase()) continue;
        if (known(word) || word.split("-").every(p => p && known(p))) continue;
        if (!suggestions.has(word)) suggestions.set(word, spell.suggest(word).slice(0, 4));
        found.push({ id, word, at: m.index, suggestions: suggestions.get(word) });
      }
    }
    return found;
  };
});
await w.request({ dictionary: DICTIONARIES[LANGUAGE] });
const ignore = IGNORE.split(/[\\s,]+/).filter(Boolean);
const check = () => w.request({ texts: texts.map(t => ({ id: t.id, text: t.characters })), ignore, skipCaps: SKIP_CAPS });
const mixed = t => [t.fontFamily, t.fontSize, t.fontWeight, t.fills].includes("mixed");
let found = await check();
print(\`\${found.length} unknown words in \${new Set(found.map(f => f.id)).size} of \${texts.length} texts\`);
if (found.length === 0) {
  w.terminate();
  return "No spelling mistakes found.";
}
const textOf = id => texts.find(t => t.id === id);

const win = createWindow({ title: \`Spelling (\${LANGUAGE})\`, width: 460, height: 560 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; overflow: auto; padding: 4px 8px 12px; }
    .row { padding: 6px 6px; border-radius: 6px; cursor: pointer; }
    .row:hover { background: #8f9da322; }
    .row b { color: #e5484d; text-decoration: underline wavy #e5484d88; text-underline-offset: 3px; }
    .row small { opacity: .7; margin-left: 6px; }
    .fixes { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
    button { font: inherit; font-size: 11px; padding: 2px 8px; border-radius: 6px; border: 1px solid #8f9da388; background: transparent; color: inherit; cursor: pointer; }
    button.fix { border-color: #6911d4; }
    button:hover { border-color: #6911d4; color: #6911d4; }
    .none { opacity: .6; padding: 12px 6px; }
  \`));
  w.onmessage = ({ data: items }) => {
    w.document.body.replaceChildren();
    if (items.length === 0) w.document.body.append(el("div", { class: "none" }, "Nothing left."));
    items.forEach((f, i) => {
      const stop = fn => e => { e.stopPropagation(); fn(); };
      w.document.body.append(el("div", { class: "row", onclick: () => w.send({ select: f.id }) },
        el("b", null, f.word), el("small", null, f.layer),
        el("div", { class: "fixes" },
          ...f.suggestions.map(s => (f.mixed ? el("small", null, s) : el("button", { class: "fix", onclick: stop(() => w.send({ fix: i, to: s })) }, s))),
          el("button", { onclick: stop(() => w.send({ ignore: f.word })) }, "Ignore"))));
    });
  };
});
const show = () => win.send(found.map(f => ({ ...f, layer: textOf(f.id)?.name ?? "", mixed: mixed(textOf(f.id) ?? {}) })));
show();
let fixed = 0;
win.onmessage = async ({ data }) => {
  if (data.select) {
    const t = penpot.currentPage.getShapeById(data.select);
    if (t) {
      penpot.selection = [t];
      viewport.focus(t);
    }
    return;
  }
  if (data.ignore) ignore.push(data.ignore);
  if (data.fix !== undefined) {
    const f = found[data.fix];
    const t = f && penpot.currentPage.getShapeById(f.id);
    if (t && !mixed(t) && t.characters.slice(f.at, f.at + f.word.length) === f.word) {
      t.characters = t.characters.slice(0, f.at) + data.to + t.characters.slice(f.at + f.word.length);
      fixed++;
    }
  }
  found = await check();
  show();
};
await win;
w.terminate();
return { unknown: found.length, fixed };
`;

const chartFromTable = `// Draws a chart from a table as Penpot layers you can edit: bars, bars on
// their side, lines, or a donut. Paste the table (or choose a .csv file) in
// the window: the first column names the categories, each further column is
// a series ("Month, Sales, Costs"). The donut shows the first series.
// The colours come from the colour tokens of the active sets, if there are
// any ("Colours from tokens"), else from a palette. The chart lands in a new
// board in the middle of the view.
const KIND = param("Chart", "Bars", { choices: ["Bars", "Bars on their side", "Lines", "Donut"] });
const WIDTH = param("Width", 520, { min: 200, max: 2000, step: 20 });
const HEIGHT = param("Height", 320, { min: 160, max: 1400, step: 20 });
const FROM_TOKENS = param("Colours from tokens", true);
const VALUES = param("Values on the bars", true);

const SAMPLE = "Month,Sales,Costs\\nJan,120,80\\nFeb,150,95\\nMar,170,90\\nApr,140,110\\nMay,210,120\\nJun,230,130";
const win = createWindow({ title: "Table for the chart", width: 420, height: 380 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  const area = el("textarea", { style: { width: "100%", height: "200px", boxSizing: "border-box", font: "12px ui-monospace, monospace" } });
  const input = el("input", { type: "file", accept: ".csv,.tsv,.txt,text/csv", style: { display: "none" } });
  input.addEventListener("change", async () => { if (input.files[0]) area.value = await input.files[0].text(); });
  const button = (text, onclick) => el("button", { onclick, style: { padding: "6px 12px" } }, text);
  w.onmessage = ({ data }) => (area.value = data);
  w.document.body.append(el("div", { style: { display: "grid", gap: "10px", padding: "14px" } },
    el("div", { style: { display: "flex", gap: "8px", alignItems: "center" } },
      button("Choose a .csv file…", () => input.click()), el("span", { style: { opacity: ".7" } }, "or paste the table:")),
    area, input,
    button("Make the chart", () => { w.send(area.value); w.close(); })));
});
win.send(SAMPLE);
const source = await win.recv().catch(() => null);
if (!source || !source.trim()) return "No table.";

// --- the table -----------------------------------------------------------------
function parseCsv(textIn) {
  textIn = textIn.replace(/^﻿/, "").trim();
  const firstLine = textIn.split(/\\r?\\n/, 1)[0];
  const sep = [",", ";", "\\t"].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  return textIn.split(/\\r?\\n/).filter(l => l.trim()).map(l => l.split(sep).map(v => v.trim().replace(/^"|"$/g, "")));
}
// 1,234.5 · 1.234,5 · 12,5 → numbers
const toNumber = v => {
  let s = String(v).replace(/[\\s%€$£]/g, "");
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (/^-?\\d+,\\d{1,2}$/.test(s)) s = s.replace(",", ".");
  else s = s.replace(/,/g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
};
const [head, ...rows] = parseCsv(source);
if (!head || head.length < 2 || rows.length === 0) return "The table needs a first row with names and a column of values.";
const categories = rows.map(r => r[0]);
const series = head.slice(1).map((name, i) => ({ name, values: rows.map(r => toNumber(r[i + 1] ?? "0")) }));

// --- colours -------------------------------------------------------------------
let palette = ["#3d5afe", "#f59f00", "#2f9e44", "#e03131", "#ae3ec9", "#12b886", "#fd7e14", "#1c7ed6"];
if (FROM_TOKENS) {
  try {
    const fromTokens = penpot.library.local.tokens.sets.filter(s => s.active).flatMap(s => s.tokens)
      .filter(t => t.type === "color" && /^#[0-9a-f]{6}$/i.test(t.resolvedValue ?? "")).map(t => t.resolvedValue.toLowerCase())
      .filter(hex => { const n = parseInt(hex.slice(1), 16), l = (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255; return l > 0.15 && l < 0.85; });
    const unique = [...new Set(fromTokens)];
    if (unique.length >= 2) palette = unique;
  } catch {
    // No tokens in this Penpot.
  }
}
const colourOf = i => palette[i % palette.length];

// --- drawing -------------------------------------------------------------------
const center = viewport.center;
const X = Math.round(center.x - WIDTH / 2), Y = Math.round(center.y - HEIGHT / 2);
const board = Board({ name: \`Chart · \${head.slice(1).join(", ")}\`, x: X, y: Y, width: WIDTH, height: HEIGHT, fills: [fill("#ffffff")] });
const parts = [];
const text = (s, x, y, size = 11, colour = "#868e96", name) => {
  const t = Text(String(s), { name: name ?? String(s), x: Math.round(x), y: Math.round(y), fontSize: String(size) });
  t.fills = [fill(colour)];
  parts.push(t);
  return t;
};
const rect = (name, x, y, w, h, colour, radius = 0) => {
  const r = Rectangle({ name, x: Math.round(x), y: Math.round(y), width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)), fills: [fill(colour)], borderRadius: radius });
  parts.push(r);
  return r;
};
const textWidth = (s, size = 11) => String(s).length * size * 0.55;
const nice = n => {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  return [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= n);
};
const label = n => (Math.abs(n) >= 1000 ? \`\${Math.round(n / 100) / 10}k\` : String(Math.round(n * 100) / 100));

// The legend: series, or for the donut the categories.
const legend = KIND === "Donut" ? categories : series.map(s => s.name);
let lx = X + 16;
legend.forEach((name, i) => {
  rect(\`Legend · \${name}\`, lx, Y + 16, 10, 10, colourOf(i), 2);
  text(name, lx + 14, Y + 12, 11, "#495057", \`Legend label · \${name}\`);
  lx += 14 + textWidth(name) + 18;
});

const top = Y + 44, bottom = Y + HEIGHT - 28, left = X + 48, right = X + WIDTH - 16;
if (KIND === "Donut") {
  const values = series[0].values.map(v => Math.max(0, v));
  const total = values.reduce((a, b) => a + b, 0) || 1;
  const R = Math.min(right - left, bottom - top) / 2, r = R * 0.6;
  const cx = (left + right) / 2, cy = (top + bottom) / 2;
  let a = -Math.PI / 2;
  values.forEach((v, i) => {
    const b = a + (v / total) * Math.PI * 2;
    const large = b - a > Math.PI ? 1 : 0;
    const p = (rad, ang) => \`\${(cx + rad * Math.cos(ang)).toFixed(2)} \${(cy + rad * Math.sin(ang)).toFixed(2)}\`;
    const slice = penpot.createPath();
    slice.name = \`Slice · \${categories[i]}\`;
    // A whole circle in one slice needs two arcs.
    slice.d = v >= total
      ? \`M \${p(R, 0)} A \${R} \${R} 0 1 1 \${p(R, Math.PI)} A \${R} \${R} 0 1 1 \${p(R, 0)} M \${p(r, 0)} A \${r} \${r} 0 1 0 \${p(r, Math.PI)} A \${r} \${r} 0 1 0 \${p(r, 0)} Z\`
      : \`M \${p(R, a)} A \${R} \${R} 0 \${large} 1 \${p(R, b)} L \${p(r, b)} A \${r} \${r} 0 \${large} 0 \${p(r, a)} Z\`;
    slice.fills = [fill(colourOf(i))];
    slice.strokes = [stroke("#ffffff", 2)];
    parts.push(slice);
    if (v / total >= 0.04) {
      const mid = (a + b) / 2, share = \`\${Math.round((v / total) * 100)} %\`;
      text(share, cx + (R + 16) * Math.cos(mid) - textWidth(share) / 2, cy + (R + 16) * Math.sin(mid) - 8, 11, "#495057", \`Share · \${categories[i]}\`);
    }
    a = b;
  });
  text(label(total), cx - textWidth(label(total), 20) / 2, cy - 14, 20, "#212529", "Total");
} else {
  const all = series.flatMap(s => s.values);
  const max = nice(Math.max(0, ...all));
  const across = KIND === "Bars on their side";
  // The value axis: 5 steps with grid lines.
  for (let k = 0; k <= 4; k++) {
    const v = (max / 4) * k;
    if (across) {
      const x = left + 40 + ((right - left - 40) * v) / max;
      rect(\`Grid · \${label(v)}\`, x, top, 1, bottom - top, "#e9ecef");
      text(label(v), x - textWidth(label(v)) / 2, bottom + 6);
    } else {
      const y = bottom - ((bottom - top) * v) / max;
      rect(\`Grid · \${label(v)}\`, left, y, right - left, 1, "#e9ecef");
      text(label(v), left - 8 - textWidth(label(v)), y - 8);
    }
  }
  const n = categories.length, m = series.length;
  if (KIND === "Lines") {
    const step = n > 1 ? (right - left - 20) / (n - 1) : 0;
    const xOf = j => left + 10 + j * step, yOf = v => bottom - ((bottom - top) * v) / max;
    categories.forEach((c, j) => text(c, xOf(j) - textWidth(c) / 2, bottom + 6));
    series.forEach((s, i) => {
      const path = penpot.createPath();
      path.name = \`Line · \${s.name}\`;
      path.d = s.values.map((v, j) => \`\${j === 0 ? "M" : "L"} \${xOf(j).toFixed(2)} \${yOf(v).toFixed(2)}\`).join(" ");
      path.fills = [];
      path.strokes = [stroke(colourOf(i), 2.5)];
      parts.push(path);
      s.values.forEach((v, j) => parts.push(Ellipse({ name: \`Point · \${s.name} · \${categories[j]}\`, x: Math.round(xOf(j) - 4), y: Math.round(yOf(v) - 4), width: 8, height: 8, fills: [fill("#ffffff")], strokes: [stroke(colourOf(i), 2)] })));
    });
  } else if (across) {
    const band = (bottom - top) / n, size = (band * 0.75) / m;
    categories.forEach((c, j) => {
      text(c, X + 8, top + j * band + band / 2 - 8, 11, "#495057");
      series.forEach((s, i) => {
        const v = s.values[j], w = ((right - left - 40) * Math.max(0, v)) / max;
        const y = top + j * band + band * 0.125 + i * size;
        rect(\`Bar · \${c} · \${s.name}\`, left + 40, y, w, size - 2, colourOf(i), 2);
        if (VALUES) text(label(v), left + 40 + w + 4, y + size / 2 - 8, 10, "#495057", \`Value · \${c} · \${s.name}\`);
      });
    });
  } else {
    const band = (right - left) / n, size = (band * 0.75) / m;
    categories.forEach((c, j) => {
      text(c, left + j * band + band / 2 - textWidth(c) / 2, bottom + 6);
      series.forEach((s, i) => {
        const v = s.values[j], h = ((bottom - top) * Math.max(0, v)) / max;
        const x = left + j * band + band * 0.125 + i * size;
        rect(\`Bar · \${c} · \${s.name}\`, x, bottom - h, size - 2, h, colourOf(i), 2);
        if (VALUES) text(label(v), x + (size - 2) / 2 - textWidth(label(v), 10) / 2, bottom - h - 15, 10, "#495057", \`Value · \${c} · \${s.name}\`);
      });
    });
  }
}
for (const p of parts) board.appendChild(p);
penpot.selection = [board];
viewport.focus(board);
return \`\${KIND} chart of \${series.length} \${series.length === 1 ? "series" : "series"} × \${categories.length} rows\`;
`;

const imagesShrink = `// Finds pictures stored much larger than they are shown, on this page (or
// in the selection), and makes them smaller, in a window: per picture or
// all at once. "Keep" is how much larger than shown a picture may stay:
// 2 keeps it sharp on screens with twice the pixels. A picture used by
// several layers is made just large enough for the largest of them. The
// smaller pictures are made in this browser and replace the old ones in
// their layers; ⌘Z in Penpot brings the old ones back. SVG and GIF
// pictures are left as they are.
const ONLY_SELECTION = param("Only the selection", false);
const KEEP = param("Keep (× the shown size)", 2, { min: 1, max: 4, step: 0.5 });
const FORMAT = param("Save as", "Same type", { choices: ["Same type", "WebP", "JPEG"] });
const QUALITY = param("Quality (JPEG, WebP)", 0.86, { min: 0.5, max: 1, step: 0.02 });

const root = penpot.currentPage.root;
const scope = ONLY_SELECTION ? selection() : [root];
if (scope.length === 0) return "Select the layers to look at, or switch \\"Only the selection\\" off.";
const layers = [...new Map(scope.flatMap(s => [s, ...penpotUtils.findShapes(() => true, s)]).map(s => [s.id, s])).values()];

// Each picture, with the layers that show it and the size it needs.
const pictures = new Map();
for (const s of layers) {
  for (const f of Array.isArray(s.fills) ? s.fills : []) {
    const img = f.fillImage;
    if (!img || /svg|gif/i.test(img.mtype ?? "")) continue;
    const need = Math.max((s.width * KEEP) / img.width, (s.height * KEEP) / img.height);
    const p = pictures.get(img.id) ?? { img, need: 0, layers: [] };
    p.need = Math.max(p.need, need);
    p.layers.push(s);
    pictures.set(img.id, p);
  }
}
const big = [...pictures.values()].filter(p => p.need < 0.75)
  .map(p => ({ ...p, to: { width: Math.max(1, Math.round(p.img.width * p.need)), height: Math.max(1, Math.round(p.img.height * p.need)) } }));
print(\`\${pictures.size} pictures, \${big.length} stored larger than needed\`);
if (big.length === 0) return pictures.size === 0 ? "No pictures here." : "No picture is stored much larger than it is shown.";
for (const p of big) p.bytes = await p.img.data();
const kb = n => (n >= 1e6 ? \`\${(n / 1e6).toFixed(1)} MB\` : \`\${Math.max(1, Math.round(n / 1000))} KB\`);

const w = createWorker(w => {
  w.onrequest = async ({ data }) => {
    const bitmap = await createImageBitmap(new Blob([data.bytes], { type: data.from }));
    const canvas = new OffscreenCanvas(data.width, data.height);
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, data.width, data.height);
    const blob = await canvas.convertToBlob({ type: data.to, quality: data.quality });
    return new Uint8Array(await blob.arrayBuffer());
  };
});
const typeFor = from => (FORMAT === "WebP" ? "image/webp" : FORMAT === "JPEG" ? "image/jpeg" : /png|webp|jpe?g/i.test(from ?? "") ? from : "image/png");

async function shrink(p) {
  const to = typeFor(p.img.mtype);
  const bytes = await w.request({ bytes: p.bytes, from: p.img.mtype ?? "image/png", to, width: p.to.width, height: p.to.height, quality: QUALITY });
  const img = await penpot.uploadMediaData(p.img.name ?? "picture", bytes, to);
  // The new picture, cropped and scaled the way the old one was.
  const replaced = { id: img.id, width: img.width, height: img.height, mtype: img.mtype ?? to, name: img.name, keepAspectRatio: p.img.keepAspectRatio ?? false };
  for (const layer of p.layers) {
    layer.fills = layer.fills.map(f => (f.fillImage?.id === p.img.id ? { ...f, fillImage: replaced } : f));
  }
  p.after = bytes.length;
  return bytes.length;
}

const rows = () => big.map((p, i) => ({
  i, done: p.after !== undefined,
  name: [...new Set(p.layers.map(l => l.name))].slice(0, 3).join(", ") + (p.layers.length > 3 ? \` +\${p.layers.length - 3}\` : ""),
  detail: \`\${p.img.width} × \${p.img.height}, \${kb(p.bytes.length)} → \${p.to.width} × \${p.to.height}\${p.after !== undefined ? \`, \${kb(p.after)}\` : ""}\`,
}));
const win = createWindow({ title: \`Pictures larger than shown · \${big.length}\`, width: 480, height: 480 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; overflow: auto; padding: 0 8px 12px; }
    .top { display: flex; gap: 8px; align-items: center; padding: 10px 6px; }
    .top span { flex: 1; opacity: .75; }
    .row { display: flex; gap: 8px; align-items: center; padding: 6px; border-radius: 6px; cursor: pointer; }
    .row:hover { background: #8f9da322; }
    .row div { flex: 1; min-width: 0; }
    .row small { display: block; opacity: .7; }
    .row.done small { color: #2b8a3e; opacity: 1; }
    button { font: inherit; font-size: 12px; padding: 4px 10px; border-radius: 6px; border: 1px solid #6911d4; background: #6911d4; color: #fff; cursor: pointer; }
    .row button { background: transparent; color: inherit; border-color: #8f9da388; }
  \`));
  w.onmessage = ({ data: items }) => {
    const left = items.filter(r => !r.done).length;
    w.document.body.replaceChildren(el("div", { class: "top" },
      el("span", null, left ? "Click a line to select its layers." : "All done."),
      ...(left ? [el("button", { onclick: e => { e.target.disabled = true; w.send({ all: true }); } }, \`Shrink all \${left}\`)] : [])),
      ...items.map(r => el("div", { class: r.done ? "row done" : "row", onclick: () => w.send({ select: r.i }) },
        el("div", null, el("b", null, r.name), el("small", null, r.detail)),
        ...(r.done ? [] : [el("button", { onclick: e => { e.stopPropagation(); e.target.disabled = true; w.send({ shrink: r.i }); } }, "Shrink")]))));
  };
});
win.send(rows());
let before = 0, after = 0;
win.onmessage = async ({ data }) => {
  if (data.select !== undefined) {
    penpot.selection = big[data.select].layers;
    viewport.focus(big[data.select].layers);
    return;
  }
  const todo = data.all ? big.filter(p => p.after === undefined) : [big[data.shrink]].filter(p => p && p.after === undefined);
  for (const p of todo) {
    before += p.bytes.length;
    after += await shrink(p);
    print(\`\${p.layers[0].name}: \${kb(p.bytes.length)} → \${kb(p.after)}\`);
    win.send(rows());
  }
};
await win;
w.terminate();
const done = big.filter(p => p.after !== undefined).length;
return done ? \`\${done} pictures smaller: \${kb(before)} → \${kb(after)}\` : \`\${big.length} pictures could be smaller; none changed\`;
`;

const fontFromBoards = `// Makes a font from the selected boards: each board is one glyph, drawn
// with filled shapes (paths, rectangles, ellipses, text; text is turned
// into outlines). The board's name says which character it is: "A", "ä",
// "U+00E4", "uni00E4" or a name with the code at the end ("heart · U+E001");
// any other name ("arrow-left") makes an icon on the private-use codes from
// U+E000. The em square is as tall as the tallest board, or "Em size" px;
// "Baseline above the bottom" sets where letters sit. The em is that many
// font units ("Units per em": 1000 as in most OpenType fonts, 2048 as in
// many TrueType ones); outlines are kept to one unit, so the boards' size
// in pixels doesn't matter. "Font to boards" makes such boards from a font
// and prints the settings that give it back.
// Strokes and pictures are not part of a glyph: outline strokes in Penpot
// first. You get a zip: the font (.otf), a CSS file and a preview page.
// The font is built in this browser with opentype.js (MIT) from jsDelivr.
const FAMILY = param("Font name", "My Font");
const BASELINE = param("Baseline above the bottom (px)", 0, { min: 0, max: 1000, step: 1 });
const OTHERS = param("Names that are not one character", "Icons from U+E000", { choices: ["Icons from U+E000", "Leave them out"] });
const UNITS_PER_EM = param("Units per em", "1000", { choices: ["1000", "2048", "4096"] });
const EM_SIZE = param("Em size (px, 0: the tallest board)", 0, { min: 0, max: 4000, step: 1 });

const boards = selection().filter(s => s.type === "board").sort((a, b) => a.y - b.y || a.x - b.x);
if (boards.length === 0) return "Select the boards to make glyphs of: one board per character.";
const TALLEST = Math.max(...boards.map(b => b.height));
const EM = EM_SIZE || TALLEST;
const UNITS = Number(UNITS_PER_EM), scale = UNITS / EM;

// Which character each board is.
let nextIcon = 0xe000;
const glyphs = [];
const skipped = [];
for (const board of boards) {
  const name = board.name.trim();
  const code = /(?:^|\\s)(?:U\\+|uni)([0-9a-f]{4,6})$/i.exec(name) ?? /^uni([0-9a-f]{4,6})$/i.exec(name);
  // "heart · U+E001": the icon is called "heart".
  const label = name.replace(/\\s*·?\\s*(?:U\\+|uni)[0-9a-f]{4,6}$/i, "") || name;
  let unicode = null;
  if (code) unicode = parseInt(code[1], 16);
  else if ([...name].length === 1) unicode = name.codePointAt(0);
  else if (OTHERS === "Icons from U+E000") unicode = nextIcon++;
  if (unicode === null) {
    skipped.push(name);
    continue;
  }
  if (glyphs.some(g => g.unicode === unicode)) {
    skipped.push(\`\${name} (U+\${unicode.toString(16).toUpperCase()} twice)\`);
    continue;
  }
  glyphs.push({ board, name, label, unicode });
}

// --- SVG to outlines ---------------------------------------------------------
const multiply = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
function parseTransform(text) {
  let m = [1, 0, 0, 1, 0, 0];
  for (const [, fn, args] of (text ?? "").matchAll(/(\\w+)\\s*\\(([^)]*)\\)/g)) {
    const v = args.split(/[\\s,]+/).filter(Boolean).map(Number);
    let t = [1, 0, 0, 1, 0, 0];
    if (fn === "matrix") t = v;
    else if (fn === "translate") t = [1, 0, 0, 1, v[0], v[1] ?? 0];
    else if (fn === "scale") t = [v[0], 0, 0, v[1] ?? v[0], 0, 0];
    else if (fn === "rotate") {
      const a = (v[0] * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      t = [c, s, -s, c, 0, 0];
      if (v.length === 3) t = multiply(multiply([1, 0, 0, 1, v[1], v[2]], t), [1, 0, 0, 1, -v[1], -v[2]]);
    } else if (fn === "skewX") t = [1, 0, Math.tan((v[0] * Math.PI) / 180), 1, 0, 0];
    else if (fn === "skewY") t = [1, Math.tan((v[0] * Math.PI) / 180), 0, 1, 0, 0];
    m = multiply(m, t);
  }
  return m;
}
const attrsOf = text => Object.fromEntries([...text.matchAll(/([\\w:-]+)\\s*=\\s*("([^"]*)"|'([^']*)')/g)].map(m => [m[1], m[3] ?? m[4]]));
const styleOf = (a, key) => {
  const m = new RegExp(\`(?:^|;)\\\\s*\${key}\\\\s*:\\\\s*([^;]+)\`).exec(a.style ?? "");
  return (m ? m[1] : a[key])?.trim();
};

// An arc as cubic curves (SVG's endpoint form).
function arcToCubics(x1, y1, rx, ry, angle, large, sweep, x2, y2) {
  if (!rx || !ry) return [["L", x2, y2]];
  const phi = (angle * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const xp = cos * dx + sin * dy, yp = -sin * dx + cos * dy;
  rx = Math.abs(rx); ry = Math.abs(ry);
  const lambda = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const sign = large === sweep ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const coef = sign * Math.sqrt(Math.max(0, num / (rx * rx * yp * yp + ry * ry * xp * xp)));
  const cxp = (coef * rx * yp) / ry, cyp = (-coef * ry * xp) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  let t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const parts = Math.ceil(Math.abs(dt) / (Math.PI / 2));
  const out = [];
  const step = dt / parts, k = (4 / 3) * Math.tan(step / 4);
  const at = t => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
  const tangent = t => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
  for (let i = 0; i < parts; i++) {
    const a = t1 + i * step, b = a + step;
    const [ax, ay] = at(a), [bx, by] = at(b), [tax, tay] = tangent(a), [tbx, tby] = tangent(b);
    out.push(["C", ax + k * tax, ay + k * tay, bx - k * tbx, by - k * tby, bx, by]);
  }
  return out;
}

// Path data → absolute M, L, C, Q, Z commands.
function pathCommands(d) {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\\d*\\.\\d+|\\d+\\.?)(?:e[-+]?\\d+)?/gi) ?? [];
  const out = [];
  let i = 0, cmd = "", x = 0, y = 0, sx = 0, sy = 0, lastC = null, lastQ = null;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[a-z]/i.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === "Z") { out.push(["Z"]); x = sx; y = sy; lastC = lastQ = null; continue; }
    if (C === "M") { x = num() + ox; y = num() + oy; sx = x; sy = y; out.push(["M", x, y]); cmd = rel ? "l" : "L"; lastC = lastQ = null; continue; }
    if (C === "L") { x = num() + ox; y = num() + oy; out.push(["L", x, y]); lastC = lastQ = null; continue; }
    if (C === "H") { x = num() + ox; out.push(["L", x, y]); lastC = lastQ = null; continue; }
    if (C === "V") { y = num() + oy; out.push(["L", x, y]); lastC = lastQ = null; continue; }
    if (C === "C" || C === "S") {
      let x1, y1;
      if (C === "C") { x1 = num() + ox; y1 = num() + oy; } else [x1, y1] = lastC ? [2 * x - lastC[0], 2 * y - lastC[1]] : [x, y];
      const x2 = num() + ox, y2 = num() + oy; x = num() + ox; y = num() + oy;
      out.push(["C", x1, y1, x2, y2, x, y]); lastC = [x2, y2]; lastQ = null; continue;
    }
    if (C === "Q" || C === "T") {
      let x1, y1;
      if (C === "Q") { x1 = num() + ox; y1 = num() + oy; } else [x1, y1] = lastQ ? [2 * x - lastQ[0], 2 * y - lastQ[1]] : [x, y];
      x = num() + ox; y = num() + oy;
      out.push(["Q", x1, y1, x, y]); lastQ = [x1, y1]; lastC = null; continue;
    }
    if (C === "A") {
      const rx = num(), ry = num(), rot = num(), large = num(), sweep = num(), nx = num() + ox, ny = num() + oy;
      out.push(...arcToCubics(x, y, rx, ry, rot, !!large, !!sweep, nx, ny));
      x = nx; y = ny; lastC = lastQ = null; continue;
    }
    i++; // Something unknown: step over it.
  }
  return out;
}
const K = 0.5522847498;
const ellipsePath = (cx, cy, rx, ry) =>
  \`M\${cx + rx},\${cy}C\${cx + rx},\${cy + K * ry} \${cx + K * rx},\${cy + ry} \${cx},\${cy + ry}C\${cx - K * rx},\${cy + ry} \${cx - rx},\${cy + K * ry} \${cx - rx},\${cy}\` +
  \`C\${cx - rx},\${cy - K * ry} \${cx - K * rx},\${cy - ry} \${cx},\${cy - ry}C\${cx + K * rx},\${cy - ry} \${cx + rx},\${cy - K * ry} \${cx + rx},\${cy}Z\`;
function rectPath(x, y, w, h, rx, ry) {
  rx = Math.min(rx || ry || 0, w / 2); ry = Math.min(ry || rx || 0, h / 2);
  if (!rx || !ry) return \`M\${x},\${y}H\${x + w}V\${y + h}H\${x}Z\`;
  return \`M\${x + rx},\${y}H\${x + w - rx}A\${rx},\${ry} 0 0 1 \${x + w},\${y + ry}V\${y + h - ry}A\${rx},\${ry} 0 0 1 \${x + w - rx},\${y + h}\` +
    \`H\${x + rx}A\${rx},\${ry} 0 0 1 \${x},\${y + h - ry}V\${y + ry}A\${rx},\${ry} 0 0 1 \${x + rx},\${y}Z\`;
}

// The filled shapes of a board's SVG as commands in font units.
function outlines(svg, height) {
  const SKIP = new Set(["defs", "clipPath", "mask", "pattern", "symbol", "linearGradient", "radialGradient", "filter", "style", "title", "desc"]);
  const stack = [{ m: [1, 0, 0, 1, 0, 0], fill: "none", skip: false }];
  const commands = [];
  let images = 0;
  // Whole units: opentype.js rounds each step of a curve on its own, and
  // with fractions the outline would drift a little along each contour.
  const toFont = ([x, y]) => [Math.round(x * scale), Math.round((height - BASELINE - y) * scale)];
  for (const [, close, name, rest, selfClose] of svg.matchAll(/<(\\/?)([a-zA-Z][\\w:.-]*)((?:\\s+[^\\s=>/]+(?:\\s*=\\s*(?:"[^"]*"|'[^']*'))?)*)\\s*(\\/?)>/g)) {
    if (close) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const a = attrsOf(rest);
    const top = stack[stack.length - 1];
    const fill = styleOf(a, "fill") ?? top.fill;
    const opacity = Number(styleOf(a, "fill-opacity") ?? 1);
    const here = { m: a.transform ? multiply(top.m, parseTransform(a.transform)) : top.m, fill, skip: top.skip || SKIP.has(name) };
    if (!selfClose) stack.push(here);
    if (here.skip || name === "svg") continue;
    if (name === "image") images++;
    if (fill === "none" || opacity === 0 || /frame-background/.test(a.class ?? "")) continue;
    let d = null;
    if (name === "path") d = a.d;
    else if (name === "rect") d = rectPath(+a.x || 0, +a.y || 0, +a.width || 0, +a.height || 0, +a.rx || 0, +a.ry || 0);
    else if (name === "circle") d = ellipsePath(+a.cx || 0, +a.cy || 0, +a.r || 0, +a.r || 0);
    else if (name === "ellipse") d = ellipsePath(+a.cx || 0, +a.cy || 0, +a.rx || 0, +a.ry || 0);
    else if (name === "polygon") d = \`M\${(a.points ?? "").trim()}Z\`;
    if (!d) continue;
    const at = ([x, y]) => toFont([here.m[0] * x + here.m[2] * y + here.m[4], here.m[1] * x + here.m[3] * y + here.m[5]]);
    for (const c of pathCommands(d)) {
      if (c[0] === "Z") commands.push(["Z"]);
      else if (c[0] === "C") commands.push(["C", ...at([c[1], c[2]]), ...at([c[3], c[4]]), ...at([c[5], c[6]])]);
      else if (c[0] === "Q") commands.push(["Q", ...at([c[1], c[2]]), ...at([c[3], c[4]])]);
      else commands.push([c[0], ...at([c[1], c[2]])]);
    }
  }
  return { commands, images };
}

// --- the boards as glyphs ----------------------------------------------------
const exportSvg = async board => {
  // Penpot exports what it has saved: right after a change, wait a moment.
  for (let tries = 0; ; tries++) {
    try {
      return await board.export({ type: "svg" });
    } catch (e) {
      if (tries >= 4) throw e;
      await sleep(1500);
    }
  }
};
const notes = [];
for (const g of glyphs) {
  print(\`\${g.name}…\`);
  const { svg, missing } = await outlineText(await exportSvg(g.board));
  const { commands, images } = outlines(svg, g.board.height);
  if (missing.length) notes.push(\`\${g.name}: no outlines for the font \${missing.join(", ")}\`);
  if (images) notes.push(\`\${g.name}: \${images} pictures left out\`);
  if (commands.length === 0) notes.push(\`\${g.name}: nothing filled, an empty glyph\`);
  g.commands = commands;
  g.advance = Math.round(g.board.width * scale);
}

// Icons keep their names in the font ("arrow-right"), unique; letters are "uni0041".
const taken = new Set();
for (const g of glyphs) {
  if (g.unicode < 0xe000 || g.unicode > 0xf8ff) continue;
  const base = g.label.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z]+|-+$/g, "");
  if (!base) continue;
  let name = base;
  for (let n = 2; taken.has(name); n++) name = \`\${base}.\${n}\`;
  taken.add(name);
  g.glyphName = name;
}

// opentype.js in a worker: contours turned so holes stay holes, then the font.
const w = createWorker(async w => {
  const lib = await w.import("opentype.js@1.3.4");
  const ot = lib.Font ? lib : lib.default;
  const contoursOf = commands => {
    const list = [];
    let cur = null;
    for (const c of commands) {
      if (c[0] === "M") { cur = { start: [c[1], c[2]], segs: [] }; list.push(cur); }
      else if (c[0] === "Z") cur = null;
      else if (cur) cur.segs.push(c);
    }
    return list.filter(k => k.segs.length > 0);
  };
  const points = k => {
    const pts = [k.start];
    let [x, y] = k.start;
    for (const s of k.segs) {
      if (s[0] === "L") pts.push([s[1], s[2]]);
      else if (s[0] === "Q") for (let t = 0.25; t <= 1; t += 0.25) pts.push([(1 - t) ** 2 * x + 2 * (1 - t) * t * s[1] + t * t * s[3], (1 - t) ** 2 * y + 2 * (1 - t) * t * s[2] + t * t * s[4]]);
      else if (s[0] === "C") for (let t = 0.25; t <= 1; t += 0.25) pts.push([(1 - t) ** 3 * x + 3 * (1 - t) ** 2 * t * s[1] + 3 * (1 - t) * t * t * s[3] + t ** 3 * s[5], (1 - t) ** 3 * y + 3 * (1 - t) ** 2 * t * s[2] + 3 * (1 - t) * t * t * s[4] + t ** 3 * s[6]]);
      [x, y] = s.slice(-2);
    }
    return pts;
  };
  const area = pts => pts.reduce((sum, [x, y], i) => { const [nx, ny] = pts[(i + 1) % pts.length]; return sum + x * ny - nx * y; }, 0) / 2;
  const inside = ([px, py], pts) => {
    let hit = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  };
  const reverse = k => {
    const ends = [k.start, ...k.segs.map(s => s.slice(-2))];
    const segs = [];
    for (let i = k.segs.length - 1; i >= 0; i--) {
      const s = k.segs[i], to = ends[i];
      if (s[0] === "L") segs.push(["L", ...to]);
      else if (s[0] === "Q") segs.push(["Q", s[1], s[2], ...to]);
      else segs.push(["C", s[3], s[4], s[1], s[2], ...to]);
    }
    return { start: ends[ends.length - 1], segs };
  };
  w.onrequest = ({ data }) => {
    const made = [new ot.Glyph({ name: ".notdef", advanceWidth: Math.round(data.units / 2), path: new ot.Path() })];
    if (!data.glyphs.some(g => g.unicode === 32)) made.push(new ot.Glyph({ name: "space", unicode: 32, advanceWidth: Math.round(data.units / 4), path: new ot.Path() }));
    for (const g of data.glyphs) {
      const contours = contoursOf(g.commands);
      const polys = contours.map(points);
      const path = new ot.Path();
      contours.forEach((k, i) => {
        // Inside an even number of others: an outer line (counter-clockwise).
        const depth = polys.filter((p, j) => j !== i && inside(polys[i][0], p)).length;
        if ((area(polys[i]) > 0) !== (depth % 2 === 0)) k = reverse(k);
        path.moveTo(...k.start);
        for (const s of k.segs) {
          if (s[0] === "L") path.lineTo(s[1], s[2]);
          else if (s[0] === "Q") path.quadraticCurveTo(s[1], s[2], s[3], s[4]);
          else path.curveTo(s[1], s[2], s[3], s[4], s[5], s[6]);
        }
        path.close();
      });
      const hex = g.unicode.toString(16).toUpperCase().padStart(4, "0");
      made.push(new ot.Glyph({ name: g.glyphName || \`uni\${hex}\`, unicode: g.unicode, advanceWidth: g.advance, path }));
    }
    const font = new ot.Font({ familyName: data.family, styleName: "Regular", unitsPerEm: data.units, ascender: data.ascender, descender: data.descender, glyphs: made });
    return new Uint8Array(font.toArrayBuffer());
  };
});
const otf = await w.request({
  family: FAMILY, units: UNITS, ascender: Math.round((TALLEST - BASELINE) * scale), descender: -Math.round(BASELINE * scale),
  glyphs: glyphs.map(({ unicode, advance, commands, glyphName }) => ({ unicode, advance, commands, glyphName })),
});
w.terminate();

// The zip: the font, CSS for it (a class per icon) and a preview page.
const file = FAMILY.replace(/[^\\w -]+/g, "").trim() || "font";
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "glyph";
const hex = u => u.toString(16).toUpperCase().padStart(4, "0");
const icons = glyphs.filter(g => g.unicode >= 0xe000 && g.unicode <= 0xf8ff);
const css = \`@font-face {\\n  font-family: "\${FAMILY}";\\n  src: url("\${file}.otf") format("opentype");\\n}\\n\` +
  (icons.length ? \`\\n.\${slug(FAMILY)} { font-family: "\${FAMILY}"; font-style: normal; line-height: 1; }\\n\${icons.map(g => \`.\${slug(FAMILY)}-\${slug(g.label)}::before { content: "\\\\\${hex(g.unicode).toLowerCase()}"; }\`).join("\\n")}\\n\` : "");
const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const html = \`<!doctype html>\\n<meta charset="utf-8">\\n<title>\${esc(FAMILY)}</title>\\n<link rel="stylesheet" href="\${file}.css">\\n<style>
  body { font-family: system-ui, sans-serif; margin: 2rem; color: #212529; }
  .sample { font: 56px "\${FAMILY}"; margin: 1rem 0 2rem; }
  .g { display: inline-grid; place-items: center; gap: 6px; width: 110px; height: 120px; margin: 6px; border: 1px solid #dee2e6; border-radius: 8px; }
  .g b { font: 48px/1 "\${FAMILY}"; }
  .g small { font-size: 11px; color: #868e96; text-align: center; }
</style>
<h1>\${esc(FAMILY)}</h1>
<div class="sample" contenteditable>\${glyphs.map(g => \`&#x\${hex(g.unicode)};\`).join("")}</div>
\${glyphs.map(g => \`<div class="g"><b>&#x\${hex(g.unicode)};</b><small>\${esc(g.label)}<br>U+\${hex(g.unicode)}</small></div>\`).join("\\n")}
\`;
download(\`\${file}.zip\`, { [\`\${file}.otf\`]: otf, [\`\${file}.css\`]: css, "preview.html": html });
if (skipped.length) print(\`Left out: \${skipped.join(", ")}\`);
if (notes.length) print(notes.join("\\n"));
return \`\${glyphs.length} glyphs in "\${FAMILY}", \${otf.length.toLocaleString()} bytes: \${file}.zip with the font, CSS and a preview\`;
`;

const glyphTemplate = `// Lays out empty boards to draw a font in: one per character, named by it,
// with guide lines for the baseline, x-height, cap height, ascender and
// descender. Draw each glyph with filled shapes, then select the boards and
// run "Make a font from boards" with "Baseline above the bottom" set to the
// number this prints. Any height works: the font scales it to its units
// per em (at 1000 px, with 1000 units, one pixel is one unit). The guide
// lines are only outlines (no fill) and are locked, so they stay out of
// the font and out of your way. Running it again replaces an earlier
// template that is still empty.
const CHARS = param("Characters", "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,:;!?-'\\"()&@");
const EM = param("Height (px)", 200, { min: 40, max: 1000, step: 10 });
const WIDTH = param("Width (× height)", 0.65, { min: 0.2, max: 1.5, step: 0.05 });
const COLUMNS = param("Columns", 13, { min: 1, max: 40, step: 1 });
const KEY = "glyph-template";

const chars = [...new Set([...CHARS].filter(c => c.trim()))];
if (chars.length === 0) return "Write the characters to make boards for.";
// Where the lines are, from the top of a board.
const descender = Math.round(EM * 0.2), baseline = EM - descender;
const lines = [
  ["ascender", baseline - Math.round(EM * 0.75), "#adb5bd"],
  ["cap height", baseline - Math.round(EM * 0.7), "#4dabf7"],
  ["x-height", baseline - Math.round(EM * 0.5), "#4dabf7"],
  ["baseline", baseline, "#fa5252"],
  ["descender", EM - 1, "#adb5bd"],
];

// An earlier template is replaced only where nothing was drawn yet.
const keep = [];
for (const old of penpotUtils.findShapes(s => s.getPluginData(KEY) === "board" || s.getPluginData(KEY) === "label", penpot.currentPage.root)) {
  const drawn = old.type === "board" && old.children.some(c => !c.getPluginData(KEY));
  if (drawn) keep.push(old.name);
  else old.remove();
}

const width = Math.round(EM * WIDTH), GAP = Math.round(EM * 0.25), LEFT = 110;
const center = viewport.center;
const X = Math.round(center.x - (Math.min(COLUMNS, chars.length) * (width + GAP)) / 2), Y = Math.round(center.y - EM / 2);
const made = [];
const todo = chars.filter(c => !keep.includes(c));
todo.forEach((c, i) => {
  const x = X + (i % COLUMNS) * (width + GAP), y = Y + Math.floor(i / COLUMNS) * (EM + GAP + 20);
  const board = Board({ name: c, x, y, width, height: EM, fills: [fill("#ffffff")] });
  board.setPluginData(KEY, "board");
  for (const [name, at, colour] of lines) {
    const guide = penpot.createPath();
    guide.name = \`guide · \${name}\`;
    guide.d = \`M\${x},\${y + at} L\${x + width},\${y + at}\`;
    guide.fills = [];
    guide.strokes = [stroke(colour, 1, name === "baseline" ? 1 : 0.7)];
    board.appendChild(guide);
    guide.blocked = true;
    guide.setPluginData(KEY, "guide");
  }
  made.push(board);
  // Each row gets the names of its lines on the left, outside the boards.
  if (i % COLUMNS === 0) {
    for (const [name, at, colour] of lines) {
      // Ascender and cap height are close: one name above its line, the other below.
      const dy = name === "ascender" ? -14 : name === "cap height" ? 1 : -7;
      const label = Text(name, { name: \`label · \${name}\`, x: x - LEFT, y: y + at + dy, fontSize: "10" });
      label.fills = [fill(colour)];
      label.setPluginData(KEY, "label");
    }
  }
});
viewport.focus(made.length ? made : penpot.currentPage.root.children);
if (keep.length) print(\`Kept, already drawn in: \${keep.join(" ")}\`);
print(\`For "Make a font from boards": Baseline above the bottom = \${descender}\`);
return \`\${made.length} glyph boards, \${EM} px high; the baseline is \${descender} px above the bottom\`;
`;

const iconsExport = `// Exports the selected boards as icons for code, in one zip:
// - svg/: each icon as an SVG optimised with SVGO (text turned into
//   outlines, width and height left to the code, the viewBox kept);
// - sprite.svg: all of them as <symbol>s, for <svg><use href="#icon-heart"/></svg>;
// - react/: a component per icon (<HeartIcon size={24} />) and an index;
// - preview.html: every icon with its name.
// With "One colour as currentColor", an icon drawn in a single colour takes
// the colour of the text around it (CSS color). SVGO 4.1 (MIT) runs in a
// worker, loaded from jsDelivr.
const CURRENT = param("One colour as currentColor", true);
const PREFIX = param("Prefix for ids", "icon-");
const NO_BACKGROUND = param("Leave out board backgrounds", true);
const boards = selection().filter(s => s.type === "board" || s.type === "group" || s.isComponentMainInstance?.());
if (boards.length === 0) return "Select the icons: boards (or groups), one per icon.";

const kebab = s => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "icon";
const pascal = s => kebab(s).split("-").map(p => p[0].toUpperCase() + p.slice(1)).join("").replace(/^(\\d)/, "Icon$1");
const exportSvg = async layer => {
  // Penpot exports what it has saved: right after a change, wait a moment.
  for (let tries = 0; ; tries++) {
    try {
      return await layer.export({ type: "svg" });
    } catch (e) {
      if (tries >= 4) throw e;
      await sleep(1500);
    }
  }
};

const w = createWorker(async w => {
  const { optimize } = await w.import("svgo@4.1.0/dist/svgo.browser.js");
  // Ids stay (clip paths and gradients point to them), with the icon's
  // name in front, so icons in one sprite don't clash.
  w.onrequest = ({ data }) => optimize(data.svg, {
    multipass: true,
    plugins: [
      "preset-default",
      "removeDimensions",
      { name: "removeAttrs", params: { attrs: ["class", "data-name"] } },
      "convertStyleToAttrs",
      { name: "prefixIds", params: { prefix: data.prefix, delim: "-" } },
    ],
  }).data;
});

const icons = [];
const used = new Set();
for (const layer of boards) {
  let name = kebab(layer.name);
  for (let n = 2; used.has(name); n++) name = \`\${kebab(layer.name)}-\${n}\`;
  used.add(name);
  print(\`\${name}…\`);
  let { svg: outlined } = await outlineText(await exportSvg(layer));
  if (NO_BACKGROUND) outlined = outlined.replace(/<rect\\b[^>]*class="[^"]*frame-background[^"]*"[^>]*\\/?>/g, "");
  let svg = await w.request({ svg: outlined, prefix: name });
  // One colour (black, say) for all of it: currentColor instead.
  const colours = new Set([...svg.matchAll(/(?:fill|stroke)="(#[0-9a-f]{3,8}|rgba?\\([^)]*\\)|[a-z]+)"/gi)].map(m => m[1].toLowerCase()).filter(c => c !== "none" && c !== "currentcolor"));
  if (CURRENT && colours.size === 1) {
    const only = [...colours][0];
    svg = svg.replace(new RegExp(\`(fill|stroke)="\${only.replace(/[()]/g, "\\\\$&")}"\`, "gi"), '$1="currentColor"');
  }
  const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1] ?? \`0 0 \${Math.round(layer.width)} \${Math.round(layer.height)}\`;
  const inner = svg.replace(/^[\\s\\S]*?<svg[^>]*>/, "").replace(/<\\/svg>\\s*$/, "");
  // The root's own fill ("none" in Penpot's SVGs) goes along: shapes with
  // only a stroke must not be filled.
  const rootFill = /<svg[^>]*\\sfill="([^"]*)"/.exec(svg)?.[1];
  icons.push({ name, component: \`\${pascal(layer.name)}Icon\`, svg, inner, viewBox, rootFill, colours: colours.size });
}
w.terminate();

// SVG markup → JSX: camelCase attributes, className, style objects.
const jsxAttr = a => ({ class: "className", "xlink:href": "xlinkHref", "xml:space": "xmlSpace" })[a] ?? a.replace(/[-:]([a-z])/g, (_, c) => c.toUpperCase());
const toJsx = markup => markup
  .replace(/\\s([a-zA-Z:-]+)="([^"]*)"/g, (all, a, v) => {
    if (a === "style") {
      const obj = v.split(";").map(p => p.split(":").map(s => s.trim())).filter(([k, val]) => k && val)
        .map(([k, val]) => \`\${jsxAttr(k)}: \${JSON.stringify(val)}\`).join(", ");
      return \` style={{ \${obj} }}\`;
    }
    return \` \${jsxAttr(a)}="\${v}"\`;
  })
  .replace(/<([a-zA-Z]+)([^>]*)\\/>/g, "<$1$2 />");

const files = {};
for (const i of icons) {
  files[\`svg/\${i.name}.svg\`] = \`\${i.svg}\\n\`;
  files[\`react/\${i.component}.tsx\`] = \`import type { SVGProps } from "react";

/** \${i.name} */
export function \${i.component}({ size = 24, ...props }: SVGProps<SVGSVGElement> & { size?: number | string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="\${i.viewBox}" width={size} height={size}\${i.rootFill ? \` fill="\${i.rootFill}"\` : ""} {...props}>
      \${toJsx(i.inner)}
    </svg>
  );
}
\`;
}
files["react/index.ts"] = \`\${icons.map(i => \`export { \${i.component} } from "./\${i.component}";\`).join("\\n")}\\n\`;
files["sprite.svg"] = \`<svg xmlns="http://www.w3.org/2000/svg" style="display: none">\\n\${icons.map(i => \`  <symbol id="\${PREFIX}\${i.name}" viewBox="\${i.viewBox}"\${i.rootFill ? \` fill="\${i.rootFill}"\` : ""}>\${i.inner}</symbol>\`).join("\\n")}\\n</svg>\\n\`;
files["preview.html"] = \`<!doctype html>\\n<meta charset="utf-8">\\n<title>Icons</title>\\n<style>
  body { font-family: system-ui, sans-serif; margin: 2rem; color: #212529; }
  .i { display: inline-grid; place-items: center; gap: 8px; width: 120px; height: 110px; margin: 6px; border: 1px solid #dee2e6; border-radius: 8px; color: #3d5afe; }
  .i svg { width: 36px; height: 36px; }
  .i small { font-size: 11px; color: #868e96; }
</style>
\${files["sprite.svg"]}<h1>\${icons.length} icons</h1>
\${icons.map(i => \`<div class="i"><svg><use href="#\${PREFIX}\${i.name}"/></svg><small>\${i.name}</small></div>\`).join("\\n")}
\`;
download("icons.zip", files);
const multi = icons.filter(i => i.colours > 1).map(i => i.name);
if (CURRENT && multi.length) print(\`More than one colour, kept as drawn: \${multi.join(", ")}\`);
return \`\${icons.length} icons in icons.zip: svg/, sprite.svg, react/ and preview.html\`;
`;

const appIcons = `// Makes every icon file an app or website needs from the selected board
// (best a square one, 1024 px or more), in one zip:
// - favicon.ico (16, 32 and 48 px), favicon-16.png, favicon-32.png;
// - apple-touch-icon.png (180 px) and ios/AppIcon-1024.png;
// - icon-192.png, icon-512.png and a maskable one with room around the
//   artwork, plus site.webmanifest that lists them;
// - android/mipmap-*/ic_launcher.png in the five densities;
// - head.html with the <link> tags for a page.
// iOS shows no transparency: give the board a background.
const NAME = param("App name", "My App");
const PADDING = param("Room around a maskable icon (%)", 10, { min: 0, max: 30, step: 1 });

const board = selection(0);
if (!board || board.type !== "board") return "Select one board: the icon.";
if (Math.abs(board.width - board.height) > 1) print(\`The board is \${Math.round(board.width)} × \${Math.round(board.height)}: the icons are square, so it is fitted.\`);
const exportPng = async (layer, scale) => {
  // Penpot exports what it has saved: right after a change, wait a moment.
  for (let tries = 0; ; tries++) {
    try {
      return await layer.export({ type: "png", scale });
    } catch (e) {
      if (tries >= 4) throw e;
      await sleep(1500);
    }
  }
};

// The board once, large, and every size made from it in a worker (sharper
// small sizes than exporting each, and a square canvas when it isn't one).
const big = await exportPng(board, Math.min(4, 1024 / Math.max(board.width, board.height)));
const w = createWorker(w => {
  w.onrequest = async ({ data }) => {
    const source = await createImageBitmap(new Blob([data.png], { type: "image/png" }));
    const out = {};
    for (const { key, size, pad, background } of data.sizes) {
      const canvas = new OffscreenCanvas(size, size);
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, size, size); }
      const room = size * (1 - 2 * pad), k = Math.min(room / source.width, room / source.height);
      const dw = source.width * k, dh = source.height * k;
      ctx.drawImage(source, (size - dw) / 2, (size - dh) / 2, dw, dh);
      out[key] = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
    }
    return out;
  };
});
const fills = Array.isArray(board.fills) ? board.fills.filter(f => f.fillColor) : [];
const background = fills.length ? fills[0].fillColor : "#ffffff";
const SIZES = [
  ["favicon-16.png", 16], ["favicon-32.png", 32], ["favicon-48", 48],
  ["apple-touch-icon.png", 180], ["ios/AppIcon-1024.png", 1024],
  ["icon-192.png", 192], ["icon-512.png", 512],
  ["android/mipmap-mdpi/ic_launcher.png", 48], ["android/mipmap-hdpi/ic_launcher.png", 72],
  ["android/mipmap-xhdpi/ic_launcher.png", 96], ["android/mipmap-xxhdpi/ic_launcher.png", 144],
  ["android/mipmap-xxxhdpi/ic_launcher.png", 192],
].map(([key, size]) => ({ key, size, pad: 0, background: /apple|ios\\//.test(key) ? background : null }));
SIZES.push({ key: "icon-512-maskable.png", size: 512, pad: PADDING / 100, background });
const pngs = await w.request({ png: big, sizes: SIZES });
w.terminate();

// favicon.ico: a small header, then the PNGs of 16, 32 and 48 px as they are.
function ico(images) {
  const head = 6 + 16 * images.length;
  const total = head + images.reduce((n, i) => n + i.png.length, 0);
  const bytes = new Uint8Array(total), view = new DataView(bytes.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, images.length, true);
  let offset = head;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    bytes[at] = size >= 256 ? 0 : size;
    bytes[at + 1] = size >= 256 ? 0 : size;
    view.setUint16(at + 4, 1, true);
    view.setUint16(at + 6, 32, true);
    view.setUint32(at + 8, png.length, true);
    view.setUint32(at + 12, offset, true);
    bytes.set(png, offset);
    offset += png.length;
  });
  return bytes;
}
const files = Object.fromEntries(Object.entries(pngs).filter(([k]) => k !== "favicon-48"));
files["favicon.ico"] = ico([16, 32, 48].map(size => ({ size, png: pngs[size === 48 ? "favicon-48" : \`favicon-\${size}.png\`] })));
files["site.webmanifest"] = \`\${JSON.stringify({
  name: NAME, short_name: NAME, display: "standalone", background_color: background, theme_color: background,
  icons: [
    { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
    { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    { src: "/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
}, null, 2)}\\n\`;
files["head.html"] = \`<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="\${background}">
\`;
const zip = \`\${NAME.replace(/[^\\w -]+/g, "").trim() || "app"} icons.zip\`;
download(zip, files);
return \`\${Object.keys(files).length} files in "\${zip}"\`;
`;

const fontToBoards = `// Turns a font into boards: one per character, named by it, with the
// glyph as an editable path, the board as wide as the glyph's advance and
// guide lines for the baseline, x-height and cap height. Change the
// letters, then select the boards and run "Make a font from boards" with
// the settings this prints, and you get the font back. Characters a name
// can't show (spaces, marks, "/") are named by their code ("U+0301");
// icons on the private-use codes "name · U+E001". Reads .otf, .ttf, .woff
// and .woff2 with fontkit (MIT) from jsDelivr; the file stays in this
// browser. Up to 500 characters at a time (about half a second each).
const CHARS = param("Characters (empty: all in the font)", "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789");
const EM = param("Em size (px)", 200, { min: 20, max: 2000, step: 10 });
const COLUMNS = param("Columns", 13, { min: 1, max: 40, step: 1 });
const GUIDES = param("Guide lines", true);
const MAX = 500;
const KEY = "font-to-boards";

const win = createWindow({ title: "Font to boards", width: 340, height: 170 }, w => {
  const options = w.recv();
  const fontkit = w.import("fontkit@3.0.0");
  const input = w.createElement("input", { type: "file", accept: ".otf,.ttf,.woff,.woff2", style: { display: "none" } });
  const status = w.createElement("p", { style: { margin: 0, color: "#868e96" } });
  input.addEventListener("change", async () => {
    const file = input.files[0];
    if (!file) return;
    status.textContent = \`Reading \${file.name}…\`;
    try {
      const { chars, max } = await options;
      let font = (await fontkit).create(new Uint8Array(await file.arrayBuffer()));
      if (font.fonts) font = font.fonts[0];
      const has = new Set(font.characterSet);
      // The characters asked for, else all but control characters.
      const wanted = chars.length ? chars : [...has].filter(c => c > 0x20 && (c < 0x7f || c > 0x9f)).sort((a, b) => a - b);
      const missing = wanted.filter(c => !has.has(c));
      const list = wanted.filter(c => has.has(c));
      const letters = { moveTo: "M", lineTo: "L", quadraticCurveTo: "Q", bezierCurveTo: "C", closePath: "Z" };
      const glyphs = list.slice(0, max).map(cp => {
        const g = font.glyphForCodePoint(cp);
        return { cp, name: g.name ?? "", advance: g.advanceWidth, commands: g.path.commands.map(c => [letters[c.command], ...c.args]) };
      });
      w.send({
        family: font.familyName, style: font.subfamilyName, units: font.unitsPerEm,
        ascent: font.ascent, descent: font.descent, capHeight: font.capHeight || 0, xHeight: font.xHeight || 0,
        glyphs, missing, more: Math.max(0, list.length - max),
      });
    } catch (e) {
      w.send({ error: \`Could not read \${file.name}: \${e.message}\` });
    }
    w.close();
  });
  w.document.body.append(w.createElement("div", { style: { display: "grid", gap: "10px", padding: "14px" } },
    w.createElement("p", { style: { margin: 0 } }, "Choose a font file: .otf, .ttf, .woff or .woff2."),
    input,
    w.createElement("button", { onclick: () => input.click(), style: { padding: "8px 12px" } }, "Choose a font…"),
    status));
});
win.send({ chars: [...new Set([...CHARS].filter(c => c.trim()).map(c => c.codePointAt(0)))], max: MAX });
const font = await win.recv().catch(() => null);
if (!font) return "No font chosen.";
if (font.error) return font.error;
if (font.glyphs.length === 0) return \`\${font.family} has none of these characters.\`;

// The boards reach from the highest point to the lowest one, so accents and
// descenders fit; the baseline sits that far above the bottom.
const s = EM / font.units;
let top = font.ascent, bottom = font.descent;
for (const g of font.glyphs) for (const c of g.commands) for (let i = 2; i < c.length; i += 2) {
  top = Math.max(top, c[i]);
  bottom = Math.min(bottom, c[i]);
}
const height = Math.ceil((top - bottom) * s);
const baseline = Math.round(-bottom * s);
const r = n => Math.round(n * 100) / 100;

// A board's name: the character, or its code where a name can't show it.
const hex = cp => cp.toString(16).toUpperCase().padStart(4, "0");
const nameOf = g => {
  const ch = String.fromCodePoint(g.cp);
  if (g.cp >= 0xe000 && g.cp <= 0xf8ff) return g.name && g.name !== ".notdef" ? \`\${g.name} · U+\${hex(g.cp)}\` : \`U+\${hex(g.cp)}\`;
  // Spaces, marks and "/" (Penpot reads it as a path in a name).
  if (/^[\\s\\p{M}\\p{C}/]$/u.test(ch)) return \`U+\${hex(g.cp)}\`;
  return ch;
};

// Right of everything on the page, in rows.
const all = penpot.currentPage.root.children;
const X = all.length ? Math.round(Math.max(...all.map(a => a.x + a.width)) + 200) : 0;
const Y = all.length ? Math.round(Math.min(...all.map(a => a.y))) : 0;
const GAP = Math.max(24, Math.round(EM * 0.2));
const guides = [
  ["cap height", font.capHeight, "#4dabf7"],
  ["x-height", font.xHeight, "#4dabf7"],
  ["baseline", 0, "#fa5252"],
].filter(([name, at]) => name === "baseline" || at > 0);
const boards = [];
let x = X, y = Y;
// A short pause now and then: Penpot stays responsive with hundreds of boards.
let rested = Date.now();
for (const [i, g] of font.glyphs.entries()) {
  if (i > 0 && i % COLUMNS === 0) {
    x = X;
    y += height + GAP;
  }
  const width = Math.max(1, r(g.advance * s));
  const board = Board({ name: nameOf(g), x, y, width, height, fills: [fill("#ffffff")] });
  board.setPluginData(KEY, font.family);
  // Font units (y up from the baseline) to the page.
  const at = (fx, fy) => \`\${r(x + fx * s)},\${r(y + height - baseline - fy * s)}\`;
  const d = g.commands.map(([c, ...v]) => c + v.reduce((out, n, j) => (j % 2 ? out : [...out, at(n, v[j + 1])]), []).join(" ")).join(" ");
  if (g.commands.length) {
    const path = penpot.createPath();
    path.name = "glyph";
    path.d = d;
    path.fills = [fill("#000000")];
    path.strokes = [];
    board.appendChild(path);
  }
  if (GUIDES) {
    for (const [name, units, colour] of guides) {
      const line = penpot.createPath();
      const gy = r(y + height - baseline - units * s);
      line.name = \`guide · \${name}\`;
      line.d = \`M\${x},\${gy} L\${r(x + width)},\${gy}\`;
      line.fills = [];
      line.strokes = [stroke(colour, 1, name === "baseline" ? 1 : 0.7)];
      board.appendChild(line);
      line.blocked = true;
      line.setPluginData(KEY, "guide");
    }
  }
  boards.push(board);
  x += width + GAP;
  if (Date.now() - rested > 300) {
    await sleep(1);
    rested = Date.now();
  }
  if ((i + 1) % 50 === 0 && i + 1 < font.glyphs.length) print(\`\${i + 1} of \${font.glyphs.length} boards…\`);
}
penpot.selection = boards;
viewport.focus(boards);

if (font.missing.length) print(\`Not in the font: \${font.missing.map(c => String.fromCodePoint(c)).join(" ")}\`);
if (font.more) print(\`\${font.more} more characters left out: at most \${MAX} boards at a time.\`);
const units = ["1000", "2048", "4096"].includes(String(font.units)) ? font.units : \`\${[1000, 2048, 4096].reduce((a, b) => (Math.abs(b - font.units) < Math.abs(a - font.units) ? b : a))} (the font has \${font.units})\`;
print(\`For "Make a font from boards": Font name = \${font.family}, Baseline above the bottom = \${baseline}, Em size = \${EM}, Units per em = \${units}\`);
return \`\${boards.length} boards from \${font.family} \${font.style}, \${height} px high; the boards are selected\`;
`;

const deviceMockup = `// Puts the selected board into a device on a background, as a picture for
// slides, a portfolio or a post: a phone for narrow boards and a browser
// window for wide ones (or the one you choose), with a soft shadow, in a
// common size. The picture goes next to the board (at half size, so it
// stays sharp) and is saved as a PNG. Drawn in this browser; running it
// again replaces the picture.
const DEVICE = param("Device", "Auto", { choices: ["Auto", "Phone", "Browser", "None"] });
const SIZE = param("Picture size", "1600 × 1200", { choices: ["1600 × 1200", "1920 × 1080", "1080 × 1350", "1200 × 630", "1080 × 1080"] });
const BACKGROUND = param("Background", "Soft gradient", { choices: ["Soft gradient", "Dark", "Light", "Transparent"] });
const COLOUR = param("Gradient colour", "#6911d4");
const ADDRESS = param("Address in the browser bar", "example.com");
const SAVE = param("Save as a file", true);
const KEY = "mockup-of";

const board = selection().find(s => s.type === "board") ?? selection()[0];
if (!board) return "Select the board to show in a device.";
const [W, H] = SIZE.split(" × ").map(Number);
const device = DEVICE === "Auto" ? (board.width / board.height < 0.8 ? "Phone" : "Browser") : DEVICE;

// The screen takes about three quarters of the picture: export at that size.
const fit = Math.min((W * 0.75) / board.width, (H * 0.75) / board.height);
const scale = Math.max(0.25, Math.min(4, fit));
let png;
for (let tries = 0; !png; tries++) {
  try {
    png = await board.export({ type: "png", scale });
  } catch (e) {
    if (tries >= 4) throw e;
    await sleep(1500);
  }
}

const w = createWorker(w => {
  w.onrequest = async ({ data: o }) => {
    const shot = await createImageBitmap(new Blob([o.png], { type: "image/png" }));
    const c = new OffscreenCanvas(o.W, o.H), g = c.getContext("2d");
    // "#6911d4", "6911d4" or "#61d"; anything else is purple.
    const hex = h => {
      let t = String(h).trim().replace(/^#/, "");
      if (t.length === 3) t = t.replace(/(.)/g, "$1$1");
      const v = [0, 2, 4].map(i => parseInt(t.slice(i, i + 2), 16));
      return /^[0-9a-f]{6}$/i.test(t) ? v : [105, 17, 212];
    };
    const mix = (h, t) => \`rgb(\${hex(h).map(v => Math.round(v + (255 - v) * t)).join(",")})\`;
    // The background.
    if (o.background !== "Transparent") {
      let paint;
      if (o.background === "Soft gradient") {
        paint = g.createLinearGradient(0, 0, o.W, o.H);
        paint.addColorStop(0, mix(o.colour, 0.88));
        paint.addColorStop(1, mix(o.colour, 0.5));
      } else if (o.background === "Dark") {
        paint = g.createRadialGradient(o.W / 2, o.H / 3, 0, o.W / 2, o.H / 2, Math.max(o.W, o.H) * 0.75);
        paint.addColorStop(0, "#2b2b38");
        paint.addColorStop(1, "#111116");
      } else paint = "#f1f3f5";
      g.fillStyle = paint;
      g.fillRect(0, 0, o.W, o.H);
    }
    // The device around a screen of the board's shape, as large as fits.
    const sw0 = shot.width, sh0 = shot.height;
    const parts = { Phone: { side: 0.045, top: 0.045, bottom: 0.045, radius: 0.15 }, Browser: { side: 0, top: 0.055, bottom: 0, radius: 0.012 }, None: { side: 0, top: 0, bottom: 0, radius: 0.015 } }[o.device];
    const bar = o.device === "Browser" ? Math.max(28, Math.min(72, sw0 * parts.top)) : 0;
    const bezel = sw0 * parts.side;
    const outerW = sw0 + 2 * bezel, outerH = sh0 + 2 * bezel + bar;
    const k = Math.min((o.W * 0.84) / outerW, (o.H * 0.84) / outerH);
    const dw = outerW * k, dh = outerH * k, dx = (o.W - dw) / 2, dy = (o.H - dh) / 2;
    const radius = (o.device === "Phone" ? dw * parts.radius : Math.max(10, dw * parts.radius));
    g.save();
    g.shadowColor = o.background === "Dark" ? "rgba(0,0,0,0.55)" : "rgba(20,20,40,0.28)";
    g.shadowBlur = Math.max(20, dw * 0.06);
    g.shadowOffsetY = Math.max(8, dw * 0.02);
    g.fillStyle = o.device === "Phone" ? "#1b1b1f" : o.device === "Browser" ? "#e9ecef" : "#ffffff";
    g.beginPath();
    g.roundRect(dx, dy, dw, dh, radius);
    g.fill();
    g.restore();
    // The screen: the picture, inside the bezel or under the browser's bar.
    const sx = dx + bezel * k, sy = dy + (bezel + bar) * k, sw = sw0 * k, sh = sh0 * k;
    const inner = o.device === "Phone" ? Math.max(0, radius - bezel * k) : o.device === "Browser" ? 0 : radius;
    g.save();
    g.beginPath();
    if (o.device === "Browser") g.roundRect(sx, sy, sw, sh, [0, 0, radius, radius]);
    else g.roundRect(sx, sy, sw, sh, inner);
    g.clip();
    g.drawImage(shot, sx, sy, sw, sh);
    g.restore();
    if (o.device === "Phone") {
      // The camera's pill at the top.
      g.fillStyle = "#0d0d10";
      const pw = sw * 0.28, ph = Math.max(6, sw * 0.075);
      g.beginPath();
      g.roundRect(sx + (sw - pw) / 2, sy + sw * 0.03, pw, ph, ph / 2);
      g.fill();
    } else if (o.device === "Browser") {
      // Three dots, and the address in a field.
      const by = dy + (bar * k) / 2, r = (bar * k) * 0.12;
      ["#ff5f57", "#febc2e", "#28c840"].forEach((col, i) => {
        g.fillStyle = col;
        g.beginPath();
        g.arc(dx + bar * k * 0.55 + i * r * 3.4, by, r, 0, Math.PI * 2);
        g.fill();
      });
      const fw = dw * 0.46, fh = bar * k * 0.56;
      g.fillStyle = "#ffffff";
      g.beginPath();
      g.roundRect(dx + (dw - fw) / 2, by - fh / 2, fw, fh, fh / 2);
      g.fill();
      g.fillStyle = "#495057";
      g.font = \`\${Math.round(fh * 0.5)}px system-ui, -apple-system, "Segoe UI", sans-serif\`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(o.address, dx + dw / 2, by + 1, fw - fh);
    }
    return new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
  };
});
const picture = await w.request({ png, W, H, device, background: BACKGROUND, colour: COLOUR, address: ADDRESS });
w.terminate();

// Next to the board, at half size; an earlier one for this board goes.
for (const old of penpot.currentPage.root.children.filter(s => s.getPluginData(KEY) === board.id)) old.remove();
const image = await penpot.uploadMediaData(\`\${board.name} mockup\`, picture, "image/png");
const rect = Rectangle({ name: \`Mockup · \${board.name}\`, x: Math.round(board.x + board.width + 120), y: Math.round(board.y), width: W / 2, height: H / 2, fills: [{ fillOpacity: 1, fillImage: image }] });
rect.setPluginData(KEY, board.id);
viewport.focus([board, rect]);
if (SAVE) download(\`\${board.name} mockup.png\`, picture);
return \`\${device === "None" ? "A picture" : \`A \${device.toLowerCase()}\`} of "\${board.name}", \${W} × \${H}\${SAVE ? ", saved" : ""}\`;
`;

const imageEffects = `// Print effects for the selected layer as a picture: halftone (dots that
// grow with the dark, as in newspapers; in ink or in the picture's own
// colours), dithering (black and white, or a few colours, with
// Floyd–Steinberg error diffusion) and ASCII art (a text layer of
// characters in a monospace font, on a board). The result goes next to
// the layer.
const EFFECT = param("Effect", "Halftone", { choices: ["Halftone", "Dither: black and white", "Dither: few colours", "ASCII art"] });
const CELL = param("Dot or character size (px)", 8, { min: 2, max: 64, step: 1 });
const COLOURED = param("Halftone in the picture's colours", false);
const LEVELS = param("Colour levels (few colours)", 4, { min: 2, max: 8, step: 1 });
const INK = param("Ink", "#111111");
const PAPER = param("Paper", "#ffffff");

const layer = selection(0);
if (!layer) return "Select a picture (or any layer) first.";
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.replace(/^#?/, "#").slice(i, i + 2), 16) || 0);

if (EFFECT === "Halftone") {
  return await editImage(layer, async (image, { cell, coloured, ink, paper }) => {
    const { width, height, data } = image;
    const canvas = new OffscreenCanvas(width, height), g = canvas.getContext("2d");
    g.fillStyle = \`rgb(\${paper})\`;
    g.fillRect(0, 0, width, height);
    // A dot per cell, its area as dark as the cell, on a grid turned 45°.
    const step = cell * 2;
    const angle = Math.PI / 4, cos = Math.cos(angle), sin = Math.sin(angle);
    const reach = Math.hypot(width, height);
    for (let v = -reach; v < reach; v += step) {
      for (let u = -reach; u < reach; u += step) {
        const x = width / 2 + u * cos - v * sin, y = height / 2 + u * sin + v * cos;
        if (x < -step || y < -step || x > width + step || y > height + step) continue;
        const px = Math.min(width - 1, Math.max(0, Math.round(x))), py = Math.min(height - 1, Math.max(0, Math.round(y)));
        const i = (py * width + px) * 4;
        const alpha = data[i + 3] / 255;
        const light = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
        const dark = (1 - light) * alpha;
        if (dark < 0.02) continue;
        g.fillStyle = coloured ? \`rgb(\${data[i]},\${data[i + 1]},\${data[i + 2]})\` : \`rgb(\${ink})\`;
        g.beginPath();
        g.arc(x, y, (step / 2) * Math.sqrt(coloured ? Math.max(dark, 0.35) : dark) * 1.15, 0, Math.PI * 2);
        g.fill();
      }
    }
    return g.getImageData(0, 0, width, height);
  }, { options: { cell: CELL * 2, coloured: COLOURED, ink: rgb(INK).join(","), paper: rgb(PAPER).join(",") }, name: \`\${layer.name} (halftone)\` });
}

if (EFFECT !== "ASCII art") {
  // Dithering at the size of the dots: each pixel one "dot".
  return await editImage(layer, (image, { levels, mono, ink, paper }) => {
    const { width, height, data } = image;
    const work = new Float32Array(width * height * 3);
    for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
      const a = data[i + 3] / 255;
      for (let k = 0; k < 3; k++) work[j + k] = data[i + k] * a + 255 * (1 - a);
    }
    const step = 255 / (levels - 1);
    const spread = (x, y, err, f) => {
      if (x < 0 || x >= width || y >= height) return;
      const j = (y * width + x) * 3;
      for (let k = 0; k < 3; k++) work[j + k] += err[k] * f;
    };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const j = (y * width + x) * 3, i = (y * width + x) * 4;
        let out;
        if (mono) {
          const light = 0.2126 * work[j] + 0.7152 * work[j + 1] + 0.0722 * work[j + 2];
          const on = light < 128;
          out = on ? ink : paper;
          const err = [light - (on ? 0 : 255), light - (on ? 0 : 255), light - (on ? 0 : 255)];
          spread(x + 1, y, err, 7 / 16); spread(x - 1, y + 1, err, 3 / 16); spread(x, y + 1, err, 5 / 16); spread(x + 1, y + 1, err, 1 / 16);
        } else {
          out = [0, 1, 2].map(k => Math.max(0, Math.min(255, Math.round(work[j + k] / step) * step)));
          const err = [0, 1, 2].map(k => work[j + k] - out[k]);
          spread(x + 1, y, err, 7 / 16); spread(x - 1, y + 1, err, 3 / 16); spread(x, y + 1, err, 5 / 16); spread(x + 1, y + 1, err, 1 / 16);
        }
        data[i] = out[0]; data[i + 1] = out[1]; data[i + 2] = out[2]; data[i + 3] = 255;
      }
    }
  }, { options: { levels: LEVELS, mono: EFFECT === "Dither: black and white", ink: rgb(INK), paper: rgb(PAPER) }, scale: 2 / Math.max(1, CELL / 2), name: \`\${layer.name} (dithered)\` });
}

// ASCII art: the picture's lightness, a character per cell, in a text layer.
let png;
for (let tries = 0; !png; tries++) {
  try {
    png = await layer.export({ type: "png", scale: 1 });
  } catch (e) {
    if (tries >= 4) throw e;
    await sleep(1500);
  }
}
const columns = Math.max(4, Math.round(layer.width / (CELL * 0.6))), rows = Math.max(2, Math.round(layer.height / CELL));
const w = createWorker(w => {
  w.onrequest = async ({ data: { png, columns, rows } }) => {
    const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }));
    const g = new OffscreenCanvas(columns, rows).getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, columns, rows);
    g.drawImage(bitmap, 0, 0, columns, rows);
    const px = g.getImageData(0, 0, columns, rows).data;
    const RAMP = " .:-=+*#%@";
    const lines = [];
    for (let y = 0; y < rows; y++) {
      let line = "";
      for (let x = 0; x < columns; x++) {
        const i = (y * columns + x) * 4;
        const light = (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
        line += RAMP[Math.min(RAMP.length - 1, Math.floor((1 - light) * RAMP.length))];
      }
      lines.push(line.replace(/\\s+$/, ""));
    }
    return lines.join("\\n");
  };
});
const art = await w.request({ png, columns, rows });
w.terminate();
const mono = ["Source Code Pro", "Roboto Mono", "JetBrains Mono", "IBM Plex Mono", "Space Mono"].map(n => penpot.fonts.all.find(f => f.name === n)).find(Boolean);
const board = Board({ name: \`\${layer.name} (ASCII)\`, x: Math.round(layer.x + layer.width + 40), y: Math.round(layer.y), width: Math.round(layer.width), height: Math.round(layer.height), fills: [fill(PAPER)] });
const text = Text(art, { name: "ASCII art", x: board.x, y: board.y });
if (mono) mono.applyToText(text, mono.variants.find(v => v.fontWeight === "400" && v.fontStyle === "normal") ?? mono.variants[0]);
text.fontSize = String(CELL);
text.lineHeight = "1";
text.fills = [fill(INK)];
board.appendChild(text);
viewport.focus([layer, board]);
print(art);
return \`ASCII art of "\${layer.name}": \${columns} × \${rows} characters\${mono ? \` in \${mono.name}\` : ""}\`;
`;

const iconGrid = `// Lays out boards to draw icons in, on keylines: for each name an empty
// board to draw in, on top of a locked board with the keylines (the
// circle, square, upright and wide rectangles, the live area inside its
// padding, centre lines and diagonals) and a one-pixel grid. The icon
// boards hold only what you draw, so "Icons for code" exports them as they
// are. Running it again keeps the boards something was drawn in.
const NAMES = param("Icon names", "home, search, settings, user, heart, star, bell, mail");
const SIZE = param("Size (px)", "24", { choices: ["16", "20", "24", "32", "48"] });
const COLUMNS = param("Columns", 8, { min: 1, max: 30, step: 1 });
const KEY = "icon-grid";

const size = Number(SIZE), k = size / 24;
const names = [...new Set(NAMES.split(/[,\\n]/).map(n => n.trim()).filter(Boolean))];
if (names.length === 0) return "Write the names of the icons to make boards for.";

// Earlier boards: kept where something was drawn, else made anew.
const kept = [];
for (const old of penpot.currentPage.root.children.filter(s => s.getPluginData(KEY))) {
  if (old.getPluginData(KEY) === "icon" && old.children.length) kept.push(old.name);
}
for (const old of penpot.currentPage.root.children.filter(s => s.getPluginData(KEY))) {
  const name = old.getPluginData(KEY) === "icon" ? old.name : old.getPluginData("keylines-of");
  if (!kept.includes(name)) old.remove();
}

// The keylines of Material's 24 px grid, scaled to the size: [kind, x, y, w, h].
const LINES = [
  ["live area", 2, 2, 20, 20],
  ["circle", 2, 2, 20, 20],
  ["square", 3, 3, 18, 18],
  ["upright", 4, 2, 16, 20],
  ["wide", 2, 4, 20, 16],
];
const keyline = (name, d) => {
  const p = penpot.createPath();
  p.name = name;
  p.d = d;
  p.fills = [];
  p.strokes = [{ strokeColor: name === "live area" ? "#fa5252" : "#4dabf7", strokeOpacity: name === "live area" ? 0.5 : 0.6, strokeWidth: 0.1 * Math.max(1, k), strokeAlignment: "center" }];
  return p;
};
const n = v => Math.round(v * 1000) / 1000;
const rect = (x, y, w, h) => \`M\${n(x)},\${n(y)} L\${n(x + w)},\${n(y)} L\${n(x + w)},\${n(y + h)} L\${n(x)},\${n(y + h)} Z\`;
const circle = (cx, cy, r) => {
  const c = r * 0.5523;
  return \`M\${n(cx)},\${n(cy - r)} C\${n(cx + c)},\${n(cy - r)} \${n(cx + r)},\${n(cy - c)} \${n(cx + r)},\${n(cy)} C\${n(cx + r)},\${n(cy + c)} \${n(cx + c)},\${n(cy + r)} \${n(cx)},\${n(cy + r)} C\${n(cx - c)},\${n(cy + r)} \${n(cx - r)},\${n(cy + c)} \${n(cx - r)},\${n(cy)} C\${n(cx - r)},\${n(cy - c)} \${n(cx - c)},\${n(cy - r)} \${n(cx)},\${n(cy - r)} Z\`;
};

const step = size * 2.5;
const todo = names.filter(name => !kept.includes(name));
const centre = viewport.center;
const X = Math.round(centre.x - (Math.min(COLUMNS, names.length) * step) / 2), Y = Math.round(centre.y - size);
const made = [];
names.forEach((name, i) => {
  if (!todo.includes(name)) return;
  const x = X + (i % COLUMNS) * step, y = Y + Math.floor(i / COLUMNS) * step;
  // The keylines, locked, under the board to draw in.
  const lines = Board({ name: \`\${name} · keylines\`, x, y, width: size, height: size, fills: [fill("#ffffff")] });
  lines.guides = [{ type: "square", display: true, params: { size: 1, color: { color: "#868e96", opacity: 0.12 } } }];
  for (const [kind, lx, ly, lw, lh] of LINES) {
    lines.appendChild(keyline(kind, kind === "circle" ? circle(x + (lx + lw / 2) * k, y + (ly + lh / 2) * k, (lw / 2) * k) : rect(x + lx * k, y + ly * k, lw * k, lh * k)));
  }
  lines.appendChild(keyline("centre lines", \`M\${n(x + size / 2)},\${n(y)} L\${n(x + size / 2)},\${n(y + size)} M\${n(x)},\${n(y + size / 2)} L\${n(x + size)},\${n(y + size / 2)}\`));
  lines.appendChild(keyline("diagonals", \`M\${n(x)},\${n(y)} L\${n(x + size)},\${n(y + size)} M\${n(x + size)},\${n(y)} L\${n(x)},\${n(y + size)}\`));
  lines.setPluginData(KEY, "keylines");
  lines.setPluginData("keylines-of", name);
  lines.blocked = true;
  const icon = Board({ name, x, y, width: size, height: size, fills: [] });
  icon.setPluginData(KEY, "icon");
  made.push(icon);
});
if (made.length) viewport.focus(made);
if (kept.length) print(\`Kept, already drawn in: \${kept.join(", ")}\`);
return \`\${made.length} icon \${made.length === 1 ? "board" : "boards"}, \${size} × \${size} px, on keylines (the live area is \${size - 4 * k} px)\`;
`;

const isometric = `// Shows the selected boards lying in a three-quarter view, as one picture
// for a portfolio or a case study: side by side, or stacked like layers,
// each with a little thickness and a soft shadow, on a background. The
// picture goes next to the boards (at half size, so it stays sharp) and is
// saved as a PNG. Drawn in this browser; running it again replaces it.
const LAYOUT = param("Layout", "Side by side", { choices: ["Side by side", "Stacked"] });
const SIZE = param("Picture size", "1920 × 1080", { choices: ["1920 × 1080", "1600 × 1200", "1080 × 1350", "1200 × 630", "1080 × 1080"] });
const BACKGROUND = param("Background", "Soft gradient", { choices: ["Soft gradient", "Dark", "Light", "Transparent"] });
const COLOUR = param("Gradient colour", "#6911d4");
const SAVE = param("Save as a file", true);
const KEY = "isometric-of";

const boards = selection().filter(s => s.type === "board").sort((a, b) => a.x - b.x || a.y - b.y);
if (boards.length === 0) return "Select the boards to show.";
const [W, H] = SIZE.split(" × ").map(Number);
// Pictures of the boards, the largest about 1200 px wide.
const scale = Math.max(0.25, Math.min(2, 1200 / Math.max(...boards.map(b => b.width))));
const shots = [];
for (const b of boards) {
  for (let tries = 0; ; tries++) {
    try {
      shots.push({ png: await b.export({ type: "png", scale }), w: b.width * scale, h: b.height * scale });
      break;
    } catch (e) {
      if (tries >= 4) throw e;
      await sleep(1500);
    }
  }
}

const w = createWorker(w => {
  w.onrequest = async ({ data: o }) => {
    const c = new OffscreenCanvas(o.W, o.H), g = c.getContext("2d");
    let t = String(o.colour).replace(/^#/, "");
    if (t.length === 3) t = t.replace(/(.)/g, "$1$1");
    const base = /^[0-9a-f]{6}$/i.test(t) ? [0, 2, 4].map(i => parseInt(t.slice(i, i + 2), 16)) : [105, 17, 212];
    const mix = k => \`rgb(\${base.map(v => Math.round(v + (255 - v) * k)).join(",")})\`;
    if (o.background === "Soft gradient") {
      const paint = g.createLinearGradient(0, 0, o.W, o.H);
      paint.addColorStop(0, mix(0.9));
      paint.addColorStop(1, mix(0.55));
      g.fillStyle = paint;
      g.fillRect(0, 0, o.W, o.H);
    } else if (o.background === "Dark") {
      const paint = g.createRadialGradient(o.W / 2, o.H / 3, 0, o.W / 2, o.H / 2, Math.max(o.W, o.H) * 0.75);
      paint.addColorStop(0, "#2b2b38");
      paint.addColorStop(1, "#111116");
      g.fillStyle = paint;
      g.fillRect(0, 0, o.W, o.H);
    } else if (o.background === "Light") {
      g.fillStyle = "#f1f3f5";
      g.fillRect(0, 0, o.W, o.H);
    }
    // The view: turned 45°, then flattened (as rotateX(55°) rotateZ(-45°) in CSS).
    const flat = Math.cos((55 * Math.PI) / 180), r = Math.SQRT1_2;
    const M = [r, -r * flat, r, r * flat];
    const to = (x, y) => [M[0] * x + M[2] * y, M[1] * x + M[3] * y];
    const gap = Math.max(...o.shots.map(s => s.w)) * 0.12;
    const depth = Math.max(...o.shots.map(s => s.h)) * 0.35;
    // Where each board lies (before the view): in a row, or one above the other.
    let along = 0;
    const placed = o.shots.map((s, i) => {
      const at = o.layout === "Side by side" ? { x: along, y: 0, lift: 0 } : { x: 0, y: 0, lift: i * depth };
      along += s.w + gap;
      return { ...s, ...at };
    });
    const corners = p => [[p.x, p.y], [p.x + p.w, p.y], [p.x + p.w, p.y + p.h], [p.x, p.y + p.h]].map(([x, y]) => { const q = to(x, y); return [q[0], q[1] - p.lift]; });
    const all = placed.flatMap(corners);
    const minX = Math.min(...all.map(q => q[0])), maxX = Math.max(...all.map(q => q[0]));
    const minY = Math.min(...all.map(q => q[1])), maxY = Math.max(...all.map(q => q[1]));
    const k = Math.min((o.W * 0.8) / (maxX - minX), (o.H * 0.78) / (maxY - minY));
    const ox = (o.W - (maxX - minX) * k) / 2 - minX * k, oy = (o.H - (maxY - minY) * k) / 2 - minY * k;
    // The boards' thickness, on screen.
    const thick = Math.max(4, 12 * (o.W / 1920));
    for (const p of placed) {
      const pts = corners(p).map(([x, y]) => [ox + x * k, oy + y * k]);
      const poly = (list, dy = 0) => {
        g.beginPath();
        list.forEach(([x, y], i) => (i ? g.lineTo(x, y + dy) : g.moveTo(x, y + dy)));
        g.closePath();
      };
      // Shadow, then the two edges facing us, then the board.
      g.save();
      g.shadowColor = o.background === "Dark" ? "rgba(0,0,0,0.6)" : "rgba(20,20,60,0.3)";
      g.shadowBlur = 40 * (o.W / 1920);
      g.shadowOffsetY = 30 * (o.W / 1920);
      g.fillStyle = "#cfd4da";
      poly(pts, thick);
      g.fill();
      g.restore();
      g.fillStyle = o.background === "Dark" ? "#3a3a48" : "#dee2e6";
      g.beginPath();
      g.moveTo(...pts[3]); g.lineTo(...pts[2]); g.lineTo(pts[2][0], pts[2][1] + thick); g.lineTo(pts[3][0], pts[3][1] + thick); g.closePath();
      g.moveTo(...pts[0]); g.lineTo(...pts[3]); g.lineTo(pts[3][0], pts[3][1] + thick); g.lineTo(pts[0][0], pts[0][1] + thick); g.closePath();
      g.fill();
      const bitmap = await createImageBitmap(new Blob([p.png], { type: "image/png" }));
      g.save();
      g.setTransform(M[0] * k, M[1] * k, M[2] * k, M[3] * k, ox + to(p.x, p.y)[0] * k, oy + (to(p.x, p.y)[1] - p.lift) * k);
      g.drawImage(bitmap, 0, 0, p.w, p.h);
      g.restore();
    }
    return new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
  };
});
const picture = await w.request({ shots, W, H, layout: LAYOUT, background: BACKGROUND, colour: COLOUR });
w.terminate();

const key = boards.map(b => b.id).sort().join(",");
for (const old of penpot.currentPage.root.children.filter(s => s.getPluginData(KEY) === key)) old.remove();
const image = await penpot.uploadMediaData("isometric", picture, "image/png");
const right = Math.max(...boards.map(b => b.x + b.width)), topY = Math.min(...boards.map(b => b.y));
const rect = Rectangle({ name: \`Isometric · \${boards.map(b => b.name).join(", ").slice(0, 60)}\`, x: Math.round(right + 120), y: Math.round(topY), width: W / 2, height: H / 2, fills: [{ fillOpacity: 1, fillImage: image }] });
rect.setPluginData(KEY, key);
viewport.focus([...boards, rect]);
if (SAVE) download("isometric.png", picture);
return \`\${boards.length} \${boards.length === 1 ? "board" : "boards"} \${LAYOUT === "Stacked" ? "stacked" : "side by side"}, \${W} × \${H}\${SAVE ? ", saved" : ""}\`;
`;

const backgrounds = `// Paints backgrounds for boards, drawn in this browser as pictures: a mesh
// gradient (soft blends of your colours), an aurora (light trails on a
// dark ground), grain (noise over what is there, blended), or a dot or
// line grid. Each selected board gets one as its backmost layer (grain on
// top); with no board selected, a new board is made. Running it again on
// a board replaces the one of the same kind. "Seed" 0 gives new shapes
// each run.
const KIND = param("Background", "Mesh gradient", { choices: ["Mesh gradient", "Aurora", "Grain", "Dot grid", "Line grid"] });
const COLOURS = param("Colours", "#6911d4, #3d5afe, #f59f00, #ffffff");
const SEED = param("Seed (0: new each run)", 0, { min: 0, max: 99999, step: 1 });
const GRAIN = param("Grain (%)", 6, { min: 0, max: 40, step: 1 });
const SPACING = param("Grid spacing (px)", 24, { min: 4, max: 200, step: 1 });
const SIZE = param("New board", "1440 × 900", { choices: ["1440 × 900", "1920 × 1080", "1080 × 1350", "1200 × 630", "390 × 844"] });
const KEY = "background";

const colours = COLOURS.split(/[,\\s]+/).map(c => c.trim()).filter(c => /^#?[0-9a-f]{6}$/i.test(c)).map(c => \`#\${c.replace(/^#/, "")}\`);
if (colours.length === 0) return "Write the colours as hex, e.g. #6911d4, #3d5afe.";
let boards = selection().filter(s => s.type === "board");
if (boards.length === 0) {
  const [w, h] = SIZE.split(" × ").map(Number);
  const c = viewport.center;
  boards = [Board({ name: KIND, x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2), width: w, height: h, fills: [fill("#ffffff")] })];
}

const w = createWorker(w => {
  w.onrequest = async ({ data: o }) => {
    const canvas = new OffscreenCanvas(o.w, o.h), g = canvas.getContext("2d");
    let seed = o.seed;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const big = Math.max(o.w, o.h);
    const grain = amount => {
      if (amount <= 0) return;
      const img = g.getImageData(0, 0, o.w, o.h), px = img.data;
      for (let i = 0; i < px.length; i += 4) {
        const v = (random() - 0.5) * 255 * (amount / 100) * 2;
        px[i] += v; px[i + 1] += v; px[i + 2] += v;
      }
      g.putImageData(img, 0, 0);
    };
    if (o.kind === "Mesh gradient") {
      // A ground of the last colour, then soft spots of all of them, blurred together.
      g.fillStyle = o.colours[o.colours.length - 1];
      g.fillRect(0, 0, o.w, o.h);
      g.filter = \`blur(\${Math.round(big / 12)}px)\`;
      for (let i = 0; i < o.colours.length * 2; i++) {
        const x = random() * o.w, y = random() * o.h, r = big * (0.25 + random() * 0.35);
        const spot = g.createRadialGradient(x, y, 0, x, y, r);
        spot.addColorStop(0, o.colours[i % o.colours.length]);
        spot.addColorStop(1, \`\${o.colours[i % o.colours.length]}00\`);
        g.fillStyle = spot;
        g.fillRect(0, 0, o.w, o.h);
      }
      g.filter = "none";
      grain(o.grain);
    } else if (o.kind === "Aurora") {
      // Light trails on a dark ground: long blurred ellipses, added up.
      g.fillStyle = "#07071a";
      g.fillRect(0, 0, o.w, o.h);
      g.globalCompositeOperation = "lighter";
      g.filter = \`blur(\${Math.round(big / 16)}px)\`;
      g.globalAlpha = 0.55;
      o.colours.slice(0, 4).forEach((c, i) => {
        g.save();
        g.translate(o.w * (0.2 + random() * 0.6), o.h * (0.25 + i * 0.15 + random() * 0.1));
        g.rotate((random() - 0.5) * 0.8);
        g.fillStyle = c;
        g.beginPath();
        g.ellipse(0, 0, o.w * (0.35 + random() * 0.25), o.h * (0.06 + random() * 0.08), 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      });
      g.globalAlpha = 1;
      g.globalCompositeOperation = "source-over";
      g.filter = "none";
      grain(o.grain);
    } else if (o.kind === "Grain") {
      // Grey noise, to blend over the board ("overlay").
      const img = g.createImageData(o.w, o.h), px = img.data;
      for (let i = 0; i < px.length; i += 4) {
        const v = random() * 255;
        px[i] = px[i + 1] = px[i + 2] = v;
        px[i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
    } else {
      g.fillStyle = o.colours[0];
      g.strokeStyle = o.colours[0];
      g.globalAlpha = 0.35;
      const s = o.spacing * o.scale;
      if (o.kind === "Dot grid") {
        for (let y = s / 2; y < o.h; y += s) for (let x = s / 2; x < o.w; x += s) {
          g.beginPath();
          g.arc(x, y, Math.max(1, s / 16), 0, Math.PI * 2);
          g.fill();
        }
      } else {
        g.lineWidth = Math.max(1, o.scale);
        g.beginPath();
        for (let x = 0; x <= o.w; x += s) { g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, o.h); }
        for (let y = 0; y <= o.h; y += s) { g.moveTo(0, y + 0.5); g.lineTo(o.w, y + 0.5); }
        g.stroke();
      }
    }
    return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  };
});

const done = [];
for (const board of boards) {
  // Twice the size for sharpness, up to 4096 px.
  const scale = Math.min(2, 4096 / Math.max(board.width, board.height));
  const png = await w.request({
    kind: KIND, colours, w: Math.round(board.width * scale), h: Math.round(board.height * scale), scale,
    seed: SEED || Math.floor(Math.random() * 1e9), grain: KIND === "Grain" ? 100 : GRAIN, spacing: SPACING,
  });
  for (const old of board.children.filter(s => s.getPluginData(KEY) === KIND)) old.remove();
  const image = await penpot.uploadMediaData(\`\${board.name} · \${KIND}\`, png, "image/png");
  const layer = Rectangle({ name: KIND, x: board.x, y: board.y, width: board.width, height: board.height, fills: [{ fillOpacity: KIND === "Grain" ? Math.min(1, (GRAIN / 100) * 4) : 1, fillImage: image }] });
  layer.setPluginData(KEY, KIND);
  if (KIND === "Grain") {
    board.appendChild(layer);
    layer.blendMode = "overlay";
  } else board.insertChild(0, layer);
  done.push(board.name);
}
w.terminate();
viewport.focus(boards);
return \`\${KIND} on \${done.join(", ")}\`;
`;

const textOnCircle = `// Sets a text along a circle, as outlines: around the top, read clockwise,
// or along the bottom, read left to right; for badges, stamps and logos.
// Select a text to take its words, font, size and colour (it stays as it
// is; the circle goes round its middle), or write them here. The glyphs
// come from the font's own file, read with fontkit (MIT, from jsDelivr),
// so its kerning and spacing are kept. "All the way round" spreads the
// letters over the whole circle.
const TEXT = param("Text (when no text is selected)", "SCRIPT CONSOLE · MADE IN PENPOT · ");
const FONT = param("Font (when no text is selected)", "Work Sans");
const WEIGHT = param("Weight (when no text is selected)", "700", { choices: ["300", "400", "500", "600", "700", "800", "900"] });
const SIZE = param("Size (px, when no text is selected)", 22, { min: 4, max: 400, step: 1 });
const RADIUS = param("Radius (px)", 110, { min: 10, max: 3000, step: 5 });
const ALONG = param("Along", "the top, clockwise", { choices: ["the top, clockwise", "the bottom, left to right"] });
const AT = param("Centred at (degrees from the top)", 0, { min: -180, max: 180, step: 5 });
const SPACING = param("Letter spacing (px)", 0, { min: -20, max: 100, step: 0.5 });
const ROUND = param("All the way round", true);
const GUIDE = param("Draw the circle", false);

// The words, the font and where: from the selected text, else the settings.
const source = selection().find(s => s.type === "text");
const fonts = penpot.fonts.all;
let probe = source;
if (!source) {
  const font = fonts.find(f => f.name === FONT) ?? fonts.find(f => f.name.toLowerCase() === FONT.toLowerCase());
  if (!font) return \`Penpot has no font called "\${FONT}".\`;
  probe = Text("Ag", { x: viewport.center.x, y: viewport.center.y, fontSize: String(SIZE) });
  font.applyToText(probe, font.variants.filter(v => v.fontStyle === "normal").sort((a, b) => Math.abs(Number(a.fontWeight) - Number(WEIGHT)) - Math.abs(Number(b.fontWeight) - Number(WEIGHT)))[0]);
}
const words = (source ? source.characters : TEXT).replace(/\\s*\\n\\s*/g, " ");
const size = Number(probe.fontSize) || SIZE;
const weight = Number(probe.fontWeight) || 400;
const italic = probe.fontStyle === "italic";
const colour = Array.isArray(probe.fills) && probe.fills[0]?.fillColor ? probe.fills[0] : fill("#212529");
const css = await penpot.generateFontFaces([probe]);
const centre = source ? { x: source.x + source.width / 2, y: source.y + source.height / 2 } : viewport.center;
if (!source) probe.remove();

// The font's files: its @font-face rules at this weight, and where else
// they are (Penpot's own font has no CORS: @fontsource has it on jsDelivr).
const faces = [];
for (const block of css.match(/@font-face\\s*\\{[^}]*\\}/g) ?? []) {
  const get = name => block.match(new RegExp(\`\${name}\\\\s*:\\\\s*([^;}]+)\`, "i"))?.[1].trim() ?? "";
  const url = get("src").match(/url\\(\\s*['"]?([^'")]+)['"]?\\s*\\)/)?.[1];
  if (!url) continue;
  const w = Number(get("font-weight")) || (get("font-weight") === "bold" ? 700 : 400);
  faces.push({ url, weight: w, italic: /italic/.test(get("font-style")) });
}
const best = Math.min(...faces.map(f => Math.abs(f.weight - weight) + (f.italic !== italic ? 1000 : 0)));
const urls = faces.filter(f => Math.abs(f.weight - weight) + (f.italic !== italic ? 1000 : 0) === best).flatMap(f => {
  const google = f.url.match(/\\/internal\\/gfonts\\/font\\/(.+)$/);
  if (/sourcesanspro/i.test(f.url)) {
    const w = [200, 300, 400, 600, 700, 900].reduce((a, b) => (Math.abs(b - f.weight) < Math.abs(a - f.weight) ? b : a));
    return [\`https://cdn.jsdelivr.net/npm/@fontsource/source-sans-pro@5.3.0/files/source-sans-pro-latin-\${w}-\${f.italic ? "italic" : "normal"}.woff\`];
  }
  return [f.url, ...(google ? [\`https://fonts.gstatic.com/s/\${google[1]}\`] : [])];
});
if (urls.length === 0) return "Penpot gave no font file for this text.";

// The glyphs, laid out by the font (kerning included), in px with y up.
const w = createWorker(async w => {
  const lib = await w.import("fontkit@3.0.0");
  const fontkit = lib.create ? lib : lib.default;
  w.onrequest = async ({ data }) => {
    const loaded = [];
    for (const url of data.urls) {
      try {
        const res = await fetch(url);
        if (res.ok) loaded.push(fontkit.create(new Uint8Array(await res.arrayBuffer())));
      } catch {}
    }
    if (loaded.length === 0) throw new Error("the font's files could not be loaded");
    const glyphs = [];
    // Runs of characters one font has, each laid out at once.
    let run = "", runFont = null;
    const flush = () => {
      if (!run) return;
      const s = data.size / runFont.unitsPerEm;
      const layout = runFont.layout(run);
      layout.glyphs.forEach((g, i) => {
        const p = layout.positions[i];
        glyphs.push({ advance: p.xAdvance * s, commands: g.path.commands.map(c => [c.command, ...c.args.map((v, j) => (j % 2 ? v * s : (v + p.xOffset) * s))]) });
      });
      run = "";
    };
    for (const ch of data.text) {
      const f = loaded.find(x => x.hasGlyphForCodePoint(ch.codePointAt(0))) ?? loaded[0];
      if (f !== runFont) flush();
      runFont = f;
      run += ch;
    }
    flush();
    return glyphs;
  };
});
const glyphs = await w.request({ urls, size, text: words }).catch(e => ({ error: e.message }));
w.terminate();
if (glyphs.error) return \`Could not set the text: \${glyphs.error}\`;

// Each glyph turned to stand on the circle at its middle.
const top = ALONG === "the top, clockwise";
const R = RADIUS;
const natural = glyphs.reduce((sum, g) => sum + g.advance, 0) + SPACING * glyphs.length;
const extra = ROUND ? (2 * Math.PI * R - natural) / glyphs.length : 0;
const total = natural + extra * glyphs.length;
const at0 = (AT * Math.PI) / 180 + (top ? 0 : Math.PI);
const N = v => Math.round(v * 100) / 100;
const LETTERS = { moveTo: "M", lineTo: "L", quadraticCurveTo: "Q", bezierCurveTo: "C", closePath: "Z" };
const paths = [];
let along = ROUND ? 0 : -total / 2;
for (const g of glyphs) {
  const middle = along + g.advance / 2;
  const angle = at0 + (top ? 1 : -1) * (middle / R);
  const px = centre.x + R * Math.sin(angle), py = centre.y - R * Math.cos(angle);
  // Along the circle, and up from it (outwards at the top, inwards at the bottom).
  const tx = top ? Math.cos(angle) : -Math.cos(angle), ty = top ? Math.sin(angle) : -Math.sin(angle);
  const ux = top ? Math.sin(angle) : -Math.sin(angle), uy = top ? -Math.cos(angle) : Math.cos(angle);
  const place = (gx, gy) => \`\${N(px + (gx - g.advance / 2) * tx + gy * ux)},\${N(py + (gx - g.advance / 2) * ty + gy * uy)}\`;
  const d = g.commands.map(([c, ...v]) => LETTERS[c] + v.reduce((out, value, j) => (j % 2 ? out : [...out, place(value, v[j + 1])]), []).join(" ")).join(" ");
  if (g.commands.length) {
    const p = penpot.createPath();
    p.d = d;
    p.fills = [colour];
    p.strokes = [];
    p.name = "glyph";
    paths.push(p);
  }
  along += g.advance + SPACING + extra;
}
if (GUIDE) {
  const ring = Ellipse({ name: "circle", x: centre.x - R, y: centre.y - R, width: 2 * R, height: 2 * R, fills: [] });
  ring.strokes = [stroke("#adb5bd", 1)];
  paths.unshift(ring);
}
const group = Group({ name: \`Text on a circle · \${words.trim().slice(0, 40)}\` }, ...paths);
viewport.focus(group);
return \`"\${words.trim()}" on a circle of \${R} px, \${paths.length - (GUIDE ? 1 : 0)} glyphs\`;
`;

const shapeGenerator = `// Makes shapes Penpot has no tool for, as editable paths: a squircle (a
// rectangle with smooth corners, as on iOS app icons), an organic blob, a
// wave to divide two sections, or a star or polygon with rounded points.
// With rectangles selected, a squircle, blob or star takes each one's
// place (its fill, stroke and shadow kept); with a board selected, the
// shape goes inside it (a wave along its bottom). Otherwise it appears in
// the middle of the view. "Seed" 0 gives a new blob or wave each run.
const SHAPE = param("Shape", "Squircle", { choices: ["Squircle", "Blob", "Wave divider", "Star or polygon"] });
const WIDTH = param("Width (px)", 240, { min: 4, max: 4000, step: 1 });
const HEIGHT = param("Height (px)", 240, { min: 4, max: 4000, step: 1 });
const RADIUS = param("Corner radius (px)", 56, { min: 0, max: 2000, step: 1 });
const SMOOTHING = param("Corner smoothing (squircle)", 0.6, { min: 0, max: 1, step: 0.05 });
const POINTS = param("Points (star, blob)", 5, { min: 3, max: 40, step: 1 });
const INNER = param("Inner radius % (star; 100: a polygon)", 45, { min: 5, max: 100, step: 1 });
const WAVES = param("Waves", 3, { min: 1, max: 20, step: 1 });
const WOBBLE = param("Wobble % (blob, wave)", 35, { min: 0, max: 100, step: 1 });
const SEED = param("Seed (0: new each run)", 0, { min: 0, max: 99999, step: 1 });
const COLOUR = param("Colour", "#6911d4");

// A seeded random number generator (mulberry32).
let seed = SEED || Math.floor(Math.random() * 1e9);
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const n = v => Math.round(v * 100) / 100;
const pt = p => \`\${n(p[0])},\${n(p[1])}\`;
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = v => Math.hypot(v[0], v[1]);

// A squircle: each corner a circular arc between two curves that ease into
// the straight sides; "smoothing" sets how far the easing reaches (0: a
// plain rounded rectangle).
function squircle(x, y, w, h, radius, smoothing) {
  const budget = Math.min(w, h) / 2;
  const r = Math.min(radius, budget);
  if (r <= 0) return \`M\${pt([x, y])} L\${pt([x + w, y])} L\${pt([x + w, y + h])} L\${pt([x, y + h])} Z\`;
  let s = smoothing, p = (1 + s) * r;
  if (p > budget) {
    s = Math.max(0, Math.min(s, budget / r - 1));
    p = Math.min(p, budget);
  }
  const rad = d => (d * Math.PI) / 180;
  const arcMeasure = 90 * (1 - s);
  const arc = Math.sin(rad(arcMeasure / 2)) * r * Math.SQRT2;
  const alpha = (90 - arcMeasure) / 2;
  const p3p4 = r * Math.tan(rad(alpha / 2));
  const beta = 45 * s;
  const c = p3p4 * Math.cos(rad(beta));
  const d = c * Math.tan(rad(beta));
  const b = (p - arc - c - d) / 3, a = 2 * b;
  const k = (4 / 3) * Math.tan(rad(arcMeasure) / 4) * r;
  // Corners clockwise from the top right: the corner, the way in, the way out.
  const corners = [[[x + w, y], [1, 0], [0, 1]], [[x + w, y + h], [0, 1], [-1, 0]], [[x, y + h], [-1, 0], [0, -1]], [[x, y], [0, -1], [1, 0]]];
  let path = \`M\${pt(add(corners[3][0], corners[3][2], p))}\`;
  for (const [C, u, v] of corners) {
    const S = add(C, u, -p);
    const P1 = add(add(S, u, a + b + c), v, d);
    const P2 = add(add(P1, u, arc), v, arc);
    const E = add(C, v, p);
    const O = add(add(C, u, -r), v, r);
    // The arc as one curve: tangents at its ends, pointing along the way.
    const tangent = P => {
      const q = sub(P, O);
      const t = [-q[1] / r, q[0] / r];
      return t[0] * (u[0] + v[0]) + t[1] * (u[1] + v[1]) >= 0 ? t : [-t[0], -t[1]];
    };
    path += \` L\${pt(S)} C\${pt(add(S, u, a))} \${pt(add(S, u, a + b))} \${pt(P1)}\`;
    if (arc > 0.001) path += \` C\${pt(add(P1, tangent(P1), k))} \${pt(add(P2, tangent(P2), -k))} \${pt(P2)}\`;
    path += \` C\${pt(add(add(P2, u, d), v, c))} \${pt(add(add(P2, u, d), v, b + c))} \${pt(E)}\`;
  }
  return \`\${path} Z\`;
}

// A smooth closed (or open) curve through points (Catmull-Rom as cubics).
function smooth(points, closed) {
  const at = i => points[closed ? (i + points.length) % points.length : Math.max(0, Math.min(points.length - 1, i))];
  let d = \`M\${pt(points[0])}\`;
  const last = closed ? points.length : points.length - 1;
  for (let i = 0; i < last; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    d += \` C\${pt(add(p1, sub(p2, p0), 1 / 6))} \${pt(add(p2, sub(p3, p1), -1 / 6))} \${pt(p2)}\`;
  }
  return closed ? \`\${d} Z\` : d;
}
function blob(x, y, w, h, count, wobble) {
  const points = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * 2 * Math.PI + (random() - 0.5) * (Math.PI / count) * (wobble / 100);
    const r = 0.5 * (1 - (wobble / 100) * 0.45 * random());
    points.push([x + w / 2 + Math.cos(angle) * r * w, y + h / 2 + Math.sin(angle) * r * h]);
  }
  return smooth(points, true);
}
function wave(x, y, w, h, waves, wobble) {
  const steps = waves * 2, amp = (h / 2) * Math.max(0.05, wobble / 100);
  const points = [];
  for (let i = 0; i <= steps; i++) {
    const jitter = 1 + (random() - 0.5) * (wobble / 100);
    points.push([x + (w * i) / steps, y + h / 2 + (i % 2 ? amp : -amp) * jitter]);
  }
  return \`\${smooth(points, false)} L\${pt([x + w, y + h])} L\${pt([x, y + h])} Z\`;
}
function star(x, y, w, h, count, inner, radius) {
  const polygon = inner >= 100;
  const total = polygon ? count : count * 2;
  const vertices = [];
  for (let i = 0; i < total; i++) {
    const angle = -Math.PI / 2 + (i / total) * 2 * Math.PI;
    const r = polygon || i % 2 === 0 ? 0.5 : 0.5 * (inner / 100);
    vertices.push([x + w / 2 + Math.cos(angle) * r * w, y + h / 2 + Math.sin(angle) * r * h]);
  }
  // Each point rounded: cut back along both sides, a curve through the corner.
  let d = "";
  vertices.forEach((V, i) => {
    const P = vertices[(i - 1 + total) % total], N = vertices[(i + 1) % total];
    const cut = Math.min(radius, len(sub(P, V)) / 2, len(sub(N, V)) / 2);
    const A = add(V, sub(P, V), cut / len(sub(P, V))), B = add(V, sub(N, V), cut / len(sub(N, V)));
    d += \`\${i ? " L" : "M"}\${pt(A)} C\${pt(add(A, sub(V, A), 2 / 3))} \${pt(add(B, sub(V, B), 2 / 3))} \${pt(B)}\`;
  });
  return \`\${d} Z\`;
}
const make = (x, y, w, h) => {
  if (SHAPE === "Squircle") return squircle(x, y, w, h, RADIUS, SMOOTHING);
  if (SHAPE === "Blob") return blob(x, y, w, h, Math.max(3, POINTS), WOBBLE);
  if (SHAPE === "Wave divider") return wave(x, y, w, h, WAVES, WOBBLE);
  return star(x, y, w, h, POINTS, INNER, RADIUS);
};
const path = (d, name) => {
  const p = penpot.createPath();
  p.d = d;
  p.name = name;
  p.fills = [fill(COLOUR)];
  p.strokes = [];
  return p;
};

const chosen = selection();
const made = [];
const name = \`\${SHAPE}\${SHAPE === "Star or polygon" ? \` · \${POINTS}\` : ""}\`;
for (const s of chosen) {
  if (s.type === "rectangle" && SHAPE !== "Wave divider") {
    // In the rectangle's place, with its look.
    const shape = path(make(s.x, s.y, s.width, s.height), s.name);
    if (Array.isArray(s.fills)) shape.fills = s.fills;
    shape.strokes = s.strokes ?? [];
    if (s.shadows?.length) shape.shadows = s.shadows;
    if (typeof s.opacity === "number") shape.opacity = s.opacity;
    const parent = s.parent;
    const index = parent ? parent.children.findIndex(c => c.id === s.id) : -1;
    if (parent && index >= 0) parent.insertChild(index, shape);
    s.remove();
    made.push(shape);
  } else if (s.type === "board") {
    // Inside the board, at the back: a wave along its bottom, others in the middle.
    const w = Math.min(WIDTH, s.width), h = Math.min(HEIGHT, s.height);
    const shape = SHAPE === "Wave divider" ? path(make(s.x, s.y + s.height - h, s.width, h), name) : path(make(s.x + (s.width - w) / 2, s.y + (s.height - h) / 2, w, h), name);
    s.insertChild(0, shape);
    made.push(shape);
  }
}
if (made.length === 0) {
  const c = viewport.center;
  made.push(path(make(Math.round(c.x - WIDTH / 2), Math.round(c.y - HEIGHT / 2), WIDTH, HEIGHT), name));
}
penpot.selection = made;
return \`\${made.length} \${made.length === 1 ? "shape" : "shapes"}: \${name}\${SHAPE === "Blob" || SHAPE === "Wave divider" ? \` (seed \${SEED || "random"})\` : ""}\`;
`;

const stickyNotes = `// Turns a list into sticky notes, for a workshop or a brainstorm in
// Penpot: each line a note. A line "# Ideas" starts a column with that
// title; a #tag in a note gives it the tag's colour (the same tag, the same
// colour), else the note takes its column's colour. Paste from anywhere:
// notes, a chat, a spreadsheet column. The notes are boards (to move,
// recolour or write on) next to everything else on the page.
const SIZE = param("Note size (px)", 180, { min: 80, max: 600, step: 10 });
const PER_ROW = param("Notes per row in a column", 2, { min: 1, max: 10, step: 1 });

const SAMPLE = \`# Ideas
Dark mode for the dashboard #ux
Export reports as PDF #feature
Keyboard shortcuts everywhere #ux
# Problems
Onboarding takes too long #ux
Search misses older files #bug
# Questions
Who uses the mobile app?
What do teams share most?\`;
const PALETTE = ["#fff3bf", "#ffd8e8", "#d3f9d8", "#d0ebff", "#e5dbff", "#ffe8cc", "#c3fae8", "#f1f3f5"];

const win = createWindow({ title: "Sticky notes", width: 480, height: 460 }, w => {
  const el = (tag, attrs, ...children) => w.createElement(tag, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    textarea { flex: 1; margin: 10px; padding: 8px; font: 13px/1.5 system-ui, sans-serif; border: 1px solid #8f9da366; border-radius: 6px; background: transparent; color: inherit; resize: none; }
    .bottom { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-top: 1px solid #8f9da355; }
    .bottom span { flex: 1; opacity: .8; }
    button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #6911d4; background: #6911d4; color: #fff; cursor: pointer; }
  \`));
  const area = el("textarea", { "aria-label": "Notes, one a line", spellcheck: "false" });
  w.onmessage = ({ data }) => { area.value = data.sample; };
  w.document.body.append(area, el("div", { class: "bottom" }, el("span", null, "One note a line; # Title starts a column."),
    el("button", { onclick: () => w.send({ notes: area.value }) }, "Make notes")));
});
win.send({ sample: SAMPLE });
const input = (await win.recv().catch(() => null))?.notes;
win.close();
if (!input || !input.trim()) return "No notes.";

// Columns of notes; tags give colours.
const columns = [];
for (const raw of input.split(/\\r?\\n/)) {
  const line = raw.replace(/^\\s*[-*•]\\s+/, "").trim();
  if (!line) continue;
  if (/^#\\s+/.test(line)) columns.push({ title: line.replace(/^#\\s+/, ""), notes: [] });
  else {
    if (columns.length === 0) columns.push({ title: "", notes: [] });
    const tags = [...line.matchAll(/(^|\\s)#([\\p{L}\\p{N}_-]+)/gu)].map(m => m[2].toLowerCase());
    columns[columns.length - 1].notes.push({ text: line.replace(/(^|\\s)#[\\p{L}\\p{N}_-]+/gu, "").trim() || line, tags });
  }
}
const tagColour = new Map();
for (const col of columns) for (const note of col.notes) for (const tag of note.tags) if (!tagColour.has(tag)) tagColour.set(tag, PALETTE[tagColour.size % PALETTE.length]);

const onPage = penpot.currentPage.root.children;
const X = onPage.length ? Math.round(Math.max(...onPage.map(s => s.x + s.width)) + 200) : 0;
const Y = onPage.length ? Math.round(Math.min(...onPage.map(s => s.y))) : 0;
const GAP = Math.round(SIZE * 0.12), PAD = Math.round(SIZE * 0.09);
const made = [];
let x = X, count = 0;
columns.forEach((col, ci) => {
  const colour = PALETTE[(ci + tagColour.size) % PALETTE.length];
  if (col.title) {
    const title = Text(col.title, { name: \`column · \${col.title}\`, x, y: Y, fontSize: String(Math.round(SIZE * 0.13)), fontWeight: "700" });
    title.fills = [fill("#212529")];
    made.push(title);
  }
  const top = Y + (col.title ? Math.round(SIZE * 0.3) : 0);
  col.notes.forEach((note, i) => {
    const nx = x + (i % PER_ROW) * (SIZE + GAP), ny = top + Math.floor(i / PER_ROW) * (SIZE + GAP);
    const paper = note.tags.length ? tagColour.get(note.tags[0]) : colour;
    const sticky = Board({ name: note.text.slice(0, 40), x: nx, y: ny, width: SIZE, height: SIZE, fills: [fill(paper)] });
    sticky.borderRadius = 3;
    sticky.shadows = [{ style: "drop-shadow", offsetX: 0, offsetY: 3, blur: 8, spread: 0, color: { color: "#000000", opacity: 0.12 }, hidden: false }];
    const words = Text(note.text, { name: "note", x: nx + PAD, y: ny + PAD, fontSize: String(Math.round(SIZE * 0.09)) });
    words.growType = "auto-height";
    words.resize(SIZE - 2 * PAD, words.height);
    words.fills = [fill("#212529")];
    sticky.appendChild(words);
    if (note.tags.length) {
      const tags = Text(note.tags.map(t => \`#\${t}\`).join(" "), { name: "tags", x: nx + PAD, y: ny + SIZE - PAD - Math.round(SIZE * 0.08), fontSize: String(Math.round(SIZE * 0.065)) });
      tags.fills = [fill("#495057")];
      sticky.appendChild(tags);
    }
    made.push(sticky);
    count++;
  });
  x += Math.min(PER_ROW, Math.max(1, col.notes.length)) * (SIZE + GAP) + SIZE * 0.4;
});
const group = Group({ name: \`Sticky notes · \${count}\` }, ...made);
viewport.focus(group);
return \`\${count} notes in \${columns.length} \${columns.length === 1 ? "column" : "columns"}\${tagColour.size ? \`, \${tagColour.size} tags\` : ""}\`;
`;

const translateLocal = `// Translates the texts of the selected boards with a translation model
// that runs in this browser (Opus-MT, CC-BY 4.0, through Transformers.js):
// nothing is sent anywhere. Each board gets a translated copy next to it
// ("Home · de"), or the texts change where they are; selected texts on
// their own change where they are. The first run of a language pair
// downloads its model (about 110 MB) and the browser keeps it. Line breaks
// stay; lines without letters (numbers, prices) are left alone. A text
// with mixed styles takes the style of its first letter.
const PAIR = param("Languages", "English → German", {
  choices: ["English → German", "German → English", "English → French", "French → English", "English → Spanish", "Spanish → English",
    "English → Italian", "Italian → English", "English → Dutch", "Dutch → English", "English → Swedish", "English → Russian", "Russian → English",
    "English → Ukrainian", "English → Chinese", "Chinese → English", "English → Japanese", "Japanese → English", "German → French", "French → German", "Polish → English"],
});
const WHERE = param("Put the translation", "Into copies of the boards", { choices: ["Into copies of the boards", "In place"] });

const CODES = { English: "en", German: "de", French: "fr", Spanish: "es", Italian: "it", Dutch: "nl", Swedish: "sv", Russian: "ru", Ukrainian: "uk", Chinese: "zh", Japanese: "ja", Polish: "pl" };
const [from, to] = PAIR.split(" → ").map(n => CODES[n]);
// Opus-MT calls Japanese "jap" as a target.
const model = \`Xenova/opus-mt-\${from}-\${to === "ja" ? "jap" : to}\`;

const chosen = selection();
if (chosen.length === 0) return "Select the boards (or texts) to translate.";
const textsIn = s => (s.type === "text" ? [s] : penpotUtils.findShapes(x => x.type === "text", s));
const all = chosen.flatMap(textsIn);
if (all.length === 0) return "No texts in the selection.";

// The lines to translate, each once.
const worth = line => /\\p{L}{2,}/u.test(line);
const lines = [...new Set(all.flatMap(t => t.characters.split("\\n").map(l => l.trim()).filter(worth)))];
print(\`\${lines.length} lines to translate, \${PAIR}… (the first run of a language pair loads its model)\`);

const w = createWorker(async w => {
  const { pipeline } = await w.import("@huggingface/transformers@4.3.2");
  // Transformers.js warns that Opus-MT's tokenizer has no fast version; it works.
  const warn = console.warn;
  console.warn = (...args) => { if (!/MarianTokenizer/.test(String(args[0]))) warn(...args); };
  const size = bytes => (bytes >= 1e6 ? \`\${Math.round(bytes / 1e6)} MB\` : \`\${Math.round(bytes / 1e3)} KB\`);
  w.onrequest = async ({ data: { model, lines } }) => {
    let shown = 0;
    const translate = await pipeline("translation", model, {
      dtype: "q8",
      progress_callback: p => {
        if (p.status === "progress_total" && p.total > 1e6 && p.progress - shown >= 20) {
          shown = p.progress;
          console.log(\`Loading the model… \${size(p.loaded)} of \${size(p.total)}\`);
        }
      },
    });
    const out = [];
    for (let i = 0; i < lines.length; i += 8) {
      const batch = await translate(lines.slice(i, i + 8), { max_new_tokens: 256 });
      out.push(...batch.map(r => r.translation_text));
      if (lines.length > 16) console.log(\`\${out.length} of \${lines.length} lines\`);
    }
    return out;
  };
});
const translated = await w.request({ model, lines }).catch(e => ({ error: e.message }));
w.terminate();
if (translated.error) return \`Could not translate: \${translated.error}\`;
// The model sometimes doubles the end mark ("vergessen??"): as many as the original has.
const tidy = (source, text) => (/([?!.])\\1$/.test(source) ? text : text.replace(/([?!.])\\1+$/, "$1"));
const map = new Map(lines.map((l, i) => [l, tidy(l, translated[i])]));
// A text's translation: line by line, the spaces around each kept.
const translate = text => text.split("\\n").map(line => {
  const core = line.trim();
  return map.has(core) ? line.replace(core, () => map.get(core)) : line;
}).join("\\n");
const mixed = t => [t.fontFamily, t.fontSize, t.fontWeight, t.fills].includes("mixed");

// The board a text is in, at the top of the page.
const boardOf = t => {
  let b = t.parent;
  while (b && b.parent && b.parent.id !== penpot.currentPage.root.id) b = b.parent;
  return b && b.type === "board" ? b : null;
};
let changed = 0, mixedCount = 0, wrapped = 0;
const set = t => {
  const before = t.characters;
  const next = translate(before);
  if (next === before) return;
  if (mixed(t)) mixedCount++;
  t.characters = next;
  changed++;
  // Much longer than before and on one growing line: it wraps inside its
  // board instead of running out of it, with the same margin on the right.
  const board = boardOf(t);
  if (t.growType === "auto-width" && next.length > before.length * 1.15 && board) {
    const room = board.x + board.width - t.x - Math.max(0, t.x - board.x);
    if (room > 20) {
      t.growType = "auto-height";
      t.resize(room, t.height);
      wrapped++;
    }
  }
};
const made = [];
for (const s of chosen) {
  if (WHERE === "Into copies of the boards" && s.type === "board") {
    // A copy right of the board and of copies made before.
    const right = penpot.currentPage.root.children.filter(x => x.id === s.id || x.name.startsWith(\`\${s.name} · \`)).reduce((m, x) => Math.max(m, x.x + x.width), s.x + s.width);
    const copy = s.clone();
    copy.name = \`\${s.name} · \${to}\`;
    copy.x = right + 80;
    copy.y = s.y;
    textsIn(copy).forEach(set);
    made.push(copy);
  } else textsIn(s).forEach(set);
}
if (made.length) {
  penpot.selection = made;
  viewport.focus(made);
}
if (mixedCount) print(\`\${mixedCount} texts had mixed styles; they now have the style of their first letter.\`);
if (wrapped) print(\`\${wrapped} longer \${wrapped === 1 ? "text now wraps" : "texts now wrap"} inside their board.\`);
return \`\${changed} \${changed === 1 ? "text" : "texts"} in \${PAIR.split(" → ")[1]}\${made.length ? \`, in \${made.length} board \${made.length === 1 ? "copy" : "copies"}\` : ""}\`;
`;

const depthBlur = `// Blurs a photo's background by how far away things are, as a portrait
// camera does: what is in the middle of the picture (or the nearest part)
// and everything nearer stays sharp, the rest blurs. An AI model (Depth Anything V2 small, Apache-2.0, through
// Transformers.js) estimates the depth of every pixel in this browser;
// nothing is uploaded. Or get the depth map itself (white is near), or let
// the distance fade into a colour (haze). The first run downloads the
// model (about 27 MB) and the browser keeps it. The result is a new layer
// next to the original.
const EFFECT = param("Effect", "Blur the background", { choices: ["Blur the background", "Depth map", "Haze in the distance"] });
const BLUR = param("Blur (px)", 12, { min: 1, max: 60, step: 1 });
const FOCUS = param("In focus", "What is in the middle", { choices: ["What is in the middle", "The nearest third", "The nearest half"] });
const HAZE = param("Haze colour", "#dbe4ff");
const SCALE = param("Scale", 1, { min: 0.5, max: 3, step: 0.5 });

const layer = selection(0);
if (!layer) return "Select a photo (or any layer) first.";
let png;
for (let tries = 0; !png; tries++) {
  try {
    png = await layer.export({ type: "png", scale: SCALE });
  } catch (e) {
    if (tries >= 4) throw e;
    await sleep(1500);
  }
}

const worker = createWorker(async w => {
  const { pipeline, RawImage } = await w.import("@huggingface/transformers@4.3.2");
  const size = bytes => (bytes >= 1e6 ? \`\${Math.round(bytes / 1e6)} MB\` : \`\${Math.round(bytes / 1e3)} KB\`);
  let shown = 0;
  const estimate = await pipeline("depth-estimation", "onnx-community/depth-anything-v2-small", {
    dtype: "q8",
    progress_callback: p => {
      if (p.status === "progress_total" && p.total > 1e6 && p.progress - shown >= 20) {
        shown = p.progress;
        console.log(\`Loading the model… \${size(p.loaded)} of \${size(p.total)}\`);
      }
    },
  });
  w.onrequest = async ({ data: o }) => {
    const blob = new Blob([o.png], { type: "image/png" });
    const image = await RawImage.fromBlob(blob);
    const W = image.width, H = image.height;
    let { depth } = await estimate(image);
    if (depth.width !== W || depth.height !== H) depth = await depth.resize(W, H);
    // Depth 0..1, 1 the nearest.
    const raw = depth.data, step = depth.channels ?? 1;
    let lo = 255, hi = 0;
    for (let i = 0; i < raw.length; i += step) { lo = Math.min(lo, raw[i]); hi = Math.max(hi, raw[i]); }
    const near = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) near[i] = (raw[i * step] - lo) / Math.max(1, hi - lo);
    const canvas = new OffscreenCanvas(W, H), g = canvas.getContext("2d");
    const bitmap = await createImageBitmap(blob);
    g.drawImage(bitmap, 0, 0);
    const out = g.getImageData(0, 0, W, H), px = out.data;
    if (o.effect === "Depth map") {
      for (let i = 0; i < W * H; i++) { const v = Math.round(near[i] * 255); px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v; px[i * 4 + 3] = 255; }
    } else if (o.effect === "Haze in the distance") {
      const [hr, hg, hb] = o.haze;
      for (let i = 0; i < W * H; i++) {
        const k = Math.pow(1 - near[i], 1.6) * 0.85;
        px[i * 4] += (hr - px[i * 4]) * k; px[i * 4 + 1] += (hg - px[i * 4 + 1]) * k; px[i * 4 + 2] += (hb - px[i * 4 + 2]) * k;
      }
    } else {
      // The sharp part: as near as the middle of the picture (its median
      // depth there) or nearer; or the nearest share of the picture.
      let edge;
      if (o.focus === "What is in the middle") {
        const middle = [];
        for (let y = Math.floor(H * 0.3); y < H * 0.7; y += 4) for (let x = Math.floor(W * 0.35); x < W * 0.65; x += 4) middle.push(near[y * W + x]);
        middle.sort((a, b) => a - b);
        edge = (middle[Math.floor(middle.length / 2)] ?? 0.5) - 0.06;
      } else {
        const sample = [];
        for (let i = 0; i < W * H; i += 16) sample.push(near[i]);
        sample.sort((a, b) => a - b);
        edge = sample[Math.floor(sample.length * (1 - (o.focus === "The nearest half" ? 0.5 : 1 / 3)))] ?? 0.5;
      }
      const blurred = new OffscreenCanvas(W, H), b = blurred.getContext("2d");
      b.filter = \`blur(\${o.blur}px)\`;
      b.drawImage(bitmap, 0, 0);
      const soft = b.getImageData(0, 0, W, H).data;
      for (let i = 0; i < W * H; i++) {
        // Smoothly from blurred (far) to sharp (near) around the edge.
        const t = Math.min(1, Math.max(0, (near[i] - (edge - 0.08)) / 0.12));
        const sharp = t * t * (3 - 2 * t);
        for (let k = 0; k < 3; k++) px[i * 4 + k] = px[i * 4 + k] * sharp + soft[i * 4 + k] * (1 - sharp);
      }
    }
    g.putImageData(out, 0, 0);
    return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  };
});
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.replace(/^#?/, "#").slice(i, i + 2), 16) || 0);
print(\`\${EFFECT}… (the first run loads the model)\`);
const result = await worker.request({ png, effect: EFFECT, blur: Math.round(BLUR * SCALE), focus: FOCUS, haze: rgb(HAZE) }).catch(e => ({ error: e.message }));
worker.terminate();
if (result.error) return \`Could not do it: \${result.error}\`;

const name = \`\${layer.name} (\${{ "Blur the background": "background blurred", "Depth map": "depth", "Haze in the distance": "haze" }[EFFECT]})\`;
const image = await penpot.uploadMediaData(name, result, "image/png");
// Right of the photo, and of what was made from it before.
const right = penpot.currentPage.root.children.filter(s => s.id === layer.id || s.name.startsWith(\`\${layer.name} (\`)).reduce((m, s) => Math.max(m, s.x + s.width), layer.x + layer.width);
const copy = Rectangle({ name, x: right + 24, y: layer.y, width: layer.width, height: layer.height, fills: [{ fillOpacity: 1, fillImage: image }] });
penpot.selection = [copy];
return copy;
`;

const calendar = `// Lays out a calendar: a month or a whole year, in German or English,
// weeks from Monday or Sunday, with the week numbers if you like, the
// weekends tinted and your dates marked ("2027-12-24 Christmas Eve" or
// "24.12. Heiligabend", comma-separated or one a line). Each month is a
// board to restyle; the days are texts, so it stays editable.
const YEAR = param("Year", 2027, { min: 1900, max: 2200, step: 1 });
const MONTH = param("Month", "Whole year", {
  choices: ["Whole year", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
});
const LANGUAGE = param("Language", "Deutsch", { choices: ["Deutsch", "English"] });
const START = param("Weeks start on", "Monday", { choices: ["Monday", "Sunday"] });
const WEEKS = param("Week numbers", true);
const DATES = param("Marked dates", "01.01. Neujahr, 01.05. Tag der Arbeit, 03.10. Tag der Deutschen Einheit, 24.12. Heiligabend");
const ACCENT = param("Accent colour", "#6911d4");
const CELL = param("Day size (px)", 40, { min: 20, max: 120, step: 2 });

const de = LANGUAGE === "Deutsch";
const MONTHS = de ? ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"]
  : ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = de ? ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"] : ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const monday = START === "Monday";
const header = monday ? DAYS : [DAYS[6], ...DAYS.slice(0, 6)];

// Marked dates: "2027-12-24 Label", "24.12.2027 Label" or "24.12. Label" (this year).
const marks = new Map();
for (const raw of DATES.split(/[,\\n]/)) {
  const entry = raw.trim();
  let m = /^(\\d{4})-(\\d{1,2})-(\\d{1,2})\\s*(.*)$/.exec(entry), y, mo, d, label;
  if (m) [, y, mo, d, label] = m;
  else if ((m = /^(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})?\\s*(.*)$/.exec(entry))) [, d, mo, y, label] = m;
  else continue;
  const key = \`\${Number(y || YEAR)}-\${Number(mo)}-\${Number(d)}\`;
  marks.set(key, [...(marks.get(key) ?? []), label.trim()].filter(Boolean));
}
// ISO 8601 week number.
const isoWeek = date => {
  const t = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
};
const now = new Date();
const todayKey = \`\${now.getFullYear()}-\${now.getMonth() + 1}-\${now.getDate()}\`;

// Rows of months a bit further apart: Penpot writes each board's name above it.
const PAD = Math.round(CELL * 0.5), GAP = Math.round(CELL * 0.75), ROW_GAP = Math.round(CELL * 1.5);
const cols = 7 + (WEEKS ? 1 : 0);
const monthWidth = cols * CELL + 2 * PAD;
const monthHeight = PAD + CELL * 1.2 + CELL * 0.8 + 6 * CELL + PAD;
const size = v => String(Math.round(v));
const text = (chars, x, y, fontSize, { weight = "400", colour = "#212529", name } = {}) => {
  const t = Text(chars, { name: name ?? chars, x: Math.round(x), y: Math.round(y), fontSize: size(fontSize), fontWeight: weight });
  t.fills = [fill(colour)];
  return t;
};
// A text centred in its cell: as wide as the cell, aligned to the middle.
const centred = (chars, cx, cy, fontSize, opts) => {
  const t = text(chars, cx - CELL / 2, cy - fontSize * 0.7, fontSize, opts);
  t.growType = "fixed";
  t.resize(CELL, Math.round(fontSize * 1.4));
  t.align = "center";
  return t;
};

// A pause now and then: on a busy page each new layer takes Penpot longer.
let rested = Date.now();
const breathe = async () => {
  if (Date.now() - rested > 300) {
    await sleep(1);
    rested = Date.now();
  }
};

async function month(index, X, Y) {
  const board = Board({ name: \`\${MONTHS[index]} \${YEAR}\`, x: X, y: Y, width: monthWidth, height: Math.round(monthHeight), fills: [fill("#ffffff")] });
  board.borderRadius = Math.round(CELL * 0.3);
  board.strokes = [stroke("#e9ecef", 1)];
  const put = s => (board.appendChild(s), s);
  put(text(\`\${MONTHS[index]} \${YEAR}\`, X + PAD, Y + PAD, CELL * 0.45, { weight: "700", name: "title" }));
  const top = Y + PAD + CELL * 1.2;
  const left = X + PAD + (WEEKS ? CELL : 0);
  if (WEEKS) put(centred(de ? "KW" : "Wk", X + PAD + CELL / 2, top + CELL * 0.4, CELL * 0.26, { colour: "#adb5bd", name: "week" }));
  header.forEach((d, i) => put(centred(d, left + i * CELL + CELL / 2, top + CELL * 0.4, CELL * 0.28, { weight: "600", colour: "#868e96", name: d })));
  const first = new Date(YEAR, index, 1);
  const offset = (first.getDay() + (monday ? 6 : 0)) % 7;
  const days = new Date(YEAR, index + 1, 0).getDate();
  const notes = [];
  for (let day = 1; day <= days; day++) {
    await breathe();
    const cellIndex = offset + day - 1, row = Math.floor(cellIndex / 7), col = cellIndex % 7;
    const cx = left + col * CELL + CELL / 2, cy = top + CELL * 0.8 + row * CELL + CELL / 2;
    const date = new Date(YEAR, index, day);
    const weekend = date.getDay() === 0 || date.getDay() === 6;
    const key = \`\${YEAR}-\${index + 1}-\${day}\`;
    const marked = marks.get(key);
    // The week of the row's Monday (with weeks from Sunday, the day after it).
    if (WEEKS && (col === 0 || day === 1)) put(centred(String(isoWeek(new Date(YEAR, index, day - col + (monday ? 0 : 1)))), X + PAD + CELL / 2, cy, CELL * 0.24, { colour: "#adb5bd", name: "week" }));
    if (marked) {
      const dot = put(Ellipse({ name: \`mark · \${day}\`, x: Math.round(cx - CELL * 0.4), y: Math.round(cy - CELL * 0.4), width: Math.round(CELL * 0.8), height: Math.round(CELL * 0.8), fills: [fill(ACCENT)] }));
      dot.name = \`mark · \${marked.join(", ") || day}\`;
      if (marked.length) notes.push(\`\${day}. \${marked.join(", ")}\`);
    } else if (key === todayKey) {
      const ring = put(Ellipse({ name: "today", x: Math.round(cx - CELL * 0.4), y: Math.round(cy - CELL * 0.4), width: Math.round(CELL * 0.8), height: Math.round(CELL * 0.8), fills: [] }));
      ring.strokes = [stroke(ACCENT, 1.5)];
    }
    put(centred(String(day), cx, cy, CELL * 0.32, { weight: marked ? "700" : "400", colour: marked ? "#ffffff" : weekend ? "#e03131" : "#212529", name: String(day) }));
  }
  // The marked days, written under the month.
  if (notes.length) {
    const list = text(notes.join("\\n"), X + PAD, Y + monthHeight - PAD * 0.4, CELL * 0.26, { colour: "#495057", name: "marked days" });
    board.resize(monthWidth, Math.round(monthHeight + notes.length * CELL * 0.26 * 1.3 + PAD * 0.4));
    board.appendChild(list);
  }
  return board;
}

const onPage = penpot.currentPage.root.children;
const X = onPage.length ? Math.round(Math.max(...onPage.map(s => s.x + s.width)) + 200) : 0;
const Y = onPage.length ? Math.round(Math.min(...onPage.map(s => s.y))) : 0;
const EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const which = MONTH === "Whole year" ? [...Array(12).keys()] : [EN.indexOf(MONTH)];
// Four months a row, each row below the tallest month above it.
const made = [];
let rowTop = Y, rowHeight = 0;
for (const [i, m] of which.entries()) {
  if (i > 0 && i % 4 === 0) {
    rowTop += rowHeight + ROW_GAP;
    rowHeight = 0;
  }
  const board = await month(m, X + (i % 4) * (monthWidth + GAP), Math.round(rowTop));
  rowHeight = Math.max(rowHeight, board.height);
  made.push(board);
}
viewport.focus(made);
const markedHere = [...marks.keys()].filter(k => k.startsWith(\`\${YEAR}-\`) && which.includes(Number(k.split("-")[1]) - 1)).length;
return \`\${made.length === 12 ? \`The year \${YEAR}\` : \`\${MONTH} \${YEAR}\`}: \${made.length} \${made.length === 1 ? "month" : "months"}\${markedHere ? \`, \${markedHere} marked \${markedHere === 1 ? "day" : "days"}\` : ""}\`;
`;

const ocrText = `// Reads the text in a picture (a screenshot, a photo of a sketch, a scan)
// and makes it into text layers you can edit, where the text was: a text
// per line or per paragraph, next to the picture or over it. It also goes
// to the clipboard. Tesseract (Apache-2.0) runs in this browser; nothing
// is uploaded. The first run for a language downloads its data (English
// about 4 MB), and the browser keeps it.
const LANGUAGE = param("Language", "English", { choices: ["English", "German", "English and German", "French", "Spanish", "Italian"] });
const AS = param("Texts", "A text per line", { choices: ["A text per line", "A text per paragraph", "One text"] });
const PLACE = param("Place", "Next to the picture", { choices: ["Next to the picture", "Over the picture"] });
const COLOUR = param("Text colour", "#212529");

const layer = selection(0);
if (!layer) return "Select a picture (or any layer with text in it).";
const langs = { English: "eng", German: "deu", "English and German": "eng+deu", French: "fra", Spanish: "spa", Italian: "ita" }[LANGUAGE];
// Bigger is easier to read: about 2000 px across, at most three times.
const scale = Math.max(1, Math.min(3, 2000 / Math.max(layer.width, layer.height)));
let png;
for (let tries = 0; !png; tries++) {
  try {
    png = await layer.export({ type: "png", scale });
  } catch (e) {
    if (tries >= 4) throw e;
    await sleep(1500);
  }
}

const worker = createWorker(async w => {
  const Tesseract = await w.import("tesseract.js@7.0.0");
  let last = 0;
  w.onrequest = async ({ data: o }) => {
    const reader = await Tesseract.createWorker(o.langs, 1, {
      logger: m => {
        if (m.status?.startsWith("loading") && m.progress === 1 && Date.now() - last > 500) {
          last = Date.now();
          console.log(m.status);
        }
      },
    });
    const { data } = await reader.recognize(new Blob([o.png], { type: "image/png" }), {}, { blocks: true });
    await reader.terminate();
    const box = b => ({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 });
    return {
      text: data.text,
      paragraphs: (data.blocks ?? []).flatMap(b => b.paragraphs).map(p => ({
        text: p.lines.map(l => l.text.trim()).join("\\n"),
        box: box(p.bbox),
        // rowHeight is about the font size (whatever letters the line has);
        // the baseline is where the letters sit.
        lines: p.lines.map(l => ({ text: l.text.trim(), box: box(l.bbox), size: l.rowAttributes?.rowHeight ?? (l.bbox.y1 - l.bbox.y0) * 1.1, baseline: l.baseline ? Math.max(l.baseline.y0, l.baseline.y1) : null, confidence: l.confidence })),
      })),
    };
  };
});
print(\`Reading \${layer.name} (\${LANGUAGE})…\`);
const found = await worker.request({ png, langs }, 300_000).catch(e => ({ error: e.message }));
worker.terminate();
if (found.error) return \`Could not read it: \${found.error}\`;
const lines = found.paragraphs.flatMap(p => p.lines).filter(l => l.text);
if (lines.length === 0) return "No text found in it.";

// Where the texts go: over the picture, or the same layout right of it.
const ox = PLACE === "Over the picture" ? layer.x : layer.x + layer.width + 40;
const oy = layer.y;
const at = b => ({ x: Math.round(ox + b.x / scale), y: Math.round(oy + b.y / scale), w: Math.max(8, Math.round(b.w / scale)), h: Math.max(6, Math.round(b.h / scale)) });
// The font size from Tesseract's row height, a little more: it reads it a bit short.
const sizeOf = h => String(Math.max(6, Math.round((h / scale) * 1.03)));
// A text's top, from where its letters sit: Penpot puts the baseline about
// 0.95 of the font size below the top of a text (line height 1.2).
const topOf = (l, size) => (l.baseline !== null ? Math.round(oy + l.baseline / scale - Number(size) * 0.95) : at(l.box).y);
const made = [];
const text = (chars, box, size, name) => {
  const t = Text(chars, { name, x: box.x, y: box.y, fontSize: size });
  t.fills = [fill(COLOUR)];
  made.push(t);
  return t;
};
if (AS === "A text per line") {
  for (const l of lines) {
    const size = sizeOf(l.size);
    text(l.text, { ...at(l.box), y: topOf(l, size) }, size, l.text.slice(0, 40));
  }
} else if (AS === "A text per paragraph") {
  for (const p of found.paragraphs.filter(p => p.text.trim())) {
    const size = sizeOf(p.lines.reduce((n, l) => n + l.size, 0) / p.lines.length);
    const box = { ...at(p.box), y: topOf(p.lines[0], size) };
    const t = text(p.text, box, size, p.text.split("\\n")[0].slice(0, 40));
    t.growType = "auto-height";
    t.resize(Math.round(box.w * 1.05), t.height);
  }
} else {
  const box = at({ x: Math.min(...lines.map(l => l.box.x)), y: Math.min(...lines.map(l => l.box.y)), w: Math.max(...lines.map(l => l.box.x + l.box.w)) - Math.min(...lines.map(l => l.box.x)), h: 0 });
  const size = sizeOf(lines.reduce((n, l) => n + l.size, 0) / lines.length);
  const t = text(lines.map(l => l.text).join("\\n"), { ...box, y: topOf(lines[0], size) }, size, \`Text from \${layer.name}\`);
  t.growType = "auto-height";
  t.resize(Math.round(box.w * 1.05), t.height);
}
const group = penpot.group(made);
group.name = \`Text from \${layer.name}\`;
penpot.selection = [group];
copy(found.text.trim());
const unsure = lines.filter(l => l.confidence < 60).length;
print(\`\${lines.length} \${lines.length === 1 ? "line" : "lines"}\${unsure ? \`, \${unsure} read with little confidence\` : ""} · the text is on the clipboard too\`);
return found.text.trim();
`;

const findReplace = `// Finds and replaces text in the selected text layers, or on the whole page.
const find = await prompt("Find", "");
if (!find) return "Nothing to find.";
const replace = await prompt(\`Replace "\${find}" with\`, "");
if (replace === null) return "Nothing changed.";

const scope = selection().length > 0 ? selection() : [penpot.currentPage.root];
const texts = scope
  .flatMap(s => [s, ...penpotUtils.findShapes(() => true, s)])
  .filter(s => s.type === "text");
const changed = [];
for (const text of texts) {
  if (!text.characters.includes(find)) continue;
  const before = text.characters;
  text.characters = before.split(find).join(replace);
  changed.push({ name: text.name, before, after: text.characters });
}
print(\`\${changed.length} of \${texts.length} text layers changed\`);
return changed;
`;

const contrastCheck = `// Checks the contrast of every text layer on this page against the board
// behind it (WCAG 2): 4.5:1 for normal text, 3:1 for large text.
// Selects the text layers that fall short.
const texts = penpotUtils.findShapes(s => s.type === "text", penpot.currentPage.root);
const rows = [];
const failing = [];
for (const text of texts) {
  const color = solid(text.fills);
  if (!color) continue;
  const ratio = contrast(color, background(text));
  const size = parseFloat(text.fontSize) || 14;
  const large = size >= 24 || (size >= 18.66 && Number(text.fontWeight) >= 700);
  const need = large ? 3 : 4.5;
  rows.push({ name: text.name, ratio: Math.round(ratio * 100) / 100, need, ok: ratio >= need });
  if (ratio < need) failing.push(text);
}
penpot.selection = failing;
console.table(rows);
return \`\${failing.length} of \${rows.length} text layers need more contrast\`;

function solid(fills) {
  if (!Array.isArray(fills)) return null;
  const fill = fills.find(f => f.fillColor && !f.fillImage && (f.fillOpacity ?? 1) > 0);
  return fill ? fill.fillColor : null;
}

function background(shape) {
  for (let p = shape.parent; p && p.id !== penpot.currentPage.root.id; p = p.parent) {
    const color = p.type === "group" ? null : solid(p.fills);
    if (color) return color;
  }
  return "#ffffff";
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function luminance(hex) {
  const n = parseInt(hex.slice(1, 7), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(v => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
`;

const placeholder = `// Placeholder text for the selected text layers, or for a new text layer in
// the middle of the view when no text is selected.
// "Keep each text's length" gives each text about as many words as it has
// now, line by line, so a button stays a word or two and a paragraph stays a
// paragraph; capitals and the last full stop are kept too. Otherwise every
// text gets the amount below. German and English are made-up sentences of
// common words, to see how a real language fills the space (German words run
// longer).
const AMOUNT = param("Amount", 3, { min: 1, max: 50, step: 1 });
const UNIT = param("Unit", "sentences", { choices: ["words", "sentences", "paragraphs"] });
const LANGUAGE = param("Language", "Latin", { choices: ["Latin", "German", "English"] });
const LOREM = param('Start with "Lorem ipsum"', true);
const KEEP = param("Keep each text's length", true);

const WORDS = {
  Latin: \`lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et
    dolore magna aliqua enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo
    consequat duis aute irure in reprehenderit voluptate velit esse cillum fugiat nulla pariatur excepteur sint
    occaecat cupidatat non proident sunt culpa qui officia deserunt mollit anim id est laborum curabitur pretium
    tincidunt lacus nunc gravida vitae porta mauris viverra integer feugiat scelerisque varius morbi\`,
  German: \`und der die das ist nicht mit auf für eine einen wird werden sich auch noch nach bei aus wie
    über unter zwischen immer schon wieder heute morgen gemeinsam einfach schnell sicher wichtig neue alle
    Gestaltung Entwicklung Anwendung Einstellungen Übersicht Zusammenarbeit Oberfläche Benutzerkonto Seite
    Fenster Auswahl Ergebnis Vorschau Projekt Datei Mitarbeiter Unternehmen Möglichkeiten Veränderung
    Rechnungsadresse Lieferung Bestellung Nachricht Benachrichtigungen Verwaltung Sicherheit Zeitraum
    gespeichert geändert angezeigt verbunden ausgewählt bearbeitet hinzugefügt\`,
  English: \`the and of to a in is that for it with as on be at by this from or have an they which one
    you all we can will more about when your there use each how their time if up out them then many
    some would make like into over new also back after work first well way even because any these
    give most people project account settings overview results preview payment delivery message team
    simple quickly safely together changes details members screen window choose share\`,
};
const words = WORDS[LANGUAGE].split(/\\s+/).filter(Boolean);
const OPENING = "Lorem ipsum dolor sit amet".split(" ");

const pick = list => list[Math.floor(Math.random() * list.length)];
const capital = s => s.charAt(0).toUpperCase() + s.slice(1);
// count words, never the same word twice in a row.
function run(count) {
  const out = [];
  while (out.length < count) {
    const w = pick(words);
    if (w !== out[out.length - 1]) out.push(w);
  }
  return out;
}
function sentence(count = 6 + Math.floor(Math.random() * 9)) {
  const list = run(count);
  if (list.length > 8) list[3 + Math.floor(Math.random() * (list.length - 6))] += ",";
  return \`\${capital(list.join(" "))}.\`;
}
const paragraph = () => Array.from({ length: 3 + Math.floor(Math.random() * 4) }, () => sentence()).join(" ");

// The amount below, in words, sentences or paragraphs.
function amount() {
  if (UNIT === "words") return \`\${capital(run(AMOUNT).join(" "))}.\`;
  if (UNIT === "sentences") return Array.from({ length: AMOUNT }, () => sentence()).join(" ");
  return Array.from({ length: AMOUNT }, paragraph).join("\\n\\n");
}
// As long as \`old\`: the same lines, each with as many words, the same
// capitals and the same last mark (or none, as on a button).
function like(old) {
  return old.split("\\n").map(line => {
    const count = line.split(/\\s+/).filter(Boolean).length;
    if (count === 0) return line;
    let text = run(count).join(" ");
    text = line === line.toUpperCase() && /[A-ZÄÖÜ]/.test(line) ? text.toUpperCase() : capital(text);
    // Long lines are sentences: a full stop now and then.
    if (count > 14) text = text.split(" ").map((w, i, all) => (i > 0 && i % 10 === 9 && i < all.length - 3 ? \`\${w}.\` : w)).join(" ").replace(/\\. (\\S)/g, (m, c) => \`. \${c.toUpperCase()}\`);
    const end = line.trimEnd().match(/[.!?:…]$/);
    return end ? text + end[0] : text;
  }).join("\\n");
}
// "Lorem ipsum dolor sit amet" in place of the first words (Latin only).
function opening(text) {
  if (!LOREM || LANGUAGE !== "Latin") return text;
  const [first, ...more] = text.split("\\n");
  const parts = first.split(" ");
  const n = Math.min(OPENING.length, parts.length);
  const firstUpper = first === first.toUpperCase();
  for (let i = 0; i < n; i++) {
    const last = i === parts.length - 1 ? parts[i].match(/[.,!?:…]*$/)[0] : "";
    parts[i] = (firstUpper ? OPENING[i].toUpperCase() : i === 0 ? OPENING[i] : OPENING[i].toLowerCase()) + last;
  }
  return [parts.join(" "), ...more].join("\\n");
}

const texts = selection().filter(s => s.type === "text");
if (texts.length === 0) {
  const text = Text(opening(amount()), { x: viewport.center.x - 160, y: viewport.center.y - 40, width: 320, growType: "auto-height", name: "Lorem ipsum" });
  penpot.selection = [text];
  return \`A new text layer with \${UNIT === "words" ? \`\${AMOUNT} words\` : \`\${AMOUNT} \${UNIT}\`}\`;
}
for (const [i, t] of texts.entries()) {
  const keep = KEEP && t.characters.trim() !== "";
  const text = keep ? like(t.characters) : amount();
  t.characters = i === 0 ? opening(text) : text;
}
return texts.map(t => t.characters);
`;

const workerBasics = `// Counts primes in a Web Worker. Work that would freeze Penpot here runs in
// the plugin window instead. request() sends a question and waits for the
// answer; the worker answers with onrequest.
// The worker cannot see the script's variables or use \`penpot\`.
const w = createWorker(w => {
  w.onrequest = ({ data: limit }) => {
    const sieve = new Uint8Array(limit + 1);
    let count = 0;
    for (let i = 2; i <= limit; i++) {
      if (sieve[i]) continue;
      count++;
      for (let j = i * i; j <= limit; j += i) sieve[j] = 1;
    }
    return count;
  };
});

for (const limit of [1e5, 1e6, 1e7]) {
  const start = Date.now();
  const count = await w.request(limit);
  print(\`\${count.toLocaleString()} primes below \${limit.toLocaleString()} (\${Date.now() - start} ms)\`);
}
w.terminate();
`;

const workerLibrary = `// Uses an npm library in a worker: w.import() loads chroma-js from jsDelivr.
// It makes a colour scale in the Lab colour space; the script draws it.
const FROM = "#fafa6e";
const TO = "#2a4858";
const STEPS = 9;

const w = createWorker(async w => {
  const chroma = await w.import("chroma-js@2.4.2");
  w.onrequest = ({ data }) => chroma.scale(data.colors).mode("lab").colors(data.steps);
});
const colors = await w.request({ colors: [FROM, TO], steps: STEPS });
w.terminate();

const SIZE = 48;
const board = penpot.createBoard();
board.name = "Colour scale";
board.resize(STEPS * SIZE, SIZE);
const center = penpot.viewport.center;
board.x = Math.round(center.x - board.width / 2);
board.y = Math.round(center.y - SIZE / 2);
colors.forEach((color, i) => {
  const swatch = penpot.createRectangle();
  board.appendChild(swatch);
  swatch.name = color;
  swatch.resize(SIZE, SIZE);
  swatch.x = board.x + i * SIZE;
  swatch.y = board.y;
  swatch.fills = [{ fillColor: color, fillOpacity: 1 }];
});
penpot.selection = [board];
return colors;
`;

const d3Chart = `// Charts the fill colours used on this page with D3: a ring with one slice
// per colour, drawn in that colour and sized by how many layers use it.
// D3 needs a DOM, so it runs in a hidden iframe worker; the chart comes
// back as SVG and goes into Penpot as layers.
const counts = {};
for (const shape of find(() => true)) {
  for (const f of Array.isArray(shape.fills) ? shape.fills : []) {
    if (f.fillColor) counts[f.fillColor.toLowerCase()] = (counts[f.fillColor.toLowerCase()] ?? 0) + 1;
  }
}
const colors = Object.entries(counts)
  .map(([color, count]) => ({ color, count }))
  .sort((a, b) => b.count - a.count)
  .slice(0, 12);
if (colors.length === 0) return "No fill colours on this page.";

const w = createWorker({ iframe: true }, async w => {
  const d3 = await w.import("d3@7.9.0");
  const data = await w.recv();
  const size = 440;
  const radius = size / 2 - 70;
  const slices = d3.pie().value(d => d.count).sort(null)(data);
  const ring = d3.arc().innerRadius(radius * 0.58).outerRadius(radius).cornerRadius(3).padAngle(0.01);
  const labelAt = d3.arc().innerRadius(radius + 30).outerRadius(radius + 30);

  const svg = d3.create("svg").attr("width", size).attr("height", size).attr("viewBox", [0, 0, size, size]);
  const g = svg.append("g").attr("transform", \`translate(\${size / 2},\${size / 2})\`);
  g.selectAll("path").data(slices).join("path")
    .attr("d", ring).attr("fill", d => d.data.color).attr("stroke", "#ffffff").attr("stroke-width", 1.5);
  g.selectAll("text").data(slices).join("text")
    .attr("transform", d => \`translate(\${labelAt.centroid(d)})\`)
    .attr("text-anchor", "middle").attr("font-family", "sans-serif").attr("font-size", 11).attr("fill", "#333333")
    .text(d => \`\${d.data.color} ×\${d.data.count}\`);
  g.append("text").attr("text-anchor", "middle").attr("dy", "0.35em")
    .attr("font-family", "sans-serif").attr("font-size", 16).attr("fill", "#333333")
    .text(\`\${data.length} colours\`);
  w.send(svg.node().outerHTML);
});
w.send(colors);
const chart = fromSvg(await w.recv());
if (!chart) throw new Error("Penpot could not read the SVG.");
chart.name = "Colours on this page";
const center = penpot.viewport.center;
chart.x = Math.round(center.x - chart.width / 2);
chart.y = Math.round(center.y - chart.height / 2);
penpot.viewport.zoomIntoView([chart]);
penpot.selection = [chart];
return colors;
`;

const findWindow = `// A small tool window: it lists the layers of this page, with a filter.
// Click a layer to select it in Penpot and zoom to it. The script runs
// until you close the window.
const layers = find(() => true).map(s => ({ id: s.id, name: s.name, type: s.type }));

const win = createWindow({ title: "Find layers", width: 320, height: 440 }, async w => {
  const layers = await w.recv();
  const doc = w.document;
  doc.head.append(w.createElement("style", null, \`
    body { margin: 0; display: flex; flex-direction: column; height: 100vh; }
    input { margin: 10px; padding: 6px 8px; border-radius: 6px; border: 1px solid #8f9da3; font: inherit; }
    ul { list-style: none; margin: 0; padding: 0 6px 10px; overflow: auto; flex: 1; }
    li { padding: 5px 8px; border-radius: 6px; cursor: pointer; display: flex; gap: 8px; }
    li:hover { background: #8f9da333; }
    small { opacity: 0.6; margin-left: auto; }
  \`));
  const filter = w.createElement("input", { type: "search", placeholder: \`Filter \${layers.length} layers…\` });
  const list = w.createElement("ul");
  const render = () => {
    const q = filter.value.toLowerCase();
    const shown = layers.filter(l => l.name.toLowerCase().includes(q)).slice(0, 300);
    list.replaceChildren(...shown.map(l =>
      w.createElement("li", { onclick: () => w.send(l.id) }, l.name, w.createElement("small", null, l.type))));
  };
  filter.addEventListener("input", render);
  doc.body.append(filter, list);
  render();
  filter.focus();
});

win.send(layers);
win.onmessage = ({ data: id }) => {
  const shape = penpot.currentPage.getShapeById(id);
  if (!shape) return;
  penpot.selection = [shape];
  viewport.focus(shape);
};
await win;
return "Window closed.";
`;

const qrCode = `// Makes a QR code in a worker with the npm package qrcode-generator, and
// puts it into Penpot as vector layers (via SVG).
const text = await prompt("Text or link for the QR code", "https://penpot.app");
if (!text) return "Cancelled.";

const w = createWorker(async w => {
  const qrcode = await w.import("qrcode-generator@1.4.4");
  w.onrequest = ({ data }) => {
    const qr = qrcode(0, "M");   // type 0: as small as fits; error correction M
    qr.addData(data);
    qr.make();
    return qr.createSvgTag(8, 16);   // cell size, margin
  };
});
const svg = await w.request(text);
w.terminate();

const code = fromSvg(svg);
if (!code) throw new Error("Penpot could not read the SVG.");
code.name = "QR code";
const center = penpot.viewport.center;
code.x = Math.round(center.x - code.width / 2);
code.y = Math.round(center.y - code.height / 2);
penpot.selection = [code];
return code;
`;

const grayscale = `// Turns the selected layer into a greyscale picture: the script exports it
// as PNG, a worker changes the pixels (OffscreenCanvas), and the result
// comes back as an image fill on a new rectangle next to it.
const shape = selection(0);
if (!shape) return "Select a layer first.";
const png = await shape.export({ type: "png", scale: 2 });

const w = createWorker(async w => {
  w.onrequest = async ({ data }) => {
    const bitmap = await createImageBitmap(new Blob([data], { type: "image/png" }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const px = image.data;
    for (let i = 0; i < px.length; i += 4) {
      const grey = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
      px[i] = px[i + 1] = px[i + 2] = grey;
    }
    ctx.putImageData(image, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return new Uint8Array(await blob.arrayBuffer());
  };
});
const grey = await w.request(png);
w.terminate();
print(grey);   // a preview below

const image = await penpot.uploadMediaData(\`\${shape.name} (grey)\`, grey, "image/png");
const copy = Rectangle({
  name: \`\${shape.name} (grey)\`,
  x: shape.x + shape.width + 24,
  y: shape.y,
  width: shape.width,
  height: shape.height,
  fills: [{ fillOpacity: 1, fillImage: image }],
});
penpot.selection = [copy];
return copy;
`;

const mandelbrot = `// Computes a Mandelbrot picture in a worker (millions of steps, without
// freezing Penpot) and puts it into a rectangle as an image fill.
const WIDTH = 480;
const HEIGHT = 320;

const w = createWorker(async w => {
  w.onrequest = async ({ data: { width, height, iterations } }) => {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(width, height);
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        const x0 = (px / width) * 3.2 - 2.2;
        const y0 = (py / height) * 2.2 - 1.1;
        let x = 0, y = 0, n = 0;
        while (x * x + y * y < 4 && n < iterations) {
          const t = x * x - y * y + x0;
          y = 2 * x * y + y0;
          x = t;
          n++;
        }
        const i = (py * width + px) * 4;
        const v = n === iterations ? 0 : Math.sqrt(n / iterations);
        image.data[i] = 255 * v * 0.5;
        image.data[i + 1] = 255 * v;
        image.data[i + 2] = 255 * Math.min(1, v * 1.6);
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return new Uint8Array(await blob.arrayBuffer());
  };
});
const start = Date.now();
const png = await w.request({ width: WIDTH * 2, height: HEIGHT * 2, iterations: 400 });
w.terminate();
print(\`computed in \${Date.now() - start} ms\`);

const image = await penpot.uploadMediaData("Mandelbrot", png, "image/png");
const center = penpot.viewport.center;
const rect = Rectangle({
  name: "Mandelbrot",
  x: Math.round(center.x - WIDTH / 2),
  y: Math.round(center.y - HEIGHT / 2),
  width: WIDTH,
  height: HEIGHT,
  fills: [{ fillOpacity: 1, fillImage: image }],
});
penpot.selection = [rect];
return rect;
`;

const voronoi = `// Splits the area of the selected layers into Voronoi cells around their
// centres (with d3-delaunay in a worker) and adds the cells as layers.
// With fewer than three layers selected, it uses random points.
const picked = selection();
let points = picked.map(s => [s.x + s.width / 2, s.y + s.height / 2]);
let box;
if (points.length >= 3) {
  const xs = picked.flatMap(s => [s.x, s.x + s.width]);
  const ys = picked.flatMap(s => [s.y, s.y + s.height]);
  box = [Math.min(...xs) - 20, Math.min(...ys) - 20, Math.max(...xs) + 20, Math.max(...ys) + 20];
} else {
  const c = penpot.viewport.center;
  box = [c.x - 240, c.y - 160, c.x + 240, c.y + 160];
  points = range(24).map(() => [box[0] + Math.random() * 480, box[1] + Math.random() * 320]);
}

const w = createWorker(async w => {
  const { Delaunay } = await w.import("d3-delaunay@6.0.4");
  w.onrequest = ({ data: { points, box } }) =>
    Array.from(Delaunay.from(points).voronoi(box).cellPolygons(), cell => cell.map(([x, y]) => [x, y]));
});
const cells = await w.request({ points, box });
w.terminate();

const [x0, y0, x1, y1] = box;
const svg = \`<svg xmlns="http://www.w3.org/2000/svg" width="\${x1 - x0}" height="\${y1 - y0}" viewBox="\${x0} \${y0} \${x1 - x0} \${y1 - y0}">\` +
  cells.map((cell, i) =>
    \`<polygon points="\${cell.map(p => p.join(",")).join(" ")}" fill="\${hsl((i * 47) % 360, 70, 80)}" stroke="#ffffff" stroke-width="2"/>\`).join("") +
  "</svg>";
const group = fromSvg(svg);
if (!group) throw new Error("Penpot could not read the SVG.");
group.name = "Voronoi";
group.x = x0;
group.y = y0;
penpot.selection = [group];
return \`\${cells.length} cells\`;
`;

const fuzzyFind = `// Finds layers by name even with typos (fuzzy search with Fuse.js in a
// worker) and selects the best matches.
const query = await prompt("Find layers named like…", "buton");
if (!query) return "Cancelled.";
const layers = find(() => true).map(s => ({ id: s.id, name: s.name }));

const w = createWorker(async w => {
  const Fuse = await w.import("fuse.js@7.0.0");
  w.onrequest = ({ data: { layers, query } }) =>
    new Fuse(layers, { keys: ["name"], threshold: 0.4, includeScore: true })
      .search(query)
      .slice(0, 20)
      .map(r => ({ ...r.item, score: Math.round((1 - r.score) * 100) }));
});
const hits = await w.request({ layers, query });
w.terminate();

penpot.selection = hits.map(h => penpot.currentPage.getShapeById(h.id)).filter(Boolean);
if (penpot.selection.length > 0) viewport.focus(penpot.selection);
console.table(hits.map(h => ({ name: h.name, match: h.score + " %" })));
return \`\${hits.length} layers selected\`;
`;

const fetchTwoWays = `// Penpot's own fetch adds an empty Authorization header, and some servers
// refuse that. fetchText/fetchJson/fetchData ask from the plugin window
// instead, without it. Here the geocoding API of open-meteo.com:
const url = "https://geocoding-api.open-meteo.com/v1/search?count=1&name=Berlin";
try {
  await fetch(url);
  print("fetch: worked");
} catch (e) {
  print("fetch: refused –", e.message);
}
const place = (await fetchJson(url)).results[0];
print("fetchJson:", place.name, place.latitude, place.longitude);
return place;
`;

// --- more Penpot ----------------------------------------------------------------

const makeComponent = `// Turns the selected layers into a component of this file's library, under
// a name you give. "Buttons / Primary" files it in the group "Buttons".
const layers = selection();
if (layers.length === 0) return "Select the layers for the component first.";
const name = await prompt("Component name", layers.length === 1 ? layers[0].name : "New component");
if (!name) return "Cancelled.";

const component = penpot.library.local.createComponent(layers);
const parts = name.split("/").map(p => p.trim()).filter(Boolean);
component.name = parts.pop() ?? name;
if (parts.length > 0) component.path = parts.join(" / ");
return { name: component.name, path: component.path, main: component.mainInstance()?.name };
`;

const alignDistribute = `// Lines up the selected layers on their vertical centre and spaces them
// evenly from left to right, with Penpot's own align and distribute.
const layers = selection();
if (layers.length < 2) return "Select two or more layers.";
penpot.alignVertical(layers, "center");
if (layers.length >= 3) penpot.distributeHorizontal(layers);
return layers.map(s => ({ name: s.name, x: Math.round(s.x), y: Math.round(s.y) }));
`;

const swapColour = `// Replaces one fill colour with another on every layer of this page, for
// example after a brand colour changed. Pick both in the bar above.
const from = param("Replace", "#ff0000").toLowerCase();
const to = param("With", "#00aa66").toLowerCase();
if (from === to) return "Pick two different colours.";

const changed = [];
for (const shape of find(s => Array.isArray(s.fills))) {
  if (!shape.fills.some(f => f.fillColor?.toLowerCase() === from)) continue;
  shape.fills = shape.fills.map(f => (f.fillColor?.toLowerCase() === from ? { ...f, fillColor: to } : f));
  changed.push(shape.name);
}
print(\`\${changed.length} layers changed\`);
return changed;
`;

const fontsUsed = `// Lists the fonts the text layers on this page use: family, weight, sizes
// and how many layers.
const fonts = {};
for (const text of find(isText)) {
  const key = \`\${text.fontFamily} \${text.fontWeight}\`;
  fonts[key] ??= { font: text.fontFamily, weight: text.fontWeight, sizes: new Set(), layers: 0 };
  fonts[key].sizes.add(text.fontSize);
  fonts[key].layers++;
}
const rows = Object.values(fonts)
  .map(f => ({ ...f, sizes: [...f.sizes].join(", ") }))
  .sort((a, b) => b.layers - a.layers);
if (rows.length === 0) return "No text layers on this page.";
console.table(rows);
return rows;
`;

const flexLayout = `// Gives the selected boards a flex layout: a row with 12 px gaps and
// padding, so their children line up and move with them. Boards that
// already have a layout keep it.
const boards = selection().filter(isBoard);
if (boards.length === 0) return "Select one or more boards.";
for (const board of boards) {
  if (board.flex || board.grid) continue;
  const flex = board.addFlexLayout();
  flex.dir = "row";
  flex.alignItems = "center";
  flex.columnGap = 12;
  flex.horizontalPadding = 12;
  flex.verticalPadding = 12;
}
return boards.map(b => ({ name: b.name, layout: b.flex ? b.flex.dir : "none" }));
`;

const exportPreview = `// Exports the selected layers as PNG and shows the pictures below; nothing
// is saved. A quick look at how they export.
const shapes = selection();
if (shapes.length === 0) return "Select some layers first.";
for (const shape of shapes) {
  print(shape.name, await shape.export({ type: "png", scale: 1 }));
}
`;

// --- more input -------------------------------------------------------------------

const sliderScale = `// Scales the selected layer live with a slider in the panel below.
// "Done" keeps the size; one ⌘Z in Penpot takes it back.
const shape = selection(0);
if (!shape) return "Select a layer first.";
const width = shape.width;
const height = shape.height;
for await (const percent of slider({ label: "Scale %", min: 10, max: 300, value: 100 })) {
  shape.resize(Math.max(1, (width * percent) / 100), Math.max(1, (height * percent) / 100));
}
return { width: Math.round(shape.width), height: Math.round(shape.height) };
`;

const twoSliders = `// Two sliders at once: corner radius and opacity of the selected layers.
// Each slider has its own loop; both run side by side until "Done".
const layers = selection();
if (layers.length === 0) return "Select some layers first.";
const radius = slider({ label: "Corner radius", min: 0, max: 60, value: layers[0].borderRadius ?? 0 });
const opacity = slider({ label: "Opacity %", min: 0, max: 100, value: Math.round((layers[0].opacity ?? 1) * 100) });
await Promise.all([
  (async () => {
    for await (const r of radius) for (const s of layers) if ("borderRadius" in s) s.borderRadius = r;
  })(),
  (async () => {
    for await (const o of opacity) for (const s of layers) s.opacity = o / 100;
  })(),
]);
return "Done.";
`;

const pickFromList = `// Asks you to pick from a list: here, which page to open.
const pages = penpotUtils.getPages();
const list = pages.map((p, i) => \`\${i + 1}. \${p.name}\`).join("\\n");
const answer = await prompt(\`Open which page?\\n\${list}\`, "1");
if (answer === null) return "Cancelled.";
const page = pages[Number(answer) - 1];
if (!page) return \`There is no page \${answer}.\`;
await penpot.openPage(penpotUtils.getPageById(page.id));
return \`Opened "\${page.name}".\`;
`;

const formWindow = `// A form in a window: fill it in, press "Create", and the script makes a
// grid of tiles from your answers. A window looks like Penpot: class
// "input" on a field and data-appearance="primary" on a button give them
// Penpot's look, light or dark like Penpot (plugin-styles).
const win = createWindow({ title: "Make tiles", width: 300, height: 300 }, w => {
  const field = (label, input) => w.createElement("label", { class: "body-s", style: { display: "grid", gap: "4px" } }, label, input);
  const count = w.createElement("input", { class: "input", type: "number", value: 6, min: 1, max: 50 });
  const size = w.createElement("input", { class: "input", type: "number", value: 60, min: 10, max: 400 });
  const color = w.createElement("input", { type: "color", value: "#6911d4", style: { inlineSize: "100%", blockSize: "32px" } });
  const form = w.createElement("form", { style: { display: "grid", gap: "12px", padding: "14px" } },
    field("How many", count), field("Size (px)", size), field("Colour", color),
    w.createElement("button", { type: "submit", "data-appearance": "primary" }, "Create"));
  form.addEventListener("submit", e => {
    e.preventDefault();
    w.send({ count: Number(count.value), size: Number(size.value), color: color.value });
    w.close();
  });
  w.document.body.append(form);
});

const answer = await win.recv().catch(() => null);
if (!answer) return "Closed without creating anything.";
const { count, size, color } = answer;
const cols = Math.ceil(Math.sqrt(count));
const c = viewport.center;
const tiles = range(count).map(i => Rectangle({
  name: \`Tile \${i + 1}\`,
  x: c.x + (i % cols) * (size + 8),
  y: c.y + Math.floor(i / cols) * (size + 8),
  width: size,
  height: size,
  borderRadius: 6,
  fills: [fill(color)],
}));
penpot.selection = tiles;
return \`\${tiles.length} tiles\`;
`;

// --- more basics -------------------------------------------------------------------

const shapesInOneCall = `// Builds a small card with the shape constructors: each takes its props at
// once, and Board takes its children too. fill(), stroke() and hsl() make
// the colours.
const c = viewport.center;
const accent = hsl(200, 80, 55);
const card = Board(
  { name: "Card", x: c.x - 120, y: c.y - 70, width: 240, height: 140, borderRadius: 12,
    fills: [fill(WHITE)], strokes: [stroke(hsl(220, 15, 85))] },
  Ellipse({ name: "Avatar", x: c.x - 104, y: c.y - 54, width: 48, height: 48, fills: [fill(accent)] }),
  Text("Ada Lovelace", { x: c.x - 44, y: c.y - 50, fontSize: "16" }),
  Text("Analytical Engine", { x: c.x - 44, y: c.y - 26, fontSize: "12", fills: [fill(GREY)] }),
  Rectangle({ name: "Bar", x: c.x - 104, y: c.y + 20, width: 208, height: 8, borderRadius: 4, fills: [fill(accent, 0.3)] }),
);
penpot.selection = [card];
return card;
`;

const findAndVisit = `// find(), findOne() and visit() walk the layers of the open page (or of the
// layer you give them); isText(), isBoard() and the like check the type.
const texts = find(isText);
const firstBoard = findOne(isBoard);
const types = {};
visit(penpot.currentPage.root, s => {
  types[s.type] = (types[s.type] ?? 0) + 1;
});
return { texts: texts.length, firstBoard: firstBoard?.name ?? null, types };
`;

const animateEasing = `// Moves a square back and forth with a few easing functions, then glides
// the view to it. animate.transition(seconds, easing, f) calls f with the
// progress from 0 to 1.
const c = viewport.center;
const square = Rectangle({ name: "Mover", x: c.x - 200, y: c.y - 20, width: 40, height: 40,
  borderRadius: 8, fills: [fill(hsl(280, 70, 55))] });
const left = c.x - 200;
const right = c.x + 160;
for (const name of ["easeInOut", "easeOutBack", "easeOutBounce", "easeOutElastic"]) {
  print(name);
  const from = square.x;
  const to = from < c.x ? right : left;
  await animate.transition(0.8, animate[name], p => {
    square.x = from + (to - from) * p;
  });
  await sleep(150);
}
await viewport.focusAnimated(square, 0.6);
return square;
`;

const dataHelpers = `// Small helpers for data: relaxed JSON, Base64, bytes, file types, paths
// and number ranges.
const settings = jsonparse(\`{
  // comments and trailing commas are fine here
  "sizes": [8, 16, 24,],
}\`);
print("jsonparse:", settings);
print("jsonfmt:", jsonfmt(settings, false));
print("Base64:", Base64.encode("Penpot ✨"));
print("Bytes:", Bytes("89 50 4E 47"));
print("fileType:", fileType(Bytes("89 50 4E 47")).type, fileType("logo.svg").type);
print("Path:", Path.join("assets/", "icons", "../logo.svg"), Path.ext("logo.svg"));
print("range:", range(0, 100, 25).array(), range(4).map(i => i * i));
`;

const timeouts = `// Waiting with a limit: withTimeout() gives "TIMEOUT" when something takes
// too long, and a timer() can be cancelled. Stop cancels all of them.
print("quick:", await withTimeout(sleep(100).then(() => "in time"), 1000));
print("slow:", await withTimeout(sleep(5000).then(() => "in time"), 300));
const t = timer(10000);
setTimeout(() => t.cancel(), 200);
try {
  await t;
} catch (e) {
  print("timer:", e.name);
}
`;

const errorsAssert = `// When something goes wrong, the error shows below with its line; click
// the line to jump there. assert() stops a script with your own message.
const layers = selection();
try {
  print("first layer:", layers[0].name.toUpperCase());
} catch (e) {
  console.warn("No layer selected, so:", e.message);
}
assert(layers.length > 0, "Select at least one layer, then run this again.");
return layers.map(s => s.name);
`;

// --- batch 3: Penpot ----------------------------------------------------------------

const removeHidden = `// Deletes the hidden layers on this page, after asking. Hidden layers are
// often forgotten leftovers; one ⌘Z in Penpot brings them back.
const hidden = find(s => s.hidden);
if (hidden.length === 0) return "No hidden layers on this page.";
print(hidden.map(s => s.name).join(", "));
if (!(await confirm(\`Delete \${hidden.length} hidden layers?\`))) return "Nothing deleted.";
const names = hidden.map(s => s.name);
// Inner layers first, so a hidden group's hidden children go before it.
for (const shape of [...hidden].reverse()) {
  try {
    shape.remove();
  } catch {
    // Already gone with its parent.
  }
}
return names;
`;

const showUnlock = `// Shows and unlocks every layer on this page: handy when a file has layers
// you cannot find or select.
let shown = 0;
let unlocked = 0;
for (const shape of find(() => true)) {
  if (shape.hidden) {
    shape.hidden = false;
    shown++;
  }
  if (shape.blocked) {
    shape.blocked = false;
    unlocked++;
  }
}
return { shown, unlocked };
`;

const removeEmpty = `// Removes the boards and groups on this page that have nothing in them,
// after asking.
const empty = find(s => (s.type === "board" || s.type === "group") && s.children.length === 0);
if (empty.length === 0) return "No empty boards or groups.";
if (!(await confirm(\`Remove \${empty.length} empty boards and groups?\`))) return "Nothing removed.";
const names = empty.map(s => s.name);
for (const shape of empty) shape.remove();
return names;
`;

const roundPixels = `// Rounds the position and size of the selected layers (or of all layers on
// this page) to whole pixels, which keeps edges crisp.
const onlySelection = param("Only the selection", true);
const layers = onlySelection ? selection() : find(s => s.type !== "group");
if (layers.length === 0) return "Select layers first, or switch off Only the selection.";
let changed = 0;
for (const s of layers) {
  const x = Math.round(s.x);
  const y = Math.round(s.y);
  const w = Math.max(1, Math.round(s.width));
  const h = Math.max(1, Math.round(s.height));
  if (x === s.x && y === s.y && w === s.width && h === s.height) continue;
  if (w !== s.width || h !== s.height) s.resize(w, h);
  s.x = x;
  s.y = y;
  changed++;
}
return \`\${changed} of \${layers.length} layers rounded\`;
`;

const saveColours = `// Adds the fill colours used on this page to the file's library, under
// "Page colours", so they can be reused. Colours already there are skipped.
const library = penpot.library.local;
const known = new Set(library.colors.map(c => c.color?.toLowerCase()));
const used = new Set();
for (const shape of find(s => Array.isArray(s.fills))) {
  for (const f of shape.fills) if (f.fillColor) used.add(f.fillColor.toLowerCase());
}
const added = [];
for (const hex of used) {
  if (known.has(hex)) continue;
  const color = library.createColor();
  color.name = hex;
  color.path = "Page colours";
  color.color = hex;
  added.push(hex);
}
return added.length > 0 ? added : "The library has all of them already.";
`;

const duplicateGrid = `// Repeats the selected layer in a grid. Set columns, rows and the gap in
// the bar above the editor.
const cols = param("Columns", 4, { min: 1, max: 50 });
const rows = param("Rows", 3, { min: 1, max: 50 });
const gap = param("Gap", 16, { min: 0 });
const shape = selection(0);
if (!shape) return "Select a layer first.";

const copies = [];
for (let r = 0; r < rows; r++) {
  for (let c = 0; c < cols; c++) {
    if (r === 0 && c === 0) continue;
    const copy = shape.clone();
    copy.x = shape.x + c * (shape.width + gap);
    copy.y = shape.y + r * (shape.height + gap);
    copies.push(copy);
  }
}
penpot.selection = [shape, ...copies];
return \`\${copies.length} copies\`;
`;

// --- the file: versions, libraries, people, comments --------------------------------

const fileOverview = `// An overview of this file: pages, saved versions, libraries and who is
// here. Much of what Penpot's own API tells you, through the plugin API.
// (Who is here needs the plugin's user:read permission.) Penpot 2.20 and
// later also give the file's address and its features (render-wasm/v1:
// the new WebGL renderer draws it).
const file = penpot.currentFile;
if (!file) return "No file is open.";
const versions = (await file.findVersions())
  .map(v => ({ label: v.label, at: new Date(v.createdAt), by: v.createdBy?.name, auto: v.isAutosave }))
  .sort((a, b) => b.at - a.at);
const named = versions.filter(v => !v.auto);
// Intl formats dates for people; in the plugin sandbox toLocaleString() does not.
const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const available = await penpot.library.availableLibraries();
return {
  file: file.name,
  revision: file.revn,
  pages: penpotUtils.getPages().map(p => p.name),
  versions: {
    named: named.length,
    autosaved: versions.length - named.length,
    latest: named.slice(0, 5).map(v => [v.label, when.format(v.at), v.by].filter(Boolean).join(" · ")),
  },
  libraries: {
    connected: penpot.library.connected.map(l => l.name),
    available: available.map(l => \`\${l.name} (\${l.numComponents} components, \${l.numColors} colours)\`),
  },
  you: penpot.currentUser.name,
  here: penpot.activeUsers.map(u => u.name ?? "someone"),
  ...(penpot.location ? { link: penpot.location.href } : {}),
  ...(file.features ? { features: file.features, webgl: file.features.includes("render-wasm/v1") } : {}),
};
`;

const saveVersion = `// Saves a named version of this file, e.g. before a big batch change.
// It shows in Penpot's version history, where you can restore it.
const file = penpot.currentFile;
if (!file) return "No file is open.";
const now = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date());
const label = await prompt("Name of the version", \`Before a script · \${now}\`);
if (!label) return "Cancelled.";
// Penpot 2.20 and later: first wait until every change is saved, so the
// version holds them all.
await penpot.waitForSave?.();
const version = await file.saveVersion(label);
const named = (await file.findVersions()).filter(v => !v.isAutosave);
print(\`\${named.length} named versions in this file\`);
return \`Saved "\${version.label}".\`;
`;

const listComments = `// Lists the comment threads on this page: who started each one, on which
// board, the first message and the number of replies. Resolved ones too.
const threads = await penpot.currentPage.findCommentThreads({ onlyYours: false, showResolved: true });
if (threads.length === 0) return "No comments on this page.";
const rows = [];
for (const t of threads) {
  const comments = await t.findComments();
  rows.push({
    "#": t.seqNumber,
    by: t.owner?.name ?? "?",
    board: t.board?.name ?? "–",
    resolved: t.resolved,
    text: comments[0]?.content ?? "",
    replies: Math.max(0, comments.length - 1),
  });
}
console.table(rows);
const open = threads.filter(t => !t.resolved).length;
return \`\${open} open, \${threads.length - open} resolved\`;
`;

const commentSelection = `// Leaves a comment at each selected layer, e.g. "Check the contrast".
// Everyone with access to the file sees it, as with any comment.
const layers = selection();
if (layers.length === 0) return "Select the layers to comment on first.";
const text = await prompt(\`Comment on \${layers.length} layer(s)\`, "Please check this.");
if (!text) return "Cancelled.";
for (const s of layers) {
  // At the layer's top right corner.
  await penpot.currentPage.addCommentThread(\`\${text} (\${s.name})\`, { x: s.x + s.width, y: s.y });
}
return \`\${layers.length} comments\`;
`;

const watchSelection = `// Watches the selection: whenever you select something in Penpot, this
// shows what it is, and the gap between two layers. on() keeps the script
// running ("Listening") until you press Stop.
const describe = layers => {
  console.clear();
  if (layers.length === 0) return print("Select a layer in Penpot.");
  for (const s of layers.slice(0, 10)) {
    print(\`\${s.name} · \${s.type} · \${Math.round(s.width)} × \${Math.round(s.height)} at \${Math.round(s.x)}, \${Math.round(s.y)}\`);
  }
  if (layers.length > 10) print(\`… and \${layers.length - 10} more\`);
  if (layers.length === 2) {
    const [a, b] = layers;
    const gapX = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width), 0);
    const gapY = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height), 0);
    print(\`Gap: \${Math.round(gapX)} across, \${Math.round(gapY)} down\`);
  }
};
describe(selection());
on("selection", describe);
`;

// --- files from disk: icons, drawings -----------------------------------------------

const syncIcons = `// Keeps icon components in step with a folder of SVG files (for example
// the icons in your app's source code). It lists the icons that are new,
// changed or no longer in the folder; after you confirm, it makes the new
// ones components and puts the new artwork into the changed ones (their
// copies follow). It remembers a fingerprint of each file on its component,
// so the next run knows what changed. The files are read in the window,
// in this browser: nothing is uploaded.
const base = param("Library path", "Icons");
const updateChanged = param("Update changed icons", true);

const win = createWindow({ title: "SVG icons", width: 340, height: 220 }, w => {
  const read = async list => {
    const icons = [];
    for (const f of list) {
      if (/\\.svg$/i.test(f.name)) icons.push({ path: f.webkitRelativePath || f.name, svg: await f.text() });
    }
    w.send(icons);
    w.close();
  };
  const picker = (label, attrs) => {
    const input = w.createElement("input", { type: "file", accept: ".svg", multiple: "", style: { display: "none" }, ...attrs });
    input.addEventListener("change", () => read([...input.files]));
    const button = w.createElement("button", { onclick: () => input.click(), style: { padding: "8px 12px" } }, label);
    return [input, button];
  };
  w.document.body.append(w.createElement("div", { style: { display: "grid", gap: "10px", padding: "14px" } },
    w.createElement("p", { style: { margin: 0 } }, "Choose the folder with your SVG icons, or some .svg files."),
    ...picker("Choose a folder…", { webkitdirectory: "" }),
    ...picker("Choose files…", {})));
});
const files = await win.recv().catch(() => null);
if (!files) return "No files chosen.";
if (files.length === 0) return "There are no .svg files there.";

// "icons/arrows/left.svg" in the folder "icons": path "Icons / arrows", name "left".
const tidy = p => p.split("/").map(x => x.trim()).filter(Boolean).join(" / ");
const keyOf = (path, name) => \`\${tidy(path)} / \${name}\`.toLowerCase();
const fingerprint = text => {
  let h = 0x811c9dc5;
  for (const ch of text.replace(/\\s+/g, " ").trim()) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
};
const icons = files.map(f => {
  const parts = f.path.split("/");
  const name = parts.pop().replace(/\\.svg$/i, "");
  return { name, path: tidy([base, ...parts.slice(1)].join("/")), svg: f.svg, print: fingerprint(f.svg) };
});

const library = penpot.library.local;
const NS = "script-console";
const ours = library.components.filter(c => tidy(c.path).toLowerCase().startsWith(tidy(base).toLowerCase()));
const byKey = new Map(ours.map(c => [keyOf(c.path, c.name), c]));
const added = [], changed = [], unknown = [];
let same = 0;
for (const icon of icons) {
  const c = byKey.get(keyOf(icon.path, icon.name));
  const stored = c?.getSharedPluginData(NS, "svg-print");
  if (!c) added.push(icon);
  else if (!stored) unknown.push({ icon, c });
  else if (stored !== icon.print) changed.push({ icon, c });
  else same++;
}
const inFolder = new Set(icons.map(i => keyOf(i.path, i.name)));
const gone = ours.filter(c => !inFolder.has(keyOf(c.path, c.name))).map(c => \`\${c.path} / \${c.name}\`);
print(\`\${icons.length} files: \${added.length} new, \${changed.length} changed, \${same} the same, \${unknown.length} without a fingerprint yet\`);
if (added.length) print("New:", added.map(i => i.name));
if (changed.length) print("Changed:", changed.map(x => x.icon.name));
if (gone.length) print("Not in the folder (left as they are):", gone);

const update = updateChanged ? changed : [];
if (added.length + update.length + unknown.length === 0) return "The components match the folder.";
const n = (count, one, many) => \`\${count} \${count === 1 ? one : many}\`;
const question = [
  added.length && \`make \${n(added.length, "new component", "new components")}\`,
  update.length && \`update \${n(update.length, "icon", "icons")}\`,
  unknown.length && \`remember the files of \${n(unknown.length, "existing icon", "existing icons")}\`,
].filter(Boolean).join(", ");
if (!(await confirm(\`\${question[0].toUpperCase()}\${question.slice(1)}?\`))) return "Nothing changed.";

// New icons: components on a board named like the path, in rows of ten.
let made = 0;
if (added.length) {
  let board = penpotUtils.findShape(s => s.type === "board" && s.name === base, penpot.currentPage.root);
  if (!board) {
    // Right of everything on the page, so it covers nothing.
    const all = penpot.currentPage.root.children;
    const x = all.length ? Math.max(...all.map(s => s.x + s.width)) + 100 : 0;
    const y = all.length ? Math.min(...all.map(s => s.y)) : 0;
    board = Board({ name: base, x: Math.round(x), y: Math.round(y), width: 520, height: 80 });
  }
  const start = board.children.length;
  for (const icon of added) {
    const shape = fromSvg(icon.svg);
    if (!shape) { print(\`Could not read \${icon.name}.svg\`); continue; }
    shape.name = icon.name;
    board.appendChild(shape);
    const i = start + made;
    shape.x = board.x + 16 + (i % 10) * 48;
    shape.y = board.y + 16 + Math.floor(i / 10) * 48;
    const component = library.createComponent([shape]);
    component.name = icon.name;
    component.path = icon.path;
    component.setSharedPluginData(NS, "svg-print", icon.print);
    made++;
  }
  board.resize(Math.max(board.width, 16 + 10 * 48), 16 + Math.ceil((start + made) / 10) * 48 + 16);
  viewport.focus(board);
}

// Changed icons: the new artwork goes into the main component; copies follow.
const back = penpot.currentPage;
for (const { icon, c } of update) {
  const page = penpotUtils.getPageForShape(c.mainInstance());
  if (page && penpot.currentPage?.id !== page.id) await penpot.openPage(page);
  const main = c.mainInstance();
  const fresh = fromSvg(icon.svg);
  if (!fresh) { print(\`Could not read \${icon.name}.svg\`); continue; }
  const old = [...main.children];
  main.appendChild(fresh);
  fresh.name = icon.name;
  fresh.x = main.x;
  fresh.y = main.y;
  await penpot.waitForLayoutUpdate();
  for (const shape of old) shape.remove();
  c.setSharedPluginData(NS, "svg-print", icon.print);
}
if (back && penpot.currentPage?.id !== back.id) await penpot.openPage(back);
for (const { icon, c } of unknown) c.setSharedPluginData(NS, "svg-print", icon.print);
return { made, updated: update.length, remembered: unknown.length, notInFolder: gone.length };
`;

const excalidraw = `// Brings Excalidraw into Penpot. An .excalidraw drawing becomes a wireframe
// board, each element where it was in the drawing. An .excalidrawlib
// library (e.g. from libraries.excalidraw.com) becomes components, one per
// library item, under "Excalidraw / <library>". Colours, dashed lines,
// opacity and fonts come across: Excalidraw's own fonts become the nearest
// ones Penpot has (its handwriting: Architects Daughter). "greys" draws a
// plain wireframe instead. The file is read in the window, in this browser.
const colours = param("Colours", "as drawn", { choices: ["as drawn", "greys (wireframe)"] });
const fonts = param("Fonts", "as drawn", { choices: ["as drawn", "Work Sans"] });

const win = createWindow({ title: "Excalidraw", width: 320, height: 170 }, w => {
  const input = w.createElement("input", { type: "file", accept: ".excalidraw,.excalidrawlib,.json", style: { display: "none" } });
  input.addEventListener("change", async () => {
    const file = input.files[0];
    if (file) w.send({ name: file.name.replace(/\\.(excalidraw|excalidrawlib|json)$/i, ""), text: await file.text() });
    w.close();
  });
  w.document.body.append(w.createElement("div", { style: { display: "grid", gap: "10px", padding: "14px" } },
    w.createElement("p", { style: { margin: 0 } }, "Choose an .excalidraw drawing or an .excalidrawlib library."), input,
    w.createElement("button", { onclick: () => input.click(), style: { padding: "8px 12px" } }, "Choose a file…")));
});
const picked = await win.recv().catch(() => null);
if (!picked) return "No file chosen.";
const data = jsonparse(picked.text);

const greys = colours !== "as drawn";
// hex() turns "#eee", "white" or "rgb(…)" into "#rrggbb", the only form Penpot takes.
/** Line and text colour; null for none. */
const ink = c => (!c || c === "transparent" ? null : greys ? "#333333" : hex(c));
/** Fill colour; null for none. */
const paper = c => (!c || c === "transparent" ? null : greys ? "#eeeeee" : hex(c));
/** Penpot has no hatching: a hatched fill becomes a lighter solid one. */
const fillOpacity = e => (!e.fillStyle || e.fillStyle === "solid" ? 1 : 0.5);
const dashes = e => (e.strokeStyle === "dashed" ? "dashed" : e.strokeStyle === "dotted" ? "dotted" : "solid");
const svgDash = (e, width) => (e.strokeStyle === "dashed" ? \` stroke-dasharray="\${width * 4} \${width * 3}"\` : e.strokeStyle === "dotted" ? \` stroke-dasharray="1 \${width * 3}"\` : "");

// Excalidraw's fonts, by number, and the nearest ones in Penpot.
const FONTS = { 1: "Architects Daughter", 2: "Arimo", 3: "Cascadia Code", 5: "Architects Daughter", 6: "Nunito", 7: "Lilita One", 8: "Comic Neue", 9: "Arimo", 10: "Assistant" };
const found = new Map();
const fontFor = family => {
  const name = fonts === "as drawn" ? FONTS[family] ?? "Architects Daughter" : fonts;
  if (!found.has(name)) found.set(name, penpot.fonts.all.find(f => f.name === name) ?? null);
  return found.get(name);
};
const svgOf = (w, h, body) => \`<svg xmlns="http://www.w3.org/2000/svg" width="\${w}" height="\${h}" viewBox="0 0 \${w} \${h}">\${body}</svg>\`;
const live = elements => (elements ?? []).filter(e => !e.isDeleted);
/** The box around elements, with a margin. */
const boxOf = (elements, margin) => {
  const left = Math.min(...elements.map(e => e.x)) - margin;
  const top = Math.min(...elements.map(e => e.y)) - margin;
  const right = Math.max(...elements.map(e => e.x + Math.max(e.width, 1))) + margin;
  const bottom = Math.max(...elements.map(e => e.y + Math.max(e.height, 1))) + margin;
  return { left, top, width: Math.round(right - left), height: Math.round(bottom - top) };
};
/** Right of everything on the page, so a new board covers nothing. */
const freeSpot = () => {
  const all = penpot.currentPage.root.children;
  return {
    x: Math.round(all.length ? Math.max(...all.map(s => s.x + s.width)) + 100 : 0),
    y: Math.round(all.length ? Math.min(...all.map(s => s.y)) : 0),
  };
};

/**
 * Draws Excalidraw elements into a board; (left, top) of the drawing is its
 * corner. It pauses now and then, so Penpot stays responsive with big files.
 */
async function draw(elements, board, left, top) {
  const X = x => board.x + x - left;
  const Y = y => board.y + y - top;
  let count = 0;
  for (const e of elements) {
    const line = ink(e.strokeColor);
    const width = Math.max(1, e.strokeWidth ?? 1);
    let shape = null;
    if (["rectangle", "ellipse", "frame", "magicframe", "image", "embeddable", "iframe"].includes(e.type)) {
      const make = e.type === "ellipse" ? Ellipse : Rectangle;
      const placeholder = ["image", "embeddable", "iframe"].includes(e.type);
      const bg = placeholder ? "#dddddd" : paper(e.backgroundColor);
      shape = make({
        name: placeholder ? "Image" : e.type,
        x: X(e.x), y: Y(e.y), width: Math.max(1, e.width), height: Math.max(1, e.height),
        fills: bg ? [{ ...fill(bg), fillOpacity: fillOpacity(e) }] : [],
        strokes: line ? [{ ...stroke(line, width), strokeStyle: dashes(e) }] : [],
        ...(e.type !== "ellipse" && e.roundness ? { borderRadius: Math.min(16, Math.min(e.width, e.height) / 4) } : {}),
      });
    } else if (e.type === "diamond") {
      const w = Math.max(1, e.width), h = Math.max(1, e.height);
      const bg = paper(e.backgroundColor);
      shape = fromSvg(svgOf(w, h,
        \`<polygon points="\${w / 2},0 \${w},\${h / 2} \${w / 2},\${h} 0,\${h / 2}" fill="\${bg ?? "none"}" fill-opacity="\${fillOpacity(e)}" stroke="\${line ?? "none"}" stroke-width="\${width}"\${svgDash(e, width)}/>\`));
      if (shape) { shape.name = "diamond"; shape.x = X(e.x); shape.y = Y(e.y); }
    } else if (e.type === "text") {
      shape = Text(e.text || " ", { x: X(e.x), y: Y(e.y) });
      const font = fontFor(e.fontFamily);
      if (font) font.applyToText(shape, font.variants.find(v => v.fontWeight === "400" && v.fontStyle !== "italic") ?? font.variants[0]);
      shape.fontSize = String(Math.round(e.fontSize ?? 20));
      if (e.lineHeight) shape.lineHeight = String(e.lineHeight);
      shape.fills = [fill(ink(e.strokeColor) ?? "#1e1e1e")];
      shape.name = (e.text || "Text").split("\\n")[0].slice(0, 40);
      if (e.textAlign === "center" || e.textAlign === "right") {
        // Penpot's font is a little wider or narrower than Excalidraw's: a
        // roomier box in the same place, and Penpot aligns the text in it.
        const w = Math.max(e.width * 1.3, e.width + 24);
        shape.resize(w, Math.max(1, e.height));
        shape.growType = "auto-height";
        shape.align = e.textAlign;
        shape.x = e.textAlign === "center" ? X(e.x + e.width / 2) - w / 2 : X(e.x + e.width) - w;
        shape.y = Y(e.y);
      }
    } else if (["line", "arrow", "freedraw", "draw"].includes(e.type) && e.points?.length > 1) {
      const xs = e.points.map(p => p[0]), ys = e.points.map(p => p[1]);
      const minX = Math.min(...xs), minY = Math.min(...ys);
      const pad = 12;
      const w = Math.max(...xs) - minX + pad * 2, h = Math.max(...ys) - minY + pad * 2;
      const pts = e.points.map(p => [p[0] - minX + pad, p[1] - minY + pad]);
      const colour = line ?? "#1e1e1e";
      const polyline = (points, dashed) => \`<polyline points="\${points.map(p => p.join(",")).join(" ")}" fill="none" stroke="\${colour}" stroke-width="\${width}" stroke-linecap="round" stroke-linejoin="round"\${dashed ? svgDash(e, width) : ""}/>\`;
      let body = polyline(pts, true);
      if (e.type === "arrow" && e.endArrowhead !== null) {
        // A head at the end, along the last segment.
        const [a, b] = pts.slice(-2);
        const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
        body += polyline([angle + 2.6, b, angle - 2.6].map(t => (Array.isArray(t) ? t : [b[0] + 12 * Math.cos(t), b[1] + 12 * Math.sin(t)])), false);
      }
      shape = fromSvg(svgOf(w, h, body));
      if (shape) { shape.name = e.type === "draw" ? "freedraw" : e.type; shape.x = X(e.x + minX) - pad; shape.y = Y(e.y + minY) - pad; }
    }
    if (!shape) continue;
    if (e.angle) shape.rotation = (e.angle * 180) / Math.PI;
    if (e.opacity !== undefined && e.opacity < 100) shape.opacity = e.opacity / 100;
    board.appendChild(shape);
    if (++count % 25 === 0) await sleep(0);
  }
  return count;
}

// A library: one component per item.
const items = data.libraryItems?.map(item => ({ name: item.name, elements: live(item.elements) }))
  ?? data.library?.map(elements => ({ name: null, elements: live(elements) }));
if (data.type === "excalidrawlib" || items) {
  const list = (items ?? []).filter(item => item.elements.length > 0);
  if (list.length === 0) return "The library is empty.";
  const spot = freeSpot();
  const sheet = Board({ name: \`Excalidraw / \${picked.name}\`, x: spot.x, y: spot.y, width: 100, height: 100, fills: [fill("#ffffff")] });
  let x = 24, y = 24, rowHeight = 0, widest = 0;
  const names = [];
  for (const [i, item] of list.entries()) {
    const box = boxOf(item.elements, 8);
    if (x > 24 && x + box.width > 1200) { x = 24; y += rowHeight + 32; rowHeight = 0; }
    // A name from the library, else its biggest text ("Login"), else a number.
    const title = item.elements
      .filter(e => e.type === "text" && e.text?.trim())
      .sort((a, b) => (b.fontSize ?? 0) - (a.fontSize ?? 0))[0]?.text.split("\\n")[0].trim().slice(0, 40);
    const name = item.name?.trim() || title || \`Item \${i + 1}\`;
    const board = Board({ name, x: sheet.x + x, y: sheet.y + y, width: box.width, height: box.height, fills: [] });
    await draw(item.elements, board, box.left, box.top);
    sheet.appendChild(board);
    const component = penpot.library.local.createComponent([board]);
    component.name = name;
    component.path = \`Excalidraw / \${picked.name}\`;
    names.push(name);
    x += box.width + 32;
    rowHeight = Math.max(rowHeight, box.height);
    widest = Math.max(widest, x);
  }
  sheet.resize(widest, y + rowHeight + 24);
  penpot.selection = [sheet];
  viewport.focus(sheet);
  return { components: names.length, names };
}

// A drawing: one wireframe board.
const elements = live(data.elements);
if (elements.length === 0) return "The drawing is empty.";
const box = boxOf(elements, 40);
const spot = freeSpot();
const board = Board({ name: picked.name, x: spot.x, y: spot.y, width: box.width, height: box.height, fills: [fill("#ffffff")] });
const count = await draw(elements, board, box.left, box.top);
penpot.selection = [board];
viewport.focus(board);
return \`\${count} of \${elements.length} elements\`;
`;

// --- batch 3: basics ---------------------------------------------------------------

const promiseAll = `// Doing things at the same time: Promise.all waits for tasks that run side
// by side, so three 500 ms waits take about 500 ms, not 1500.
const task = async (name, ms) => {
  await sleep(ms);
  return \`\${name} after \${ms} ms\`;
};

let start = Date.now();
for (const name of ["a", "b", "c"]) await task(name, 500);
print(\`one after another: \${Date.now() - start} ms\`);

start = Date.now();
print(await Promise.all([task("a", 500), task("b", 500), task("c", 500)]));
print(\`side by side: \${Date.now() - start} ms\`);
`;

const intlFormat = `// Numbers, dates and lists written for people, with JavaScript's Intl.
const layers = find(() => true).length;
print(new Intl.NumberFormat("en", { notation: "compact" }).format(1234567));
print(new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(1234.5));
print(new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeStyle: "short" }).format(new Date()));
print(new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(-1, "day"));
print(new Intl.ListFormat("en", { type: "conjunction" }).format(["boards", "groups", "texts"]));
const ordinal = { one: "st", two: "nd", few: "rd", other: "th" };
print(range(1, 5).map(n => n + ordinal[new Intl.PluralRules("en", { type: "ordinal" }).select(n)]).join(" "));
return \`\${new Intl.NumberFormat("en").format(layers)} layers on this page\`;
`;

const regexNames = `// Regular expressions on layer names: "Icon / arrow-left" becomes
// "arrow left". The group in the pattern, ([\\w-]+), picks out the name.
const PATTERN = /^Icon\\s*\\/\\s*([\\w-]+)$/;
const layers = selection().length > 0 ? selection() : find(s => PATTERN.test(s.name));
const renamed = [];
for (const shape of layers) {
  const match = shape.name.match(PATTERN);
  if (!match) continue;
  const before = shape.name;
  shape.name = match[1].replace(/-/g, " ");
  renamed.push({ before, after: shape.name });
}
return renamed.length > 0 ? renamed : 'No layer named like "Icon / name".';
`;

const tsTypes = `// TypeScript in a script: interfaces, types and generics are checked in the
// editor and removed before it runs. Hover a name to see its type.
interface Swatch {
  name: string;
  color: string;
}

function lightness(hex: string): number {
  const n = parseInt(hex.slice(1, 7), 16);
  return ((n >> 16) + ((n >> 8) & 255) + (n & 255)) / 3;
}

function sortBy<T>(items: T[], key: (item: T) => number): T[] {
  return [...items].sort((a, b) => key(a) - key(b));
}

const swatches: Swatch[] = [];
for (const shape of find(s => Array.isArray(s.fills))) {
  const solid = (shape.fills as { fillColor?: string }[]).find(f => f.fillColor);
  if (solid?.fillColor) swatches.push({ name: shape.name, color: solid.fillColor });
}
return sortBy(swatches, s => lightness(s.color)).map(s => \`\${s.color}  \${s.name}\`);
`;

const generators = `// A generator makes values one at a time, only as many as you take: here an
// endless walk around the colour wheel, used for twelve dots.
function* hues(step = 37) {
  for (let h = 0; ; h = (h + step) % 360) yield hsl(h, 70, 55);
}
const colors = hues();
const c = viewport.center;
const dots = range(12).map(i =>
  Ellipse({ x: c.x - 180 + i * 30, y: c.y, width: 24, height: 24, fills: [fill(colors.next().value)] }));
penpot.selection = dots;
return dots.map(d => d.fills[0].fillColor);
`;

// --- batch 3: input ---------------------------------------------------------------

const askUntilValid = `// Asks until the answer makes sense: here a whole number from 1 to 100.
let count = null;
while (count === null) {
  const answer = await prompt("How many circles? (1–100)", "12");
  if (answer === null) return "Cancelled.";
  const n = Number(answer);
  if (Number.isInteger(n) && n >= 1 && n <= 100) count = n;
  else notify(\`"\${answer}" is not a whole number from 1 to 100.\`);
}
const c = viewport.center;
const circles = range(count).map(i => {
  const a = (i / count) * 2 * Math.PI;
  return Ellipse({ x: c.x + Math.cos(a) * 120 - 10, y: c.y + Math.sin(a) * 120 - 10, width: 20, height: 20,
    fills: [fill(hsl((i / count) * 360, 70, 55))] });
});
penpot.selection = circles;
return \`\${count} circles\`;
`;

const sliderPattern = `// A slider that rebuilds a pattern: it sets the number of rings, and the
// old rings go each time. "Done" keeps the last ones.
const c = viewport.center;
let rings = [];
for await (const count of slider({ label: "Rings", min: 1, max: 20, value: 6 })) {
  for (const ring of rings) ring.remove();
  rings = range(count).map(i => {
    const size = 20 + i * 16;
    return Ellipse({ name: \`Ring \${i + 1}\`, x: c.x - size / 2, y: c.y - size / 2, width: size, height: size,
      fills: [], strokes: [stroke(hsl(200 + i * 8, 70, 50), 2)] });
  });
}
penpot.selection = rings;
return \`\${rings.length} rings\`;
`;

const buttonsWindow = `// Buttons in a window: each one aligns the selected layers another way.
// Close the window when you are done.
if (selection().length < 2) return "Select two or more layers first.";
const win = createWindow({ title: "Align", width: 300, height: 150 }, w => {
  // Penpot's buttons (plugin-styles), light or dark like Penpot.
  const button = (label, value) => w.createElement("button", { "data-appearance": "secondary", onclick: () => w.send(value) }, label);
  w.document.body.append(w.createElement("div",
    { style: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px", padding: "14px" } },
    button("Left", ["h", "left"]), button("Centre", ["h", "center"]), button("Right", ["h", "right"]),
    button("Top", ["v", "top"]), button("Middle", ["v", "center"]), button("Bottom", ["v", "bottom"])));
});
win.onmessage = ({ data: [axis, where] }) => {
  const layers = selection();
  if (axis === "h") penpot.alignHorizontal(layers, where);
  else penpot.alignVertical(layers, where);
  print(\`\${layers.length} layers: \${where}\`);
};
await win;
return "Window closed.";
`;

const paramSettings = `// Settings for a script: param() shows a field for each one above the
// editor, and returns what it holds when the script runs. Change them
// there and run again; Reset puts the values from the code back.
// The kind of field follows the value: true/false, a number (with min,
// max, step), "#rrggbb" for a colour, { choices } for a list, a pattern.
const columns = param("Columns", 5, { min: 1, max: 20 });
const rows = param("Rows", 3, { min: 1, max: 20 });
const size = param("Size", 40, { min: 4, max: 400, step: 4 });
const colour = param("Colour", "#6911d4");
const shape = param("Shape", "square", { choices: ["square", "circle", "diamond"] });
const label = param("Name", "Tile");
const select = param("Select them", true);

const gap = Math.round(size / 4);
const c = viewport.center;
const left = c.x - (columns * (size + gap)) / 2;
const top = c.y - (rows * (size + gap)) / 2;
const tiles = [];
for (let r = 0; r < rows; r++) {
  for (let col = 0; col < columns; col++) {
    const props = {
      name: \`\${label} \${r + 1}.\${col + 1}\`,
      x: left + col * (size + gap),
      y: top + r * (size + gap),
      width: size,
      height: size,
      fills: [fill(colour)],
    };
    const tile = shape === "circle" ? Ellipse(props) : Rectangle({ ...props, borderRadius: Math.round(size / 8) });
    if (shape === "diamond") tile.rotate(45);
    tiles.push(tile);
  }
}
if (select) penpot.selection = tiles;
return \`\${tiles.length} \${shape}s\`;
`;

// --- batch 3: HTTP -----------------------------------------------------------------

const iconify = `// Puts an icon from Iconify (over 200,000 open icons) into Penpot as vector
// layers. Find icon names at icon-sets.iconify.design, e.g. "mdi:palette".
const name = await prompt("Icon (set:name)", "mdi:palette-outline");
if (!name) return "Cancelled.";
const [set, icon] = name.split(":");
if (!icon) return \`"\${name}" is not "set:name".\`;
const svg = await fetchText(\`https://api.iconify.design/\${set}/\${icon}.svg?height=96&color=%23333333\`);
const shape = fromSvg(svg);
if (!shape) throw new Error("Penpot could not read the SVG.");
shape.name = name;
const c = viewport.center;
shape.x = Math.round(c.x - shape.width / 2);
shape.y = Math.round(c.y - shape.height / 2);
penpot.selection = [shape];
return shape;
`;

const avatars = `// Fills the selected layers with made-up avatars from DiceBear (open
// source, no key): a different face for each layer. Circles work best.
const layers = selection();
if (layers.length === 0) return "Select some layers first.";
for (const [i, shape] of layers.entries()) {
  const url = \`https://api.dicebear.com/9.x/notionists/png?size=256&seed=\${encodeURIComponent(shape.id)}\`;
  shape.fills = [{ fillOpacity: 1, fillImage: await penpot.uploadMediaUrl(\`avatar-\${i + 1}\`, url) }];
}
return \`\${layers.length} avatars\`;
`;

const wikipedia = `// Writes the summary of a Wikipedia article into a new text layer.
const title = await prompt("Wikipedia article", "Penpot");
if (!title) return "Cancelled.";
const page = await fetchJson(\`https://en.wikipedia.org/api/rest_v1/page/summary/\${encodeURIComponent(title)}\`);
const text = penpot.createText(page.extract);
if (!text) throw new Error("Penpot could not make the text layer.");
text.name = page.title;
text.resize(360, text.height);
text.growType = "auto-height";
const c = viewport.center;
text.x = Math.round(c.x - 180);
text.y = Math.round(c.y - text.height / 2);
penpot.selection = [text];
return { title: page.title, link: page.content_urls?.desktop?.page };
`;

const photosIntoSelection = `// Fills the selected layers with photos from Lorem Picsum, a different one
// for each, at twice the layer's size.
const layers = selection();
if (layers.length === 0) return "Select some layers first.";
await Promise.all(layers.map(async (shape, i) => {
  const w = Math.max(64, Math.round(shape.width * 2));
  const h = Math.max(64, Math.round(shape.height * 2));
  const url = \`https://picsum.photos/seed/\${encodeURIComponent(shape.id)}/\${w}/\${h}\`;
  shape.fills = [{ fillOpacity: 1, fillImage: await penpot.uploadMediaUrl(\`photo-\${i + 1}\`, url) }];
}));
return \`\${layers.length} photos\`;
`;

const tokenApi = `// An API that needs your own access token: GitHub's, to list your
// repositories. Make a token at github.com/settings/tokens (read access
// is enough). The panel asks for it once and keeps it in \`storage\`, which
// lives only while the plugin is open. Don't write tokens into a script:
// saved and exported scripts keep them as plain text.
// (Penpot's own API cannot be called like this: Penpot removes the
// Authorization header from requests that plugins make.)
storage.githubToken ??= await prompt("GitHub access token", null, { secret: true });
if (!storage.githubToken) {
  delete storage.githubToken;
  return "Cancelled.";
}
try {
  const repos = await fetchJson("https://api.github.com/user/repos?sort=updated&per_page=10", {
    headers: { Authorization: \`Bearer \${storage.githubToken}\`, Accept: "application/vnd.github+json" },
  });
  return repos.map(r => \`\${r.full_name} · ★ \${r.stargazers_count}\`);
} catch (e) {
  // A wrong or expired token: ask again next run.
  if (/HTTP 401/.test(e.message)) delete storage.githubToken;
  throw e;
}
`;

const removeBackgroundAi = `// Removes the background of the selected image (or any layer) with an AI
// model that runs in this browser: nothing is uploaded anywhere. The model
// is ormbg (Apache-2.0) through Transformers.js; the first run downloads it
// (about 45 MB) and the browser keeps it, so later runs start at once.
// The result is a new layer next to the original.
const scale = param("Scale", 1, { min: 0.5, max: 3, step: 0.5 });
const layer = selection(0);
if (!layer) return "Select an image first.";
const png = await layer.export({ type: "png", scale });

const worker = createWorker(async w => {
  const { pipeline, RawImage } = await w.import("@huggingface/transformers@4.3.2");
  // How much has come, over all the model's files, every 20 %.
  const size = bytes =>
    bytes >= 1e9 ? \`\${(bytes / 1e9).toFixed(1)} GB\` : bytes >= 1e6 ? \`\${Math.round(bytes / 1e6)} MB\` : \`\${Math.round(bytes / 1e3)} KB\`;
  let shown = 0;
  const remove = await pipeline("background-removal", "onnx-community/ormbg-ONNX", {
    dtype: "q8",
    progress_callback: p => {
      if (p.status === "progress_total" && p.total > 1e6 && p.progress - shown >= 20) {
        shown = p.progress;
        console.log(\`Loading the model… \${size(p.loaded)} of \${size(p.total)}\`);
      }
    },
  });
  w.onrequest = async ({ data }) => {
    const image = await RawImage.fromBlob(new Blob([data], { type: "image/png" }));
    const out = await remove(image);
    const cut = Array.isArray(out) ? out[0] : out;
    const blob = await cut.toBlob("image/png");
    return new Uint8Array(await blob.arrayBuffer());
  };
});
print("Removing the background… (the first run loads the model)");
// No time limit for the answer: the first download can take a while.
const cut = await worker.request(png);
worker.terminate();
print(cut);   // a preview below

const name = \`\${layer.name} (no background)\`;
const image = await penpot.uploadMediaData(name, cut, "image/png");
const copy = Rectangle({
  name,
  x: layer.x + layer.width + 24,
  y: layer.y,
  width: layer.width,
  height: layer.height,
  fills: [{ fillOpacity: 1, fillImage: image }],
});
penpot.selection = [copy];
return copy;
`;

const removePlainBackground = `// Removes a plain background from the selected layer, with no download at
// all: it clears the pixels that touch the edges and are close to the
// edge colour (white, a flat colour). Good for logos, icons and product
// shots on one colour; for photos use the AI example.
const tolerance = param("Tolerance", 40, { min: 0, max: 160 });
const softEdge = param("Soft edge", true);
const layer = selection(0);
if (!layer) return "Select an image first.";
const png = await layer.export({ type: "png", scale: 2 });

const worker = createWorker(async w => {
  w.onrequest = async ({ data: { png, tolerance, softEdge } }) => {
    const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }));
    const { width, height } = bitmap;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0);
    const image = ctx.getImageData(0, 0, width, height);
    const px = image.data;

    // The background colour: the most common colour on the edges.
    const counts = new Map();
    const edge = [];
    for (let x = 0; x < width; x++) edge.push(x, (height - 1) * width + x);
    for (let y = 1; y < height - 1; y++) edge.push(y * width, y * width + width - 1);
    for (const i of edge) {
      const key = ((px[i * 4] >> 3) << 10) | ((px[i * 4 + 1] >> 3) << 5) | (px[i * 4 + 2] >> 3);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const bg = [((top >> 10) & 31) * 8 + 4, ((top >> 5) & 31) * 8 + 4, (top & 31) * 8 + 4];
    const distance = i => Math.hypot(px[i * 4] - bg[0], px[i * 4 + 1] - bg[1], px[i * 4 + 2] - bg[2]);

    // Flood fill from the edges over pixels close to that colour.
    const background = new Uint8Array(width * height);
    const stack = edge.filter(i => distance(i) <= tolerance || px[i * 4 + 3] === 0);
    for (const i of stack) background[i] = 1;
    while (stack.length > 0) {
      const i = stack.pop();
      const x = i % width;
      for (const n of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (n < 0 || n >= background.length || background[n]) continue;
        if (distance(n) <= tolerance || px[n * 4 + 3] === 0) {
          background[n] = 1;
          stack.push(n);
        }
      }
    }
    let cleared = 0;
    for (let i = 0; i < background.length; i++) {
      if (background[i]) {
        px[i * 4 + 3] = 0;
        cleared++;
      } else if (softEdge) {
        // Pixels next to the background fade by how close they are to it.
        const x = i % width;
        const near = (x > 0 && background[i - 1]) || (x < width - 1 && background[i + 1]) ||
          background[i - width] || background[i + width];
        if (near) px[i * 4 + 3] = Math.round(px[i * 4 + 3] * Math.min(1, distance(i) / (tolerance * 2 + 1)));
      }
    }
    ctx.putImageData(image, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return { png: new Uint8Array(await blob.arrayBuffer()), cleared: cleared / background.length, bg };
  };
});
const result = await worker.request({ png, tolerance, softEdge });
worker.terminate();
print(\`Background rgb(\${result.bg.join(", ")}): \${Math.round(result.cleared * 100)} % of the picture cleared\`);
print(result.png);   // a preview below

const name = \`\${layer.name} (no background)\`;
const image = await penpot.uploadMediaData(name, result.png, "image/png");
const copy = Rectangle({
  name,
  x: layer.x + layer.width + 24,
  y: layer.y,
  width: layer.width,
  height: layer.height,
  fills: [{ fillOpacity: 1, fillImage: image }],
});
penpot.selection = [copy];
return copy;
`;

// --- images: editImage() and workers, all in the browser --------------------------

const adjustImage = `// Adjusts brightness, contrast and saturation of the selected layer as a
// picture. Set them in the bar above and run; the result lands next to it.
// editImage() hands the pixels to a worker: the function sees only its
// arguments, so the settings go in as options.
const brightness = param("Brightness", 10, { min: -100, max: 100 });
const contrast = param("Contrast", 15, { min: -100, max: 100 });
const saturation = param("Saturation", 25, { min: -100, max: 100 });
const layer = selection(0);
if (!layer) return "Select an image first.";

return await editImage(layer, (image, { brightness, contrast, saturation }) => {
  const px = image.data;
  const b = brightness * 2.55;
  const c = (100 + contrast) / 100;
  const s = (100 + saturation) / 100;
  for (let i = 0; i < px.length; i += 4) {
    // Saturation: away from (or towards) the pixel's own grey.
    const grey = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    for (let k = 0; k < 3; k++) {
      const v = grey + (px[i + k] - grey) * s;
      // Contrast around the middle, then brightness. The array clamps to 0–255.
      px[i + k] = (v - 128) * c + 128 + b;
    }
  }
}, { options: { brightness, contrast, saturation }, name: \`\${layer.name} (adjusted)\` });
`;

const imageFilters = `// Filters for the selected layer as a picture: sepia, invert, duotone (its
// greys turned into two colours) or posterize (few colour levels).
const filter = param("Filter", "duotone", { choices: ["duotone", "sepia", "invert", "posterize"] });
const dark = param("Dark", "#1d1b4b");
const light = param("Light", "#ffd166");
const levels = param("Levels", 4, { min: 2, max: 16 });
const layer = selection(0);
if (!layer) return "Select an image first.";

const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
return await editImage(layer, (image, { filter, dark, light, levels }) => {
  const px = image.data;
  const step = 255 / (levels - 1);
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    if (filter === "sepia") {
      px[i] = r * 0.393 + g * 0.769 + b * 0.189;
      px[i + 1] = r * 0.349 + g * 0.686 + b * 0.168;
      px[i + 2] = r * 0.272 + g * 0.534 + b * 0.131;
    } else if (filter === "invert") {
      px[i] = 255 - r;
      px[i + 1] = 255 - g;
      px[i + 2] = 255 - b;
    } else if (filter === "duotone") {
      const t = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      for (let k = 0; k < 3; k++) px[i + k] = dark[k] + (light[k] - dark[k]) * t;
    } else {
      for (let k = 0; k < 3; k++) px[i + k] = Math.round(px[i + k] / step) * step;
    }
  }
}, { options: { filter, dark: rgbOf(dark), light: rgbOf(light), levels }, name: \`\${layer.name} (\${filter})\` });
`;

const blurSharpen = `// Blurs, sharpens or pixelates the selected layer as a picture. Amount is
// the blur radius, or the size of the pixel blocks, in pixels.
const effect = param("Effect", "blur", { choices: ["blur", "sharpen", "pixelate"] });
const amount = param("Amount", 6, { min: 1, max: 40 });
const layer = selection(0);
if (!layer) return "Select an image first.";

return await editImage(layer, (image, { effect, amount }) => {
  const { width, height, data } = image;
  const source = new Uint8ClampedArray(data);
  if (effect === "pixelate") {
    // Each block takes the average of its pixels.
    const size = Math.max(2, Math.round(amount * 2));
    for (let y = 0; y < height; y += size) {
      for (let x = 0; x < width; x += size) {
        const sum = [0, 0, 0, 0];
        let n = 0;
        for (let yy = y; yy < Math.min(y + size, height); yy++) {
          for (let xx = x; xx < Math.min(x + size, width); xx++) {
            const i = (yy * width + xx) * 4;
            for (let k = 0; k < 4; k++) sum[k] += source[i + k];
            n++;
          }
        }
        for (let yy = y; yy < Math.min(y + size, height); yy++) {
          for (let xx = x; xx < Math.min(x + size, width); xx++) {
            const i = (yy * width + xx) * 4;
            for (let k = 0; k < 4; k++) data[i + k] = sum[k] / n;
          }
        }
      }
    }
    return;
  }
  // A box blur, across and then down: each pixel the average of its neighbours.
  const radius = Math.max(1, Math.round(amount));
  const pass = (from, to, length, lines, step, lineStep) => {
    for (let line = 0; line < lines; line++) {
      for (let k = 0; k < 4; k++) {
        let sum = 0;
        const at = j => from[line * lineStep + Math.min(length - 1, Math.max(0, j)) * step + k];
        for (let j = -radius; j <= radius; j++) sum += at(j);
        for (let j = 0; j < length; j++) {
          to[line * lineStep + j * step + k] = sum / (radius * 2 + 1);
          sum += at(j + radius + 1) - at(j - radius);
        }
      }
    }
  };
  const across = new Uint8ClampedArray(data.length);
  const blurred = new Uint8ClampedArray(data.length);
  pass(source, across, width, height, 4, width * 4);
  pass(across, blurred, height, width, width * 4, 4);
  if (effect === "blur") {
    data.set(blurred);
  } else {
    // Sharpen (unsharp mask): push each pixel away from its blurred self.
    for (let i = 0; i < data.length; i += 4) {
      for (let k = 0; k < 3; k++) data[i + k] = source[i + k] + (source[i + k] - blurred[i + k]) * 1.5;
    }
  }
}, { options: { effect, amount }, name: \`\${layer.name} (\${effect})\` });
`;

const trimImage = `// Cuts off the transparent edges around the selected layer's picture,
// for example after removing its background. The result lands next to it.
const layer = selection(0);
if (!layer) return "Select an image first.";

return await editImage(layer, image => {
  const { width, height, data } = image;
  let top = height, left = width, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] <= 8) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) return; // nothing visible: keep it as it is
  const w = right - left + 1;
  const h = bottom - top + 1;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const from = ((y + top) * width + left) * 4;
    out.set(data.subarray(from, from + w * 4), y * w * 4);
  }
  return { data: out, width: w, height: h };
}, { name: \`\${layer.name} (trimmed)\` });
`;

const exportLayers = `// Saves the selected layers, or every board on this page when nothing is
// selected, as files: PNG, JPEG or WebP at the scale and quality you set,
// SVG (made smaller with SVGO if you like) or PDF (all in one, if you
// like). Several files come as one zip. The output lists every file with
// its size. SVGO and pdf-lib load from jsDelivr when they are needed.
// SVGs are optimised with the settings you last chose in "Optimise an SVG
// (all SVGO settings)", or with SVGO's defaults. "Text as paths" turns the
// text of SVGs into vector outlines, so they look the same without the fonts.
const format = param("Format", "png", { choices: ["png", "jpeg", "webp", "svg", "pdf"] });
const scale = param("Scale (PNG, JPEG, WebP)", 2, { min: 0.5, max: 4, step: 0.5 });
const quality = param("Quality (JPEG, WebP)", 85, { min: 10, max: 100, step: 5 });
const background = param("Background (JPEG)", "#ffffff");
const optimise = param("Optimise SVG", true);
const outline = param("Text as paths (SVG)", false);
const onePdf = param("One PDF for all", true);
const zipAlways = param("Zip a single file too", false);

const selected = selection();
const layers = selected.length > 0
  ? selected
  : penpot.currentPage.root.children
      .filter(s => s.type === "board" && !s.hidden)
      .sort((a, b) => a.y - b.y || a.x - b.x);
if (layers.length === 0) return "Select some layers, or add boards to this page.";

let svgoSettings = null;
try {
  svgoSettings = JSON.parse(penpot.localStorage.getItem("example:svgo-settings") ?? "null");
} catch {}

const raster = ["png", "jpeg", "webp"].includes(format);
const ext = format === "jpeg" ? "jpg" : format;
const safe = name => name.replace(/[\\\\/:*?"<>|]+/g, "-").replace(/\\s+/g, " ").trim() || "layer";
const used = new Set();
const fileName = (base, extension) => {
  let name = \`\${base}.\${extension}\`;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = \`\${base} (\${n}).\${extension}\`;
  used.add(name.toLowerCase());
  return name;
};
const size = bytes => bytes < 1024 * 1024 ? \`\${(bytes / 1024).toFixed(1)} KB\` : \`\${(bytes / 1024 / 1024).toFixed(1)} MB\`;
// Smaller: "−26 %"; bigger (text as paths can be longer): "+52 %".
const change = (a, b) => b <= a ? \`−\${Math.round((1 - b / a) * 100)} %\` : \`+\${Math.round((b / a - 1) * 100)} %\`;

// What Penpot's export can't do runs in a worker: the quality of JPEG and
// WebP, SVGO, and one PDF from many.
const worker = createWorker(async w => {
  w.onrequest = async ({ data }) => {
    if (data.job === "encode") {
      const bitmap = await createImageBitmap(new Blob([data.png], { type: "image/png" }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d");
      if (data.background) {
        // JPEG has no transparency: this colour shows through instead.
        ctx.fillStyle = data.background;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.drawImage(bitmap, 0, 0);
      const blob = await canvas.convertToBlob({ type: data.type, quality: data.quality });
      if (blob.type !== data.type) throw new Error(\`This browser can't write \${data.type}.\`);
      return new Uint8Array(await blob.arrayBuffer());
    }
    if (data.job === "svg") {
      const { optimize, builtinPlugins } = await w.import("svgo@4.1.0/dist/svgo.browser.js");
      const input = typeof data.svg === "string" ? data.svg : new TextDecoder().decode(data.svg);
      const s = data.settings;
      let config = { multipass: true };
      if (s) {
        // The same as in "Optimise an SVG": preset plugins switched off, others on.
        const preset = new Set(builtinPlugins.find(p => p.name === "preset-default").plugins.map(p => p.name));
        const overrides = {};
        const extra = [];
        for (const [name, on] of Object.entries(s.plugins ?? {})) {
          if (preset.has(name)) { if (!on) overrides[name] = false; } else if (on) extra.push(name);
        }
        for (const name of ["convertTransform", "convertPathData"]) {
          if (overrides[name] !== false) overrides[name] = { transformPrecision: s.transformPrecision };
        }
        config = {
          multipass: s.multipass,
          floatPrecision: s.floatPrecision,
          js2svg: s.pretty ? { pretty: true, indent: 2 } : undefined,
          plugins: [{ name: "preset-default", params: { overrides } }, ...extra],
        };
      }
      const svg = optimize(input, config).data;
      return { svg, before: new TextEncoder().encode(input).length, after: new TextEncoder().encode(svg).length };
    }
    if (data.job === "pdf") {
      const { PDFDocument } = await w.import("pdf-lib@1.17.1");
      const out = await PDFDocument.create();
      for (const bytes of data.pdfs) {
        const doc = await PDFDocument.load(bytes);
        for (const page of await out.copyPages(doc, doc.getPageIndices())) out.addPage(page);
      }
      return await out.save();
    }
  };
});

print(\`Exporting \${layers.length} layer\${layers.length === 1 ? "" : "s"} as \${format.toUpperCase()}\${raster ? \` at \${scale}x\` : ""}…\`);
if (format === "svg" && optimise) {
  print(svgoSettings ? "SVGO with your settings from \\"Optimise an SVG\\"" : "SVGO with its default settings");
}
const files = {};
const rows = [];
const pdfs = [];
for (const layer of layers) {
  if (raster) {
    const name = fileName(safe(layer.name) + (scale === 1 ? "" : \`@\${scale}x\`), ext);
    const png = await layer.export({ type: "png", scale });
    files[name] = format === "png"
      ? png
      : await worker.request({
          job: "encode",
          png,
          type: \`image/\${format}\`,
          quality: quality / 100,
          background: format === "jpeg" ? background : null,
        });
    rows.push(\`\${name}  \${size(files[name].length)}\`);
  } else if (format === "svg") {
    const name = fileName(safe(layer.name), "svg");
    let svg = await layer.export({ type: "svg" });
    let note = "";
    if (outline) {
      const out = await outlineText(svg);
      svg = out.svg;
      note = out.missing.length > 0 ? \`, kept as text: \${out.missing.join(", ")}\` : out.converted > 0 ? \`, \${out.converted} texts as paths\` : "";
    }
    if (optimise) {
      const { svg: small, before, after } = await worker.request({ job: "svg", svg, settings: svgoSettings });
      files[name] = small;
      rows.push(\`\${name}  \${size(before)} → \${size(after)} (\${change(before, after)})\${note}\`);
    } else {
      files[name] = svg;
      rows.push(\`\${name}  \${size(svg.length)}\${note}\`);
    }
  } else {
    const pdf = await layer.export({ type: "pdf" });
    if (onePdf && layers.length > 1) {
      pdfs.push(pdf);
    } else {
      const name = fileName(safe(layer.name), "pdf");
      files[name] = pdf;
      rows.push(\`\${name}  \${size(pdf.length)}\`);
    }
  }
}
if (pdfs.length > 0) {
  const name = fileName(safe(penpot.currentPage.name), "pdf");
  files[name] = await worker.request({ job: "pdf", pdfs });
  rows.push(\`\${name}  \${size(files[name].length)}, \${pdfs.length} pages\`);
}
worker.terminate();

print(rows.join("\\n"));
const names = Object.keys(files);
if (names.length === 1 && !zipAlways) {
  download(names[0], files[names[0]]);
  return \`Saved \${names[0]}\`;
}
const zip = \`\${safe(penpot.currentPage.name)} (\${format}).zip\`;
download(zip, files);
return \`Saved \${zip} with \${names.length} files\`;
`;

const svgoWindow = `// Optimises the selected layer as SVG with SVGO, in a window like SVGOMG:
// a preview to zoom (−/+, Fit, 1:1, ⌘ or Ctrl + wheel, pinch; drag or
// scroll to move; double-click for Fit or 100 %), the sizes before and
// after (also gzipped), the global
// settings and every SVGO plugin to switch on or off. "Text as paths"
// turns the text into vector outlines, so the SVG needs no fonts (see
// outlineText). "Insert" puts the
// result into Penpot next to the layer. The settings are kept, and
// "Export the selection or boards" uses them too. SVGO 4 (MIT) loads from
// jsDelivr.
const KEY = "example:svgo-settings";
const layer = selection(0);
if (!layer) return "Select a layer to optimise.";
const svg = await layer.export({ type: "svg" });
let saved = null;
try {
  saved = JSON.parse(penpot.localStorage.getItem(KEY) ?? "null");
} catch {}

const win = createWindow({ title: \`SVGO · \${layer.name}\`, width: 760, height: 660 }, async w => {
  const { optimize, builtinPlugins } = await w.import("svgo@4.1.0/dist/svgo.browser.js");
  const { svg: bytes, settings: saved, width: baseWidth, height: baseHeight } = await w.recv();
  const original = new TextDecoder().decode(bytes);

  // Plugins that need settings of their own to do anything are left out.
  const NEED_PARAMS = ["addAttributesToSVGElement", "addClassesToSVGElement", "removeAttrs", "removeAttributesBySelector", "removeElementsByAttr"];
  const preset = new Set(builtinPlugins.find(p => p.name === "preset-default").plugins.map(p => p.name));
  const plugins = builtinPlugins.filter(p => p.name !== "preset-default" && !NEED_PARAMS.includes(p.name));
  const defaults = () => ({
    multipass: true, floatPrecision: 3, transformPrecision: 5, pretty: false, gzip: true, showOriginal: false, outline: false,
    plugins: Object.fromEntries(plugins.map(p => [p.name, preset.has(p.name)])),
  });
  const settings = { ...defaults(), ...saved, plugins: { ...defaults().plugins, ...saved?.plugins } };

  const config = s => {
    const overrides = {};
    const extra = [];
    for (const [name, on] of Object.entries(s.plugins)) {
      if (preset.has(name)) { if (!on) overrides[name] = false; } else if (on) extra.push(name);
    }
    for (const name of ["convertTransform", "convertPathData"]) {
      if (overrides[name] !== false) overrides[name] = { transformPrecision: s.transformPrecision };
    }
    return {
      multipass: s.multipass,
      floatPrecision: s.floatPrecision,
      js2svg: s.pretty ? { pretty: true, indent: 2 } : undefined,
      plugins: [{ name: "preset-default", params: { overrides } }, ...extra],
    };
  };
  const gzipped = async text => (await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()).byteLength;
  const kb = n => n < 1024 ? \`\${n} B\` : \`\${(n / 1024).toFixed(2)} KB\`;
  // Smaller: "−26 %"; bigger (paths can be longer than the text): "+52 %".
  const change = (a, b) => b <= a ? \`−\${Math.round((1 - b / a) * 100)} %\` : \`+\${Math.round((b / a - 1) * 100)} %\`;

  const doc = w.document;
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  doc.head.append(el("style", null, \`
    body { margin: 0; display: grid; grid-template-rows: minmax(160px, 42%) auto 1fr; height: 100vh; }
    .preview { position: relative; overflow: hidden; cursor: grab; touch-action: none;
      background: repeating-conic-gradient(#8f9da322 0 25%, transparent 0 50%) 0 0 / 16px 16px; }
    .preview.dragging { cursor: grabbing; }
    .preview img { position: absolute; max-width: none; user-select: none; -webkit-user-drag: none; }
    .zoom { position: absolute; right: 8px; bottom: 8px; display: flex; gap: 4px; align-items: center;
      padding: 4px; border-radius: 8px; background: Canvas; box-shadow: 0 1px 4px #0003; }
    .zoom button { padding: 2px 8px; min-width: 28px; }
    .zoom output { min-width: 48px; text-align: center; font-variant-numeric: tabular-nums; }
    .note { position: absolute; left: 8px; top: 8px; right: 8px; padding: 4px 8px; border-radius: 6px;
      background: Canvas; box-shadow: 0 1px 4px #0003; font-size: 12px; }
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid #8f9da355; }
    .sizes { flex: 1; min-width: 200px; }
    .sizes b { font-weight: 600; }
    button { font: inherit; padding: 5px 10px; border-radius: 6px; border: 1px solid #8f9da3; background: none; color: inherit; cursor: pointer; }
    button.main { background: #6911d4; border-color: #6911d4; color: #fff; }
    .settings { overflow: auto; padding: 4px 12px 16px; }
    h3 { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; opacity: .6; margin: 14px 0 6px; }
    label { display: flex; align-items: center; gap: 8px; padding: 3px 0; }
    label small { opacity: .55; margin-left: auto; font-family: ui-monospace, monospace; font-size: 11px; }
    input[type=range] { flex: 1; }
    .name { flex: none; width: 140px; }
    output { min-width: 1.5em; text-align: right; }
    pre { white-space: pre-wrap; word-break: break-all; font: 11px/1.4 ui-monospace, monospace; margin: 8px 0 0; max-height: 220px; overflow: auto; }
    .flash { opacity: .7; }
  \`));

  const image = el("img", { alt: "Preview", draggable: "false" });
  // An SVG as an image may not load fonts: its text shows in a stand-in font.
  const note = el("div", { class: "note", hidden: true },
    "The text shows in a stand-in font here: \\u201cText as paths\\u201d draws it with its own.");
  const view = el("div", { class: "preview" }, image, note);
  const hasText = /<text[\\s>]/.test(original);

  // Zoom and move: the image is laid out at its zoomed size, so the SVG is
  // drawn sharp at every zoom, and placed by its top left corner.
  const base = { w: Math.max(1, baseWidth || 300), h: Math.max(1, baseHeight || 150) };
  let zoom = 1, panX = 0, panY = 0, fitted = true;
  const level = el("output");
  const place = () => {
    image.style.width = \`\${base.w * zoom}px\`;
    image.style.height = \`\${base.h * zoom}px\`;
    image.style.left = \`\${panX}px\`;
    image.style.top = \`\${panY}px\`;
    level.value = \`\${Math.round(zoom * 100)} %\`;
  };
  const fit = () => {
    const r = view.getBoundingClientRect();
    zoom = Math.max(0.01, Math.min((r.width - 24) / base.w, (r.height - 24) / base.h));
    panX = (r.width - base.w * zoom) / 2;
    panY = (r.height - base.h * zoom) / 2;
    fitted = true;
    place();
  };
  // Zoom by \`factor\` keeping the point (x, y) of the view where it is.
  const zoomAt = (factor, x, y) => {
    const next = Math.min(64, Math.max(0.02, zoom * factor));
    panX = x - (x - panX) * (next / zoom);
    panY = y - (y - panY) * (next / zoom);
    zoom = next;
    fitted = false;
    place();
  };
  const middle = () => { const r = view.getBoundingClientRect(); return [r.width / 2, r.height / 2]; };
  view.addEventListener("wheel", e => {
    e.preventDefault();
    const r = view.getBoundingClientRect();
    // Pinch on a trackpad comes as a wheel with Ctrl.
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY / 200), e.clientX - r.left, e.clientY - r.top);
    else { panX -= e.deltaX; panY -= e.deltaY; fitted = false; place(); }
  }, { passive: false });
  view.addEventListener("pointerdown", e => {
    if (e.target.closest(".zoom")) return;
    const start = { x: e.clientX - panX, y: e.clientY - panY };
    view.setPointerCapture(e.pointerId);
    view.classList.add("dragging");
    const move = m => { panX = m.clientX - start.x; panY = m.clientY - start.y; fitted = false; place(); };
    const up = () => {
      view.classList.remove("dragging");
      view.removeEventListener("pointermove", move);
      view.removeEventListener("pointerup", up);
    };
    view.addEventListener("pointermove", move);
    view.addEventListener("pointerup", up);
  });
  view.addEventListener("dblclick", e => {
    if (e.target.closest(".zoom")) return;
    const r = view.getBoundingClientRect();
    if (fitted) zoomAt(1 / zoom, e.clientX - r.left, e.clientY - r.top);
    else fit();
  });
  new ResizeObserver(() => fitted ? fit() : place()).observe(view);
  const zoomButton = (text, label, action) => el("button", { title: label, "aria-label": label, onclick: action }, text);
  view.append(el("div", { class: "zoom" },
    zoomButton("−", "Zoom out", () => zoomAt(1 / 1.25, ...middle())),
    level,
    zoomButton("+", "Zoom in", () => zoomAt(1.25, ...middle())),
    zoomButton("Fit", "Fit the window", fit),
    zoomButton("1:1", "Actual size (100 %)", () => zoomAt(1 / zoom, ...middle()))));
  doc.addEventListener("keydown", e => {
    if (e.target.closest?.("input, textarea")) return;
    if (e.key === "+" || e.key === "=") zoomAt(1.25, ...middle());
    else if (e.key === "-") zoomAt(1 / 1.25, ...middle());
    else if (e.key === "0") fit();
  });
  const sizes = el("span", { class: "sizes" });
  const flash = el("span", { class: "flash" });
  const markup = el("pre", { hidden: true });
  let result = original;
  // The SVG with its text as paths: null until asked for, undefined while the script makes it.
  let outlined = null;

  // Each control, and how to set it from the settings again (for Reset).
  const syncs = [];
  const check = (key, text) => {
    const box = el("input", { type: "checkbox" });
    box.addEventListener("change", () => { settings[key] = box.checked; update(); });
    syncs.push(() => (box.checked = settings[key]));
    return el("label", null, box, text);
  };
  const range = (key, text, max) => {
    const out = el("output");
    const input = el("input", { type: "range", min: 0, max, step: 1 });
    input.addEventListener("input", () => { settings[key] = Number(input.value); out.value = input.value; update(); });
    syncs.push(() => { input.value = settings[key]; out.value = String(settings[key]); });
    return el("label", null, el("span", { class: "name" }, text), input, out);
  };
  const toggles = plugins.map(p => {
    const box = el("input", { type: "checkbox" });
    box.addEventListener("change", () => { settings.plugins[p.name] = box.checked; update(); });
    syncs.push(() => (box.checked = settings.plugins[p.name]));
    const text = p.description ? p.description[0].toUpperCase() + p.description.slice(1) : p.name;
    return el("label", { title: p.description ?? "" }, box, text, el("small", null, p.name));
  });

  let timer = 0;
  let run = 0;
  const update = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const mine = ++run;
      w.send({ settings: { ...settings } });
      if (settings.outline && outlined === null) {
        outlined = undefined;
        w.send({ outline: true });
      }
      if (settings.outline && outlined === undefined) {
        sizes.textContent = "Turning the text into paths…";
        return;
      }
      try {
        result = optimize(settings.outline ? outlined : original, config(settings)).data;
      } catch (e) {
        sizes.textContent = \`SVGO: \${e.message}\`;
        return;
      }
      const shown = settings.showOriginal ? original : result;
      note.hidden = !hasText || (settings.outline && !settings.showOriginal);
      image.src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(shown)));
      markup.textContent = result;
      const [a, b] = [new Blob([original]).size, new Blob([result]).size];
      let text = \`\${kb(a)} → <b>\${kb(b)}</b> (\${change(a, b)})\`;
      if (settings.gzip) {
        const [ga, gb] = await Promise.all([gzipped(original), gzipped(result)]);
        if (mine !== run) return;
        text += \` · gzipped \${kb(ga)} → <b>\${kb(gb)}</b>\`;
      }
      sizes.innerHTML = text;
    }, 120);
  };

  const say = text => { flash.textContent = text; setTimeout(() => (flash.textContent = ""), 2500); };
  const reset = el("button", { onclick: () => {
    Object.assign(settings, defaults());
    for (const sync of syncs) sync();
    update();
  } }, "Reset to defaults");
  doc.body.append(
    view,
    el("div", { class: "bar" }, sizes, flash,
      el("button", { class: "main", onclick: () => w.send({ insert: result }) }, "Insert into Penpot"),
      el("button", { onclick: () => w.send({ download: result }) }, "Download"),
      el("button", { onclick: () => (markup.hidden = !markup.hidden) }, "Markup")),
    el("div", { class: "settings" },
      markup,
      el("h3", null, "Global settings"),
      check("showOriginal", "Show original"),
      check("outline", "Text as paths (needs no fonts)"),
      check("gzip", "Compare gzipped"),
      check("pretty", "Prettify markup"),
      check("multipass", "Multipass"),
      range("floatPrecision", "Number precision", 8),
      range("transformPrecision", "Transform precision", 8),
      el("h3", null, "Features"),
      ...toggles,
      el("p", null, reset)),
  );
  w.onmessage = ({ data }) => {
    if (data?.outlined) {
      outlined = data.outlined;
      say(data.missing.length > 0 ? \`Kept as text: \${data.missing.join(", ")}\` : \`\${data.converted} texts as paths\`);
      update();
    }
    if (data?.inserted) say(\`Inserted "\${data.inserted}"\`);
    if (data?.saved) say(\`Saved \${data.saved}\`);
  };
  for (const sync of syncs) sync();
  update();
  fit();
});

win.send({ svg, settings: saved, width: layer.width, height: layer.height });
const safe = name => name.replace(/[\\\\/:*?"<>|]+/g, "-").trim() || "layer";
win.onmessage = async ({ data }) => {
  if (data.settings) penpot.localStorage.setItem(KEY, JSON.stringify(data.settings));
  if (data.outline) {
    const { svg: outlined, converted, missing } = await outlineText(svg);
    win.send({ outlined, converted, missing });
  }
  if (data.download) {
    download(\`\${safe(layer.name)}.svg\`, data.download);
    win.send({ saved: \`\${safe(layer.name)}.svg\` });
  }
  if (data.insert) {
    const shape = fromSvg(data.insert);
    if (!shape) return print("Penpot could not read the optimised SVG.");
    shape.name = \`\${layer.name} (optimised)\`;
    shape.x = layer.x + layer.width + 24;
    shape.y = layer.y;
    penpot.selection = [shape];
    win.send({ inserted: shape.name });
  }
};
await win;
return "Window closed.";
`;

const vectorizeImage = `// Traces the selected picture (or any layer) into vector shapes with
// openvector (https://github.com/Microck/openvector), in this browser:
// nothing is uploaded. The engine is
// openvector's (AGPL-3.0) as WebAssembly, from jsDelivr: about 1.2 MB on
// the first run, then the browser keeps it. The result is a group of paths
// next to the layer, at its size. "Detail" exports the layer bigger first,
// for finer outlines; "Layout" chooses how the colour areas are cut. A
// picture of more than about 4 megapixels can run the engine out of memory:
// the script then offers to trace it smaller.
const layout = param("Layout", "grouped-cutouts", { choices: ["grouped-cutouts", "cutouts", "stacked"] });
const detail = param("Detail", 2, { min: 1, max: 4, step: 0.5 });
const thinStroke = param("Thin stroke", false);
const layer = selection(0);
if (!layer) return "Select a picture (or any layer) to trace.";

// The engine needs a few hundred bytes of memory per pixel: above about
// 4 megapixels it may run out. Offer a smaller size first.
const MAX_PIXELS = 4_000_000;
let scale = detail;
const size = s => \`\${Math.round(layer.width * s)} × \${Math.round(layer.height * s)} px\`;
if (layer.width * layer.height * scale * scale > MAX_PIXELS) {
  const smaller = Math.floor(Math.sqrt(MAX_PIXELS / (layer.width * layer.height)) * 100) / 100;
  const ok = await confirm(
    \`At this detail the picture is \${size(scale)}: tracing it may need more memory than the browser gives. Trace it at \${size(smaller)} instead?\`,
  );
  if (ok) scale = smaller;
}

const png = await layer.export({ type: "png", scale });
const worker = createWorker(async w => {
  const createTracer = await w.import("https://cdn.jsdelivr.net/npm/openvector-wasm@0.1.0/index.mjs");
  const tracer = await createTracer();
  w.onrequest = ({ data: { png, options } }) => tracer.convert(png, options);
});
print("Tracing… (the first run loads the engine)");
const started = Date.now();
// No time limit for the answer: a big picture can take a while.
let svg;
try {
  svg = await worker.request({ png, options: { layout, thinStroke } });
} catch (e) {
  // Out of memory, the engine aborts: the error that comes is "unreachable".
  if (/memory|Aborted|unreachable/i.test(e.message)) {
    throw new Error(\`The picture is too big to trace at \${size(scale)}: the engine ran out of memory. Lower "Detail", or trace a smaller part.\`);
  }
  throw e;
} finally {
  worker.terminate();
}

const traced = fromSvg(svg);
if (!traced) throw new Error("Penpot could not read the traced SVG.");
traced.name = \`\${layer.name} (vector)\`;
// Traced at "Detail" times the size (or smaller): back to the layer's size, next to it.
traced.resize(layer.width, layer.height);
traced.x = layer.x + layer.width + 24;
traced.y = layer.y;
penpot.selection = [traced];
const paths = penpotUtils.findShapes(s => s.type === "path", traced).length;
print(\`\${paths} paths in \${((Date.now() - started) / 1000).toFixed(1)} s, SVG \${(svg.length / 1024).toFixed(1)} KB\`);
return traced;
`;

const redrawSvg = `// Redraws the selected picture (or any layer) as an editable SVG with
// Unlimited-SVG (Baidu, MIT; https://huggingface.co/baidu/Unlimited-SVG),
// an AI model that runs in this browser on the graphics card (WebGPU):
// nothing is uploaded. The first run downloads about 2.5 GB, then the
// browser keeps it. Unlike tracing, it rebuilds the picture from shapes,
// so it suits charts, diagrams, badges and icons. A window shows the SVG
// as it is drawn; "Stop and keep this" puts what is there into Penpot.
// The ONNX export for the browser is linoyts/Unlimited-SVG-ONNX.
// Temperature: 0 to 0.3 for diagrams, charts and logos; 0.5 to 0.8 for
// photos, where the model otherwise tends to repeat itself.
const maxTokens = param("Max tokens", 8192, { min: 1024, max: 30000, step: 1024 });
const temperature = param("Temperature", 0, { min: 0, max: 1, step: 0.05 });
const layer = selection(0);
if (!layer) return "Select a picture (or any layer) to redraw.";

// The model looks at the picture on a 2048 px square: export it about that big.
const scale = Math.min(4, 2048 / Math.max(layer.width, layer.height));
const png = await layer.export({ type: "png", scale });

// The window: the SVG so far, how far it is, and a button to stop.
const win = createWindow({ title: \`Unlimited-SVG · \${layer.name}\`, width: 560, height: 560 }, w => {
  const el = (name, attrs, ...children) => w.createElement(name, attrs, ...children);
  w.document.head.append(el("style", null, \`
    body { margin: 0; display: grid; grid-template-rows: 1fr auto; height: 100vh; }
    .view { display: grid; place-items: center; overflow: hidden; padding: 12px;
      background: repeating-conic-gradient(#8f9da322 0 25%, transparent 0 50%) 0 0 / 16px 16px; }
    .view img { max-width: 100%; max-height: 100%; background: #fff; }
    .bar { display: flex; gap: 8px; align-items: center; padding: 8px 12px; border-top: 1px solid #8f9da355; }
    .status { flex: 1; font-variant-numeric: tabular-nums; }
    button { font: inherit; padding: 5px 10px; border-radius: 6px; border: 1px solid #8f9da3; background: none; color: inherit; cursor: pointer; }
  \`));
  // The SVG as an image: its scripts and links do nothing there.
  const image = el("img", { alt: "The SVG so far", hidden: true });
  const status = el("span", { class: "status" }, "Starting…");
  const stop = el("button", { onclick: () => { w.send({ stop: true }); stop.disabled = true; stop.textContent = "Stopping…"; } }, "Stop and keep this");
  w.document.body.append(el("div", { class: "view" }, image), el("div", { class: "bar" }, status, stop));
  w.onmessage = ({ data }) => {
    if (data.svg) {
      image.src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(data.svg)));
      image.hidden = false;
    }
    if (data.status) status.textContent = data.status;
    if (data.done) stop.remove();
  };
});

const worker = createWorker(async w => {
  const { AutoProcessor, AutoModelForImageTextToText, RawImage, TextStreamer, InterruptableStoppingCriteria } =
    await w.import("@huggingface/transformers@4.3.2");
  const MODEL = "linoyts/Unlimited-SVG-ONNX";
  const SIZE = 2048;
  const size = n => n >= 1e9 ? \`\${(n / 1e9).toFixed(1)} GB\` : \`\${Math.round(n / 1e6)} MB\`;
  const say = text => { console.log(text); w.send({ status: text }); };
  const stopping = new InterruptableStoppingCriteria();
  w.onmessage = ({ data }) => { if (data?.stop) stopping.interrupt(); };

  const adapter = self.navigator.gpu && (await self.navigator.gpu.requestAdapter().catch(() => null));
  if (!adapter) throw new Error("This needs WebGPU (Chrome or Edge on a computer with a graphics card).");
  const fp16 = adapter.features.has("shader-f16");
  let shown = 0;
  const [processor, model] = await Promise.all([
    AutoProcessor.from_pretrained(MODEL),
    AutoModelForImageTextToText.from_pretrained(MODEL, {
      device: "webgpu",
      dtype: fp16
        ? { vision_encoder: "fp16", embed_tokens: "q4f16", decoder_model_merged: "q4f16" }
        : { vision_encoder: "fp32", embed_tokens: "q4", decoder_model_merged: "q4" },
      progress_callback: p => {
        if (p.status === "progress_total" && p.total > 1e6 && p.progress - shown >= 10) {
          shown = p.progress;
          say(\`Loading the model… \${size(p.loaded)} of \${size(p.total)}\`);
        }
      },
    }),
  ]);
  say("The model is ready (the first run also prepares the graphics card).");

  // A partial SVG with what is still open closed, so it can be shown and read.
  const closePartial = text => {
    const start = text.indexOf("<svg");
    if (start < 0) return null;
    let s = text.slice(start);
    const end = s.indexOf("</svg>");
    if (end >= 0) return s.slice(0, end + 6);
    s = s.slice(0, s.lastIndexOf(">") + 1);
    const stack = [];
    for (const m of s.matchAll(/<(\\/?)([^\\s/>!?]+)[^>]*?(\\/?)>/g)) {
      if (m[1]) { const i = stack.lastIndexOf(m[2]); if (i >= 0) stack.length = i; }
      else if (!m[3]) stack.push(m[2]);
    }
    return s + stack.reverse().map(t => \`</\${t}>\`).join("");
  };

  w.onrequest = async ({ data: { png, maxTokens, temperature } }) => {
    // On white, the long side SIZE px; the model centres it on a SIZE square.
    const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }));
    const f = SIZE / Math.max(bitmap.width, bitmap.height);
    const width = Math.max(1, Math.round(bitmap.width * f));
    const height = Math.max(1, Math.round(bitmap.height * f));
    const ctx = new OffscreenCanvas(width, height).getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, width, height);
    const image = new RawImage(new Uint8ClampedArray(ctx.getImageData(0, 0, width, height).data.buffer), width, height, 4);
    say("Reading the picture…");
    const inputs = await processor(image, "<image> SVG:");

    // The model draws on the padded square: cut the view to the picture.
    const box = { x: Math.floor((SIZE - width) / 2), y: Math.floor((SIZE - height) / 2), w: width, h: height };
    const crop = svg => svg.replace(/<svg\\b[^>]*>/, tag => {
      const nums = tag.match(/viewBox\\s*=\\s*"([^"]+)"/)?.[1].trim().split(/[\\s,]+/).map(Number);
      if (!nums || nums.length !== 4 || nums.some(n => !Number.isFinite(n)) || nums[2] <= 0) return tag;
      const k = nums[2] / SIZE;
      const view = [nums[0] + box.x * k, nums[1] + box.y * k, box.w * k, box.h * k].map(n => +n.toFixed(2));
      return tag
        .replace(/\\sviewBox\\s*=\\s*"[^"]*"/, \` viewBox="\${view.join(" ")}"\`)
        .replace(/\\swidth\\s*=\\s*"[^"]*"/, \` width="\${view[2]}"\`)
        .replace(/\\sheight\\s*=\\s*"[^"]*"/, \` height="\${view[3]}"\`);
    });

    let text = "";
    let tokens = 0;
    let first = 0;
    let lastShown = 0;
    const t0 = performance.now();
    const streamer = new TextStreamer(processor.tokenizer, {
      skip_prompt: true,
      skip_special_tokens: true,
      callback_function: t => (text += t),
      token_callback_function: () => {
        tokens++;
        const now = performance.now();
        if (tokens === 1) first = now;
        // The window gets the SVG so far about twice a second.
        if (now - lastShown > 500) {
          lastShown = now;
          const rate = tokens > 1 ? (tokens - 1) / ((now - first) / 1000) : 0;
          const svg = closePartial(text);
          w.send({ status: \`Drawing… \${tokens} tokens, \${rate.toFixed(0)} a second\`, ...(svg ? { svg: crop(svg) } : {}) });
        }
        if (tokens % 1000 === 0) console.log(\`Drawing… \${tokens} tokens\`);
      },
    });
    const sampling = temperature > 0 ? { do_sample: true, temperature } : { do_sample: false };
    await model.generate({
      ...inputs, ...sampling, max_new_tokens: maxTokens, repetition_penalty: 1.0, streamer, stopping_criteria: [stopping],
    });

    const svg = closePartial(text);
    if (!svg) throw new Error("The model wrote no SVG.");
    return {
      svg: crop(svg),
      complete: text.includes("</svg>"),
      stopped: stopping.interrupted,
      tokens,
      seconds: (performance.now() - t0) / 1000,
    };
  };
});
// The window's Stop goes to the worker; the worker's news to the window.
win.onmessage = ({ data }) => { if (data?.stop) worker.send({ stop: true }); };
worker.onmessage = ({ data }) => win.send(data);

print("Redrawing… (the first run downloads the model, about 2.5 GB)");
// No time limit for the answer: the first run and busy pictures take a while.
const result = await worker.request({ png, maxTokens, temperature });
worker.terminate();

// What a model writes is not to be trusted: no scripts, handlers or outside links.
const svg = result.svg
  .replace(/<script\\b[\\s\\S]*?<\\/script>/gi, "")
  .replace(/<foreignObject\\b[\\s\\S]*?<\\/foreignObject>/gi, "")
  .replace(/\\son\\w+\\s*=\\s*("[^"]*"|'[^']*')/gi, "")
  .replace(/\\s(?:xlink:)?href\\s*=\\s*("(?!#)[^"]*"|'(?!#)[^']*')/gi, "");
const drawn = fromSvg(svg);
if (!drawn) throw new Error("Penpot could not read the SVG the model wrote.");
drawn.name = \`\${layer.name} (redrawn)\`;
drawn.resize(layer.width, layer.height);
drawn.x = layer.x + layer.width + 24;
drawn.y = layer.y;
penpot.selection = [drawn];
const summary = \`\${result.tokens} tokens in \${result.seconds.toFixed(0)} s, SVG \${(svg.length / 1024).toFixed(1)} KB\`;
print(summary);
if (!result.complete && !result.stopped) {
  print(\`It stopped at \${maxTokens} tokens: parts may be missing. Raise "Max tokens" for busy pictures\${
    temperature < 0.5 ? ', and for a photo set "Temperature" to 0.5–0.8, so it does not repeat itself' : ""}.\`);
}
win.send({ svg, status: \`Done: \${summary}. It is in Penpot now.\`, done: true });
// The window stays until you close it.
await win;
return drawn;
`;

const compressImage = `// Makes a picture smaller in bytes: the selected layer as WebP or JPEG at
// the quality you set. The output shows both sizes. JPEG has no
// transparency, so transparent parts become white. With "Replace", the
// layer's fill takes the smaller picture.
const format = param("Format", "webp", { choices: ["webp", "jpeg"] });
const quality = param("Quality", 80, { min: 10, max: 100 });
const scale = param("Scale", 1, { min: 0.5, max: 3, step: 0.5 });
const replace = param("Replace", false);
const layer = selection(0);
if (!layer) return "Select an image first.";

const png = await layer.export({ type: "png", scale });
print(\`As PNG: \${png.length.toLocaleString()} bytes\`);
return await editImage(layer, (image, { flatten }) => {
  if (!flatten) return;
  const px = image.data;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3] / 255;
    for (let k = 0; k < 3; k++) px[i + k] = px[i + k] * a + 255 * (1 - a);
    px[i + 3] = 255;
  }
}, { options: { flatten: format === "jpeg" }, format, quality: quality / 100, scale, replace, name: \`\${layer.name} (\${format})\` });
`;

const imagePalette = `// The main colours of the selected picture, found by k-means clustering of
// its pixels, laid out as swatches next to it (the biggest share first).
// "Add to the library" saves them as colours of this file.
const count = param("Colours", 6, { min: 2, max: 12 });
const toLibrary = param("Add to the library", false);
const layer = selection(0);
if (!layer) return "Select an image first.";
const png = await layer.export({ type: "png", scale: 1 });

const worker = createWorker(async w => {
  w.onrequest = async ({ data: { png, count } }) => {
    const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }));
    // A small copy is enough to find the colours.
    const f = Math.min(1, 120 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * f));
    const height = Math.max(1, Math.round(bitmap.height * f));
    const ctx = new OffscreenCanvas(width, height).getContext("2d");
    ctx.drawImage(bitmap, 0, 0, width, height);
    const px = ctx.getImageData(0, 0, width, height).data;
    const points = [];
    for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 128) points.push([px[i], px[i + 1], px[i + 2]]);
    if (points.length === 0) return [];
    const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    // k-means++: start with colours far apart, then settle.
    const centres = [points[Math.floor(points.length / 2)]];
    while (centres.length < Math.min(count, points.length)) {
      let far = points[0], best = -1;
      for (const p of points) {
        const d = Math.min(...centres.map(c => d2(p, c)));
        if (d > best) { best = d; far = p; }
      }
      if (best === 0) break;
      centres.push(far);
    }
    let sizes = [];
    for (let round = 0; round < 12; round++) {
      const sums = centres.map(() => [0, 0, 0, 0]);
      for (const p of points) {
        let k = 0;
        for (let j = 1; j < centres.length; j++) if (d2(p, centres[j]) < d2(p, centres[k])) k = j;
        sums[k][0] += p[0]; sums[k][1] += p[1]; sums[k][2] += p[2]; sums[k][3]++;
      }
      sums.forEach((s, k) => { if (s[3]) centres[k] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
      sizes = sums.map(s => s[3]);
    }
    const hex = c => "#" + c.map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
    return centres
      .map((c, k) => ({ colour: hex(c), share: sizes[k] / points.length }))
      .filter(c => c.share > 0)
      .sort((a, b) => b.share - a.share);
  };
});
const colours = await worker.request({ png, count });
worker.terminate();
if (colours.length === 0) return "The picture has no visible pixels.";

const swatches = colours.map((c, i) => Rectangle({
  name: \`\${c.colour} · \${Math.round(c.share * 100)} %\`,
  x: layer.x + layer.width + 24 + i * 56,
  y: layer.y,
  width: 48,
  height: 48,
  borderRadius: 8,
  fills: [fill(c.colour)],
}));
const group = Group({ name: \`Colours of \${layer.name}\` }, ...swatches);
if (toLibrary) {
  for (const c of colours) {
    const colour = penpot.library.local.createColor();
    colour.name = c.colour;
    colour.path = \`Colours of \${layer.name}\`;
    colour.color = c.colour;
  }
}
penpot.selection = [group];
return colours.map(c => \`\${c.colour} \${Math.round(c.share * 100)} %\`);
`;

const stickerOutline = `// A sticker look: a solid outline around the visible part of the selected
// layer's picture. Best after removing its background.
const width = param("Outline", 8, { min: 1, max: 40 });
const colour = param("Colour", "#ffffff");
const layer = selection(0);
if (!layer) return "Select an image first.";

const scale = 2;
const rgb = [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16));
return await editImage(layer, (image, { radius, rgb }) => {
  const { width, height, data } = image;
  // A bigger picture, so the outline fits around it.
  const W = width + radius * 2;
  const H = height + radius * 2;
  const solid = i => data[i * 4 + 3] > 32;
  const disc = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) if (dx * dx + dy * dy <= radius * radius) disc.push(dy * W + dx);
  }
  // The outline: every visible pixel on an edge, grown by the radius.
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!solid(i)) continue;
      const at = (y + radius) * W + x + radius;
      const edge = x === 0 || y === 0 || x === width - 1 || y === height - 1 ||
        !solid(i - 1) || !solid(i + 1) || !solid(i - width) || !solid(i + width);
      if (edge) for (const d of disc) mask[at + d] = 1;
      else mask[at] = 1;
    }
  }
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    out[i * 4] = rgb[0];
    out[i * 4 + 1] = rgb[1];
    out[i * 4 + 2] = rgb[2];
    out[i * 4 + 3] = 255;
  }
  // The picture on top of it.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4;
      const d = ((y + radius) * W + x + radius) * 4;
      const a = data[s + 3] / 255;
      for (let k = 0; k < 3; k++) out[d + k] = data[s + k] * a + out[d + k] * (1 - a);
      out[d + 3] = Math.max(out[d + 3], data[s + 3]);
    }
  }
  return { data: out, width: W, height: H };
}, { options: { radius: Math.round(width * scale), rgb }, scale, name: \`\${layer.name} (sticker)\` });
`;

// --- batch 3: misc -----------------------------------------------------------------

const gradients = `// Gives the selected layers random two-colour linear gradients, from the
// top left corner to the bottom right.
const layers = selection().filter(s => s.type !== "group");
if (layers.length === 0) return "Select some layers first.";
for (const shape of layers) {
  const h = Math.random() * 360;
  shape.fills = [{
    fillOpacity: 1,
    fillColorGradient: {
      type: "linear", startX: 0, startY: 0, endX: 1, endY: 1, width: 1,
      stops: [
        { color: hsl(h, 80, 60), opacity: 1, offset: 0 },
        { color: hsl((h + 70) % 360, 80, 40), opacity: 1, offset: 1 },
      ],
    },
  }];
}
return \`\${layers.length} gradients\`;
`;

const truchet = `// Truchet tiles: two quarter circles in each square, turned at random, make
// winding lines. Built as SVG and imported as layers.
const N = 12;
const S = 32;
const r = S / 2;
let paths = "";
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    const ax = x * S;
    const ay = y * S;
    paths += Math.random() < 0.5
      ? \`<path d="M\${ax + r} \${ay} A\${r} \${r} 0 0 1 \${ax + S} \${ay + r} M\${ax} \${ay + r} A\${r} \${r} 0 0 0 \${ax + r} \${ay + S}"/>\`
      : \`<path d="M\${ax + r} \${ay} A\${r} \${r} 0 0 0 \${ax} \${ay + r} M\${ax + S} \${ay + r} A\${r} \${r} 0 0 1 \${ax + r} \${ay + S}"/>\`;
  }
}
const svg = \`<svg xmlns="http://www.w3.org/2000/svg" width="\${N * S}" height="\${N * S}">
  <rect width="\${N * S}" height="\${N * S}" fill="#18181a"/>
  <g fill="none" stroke="#7efff5" stroke-width="4" stroke-linecap="round">\${paths}</g></svg>\`;
const pattern = fromSvg(svg);
pattern.name = "Truchet";
const c = viewport.center;
pattern.x = Math.round(c.x - (N * S) / 2);
pattern.y = Math.round(c.y - (N * S) / 2);
penpot.selection = [pattern];
return pattern;
`;

const maze = `// A maze: a depth-first search knocks down walls between cells, and what is
// left is drawn as one SVG path.
const W = 16;
const H = 12;
const S = 24;
const right = range(W * H).map(() => true);   // wall to the right of a cell
const bottom = range(W * H).map(() => true);  // wall below a cell
const visited = new Set([0]);
const stack = [0];
while (stack.length > 0) {
  const cell = stack[stack.length - 1];
  const x = cell % W;
  const y = Math.floor(cell / W);
  const next = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]
    .filter(([nx, ny]) => nx >= 0 && ny >= 0 && nx < W && ny < H && !visited.has(ny * W + nx));
  if (next.length === 0) {
    stack.pop();
    continue;
  }
  const [nx, ny] = next[Math.floor(Math.random() * next.length)];
  if (nx > x) right[cell] = false;
  else if (nx < x) right[cell - 1] = false;
  else if (ny > y) bottom[cell] = false;
  else bottom[cell - W] = false;
  visited.add(ny * W + nx);
  stack.push(ny * W + nx);
}
let d = \`M\${S} 0 H\${W * S} M0 0 V\${H * S}\`;   // a gap at the top left: the way in
for (let i = 0; i < W * H; i++) {
  const x = (i % W) * S;
  const y = Math.floor(i / W) * S;
  if (right[i] && i !== W * H - 1) d += \` M\${x + S} \${y} V\${y + S}\`;   // no wall at the way out
  if (bottom[i]) d += \` M\${x} \${y + S} H\${x + S}\`;
}
const svg = \`<svg xmlns="http://www.w3.org/2000/svg" width="\${W * S}" height="\${H * S}">
  <path d="\${d}" fill="none" stroke="#333333" stroke-width="3" stroke-linecap="square"/></svg>\`;
const shape = fromSvg(svg);
shape.name = "Maze";
const c = viewport.center;
shape.x = Math.round(c.x - (W * S) / 2);
shape.y = Math.round(c.y - (H * S) / 2);
penpot.selection = [shape];
return shape;
`;

const shufflePositions = `// Shuffles the positions of the selected layers among them.
const layers = selection();
if (layers.length < 2) return "Select two or more layers.";
const spots = layers.map(s => ({ x: s.x, y: s.y }));
for (let i = spots.length - 1; i > 0; i--) {
  const j = Math.floor(Math.random() * (i + 1));
  [spots[i], spots[j]] = [spots[j], spots[i]];
}
layers.forEach((s, i) => {
  s.x = spots[i].x;
  s.y = spots[i].y;
});
return layers.map(s => s.name);
`;

const dotGrid = `// A dot grid, e.g. as a background: small circles in rows, made as one SVG
// and imported as layers.
const COLS = 24;
const ROWS = 16;
const GAP = 20;
const dots = range(COLS * ROWS)
  .map(i => \`<circle cx="\${(i % COLS) * GAP + GAP / 2}" cy="\${Math.floor(i / COLS) * GAP + GAP / 2}" r="1.5"/>\`)
  .join("");
const svg = \`<svg xmlns="http://www.w3.org/2000/svg" width="\${COLS * GAP}" height="\${ROWS * GAP}">
  <g fill="#b1b2b5">\${dots}</g></svg>\`;
const grid = fromSvg(svg);
grid.name = "Dot grid";
const c = viewport.center;
grid.x = Math.round(c.x - (COLS * GAP) / 2);
grid.y = Math.round(c.y - (ROWS * GAP) / 2);
penpot.selection = [grid];
return \`\${COLS * ROWS} dots\`;
`;

export const EXAMPLE_GROUPS = ["Introduction", "Penpot", "Basics", "Input", "HTTP", "Images", "Workers", "Misc"] as const;

export const EXAMPLES: Example[] = [
  { id: "example:introduction", name: "Introduction", group: "Introduction", lang: "js", code: introduction },
  { id: "example:create-shapes", name: "Create shapes", group: "Penpot", lang: "js", code: createShapes },
  { id: "example:rename-selection", name: "Rename the selected layers", group: "Penpot", lang: "js", code: renameSelection },
  { id: "example:hide-boards", name: "Hide boards from view mode", group: "Penpot", lang: "js", code: hideBoards },
  { id: "example:list-boards", name: "List boards view mode shows", group: "Penpot", lang: "js", code: listBoards },
  { id: "example:missing-mains", name: "Find copies without a main component", group: "Penpot", lang: "js", code: missingMains },
  { id: "example:select-images", name: "Select all images", group: "Penpot", lang: "js", code: selectImages },
  { id: "example:zoom", name: "Zoom to the selection", group: "Penpot", lang: "js", code: zoomToSelection },
  { id: "example:trim-text", name: "Tidy up text layers", group: "Penpot", lang: "js", code: trimText },
  { id: "example:structure", name: "Show how layers are built", group: "Penpot", lang: "js", code: structure },
  { id: "example:tokens", name: "List the design tokens", group: "Penpot", lang: "js", code: tokens },
  { id: "example:count-by-type", name: "Count layers by type (TypeScript)", group: "Penpot", lang: "ts", code: countByType },
  { id: "example:make-component", name: "Make a component from the selection", group: "Penpot", lang: "js", code: makeComponent },
  { id: "example:align", name: "Align and distribute the selection", group: "Penpot", lang: "js", code: alignDistribute },
  { id: "example:swap-colour", name: "Swap a colour on the page", group: "Penpot", lang: "js", code: swapColour },
  { id: "example:fonts", name: "Fonts used on this page", group: "Penpot", lang: "js", code: fontsUsed },
  { id: "example:font-replace", name: "Replace a font in the whole file", group: "Penpot", lang: "js", code: fontReplace },
  { id: "example:flex", name: "Flex layout for the selected boards", group: "Penpot", lang: "js", code: flexLayout },
  { id: "example:export-preview", name: "Export preview of the selection", group: "Penpot", lang: "js", code: exportPreview },
  { id: "example:remove-hidden", name: "Delete hidden layers", group: "Penpot", lang: "js", code: removeHidden },
  { id: "example:show-unlock", name: "Show and unlock everything", group: "Penpot", lang: "js", code: showUnlock },
  { id: "example:remove-empty", name: "Remove empty boards and groups", group: "Penpot", lang: "js", code: removeEmpty },
  { id: "example:round-pixels", name: "Round to whole pixels", group: "Penpot", lang: "js", code: roundPixels },
  { id: "example:save-colours", name: "Save the page's colours to the library", group: "Penpot", lang: "js", code: saveColours },
  { id: "example:duplicate-grid", name: "Repeat a layer in a grid", group: "Penpot", lang: "js", code: duplicateGrid },
  { id: "example:watch-selection", name: "Watch the selection (live)", group: "Penpot", lang: "js", code: watchSelection },
  { id: "example:sync-icons", name: "Sync icon components with SVG files", group: "Penpot", lang: "js", code: syncIcons },
  { id: "example:excalidraw", name: "Excalidraw drawing or library into Penpot", group: "Penpot", lang: "js", code: excalidraw },
  { id: "example:html-import", name: "HTML and CSS into layers", group: "Penpot", lang: "js", code: htmlImport },
  { id: "example:markdown-import", name: "Markdown into text layers", group: "Penpot", lang: "js", code: markdownImport },
  { id: "example:file-overview", name: "File overview: versions, libraries, people", group: "Penpot", lang: "js", code: fileOverview },
  { id: "example:save-version", name: "Save a version of the file", group: "Penpot", lang: "js", code: saveVersion },
  { id: "example:open-file", name: "Find and open a file in all your teams", group: "Penpot", lang: "js", code: openFile },
  { id: "example:every-file", name: "Do something in every file of a project", group: "Penpot", lang: "js", code: everyFile },
  { id: "example:search-files", name: "Search every file of a project", group: "Penpot", lang: "js", code: searchFiles },
  { id: "example:project-template", name: "A new project from an outline (files, pages, a library)", group: "Penpot", lang: "js", code: projectTemplate },
  { id: "example:project-report", name: "A report on a team's projects and files", group: "Penpot", lang: "js", code: projectReport },
  { id: "example:replace-in-files", name: "Replace a text or colour in every file of a project", group: "Penpot", lang: "js", code: replaceInFiles },
  { id: "example:connect-library", name: "Connect a library to every file of a project", group: "Penpot", lang: "js", code: connectLibrary },
  { id: "example:release-snapshot", name: "Keep a project as it is: versions or a copy", group: "Penpot", lang: "js", code: releaseSnapshot },
  { id: "example:trash", name: "Deleted files and projects: bring them back", group: "Penpot", lang: "js", code: trashRestore },
  { id: "example:list-comments", name: "List the comments on this page", group: "Penpot", lang: "js", code: listComments },
  { id: "example:comment-selection", name: "Comment on the selected layers", group: "Penpot", lang: "js", code: commentSelection },
  { id: "example:comment-report", name: "Comment report with pictures (Markdown, HTML)", group: "Penpot", lang: "js", code: commentReport },
  { id: "example:design-check", name: "Check the design: colours, tokens, grid, text styles, names", group: "Penpot", lang: "js", code: designCheck },
  { id: "example:components-usage", name: "Where components are used, and swap them", group: "Penpot", lang: "js", code: componentsUsage },
  { id: "example:variant-matrix", name: "Variants for every combination (size × state …)", group: "Penpot", lang: "js", code: variantMatrix },
  { id: "example:csv-merge", name: "Fill a template from a CSV table", group: "Penpot", lang: "js", code: csvMerge },
  { id: "example:wireframe-swap", name: "Turn a wireframe into library components", group: "Penpot", lang: "js", code: wireframeSwap },
  { id: "example:prototype-check", name: "Check the prototype: links that go nowhere", group: "Penpot", lang: "js", code: prototypeCheck },
  { id: "example:flow-map", name: "Flow map of the prototype, on a page of its own", group: "Penpot", lang: "js", code: flowMap },
  { id: "example:outline-boards", name: "Screens from an outline, with prototype links", group: "Penpot", lang: "js", code: outlineBoards },
  { id: "example:a11y-check", name: "Check accessibility: contrast, target and text size", group: "Penpot", lang: "js", code: a11yCheck },
  { id: "example:tokens-export", name: "Export design tokens (CSS, SCSS, Tailwind, JSON)", group: "Penpot", lang: "js", code: tokensExport },
  { id: "example:tokens-import", name: "Import design tokens (DTCG, Tokens Studio, CSS)", group: "Penpot", lang: "js", code: tokensImport },
  { id: "example:board-to-code", name: "Board to code: HTML, CSS, React, with a preview", group: "Penpot", lang: "js", code: boardToCode },
  { id: "example:design-md", name: "DESIGN.md: the design system as a Markdown spec", group: "Penpot", lang: "js", code: designMd },
  { id: "example:tokens-infer", name: "Make tokens from the colours, radii and spacing in use", group: "Penpot", lang: "js", code: tokensInfer },
  { id: "example:colour-scale", name: "Colour scale 50–950 from one colour (OKLCH)", group: "Penpot", lang: "js", code: colourScale },
  { id: "example:typography-infer", name: "Make typographies from the text styles in use", group: "Penpot", lang: "js", code: typographyInfer },
  { id: "example:type-scale", name: "A type scale: typographies and tokens", group: "Penpot", lang: "js", code: typeScale },
  { id: "example:font-pairs", name: "Try font pairs and apply one", group: "Penpot", lang: "js", code: fontPairs },
  { id: "example:library-cleanup", name: "Library: what nothing uses, and remove it", group: "Penpot", lang: "js", code: libraryCleanup },
  { id: "example:layer-cleanup", name: "Clean up layers: single groups, empty, unseen", group: "Penpot", lang: "js", code: layerCleanup },
  { id: "example:colour-replace", name: "Replace colours everywhere, or link them to the library", group: "Penpot", lang: "js", code: colourReplace },
  { id: "example:paste-style", name: "Give layers the style of another", group: "Penpot", lang: "js", code: pasteStyle },
  { id: "example:style-guide", name: "Style guide board from the library and tokens", group: "Penpot", lang: "js", code: styleGuide },
  { id: "example:responsive-preview", name: "Responsive preview: a board at several widths", group: "Penpot", lang: "js", code: responsivePreview },
  { id: "example:safe-areas", name: "Safe areas: status bar, notch, home indicator", group: "Penpot", lang: "js", code: safeAreas },
  { id: "example:dark-mode", name: "Dark mode copy of a board", group: "Penpot", lang: "js", code: darkMode },
  { id: "example:theme-previews", name: "A board in every token theme, side by side", group: "Penpot", lang: "js", code: themePreviews },
  { id: "example:handoff-spec", name: "Annotate a board for handoff: sizes, distances, styles", group: "Penpot", lang: "js", code: handoffSpec },
  { id: "example:contents-board", name: "Contents board: every board as a linked picture", group: "Penpot", lang: "js", code: contentsBoard },
  { id: "example:toc-markdown", name: "Contents as Markdown, with links", group: "Penpot", lang: "js", code: tocMarkdown },
  { id: "example:visual-diff", name: "Compare two layers pixel by pixel", group: "Penpot", lang: "js", code: visualDiff },
  { id: "example:timers", name: "Timers and Stop", group: "Basics", lang: "js", code: timers },
  { id: "example:storage", name: "Keep values between runs", group: "Basics", lang: "js", code: storageExample },
  { id: "example:console", name: "The console", group: "Basics", lang: "js", code: consoleExample },
  { id: "example:runaway", name: "A loop that never ends", group: "Basics", lang: "js", code: runaway },
  { id: "example:shapes", name: "Shapes in one call", group: "Basics", lang: "js", code: shapesInOneCall },
  { id: "example:find-visit", name: "find, visit and type checks", group: "Basics", lang: "js", code: findAndVisit },
  { id: "example:animate", name: "Animate with easing", group: "Basics", lang: "js", code: animateEasing },
  { id: "example:data", name: "Data helpers", group: "Basics", lang: "js", code: dataHelpers },
  { id: "example:timeouts", name: "Timeouts and cancelling", group: "Basics", lang: "js", code: timeouts },
  { id: "example:errors", name: "Errors and assert", group: "Basics", lang: "js", code: errorsAssert },
  { id: "example:promise-all", name: "Several things at once (Promise.all)", group: "Basics", lang: "js", code: promiseAll },
  { id: "example:intl", name: "Numbers and dates for people (Intl)", group: "Basics", lang: "js", code: intlFormat },
  { id: "example:regex", name: "Regular expressions on names", group: "Basics", lang: "js", code: regexNames },
  { id: "example:ts-types", name: "TypeScript types", group: "Basics", lang: "ts", code: tsTypes },
  { id: "example:generators", name: "Generators", group: "Basics", lang: "js", code: generators },
  { id: "example:dialogs", name: "Ask: confirm and prompt", group: "Input", lang: "js", code: dialogs },
  { id: "example:slider-scale", name: "Scale with a slider", group: "Input", lang: "js", code: sliderScale },
  { id: "example:two-sliders", name: "Two sliders at once", group: "Input", lang: "js", code: twoSliders },
  { id: "example:pick-list", name: "Pick from a list", group: "Input", lang: "js", code: pickFromList },
  { id: "example:form-window", name: "A form in a window", group: "Input", lang: "js", code: formWindow },
  { id: "example:ask-valid", name: "Ask until the answer fits", group: "Input", lang: "js", code: askUntilValid },
  { id: "example:slider-pattern", name: "A slider that rebuilds a pattern", group: "Input", lang: "js", code: sliderPattern },
  { id: "example:buttons-window", name: "Buttons in a window", group: "Input", lang: "js", code: buttonsWindow },
  { id: "example:param-settings", name: "Settings with param()", group: "Input", lang: "js", code: paramSettings },
  { id: "example:fetch", name: "Fetch JSON", group: "HTTP", lang: "js", code: fetchExample },
  { id: "example:send-json", name: "Send JSON (POST)", group: "HTTP", lang: "js", code: sendJson },
  { id: "example:web-images", name: "Images from the web", group: "HTTP", lang: "js", code: webImages },
  { id: "example:people-cards", name: "Cards from JSON data", group: "HTTP", lang: "js", code: peopleCards },
  { id: "example:weather", name: "Live weather into a text layer", group: "HTTP", lang: "js", code: weather },
  { id: "example:releases", name: "Penpot releases from GitHub", group: "HTTP", lang: "js", code: releases },
  { id: "example:fetch-two-ways", name: "fetch or fetchJson", group: "HTTP", lang: "js", code: fetchTwoWays },
  { id: "example:iconify", name: "Icons from Iconify", group: "HTTP", lang: "js", code: iconify },
  { id: "example:avatars", name: "Avatars into the selection (DiceBear)", group: "HTTP", lang: "js", code: avatars },
  { id: "example:wikipedia", name: "A Wikipedia summary as text", group: "HTTP", lang: "js", code: wikipedia },
  { id: "example:photos", name: "Photos into the selection", group: "HTTP", lang: "js", code: photosIntoSelection },
  { id: "example:token-api", name: "An API with your own token (GitHub)", group: "HTTP", lang: "js", code: tokenApi },
  { id: "example:remove-background", name: "Remove the background with AI (in the browser)", group: "Images", lang: "js", code: removeBackgroundAi },
  { id: "example:depth-blur", name: "Blur the background by depth (AI, in the browser)", group: "Images", lang: "js", code: depthBlur },
  { id: "example:ocr-text", name: "Text from a picture into text layers (OCR)", group: "Images", lang: "js", code: ocrText },
  { id: "example:remove-plain-background", name: "Remove a plain background (no download)", group: "Images", lang: "js", code: removePlainBackground },
  { id: "example:adjust-image", name: "Brightness, contrast, saturation", group: "Images", lang: "js", code: adjustImage },
  { id: "example:image-filters", name: "Filters: duotone, sepia, invert, posterize", group: "Images", lang: "js", code: imageFilters },
  { id: "example:image-effects", name: "Halftone, dithering, ASCII art", group: "Images", lang: "js", code: imageEffects },
  { id: "example:blur-sharpen", name: "Blur, sharpen or pixelate", group: "Images", lang: "js", code: blurSharpen },
  { id: "example:trim-image", name: "Trim transparent edges", group: "Images", lang: "js", code: trimImage },
  { id: "example:export-layers", name: "Export the selection or boards (PNG, JPEG, WebP, SVG, PDF)", group: "Images", lang: "js", code: exportLayers },
  { id: "example:svgo", name: "Optimise an SVG (all SVGO settings)", group: "Images", lang: "js", code: svgoWindow },
  { id: "example:glyph-template", name: "Glyph template: boards to draw a font in", group: "Images", lang: "js", code: glyphTemplate },
  { id: "example:icon-grid", name: "Icon boards on keylines", group: "Images", lang: "js", code: iconGrid },
  { id: "example:font-from-boards", name: "Make a font from boards (OTF, icons or letters)", group: "Images", lang: "js", code: fontFromBoards },
  { id: "example:font-to-boards", name: "Font to boards: a board per glyph, to edit", group: "Images", lang: "js", code: fontToBoards },
  { id: "example:icons-export", name: "Export icons for code: SVGs, a sprite, React components", group: "Images", lang: "js", code: iconsExport },
  { id: "example:app-icons", name: "App icons and favicons from a board", group: "Images", lang: "js", code: appIcons },
  { id: "example:device-mockup", name: "A board in a phone or browser, as a picture", group: "Images", lang: "js", code: deviceMockup },
  { id: "example:isometric", name: "Boards in a three-quarter view, as a picture", group: "Images", lang: "js", code: isometric },
  { id: "example:backgrounds", name: "Backgrounds: mesh gradient, aurora, grain, grids", group: "Images", lang: "js", code: backgrounds },
  { id: "example:vectorize", name: "Vectorize an image (openvector)", group: "Images", lang: "js", code: vectorizeImage },
  { id: "example:redraw-svg", name: "Redraw as SVG with AI (Unlimited-SVG)", group: "Images", lang: "js", code: redrawSvg },
  { id: "example:compress-image", name: "Compress a picture (WebP, JPEG)", group: "Images", lang: "js", code: compressImage },
  { id: "example:image-palette", name: "Colour palette from a picture", group: "Images", lang: "js", code: imagePalette },
  { id: "example:sticker-outline", name: "Sticker outline", group: "Images", lang: "js", code: stickerOutline },
  { id: "example:colour-vision", name: "Colour blindness: see the design as others do", group: "Images", lang: "js", code: colourVision },
  { id: "example:images-shrink", name: "Pictures stored larger than shown: make them smaller", group: "Images", lang: "js", code: imagesShrink },
  { id: "example:worker-basics", name: "Worker basics", group: "Workers", lang: "js", code: workerBasics },
  { id: "example:worker-library", name: "npm libraries in a worker", group: "Workers", lang: "js", code: workerLibrary },
  { id: "example:d3-chart", name: "Colour chart with D3 (SVG)", group: "Workers", lang: "js", code: d3Chart },
  { id: "example:find-window", name: "A window to find layers", group: "Workers", lang: "js", code: findWindow },
  { id: "example:qr-code", name: "QR code (qrcode-generator)", group: "Workers", lang: "js", code: qrCode },
  { id: "example:grayscale", name: "Greyscale copy of a layer (OffscreenCanvas)", group: "Workers", lang: "js", code: grayscale },
  { id: "example:mandelbrot", name: "Mandelbrot picture", group: "Workers", lang: "js", code: mandelbrot },
  { id: "example:voronoi", name: "Voronoi cells (d3-delaunay)", group: "Workers", lang: "js", code: voronoi },
  { id: "example:fuzzy-find", name: "Fuzzy find layers (Fuse.js)", group: "Workers", lang: "js", code: fuzzyFind },

  { id: "example:scatter", name: "Poisson-disc scatter", group: "Misc", lang: "js", code: scatter },
  { id: "example:sunflower", name: "Sunflower spiral", group: "Misc", lang: "js", code: sunflower },
  { id: "example:text-on-circle", name: "Text on a circle", group: "Misc", lang: "js", code: textOnCircle },
  { id: "example:shape-generator", name: "Shapes: squircle, blob, wave, star", group: "Misc", lang: "js", code: shapeGenerator },
  { id: "example:arrange-grid", name: "Arrange the selection in a grid", group: "Misc", lang: "js", code: arrangeGrid },
  { id: "example:random-colours", name: "Random colours", group: "Misc", lang: "js", code: randomColours },
  { id: "example:sort-layers", name: "Sort layers by name", group: "Misc", lang: "js", code: sortLayers },
  { id: "example:find-replace", name: "Find and replace in text layers", group: "Misc", lang: "js", code: findReplace },
  { id: "example:contrast", name: "Check text contrast (WCAG)", group: "Misc", lang: "js", code: contrastCheck },
  { id: "example:pseudo-translate", name: "Pseudo-translate texts (test longer languages)", group: "Misc", lang: "js", code: pseudoTranslate },
  { id: "example:translate-texts", name: "Translations: export the texts, import them back", group: "Misc", lang: "js", code: translateTexts },
  { id: "example:translate-local", name: "Translate texts in the browser (AI, offline)", group: "Misc", lang: "js", code: translateLocal },
  { id: "example:spell-check", name: "Check the spelling (English, German)", group: "Misc", lang: "js", code: spellCheck },
  { id: "example:chart-from-table", name: "Chart from a table: bars, lines, donut", group: "Misc", lang: "js", code: chartFromTable },
  { id: "example:sticky-notes", name: "Sticky notes from a list", group: "Misc", lang: "js", code: stickyNotes },
  { id: "example:calendar", name: "Calendar: a month or a year", group: "Misc", lang: "js", code: calendar },
  { id: "example:placeholder", name: "Lorem ipsum generator", group: "Misc", lang: "js", code: placeholder },
  { id: "example:gradients", name: "Random gradients", group: "Misc", lang: "js", code: gradients },
  { id: "example:truchet", name: "Truchet tiles", group: "Misc", lang: "js", code: truchet },
  { id: "example:maze", name: "A maze", group: "Misc", lang: "js", code: maze },
  { id: "example:shuffle", name: "Shuffle positions", group: "Misc", lang: "js", code: shufflePositions },
  { id: "example:dot-grid", name: "Dot grid", group: "Misc", lang: "js", code: dotGrid },
];
