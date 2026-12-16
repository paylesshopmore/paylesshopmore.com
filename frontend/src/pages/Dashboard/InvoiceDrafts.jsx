// src/pages/Dashboard/InvoiceDrafts.jsx
//
// READ THIS FIRST
// ---------------
// "Drafts": our own invoices that have not been sent yet and can still be
// changed by hand in the invoice editor. No AI is involved here - the AI page
// is Document review, which is about documents that came in from outside.
//
// The server decides what counts as a draft (?status=drafts, in
// backend/staff/views.py). Once an invoice is sent it leaves this list and is
// only on the Invoices page.
//
// CONNECTED PAGES  (the whole map: docs/WEBSITE-MAP.md)
//   Address:      /dashboard/invoice-drafts
//   Who can open: office staff
//   Links to:     /dashboard/invoices/new, /dashboard/invoices/:id/edit
//   Linked from:  the dashboard sidebar
//   Backend:      api/staff.js (listInvoices)

import { useState } from 'react';
import { Link } from 'react-router-dom';
import Loading from '../../components/Loading/Loading';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import { listInvoices } from '../../api/staff';
import { deleteInvoice } from '../../api/invoiceEditor';
import { useCollection } from './useCollection';
import { formatDate, formatMoney } from './format';
import { Banner, Empty, Pagination, SearchInput, StatusBadge, Toolbar } from './ui';
import { labelFor, usePageText } from './usePageText';
import styles from './Dashboard.module.css';

export default function InvoiceDrafts() {
  const d = usePageText('invoices');
  const c = usePageText('common');
  const list = useCollection(listInvoices, { status: 'drafts' });
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  async function remove(invoice) {
    const values = { number: invoice.number, customer: invoice.customer };
    if (!window.confirm(d('confirmDelete', values))) return;

    setBusyId(invoice.id);
    setError('');
    try {
      await deleteInvoice(invoice.id);
      list.removeRow(invoice.id);
    } catch {
      setError(d('deleteFailed'));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <header className={styles.headWithAction}>
        <div>
          <h1 className={styles.title}>{d('draftsTitle')}</h1>
          <p className={styles.subtitle}>{d('draftsSubtitle')}</p>
        </div>
        <Link className={styles.primaryButton} to="/dashboard/invoices/new">
          + {d('newInvoice')}
        </Link>
      </header>

      <Toolbar>
        <SearchInput
          value={list.searchInput}
          onChange={list.setSearchInput}
          label={d('searchLabel')}
          placeholder={d('searchPlaceholder')}
        />
      </Toolbar>

      <Banner tone="error">{error}</Banner>

      {list.state === 'loading' && <Loading inline />}
      {list.state === 'error' && <ConnectionError inline onRetry={list.reload} />}

      {list.state === 'ready' &&
        (list.rows.length === 0 ? (
          <Empty>{d('draftsEmpty')}</Empty>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{d('colInvoice')}</th>
                  <th scope="col">{d('customer')}</th>
                  <th scope="col">{d('colDate')}</th>
                  <th scope="col">{d('colAmount')}</th>
                  <th scope="col">{c('status')}</th>
                  <th scope="col">{d('colActions')}</th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((invoice) => (
                  <tr key={invoice.id}>
                    <td>
                      <div className={styles.primaryCell}>{invoice.number}</div>
                      <div className={styles.mutedCell}>{invoice.tracking_number}</div>
                    </td>
                    <td>{invoice.customer}</td>
                    <td className={styles.dateCell}>{formatDate(invoice.dated_on)}</td>
                    <td className={styles.numberCell}>{formatMoney(invoice.value_eur)}</td>
                    <td>
                      <StatusBadge tone={invoice.status === 'pending_review' ? 'attention' : 'off'}>
                        {labelFor(c, 'invoiceStatus', invoice.status, invoice.status_display)}
                      </StatusBadge>
                      {invoice.rejection_reason && (
                        <div className={styles.mutedCell}>{invoice.rejection_reason}</div>
                      )}
                    </td>
                    <td>
                      <div className={styles.rowActions}>
                        <Link className={styles.rowButton} to={`/dashboard/invoices/${invoice.id}/edit`}>
                          {d('edit')}
                        </Link>
                        {invoice.can_delete && (
                          <button
                            type="button"
                            className={styles.deleteButton}
                            disabled={busyId === invoice.id}
                            onClick={() => remove(invoice)}
                          >
                            {d('delete')}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      <Pagination
        page={list.page}
        count={list.count}
        hasNext={list.hasNext}
        hasPrevious={list.hasPrevious}
        onChange={list.setPage}
      />
    </>
  );
}
