/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// param(label, value, options?) inside a script: the value the panel's field
// holds for that label, turned into the type of `value`; else `value`.
// (The panel side, which finds the calls in the code, is editor/params.ts.)

const isRegExp = (v: unknown): v is RegExp => Object.prototype.toString.call(v) === "[object RegExp]";

export function paramValue(given: Record<string, unknown> | undefined, label: unknown, value: unknown): unknown {
  const key = String(label).trim();
  const v = given?.[key];
  if (v === undefined || v === null) return value;
  if (isRegExp(value)) {
    try {
      return new RegExp(String(v), value.flags);
    } catch {
      throw new Error(`param("${key}"): "${String(v)}" is not a valid pattern.`);
    }
  }
  if (typeof value === "number") {
    const n = Number(v);
    return Number.isFinite(n) ? n : value;
  }
  if (typeof value === "boolean") return v === true || v === "true";
  if (typeof value === "string") return String(v);
  return value;
}
