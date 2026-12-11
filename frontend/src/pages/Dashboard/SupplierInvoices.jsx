// src/pages/Dashboard/SupplierInvoices.jsx
//
// READ THIS FIRST
// ---------------
// "Leveranciersfacturen": every supplier invoice the customers uploaded, with
// the VAT work on it (backend supplierinvoices/). Four views of the SAME rows:
//
//   Invoices      one row per supplier invoice (and credit note)
//   Per order     grouped by booking + store, then by currency, with totals
//   Per quarter   the spreadsheet-style view: grouped by the INVOICE DATE
//   VAT report    grouped by the TAX PERIOD CONFIRMED BY ACCOUNTING
//
// The totals per group come from the server (exact Decimal arithmetic there):
// total excl. VAT, VAT charged, total incl. VAT and confirmed recoverable VAT.
// A group never mixes currencies. A confirmed amount is only what an authorised
// reviewer approved; an invoice still waiting says "Nog te beoordelen" and is
// counted in "waiting", never as zero. A (possible) duplicate is left out of
// the totals.
//
// An invoice opens in a dialog (supplierInvoice/SupplierInvoicePanel.jsx).
//
// CONNECTED PAGES  (the whole map: docs/WEBSITE-MAP.md)
//   Address:      /dashboard/supplier-invoices
//   Who can open: office staff (confirming VAT: admins)
//   Links to:     nothing
//   Linked from:  the dashboard sidebar, and Document review (supplier invoices)
//   Backend:      api/supplierInvoices.js

import { useCallback, useEffect, useState } from 'react';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import HelpDialog from '../../components/HelpDialog/HelpDialog';
import Loading from '../../components/Loading/Loading';
import { getSupplierInvoiceSummary, listSupplierInvoices } from '../../api/supplierInvoices';
import { formatDate } from './format';
import { showMoney } from './supplierInvoice/money';
import SupplierInvoicePanel from './supplierInvoice/SupplierInvoicePanel';
import { Empty, SearchInput, StatusBadge, Toolbar } from './ui';
import { usePageText } from './usePageText';
import dash from './Dashboard.module.css';
import styles from './supplierInvoice/SupplierInvoice.module.css';

const VIEWS = ['invoices', 'order', 'quarter', 'vat'];
const TONES = { reviewed: 'done', needs_review: 'attention', failed: 'attention', queued: 'progress', reading: 'progress' };

/** The columns every table shows for one invoice. */
function InvoiceRows({ rows, onOpen, d }) {
  return rows.map((row) => (
    <tr key={row.id} className={dash.rowOpens} onClick={() => onOpen(row.id)} data-invoice={row.id}>
      <td>
        <div className={dash.primaryCell}>{row.supplier_name || '—'}</div>
        <div className={dash.mutedCell}>
          {row.invoice_number || '—'} · {row.kind === 'credit_note' ? d('kind.credit_note') : d('kind.invoice')}
        </div>
      </td>
      <td>
        {row.shipping_number || `#${row.booking_id}`}
        <div className={dash.mutedCell}>{[row.shop_name, row.order_number].filter(Boolean).join(' · ')}</div>
      </td>
      <td>{row.invoice_date ? formatDate(row.invoice_date) : '—'}</td>
      <td className={styles.num}>{showMoney(row.total_excl, row.currency)}</td>
      <td className={styles.num}>{showMoney(row.vat_charged, row.currency)}</td>
      <td className={styles.num}>{showMoney(row.total_incl, row.currency)}</td>
      <td className={`${styles.num} ${row.confirmed_recoverable === null ? styles.waiting : ''}`}>
        {/* "Nog te beoordelen" until a reviewer has decided; never 0. */}
        {row.confirmed_recoverable === null ? d('notYetReviewed') : showMoney(row.confirmed_recoverable, row.currency)}
      </td>
      <td>
        <StatusBadge tone={TONES[row.status] ?? 'neutral'}>{d(`status.${row.status}`)}</StatusBadge>
        {!row.counts_in_totals && <div className={dash.mutedCell}>{d('notCounted')}</div>}
      </td>
    </tr>
  ));
}

function Head({ d }) {
  return (
    <thead>
      <tr>
        <th scope="col">{d('colInvoice')}</th>
        <th scope="col">{d('colOrder')}</th>
        <th scope="col">{d('colDate')}</th>
        <th scope="col">{d('colExcl')}</th>
        <th scope="col">{d('colVat')}</th>
        <th scope="col">{d('colIncl')}</th>
        <th scope="col">{d('colRecoverable')}</th>
        <th scope="col">{d('colStatus')}</th>
      </tr>
    </thead>
  );
}

