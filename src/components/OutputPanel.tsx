/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useEffect, useRef, useState } from "react";
import type { Ask, ChangeReport, LogEntry, SNode } from "../protocol";
import { addLine, loadLines } from "../editor/repl";

/** A slider a running script reads (slider()). */
export interface SliderInput {
  inputId: number;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
}
import { isExpandable } from "../ui/snode";
import { JsonTree, Leaf } from "./JsonTree";

export interface Problem {
  message: string;
  line?: number;
  column?: number;
}

/** One run as the panel shows it; lines are already mapped to the editor. */
export interface RunView {
  ok: boolean;
  result?: SNode;
  log: LogEntry[];
  /** A runtime error, or the syntax errors that kept the script from running. */
  error?: { name: string; problems: Problem[]; stack?: string };
  ms: number;
  warnings: string[];
  /** What the run changed; null: too big to compare; absent: not asked. */
  changes?: ChangeReport | null;
  /** Set when the run was a line typed in the console: that line. */
  line?: string;
}

/** An earlier run shown in the panel (from the history). */
export interface PastRun {
  label: string;
  onOpenCode: () => void;
  onLatest: () => void;
}

interface Props {
  running: boolean;
  /** "layout" while the sandbox waits for Penpot before the script starts. */
  phase: "layout" | "script" | "listening";
  /** Console lines of the run in progress. */
  live: LogEntry[];
  /** A question the running script waits on. */
  ask: Ask | null;
  onAnswer: (value: boolean | string | null) => void;
  sliders: SliderInput[];
  onSlider: (inputId: number, value: number) => void;
  onSliderClose: (inputId: number) => void;
  /** Date.now() when the current run started. */
  startedAt: number;
  run: RunView | null;
  /** Counts finished runs; tests wait on it (data-runs). */
  runs: number;
  copied: boolean;
  onJump: (line: number, column?: number) => void;
  onClear: () => void;
  onCopy: () => void;
  /** Selects layers of a change report in Penpot. */
  onSelect: (ids: string[], pageId?: string) => void;
  /** Runs to look back at: opens the history list. */
  historyCount: number;
  onHistory: () => void;
  /** Set when the panel shows an earlier run. */
  past: PastRun | null;
  /** Runs shown above the last one: what ran before console lines. */
  earlier: RunView[];
  /** The console line running now, if the run is one. */
  runningLine: string | null;
  /** Runs a console line; false when it could not start. */
  onLine: (line: string) => boolean;
}

