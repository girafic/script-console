/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// outlineText(svg): the <text> of an SVG that Penpot exported, as paths,
// so it looks the same where its fonts can't load. Penpot's SVG names the
// fonts in @font-face rules; a worker fetches them and draws each glyph
// with fontkit (MIT, from jsDelivr). Each <text> keeps Penpot's measured
// width (textLength, lengthAdjust="spacingAndGlyphs"), as a browser would.

export interface FontFace {
  family: string;
  weight: number;
  style: string;
  url: string;
  /** [from, to] code points; none means all. */
  ranges: [number, number][];
}

export interface TextRun {
  /** Where in the SVG: the whole <text …>…</text>. */
  start: number;
  end: number;
  attrs: Record<string, string>;
  style: Record<string, string>;
  text: string;
}

export interface OutlineResult {
  svg: string;
  /** <text> elements now paths. */
  converted: number;
  /** Fonts that could not be loaded or had no rule; their text stays text. */
  missing: string[];
}

/** The @font-face rules of a CSS text. */
export function parseFontFaces(css: string): FontFace[] {
  const faces: FontFace[] = [];
  for (const block of css.match(/@font-face\s*\{[^}]*\}/g) ?? []) {
    const get = (name: string) => block.match(new RegExp(`${name}\\s*:\\s*([^;}]+)`, "i"))?.[1].trim() ?? "";
    const url = get("src").match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/)?.[1];
    if (!url) continue;
    const ranges: [number, number][] = [];
    for (const part of get("unicode-range").split(",")) {
      const m = part.trim().match(/^U\+([0-9a-f?]+)(?:-([0-9a-f]+))?$/i);
      if (!m) continue;
      if (m[1].includes("?")) {
        ranges.push([parseInt(m[1].replace(/\?/g, "0"), 16), parseInt(m[1].replace(/\?/g, "f"), 16)]);
      } else {
        const from = parseInt(m[1], 16);
        ranges.push([from, m[2] ? parseInt(m[2], 16) : from]);
      }
    }
    const weight = get("font-weight").toLowerCase();
    faces.push({
      family: get("font-family").replace(/^['"]|['"]$/g, ""),
      weight: weight === "bold" ? 700 : Number(weight) || 400,
      style: get("font-style").toLowerCase() || "normal",
      url,
      ranges,
    });
  }
  return faces;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** XML text with its entities resolved. */
export function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : all;
    }
    return ENTITIES[code.toLowerCase()] ?? all;
  });
}

/** A style attribute as an object: "fill: red; font-size: 12px" → { fill: "red", "font-size": "12px" }. */
export function parseStyle(style: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of style.split(";")) {
    const i = part.indexOf(":");
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  return out;
}

/** Every <text> of an SVG with its attributes, style and characters. Tspans count as plain text. */
export function findTexts(svg: string): TextRun[] {
  const runs: TextRun[] = [];
  for (const m of svg.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)) {
    const attrs: Record<string, string> = {};
    for (const a of m[1].matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) attrs[a[1]] = decodeXml(a[2]);
    runs.push({
      start: m.index ?? 0,
      end: (m.index ?? 0) + m[0].length,
      attrs,
      style: parseStyle(attrs.style ?? ""),
      text: decodeXml(m[2].replace(/<[^>]*>/g, "")),
    });
  }
  return runs;
}

/** The rule for a font: the same family and style, the nearest weight, and a range with the character. */
export function pickFace(faces: FontFace[], family: string, weight: number, style: string, codePoint: number): FontFace | null {
  const name = family.toLowerCase();
  const fits = faces.filter(
    (f) =>
      f.family.toLowerCase() === name &&
      (f.ranges.length === 0 || f.ranges.some(([a, b]) => codePoint >= a && codePoint <= b)),
  );
  if (fits.length === 0) return null;
  const italic = style === "italic" || style === "oblique";
  const styled = fits.filter((f) => (f.style !== "normal") === italic);
  const pool = styled.length > 0 ? styled : fits;
  return pool.reduce((best, f) => (Math.abs(f.weight - weight) < Math.abs(best.weight - weight) ? f : best));
}

