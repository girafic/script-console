/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { Shape } from "@penpot/plugin-types";
import type { PluginToUi } from "../protocol";
import { easings } from "./helpers";

// Helpers that live as long as a run: timers Stop cancels, animations,
// sliders in the panel, notices, and a viewport that can be put back.

type Send = (message: PluginToUi) => void;
type Timeout = (handler: () => void, ms?: number) => number;
type ClearTimeout = (id: number | undefined) => void;
type Easing = (t: number) => number;

/** What live helpers need from the run. */
export interface LiveRun {
  runId: number;
  /** setTimeout/clearTimeout that Stop clears. */
  setTimeout: Timeout;
  clearTimeout: ClearTimeout;
  /** Throws when the run was stopped, so loops in callbacks end. */
  checkStopped: () => void;
  send: Send | null;
}

/** A promise you can cancel. */
type Cancellable<T> = Promise<T> & { cancel(): void };

export class LiveHelpers {
  private inputSeq = 0;
  private inputs = new Map<number, { push: (v: number) => void; close: () => void }>();
  private autorestore: { center: { x: number; y: number }; zoom: number } | null = null;
  private ended = false;

  constructor(private readonly run: LiveRun) {}

  /** The run is over: sliders close, the viewport goes back if asked. */
  end(): void {
    this.ended = true;
    for (const input of this.inputs.values()) input.close();
    this.inputs.clear();
    if (this.autorestore) {
      try {
        penpot.viewport.center = this.autorestore.center;
        penpot.viewport.zoom = this.autorestore.zoom;
      } catch {
        // The page may be gone.
      }
      this.autorestore = null;
    }
  }

  inputValue(inputId: number, value: number): void {
    this.inputs.get(inputId)?.push(value);
  }

  inputClosed(inputId: number): void {
    this.inputs.get(inputId)?.close();
  }

  globals() {
    const run = this.run;
    const sleep = (ms: number) => new Promise<void>((resolve) => run.setTimeout(resolve, ms));

    /** A timer you can cancel; it resolves after `ms`. */
    const timer = (ms: number, handler?: (canceled: boolean) => unknown): Cancellable<void> => {
      let id: number | undefined;
      let rejectIt: (e: unknown) => void = () => {};
      const promise = new Promise<void>((resolve, reject) => {
        rejectIt = reject;
        id = run.setTimeout(() => {
          handler?.(false);
          resolve();
        }, ms);
      }) as Cancellable<void>;
      promise.cancel = () => {
        run.clearTimeout(id);
        handler?.(true);
        const e = new Error("The timer was cancelled.");
        e.name = "TimerCancellation";
        rejectIt(e);
      };
      return promise;
    };

    /** `promise`, or "TIMEOUT" after `ms` (cancelling it, if it can be). */
    const withTimeout = <T>(promise: PromiseLike<T> & { cancel?: () => void }, ms: number) =>
      new Promise<T | "TIMEOUT">((resolve, reject) => {
        const id = run.setTimeout(() => {
          promise.cancel?.();
          resolve("TIMEOUT");
        }, ms);
        Promise.resolve(promise).then(
          (v) => {
            run.clearTimeout(id);
            resolve(v);
          },
          (e) => {
            run.clearTimeout(id);
            reject(e);
          },
        );
      });

    const notify = (message: unknown, level: "info" | "warn" = "info") =>
      run.send?.({ type: "notify", runId: run.runId, text: String(message), level });

    // --- animation -------------------------------------------------------------
    const frame = 1000 / 60;

    /**
     * Calls f(seconds since start) about 60 times a second until it returns
     * (or throws) "STOP", the animation is cancelled, or the run ends.
     */
    const animate = Object.assign(
      (f: (t: number) => unknown): Cancellable<void> => {
        let cancelled = false;
        let id: number | undefined;
        const promise = new Promise<void>((resolve, reject) => {
          const start = Date.now();
          const tick = () => {
            if (cancelled) return resolve();
            try {
              run.checkStopped();
              if (f((Date.now() - start) / 1000) === "STOP") return resolve();
            } catch (e) {
              return e === "STOP" ? resolve() : reject(e);
            }
            id = run.setTimeout(tick, frame);
          };
          tick();
        }) as Cancellable<void>;
        promise.cancel = () => {
          cancelled = true;
          run.clearTimeout(id);
        };
        return promise;
      },
      {
        /**
         * transition(seconds, easing?, f): f(progress 0–1, eased) for the
         * given time; it always ends with f(1).
         */
        transition(duration: number, a: Easing | ((p: number) => unknown) | null, b?: (p: number) => unknown) {
          const easing = (b ? a : null) ?? easings.easeInOut;
          const f = (b ?? a) as (p: number) => unknown;
          return animate((t) => {
            const p = Math.min(1, t / duration);
            f((easing as Easing)(p));
            if (p >= 1) return "STOP";
            return undefined;
          });
        },
        ...easings,
      },
    );

    // --- viewport -----------------------------------------------------------------
    const view = () => penpot.viewport;
    const state = () => ({ center: { ...view().center }, zoom: view().zoom });
    const stack: ReturnType<typeof state>[] = [];
    const helpers = this;
    const viewport = {
      get center() {
        return view().center;
      },
      set center(c: { x: number; y: number }) {
        view().center = c;
      },
      get zoom() {
        return view().zoom;
      },
      set zoom(z: number) {
        view().zoom = z;
      },
      get bounds() {
        return view().bounds;
      },
      zoomReset: () => view().zoomReset(),
      zoomToFitAll: () => view().zoomToFitAll(),
      zoomIntoView: (shapes: Shape[]) => view().zoomIntoView(shapes),
      /**
       * Remembers the view. With autorestore (the default) it comes back
       * when the run ends. Returns the state for restore(state).
       */
      save(autorestore = true) {
        const s = state();
        stack.push(s);
        if (autorestore && !helpers.autorestore) helpers.autorestore = s;
        return s;
      },
      /** Back to the last save(), or to a given state. */
      restore(s?: { center: { x: number; y: number }; zoom: number } | null) {
        const target = s ?? stack.pop();
        if (!target) return;
        view().center = target.center;
        view().zoom = target.zoom;
      },
      /** Moves to `center` (and `zoom`). */
      set(center: { x: number; y: number } | null, zoom?: number | null) {
        if (center) view().center = center;
        if (zoom) view().zoom = zoom;
      },
      /** Zooms to one or more layers. */
      focus(shapes: Shape | Shape[]) {
        view().zoomIntoView(Array.isArray(shapes) ? shapes : [shapes]);
      },
      /** Moves and zooms there over `seconds`. */
      setAnimated(center: { x: number; y: number } | null, zoom?: number | null, seconds = 1, easing?: Easing) {
        const from = state();
        const to = { center: center ?? from.center, zoom: zoom ?? from.zoom };
        return animate.transition(seconds, easing ?? easings.easeInOut, (p) => {
          view().center = {
            x: from.center.x + (to.center.x - from.center.x) * p,
            y: from.center.y + (to.center.y - from.center.y) * p,
          };
          // Zoom in log space, so it feels even.
          view().zoom = Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * p);
        });
      },
      /** Zooms to layers over `seconds`. */
      focusAnimated(shapes: Shape | Shape[], seconds = 1, easing?: Easing) {
        const from = state();
        view().zoomIntoView(Array.isArray(shapes) ? shapes : [shapes]);
        const to = state();
        view().center = from.center;
        view().zoom = from.zoom;
        return viewport.setAnimated(to.center, to.zoom, seconds, easing);
      },
    };

