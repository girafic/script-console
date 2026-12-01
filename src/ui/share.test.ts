import { afterEach, describe, expect, test } from "bun:test";
import { fetchScripts, readShareLink, shareLink, toMarkdown } from "./share";

const script = { name: "Hide icons", lang: "ts" as const, code: "const a: number = 1;\n// ü ✓ `x`\nreturn a;\n" };

describe("share links", () => {
  test("carry the script and come back the same", () => {
    const link = shareLink("https://example.org/", script);
    expect(link.startsWith("https://example.org/#s=")).toBe(true);
    expect(link).not.toMatch(/[+/=]$/);
    expect(readShareLink(link)).toEqual(script);
  });

  test("anything else is not a share link", () => {
    expect(readShareLink("https://example.org/script.js")).toBeNull();
    expect(readShareLink("https://example.org/#s=not-valid")).toBeNull();
  });

  test("Markdown leaves out a link too long for a post", () => {
    const md = toMarkdown(script, `https://example.org/#s=${"x".repeat(9000)}`);
    expect(md.startsWith("**Hide icons**\n\n```ts\n")).toBe(true);
    expect(md).not.toContain("open in Script Console");
  });

  test("Markdown uses a fence longer than any in the code", () => {
    const md = toMarkdown({ ...script, code: "const s = `\n```\n`;" }, "https://example.org/#s=x");
    expect(md).toContain("````ts\n");
    expect(md).toContain("[open in Script Console](https://example.org/#s=x)");
  });
});

describe("fetchScripts", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const serve = (routes: Record<string, string | object>) => {
    const asked: string[] = [];
    globalThis.fetch = (async (url: string) => {
      asked.push(String(url));
      const body = routes[String(url)];
      if (body === undefined) return new Response("no", { status: 404 });
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    return asked;
  };

  test("a share link needs no request", async () => {
    const asked = serve({});
    expect(await fetchScripts(shareLink("https://example.org/", script))).toEqual([script]);
    expect(asked).toEqual([]);
  });

  test("a GitHub file page loads its raw file; the name and language come from it", async () => {
    const asked = serve({ "https://raw.githubusercontent.com/o/r/main/dir/Tidy%20up.ts": "return 1;" });
    expect(await fetchScripts("https://github.com/o/r/blob/main/dir/Tidy%20up.ts")).toEqual([
      { name: "Tidy up", lang: "ts", code: "return 1;" },
    ]);
    expect(asked).toEqual(["https://raw.githubusercontent.com/o/r/main/dir/Tidy%20up.ts"]);
  });

  test("a gist gives its .js and .ts files", async () => {
    serve({
      "https://api.github.com/gists/abc123def456": {
        files: {
          "a.js": { filename: "a.js", content: "return 'a';", raw_url: "x" },
          "notes.md": { filename: "notes.md", content: "# no", raw_url: "y" },
          "b.ts": { filename: "b.ts", truncated: true, raw_url: "https://gist.example/b.ts" },
        },
      },
      "https://gist.example/b.ts": "return 'b';",
    });
    expect(await fetchScripts("https://gist.github.com/someone/abc123def456")).toEqual([
      { name: "a", lang: "js", code: "return 'a';" },
      { name: "b", lang: "ts", code: "return 'b';" },
    ]);
  });

  test("a web page or a failure says what went wrong", async () => {
    serve({ "https://example.org/page": "<!doctype html><p>hi" });
    await expect(fetchScripts("https://example.org/page")).rejects.toThrow(/web page, not a script/);
    await expect(fetchScripts("https://example.org/missing.js")).rejects.toThrow(/HTTP 404/);
    await expect(fetchScripts("not a url")).rejects.toThrow(/not a web address/);
  });
});
