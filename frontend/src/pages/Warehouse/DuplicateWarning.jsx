// src/pages/Warehouse/DuplicateWarning.jsx
//
// On the intake sheet: warns as soon as a scanned or typed tracking number is
// already on another record (same courier). The worker can open that record,
// flag the match for review, or say the two are pieces of one shipment.
// Nothing is merged or deleted. The matching is the server's (warehouse/checks.py).

import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { decideDuplicate, findDuplicates } from '../../api/warehouseChecks';
import { Banner, StatusBadge } from '../Dashboard/ui';
import styles from '../Dashboard/Dashboard.module.css';
import { usePageText } from '../Dashboard/usePageText';
import own from './Manager.module.css';

// Long enough that typing a number is one question, not fifteen.
const PAUSE_MS = 400;

/**
 * @param {object} props
 * @param {number} props.sheetId
 * @param {string} props.trackingNumber as it is in the form right now
 * @param {string} props.courier
 * @param {boolean} props.locked  the sheet cannot be edited
 * @param {() => Promise<boolean>} props.ensureSaved  saves the form first, so
 *   the server judges the number on screen
 */
export default function DuplicateWarning({ sheetId, trackingNumber, courier, locked, ensureSaved }) {
  const w = usePageText('warehouseChecks');
  const navigate = useNavigate();
  const [answer, setAnswer] = useState({ key: '', matches: [] });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const number = (trackingNumber ?? '').trim();
  const key = `${number}|${courier ?? ''}`;

  useEffect(() => {
    if (number.length < 6) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      findDuplicates({ trackingNumber: number, courier: courier ?? '', sheetId })
        .then((data) => !cancelled && setAnswer({ key, matches: data.matches }))
        // No warning is better than a wrong one; the home page counts them too.
        .catch(() => {});
    }, PAUSE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, number, courier, sheetId]);

  const matches = number.length >= 6 && answer.key === key ? answer.matches : [];
  if (matches.length === 0) return null;

  async function decide(decision) {
    setBusy(true);
    setFailed(false);
    try {
      if (!locked && !(await ensureSaved())) return;
      const data = await decideDuplicate(sheetId, decision);
      setAnswer({ key, matches: data.matches });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const open = matches.some((match) => match.state === 'new');

  /** Leaving for the other record must not lose what was typed on this one. */
  async function openRecord(event, to) {
    event.preventDefault();
    if (locked || (await ensureSaved())) navigate(to);
  }

  return (
    <div className={own.box} role="alert">
      <p className={own.itemTitle}>{w('warning')}</p>
      <ul className={own.list}>
        {matches.map((match) => (
          <li key={match.sheet_id} className={own.candidate}>
            <span className={own.itemMain}>
              <span className={own.itemTitle}>{w('intake', { number: match.number || match.reference })}</span>
              <span className={own.itemNote}>
                {match.received_on ? w('received', { date: match.received_on }) : w('noDate')}
              </span>
            </span>
            <StatusBadge tone={match.state === 'new' ? 'attention' : 'neutral'}>{w(`state.${match.state}`)}</StatusBadge>
            <Link
              className={styles.link}
              to={`/warehouse/intake?sheet=${match.sheet_id}`}
              onClick={(event) => openRecord(event, `/warehouse/intake?sheet=${match.sheet_id}`)}
            >
              {w('openRecord')}
            </Link>
          </li>
        ))}
      </ul>
      {open && (
        <p className={own.actions}>
          <button type="button" className={own.button} disabled={busy} onClick={() => decide('duplicate_flagged')}>
            {w('flag')}
          </button>
          <button type="button" className={own.button} disabled={busy} onClick={() => decide('multi_piece')}>
            {w('multiPiece')}
          </button>
        </p>
      )}
      {failed && <Banner tone="error">{w('failed')}</Banner>}
    </div>
  );
}
