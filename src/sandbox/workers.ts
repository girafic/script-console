/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { FetchInit, LogLevel, PluginToUi, WorkerEvent, WorkerMode } from "../protocol";

// The script's side of createWorker(), createWindow() and fetchText/Json/
// Data. The work happens in the plugin window (ui/worker-host.ts); this
// file keeps the handles a script holds and routes what comes back.

type Send = (message: PluginToUi) => void;

/** What a worker needs from the run that made it. */
export interface WorkerRun {
  runId: number;
  log: (level: LogLevel, text: string) => void;
}

interface Remote {
  id: number;
  run: WorkerRun;
  closed: boolean;
  /** Set when the worker failed; later calls fail with it. */
  failure?: Error;
  queue: unknown[];
  waiters: { resolve: (v: unknown) => void; reject: (e: unknown) => void }[];
  requests: Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>;
  onClosed: () => void;
  handle: Record<string, unknown> & {
    onmessage?: ((event: { type: "message"; data: unknown; origin: string }) => void) | null;
    onerror?: ((error: { message: string; lineno?: number }) => void) | null;
    onclose?: (() => void) | null;
  };
}

type WorkerSource = string | ((w: unknown) => unknown);
interface WindowOptions {
  title?: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  visible?: boolean;
}
interface WorkerOptions {
  iframe?: boolean | WindowOptions | null;
}

