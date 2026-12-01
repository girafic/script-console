/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useEffect, useState } from "react";
import type { ParamSpec, ParamValue } from "../editor/params";

interface Props {
  specs: ParamSpec[];
  /** What the user set, by label; a missing label shows the code's value. */
  values: Record<string, ParamValue>;
  onChange: (label: string, value: ParamValue | undefined) => void;
  onReset: () => void;
}

/** A field for each param() in the script, between the toolbar and the editor. */
export function ParamsBar({ specs, values, onChange, onReset }: Props) {
  const changed = specs.some((s) => values[s.label] !== undefined && values[s.label] !== s.value);
  return (
    <div className="params" role="group" aria-label="Script settings">
      {specs.map((spec) => {
        const stored = values[spec.label];
        const value = stored !== undefined && typeof stored === typeof spec.value ? stored : spec.value;
        const set = (v: ParamValue) => onChange(spec.label, v === spec.value ? undefined : v);
        const id = `param-${spec.label.replace(/\W+/g, "-")}`;
        switch (spec.kind) {
          case "boolean":
            return (
              <label key={spec.label} className="param param-check">
                <input type="checkbox" checked={value === true} onChange={(e) => set(e.target.checked)} />
                <span>{spec.label}</span>
              </label>
            );
          case "number":
            return (
              <label key={spec.label} className="param" htmlFor={id}>
                <span>{spec.label}</span>
                <NumberField id={id} spec={spec} value={value as number} onChange={set} />
              </label>
            );
          case "color":
            return (
              <label key={spec.label} className="param" htmlFor={id}>
                <span>{spec.label}</span>
                <input id={id} className="param-color" type="color" value={String(value)} onChange={(e) => set(e.target.value)} />
              </label>
            );
          case "choice":
            return (
              <label key={spec.label} className="param" htmlFor={id}>
                <span>{spec.label}</span>
                <select id={id} className="param-input" value={String(value)} onChange={(e) => set(e.target.value)}>
                  {spec.choices?.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            );
          case "regex":
            return (
              <label key={spec.label} className="param" htmlFor={id} title="A regular expression">
                <span>{spec.label}</span>
                <span className="param-regex">
                  /
                  <input
                    id={id}
                    className="param-input"
                    type="text"
                    spellCheck={false}
                    value={String(value)}
                    onChange={(e) => set(e.target.value)}
                  />
                  /{spec.flags}
                </span>
              </label>
            );
          default:
            return (
              <label key={spec.label} className="param" htmlFor={id}>
                <span>{spec.label}</span>
                <input id={id} className="param-input" type="text" value={String(value)} onChange={(e) => set(e.target.value)} />
              </label>
            );
        }
      })}
      {changed && (
        <button type="button" className="link-button param-reset" onClick={onReset} title="Back to the values in the code">
          Reset
        </button>
      )}
    </div>
  );
}

/** A number field that lets you clear it while typing; it keeps the last number. */
function NumberField({ id, spec, value, onChange }: { id: string; spec: ParamSpec; value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    if (Number(text) !== value) setText(String(value));
    // Only when the value changes from outside (reset, another script).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      id={id}
      className="param-input param-number"
      type="number"
      value={text}
      min={spec.min}
      max={spec.max}
      step={spec.step ?? "any"}
      onChange={(e) => {
        setText(e.target.value);
        const n = e.target.valueAsNumber;
        if (Number.isFinite(n)) onChange(n);
      }}
      onBlur={() => setText(String(value))}
    />
  );
}
