// src/pages/Dashboard/supplierInvoice/SupplierInvoicePanel.jsx
//
// READ THIS FIRST
// ---------------
// One supplier invoice, opened from Document review (DocumentJobPanel.jsx shows
// this panel when the job is a supplier invoice). Backend: supplierinvoices/.
//
//   Left   the original PDF. Each amount has a "p.2" button that jumps the PDF
//          to the page the amount was read from.
//   Right  top to bottom:
//     1. Points to check: missing, unreadable or conflicting values and maths
//        mismatches, highlighted. A flag can be fixed in the fields, or (when
//        the supplier really printed it that way) accepted with a note.
//     2. The extracted fields, with "Edit" to correct them. Every correction is
//        logged with who made it. The AI's first answer is kept untouched.
//     3. The three VAT blocks. They are kept apart on purpose:
//          Btw op leveranciersfactuur       what is PRINTED on the invoice
//          Btw-beoordeling                  who bought what, and the evidence
//          Bevestigd terug te vragen btw    what an AUTHORISED reviewer approved
//        Until that review is done the third block says "Nog te beoordelen" and
//        the printed VAT stays visible: waiting is never shown as zero.
//     4. The order on the booking, duplicate, credit note and refund tools.
//     5. History: every change, with who and when.
//
// The page decides nothing itself. Each button calls the server, which checks
// the rules again and answers with the whole invoice, which is then shown.

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiUrl } from '../../../api/client';
import {
  acknowledgeSupplierInvoiceFlag,
  addSupplierVatAdjustment,
  confirmSupplierVat,
  decideSupplierInvoiceDuplicate,
  editSupplierInvoiceAssessment,
  editSupplierInvoiceFields,
  getSupplierEvidenceCandidates,
  getSupplierInvoice,
  linkSupplierCreditNote,
  markSupplierInvoiceReviewed,
  assignSupplierInvoice,
  rereadSupplierInvoice,
  setSupplierInvoiceOrder,
  setSupplierTaxPeriod,
  withdrawSupplierVat,
} from '../../../api/supplierInvoices';
import Loading from '../../../components/Loading/Loading';
import CustomerBookingPicker from './CustomerBookingPicker';
import { formatDateTime } from '../format';
import { Chip } from '../sheet';
import { Banner } from '../ui';
import { usePageText } from '../usePageText';
import { showMoney } from './money';
import dash from '../Dashboard.module.css';
import styles from './SupplierInvoice.module.css';

const PARTIES = ['paylessshopmore', 'customer', 'other', 'unknown'];
const ROLES = ['buyer', 'freight_forwarder', 'unclear'];
const TEXT_FIELDS = [
  'supplier_name',
  'supplier_vat_id',
  'buyer_name',
  'billing_address',
  'delivery_address',
  'invoice_number',
  'invoice_date',
  'order_reference',
  'currency',
];

/** The words (never only a colour) for what the reader found: shown next to the value. */
function StatusTag({ info, d }) {
  if (!info || info.status === 'found') return null;
  return (
    <span className={styles.reviewTag} data-status={info.status}>
      {' '}
      {info.status === 'needs_review' ? d('statusNeedsReview') : d('statusNotFound')}
    </span>
  );
}
// The currencies offered in the form. The invoice's own value is always kept, even when it is not in this list.
const CURRENCIES = [
  ['EUR', '€'],
  ['USD', '$'],
  ['GBP', '£'],
  ['ANG', 'ƒ'],
  ['AWG', 'ƒ'],
  ['SRD', '$'],
];
const AMOUNTS = [
  ['total_excl', 'amountExcl'],
  ['total_vat', 'amountVat'],
  ['total_incl', 'amountIncl'],
];
const LINE_CELLS = ['description', 'quantity', 'unit_price', 'discount', 'net_amount', 'vat_rate', 'page'];
const ROW_CELLS = ['rate', 'base', 'vat', 'page'];

/** The server's own sentence for a refusal, or a general one. */
function problem(err, fallback, unavailable, serverError) {
  // The server's own sentence when it gave one (a refusal). No sentence at all
  // means the server never answered properly (a timeout, a restart): say that,
  // and what to do, instead of a bare "That did not work".
  if (err?.fields?.detail) return err.fields.detail;
  // A 500 is a bug on the server (it DID answer); no answer, 502, 503 or 504 is a timeout.
  if (serverError && err?.status === 500) return serverError;
  if (unavailable && (err?.status == null || err.status >= 500)) return unavailable;
  return fallback;
}

