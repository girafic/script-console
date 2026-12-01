/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useEffect, useRef, useState } from "react";

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** The confirm button warns (deleting, discarding). */
  danger?: boolean;
  /** Ask for a line of text too (an address, say); the answer comes as `text`. */
  input?: { label: string; placeholder?: string };
}

/** A yes/no question in the plugin window, instead of the browser's confirm(). */
export function ConfirmDialog({
  request,
  onResult,
}: {
  request: ConfirmRequest;
  onResult: (ok: boolean, text?: string) => void;
}) {
  const confirmButton = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  useEffect(() => (request.input ? field.current : confirmButton.current)?.focus(), [request.input]);
  return (
    <>
      <div className="dialog-backdrop" onClick={() => onResult(false)} aria-hidden="true" />
      <div
        className="dialog confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-message"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onResult(false);
          }
        }}
      >
        <div className="dialog-head">
          <h2 id="confirm-title">{request.title}</h2>
        </div>
        <p id="confirm-message" className="confirm-message">
          {request.message}
        </p>
        {request.input && (
          <input
            ref={field}
            className="input confirm-input"
            type="text"
            spellCheck={false}
            aria-label={request.input.label}
            placeholder={request.input.placeholder}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && text.trim()) onResult(true, text.trim());
            }}
          />
        )}
        <div className="confirm-actions">
          <button type="button" data-appearance="secondary" className="compact" onClick={() => onResult(false)}>
            {request.cancelLabel ?? "Cancel"}
          </button>
          <button
            ref={confirmButton}
            type="button"
            data-appearance="primary"
            className={request.danger ? "compact danger" : "compact"}
            disabled={!!request.input && !text.trim()}
            onClick={() => onResult(true, text.trim())}
          >
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </>
  );
}
