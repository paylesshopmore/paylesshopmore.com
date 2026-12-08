// src/pages/Warehouse/WarehouseChecks.jsx
//
// CONNECTED PAGES  (the whole map: docs/WEBSITE-MAP.md)
//   Address:      /warehouse/checks?list=duplicates|unassigned|measurements|invoices
//   Who can open: warehouse workers and office staff (the server decides per list)
//   Links to:     /warehouse/intake?sheet=:id, /warehouse/assign/:id, /warehouse/packages/:id
//   Linked from:  the numbers on the warehouse home page
//   Backend:      api/warehouseChecks.js
//
// One page for the four checks. Each row says what is wrong and has the button
// that fixes it. Deciding about a duplicate is recorded under your account.

import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { decideDuplicate, getCheckList } from '../../api/warehouseChecks';
import { useAuth } from '../../auth/useAuth';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import Loading from '../../components/Loading/Loading';
import { canManageWarehouse } from '../Dashboard/managerAccess';
import { Banner, Empty, StatusBadge } from '../Dashboard/ui';
import styles from '../Dashboard/Dashboard.module.css';
import { usePageText } from '../Dashboard/usePageText';
import own from './Manager.module.css';

const LISTS = ['duplicates', 'unassigned', 'measurements', 'invoices'];

/** "Intake 007 · PLSM-00012 · Maria Martina" */
function Title({ row }) {
  const w = usePageText('warehouseChecks');
  return (
    <span className={own.itemTitle}>
      {[row.number && w('intake', { number: row.number }), row.reference, row.customer].filter(Boolean).join(' · ')}
    </span>
  );
}

function Received({ row }) {
  const w = usePageText('warehouseChecks');
  return (
    <span className={own.itemNote}>
      {[row.courier, row.tracking_number, row.received_on ? w('received', { date: row.received_on }) : w('noDate')]
        .filter(Boolean)
        .join(' · ')}
    </span>
  );
}

