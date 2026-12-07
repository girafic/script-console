/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { FetchInit, UiToPlugin, WorkerEvent, WorkerSpec } from "../protocol";
import runtime from "./worker-runtime.js?raw";
import pluginStyles from "@penpot/plugin-styles/styles.css?raw";
import workSans400 from "@fontsource/work-sans/files/work-sans-latin-400-normal.woff2?inline";
import workSans500 from "@fontsource/work-sans/files/work-sans-latin-500-normal.woff2?inline";
import workSans700 from "@fontsource/work-sans/files/work-sans-latin-700-normal.woff2?inline";
import { windowCss } from "./window-css";

/** A window's styles: Penpot's look (plugin-styles) and typeface; plain ones if plugin-styles changed. */
const WINDOW_CSS = (() => {
  try {
    return windowCss(pluginStyles, { 400: workSans400, 500: workSans500, 700: workSans700 });
  } catch {
    return 'html,body{margin:0;font:13px/1.4 system-ui,sans-serif}[data-theme=dark]{color-scheme:dark;background:#18181a;color:#fff}[data-theme=light]{color-scheme:light;background:#fff;color:#000}';
  }
})();

// The plugin window's side of createWorker(), createWindow() and the
// fetch helpers. Penpot's sandbox has no workers and no DOM, and its fetch
// always adds an empty Authorization header; this window has all of that.
//
//   Web Worker   new Worker(blob:, { type: "module" })
//   iframe       sandbox="allow-scripts", so a script gets its own origin
//                and cannot reach the plugin's page; hidden, or shown in
//                a window over the panel (createWindow)

interface Entry {
  runId: number;
  spec: WorkerSpec;
  /** Until the worker says "ready", messages wait here: an iframe that is
   *  still loading would lose them. */
  ready: boolean;
  pending: unknown[];
  worker?: Worker;
  frame?: HTMLIFrameElement;
  win?: HTMLElement;
}

type Send = (message: UiToPlugin) => void;

export class WorkerHost {
  private entries = new Map<number, Entry>();
  private cascade = 0;

  constructor(
    private readonly send: Send,
    private readonly theme: () => string,
  ) {
    window.addEventListener("message", this.onFrameMessage);
  }

  create(runId: number, spec: WorkerSpec): void {
    const code = this.moduleSource(spec);
    const entry: Entry = { runId, spec, ready: false, pending: [] };
    this.entries.set(spec.workerId, entry);
    try {
      if (spec.mode === "worker") {
        const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
        const worker = new Worker(url, { type: "module" });
        worker.onmessage = (event) => this.fromWorker(spec.workerId, event.data);
        worker.onerror = (event) => {
          event.preventDefault();
          this.emit(spec.workerId, { event: "error", message: event.message || "The worker failed to start." });
        };
        entry.worker = worker;
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      } else {
        const frame = document.createElement("iframe");
        frame.title = spec.title ?? "Script window";
        if (spec.url) {
          // A web page: it keeps its own origin (so it works as on its site)
          // and, being another site, still cannot reach the plugin's page.
          frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-modals allow-popups");
          frame.setAttribute("allow", "fullscreen; xr-spatial-tracking");
          frame.src = spec.url;
          entry.ready = true;
        } else {
          frame.setAttribute("sandbox", "allow-scripts allow-forms allow-modals allow-popups allow-downloads");
          frame.srcdoc = this.frameDocument(code, spec.mode === "window");
        }
        entry.frame = frame;
        if (spec.mode === "window") {
          entry.win = this.openWindow(spec, frame);
        } else {
          frame.className = "sc-hidden-frame";
          frame.setAttribute("aria-hidden", "true");
          document.body.appendChild(frame);
        }
      }
    } catch (e) {
      this.emit(spec.workerId, { event: "error", message: String(e) });
    }
  }

  post(workerId: number, data: unknown): void {
    this.deliver(workerId, { kind: "message", data });
  }

  request(workerId: number, reqId: number, data: unknown): void {
    this.deliver(workerId, { kind: "request", reqId, data });
  }

  terminate(workerId: number): void {
    const entry = this.entries.get(workerId);
    if (!entry) return;
    this.entries.delete(workerId);
    entry.worker?.terminate();
    entry.frame?.remove();
    entry.win?.remove();
  }