    // --- sliders --------------------------------------------------------------------
    /**
     * A slider in the panel. Read its values with
     * `for await (const v of slider({ min: 0, max: 100 })) { … }`;
     * the loop ends when the slider is closed (or the run ends).
     */
    const slider = (options: { min?: number; max?: number; step?: number; value?: number; label?: string } = {}) => {
      const min = Number(options.min ?? 0);
      const max = Number(options.max ?? 100);
      const step = Number(options.step ?? (max - min > 10 ? 1 : (max - min) / 100));
      let current = Math.min(max, Math.max(min, Number(options.value ?? min)));
      const inputId = ++this.inputSeq;
      let closed = this.ended;
      // The newest value not yet read; older ones are skipped while the
      // script is busy, so it never falls behind the slider.
      let unread: number | null = current;
      let waiting: ((r: IteratorResult<number>) => void) | null = null;
      this.inputs.set(inputId, {
        push: (v) => {
          current = v;
          if (waiting) {
            const w = waiting;
            waiting = null;
            w({ value: v, done: false });
          } else {
            unread = v;
          }
        },
        close: () => {
          closed = true;
          this.inputs.delete(inputId);
          waiting?.({ value: undefined, done: true });
          waiting = null;
        },
      });
      if (!closed) {
        run.send?.({
          type: "input-open",
          runId: run.runId,
          inputId,
          label: String(options.label ?? "Value"),
          min,
          max,
          step,
          value: current,
        });
      }
      return {
        get value() {
          return current;
        },
        close: () => {
          run.send?.({ type: "input-close", runId: run.runId, inputId });
          this.inputs.get(inputId)?.close();
        },
        [Symbol.asyncIterator]() {
          return {
            next: (): Promise<IteratorResult<number>> => {
              if (unread !== null) {
                const v = unread;
                unread = null;
                return Promise.resolve({ value: v, done: false });
              }
              if (closed) return Promise.resolve({ value: undefined, done: true });
              return new Promise((resolve) => (waiting = resolve));
            },
            return: (): Promise<IteratorResult<number>> => {
              return Promise.resolve({ value: undefined, done: true });
            },
          };
        },
      };
    };

    return { sleep, timer, withTimeout, notify, alert: (m: unknown) => notify(m, "warn"), animate, viewport, slider };
  }
}