export function OutputPanel({
  running,
  phase,
  live,
  ask,
  onAnswer,
  sliders,
  onSlider,
  onSliderClose,
  startedAt,
  run,
  runs,
  copied,
  onJump,
  onClear,
  onCopy,
  onSelect,
  historyCount,
  onHistory,
  past,
  earlier,
  runningLine,
  onLine,
}: Props) {
  const body = useRef<HTMLDivElement>(null);
  // Keep the newest live line and a question in view, and a console line's
  // result under the ones before.
  useEffect(() => {
    if ((running || run?.line !== undefined) && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [running, live.length, ask, run]);
  return (
    <section className="output" aria-label="Output" data-runs={runs}>
      <header className="output-bar">
        <Status running={running} phase={phase} startedAt={startedAt} run={run} />
        <div className="output-actions">
          <button
            type="button"
            className="icon-button"
            onClick={onHistory}
            disabled={historyCount === 0}
            title="Earlier runs, with their output"
          >
            History
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={onCopy}
            disabled={!run?.ok || run.result === undefined}
            title="Copy the result as JSON"
          >
            {copied ? "Copied" : "Copy result"}
          </button>
          <button type="button" className="icon-button" onClick={onClear} disabled={!run} title="Clear the output">
            Clear
          </button>
        </div>
      </header>
      {past && !running && (
        <div className="past-run" role="status">
          <span>{past.label}</span>
          <button type="button" className="link-button" onClick={past.onOpenCode}>
            Open its code
          </button>
          <button type="button" className="link-button" onClick={past.onLatest}>
            Latest
          </button>
        </div>
      )}
      <div className="output-body" role="log" aria-live="polite" ref={body}>
        {earlier.map((r, i) => (
          <RunBody key={i} run={r} onJump={onJump} onSelect={onSelect} />
        ))}
        {running && (
          <>
            {runningLine !== null && <LineEcho line={runningLine} />}
            {live.map((entry, i) => (
              <LogLine key={i} entry={entry} />
            ))}
            {sliders.map((s) => (
              <SliderBlock key={s.inputId} input={s} onChange={onSlider} onClose={onSliderClose} />
            ))}
            {ask && <AskBlock key={ask.askId} ask={ask} onAnswer={onAnswer} />}
          </>
        )}
        {!run && !running && earlier.length === 0 && (
          <p className="output-empty">
            Run a script with ⌘↩ / Ctrl+↩. Its console output and return value show here. Or type one line below.
          </p>
        )}
        {run && !running && <RunBody run={run} onJump={onJump} onSelect={onSelect} />}
      </div>
      <ConsoleLine running={running} onLine={onLine} />
    </section>
  );
}

function RunBody({ run, onJump, onSelect }: { run: RunView; onJump: Props["onJump"]; onSelect: Props["onSelect"] }) {
  return (
    <>
      {run.line !== undefined && <LineEcho line={run.line} />}
      {run.warnings.map((w, i) => (
        <div key={`w${i}`} className="log-line log-warn">
          <span className="log-icon" aria-hidden="true">!</span>
          <span className="log-text">{w}</span>
        </div>
      ))}
      {run.log.map((entry, i) => (
        <LogLine key={i} entry={entry} />
      ))}
      {run.error && <ErrorBlock error={run.error} onJump={onJump} />}
      {/* No return value after printed output: nothing to add. */}
      {run.ok && !(run.result?.t === "undef" && (run.log.length > 0 || run.warnings.length > 0)) && (
        <div className={run.line !== undefined ? "result result-line" : "result"}>
          <div className="result-label">Result</div>
          <div className="result-tree">
            <JsonTree node={run.result ?? { t: "undef" }} />
          </div>
        </div>
      )}
      {run.changes !== undefined && !(run.line !== undefined && quiet(run.changes)) && (
        <Changes report={run.changes} onSelect={onSelect} />
      )}
    </>
  );
}

/** A console line that changed nothing says nothing about it. */
const quiet = (report: ChangeReport | null) => report !== null && report.changed + report.created + report.deleted === 0;

function LineEcho({ line }: { line: string }) {
  return (
    <div className="log-line log-echo">
      <span className="log-icon" aria-hidden="true">
        ›
      </span>
      <span className="log-text">{line}</span>
    </div>
  );
}

/**
 * One line of JavaScript under the output, run with ↩ without touching the
 * editor. ↑ and ↓ go through the lines typed before (kept in this browser).
 */
function ConsoleLine({ running, onLine }: { running: boolean; onLine: Props["onLine"] }) {
  const [text, setText] = useState("");
  const lines = useRef<string[]>(loadLines());
  /** Where ↑/↓ are in `lines`; lines.length is the line being typed. */
  const at = useRef(lines.current.length);
  /** What was typed before ↑, to come back to with ↓. */
  const draft = useRef("");
  const go = (to: number) => {
    if (to < 0 || to > lines.current.length) return;
    if (at.current === lines.current.length) draft.current = text;
    at.current = to;
    setText(to === lines.current.length ? draft.current : lines.current[to]);
  };
  return (
    <div className={running ? "console-line running" : "console-line"}>
      <span className="console-prompt" aria-hidden="true">
        ›
      </span>
      <input
        type="text"
        className="console-input"
        aria-label="Console line"
        placeholder="One line of JavaScript · ↩ runs it · ↑ earlier lines · _ is the last result"
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          at.current = lines.current.length;
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
            e.preventDefault();
            const line = text.trim();
            if (!line || !onLine(line)) return;
            lines.current = addLine(lines.current, line);
            at.current = lines.current.length;
            draft.current = "";
            setText("");
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            go(at.current - 1);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            go(at.current + 1);
          } else if (e.key === "Escape" && text) {
            e.preventDefault();
            e.stopPropagation();
            setText("");
            at.current = lines.current.length;
          }
        }}
      />
    </div>
  );
}

