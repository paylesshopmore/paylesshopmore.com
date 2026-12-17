// src/pages/Dashboard/supplierInvoice/BookingSupplierInvoices.jsx
//
// READ THIS FIRST
// ---------------
// The "Documents" section of one booking (Dashboard -> Bookings): the supplier
// invoices that belong to it, and for administrators the button
// "Leveranciersfactuur toevoegen" (add supplier invoice).
//
// WHY IT EXISTS
//   Suppliers often e-mail an invoice to the office instead of to the customer.
//   An administrator saves that PDF here, on the booking it belongs to:
//
//     1. choose the PDF (the customer and booking number are already filled in
//        from the booking, they cannot be typed over);
//     2. "Check and continue": the server says whether this exact PDF is already
//        stored, and the next step shows what will be saved;
//     3. "Confirm and save": the PDF is stored as a supplier invoice with the
//        source "Received by e-mail", who added it and when. The existing scan
//        and VAT review start by themselves; the result is under
//        Document review.
//
// WHAT THE CUSTOMER SEES
//   Nothing, until an administrator switches on "Visible to customer" on that
//   invoice. Then the customer can open the PDF on their own booking. The
//   internal note, the amounts and the VAT review are never sent to them.
//
// Who may do what is decided by the server (administrators only); hiding the
// button for other people is tidiness, not security. This list shows no
// amounts: the VAT work stays in Document review.

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiUrl } from '../../../api/client';
import {
  checkSupplierInvoiceUpload,
  listSupplierInvoices,
  shareSupplierInvoice,
  uploadSupplierInvoice,
} from '../../../api/supplierInvoices';
import HelpDialog from '../../../components/HelpDialog/HelpDialog';
import { useAuth } from '../../../auth/useAuth';
import { bookingReference } from '../../../utils/bookingReference';
import { formatDateTime } from '../format';
import { Chip, Field, Group } from '../sheet';
import { Banner } from '../ui';
import { usePageText } from '../usePageText';
import dash from '../Dashboard.module.css';
import styles from './SupplierInvoice.module.css';

/** The server's own sentence when it refused, else `fallback`. */
function reasonFrom(caught, fallback) {
  const fields = caught?.fields ?? {};
  const reason = fields.detail ?? fields.file ?? fields.booking ?? fields.order;
  return reason ? String(Array.isArray(reason) ? reason[0] : reason) : fallback;
}

