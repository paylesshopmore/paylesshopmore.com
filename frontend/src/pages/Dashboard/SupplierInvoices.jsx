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
import { useSearchParams } from 'react-router-dom';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import HelpDialog from '../../components/HelpDialog/HelpDialog';
import Loading from '../../components/Loading/Loading';
import { getSupplierInvoiceSummary, listSupplierInvoices } from '../../api/supplierInvoices';
import { useAuth } from '../../auth/useAuth';
import { formatDate } from './format';
import { showMoney } from './supplierInvoice/money';
import SupplierInvoicePanel from './supplierInvoice/SupplierInvoicePanel';
import UploadInvoiceDialog from './supplierInvoice/UploadInvoiceDialog';
import { FilterBar, OverviewTotals } from './supplierInvoice/OverviewFilters';
import { FILTER_KEYS, readFilters, serverFilters } from './supplierInvoice/filterParams';
import { Empty, SearchInput, StatusBadge, Toolbar } from './ui';
import { usePageText } from './usePageText';
import dash from './Dashboard.module.css';
import styles from './supplierInvoice/SupplierInvoice.module.css';

const VIEWS = ['invoices', 'order', 'quarter', 'vat'];
const TONES = { reviewed: 'done', needs_review: 'attention', failed: 'attention', queued: 'progress', reading: 'progress' };

/** The columns every table shows for one invoice. */
function InvoiceRows({ rows, onOpen, d, selected, onToggle }) {
  return rows.map((row) => (
    <tr key={row.id} className={dash.rowOpens} onClick={() => onOpen(row.id)} data-invoice={row.id}>
      {onToggle && (
        <td onClick={(event) => event.stopPropagation()}>
          <input
            type="checkbox"
            checked={selected.has(row.id)}
            aria-label={d('selectRow', { name: row.invoice_number || row.supplier_name || row.id })}
            onChange={() => onToggle(row.id)}
          />
        </td>
      )}
      <td>
        <div className={dash.primaryCell}>{row.supplier_name || '—'}</div>
        <div className={dash.mutedCell}>
          {row.invoice_number || '—'} · {row.kind === 'credit_note' ? d('kind.credit_note') : d('kind.invoice')}
        </div>
      </td>
      <td>
        {row.booking_id ? row.shipping_number || `#${row.booking_id}` : d('unassigned')}
        <div className={dash.mutedCell}>{[row.customer, row.shop_name, row.order_number].filter(Boolean).join(' · ')}</div>
      </td>
      <td>{row.invoice_date ? formatDate(row.invoice_date) : '—'}</td>
      <td>{row.quarter ? `${row.quarter.replace('-', ' ')} · ${row.year}` : '—'}</td>
      <td className={styles.num}>{showMoney(row.total_excl, row.currency)}</td>
      <td className={styles.num}>{showMoney(row.vat_charged, row.currency)}</td>
      <td className={styles.num}>{showMoney(row.total_incl, row.currency)}</td>
      <td className={`${styles.num} ${row.confirmed_recoverable === null ? styles.waiting : ''}`}>
        {/* "Nog te beoordelen" until a reviewer has decided; never 0. */}
        {row.confirmed_recoverable === null ? d('notYetReviewed') : showMoney(row.confirmed_recoverable, row.currency)}
      </td>
      <td>
        <StatusBadge tone={TONES[row.status] ?? 'neutral'}>{d(`status.${row.status}`)}</StatusBadge>
        {/* A real button for what the whole row already does, so it can be reached with the keyboard too. */}
        {(row.status === 'needs_review' || row.status === 'failed') && (
          <div>
            <button
              type="button"
              className={dash.primaryButton}
              aria-label={d('reviewRow', { name: row.invoice_number || row.supplier_name || row.id })}
              onClick={(event) => {
                event.stopPropagation();
                onOpen(row.id);
              }}
            >
              {d('review')}
            </button>
          </div>
        )}
        {!row.counts_in_totals && <div className={dash.mutedCell}>{d('notCounted')}</div>}
      </td>
    </tr>
  ));
}