/** The totals of one group, as the server worked them out. */
function TotalsRow({ totals, currency, d }) {
  return (
    <tr className={styles.totalsRow}>
      <td colSpan={3}>
        {d('totals')} ({currency}) · {d('invoiceCount', { count: totals.invoice_count })}
        {totals.awaiting_review > 0 && <> · {d('waiting', { count: totals.awaiting_review })}</>}
        {totals.excluded_duplicates > 0 && <> · {d('duplicatesLeftOut', { count: totals.excluded_duplicates })}</>}
        {totals.incomplete > 0 && <> · {d('incomplete', { count: totals.incomplete })}</>}
      </td>
      <td className={styles.num}>{showMoney(totals.total_excl, currency)}</td>
      <td className={styles.num}>{showMoney(totals.vat_charged, currency)}</td>
      <td className={styles.num}>{showMoney(totals.total_incl, currency)}</td>
      <td className={styles.num}>{showMoney(totals.confirmed_recoverable, currency)}</td>
      <td>
        {d('resolved')}: {showMoney(totals.resolved_vat, currency)}
      </td>
    </tr>
  );
}

function Groups({ summary, onOpen, d }) {
  if (summary.groups.length === 0) return <Empty>{d('empty')}</Empty>;
  return (
    <>
      {summary.groups.map((group) => (
        <section
          key={`${group.booking_id}-${group.order_id}-${group.period}-${group.currency}`}
          className={styles.group}
          aria-label={`${group.label} ${group.sub_label}`}
        >
          <h2>
            {group.label}
            {group.sub_label ? ` · ${group.sub_label}` : ''} · {group.currency}
          </h2>
          <div className={dash.tableWrap}>
            <table className={dash.table}>
              <Head d={d} />
              <tbody>
                <InvoiceRows rows={group.invoices} onOpen={onOpen} d={d} />
                <TotalsRow totals={group.totals} currency={group.currency} d={d} />
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </>
  );
}

export default function SupplierInvoices() {
  const d = usePageText('supplierInvoices');
  const [view, setView] = useState('invoices');
  const [search, setSearch] = useState('');
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [state, setState] = useState({ status: 'loading', rows: [], summary: null });
  const [openId, setOpenId] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    const load =
      view === 'invoices'
        ? listSupplierInvoices({ search }).then((data) => ({ rows: data.results, summary: null }))
        : getSupplierInvoiceSummary(view, { year: view === 'order' ? '' : year }).then((summary) => ({ rows: [], summary }));
    load
      .then((data) => live && setState({ status: 'ready', ...data }))
      .catch(() => live && setState({ status: 'error', rows: [], summary: null }));
    return () => {
      live = false;
    };
  }, [view, search, year, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  return (
    <>
      <header className={dash.head}>
        <h1 className={dash.title}>{d('title')}</h1>
        <p className={dash.subtitle}>{d('subtitle')}</p>
      </header>

      <div className={styles.tabs} role="group" aria-label={d('views')}>
        {VIEWS.map((name) => (
          <button
            key={name}
            type="button"
            className={styles.tab}
            aria-pressed={view === name}
            onClick={() => {
              setState((current) => ({ ...current, status: 'loading' }));
              setView(name);
            }}
          >
            {d(`view.${name}`)}
          </button>
        ))}
      </div>

      <Toolbar>
        {view === 'invoices' && (
          <SearchInput value={search} onChange={setSearch} label={d('searchLabel')} placeholder={d('searchPlaceholder')} />
        )}
        {(view === 'quarter' || view === 'vat') && (
          <label>
            {d('year')}
            <input
              className={dash.docInput}
              value={year}
              inputMode="numeric"
              maxLength={4}
              onChange={(event) => setYear(event.target.value.replace(/\D/g, ''))}
            />
          </label>
        )}
      </Toolbar>
      {view === 'quarter' && <p className={styles.muted}>{d('quarterHint')}</p>}
      {view === 'vat' && <p className={styles.muted}>{d('vatHint')}</p>}

      {state.status === 'loading' && <Loading inline />}
      {state.status === 'error' && <ConnectionError inline onRetry={reload} />}

      {state.status === 'ready' && view === 'invoices' &&
        (state.rows.length === 0 ? (
          <Empty>{d('empty')}</Empty>
        ) : (
          <div className={dash.tableWrap}>
            <table className={dash.table}>
              <Head d={d} />
              <tbody>
                <InvoiceRows rows={state.rows} onOpen={setOpenId} d={d} />
              </tbody>
            </table>
          </div>
        ))}

      {state.status === 'ready' && view !== 'invoices' && state.summary && (
        <>
          <Groups summary={state.summary} onOpen={setOpenId} d={d} />
          {Object.keys(state.summary.grand_totals).length > 0 && (
            <section className={styles.group} aria-label={d('grandTotals')}>
              <h2>{d('grandTotals')}</h2>
              <div className={dash.tableWrap}>
                <table className={dash.table}>
                  <Head d={d} />
                  <tbody>
                    {Object.entries(state.summary.grand_totals).map(([currency, totals]) => (
                      <TotalsRow key={currency} totals={totals} currency={currency} d={d} />
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {openId && (
        <HelpDialog open extraWide onClose={() => setOpenId(null)} title={d('title')} closeLabel={d('close')} doneLabel={d('close')}>
          <SupplierInvoicePanel invoiceId={openId} onChanged={reload} />
        </HelpDialog>
      )}
    </>
  );
}