function AddForm({ booking, d, onClose, onAdded }) {
  // 'form' = choosing the PDF, 'confirm' = "check before saving".
  const [step, setStep] = useState('form');
  const [file, setFile] = useState(null);
  const [orderId, setOrderId] = useState('');
  const [note, setNote] = useState('');
  const [copies, setCopies] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const customer = booking.account?.name ?? booking.sender_name ?? '';
  const reference = bookingReference(booking);

  async function check(event) {
    event.preventDefault();
    setError('');
    if (!file) return setError(d('chooseFile'));
    if (!/\.(pdf|png|jpe?g)$/i.test(file.name)) return setError(d('notPdf'));
    setBusy(true);
    try {
      setCopies(await checkSupplierInvoiceUpload(booking.id, file));
      setStep('confirm');
    } catch (caught) {
      setError(reasonFrom(caught, d('addFailed')));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setError('');
    setBusy(true);
    try {
      const invoice = await uploadSupplierInvoice({ bookingId: booking.id, file, orderId, note: note.trim() });
      onAdded(invoice);
    } catch (caught) {
      setError(reasonFrom(caught, d('addFailed')));
      setBusy(false);
    }
  }

  if (step === 'confirm') {
    return (
      <div>
        <h3>{d('confirmTitle')}</h3>
        <p>{d('confirmText', { file: file.name, booking: reference, customer })}</p>
        <p>{d('confirmSource')}</p>
        {note.trim() && <p>{d('internalNote', { note: note.trim() })}</p>}
        {copies.length > 0 && (
          <Banner tone="error">
            {d('duplicateWarning', { names: copies.map((copy) => `${copy.shipping_number || copy.booking_id}: ${copy.original_name}`).join(', ') })}
          </Banner>
        )}
        {error && <Banner tone="error">{error}</Banner>}
        <div className={dash.docActionRow}>
          <button type="button" className={dash.rowButton} disabled={busy} onClick={() => setStep('form')}>
            {d('back')}
          </button>
          <button type="button" className={dash.primaryButton} disabled={busy} onClick={save}>
            {busy ? d('saving') : d('confirmAndSave')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={check} noValidate>
      <p>{d('addIntro')}</p>
      {/* Filled in from the booking; read-only. */}
      <label className={styles.formLabel}>
        {d('customerLabel')}
        <input className={dash.docInput} value={customer} readOnly />
      </label>
      <label className={styles.formLabel}>
        {d('bookingLabel')}
        <input className={dash.docInput} value={reference} readOnly />
      </label>
      {booking.orders?.length > 0 && (
        <label className={styles.formLabel}>
          {d('storeLabel')}
          <select className={dash.docInput} value={orderId} onChange={(event) => setOrderId(event.target.value)}>
            <option value="">{d('storeNone')}</option>
            {booking.orders.map((order) => (
              <option key={order.id} value={order.id}>
                {order.shop_name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className={styles.formLabel}>
        {d('pdfLabel')}
        <input
          className={styles.fileInput}
          type="file"
          accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </label>
      <label className={styles.formLabel}>
        {d('noteLabel')}
        <textarea
          className={dash.docInput}
          rows={2}
          maxLength={500}
          value={note}
          placeholder={d('notePlaceholder')}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      {error && <Banner tone="error">{error}</Banner>}
      <div className={dash.docActionRow}>
        <button type="button" className={dash.rowButton} onClick={onClose}>
          {d('cancel')}
        </button>
        <button type="submit" className={dash.primaryButton} disabled={busy}>
          {busy ? d('checking') : d('checkAndContinue')}
        </button>
      </div>
    </form>
  );
}

function InvoiceRow({ invoice, isAdmin, d, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function toggle(visible) {
    setBusy(true);
    setError('');
    try {
      onChanged(await shareSupplierInvoice(invoice.id, visible));
    } catch (caught) {
      setError(reasonFrom(caught, d('shareFailed')));
    } finally {
      setBusy(false);
    }
  }

  const byCustomer = invoice.source === 'customer_upload';
  return (
    <li className={styles.bookingRow} data-testid="booking-supplier-invoice">
      <div>
        <button
          type="button"
          className={dash.linkButton}
          onClick={() =>
            fetch(apiUrl(`/staff/supplier-invoices/${invoice.id}/file/`), { credentials: 'include' })
              .then((response) => response.blob())
              .then((blob) => window.open(URL.createObjectURL(blob), '_blank', 'noopener'))
          }
        >
          {d('openPdf')}: {invoice.original_name}
        </button>{' '}
        <Chip tone="off">{d(`sourceLabel.${invoice.source}`)}</Chip>{' '}
        <Chip tone={invoice.status === 'reviewed' ? 'good' : 'off'}>{d(`status.${invoice.status}`)}</Chip>
        {!invoice.counts_in_totals && <Chip tone="bad">{d('possibleDuplicate')}</Chip>}
      </div>
      <p>
        {byCustomer
          ? d('addedByCustomer', { date: formatDateTime(invoice.uploaded_at) })
          : d('addedBy', { name: invoice.uploaded_by || '-', date: formatDateTime(invoice.uploaded_at) })}
      </p>
      {invoice.internal_note && <p>{d('internalNote', { note: invoice.internal_note })}</p>}
      {invoice.confirmed_recoverable == null && <p className={styles.muted}>{d('vatAwaiting')}</p>}
      {invoice.document_job_id && (
        <Link className={dash.linkButton} to={`/dashboard/document-review?open=${invoice.document_job_id}`}>
          {d('openInReview')}
        </Link>
      )}
      {!byCustomer && (
        <div>
          <label>
            <input
              type="checkbox"
              checked={invoice.visible_to_customer}
              disabled={busy || !isAdmin}
              onChange={(event) => toggle(event.target.checked)}
            />{' '}
            {d('visibleToCustomer')}
          </label>
          <p className={styles.muted}>
            {invoice.visible_to_customer && invoice.shared_at
              ? d('sharedOn', { date: formatDateTime(invoice.shared_at) })
              : d('visibleHint')}
          </p>
        </div>
      )}
      {error && <Banner tone="error">{error}</Banner>}
    </li>
  );
}

export default function BookingSupplierInvoices({ booking }) {
  const d = usePageText('supplierInvoices');
  const { user } = useAuth();
  const isAdmin = Boolean(user?.isAdmin);
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(() => {
    return listSupplierInvoices({ booking: booking.id })
      .then((data) => setRows(data.results))
      .catch(() => setRows([]));
  }, [booking.id]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <Group title={d('bookingDocuments')}>
      <Field wide>
        <p className={styles.muted}>{d('sectionHint')}</p>
        {isAdmin ? (
          <button type="button" className={dash.primaryButton} onClick={() => { setNotice(''); setOpen(true); }}>
            {d('addSupplierInvoice')}
          </button>
        ) : (
          <p className={styles.muted}>{d('onlyAdmins')}</p>
        )}
        {notice && <Banner tone="success">{notice}</Banner>}
        {rows && rows.length === 0 && <p>{d('noInvoices')}</p>}
        {rows && rows.length > 0 && (
          <ul>
            {rows.map((invoice) => (
              <InvoiceRow key={invoice.id} invoice={invoice} isAdmin={isAdmin} d={d} onChanged={load} />
            ))}
          </ul>
        )}
      </Field>
      <HelpDialog open={open} onClose={() => setOpen(false)} title={d('addSupplierInvoice')} closeLabel={d('close')} doneLabel={d('close')} wide>
        <AddForm
          booking={booking}
          d={d}
          onClose={() => setOpen(false)}
          onAdded={() => {
            setOpen(false);
            setNotice(d('addedNotice'));
            load();
          }}
        />
      </HelpDialog>
    </Group>
  );
}
