// src/pages/Dashboard/supplierInvoice/UploadInvoiceDialog.jsx
//
// "Upload invoice" on the Supplier invoices page, for files that arrived by
// e-mail. Administrators only (the server enforces it).
//
//   1. choose the customer, then one of that customer's bookings, or leave the
//      booking on "Unassigned" and assign it later (on the invoice itself);
//   2. choose the PDF, JPG or PNG;
//   3. "Check and continue": the server says whether this exact file is already
//      stored; the next step shows what will be saved;
//   4. "Confirm and save". The same supplier and invoice number is detected
//      after the reading and kept out of the totals until someone decides.

import { useState } from 'react';
import { checkSupplierInvoiceUpload, uploadSupplierInvoice } from '../../../api/supplierInvoices';
import { Banner } from '../ui';
import { usePageText } from '../usePageText';
import CustomerBookingPicker from './CustomerBookingPicker';
import dash from '../Dashboard.module.css';
import styles from './SupplierInvoice.module.css';

const ALLOWED = /\.(pdf|png|jpe?g)$/i;

function reasonFrom(caught, fallback) {
  const fields = caught?.fields ?? {};
  const reason = fields.detail ?? fields.file ?? fields.booking ?? fields.customer ?? fields.order;
  return reason ? String(Array.isArray(reason) ? reason[0] : reason) : fallback;
}

export default function UploadInvoiceDialog({ onClose, onAdded }) {
  const d = usePageText('supplierInvoices');
  const [step, setStep] = useState('form');
  const [where, setWhere] = useState({ customerId: '', bookingId: '', orderId: '' });
  const [file, setFile] = useState(null);
  const [note, setNote] = useState('');
  const [copies, setCopies] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function check(event) {
    event.preventDefault();
    setError('');
    if (!file) return setError(d('chooseFile'));
    if (!ALLOWED.test(file.name)) return setError(d('notPdf'));
    setBusy(true);
    try {
      setCopies(await checkSupplierInvoiceUpload(where.bookingId || null, file, where.customerId || null));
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
      const invoice = await uploadSupplierInvoice({
        customerId: where.customerId || null,
        bookingId: where.bookingId || null,
        file,
        orderId: where.orderId,
        note: note.trim(),
      });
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
        <p>{where.customerId ? d(where.bookingId ? 'confirmAssigned' : 'confirmCustomerOnly', { file: file.name }) : d('confirmUnassigned', { file: file.name })}</p>
        <p>{d('confirmSource')}</p>
        {copies.length > 0 && (
          <Banner tone="error">
            {d('duplicateWarning', { names: copies.map((copy) => `${copy.shipping_number || copy.booking_id || '—'}: ${copy.original_name}`).join(', ') })}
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
      <p>{d('uploadIntro')}</p>
      <CustomerBookingPicker value={where} onChange={setWhere} disabled={busy} />
      <label className={styles.formLabel}>
        {d('fileLabel')}
        <input
          className={styles.fileInput}
          type="file"
          accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </label>
      <label className={styles.formLabel}>
        {d('noteLabel')}
        <textarea className={dash.docInput} rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>
      {error && <Banner tone="error">{error}</Banner>}
      <div className={dash.docActionRow}>
        <button type="button" className={dash.rowButton} onClick={onClose}>
          {d('cancel')}
        </button>
        <button type="submit" className={dash.primaryButton} disabled={busy}>
          {d('checkAndContinue')}
        </button>
      </div>
    </form>
  );
}