function Status({
  running,
  phase,
  startedAt,
  run,
}: {
  running: boolean;
  phase: Props["phase"];
  startedAt: number;
  run: RunView | null;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [running]);
  if (running) {
    const s = Math.floor((now - startedAt) / 1000);
    return (
      <span className="status status-running">
        <span className="spinner" aria-hidden="true" />{" "}
        {phase === "listening"
          ? "Listening · Stop ends it"
          : phase === "layout" && s >= 1
            ? `Waiting for Penpot… ${s} s`
            : `Running…${s >= 1 ? ` ${s} s` : ""}`}
      </span>
    );
  }
  if (!run) return <span className="status">Output</span>;
  const ms = `${run.ms} ms`;
  if (run.ok) return <span className="status status-ok">✓ Done · {ms}</span>;
  if (run.error?.name === "Stopped") return <span className="status status-stopped">■ Stopped · {ms}</span>;
  return (
    <span className="status status-error">
      ✕ {run.error?.name ?? "Error"} · {ms}
    </span>
  );
}

const LEVEL_ICON: Record<LogEntry["level"], string> = {
  log: "",
  info: "i",
  warn: "!",
  error: "✕",
  debug: "·",
};

function LogLine({ entry }: { entry: LogEntry }) {
  return (
    <div className={`log-line log-${entry.level}`} style={{ paddingInlineStart: 8 + entry.depth * 14 }}>
      <span className="log-icon" aria-hidden="true">
        {LEVEL_ICON[entry.level]}
      </span>
      <span className="log-text">
        {entry.parts.map((part, i) => (
          <LogPart key={i} part={part} />
        ))}
      </span>
    </div>
  );
}

function LogPart({ part }: { part: SNode }) {
  if (part.t === "prim" && typeof part.v === "string") return <span className="log-part">{part.v}</span>;
  if (isExpandable(part)) {
    return (
      <span className="log-part log-tree">
        <JsonTree node={part} startOpen={false} />
      </span>
    );
  }
  return (
    <span className="log-part">
      <Leaf node={part} />
    </span>
  );
}

function SliderBlock({
  input,
  onChange,
  onClose,
}: {
  input: SliderInput;
  onChange: Props["onSlider"];
  onClose: Props["onSliderClose"];
}) {
  const [value, setValue] = useState(input.value);
  return (
    <div className="ask-block slider-block" role="group" aria-label={input.label}>
      <div className="slider-head">
        <span className="ask-question">{input.label}</span>
        <output className="slider-value">{Number(value.toFixed(6))}</output>
        <button type="button" className="icon-button" onClick={() => onClose(input.inputId)} aria-label={`Close ${input.label}`}>
          Done
        </button>
      </div>
      <input
        type="range"
        className="slider-input"
        min={input.min}
        max={input.max}
        step={input.step}
        value={value}
        aria-label={input.label}
        onChange={(e) => {
          const v = Number(e.target.value);
          setValue(v);
          onChange(input.inputId, v);
        }}
      />
    </div>
  );
}

function AskBlock({ ask, onAnswer }: { ask: Ask; onAnswer: Props["onAnswer"] }) {
  const [text, setText] = useState(ask.initial ?? "");
  const confirm = ask.kind === "confirm";
  return (
    <div
      className="ask-block"
      role="dialog"
      aria-label="Question from the script"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onAnswer(confirm ? false : null);
        }
      }}
    >
      <div className="ask-question">{ask.question}</div>
      {!confirm && (
        <input
          className="input ask-input"
          type={ask.secret ? "password" : "text"}
          autoComplete="off"
          value={text}
          autoFocus
          aria-label={ask.question}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onAnswer(text);
          }}
        />
      )}
      <div className="ask-actions">
        <button
          type="button"
          data-appearance="primary"
          className="compact"
          autoFocus={confirm}
          onClick={() => onAnswer(confirm ? true : text)}
        >
          {confirm ? "Yes" : "OK"}
        </button>
        <button
          type="button"
          data-appearance="secondary"
          className="compact"
          onClick={() => onAnswer(confirm ? false : null)}
        >
          {confirm ? "No" : "Cancel"}
        </button>
      </div>
    </div>
  );
}