  /** Penpot switched between light and dark: the windows follow. */
  setTheme(theme: string): void {
    for (const entry of this.entries.values()) {
      if (entry.spec.mode === "window" && !entry.spec.url) entry.frame?.contentWindow?.postMessage({ kind: "theme", theme }, "*");
    }
  }

  /** Every worker and window of a run, e.g. when the plugin closes. */
  terminateAll(): void {
    for (const id of [...this.entries.keys()]) this.terminate(id);
  }

  setFrame(workerId: number, frame: { x?: number; y?: number; width?: number; height?: number }): void {
    const win = this.entries.get(workerId)?.win;
    if (!win) return;
    if (frame.x !== undefined) win.style.left = `${frame.x}px`;
    if (frame.y !== undefined) win.style.top = `${frame.y}px`;
    if (frame.width !== undefined) win.style.width = `${frame.width}px`;
    if (frame.height !== undefined) win.style.height = `${frame.height + 30}px`;
  }

  /** fetch for the sandbox: from here it carries no empty Authorization header. */
  async fetch(reqId: number, url: string, init: FetchInit, as: "text" | "json" | "bytes"): Promise<void> {
    try {
      const response = await fetch(url, {
        method: init.method,
        headers: init.headers,
        body: init.body as BodyInit | undefined,
      });
      let body: unknown;
      if (as === "bytes") body = packBytes(new Uint8Array(await response.arrayBuffer()));
      else if (as === "json" && response.ok) body = await response.json();
      else body = await response.text();
      this.send({
        type: "fetch-result",
        reqId,
        ok: response.ok,
        status: response.status,
        statusText: response.statusText,
        url: response.url || url,
        body,
      });
    } catch (e) {
      this.send({
        type: "fetch-result",
        reqId,
        ok: false,
        status: 0,
        statusText: "",
        url,
        error: `${e instanceof Error ? e.message : String(e)} (offline, a wrong address, or the server does not allow requests from other sites: CORS)`,
      });
    }
  }

  // --- inside ---------------------------------------------------------------

  private moduleSource(spec: WorkerSpec): string {
    const fn = spec.isFunction ? `(${spec.source})` : `(async (w) => {\n${spec.source}\n})`;
    return `${runtime.replace("__MODE__", JSON.stringify(spec.mode))}\nconst __fn = ${fn};\n__start(__fn);\n`;
  }

  /** The module goes in as a data: URL, so no text in it can close the <script> early. */
  private frameDocument(code: string, windowPage = false): string {
    const bytes = new TextEncoder().encode(code);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    const dark = this.theme() === "dark";
    // A window gets Penpot's look; a hidden frame only the basics.
    const style = windowPage
      ? WINDOW_CSS
      : `html,body{margin:0;font:13px/1.4 system-ui,sans-serif;color-scheme:${dark ? "dark" : "light"};
background:${dark ? "#18181a" : "#ffffff"};color:${dark ? "#ffffff" : "#000000"}}`;
    return `<!doctype html><html><head><meta charset="utf-8"><style>
${style}
</style></head><body data-theme="${dark ? "dark" : "light"}"><script type="module">
import("data:text/javascript;base64,${btoa(binary)}").catch((e) =>
  parent.postMessage({ kind: "error", message: String(e && e.message || e) }, "*"));
</script></body></html>`;
  }