export class WorkerBroker {
  private seq = 0;
  private reqSeq = 0;
  private remotes = new Map<number, Remote>();
  private fetches = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void; as: string }>();

  constructor(private readonly send: Send) {}

  /** createWorker(fn) · createWorker(options, fn) */
  createWorker(run: WorkerRun, a: WorkerOptions | WorkerSource, b?: WorkerSource) {
    const [options, source] = b === undefined ? [null, a as WorkerSource] : [a as WorkerOptions | null, b];
    const iframe = options?.iframe;
    const mode: WorkerMode = !iframe ? "worker" : typeof iframe === "object" && iframe.visible ? "window" : "iframe";
    return this.make(run, mode, source, typeof iframe === "object" && iframe ? iframe : {});
  }

  /** createWindow(fn) · createWindow(options, fn) */
  createWindow(run: WorkerRun, a: WindowOptions | WorkerSource, b?: WorkerSource) {
    const [options, source] = b === undefined ? [{}, a as WorkerSource] : [(a as WindowOptions) ?? {}, b];
    return this.make(run, "window", source, options);
  }

  private make(run: WorkerRun, mode: WorkerMode, source: WorkerSource, options: WindowOptions) {
    if (typeof source !== "function" && typeof source !== "string") {
      throw new TypeError("createWorker needs a function (w) => { … } or a string of code.");
    }
    const id = ++this.seq;
    let onClosed = () => {};
    const closedPromise = new Promise<void>((resolve) => (onClosed = resolve));
    const remote: Remote = {
      id,
      run,
      closed: false,
      queue: [],
      waiters: [],
      requests: new Map(),
      onClosed: () => onClosed(),
      handle: {},
    };
    const send = this.send;
    const reqSeq = () => ++this.reqSeq;
    const ensureOpen = () => {
      if (remote.failure) throw remote.failure;
      if (remote.closed) throw new Error("The worker is closed.");
    };
    const postMessage = (data: unknown) => {
      ensureOpen();
      // Penpot clones it; shapes and functions cannot go to a worker.
      send({ type: "worker-post", workerId: id, data });
    };
    const handle: Remote["handle"] = {
      onmessage: null,
      onerror: null,
      onclose: null,
      postMessage,
      send: postMessage,
      recv() {
        if (remote.queue.length > 0) return Promise.resolve(remote.queue.shift());
        if (remote.failure) return Promise.reject(remote.failure);
        if (remote.closed) return Promise.reject(new Error("The worker is closed."));
        return new Promise((resolve, reject) => remote.waiters.push({ resolve, reject }));
      },
      /** request(data, timeout?) · request(data, transfer, timeout?) */
      request(data: unknown, a?: unknown, b?: unknown) {
        ensureOpen();
        const timeout = typeof a === "number" ? a : typeof b === "number" ? b : 0;
        const reqId = reqSeq();
        return new Promise((resolve, reject) => {
          remote.requests.set(reqId, { resolve, reject });
          send({ type: "worker-request", workerId: id, reqId, data });
          if (timeout > 0) {
            setTimeout(() => {
              if (remote.requests.delete(reqId)) reject(new Error(`The worker did not answer within ${timeout} ms.`));
            }, timeout);
          }
        });
      },
      terminate() {
        if (!remote.closed) {
          send({ type: "worker-terminate", workerId: id });
          close(remote);
        }
        return handle;
      },
      // A worker is a promise that settles when it closes: `await w`.
      then(onFulfilled?: (v: void) => unknown, onRejected?: (e: unknown) => unknown) {
        return closedPromise.then(onFulfilled, onRejected);
      },
      catch(onRejected?: (e: unknown) => unknown) {
        return closedPromise.catch(onRejected);
      },
      finally(onFinally?: () => void) {
        return closedPromise.finally(onFinally);
      },
    };
    if (mode === "window") {
      handle.setFrame = (x?: number, y?: number, width?: number, height?: number) =>
        send({ type: "worker-frame", workerId: id, x, y, width, height });
      handle.close = () => (handle.terminate as () => unknown)();
    }
    remote.handle = handle;
    this.remotes.set(id, remote);

    // A string is the source of a function ("w => { … }"),
    // a URL of a worker script, or else the body of a function of `w`.
    let text = typeof source === "function" ? Function.prototype.toString.call(source) : source.trim();
    const isFunction = typeof source === "function" || looksLikeFunction(text);
    const isUrl = !isFunction && /^https?:\/\/\S+$/.test(text);
    // A URL: a window or iframe shows that page; a Web Worker runs that script.
    const url = isUrl && mode !== "worker" ? text : undefined;
    if (isUrl && mode === "worker") text = `await w.importScripts(${JSON.stringify(text)});`;
    send({
      type: "worker-create",
      runId: run.runId,
      workerId: id,
      mode,
      source: url ? "" : text,
      isFunction,
      url,
      title: options.title,
      width: options.width,
      height: options.height,
      x: options.x,
      y: options.y,
    });
    return handle;
  }

  /** What the plugin window reports about a worker. */
  event(workerId: number, event: WorkerEvent): void {
    const remote = this.remotes.get(workerId);
    if (!remote) return;
    const { handle } = remote;
    switch (event.event) {
      case "message": {
        const data = unpackBytes(event.data);
        const waiter = remote.waiters.shift();
        if (waiter) waiter.resolve(data);
        else if (typeof handle.onmessage === "function") handle.onmessage({ type: "message", data, origin: "" });
        else remote.queue.push(data);
        break;
      }
      case "response": {
        const pending = remote.requests.get(event.reqId);
        if (!pending) break;
        remote.requests.delete(event.reqId);
        if (event.error !== undefined) pending.reject(new Error(event.error));
        else pending.resolve(unpackBytes(event.data));
        break;
      }
      case "log":
        remote.run.log(event.level, `[worker] ${event.text}`);
        break;
      case "error": {
        const message = event.line ? `${event.message} (worker line ${event.line})` : event.message;
        if (typeof handle.onerror === "function") {
          handle.onerror({ message, lineno: event.line });
        } else {
          remote.run.log("error", `[worker] ${message}`);
        }
        // The worker is defunct now: what waits fails, and so does what comes.
        const error = new Error(`Worker error: ${message}`);
        remote.failure = error;
        for (const w of remote.waiters.splice(0)) w.reject(error);
        for (const r of remote.requests.values()) r.reject(error);
        remote.requests.clear();
        this.send({ type: "worker-terminate", workerId });
        close(remote);
        break;
      }
      case "close":
        close(remote);
        break;
    }
  }

  /** The run is over: its workers and windows go too. */
  endRun(runId: number): void {
    for (const remote of [...this.remotes.values()]) {
      if (remote.run.runId !== runId) continue;
      if (!remote.closed) this.send({ type: "worker-terminate", workerId: remote.id });
      // Nobody waits any more; leave pending promises unsettled rather than
      // raise rejections no one handles.
      remote.waiters = [];
      remote.requests.clear();
      remote.closed = true;
      remote.onClosed();
      this.remotes.delete(remote.id);
    }
  }

  /** fetch through the plugin window (no empty Authorization header there). */
  fetch(url: unknown, init: unknown, as: "text" | "json" | "bytes"): Promise<unknown> {
    const reqId = ++this.reqSeq;
    const options = (init ?? {}) as FetchInit;
    return new Promise((resolve, reject) => {
      this.fetches.set(reqId, { resolve, reject, as });
      this.send({
        type: "fetch",
        reqId,
        url: String(url),
        init: { method: options.method, headers: options.headers, body: options.body },
        as,
      });
    });
  }

  fetchResult(result: {
    reqId: number;
    ok: boolean;
    status: number;
    statusText: string;
    url: string;
    body?: unknown;
    error?: string;
  }): void {
    const pending = this.fetches.get(result.reqId);
    if (!pending) return;
    this.fetches.delete(result.reqId);
    if (result.error !== undefined) {
      pending.reject(new Error(`fetch ${result.url} failed: ${result.error}`));
    } else if (!result.ok) {
      const detail = typeof result.body === "string" && result.body ? `: ${result.body.slice(0, 200)}` : "";
      pending.reject(new Error(`HTTP ${result.status} ${result.statusText} for ${result.url}${detail}`));
    } else {
      pending.resolve(unpackBytes(result.body));
    }
  }
}

/** "w => …", "async (w) => …", "function (w) { … }" and the like. */
export function looksLikeFunction(text: string): boolean {
  return /^(async\s+)?(function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/.test(text);
}

function close(remote: Remote): void {
  if (remote.closed) return;
  remote.closed = true;
  const error = new Error("The worker closed.");
  for (const w of remote.waiters.splice(0)) w.reject(error);
  for (const r of remote.requests.values()) r.reject(error);
  remote.requests.clear();
  remote.onClosed();
  try {
    remote.handle.onclose?.();
  } catch (e) {
    remote.run.log("error", `onclose threw: ${String(e)}`);
  }
}

/** { __bytes: base64 } from the plugin window → Uint8Array (see ui/worker-host.ts). */
export function unpackBytes(value: unknown, depth = 0): unknown {
  if (depth > 20 || value === null || typeof value !== "object") return value;
  const packed = (value as { __bytes?: unknown }).__bytes;
  if (typeof packed === "string" && Object.keys(value).length === 1) {
    const binary = atob(packed);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  if (Array.isArray(value)) return value.map((v) => unpackBytes(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unpackBytes(v, depth + 1)]));
}
