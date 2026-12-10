// src/pages/Dashboard/photoReview/SendDialog.jsx
//
// The last question before photos leave the warehouse: "send N photos to
// <name> <e-mail>?". Nothing is published until "Send to this customer".
//
// `changed` is true when the server found that the photos are now assigned to
// somebody other than the person staff confirmed. The dialog then shows the
// NEW customer with a warning and asks again; it never sends on its own.

import { useEffect, useRef } from 'react';
import css from './PhotoReview.module.css';

export default function SendDialog({ recipient, count, changed, busy, error, onConfirm, onCancel, d }) {
  const cancelRef = useRef(null);

  // Focus "Cancel", the safe button, so Enter cannot send by accident.
  useEffect(() => {
    cancelRef.current?.focus();
  }, [recipient.id]);

  return (
    <div className={css.backdrop} role="presentation" onClick={onCancel}>
      <div
        className={css.dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="send-dialog-title"
        aria-describedby="send-dialog-body"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel();
        }}
      >
        <h2 id="send-dialog-title" className={css.dialogTitle}>
          {changed ? d('confirm.changedTitle') : d('confirm.title')}
        </h2>
        <p id="send-dialog-body" className={changed ? css.dialogWarning : undefined}>
          {changed ? d('confirm.changed', { name: recipient.name, email: recipient.email }) : d('confirm.intro', { notice: d('confirm.notice') })}
        </p>
        <dl className={css.dialogFacts}>
          <div>
            <dt>{d('confirm.name')}</dt>
            <dd>{recipient.name}</dd>
          </div>
          <div>
            <dt>{d('confirm.email')}</dt>
            <dd>{recipient.email}</dd>
          </div>
          <div>
            <dt>{d('confirm.photos')}</dt>
            <dd>{count}</dd>
          </div>
        </dl>
        {error && (
          <p className={css.dialogWarning} role="alert">
            {error}
          </p>
        )}
        <div className={css.dialogButtons}>
          <button ref={cancelRef} type="button" className={css.secondary} onClick={onCancel}>
            {d('cancel')}
          </button>
          <button type="button" className={css.primary} aria-disabled={busy} onClick={() => !busy && onConfirm()}>
            {busy ? d('sending') : d('confirm.send')}
          </button>
        </div>
      </div>
    </div>
  );
}