/** UTF-8 bytes as text (the plugin sandbox has no TextDecoder). */
export function fromUtf8(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i];
    const n = b < 0x80 ? 1 : b < 0xe0 ? 2 : b < 0xf0 ? 3 : 4;
    let c = n === 1 ? b : b & (0xff >> (n + 1));
    for (let k = 1; k < n; k++) c = (c << 6) | (bytes[i + k] & 63);
    out += String.fromCodePoint(c);
    i += n;
  }
  return out;
}

/** The family a font-family value names first: `"Work Sans", sans-serif` → `Work Sans`. */
export function firstFamily(value: string): string {
  return (value.split(",")[0] ?? "").trim().replace(/^['"]|['"]$/g, "");
}

// The worker: each text comes as pieces of characters with the font file
// they come from (and copies of it elsewhere); it loads the fonts, draws
// the glyphs with fontkit and sends back a path.
const WORKER = `async w => {
  const fontkit = await w.import("fontkit@3.0.0");
  const fonts = new Map();
  const font = (url) => {
    if (!fonts.has(url)) {
      fonts.set(url, fetch(url)
        .then((res) => { if (!res.ok) throw new Error("HTTP " + res.status); return res.arrayBuffer(); })
        .then((data) => fontkit.create(new Uint8Array(data)))
        .catch(() => null));
    }
    return fonts.get(url);
  };
  // The font file, else the copies elsewhere (all of them: each may hold
  // other characters, like the subsets of a Google font).
  const group = async (piece) => {
    const main = await font(piece.url);
    if (main) return { fs: [main], metrics: null };
    return { fs: (await Promise.all(piece.fallback.map(font))).filter(Boolean), metrics: piece.metrics };
  };
  const n = (v) => Math.round(v * 100) / 100;
  w.onrequest = async ({ data: { runs } }) => {
    const out = [];
    for (const run of runs) {
      if (!run) { out.push(null); continue; }
      const glyphs = [];
      let pen = 0;
      let first = null;
      let metrics = undefined;
      let failed = false;
      for (const piece of run.pieces) {
        const { fs, metrics: m } = await group(piece);
        if (fs.length === 0) { failed = true; break; }
        if (metrics === undefined) metrics = m;
        // Characters in stretches that one of the fonts has glyphs for.
        const parts = [];
        for (const ch of piece.text) {
          const f = fs.find((x) => x.hasGlyphForCodePoint(ch.codePointAt(0))) || fs[0];
          const last = parts[parts.length - 1];
          if (last && last.f === f) last.text += ch;
          else parts.push({ f, text: ch });
        }
        for (const { f, text } of parts) {
          first = first || f;
          const scale = run.size / f.unitsPerEm;
          const layout = f.layout(text, undefined, undefined, undefined, run.rtl ? "rtl" : undefined);
          layout.glyphs.forEach((g, i) => {
            const p = layout.positions[i];
            glyphs.push({ g, scale, x: pen + p.xOffset * scale, y: p.yOffset * scale });
            pen += p.xAdvance * scale + run.spacing;
          });
        }
      }
      if (failed || !first) { out.push(null); continue; }
      // lengthAdjust="spacingAndGlyphs": the run, glyphs too, is stretched to textLength.
      const sx = run.length > 0 && pen > 0 ? run.length / pen : 1;
      // In px: the font's own vertical metrics, or the original's for a copy.
      const em = run.size / first.unitsPerEm;
      const m = metrics
        ? { ascent: metrics.ascent * run.size, descent: metrics.descent * run.size,
            underlinePosition: metrics.underlinePosition * run.size, underlineThickness: metrics.underlineThickness * run.size }
        : { ascent: first.ascent * em, descent: first.descent * em,
            underlinePosition: first.underlinePosition * em, underlineThickness: first.underlineThickness * em };
      const baseline =
        run.baseline === "ideographic" ? run.y + m.descent
        : run.baseline === "hanging" ? run.y + m.ascent
        : run.baseline === "middle" ? run.y + (m.ascent + m.descent) / 2
        : run.y;
      let d = glyphs
        .map(({ g, scale, x, y }) => g.path.scale(scale * sx, -scale).translate(run.x + x * sx, baseline - y).toSVG())
        .join("");
      // Underline and line-through as thin bars.
      const bar = (top, height) => {
        const a = n(run.x), b = n(run.x + pen * sx);
        return "M" + a + " " + n(top) + "H" + b + "V" + n(top + height) + "H" + a + "Z";
      };
      // As Chrome draws "underline": a tenth of the font size thick, just
      // below the baseline with a gap of at least a pixel.
      const thick = Math.max(run.size / 10, 1);
      if (run.underline) d += bar(baseline + Math.max(1, Math.ceil(thick / 2)), thick);
      if (run.strike) d += bar(baseline - ((first.xHeight || first.ascent / 2) * em) / 2 - thick / 2, thick);
      out.push(d);
    }
    return out;
  };
}`;

/** What the worker needs for one text: pieces of it with their font file, size and place. */
/** Vertical metrics in em, for a copy whose own differ from the original's. */
export interface Metrics {
  ascent: number;
  descent: number;
  underlinePosition: number;
  underlineThickness: number;
}

interface WorkerRun {
  pieces: { url: string; text: string; fallback: string[]; metrics: Metrics | null }[];
  size: number;
  spacing: number;
  x: number;
  y: number;
  length: number;
  baseline: "ideographic" | "hanging" | "middle" | "alphabetic";
  underline: boolean;
  strike: boolean;
  rtl: boolean;
}

const SOURCE_SANS = "https://cdn.jsdelivr.net/npm/@fontsource/source-sans-pro@5.3.0/files/source-sans-pro";
const SOURCE_SANS_SUBSETS = ["latin", "latin-ext", "vietnamese", "greek", "greek-ext", "cyrillic", "cyrillic-ext"];

/**
 * Where else a font file is: Penpot serves its own font (Source Sans Pro)
 * without CORS, so the plugin window takes the same font from @fontsource
 * (OFL) on jsDelivr; Google fonts come through Penpot's proxy, else straight
 * from Google.
 */
export function fallbackUrls(face: FontFace): string[] {
  if (/source\s*sans\s*pro|sourcesanspro/i.test(face.family) || /\/fonts\/sourcesanspro/i.test(face.url)) {
    const weight = [200, 300, 400, 600, 700, 900].reduce((a, b) => (Math.abs(b - face.weight) < Math.abs(a - face.weight) ? b : a));
    const style = face.style === "normal" ? "normal" : "italic";
    return SOURCE_SANS_SUBSETS.map((subset) => `${SOURCE_SANS}-${subset}-${weight}-${style}.woff`);
  }
  const google = face.url.match(/\/internal\/gfonts\/font\/(.+)$/);
  return google ? [`https://fonts.gstatic.com/s/${google[1]}`] : [];
}

const isSourceSans = (face: FontFace) =>
  /source\s*sans\s*pro|sourcesanspro/i.test(face.family) || /\/fonts\/sourcesanspro/i.test(face.url);

/**
 * Penpot's Source Sans Pro (1.050) sits lower on its line than the newer
 * copy from @fontsource (2.045), though the widths are the same: with the
 * copy, the text keeps the original's vertical metrics.
 */
export function fallbackMetrics(face: FontFace): Metrics | null {
  return isSourceSans(face)
    ? { ascent: 1950 / 2048, descent: -702 / 2048, underlinePosition: -664 / 2048, underlineThickness: 102 / 2048 }
    : null;
}

/** A text ready for the worker, or null when a character has no font rule. */
export function prepareRun(t: TextRun, faces: FontFace[]): WorkerRun | null {
  const s = t.style;
  const family = firstFamily(s["font-family"] ?? t.attrs["font-family"] ?? "");
  const weightText = (s["font-weight"] ?? t.attrs["font-weight"] ?? "400").toLowerCase();
  const weight = weightText === "bold" ? 700 : Number(weightText) || 400;
  const fontStyle = (s["font-style"] ?? t.attrs["font-style"] ?? "normal").toLowerCase();
  let text = t.text;
  const transform = s["text-transform"];
  if (transform === "uppercase") text = text.toUpperCase();
  else if (transform === "lowercase") text = text.toLowerCase();
  else if (transform === "capitalize") text = text.replace(/(^|\s)(\S)/g, (_, a: string, b: string) => a + b.toUpperCase());
  const pieces: WorkerRun["pieces"] = [];
  for (const ch of text) {
    const face = pickFace(faces, family, weight, fontStyle, ch.codePointAt(0) ?? 0);
    if (!face) return null;
    const last = pieces[pieces.length - 1];
    if (last && last.url === face.url) last.text += ch;
    else pieces.push({ url: face.url, text: ch, fallback: fallbackUrls(face), metrics: fallbackMetrics(face) });
  }
  if (pieces.length === 0) return null;
  const base = t.attrs["dominant-baseline"] ?? s["dominant-baseline"] ?? "";
  const decoration = s["text-decoration"] ?? s["text-decoration-line"] ?? t.attrs["text-decoration"] ?? "";
  return {
    pieces,
    size: parseFloat(s["font-size"] ?? t.attrs["font-size"] ?? "16") || 16,
    spacing: parseFloat(s["letter-spacing"] ?? "") || 0,
    x: parseFloat(t.attrs.x ?? "0") || 0,
    y: parseFloat(t.attrs.y ?? "0") || 0,
    length: parseFloat(t.attrs.textLength ?? "") || 0,
    baseline: /ideographic|text-after-edge/.test(base)
      ? "ideographic"
      : /hanging|text-before-edge/.test(base)
        ? "hanging"
        : /middle|central/.test(base)
          ? "middle"
          : "alphabetic",
    underline: /underline/.test(decoration),
    strike: /line-through/.test(decoration),
    rtl: (s.direction ?? t.attrs.direction) === "rtl",
  };
}

interface WorkerHandle {
  request(data: unknown): Promise<unknown>;
  terminate(): unknown;
}

const PATH_STYLE = /^(fill|stroke|opacity|paint-order|mix-blend-mode|filter|clip-path|mask|visibility)/;

export async function outlineText(createWorker: (source: string) => WorkerHandle, input: unknown): Promise<OutlineResult> {
  const svg =
    typeof input === "string"
      ? input
      : ArrayBuffer.isView(input)
        ? fromUtf8(new Uint8Array(input.buffer, input.byteOffset, input.byteLength))
        : null;
  if (svg === null) throw new Error("outlineText(svg): pass the SVG as text or bytes, e.g. from layer.export({ type: \"svg\" }).");
  const texts = findTexts(svg);
  if (texts.length === 0) return { svg, converted: 0, missing: [] };
  const css = (svg.match(/<style\b[^>]*>([\s\S]*?)<\/style>/g) ?? []).join("\n");
  const faces = parseFontFaces(css);
  const runs = texts.map((t) => prepareRun(t, faces));
  const worker = createWorker(WORKER);
  let paths: (string | null)[];
  try {
    paths = (await worker.request({ runs })) as (string | null)[];
  } finally {
    worker.terminate();
  }
  const missing = new Set<string>();
  let converted = 0;
  let result = "";
  let at = 0;
  texts.forEach((t, i) => {
    result += svg.slice(at, t.start);
    at = t.end;
    const d = paths[i];
    if (!d) {
      missing.add(firstFamily(t.style["font-family"] ?? t.attrs["font-family"] ?? "") || "(no font)");
      result += svg.slice(t.start, t.end);
      return;
    }
    converted++;
    const style = Object.entries(t.style)
      .filter(([k]) => PATH_STYLE.test(k))
      .map(([k, v]) => `${k}: ${v};`)
      .join(" ");
    const keep = ["transform", "fill", "fill-opacity", "stroke", "stroke-width", "opacity", "class"]
      .filter((k) => t.attrs[k] !== undefined)
      .map((k) => ` ${k}="${t.attrs[k].replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`)
      .join("");
    const label = t.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    result += `<path d="${d}"${keep}${style ? ` style="${style.replace(/"/g, "&quot;")}"` : ""} aria-label="${label}"/>`;
  });
  result += svg.slice(at);
  // With no text left, the font rules have nothing to do.
  if (missing.size === 0) result = result.replace(/@font-face\s*\{[^}]*\}\s*/g, "");
  return { svg: result, converted, missing: [...missing] };
}
