/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// Runs inside a worker made by createWorker()/createWindow(): a Web Worker,
// or an iframe with a DOM. worker-host.ts loads this file as text and puts the
// script's function after it. It is plain JavaScript on purpose: the bundler
// must not rewrite it (e.g. the dynamic import below).
//
// It defines `w` (the worker's side of the connection) and `__start(fn)`.

const { w, __start } = ((mode) => {
  const inFrame = mode !== "worker";
  const post = (message) => (inFrame ? parent.postMessage(message, "*") : self.postMessage(message));

  const queue = [];
  const waiters = [];
  // Requests that came before the worker set onrequest (it may still be
  // loading a library). They go to onrequest once it is set, or, if the
  // worker reads with recv() instead, are answered by its next send().
  const pendingRequests = [];
  let fallbackRequest = null;
  let onrequest = null;

  async function loadCommonJS(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    const code = await response.text();
    const module = { exports: {} };
    const global = inFrame ? window : self;
    // define stays undefined, so a UMD wrapper takes its CommonJS branch.
    new Function("module", "exports", "require", "define", "global", "self", "window", code)(
      module,
      module.exports,
      (name) => {
        throw new Error(`require("${name}") is not available; import it with w.import() first.`);
      },
      undefined,
      global,
      global,
      global,
    );
    return module.exports;
  }

  const w = {
    onmessage: null,
    get onrequest() {
      return onrequest;
    },
    set onrequest(handler) {
      onrequest = handler;
      if (typeof handler === "function") {
        for (const request of pendingRequests.splice(0)) answer(request);
      }
    },
    send(data) {
      if (fallbackRequest !== null) {
        const reqId = fallbackRequest;
        fallbackRequest = null;
        post({ kind: "response", reqId, data });
      } else {
        post({ kind: "message", data });
      }
    },
    postMessage(data) {
      w.send(data);
    },
    recv() {
      if (queue.length > 0) return Promise.resolve(queue.shift());
      if (pendingRequests.length > 0 && fallbackRequest === null) {
        const request = pendingRequests.shift();
        fallbackRequest = request.reqId;
        return Promise.resolve(request.data);
      }
      return new Promise((resolve) => waiters.push(resolve));
    },
    close() {
      post({ kind: "close" });
      if (!inFrame) self.close();
    },
    /**
     * A library by URL, or an npm package by name ("d3@7", "pluralize"), from
     * jsDelivr. ES modules load as such; a CommonJS or UMD file (one that
     * fails as a module or exports nothing) runs with module/exports, as
     * other script tools do. Returns the module's exports.
     */
    async import(spec) {
      const isUrl = /^(https?:|blob:|data:)/.test(spec);
      const url = isUrl ? spec : `https://cdn.jsdelivr.net/npm/${spec}/+esm`;
      let moduleError = null;
      try {
        const module = await import(url);
        const names = Object.keys(module);
        if (names.length > 0) return names.length === 1 && names[0] === "default" ? module.default : module;
      } catch (e) {
        moduleError = e;
      }
      try {
        return await loadCommonJS(isUrl ? spec : `https://cdn.jsdelivr.net/npm/${spec}`);
      } catch (e) {
        throw new Error(`Could not import ${spec}: ${(moduleError ?? e)?.message ?? moduleError ?? e}`);
      }
    },
    /** A CommonJS (or UMD) file by URL; returns its module.exports. */
    importCommonJS(url) {
      return loadCommonJS(url);
    },
    importAll(...specs) {
      return Promise.all(specs.map((spec) => w.import(spec)));
    },
    /** Classic scripts (UMD builds, for example), run one after the other. */
    async importScripts(...urls) {
      for (const url of urls) {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
        (0, eval)(await response.text());
      }
    },
  };

  if (inFrame) {
    w.document = document;
    w.window = window;
    /** createElement("div", { class: "x", onclick: f }, "text", child) */
    w.createElement = (name, attrs, ...children) => {
      const el = document.createElement(name);
      for (const [key, value] of Object.entries(attrs ?? {})) {
        if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2).toLowerCase(), value);
        else if (key === "style" && typeof value === "object") Object.assign(el.style, value);
        else el.setAttribute(key, value);
      }
      for (const child of children.flat()) el.append(child instanceof Node ? child : String(child));
      return el;
    };
  }

  const deliver = (data) => {
    if (waiters.length > 0) waiters.shift()(data);
    else if (typeof w.onmessage === "function") w.onmessage({ type: "message", data, origin: "" });
    else queue.push(data);
  };

  const receive = (message) => {
    if (!message || typeof message !== "object") return;
    if (message.kind === "theme") {
      // Penpot switched between light and dark (plugin-styles reads data-theme).
      if (inFrame) document.body.dataset.theme = message.theme === "dark" ? "dark" : "light";
      return;
    }
    if (message.kind === "message") {
      deliver(message.data);
    } else if (message.kind === "request") {
      const request = { reqId: message.reqId, data: message.data };
      if (typeof onrequest === "function") {
        answer(request);
      } else if (waiters.length > 0 && fallbackRequest === null) {
        // The worker waits in recv(): this request is its next message.
        fallbackRequest = request.reqId;
        waiters.shift()(request.data);
      } else {
        pendingRequests.push(request);
      }
    }
  };

  function answer(request) {
    Promise.resolve()
      .then(() => onrequest({ id: String(request.reqId), data: request.data }))
      .then(
        (data) => post({ kind: "response", reqId: request.reqId, data }),
        (e) => post({ kind: "response", reqId: request.reqId, error: String(e?.message ?? e) }),
      );
  }

  if (inFrame) {
    window.addEventListener("message", (event) => {
      if (event.source === parent) receive(event.data);
    });
  } else {
    self.onmessage = (event) => receive(event.data);
  }

  // console.* also shows in Script Console's output.
  const format = (value) => {
    if (typeof value === "string") return value;
    if (value instanceof Error) return `${value.name}: ${value.message}`;
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return String(value);
    }
  };
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      original(...args);
      post({ kind: "log", level, text: args.map(format).join(" ") });
    };
  }

  const fail = (message, line) => post({ kind: "error", message, line });
  const scope = inFrame ? window : self;
  scope.addEventListener("error", (event) => fail(event.message || String(event.error), event.lineno));
  scope.addEventListener("unhandledrejection", (event) =>
    fail(String(event.reason?.message ?? event.reason ?? "Unhandled rejection")),
  );

  const __start = (fn) => {
    Promise.resolve()
      .then(() => fn(w))
      .catch((e) => fail(e instanceof Error ? `${e.name}: ${e.message}` : String(e)));
  };
  post({ kind: "ready" });
  return { w, __start };
})(__MODE__);

// Loops of the script carry Script Console's stop check; here it does nothing.
const __scriptConsoleTick = () => {};