/** The original PDF, fetched with the staff session (never a public address). */
function Preview({ invoice, page, onPage, d }) {
  const [state, setState] = useState({ url: null, failed: false });

  useEffect(() => {
    let url = null;
    let live = true;
    fetch(apiUrl(`/staff/supplier-invoices/${invoice.id}/file/`), { credentials: 'include' })
      .then((response) => (response.ok ? response.blob() : Promise.reject(new Error('failed'))))
      .then((blob) => {
        if (!live) return;
        url = URL.createObjectURL(blob);
        setState({ url, failed: false });
      })
      .catch(() => live && setState({ url: null, failed: true }));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [invoice.id]);

  if (state.failed) return <Banner tone="error">{d('previewFailed')}</Banner>;
  if (!state.url) return <Loading inline />;
  const pages = Array.from({ length: invoice.page_count }, (_, index) => index + 1);
  if (invoice.content_type && invoice.content_type !== 'application/pdf') {
    // A photo or a scan: one picture, shown as it was sent.
    return (
      <div className={styles.preview}>
        <img className={styles.frame} src={state.url} alt={d('preview')} />
        <p className={styles.muted}>{d('scannedNote')}</p>
      </div>
    );
  }
  return (
    <div className={styles.preview}>
      {pages.length > 1 && (
        <div className={styles.pageJump}>
          {d('page')}:
          {pages.map((number) => (
            <button
              key={number}
              type="button"
              className={styles.pageButton}
              aria-pressed={number === page}
              onClick={() => onPage(number)}
            >
              {number}
            </button>
          ))}
        </div>
      )}
      {/* The page is part of the address, so a click on "p.2" shows page 2.
          An <iframe>, not an <object>: the site's Content-Security-Policy
          (index.html) has object-src 'none', which leaves an <object> blank. */}
      <iframe key={page} className={styles.frame} src={`${state.url}#page=${page}`} title={d('preview')} />
      {invoice.is_scanned && <p className={styles.muted}>{d('scannedNote')}</p>}
    </div>
  );
}

/** "p.2" next to an amount: shows the page it was read from. */
function SourcePage({ page, onPage, d }) {
  if (!page) return <span className={styles.muted}>{d('noSourcePage')}</span>;
  return (
    <button type="button" className={styles.pageButton} onClick={() => onPage(page)} aria-label={d('showPage', { page })}>
      p.{page}
    </button>
  );
}

/** Points to check. A flag is fixed in the fields or accepted with a note. */
function Flags({ invoice, busy, onAccept, d }) {
  const [openCode, setOpenCode] = useState('');
  const [note, setNote] = useState('');
  const visible = invoice.flags;
  if (visible.length === 0) return <p className={styles.muted}>{d('noFlags')}</p>;
  return (
    <ul className={styles.flags}>
      {visible.map((flag) => {
        const accepted = flag.accepted;
        const tone = accepted ? 'accepted' : flag.severity;
        return (
          <li key={flag.code} className={`${styles.flag} ${styles[`flag_${tone}`]}`} data-flag={flag.code}>
            <span>
              <strong>{d(`severity.${flag.severity}`)}</strong> · {flag.message}
            </span>
            {accepted && (
              <span>
                {d('acceptedBy', { name: accepted.by })}: {accepted.note}
              </span>
            )}
            {!accepted && flag.acknowledgeable && flag.severity !== 'info' && openCode !== flag.code && (
              <span>
                <button type="button" className={dash.linkButton} onClick={() => setOpenCode(flag.code)}>
                  {d('accept')}
                </button>
              </span>
            )}
            {openCode === flag.code && (
              <span className={dash.docActionRow}>
                <input
                  className={dash.docInput}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder={d('acceptNote')}
                  aria-label={d('acceptNote')}
                />
                <button
                  type="button"
                  className={dash.rowButton}
                  disabled={busy || !note.trim()}
                  onClick={async () => {
                    if (await onAccept(flag.code, note.trim())) {
                      setOpenCode('');
                      setNote('');
                    }
                  }}
                >
                  {d('acceptConfirm')}
                </button>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Which fields have a flag on them, so they can be highlighted. */
function flaggedFields(invoice) {
  const fields = new Set();
  for (const flag of invoice.flags) {
    if (flag.severity === 'info' || flag.accepted) continue;
    fields.add(flag.field);
  }
  return fields;
}

/**
 * Which customer and booking the invoice belongs to, and (administrators only)
 * "Assign or move". The server checks that the booking is the customer's and
 * writes every move to the history.
 */
function AssignSection({ invoice, busy, run, d }) {
  const [open, setOpen] = useState(false);
  const [where, setWhere] = useState({ customerId: '', bookingId: '', orderId: '' });
  const [reason, setReason] = useState('');

  function start() {
    setWhere({
      customerId: invoice.customer_id ? String(invoice.customer_id) : '',
      bookingId: invoice.booking_id ? String(invoice.booking_id) : '',
      orderId: invoice.order_id ? String(invoice.order_id) : '',
    });
    setReason('');
    setOpen(true);
  }

  async function save() {
    const done = await run(
      () => assignSupplierInvoice(invoice.id, { ...where, reason: reason.trim() }),
      d('assignDone'),
    );
    if (done) setOpen(false);
  }

  return (
    <div className={styles.section}>
      <h3>{d('assignTitle')}</h3>
      <p>
        {d('assignNow', {
          customer: invoice.customer || d('assignNobody'),
          booking: invoice.booking_id ? invoice.shipping_number || `#${invoice.booking_id}` : d('unassigned'),
        })}
      </p>
      {/* Only administrators can assign: can_confirm_vat is true for exactly them. The server decides anyway. */}
      {invoice.can_confirm_vat && !open && (
        <button type="button" className={dash.rowButton} disabled={busy} onClick={start}>
          {d('assignChange')}
        </button>
      )}
      {open && (
        <div>
          <CustomerBookingPicker value={where} onChange={setWhere} disabled={busy} />
          <label className={styles.formLabel}>
            {d('assignReason')}
            <input className={dash.docInput} value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} />
          </label>
          <div className={dash.docActionRow}>
            <button type="button" className={dash.rowButton} disabled={busy} onClick={() => setOpen(false)}>
              {d('cancel')}
            </button>
            <button type="button" className={dash.primaryButton} disabled={busy} onClick={save}>
              {d('assignSave')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** The extracted values, the form to correct them, and the lines. */
function Extraction({ invoice, startEditing, busy, onSave, onPage, d }) {
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState({});
  const [lines, setLines] = useState([]);
  const [rows, setRows] = useState([]);
  const [reason, setReason] = useState('');
  const flagged = flaggedFields(invoice);
  const locked = invoice.confirmation.confirmed;

  function start() {
    const initial = Object.fromEntries(TEXT_FIELDS.map((name) => [name, invoice[name] ?? '']));
    initial.kind = invoice.kind;
    for (const [name] of AMOUNTS) initial[name] = invoice[name === 'total_vat' ? 'vat_charged' : name] ?? '';
    initial.document_discount = invoice.document_discount ?? '';
    for (const [name] of AMOUNTS) initial[`${name}_page`] = invoice.amount_pages?.[name] ?? '';
    setValues(initial);
    setLines(invoice.lines.map((line) => ({ ...line, page: line.page ?? '' })));
    setRows(invoice.vat_breakdown.map((row) => ({ ...row, page: row.page ?? '' })));
    setReason('');
    setEditing(true);
  }

  // Opened with the Edit button in the Document review list: open the form
  // straight away and scroll to it (it sits below the points to check). Once
  // only, so pressing Cancel or Save does not bring the form back.
  const formTop = useRef(null);
  const started = useRef(false);
  useEffect(() => {
    if (!startEditing || started.current) return;
    started.current = true;
    start();
  });
  useEffect(() => {
    if (startEditing && editing) formTop.current?.scrollIntoView?.({ block: 'start' });
  }, [startEditing, editing]);

  async function save() {
    const changes = {};
    for (const name of [...TEXT_FIELDS, 'kind', 'document_discount']) {
      const current = name === 'document_discount' ? (invoice.document_discount ?? '') : (invoice[name] ?? '');
      if (values[name] !== current) changes[name] = values[name];
    }
    for (const [name] of AMOUNTS) {
      const current = invoice[name === 'total_vat' ? 'vat_charged' : name] ?? '';
      if (values[name] !== current) changes[name] = values[name];
    }
    const pages = {};
    let pagesChanged = false;
    for (const [name] of AMOUNTS) {
      pages[name] = values[`${name}_page`] === '' ? 0 : Number(values[`${name}_page`]);
      if (pages[name] !== (invoice.amount_pages?.[name] ?? 0)) pagesChanged = true;
    }
    if (pagesChanged) changes.amount_pages = pages;
    const toPage = (cells) => cells.map((cell) => ({ ...cell, page: cell.page === '' ? 0 : Number(cell.page) }));
    if (JSON.stringify(toPage(lines)) !== JSON.stringify(toPage(invoice.lines.map((l) => ({ ...l, page: l.page ?? '' }))))) {
      changes.lines = toPage(lines);
    }
    if (JSON.stringify(toPage(rows)) !== JSON.stringify(toPage(invoice.vat_breakdown.map((r) => ({ ...r, page: r.page ?? '' }))))) {
      changes.vat_breakdown = toPage(rows);
    }
    if (Object.keys(changes).length === 0) {
      setEditing(false);
      return;
    }
    if (await onSave(changes, reason.trim())) setEditing(false);
  }

  const updateCell = (setter) => (index, key, value) =>
    setter((all) => all.map((item, at) => (at === index ? { ...item, [key]: value } : item)));
  const updateLine = updateCell(setLines);
  const updateRow = updateCell(setRows);

  if (editing) {
    return (
      <div className={styles.section} ref={formTop}>
        <h3>{d('editTitle')}</h3>
        <div className={styles.formGrid}>
          {TEXT_FIELDS.map((name) =>
            name === 'currency' ? (
              <label key={name}>
                {d(`field.${name}`)}
                <select
                  className={dash.docInput}
                  value={values.currency}
                  onChange={(event) => setValues({ ...values, currency: event.target.value })}
                >
                  <option value="">{d('currencyNotSet')}</option>
                  {values.currency && !CURRENCIES.some(([code]) => code === values.currency) && (
                    <option value={values.currency}>{values.currency}</option>
                  )}
                  {CURRENCIES.map(([code, symbol]) => (
                    <option key={code} value={code}>{`${symbol} ${code}`}</option>
                  ))}
                </select>
              </label>
            ) : (
            <label key={name}>
              {d(`field.${name}`)}
              <input
                className={dash.docInput}
                value={values[name]}
                placeholder={name === 'invoice_date' ? 'YYYY-MM-DD' : ''}
                onChange={(event) => setValues({ ...values, [name]: event.target.value })}
              />
            </label>
            ),
          )}
          <label>
            {d('field.kind')}
            <select
              className={dash.docInput}
              value={values.kind}
              onChange={(event) => setValues({ ...values, kind: event.target.value })}
            >
              <option value="invoice">{d('kind.invoice')}</option>
              <option value="credit_note">{d('kind.credit_note')}</option>
            </select>
          </label>
          {AMOUNTS.map(([name, label]) => (
            <label key={name}>
              {d(label)}
              <input
                className={dash.docInput}
                value={values[name]}
                inputMode="decimal"
                disabled={locked}
                onChange={(event) => setValues({ ...values, [name]: event.target.value })}
              />
            </label>
          ))}
          {AMOUNTS.map(([name, label]) => (
            <label key={`${name}_page`}>
              {d('sourcePageOf', { field: d(label) })}
              <input
                className={dash.docInput}
                value={values[`${name}_page`]}
                inputMode="numeric"
                onChange={(event) => setValues({ ...values, [`${name}_page`]: event.target.value })}
              />
            </label>
          ))}
          <label>
            {d('field.document_discount')}
            <input
              className={dash.docInput}
              value={values.document_discount}
              inputMode="decimal"
              disabled={locked}
              onChange={(event) => setValues({ ...values, document_discount: event.target.value })}
            />
          </label>
        </div>

        <p className={styles.muted}>{d('linesTitle')}</p>
        <table className={styles.amounts}>
          <thead>
            <tr>
              {LINE_CELLS.map((cell) => (
                <th key={cell}>{d(`lineCell.${cell}`)}</th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => (
              <tr key={index}>
                {LINE_CELLS.map((cell) => (
                  <td key={cell}>
                    <input
                      className={dash.docInput}
                      aria-label={`${d(`lineCell.${cell}`)} ${index + 1}`}
                      value={line[cell] ?? ''}
                      disabled={locked}
                      onChange={(event) => updateLine(index, cell, event.target.value)}
                    />
                  </td>
                ))}
                <td>
                  <button type="button" className={dash.linkButton} disabled={locked} onClick={() => setLines(lines.filter((_, at) => at !== index))}>
                    {d('removeRow')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button
          type="button"
          className={dash.linkButton}
          disabled={locked}
          onClick={() => setLines([...lines, Object.fromEntries(LINE_CELLS.map((cell) => [cell, '']))])}
        >
          {d('addRow')}
        </button>

        <p className={styles.muted}>{d('breakdownTitle')}</p>
        <table className={styles.amounts}>
          <thead>
            <tr>
              {ROW_CELLS.map((cell) => (
                <th key={cell}>{d(`rowCell.${cell}`)}</th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                {ROW_CELLS.map((cell) => (
                  <td key={cell}>
                    <input
                      className={dash.docInput}
                      aria-label={`${d(`rowCell.${cell}`)} ${index + 1}`}
                      value={row[cell] ?? ''}
                      disabled={locked}
                      onChange={(event) => updateRow(index, cell, event.target.value)}
                    />
                  </td>
                ))}
                <td>
                  <button type="button" className={dash.linkButton} disabled={locked} onClick={() => setRows(rows.filter((_, at) => at !== index))}>
                    {d('removeRow')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button
          type="button"
          className={dash.linkButton}
          disabled={locked}
          onClick={() => setRows([...rows, Object.fromEntries(ROW_CELLS.map((cell) => [cell, '']))])}
        >
          {d('addRow')}
        </button>

        <div className={dash.docActionRow}>
          <input
            className={dash.docInput}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={d('reasonOptional')}
            aria-label={d('reasonOptional')}
          />
          <button type="button" className={dash.primaryButton} disabled={busy} onClick={save}>
            {d('save')}
          </button>
          <button type="button" className={dash.linkButton} onClick={() => setEditing(false)}>
            {d('cancel')}
          </button>
        </div>
        {locked && <p className={styles.muted}>{d('lockedNote')}</p>}
      </div>
    );
  }

  return (
    <div className={styles.section}>
      <h3>{d('extractedTitle')}</h3>
      <table className={styles.amounts}>
        <tbody>
          {TEXT_FIELDS.map((name) => (
            <tr key={name} className={flagged.has(name) ? styles.problem : undefined} data-field={name}>
              <th scope="row">{d(`field.${name}`)}</th>
              <td>
                {invoice[name] || <span className={styles.waiting}>{d('missing')}</span>}
                {invoice[name] ? <StatusTag info={invoice.field_status?.[name]} d={d} /> : null}
                {name === 'currency' && !invoice[name] && !locked && (
                  <>
                    {' '}
                    {/* The usual case in one click: the invoice is in euros. The change is logged like any edit. */}
                    <button
                      type="button"
                      className={dash.linkButton}
                      disabled={busy}
                      onClick={() => onSave({ currency: 'EUR' }, '')}
                    >
                      {d('setEuro')}
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
          <tr data-field="quarter">
            <th scope="row">{d('quarterYear')}</th>
            <td>{invoice.quarter ? `${invoice.quarter.replace('-', ' ')} · ${invoice.year}` : <span className={styles.waiting}>{d('missing')}</span>}</td>
          </tr>
          <tr data-field="vat_rate">
            <th scope="row">{d('vatRates')}</th>
            <td>
              {invoice.vat_rates?.length ? invoice.vat_rates.map((rate) => `${rate}%`).join(', ') : <span className={styles.waiting}>{d('missing')}</span>}
              <StatusTag info={invoice.vat_rates?.length ? invoice.field_status?.vat_rate : null} d={d} />
            </td>
          </tr>
          <tr>
            <th scope="row">{d('field.kind')}</th>
            <td>{d(`kind.${invoice.kind}`)}</td>
          </tr>
          {AMOUNTS.map(([name, label]) => (
            <tr key={name} className={flagged.has(name) ? styles.problem : undefined} data-field={name}>
              <th scope="row">{d(label)}</th>
              <td className={styles.num}>
                {name === 'total_vat'
                  ? showMoney(invoice.vat_charged, invoice.currency)
                  : showMoney(invoice[name], invoice.currency)}{' '}
                <SourcePage page={invoice.amount_pages?.[name]} onPage={onPage} d={d} />
                <StatusTag info={invoice.field_status?.[name]} d={d} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {invoice.lines.length > 0 && (
        <>
          <p className={styles.muted}>{d('linesTitle')}</p>
          <table className={styles.amounts}>
            <thead>
              <tr>
                <th>{d('lineCell.description')}</th>
                <th>{d('lineCell.quantity')}</th>
                <th className={styles.num}>{d('lineCell.net_amount')}</th>
                <th>{d('lineCell.vat_rate')}</th>
                <th>{d('page')}</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((line, index) => (
                <tr key={index}>
                  <td>
                    {line.description}
                    {line.line_type && line.line_type !== 'product' ? (
                      <span className={styles.reviewTag}> {d(`lineType.${line.line_type}`)}</span>
                    ) : null}
                  </td>
                  <td>{line.quantity}</td>
                  <td className={styles.num}>{showMoney(line.net_amount, invoice.currency)}</td>
                  <td>{line.vat_rate ? `${line.vat_rate}%` : '—'}</td>
                  <td>{line.page ? <SourcePage page={line.page} onPage={onPage} d={d} /> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <div className={dash.docActionRow}>
        <button type="button" className={dash.rowButton} disabled={busy} onClick={start}>
          {d('edit')}
        </button>
      </div>
      <details>
        <summary>{d('originalExtraction')}</summary>
        <pre className={dash.docText}>{JSON.stringify(invoice.original_extraction, null, 2)}</pre>
      </details>
    </div>
  );
}

/** Block 1: the VAT printed on the supplier's invoice. */
function PrintedVat({ invoice, onPage, d }) {
  return (
    <section className={`${styles.section} ${styles.vatPrinted}`} aria-label={d('printedVat')}>
      <h3>{d('printedVat')}</h3>
      <div className={styles.big} data-testid="printed-vat">
        {showMoney(invoice.vat_charged, invoice.currency)}{' '}
        <SourcePage page={invoice.amount_pages?.total_vat} onPage={onPage} d={d} />
      </div>
      {invoice.vat_breakdown.length > 0 && (
        <table className={styles.amounts}>
          <thead>
            <tr>
              <th>{d('rowCell.rate')}</th>
              <th className={styles.num}>{d('rowCell.base')}</th>
              <th className={styles.num}>{d('rowCell.vat')}</th>
            </tr>
          </thead>
          <tbody>
            {invoice.vat_breakdown.map((row) => (
              <tr key={row.rate}>
                <td>{row.rate}%</td>
                <td className={styles.num}>{showMoney(row.base, invoice.currency)}</td>
                <td className={styles.num}>{showMoney(row.vat, invoice.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className={styles.muted}>{d('printedVatHint')}</p>
    </section>
  );
}

/** Block 2: who the invoice is for, who bought, the booking and the evidence. */
function Assessment({ invoice, busy, onEdit, d }) {
  const a = invoice.assessment;
  const locked = invoice.confirmation.confirmed;
  const suggestion = a.suggestion;
  return (
    <section className={`${styles.section} ${styles.vatAssessment}`} aria-label={d('assessment')}>
      <h3>{d('assessment')}</h3>
      <div className={styles.formGrid}>
        <label>
          {d('addressedTo')}
          <select
            className={dash.docInput}
            value={a.addressed_to}
            disabled={busy || locked}
            onChange={(event) => onEdit({ addressed_to: event.target.value })}
          >
            {PARTIES.map((party) => (
              <option key={party} value={party}>
                {d(`party.${party}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {d('purchaser')}
          <select
            className={dash.docInput}
            value={a.purchaser}
            disabled={busy || locked}
            onChange={(event) => onEdit({ purchaser: event.target.value })}
          >
            {PARTIES.map((party) => (
              <option key={party} value={party}>
                {d(`party.${party}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {d('role')}
          <select
            className={dash.docInput}
            value={a.role}
            disabled={busy || locked}
            onChange={(event) => onEdit({ role: event.target.value })}
          >
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {d(`roleName.${role}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className={styles.muted}>
        {d('printedBuyer')}: <strong>{a.buyer_name || '—'}</strong>
        {!a.edited && <> · {d('guess')}</>}
      </p>

      <dl>
        <dt>{d('destination')}</dt>
        <dd>{a.booking.destination_label || '—'}</dd>
        <dt>{d('freight')}</dt>
        <dd>
          {a.booking.freight_label || '—'}
          {a.booking.sea_status && a.booking.sea_status !== 'unknown' && <> · {d(`seaStatus.${a.booking.sea_status}`)}</>}
        </dd>
        <dt>{d('exportEvidence')}</dt>
        <dd>
          {a.export_evidence.status === 'present' ? (
            <ul className={styles.checks}>
              {a.export_evidence.documents.map((document) => (
                <li key={document.id}>
                  {document.name} <Chip tone="good">{document.kind_label}</Chip>
                </li>
              ))}
            </ul>
          ) : (
            <Chip tone="bad">{d('evidenceMissing')}</Chip>
          )}
        </dd>
      </dl>

      <div data-testid="suggestion">
        {suggestion.route === 'suggested' ? (
          <p>
            <strong>{d('suggested')}:</strong> {showMoney(suggestion.amount, invoice.currency)}{' '}
            <span className={styles.muted}>({d('suggestionNote', { version: suggestion.rules_version || '—' })})</span>
          </p>
        ) : (
          <>
            <p>
              <Chip tone="bad">{d('manualReview')}</Chip>
            </p>
            <ul className={styles.checks}>
              {suggestion.reasons.map((reason) => (
                <li key={reason.code}>{reason.message}</li>
              ))}
            </ul>
          </>
        )}
        {!a.rules.approved && <p className={styles.waiting}>{d('rulesNotApproved')}</p>}
      </div>
      <p className={styles.muted}>{d('separateVat')}</p>
    </section>
  );
}

/** Block 3: what an authorised reviewer approved (or "Nog te beoordelen"). */
function Confirmation({ invoice, busy, onConfirm, onWithdraw, onTaxPeriod, d }) {
  const c = invoice.confirmation;
  const [candidates, setCandidates] = useState(null);
  const [form, setForm] = useState(null);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [taxPeriod, setTaxPeriod] = useState(invoice.tax_period || '');

  async function openForm() {
    setForm({
      amount: invoice.assessment.suggestion.amount ?? invoice.vat_charged ?? '',
      reason: '',
      documents: [],
      tax_period: invoice.tax_period || '',
    });
    if (candidates === null) {
      try {
        setCandidates(await getSupplierEvidenceCandidates(invoice.id));
      } catch {
        setCandidates([]);
      }
    }
  }

  const toggle = (id) =>
    setForm((current) => ({
      ...current,
      documents: current.documents.includes(id)
        ? current.documents.filter((item) => item !== id)
        : [...current.documents, id],
    }));

  return (
    <section className={`${styles.section} ${styles.vatConfirmed}`} aria-label={d('confirmed')}>
      <h3>{d('confirmed')}</h3>
      <div className={`${styles.big} ${c.confirmed ? '' : styles.waiting}`} data-testid="confirmed-vat">
        {c.confirmed ? showMoney(c.amount, invoice.currency) : d('notYetReviewed')}
      </div>
      {c.confirmed && (
        <dl>
          <dt>{d('confirmedBy')}</dt>
          <dd>
            {c.by} · {formatDateTime(c.at)}
          </dd>
          <dt>{d('reason')}</dt>
          <dd>{c.reason}</dd>
          <dt>{d('supportingDocuments')}</dt>
          <dd>{c.documents.map((document) => document.name).join(', ') || '—'}</dd>
        </dl>
      )}
      <dl>
        <dt>{d('taxPeriod')}</dt>
        <dd>
          {invoice.tax_period || d('notSet')}
          {invoice.tax_period && c.tax_period_by && (
            <span className={styles.muted}>
              {' '}
              · {c.tax_period_by} · {formatDateTime(c.tax_period_at)}
            </span>
          )}
        </dd>
      </dl>
      <dl>
        <dt>{d('resolvedVat')}</dt>
        <dd>{showMoney(invoice.resolved_vat, invoice.currency)}</dd>
      </dl>

      {!invoice.can_confirm_vat && <p className={styles.muted}>{d('onlyReviewers')}</p>}

      {invoice.can_confirm_vat && !form && (
        <div className={dash.docActionRow}>
          <button type="button" className={dash.primaryButton} disabled={busy || invoice.status !== 'reviewed'} onClick={openForm}>
            {c.confirmed ? d('changeConfirmation') : d('confirmVat')}
          </button>
          {invoice.status !== 'reviewed' && <span className={styles.muted}>{d('checkFirst')}</span>}
        </div>
      )}

      {invoice.can_confirm_vat && form && (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (await onConfirm({ ...form, documents: form.documents })) setForm(null);
          }}
        >
          <div className={styles.formGrid}>
            <label>
              {d('amountToConfirm')}
              <input
                className={dash.docInput}
                value={form.amount}
                inputMode="decimal"
                onChange={(event) => setForm({ ...form, amount: event.target.value })}
              />
            </label>
            <label>
              {d('taxPeriod')}
              <input
                className={dash.docInput}
                value={form.tax_period}
                placeholder="2026-Q4"
                onChange={(event) => setForm({ ...form, tax_period: event.target.value })}
              />
            </label>
          </div>
          <label className={styles.formGrid}>
            {d('reason')}
            <input
              className={dash.docInput}
              value={form.reason}
              onChange={(event) => setForm({ ...form, reason: event.target.value })}
            />
          </label>
          <p className={styles.muted}>{d('supportingDocuments')}</p>
          <ul className={styles.checks}>
            {(candidates ?? []).map((document) => (
              <li key={document.id}>
                <label>
                  <input type="checkbox" checked={form.documents.includes(document.id)} onChange={() => toggle(document.id)} />{' '}
                  {document.name} <span className={styles.muted}>({document.kind_label})</span>
                </label>
              </li>
            ))}
            {candidates?.length === 0 && <li className={styles.muted}>{d('noDocuments')}</li>}
          </ul>
          <div className={dash.docActionRow}>
            <button type="submit" className={dash.primaryButton} disabled={busy || !form.reason.trim()}>
              {d('confirmSave')}
            </button>
            <button type="button" className={dash.linkButton} onClick={() => setForm(null)}>
              {d('cancel')}
            </button>
          </div>
        </form>
      )}

      {invoice.can_confirm_vat && (
        <div className={dash.docActionRow}>
          <input
            className={dash.docInput}
            value={taxPeriod}
            placeholder="2026-Q4"
            aria-label={d('taxPeriodAccounting')}
            onChange={(event) => setTaxPeriod(event.target.value)}
          />
          <button type="button" className={dash.rowButton} disabled={busy} onClick={() => onTaxPeriod(taxPeriod.trim())}>
            {d('setTaxPeriod')}
          </button>
        </div>
      )}

      {invoice.can_confirm_vat && c.confirmed && (
        <div className={dash.docActionRow}>
          <input
            className={dash.docInput}
            value={withdrawReason}
            placeholder={d('withdrawReason')}
            aria-label={d('withdrawReason')}
            onChange={(event) => setWithdrawReason(event.target.value)}
          />
          <button
            type="button"
            className={dash.deleteButton}
            disabled={busy || !withdrawReason.trim()}
            onClick={async () => {
              if (await onWithdraw(withdrawReason.trim())) setWithdrawReason('');
            }}
          >
            {d('withdraw')}
          </button>
        </div>
      )}
    </section>
  );
}

/** Order, duplicate, credit note and refund tools. */
function Tools({ invoice, busy, run, d }) {
  const [reason, setReason] = useState('');
  const [adjustment, setAdjustment] = useState({ kind: 'refund', vat_amount: '', credit_note: '', note: '' });
  const creditNotes = invoice.related_invoices.filter((item) => item.kind === 'credit_note');
  const invoices = invoice.related_invoices.filter((item) => item.kind === 'invoice');

  return (
    <div className={styles.section}>
      <h3>{d('toolsTitle')}</h3>

      <label className={styles.formGrid}>
        {d('store')}
        <select
          className={dash.docInput}
          value={invoice.order_id ?? ''}
          disabled={busy || invoice.confirmation.confirmed}
          onChange={(event) =>
            run(() => setSupplierInvoiceOrder(invoice.id, event.target.value ? Number(event.target.value) : null), d('done'))
          }
        >
          <option value="">—</option>
          {invoice.booking_orders.map((order) => (
            <option key={order.id} value={order.id}>
              {order.label}
            </option>
          ))}
        </select>
      </label>

      {invoice.duplicate_status === 'suspected' && (
        <div>
          <p className={styles.waiting}>
            {d('duplicateOf', { number: invoice.duplicate_of?.invoice_number || invoice.duplicate_of?.id })}
          </p>
          <div className={dash.docActionRow}>
            <input
              className={dash.docInput}
              value={reason}
              placeholder={d('reasonRequired')}
              aria-label={d('reasonRequired')}
              onChange={(event) => setReason(event.target.value)}
            />
            <button
              type="button"
              className={dash.rowButton}
              disabled={busy || !reason.trim()}
              onClick={() => run(() => decideSupplierInvoiceDuplicate(invoice.id, 'not_duplicate', reason.trim()), d('done'))}
            >
              {d('notDuplicate')}
            </button>
            <button
              type="button"
              className={dash.deleteButton}
              disabled={busy || !reason.trim()}
              onClick={() => run(() => decideSupplierInvoiceDuplicate(invoice.id, 'duplicate', reason.trim()), d('done'))}
            >
              {d('isDuplicate')}
            </button>
          </div>
        </div>
      )}

      {invoice.kind === 'credit_note' && (
        <label className={styles.formGrid}>
          {d('creditFor')}
          <select
            className={dash.docInput}
            value={invoice.credit_for ?? ''}
            disabled={busy}
            onChange={(event) =>
              run(() => linkSupplierCreditNote(invoice.id, event.target.value ? Number(event.target.value) : null), d('done'))
            }
          >
            <option value="">—</option>
            {invoices.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      )}

      {invoice.kind === 'invoice' && (
        <>
          <p className={styles.muted}>{d('adjustmentsTitle')}</p>
          {invoice.adjustments.length > 0 && (
            <ul className={styles.checks}>
              {invoice.adjustments.map((item) => (
                <li key={item.id}>
                  {item.kind_display}: {showMoney(item.vat_amount, invoice.currency)} · {item.by}
                  {item.note ? ` · ${item.note}` : ''}
                </li>
              ))}
            </ul>
          )}
          <div className={styles.formGrid}>
            <label>
              {d('adjustmentKind')}
              <select
                className={dash.docInput}
                value={adjustment.kind}
                onChange={(event) => setAdjustment({ ...adjustment, kind: event.target.value })}
              >
                <option value="refund">{d('adjustment.refund')}</option>
                <option value="credit_note">{d('adjustment.credit_note')}</option>
              </select>
            </label>
            <label>
              {d('adjustmentAmount')}
              <input
                className={dash.docInput}
                value={adjustment.vat_amount}
                inputMode="decimal"
                onChange={(event) => setAdjustment({ ...adjustment, vat_amount: event.target.value })}
              />
            </label>
            {adjustment.kind === 'credit_note' && (
              <label>
                {d('creditNote')}
                <select
                  className={dash.docInput}
                  value={adjustment.credit_note}
                  onChange={(event) => setAdjustment({ ...adjustment, credit_note: event.target.value })}
                >
                  <option value="">—</option>
                  {creditNotes.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {d('note')}
              <input
                className={dash.docInput}
                value={adjustment.note}
                onChange={(event) => setAdjustment({ ...adjustment, note: event.target.value })}
              />
            </label>
          </div>
          <div className={dash.docActionRow}>
            <button
              type="button"
              className={dash.rowButton}
              disabled={busy || (!adjustment.vat_amount && !adjustment.credit_note)}
              onClick={async () => {
                const ok = await run(
                  () =>
                    addSupplierVatAdjustment(invoice.id, {
                      kind: adjustment.kind,
                      vat_amount: adjustment.vat_amount || null,
                      credit_note: adjustment.credit_note ? Number(adjustment.credit_note) : null,
                      note: adjustment.note,
                    }),
                  d('done'),
                );
                if (ok) setAdjustment({ kind: 'refund', vat_amount: '', credit_note: '', note: '' });
              }}
            >
              {d('addAdjustment')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export default function SupplierInvoicePanel({ invoiceId, startEditing = false, onChanged }) {
  const d = usePageText('supplierInvoices');
  const [invoice, setInvoice] = useState(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ tone: 'info', text: '' });
  const [page, setPage] = useState(1);

  useEffect(() => {
    let live = true;
    getSupplierInvoice(invoiceId)
      .then((data) => live && setInvoice(data))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [invoiceId]);

  // While the PDF is still being read on the worker, look again every few seconds.
  const reading = invoice && (invoice.status === 'queued' || invoice.status === 'reading');
  useEffect(() => {
    if (!reading) return undefined;
    const timer = window.setTimeout(() => {
      getSupplierInvoice(invoiceId)
        .then((data) => {
          setInvoice(data);
          if (data.status !== 'queued' && data.status !== 'reading') onChanged?.();
        })
        .catch(() => {});
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [reading, invoice, invoiceId, onChanged]);

  /** Run one action: show the invoice the server answers with, or its refusal. */
  const run = useCallback(
    async (call, doneText) => {
      setBusy(true);
      setMessage({ tone: 'info', text: '' });
      try {
        setInvoice(await call());
        if (doneText) setMessage({ tone: 'success', text: doneText });
        onChanged?.();
        return true;
      } catch (err) {
        setMessage({ tone: 'error', text: problem(err, d('actionFailed'), d('actionUnavailable'), d('actionServerError')) });
        return false;
      } finally {
        setBusy(false);
      }
    },
    [d, onChanged],
  );

  if (failed) return <Banner tone="error">{d('loadFailed')}</Banner>;
  if (!invoice) return <Loading inline />;

  return (
    <div className={styles.layout}>
      <Preview invoice={invoice} page={page} onPage={setPage} d={d} />

      <div className={styles.details}>
        <div className={styles.section}>
          <h3>{d('statusTitle')}</h3>
          <p>
            <Chip tone={invoice.status === 'reviewed' ? 'good' : 'bad'}>{d(`status.${invoice.status}`)}</Chip>{' '}
            {invoice.duplicate_status !== 'none' && <Chip tone="bad">{d(`duplicate.${invoice.duplicate_status}`)}</Chip>}{' '}
            <span className={styles.muted}>
              {invoice.booking_id ? invoice.shipping_number || `#${invoice.booking_id}` : d('unassigned')} · {invoice.shop_name} {invoice.order_number}
            </span>
          </p>
          {invoice.last_error && <p className={dash.docIssue}>{invoice.last_error}</p>}
          <Banner tone={message.tone}>{message.text}</Banner>
          <Flags
            invoice={invoice}
            busy={busy}
            d={d}
            onAccept={(code, note) => run(() => acknowledgeSupplierInvoiceFlag(invoice.id, code, note), d('done'))}
          />
          <div className={dash.docActionRow}>
            <button
              type="button"
              className={dash.primaryButton}
              disabled={busy || invoice.status === 'reviewed' || invoice.status === 'failed' || reading}
              onClick={() => run(() => markSupplierInvoiceReviewed(invoice.id), d('markedChecked'))}
            >
              {d('markChecked')}
            </button>
            <button
              type="button"
              className={dash.rowButton}
              // Not disabled while "Being read": a reading that died halfway
              // stays on that status, and this button is the way out. The
              // server refuses it while a reading is really still going.
              disabled={busy || invoice.confirmation.confirmed}
              onClick={() => {
                // Reviewed or corrected values are only replaced after a clearer question; the server insists on it too.
                const reviewed = invoice.has_reviewed_values;
                if (window.confirm(d(reviewed ? 'rereadReviewedConfirm' : 'rereadConfirm'))) {
                  run(() => rereadSupplierInvoice(invoice.id, { confirmOverwrite: reviewed }), d('rereadStarted'));
                }
              }}
            >
              {d('reread')}
            </button>
            {invoice.status === 'reviewed' && (
              <span className={styles.muted}>
                {d('checkedBy', { name: invoice.reviewed_by })} · {formatDateTime(invoice.reviewed_at)}
              </span>
            )}
          </div>
        </div>

        <AssignSection invoice={invoice} busy={busy} run={run} d={d} />

        <Extraction
          invoice={invoice}
          startEditing={startEditing && !reading}
          busy={busy}
          onPage={setPage}
          d={d}
          onSave={(changes, reason) => run(() => editSupplierInvoiceFields(invoice.id, changes, reason), d('saved'))}
        />

        <PrintedVat invoice={invoice} onPage={setPage} d={d} />
        <Assessment
          invoice={invoice}
          busy={busy}
          d={d}
          onEdit={(values) => run(() => editSupplierInvoiceAssessment(invoice.id, values), d('saved'))}
        />
        <Confirmation
          invoice={invoice}
          busy={busy}
          d={d}
          onConfirm={(form) => run(() => confirmSupplierVat(invoice.id, form), d('confirmedDone'))}
          onWithdraw={(reason) => run(() => withdrawSupplierVat(invoice.id, reason), d('withdrawn'))}
          onTaxPeriod={(period) => run(() => setSupplierTaxPeriod(invoice.id, period), d('saved'))}
        />

        <Tools invoice={invoice} busy={busy} run={run} d={d} />

        <div className={styles.section}>
          <h3>{d('historyTitle')}</h3>
          <ol className={styles.history}>
            {invoice.events.map((event) => (
              <li key={event.id}>
                <strong>{event.action_display}</strong>
                {event.field ? ` · ${event.field}` : ''} · {event.actor || d('system')} · {formatDateTime(event.created_at)}
                {event.reason ? ` · ${event.reason}` : ''}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