function Head({ d, allTicked, onToggleAll }) {
  return (
    <thead>
      <tr>
        {onToggleAll && (
          <th scope="col">
            <input type="checkbox" checked={allTicked} aria-label={d('selectAll')} onChange={onToggleAll} />
          </th>
        )}
        <th scope="col">{d('colInvoice')}</th>
        <th scope="col">{d('colOrder')}</th>
        <th scope="col">{d('colDate')}</th>
        <th scope="col">{d('colQuarter')}</th>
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
      <td colSpan={4}>
        {d('totals')} ({currency === '?' ? d('currencyUnknown') : currency}) · {d('invoiceCount', { count: totals.invoice_count })}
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
            {group.sub_label ? ` · ${group.sub_label}` : ''} · {group.currency === '?' ? d('currencyUnknown') : group.currency}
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
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const search = filters.search;
  const [selected, setSelected] = useState(() => new Set());
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [state, setState] = useState({ status: 'loading', rows: [], summary: null });
  const [openId, setOpenId] = useState(null);
  const [uploading, setUploading] = useState(false);
  const { user } = useAuth();
  const [attempt, setAttempt] = useState(0);

  /** Change some filters; they are kept in the address. Other pieces of the address stay as they are. */
  const changeFilters = useCallback(
    (changes) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(changes)) {
            if (value === '' || value === false || value == null) next.delete(key);
            else next.set(key, value === true ? '1' : String(value));
          }
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  const clearFilters = () =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const key of [...FILTER_KEYS, 'unreviewed']) next.delete(key);
        return next;
      },
      { replace: true },
    );

  // New filters = new rows: ticks from the old rows no longer mean anything.
  const filterKey = JSON.stringify(serverFilters(filters));
  const [seenFilters, setSeenFilters] = useState(filterKey);
  if (seenFilters !== filterKey) {
    setSeenFilters(filterKey);
    setSelected(new Set());
  }
  const toggleRow = (id) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  useEffect(() => {
    let live = true;
    const load =
      view === 'invoices'
        ? listSupplierInvoices(JSON.parse(filterKey)).then((data) => ({ rows: data.results, summary: null }))
        : getSupplierInvoiceSummary(view, { year: view === 'order' ? '' : year }).then((summary) => ({ rows: [], summary }));
    load
      .then((data) => live && setState({ status: 'ready', ...data }))
      .catch(() => live && setState({ status: 'error', rows: [], summary: null }));
    return () => {
      live = false;
    };
  }, [view, filterKey, year, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), [setAttempt]);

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
        {user?.isAdmin && (
          <button type="button" className={dash.primaryButton} onClick={() => setUploading(true)}>
            {d('uploadInvoice')}
          </button>
        )}
        {view === 'invoices' && (
          <SearchInput
            value={search}
            onChange={(value) => changeFilters({ search: value })}
            label={d('searchLabel')}
            placeholder={d('searchPlaceholder')}
          />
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
      {view === 'invoices' && (
        <FilterBar filters={filters} onChange={changeFilters} onClear={clearFilters} isAdmin={Boolean(user?.isAdmin)} d={d} />
      )}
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
              <Head
                d={d}
                allTicked={state.rows.length > 0 && state.rows.every((row) => selected.has(row.id))}
                onToggleAll={() =>
                  setSelected(
                    state.rows.every((row) => selected.has(row.id)) ? new Set() : new Set(state.rows.map((row) => row.id)),
                  )
                }
              />
              <tbody>
                <InvoiceRows rows={state.rows} onOpen={setOpenId} d={d} selected={selected} onToggle={toggleRow} />
              </tbody>
            </table>
          </div>
        ))}

      {view === 'invoices' && state.status === 'ready' && (
        <OverviewTotals
          filters={filters}
          ids={[...selected].sort((a, b) => a - b)}
          matching={state.rows.length}
          onToggleUnreviewed={(checked) => changeFilters({ unreviewed: checked })}
          d={d}
        />
      )}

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

      {uploading && (
        <HelpDialog open onClose={() => setUploading(false)} title={d('uploadInvoice')} closeLabel={d('close')} doneLabel={d('close')}>
          <UploadInvoiceDialog
            onClose={() => setUploading(false)}
            onAdded={(invoice) => {
              setUploading(false);
              setOpenId(invoice.id);
              reload();
            }}
          />
        </HelpDialog>
      )}

      {openId && (
        <HelpDialog open extraWide onClose={() => setOpenId(null)} title={d('title')} closeLabel={d('close')} doneLabel={d('close')}>
          <SupplierInvoicePanel invoiceId={openId} onChanged={reload} />
        </HelpDialog>
      )}
    </>
  );
}
