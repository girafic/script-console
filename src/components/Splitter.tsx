/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useRef, useState, type ReactNode } from "react";

const KEY = "script-console:split";
const MIN = 0.2;
const MAX = 0.85;

function readSplit(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    return v >= MIN && v <= MAX ? v : 0.6;
  } catch {
    return 0.6;
  }
}

/** Editor on top, output below; drag the bar (or use the arrow keys) to resize. */
export function Splitter({ top, bottom }: { top: ReactNode; bottom: ReactNode }) {
  const [split, setSplit] = useState(readSplit);
  const box = useRef<HTMLDivElement>(null);

  const commit = (value: number) => {
    const v = Math.min(MAX, Math.max(MIN, value));
    setSplit(v);
    try {
      localStorage.setItem(KEY, String(v));
    } catch {
      // Storage may be blocked; the split just isn't remembered.
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = box.current!.getBoundingClientRect();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => commit((ev.clientY - rect.top) / rect.height);
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  };

  return (
    <div className="split" ref={box}>
      <div className="split-top" style={{ flexBasis: `${split * 100}%` }}>
        {top}
      </div>
      <div
        className="split-handle"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize editor and output"
        aria-valuemin={MIN * 100}
        aria-valuemax={MAX * 100}
        aria-valuenow={Math.round(split * 100)}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") commit(split - 0.05);
          if (e.key === "ArrowDown") commit(split + 0.05);
        }}
      />
      <div className="split-bottom">{bottom}</div>
    </div>
  );
}