function DuplicateRow({ row, reviewer, onDecide, busy }) {
  const w = usePageText('warehouseChecks');
  return (
    <li className={own.box}>
      <Title row={row} />
      <Received row={row} />
      <Link className={styles.link} to={`/warehouse/intake?sheet=${row.sheet_id}`}>
        {w('openRecord')}
      </Link>
      <ul className={own.list}>
        {row.matches.map((match) => {
          const flagged = match.state === 'duplicate_flagged';
          const decide = (decision) => onDecide(row.sheet_id, decision, match.sheet_id);
          return (
            <li key={match.sheet_id} className={own.candidate}>
              <span className={own.itemMain}>
                <Title row={match} />
                <Received row={match} />
                {flagged && <span className={own.itemNote}>{w('flaggedBy', { name: match.flagged_by })}</span>}
                <Link className={styles.link} to={`/warehouse/intake?sheet=${match.sheet_id}`}>
                  {w('openOther', { number: match.number || match.reference })}
                </Link>
              </span>
              <StatusBadge tone={flagged ? 'off' : 'attention'}>{w(`state.${match.state}`)}</StatusBadge>
              <span className={own.actions}>
                {!flagged && (
                  <button type="button" className={own.button} disabled={busy} onClick={() => decide('duplicate_flagged')}>
                    {w('flag')}
                  </button>
                )}
                {/* A flagged match is a manager's or the office's to settle. */}
                {(reviewer || !flagged) && (
                  <button type="button" className={own.button} disabled={busy} onClick={() => decide('multi_piece')}>
                    {w('multiPiece')}
                  </button>
                )}
                {reviewer && (
                  <>
                    <button type="button" className={own.button} disabled={busy} onClick={() => decide('not_duplicate')}>
                      {w('notDuplicate')}
                    </button>
                    <button type="button" className={own.button} disabled={busy} onClick={() => decide('duplicate')}>
                      {w('isDuplicate')}
                    </button>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </li>
  );
}

function UnassignedRow({ row }) {
  const w = usePageText('warehouseChecks');
  return (
    <li className={own.candidate}>
      <span className={own.itemMain}>
        <Title row={row} />
        <Received row={row} />
        {row.recipient && <span className={own.itemNote}>{row.recipient}</span>}
      </span>
      {row.flagged && <StatusBadge tone="attention">{w('needsReview')}</StatusBadge>}
      <Link className={own.button} to={`/warehouse/assign/${row.sheet_id}`}>
        {w('findCustomer')}
      </Link>
    </li>
  );
}

function MeasurementRow({ row }) {
  const w = usePageText('warehouseChecks');
  const to = row.sheet_id ? `/warehouse/intake?sheet=${row.sheet_id}&step=measure` : `/warehouse/packages/${row.package_id}`;
  return (
    <li className={own.candidate}>
      <span className={own.itemMain}>
        <Title row={row} />
        {row.missing.map((gap) => {
          const fields = gap.fields.map((name) => w(`field.${name}`)).join(', ');
          return (
            <span key={gap.line ?? 'all'} className={own.itemNote}>
              {gap.line ? w('missingLine', { line: gap.line, fields }) : w('missingAll', { fields })}
            </span>
          );
        })}
      </span>
      <Link className={own.button} to={to}>
        {w('openMeasure')}
      </Link>
    </li>
  );
}

function InvoiceRow({ row }) {
  const w = usePageText('warehouseChecks');
  return (
    <li className={own.candidate}>
      <span className={own.itemMain}>
        <Title row={row} />
      </span>
      <StatusBadge tone={row.state === 'needed' ? 'attention' : 'progress'}>{w(`invoiceState.${row.state}`)}</StatusBadge>
      <Link className={own.button} to={`/warehouse/packages/${row.package_id}`}>
        {w('openPackage')}
      </Link>
    </li>
  );
}

export default function WarehouseChecks() {
  const w = usePageText('warehouseChecks');
  const { user } = useAuth();
  const reviewer = Boolean(user?.isStaff) || canManageWarehouse(user);
  const [params, setParams] = useSearchParams();
  const name = LISTS.includes(params.get('list')) ? params.get('list') : LISTS[0];

  // The answer, labelled with the list it is for.
  const [answer, setAnswer] = useState({ name: null, data: null, failed: false });
  const [busy, setBusy] = useState(false);
  const [actionFailed, setActionFailed] = useState(false);

  const load = useCallback(
    () =>
      getCheckList(name).then(
        (data) => setAnswer({ name, data, failed: false }),
        () => setAnswer({ name, data: null, failed: true }),
      ),
    [name],
  );

  useEffect(() => {
    load();
  }, [load]);

  async function decide(sheetId, decision, other) {
    setBusy(true);
    setActionFailed(false);
    try {
      await decideDuplicate(sheetId, decision, other);
      await load();
    } catch {
      setActionFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const current = answer.name === name;
  const rows = current ? answer.data?.results : null;
  const Row = { unassigned: UnassignedRow, measurements: MeasurementRow, invoices: InvoiceRow }[name];

  return (
    <div className={own.area}>
      <header className={styles.head}>
        <h1 className={styles.title}>{w('title')}</h1>
        <p className={styles.subtitle}>{w('subtitle')}</p>
        <Link to="/warehouse" className={styles.link}>
          {w('back')}
        </Link>
      </header>

      <div className={styles.reportTabs} role="group" aria-label={w('tabsLabel')}>
        {LISTS.map((id) => (
          <button
            key={id}
            type="button"
            className={name === id ? `${styles.reportTab} ${styles.reportTabActive}` : styles.reportTab}
            aria-pressed={name === id}
            onClick={() => setParams({ list: id }, { replace: true })}
          >
            {w(`lists.${id}`)}
          </button>
        ))}
      </div>

      {actionFailed && <Banner tone="error">{w('failed')}</Banner>}
      {!current && <Loading inline />}
      {current && answer.failed && <ConnectionError inline onRetry={load} />}
      {rows && rows.length === 0 && <Empty>{w(`empty.${name}`)}</Empty>}
      {rows && rows.length > 0 && (
        <>
          <ul className={own.list}>
            {rows.map((row) =>
              name === 'duplicates' ? (
                <DuplicateRow key={row.sheet_id} row={row} reviewer={reviewer} busy={busy} onDecide={decide} />
              ) : (
                <Row key={row.sheet_id ?? `p${row.package_id}`} row={row} />
              ),
            )}
          </ul>
          {answer.data.count > rows.length && (
            <p className={own.muted}>{w('showing', { shown: rows.length, count: answer.data.count })}</p>
          )}
        </>
      )}
    </div>
  );
}
