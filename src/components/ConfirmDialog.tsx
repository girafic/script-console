/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useEffect, useRef } from "react";

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** The confirm button warns (deleting, discarding). */
  danger?: boolean;
}

/** A yes/no question in the plugin window, instead of the browser's confirm(). */
export function ConfirmDialog({ request, onResult }: { request: ConfirmRequest; onResult: (ok: boolean) => void }) {
  const confirmButton = useRef<HTMLButtonElement>(null);
  useEffect(() => confirmButton.current?.focus(), []);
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
        <div className="confirm-actions">
          <button type="button" data-appearance="secondary" className="compact" onClick={() => onResult(false)}>
            {request.cancelLabel ?? "Cancel"}
          </button>
          <button
            ref={confirmButton}
            type="button"
            data-appearance="primary"
            className={request.danger ? "compact danger" : "compact"}
            onClick={() => onResult(true)}
          >
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </>
  );
}
