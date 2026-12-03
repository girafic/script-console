import { describe, expect, test } from "bun:test";
import { decodeXml, fallbackUrls, findTexts, firstFamily, fromUtf8, parseFontFaces, parseStyle, pickFace, prepareRun } from "./outline";

const css = `/* latin-ext */
@font-face {
  font-family: 'Work Sans';
  font-style: normal;
  font-weight: 700;
  src: url(https://x.test/ws-700-ext.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+1E00-1E9F;
}
/* latin */
@font-face {
  font-family: 'Work Sans';
  font-style: normal;
  font-weight: 700;
  src: url(https://x.test/ws-700.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+20??;
}
@font-face { font-family: "Work Sans"; font-style: italic; font-weight: 400; src: url("https://x.test/ws-400i.woff2"); }
@font-face { font-family: Custom; src: url(/assets/custom.ttf); }`;

describe("outline text: reading Penpot's SVG", () => {
  test("@font-face rules: family, weight, style, file and ranges", () => {
    const faces = parseFontFaces(css);
    expect(faces.map((f) => [f.family, f.weight, f.style, f.url])).toEqual([
      ["Work Sans", 700, "normal", "https://x.test/ws-700-ext.woff2"],
      ["Work Sans", 700, "normal", "https://x.test/ws-700.woff2"],
      ["Work Sans", 400, "italic", "https://x.test/ws-400i.woff2"],
      ["Custom", 400, "normal", "/assets/custom.ttf"],
    ]);
    expect(faces[1].ranges).toEqual([[0, 0xff], [0x2000, 0x20ff]]);
  });

  test("the font for a character: family, range, style, nearest weight", () => {
    const faces = parseFontFaces(css);
    expect(pickFace(faces, "work sans", 700, "normal", 0x41)?.url).toBe("https://x.test/ws-700.woff2");
    expect(pickFace(faces, "Work Sans", 700, "normal", 0x1e9e)?.url).toBe("https://x.test/ws-700-ext.woff2");
    expect(pickFace(faces, "Work Sans", 500, "italic", 0x41)?.url).toBe("https://x.test/ws-400i.woff2");
    expect(pickFace(faces, "Custom", 700, "normal", 0x4e2d)?.url).toBe("/assets/custom.ttf");
    expect(pickFace(faces, "Arial", 400, "normal", 0x41)).toBeNull();
  });

  test("texts, attributes, styles and entities", () => {
    const svg = `<g><text x="16" y="52" textLength="154.7" style="font-family: &quot;Work Sans&quot;, sans-serif; font-weight: 700; fill: rgb(0, 0, 0);">Tom &amp; Jerry &#x2192; &lt;3</text><rect/><text x="1" y="2">B<tspan>c</tspan></text></g>`;
    const texts = findTexts(svg);
    expect(texts.length).toBe(2);
    expect(texts[0].text).toBe("Tom & Jerry → <3");
    expect(texts[0].attrs.textLength).toBe("154.7");
    expect(firstFamily(texts[0].style["font-family"])).toBe("Work Sans");
    expect(texts[0].style["font-weight"]).toBe("700");
    expect(svg.slice(texts[1].start, texts[1].end)).toBe(`<text x="1" y="2">B<tspan>c</tspan></text>`);
    expect(texts[1].text).toBe("Bc");
    expect(parseStyle("fill: red;  Font-Size : 12px;")).toEqual({ fill: "red", "font-size": "12px" });
    expect(decodeXml("&unknown; &#65;")).toBe("&unknown; A");
  });

  test("UTF-8 without TextDecoder", () => {
    const text = "Größe → 中 😀";
    expect(fromUtf8(new TextEncoder().encode(text))).toBe(text);
  });
});

describe("outline text: what goes to the worker", () => {
  test("pieces per font file, text-transform, baseline and decoration", () => {
    const faces = parseFontFaces(css);
    const [t] = findTexts(
      `<text x="16" y="52" dominant-baseline="ideographic" textLength="150" style="font-family: 'Work Sans'; font-weight: 700; font-size: 28px; text-transform: uppercase; text-decoration: underline; letter-spacing: 1.5px">ab\u1e9e</text>`,
    );
    const run = prepareRun(t, faces)!;
    expect(run.pieces.map(({ url, text }) => ({ url, text }))).toEqual([
      { url: "https://x.test/ws-700.woff2", text: "AB" },
      { url: "https://x.test/ws-700-ext.woff2", text: "\u1e9e" },
    ]);
    expect([run.size, run.spacing, run.x, run.y, run.length, run.baseline, run.underline, run.strike]).toEqual([
      28, 1.5, 16, 52, 150, "ideographic", true, false,
    ]);
  });

  test("a character without a font rule leaves the text as it is", () => {
    const [t] = findTexts(`<text style="font-family: Arial">x</text>`);
    expect(prepareRun(t, parseFontFaces(css))).toBeNull();
  });
});

describe("outline text: other places to load a font from", () => {
  const face = (family: string, url: string, weight = 400, style = "normal") => ({ family, url, weight, style, ranges: [] });
  test("Penpot's Source Sans Pro: the same font from @fontsource, nearest weight, every subset", () => {
    const urls = fallbackUrls(face("sourcesanspro", "https://p.test/fonts/sourcesanspro-bold.woff", 800, "italic"));
    expect(urls.length).toBe(7);
    expect(urls[0]).toBe("https://cdn.jsdelivr.net/npm/@fontsource/source-sans-pro@5.3.0/files/source-sans-pro-latin-700-italic.woff");
  });
  test("a Google font through Penpot's proxy: straight from Google", () => {
    expect(fallbackUrls(face("Work Sans", "https://p.test/internal/gfonts/font/worksans/v24/abc.woff2"))).toEqual([
      "https://fonts.gstatic.com/s/worksans/v24/abc.woff2",
    ]);
    expect(fallbackUrls(face("Mine", "https://p.test/assets/by-id/1"))).toEqual([]);
  });
});
