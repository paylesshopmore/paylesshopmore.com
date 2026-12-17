// src/pages/Dashboard/supplierInvoice/OverviewFilters.jsx
//
// The filter bar and the totals of the Supplier invoices overview.
//
//   * Filters work together (supplier, customer, dates, year, quarter, search)
//     and live in the page address, so a filtered view can be bookmarked or
//     sent to somebody. "Clear filters" empties them all.
//   * The totals come from the SERVER, over every invoice the filters match
//     (not only the rows on screen). Tick rows and only those are totalled.
//     One total per currency: currencies are never added or converted.
//   * Only reviewed invoices count unless "include invoices not reviewed yet"
//     is on. Credit notes are subtracted. What was left out is listed by reason.
//
// The browser adds nothing up.

import { useEffect, useState } from 'react';
import { getSupplierInvoiceTotals, searchInvoiceCustomers } from '../../../api/supplierInvoices';
import { Banner } from '../ui';
import { showMoney } from './money';
import { hasFilters, serverFilters } from './filterParams';
import dash from '../Dashboard.module.css';
import styles from './SupplierInvoice.module.css';

function CustomerFilter({ filters, onChange, d }) {
  const [search, setSearch] = useState('');
  const [people, setPeople] = useState([]);

  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      searchInvoiceCustomers(search.trim())
        .then((rows) => live && setPeople(rows))
        .catch(() => live && setPeople([]));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [search]);

  return (
    <>
      <label>
        {d('findCustomer')}
        <input className={dash.docInput} type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      <label>
        {d('filterCustomer')}
        <select
          className={dash.docInput}
          value={filters.customer}
          onChange={(event) => {
            const chosen = people.find((person) => String(person.id) === event.target.value);
            onChange({ customer: event.target.value, customer_name: chosen ? chosen.name : '' });
          }}
        >
          <option value="">{d('allCustomers')}</option>
          {filters.customer && !people.some((person) => String(person.id) === filters.customer) && (
            <option value={filters.customer}>{filters.customer_name || `#${filters.customer}`}</option>
          )}
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

export function FilterBar({ filters, onChange, onClear, isAdmin, d }) {
  return (
    <div className={styles.filterBar} role="group" aria-label={d('filtersTitle')}>
      <label>
        {d('filterSupplier')}
        <input className={dash.docInput} value={filters.supplier} onChange={(event) => onChange({ supplier: event.target.value })} />
      </label>
      {isAdmin && <CustomerFilter filters={filters} onChange={onChange} d={d} />}
      <label>
        {d('filterFrom')}
        <input className={dash.docInput} type="date" value={filters.from} onChange={(event) => onChange({ from: event.target.value })} />
      </label>
      <label>
        {d('filterTo')}
        <input className={dash.docInput} type="date" value={filters.to} onChange={(event) => onChange({ to: event.target.value })} />
      </label>
      <label>
        {d('filterYear')}
        <input
          className={dash.docInput}
          value={filters.year}
          inputMode="numeric"
          maxLength={4}
          onChange={(event) => onChange({ year: event.target.value.replace(/\D/g, ''), ...(event.target.value ? {} : { q: '' }) })}
        />
      </label>
      <label>
        {d('filterQuarter')}
        <select className={dash.docInput} value={filters.q} disabled={filters.year.length !== 4} onChange={(event) => onChange({ q: event.target.value })}>
          <option value="">{d('quarterAll')}</option>
          {[1, 2, 3, 4].map((number) => (
            <option key={number} value={number}>{`Q${number}`}</option>
          ))}
        </select>
      </label>
      {hasFilters(filters) && (
        <button type="button" className={dash.rowButton} onClick={onClear}>
          {d('clearFilters')}
        </button>
      )}
    </div>
  );
}

const REASONS = [
  ['duplicates', 'leftDuplicates'],
  ['not_read', 'leftNotRead'],
  ['not_reviewed', 'leftNotReviewed'],
  ['unknown_currency', 'leftUnknownCurrency'],
  ['missing_amounts', 'leftMissingAmounts'],
];

/** The server's totals for the filtered (or ticked) invoices. */
export function OverviewTotals({ filters, ids, matching, onToggleUnreviewed, d }) {
  const [state, setState] = useState({ status: 'loading', data: null });
  const filterKey = JSON.stringify(serverFilters(filters));
  const idsKey = ids.join(',');

  useEffect(() => {
    let live = true;
    getSupplierInvoiceTotals({ ...JSON.parse(filterKey), ids: idsKey, include_unreviewed: filters.unreviewed ? '1' : '' })
      .then((data) => live && setState({ status: 'ready', data }))
      .catch(() => live && setState({ status: 'error', data: null }));
    return () => {
      live = false;
    };
  }, [filterKey, idsKey, filters.unreviewed]);

  const { data } = state;
  return (
    <section className={styles.group} aria-label={d('totalsTitle')}>
      <h2>{d('totalsTitle')}</h2>
      <p className={styles.muted}>{ids.length > 0 ? d('totalsSelected', { count: ids.length }) : d('totalsAll', { count: matching })}</p>
      <label>
        <input type="checkbox" checked={filters.unreviewed} onChange={(event) => onToggleUnreviewed(event.target.checked)} /> {d('includeUnreviewed')}
      </label>
      {state.status === 'error' && <Banner tone="error">{d('totalsFailed')}</Banner>}
      {data && (
        <>
          {data.totals.length === 0 ? (
            <p>{d('totalsNone')}</p>
          ) : (
            <div className={dash.tableWrap}>
              <table className={dash.table}>
                <thead>
                  <tr>
                    <th scope="col">{d('colCurrency')}</th>
                    <th scope="col">{d('colInvoices')}</th>
                    <th scope="col">{d('colExcl')}</th>
                    <th scope="col">{d('colVat')}</th>
                    <th scope="col">{d('colIncl')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.totals.map((row) => (
                    <tr key={row.currency} className={styles.totalsRow}>
                      <th scope="row">{row.currency}</th>
                      <td>
                        {row.invoice_count}
                        {row.credit_notes > 0 && <span className={styles.muted}> · {d('creditsSubtracted', { count: row.credit_notes })}</span>}
                      </td>
                      <td className={styles.num}>{showMoney(row.total_excl, row.currency)}</td>
                      <td className={styles.num}>{showMoney(row.total_vat, row.currency)}</td>
                      <td className={styles.num}>{showMoney(row.total_incl, row.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.excluded_count > 0 && (
            <p className={styles.muted}>
              {d('leftOut', { count: data.excluded_count })}{' '}
              {REASONS.filter(([key]) => data.excluded[key] > 0)
                .map(([key, text]) => d(text, { count: data.excluded[key] }))
                .join(' · ')}
            </p>
          )}
        </>
      )}
    </section>
  );
}