function ErrorBlock({ error, onJump }: { error: NonNullable<RunView["error"]>; onJump: Props["onJump"] }) {
  // Stop is no failure (it is how a listening script ends): the status says
  // it; only a reason worth reading (the time limit) shows, without a stack.
  const stopped = error.name === "Stopped";
  const problems = stopped
    ? error.problems.filter((p) => p.message !== "Stopped." || p.line !== undefined)
    : error.problems;
  if (problems.length === 0) return null;
  return (
    <div className={stopped ? "error-block stopped" : "error-block"} role={stopped ? "status" : "alert"}>
      {problems.map((p, i) => (
        <div key={i} className="error-line">
          <span className="error-message">{stopped ? p.message : `${error.name}: ${p.message}`}</span>
          {p.line !== undefined && (
            <button type="button" className="link-button" onClick={() => onJump(p.line!, p.column)}>
              line {p.line}
              {p.column !== undefined ? `, column ${p.column}` : ""}
            </button>
          )}
        </div>
      ))}
      {!stopped && error.stack && (
        <details className="error-stack">
          <summary>Stack</summary>
          <pre>{error.stack}</pre>
        </details>
      )}
    </div>
  );
}

const KIND_MARK = { changed: "~", created: "+", deleted: "−" } as const;

/** The layers a run changed: click one to select it in Penpot. */
function Changes({ report, onSelect }: { report: ChangeReport | null; onSelect: Props["onSelect"] }) {
  if (report === null) {
    return (
      <div className="changes">
        <div className="result-label">Changes</div>
        <p className="changes-note">This file has too many layers to compare; no list of changes.</p>
      </div>
    );
  }
  const total = report.changed + report.created + report.deleted;
  if (total === 0) {
    return (
      <div className="changes">
        <div className="result-label">Changes</div>
        <p className="changes-note">No layer changed{report.scope === "page" ? " on this page" : ""}.</p>
      </div>
    );
  }
  const counts = [
    report.changed && `${report.changed} changed`,
    report.created && `${report.created} created`,
    report.deleted && `${report.deleted} deleted`,
  ].filter(Boolean);
  const pages = new Set(report.items.map((i) => i.page));
  const selectable = report.items.filter((i) => i.kind !== "deleted");
  const firstPage = selectable[0]?.page;
  return (
    <details className="changes" open={report.items.length <= 12}>
      <summary>
        <span className="result-label">Changes</span> <span className="changes-count">{counts.join(" · ")}</span>
        {report.scope === "page" && <span className="changes-count"> (this page)</span>}
        {selectable.length > 0 && (
          <button
            type="button"
            className="link-button changes-select"
            onClick={(e) => {
              e.preventDefault();
              onSelect(selectable.filter((i) => i.page === firstPage).map((i) => i.id), firstPage);
            }}
            title={pages.size > 1 ? "Selects those on the first page listed" : "Selects them in Penpot"}
          >
            Select
          </button>
        )}
      </summary>
      <ul className="changes-list">
        {report.items.map((item) => (
          <li key={`${item.kind}:${item.id}`} className={`change change-${item.kind}`}>
            <button
              type="button"
              className="change-item"
              disabled={item.kind === "deleted"}
              onClick={() => onSelect([item.id], item.page)}
              title={item.kind === "deleted" ? "Deleted" : "Select it in Penpot"}
            >
              <span className="change-mark" aria-label={item.kind}>
                {KIND_MARK[item.kind]}
              </span>
              <span className="change-name">{item.name}</span>
              <span className="change-type">
                {item.type}
                {pages.size > 1 ? ` · ${item.pageName}` : ""}
                {item.inside ? ` · ${item.inside} inside` : ""}
              </span>
            </button>
            {item.props && (
              <div className="change-props">
                {item.props.map((p) => (
                  <span key={p.key} className="change-prop">
                    {p.key} <span className="change-from">{p.from}</span> → {p.to}
                  </span>
                ))}
              </div>
            )}
          </li>
        ))}
        {report.truncated > 0 && <li className="changes-note">… and {report.truncated} more</li>}
      </ul>
    </details>
  );
}
