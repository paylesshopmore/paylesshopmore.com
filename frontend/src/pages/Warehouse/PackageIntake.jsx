// src/pages/Warehouse/PackageIntake.jsx
//
// The package's intake sheet, filled in right on the package page. It is the
// same form as on "Intake sheets" (pages/Dashboard/Intake.jsx SheetForm), so
// a change to the form shows up in both places.
//
// A draft starts open, because that is the work to be done. A sheet already
// handed over starts closed, and can be opened to read.

import { useEffect, useRef, useState } from 'react';
import { getIntakeRecipients, getIntakeSheet } from '../../api/staff';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import Loading from '../../components/Loading/Loading';
import { fill } from '../../i18n/fill';
import { useLanguage } from '../../i18n/useLanguage';
import { SheetForm } from '../Dashboard/Intake';
import styles from './Ops.module.css';

const T = 'dashboard.flow.card.';

/**
 * @param {{
 *   sheetId: number,
 *   label: string,
 *   onSaved: () => void,       after every save, so the page can catch up
 *   onDirtyChange: (dirty: boolean) => void,   typing nobody saved yet
 * }} props
 */
export default function PackageIntake({ sheetId, label, onSaved, onDirtyChange }) {
  const { t } = useLanguage();
  const [sheet, setSheet] = useState(null);
  const [recipients, setRecipients] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const box = useRef(null);

  useEffect(() => {
    let live = true;
    getIntakeSheet(sheetId)
      .then((data) => {
        if (!live) return;
        setSheet(data);
        setOpen(!data.released);
        setFailed(false);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    // Who is e-mailed on release. Not knowing is fine: the form says less.
    getIntakeRecipients()
      .then((data) => {
        if (live) setRecipients(data);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [sheetId, attempt]);

  function saved(data) {
    setSheet(data);
    onSaved();
  }

  if (failed) return <ConnectionError inline onRetry={() => setAttempt((n) => n + 1)} />;
  if (!sheet) return <Loading inline />;

  return (
    <details
      ref={box}
      className={styles.disclosure}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <span className={styles.disclosureText}>
          <span className={styles.disclosureTitle}>{fill(t(`${T}intakeTitle`), { label })}</span>
          <span className={styles.disclosureLead}>{t(`${T}intakeLead`)}</span>
        </span>
        <span className={styles.disclosureToggle} aria-hidden="true" />
      </summary>
      <section className={styles.card}>
        <SheetForm
          sheet={sheet}
          recipients={recipients}
          onSaved={saved}
          onReleased={saved}
          onDirtyChange={onDirtyChange}
        />
      </section>
    </details>
  );
}
