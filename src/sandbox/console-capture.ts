/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 *
 * Adapted from the Penpot repository, mcp/packages/plugin/src/
 * ExecuteCodeTaskConsole.ts (https://github.com/penpot/penpot), as of commit
 * 4c8fd0dc26 of the Penpot Motion fork. It has the same methods, so the
 * `console` global behaves as it does in the MCP `execute_code` tool.
 * Changes: lines are kept as structured entries (level, group depth, values
 * serialized for display, the script line that wrote them) instead of one
 * string and are passed on as they come; time/timeEnd measure the time,
 * count/countReset count, and group/groupEnd indent.
 */

import type { LogEntry, LogLevel } from "../protocol";
import { serialize } from "./serialize";

/** Keeps a run's output bounded even when a script logs in a tight loop. */
const MAX_ENTRIES = 2000;

export class ConsoleCapture {
  /** Finds the script line of the current call; set by the runner. */
  locate: (() => number | undefined) | null = null;
  /** Called with each new line, for the live output; set by the runner. */
  onEntry: ((entry: LogEntry) => void) | null = null;
  /** Called by clear(), so the panel can empty its live output too. */
  onClear: (() => void) | null = null;

  private entries: LogEntry[] = [];
  private dropped = 0;
  private depth = 0;
  private timers = new Map<string, number>();
  private counts = new Map<string, number>();

  /** Starts a new run with an empty log. Timers and counters start over too. */
  resetLog(): void {
    this.entries = [];
    this.dropped = 0;
    this.depth = 0;
    this.timers.clear();
    this.counts.clear();
  }

  getEntries(): LogEntry[] {
    if (this.dropped === 0) return this.entries;
    return [
      ...this.entries,
      {
        level: "warn",
        method: "log",
        depth: 0,
        parts: [{ t: "prim", v: `${this.dropped} more console lines were dropped.` }],
      },
    ];
  }

  private append(level: LogLevel, method: string, args: unknown[]): void {
    if (this.entries.length >= MAX_ENTRIES) {
      this.dropped++;
      return;
    }
    const entry: LogEntry = { level, method, depth: this.depth, parts: args.map((arg) => serialize(arg)) };
    const line = this.locate?.();
    if (line !== undefined) entry.line = line;
    this.entries.push(entry);
    this.onEntry?.(entry);
  }

  /** For globals that write like console.log, such as `print`. */
  write(level: LogLevel, method: string, args: unknown[]): void {
    this.append(level, method, args);
  }

  log(...args: unknown[]): void {
    this.append("log", "log", args);
  }

  warn(...args: unknown[]): void {
    this.append("warn", "warn", args);
  }

  error(...args: unknown[]): void {
    this.append("error", "error", args);
  }

  info(...args: unknown[]): void {
    this.append("info", "info", args);
  }

  debug(...args: unknown[]): void {
    this.append("debug", "debug", args);
  }

  trace(...args: unknown[]): void {
    this.append("debug", "trace", args);
  }

  dir(value: unknown): void {
    this.append("log", "dir", [value]);
  }

  table(data: unknown): void {
    this.append("log", "table", [data]);
  }

  time(label = "default"): void {
    this.timers.set(label, Date.now());
  }

  timeLog(label = "default", ...args: unknown[]): void {
    const start = this.timers.get(label);
    if (start === undefined) {
      this.append("warn", "timeLog", [`Timer "${label}" does not exist`]);
      return;
    }
    this.append("log", "timeLog", [`${label}: ${Date.now() - start} ms`, ...args]);
  }

  timeEnd(label = "default"): void {
    const start = this.timers.get(label);
    if (start === undefined) {
      this.append("warn", "timeEnd", [`Timer "${label}" does not exist`]);
      return;
    }
    this.timers.delete(label);
    this.append("log", "timeEnd", [`${label}: ${Date.now() - start} ms`]);
  }

  group(...label: unknown[]): void {
    if (label.length > 0) this.append("log", "group", label);
    this.depth++;
  }

  groupCollapsed(...label: unknown[]): void {
    this.group(...label);
  }

  groupEnd(): void {
    this.depth = Math.max(0, this.depth - 1);
  }

  /** Clears what this run has logged so far. */
  clear(): void {
    this.entries = [];
    this.dropped = 0;
    this.onClear?.();
  }

  count(label = "default"): void {
    const n = (this.counts.get(label) ?? 0) + 1;
    this.counts.set(label, n);
    this.append("log", "count", [`${label}: ${n}`]);
  }

  countReset(label = "default"): void {
    this.counts.delete(label);
  }

  assert(condition?: unknown, ...args: unknown[]): void {
    if (!condition) {
      this.append("error", "assert", args.length ? ["Assertion failed:", ...args] : ["Assertion failed"]);
    }
  }
}
