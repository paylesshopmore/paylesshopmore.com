// src/pages/Profile/useMyInvoices.js
//
// The signed-in customer's sent invoices (and, through useLiveList, their
// offers), kept up to date while the profile page is open. "My invoices" only
// exists when there is an invoice to show, so the list is asked for again:
//
//   - every POLL_MS while the tab is visible, and on coming back to the tab,
//     so an invoice the office sends (or withdraws) makes the section appear
//     (or disappear) without reloading the page;
//   - whenever `refreshKey` changes (the page's retry button, or a click on a
//     "your invoice is ready" notification while already on this page).

import { useCallback, useEffect, useRef, useState } from 'react';
import { listInvoices } from '../../api/invoices';

export const POLL_MS = 60 * 1000;

/**
 * @param {() => Promise<object[]>} load  fetches the list; the same function
 *   on every render
 * @param {string} refreshKey  a new value asks for the list again
 * @returns {{ rows: object[], state: 'loading'|'ready'|'error', reload: () => void }}
 */
export function useLiveList(load, refreshKey) {
  const [rows, setRows] = useState([]);
  const [state, setState] = useState('loading');
  // The number of the latest request. An answer to an older one is ignored, so
  // a slow response cannot bring back a list that has since changed.
  const latest = useRef(0);

  const reload = useCallback(() => {
    latest.current += 1;
    const request = latest.current;

    load().then(
      (loaded) => {
        if (request !== latest.current) return;
        setRows(loaded);
        setState('ready');
      },
      () => {
        if (request !== latest.current) return;
        // A failed refresh keeps the list already on screen. Only a first
        // load that never succeeded is reported as an error.
        setState((current) => (current === 'ready' ? current : 'error'));
      },
    );
  }, [load]);

  useEffect(() => {
    reload();
  }, [reload, refreshKey]);

  useEffect(() => {
    function refreshIfVisible() {
      if (document.visibilityState === 'visible') reload();
    }
    const timer = window.setInterval(refreshIfVisible, POLL_MS);
    document.addEventListener('visibilitychange', refreshIfVisible);
    window.addEventListener('focus', refreshIfVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshIfVisible);
      window.removeEventListener('focus', refreshIfVisible);
    };
  }, [reload]);

  return { rows, state, reload };
}

/**
 * The customer's invoices, kept up to date.
 * @returns {{ invoices: object[], state: 'loading'|'ready'|'error', reload: () => void }}
 */
export function useMyInvoices(refreshKey) {
  const { rows, state, reload } = useLiveList(listInvoices, refreshKey);
  return { invoices: rows, state, reload };
}