  private openWindow(spec: WorkerSpec, frame: HTMLIFrameElement): HTMLElement {
    // As big as asked, at most the panel; by default most of it.
    const width = Math.min(spec.width ?? 520, window.innerWidth - 16);
    const height = Math.min(spec.height ?? Math.round(window.innerHeight * 0.7), window.innerHeight - 46);
    const offset = (this.cascade++ % 6) * 24;
    const win = document.createElement("div");
    win.className = "sc-window";
    win.setAttribute("role", "dialog");
    win.setAttribute("aria-label", spec.title ?? "Script window");
    // Centred, each next one a little further down and right, but all of it
    // inside the panel: a wide window shifted out would hide its ✕.
    const inside = (at: number, size: number, room: number) => Math.max(8, Math.min(at, room - size - 8));
    win.style.left = `${inside(spec.x ?? (window.innerWidth - width) / 2 + offset, width, window.innerWidth)}px`;
    win.style.top = `${inside(spec.y ?? (window.innerHeight - height - 30) / 2 + offset, height + 30, window.innerHeight)}px`;
    win.style.width = `${width}px`;
    win.style.height = `${height + 30}px`;

    const bar = document.createElement("div");
    bar.className = "sc-window-bar";
    const title = document.createElement("span");
    title.className = "sc-window-title";
    title.textContent = spec.title ?? "Script window";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "sc-window-close";
    close.setAttribute("aria-label", "Close window");
    close.textContent = "✕";
    close.addEventListener("click", () => {
      this.terminate(spec.workerId);
      this.emit(spec.workerId, { event: "close" });
    });
    bar.append(title, close);

    // Drag the window by its bar.
    bar.addEventListener("pointerdown", (event) => {
      if (event.target === close) return;
      const startX = event.clientX - win.offsetLeft;
      const startY = event.clientY - win.offsetTop;
      bar.setPointerCapture(event.pointerId);
      frame.style.pointerEvents = "none";
      const move = (e: PointerEvent) => {
        win.style.left = `${Math.max(0, e.clientX - startX)}px`;
        win.style.top = `${Math.max(0, e.clientY - startY)}px`;
      };
      const up = () => {
        frame.style.pointerEvents = "";
        bar.removeEventListener("pointermove", move);
        bar.removeEventListener("pointerup", up);
      };
      bar.addEventListener("pointermove", move);
      bar.addEventListener("pointerup", up);
    });

    frame.className = "sc-window-frame";
    win.append(bar, frame);
    document.body.appendChild(win);
    return win;
  }

  private deliver(workerId: number, message: unknown): void {
    const entry = this.entries.get(workerId);
    if (!entry) return;
    if (!entry.ready) {
      entry.pending.push(message);
      return;
    }
    try {
      if (entry.worker) entry.worker.postMessage(message);
      else entry.frame?.contentWindow?.postMessage(message, "*");
    } catch (e) {
      this.emit(workerId, { event: "error", message: `Could not send to the worker: ${String(e)}` });
    }
  }

  private onFrameMessage = (event: MessageEvent) => {
    for (const [id, entry] of this.entries) {
      if (entry.frame && event.source === entry.frame.contentWindow) {
        this.fromWorker(id, event.data);
        return;
      }
    }
  };

  private fromWorker(workerId: number, message: { kind?: string; [key: string]: unknown }): void {
    switch (message?.kind) {
      case "ready": {
        const entry = this.entries.get(workerId);
        if (!entry || entry.ready) break;
        entry.ready = true;
        for (const pending of entry.pending.splice(0)) this.deliver(workerId, pending);
        break;
      }
      case "message":
        this.emit(workerId, { event: "message", data: packBytes(message.data) });
        break;
      case "response":
        this.emit(workerId, {
          event: "response",
          reqId: message.reqId as number,
          data: packBytes(message.data),
          error: message.error as string | undefined,
        });
        break;
      case "log":
        this.emit(workerId, { event: "log", level: message.level as never, text: String(message.text) });
        break;
      case "error":
        this.emit(workerId, { event: "error", message: String(message.message), line: message.line as number });
        break;
      case "close":
        this.terminate(workerId);
        this.emit(workerId, { event: "close" });
        break;
    }
  }

  private emit(workerId: number, event: WorkerEvent): void {
    try {
      this.send({ type: "worker-event", workerId, ...event } as UiToPlugin);
    } catch (e) {
      this.send({ type: "worker-event", workerId, event: "error", message: `The worker sent data that cannot be passed on: ${String(e)}` });
    }
  }
}

/**
 * Bytes travel to the sandbox as { __bytes: base64 }; the sandbox turns
 * them back into Uint8Arrays (see unpackBytes in sandbox/workers.ts).
 */
export function packBytes(value: unknown, depth = 0): unknown {
  if (depth > 20 || value === null || typeof value !== "object") return value;
  if (value instanceof ArrayBuffer) return packBytes(new Uint8Array(value), depth);
  if (ArrayBuffer.isView(value)) {
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return { __bytes: btoa(binary) };
  }
  if (Array.isArray(value)) return value.map((v) => packBytes(v, depth + 1));
  if (Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, packBytes(v, depth + 1)]));
  }
  return value;
}
