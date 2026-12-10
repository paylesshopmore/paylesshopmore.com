// src/pages/Dashboard/photoReview/useToast.jsx
//
// A short message at the bottom of the page that goes away by itself, with an
// optional Undo button (used after rejecting a photo).
//
//   const { showToast, toastNode } = useToast(d, reload);
//   showToast({ message: 'Photo rejected', undoLabel: 'Undo', undo: () => api() });
//   ...
//   return <> ...the page... {toastNode} </>;
//
// `d` is the photoReview words; `afterUndo` runs after an Undo was tried, so
// the page can load its list again.

import { useCallback, useEffect, useState } from 'react';
import css from './PhotoReview.module.css';

const TOAST_MS = 12_000;

export default function useToast(d, afterUndo) {
  const [toast, setToast] = useState(null); // { id, message, undoLabel?, undo? }

  // A toast goes away by itself.
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const showToast = useCallback((next) => setToast({ id: Date.now(), ...next }), []);

  async function undoFromToast() {
    const undo = toast.undo;
    setToast(null);
    try {
      await undo();
      showToast({ message: d('undone') });
    } catch {
      showToast({ message: d('undoFailed') });
    }
    afterUndo?.();
  }

  const toastNode = toast ? (
    <div className={css.toast} role="status">
      <span>{toast.message}</span>
      {toast.undo && (
        <button type="button" onClick={undoFromToast}>
          {toast.undoLabel}
        </button>
      )}
      <button type="button" onClick={() => setToast(null)} aria-label={d('dismiss')}>
        ✕
      </button>
    </div>
  ) : null;

  return { showToast, toastNode };
}
