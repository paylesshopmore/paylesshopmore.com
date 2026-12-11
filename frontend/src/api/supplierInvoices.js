// src/api/supplierInvoices.js
//
// Supplier invoice scanner and VAT review (backend supplierinvoices/).
//
// READ THIS FIRST
// ---------------
// A customer uploads a supplier's invoice (a PDF) on their booking. The server
// reads it, checks the numbers and the booking, and puts it in Document review.
// These are the calls the office makes on it, and the one the customer makes
// to see the status of their own uploads.
//
// Every office action answers with the WHOLE invoice again, so a screen only
// has to show what comes back. The browser never does money arithmetic: the
// totals come from the server (Decimal arithmetic there), as text like "25.50".
//
// Who may do what is decided by the server. The VAT confirmation calls are for
// authorised reviewers (admins) only; `can_confirm_vat` on the invoice says
// whether to show the buttons, but hiding a button is tidiness, not security.

import { apiUrl, request } from './client';

function query(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === '' || value === null || value === undefined) continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

const base = '/staff/supplier-invoices';

/** One row per invoice. @param {{ booking?: number, order?: number, quarter?: string, search?: string, needs_review?: string }} filters */
export async function listSupplierInvoices(filters) {
  const rows = await request(`${base}/${query(filters)}`);
  return { results: rows, count: rows.length };
}

/** Totals. view: 'order' | 'quarter' | 'vat'. */
export async function getSupplierInvoiceSummary(view, filters = {}) {
  return request(`${base}/summary/${query({ view, ...filters })}`);
}

export async function getSupplierInvoice(id) {
  return request(`${base}/${id}/`);
}

export async function editSupplierInvoiceFields(id, changes, reason) {
  return request(`${base}/${id}/fields/`, { method: 'POST', body: { changes, reason } });
}

/** "I looked at this flag and the PDF really is like that." Needs a note. */
export async function acknowledgeSupplierInvoiceFlag(id, code, note) {
  return request(`${base}/${id}/acknowledge/`, { method: 'POST', body: { code, note } });
}

/** "The extraction is correct." */
export async function markSupplierInvoiceReviewed(id) {
  return request(`${base}/${id}/review/`, { method: 'POST' });
}

export async function rereadSupplierInvoice(id) {
  return request(`${base}/${id}/reread/`, { method: 'POST' });
}

/** Move to another store of the SAME booking (orderId null = no store). */
export async function setSupplierInvoiceOrder(id, orderId) {
  return request(`${base}/${id}/order/`, { method: 'POST', body: { order: orderId } });
}

/** decision: 'duplicate' | 'not_duplicate' */
export async function decideSupplierInvoiceDuplicate(id, decision, reason) {
  return request(`${base}/${id}/duplicate/`, { method: 'POST', body: { decision, reason } });
}

/** Which invoice a credit note corrects (invoiceId null clears it). */
export async function linkSupplierCreditNote(id, invoiceId) {
  return request(`${base}/${id}/credit-for/`, { method: 'POST', body: { invoice: invoiceId } });
}

/** Who the invoice is addressed to, who bought, and the role. Any subset of the keys. */
export async function editSupplierInvoiceAssessment(id, values) {
  return request(`${base}/${id}/assessment/`, { method: 'POST', body: values });
}

export async function getSupplierEvidenceCandidates(id) {
  return request(`${base}/${id}/evidence-candidates/`);
}

/** A supplier credit note or refund that resolved part of the VAT. kind: 'credit_note' | 'refund' */
export async function addSupplierVatAdjustment(id, values) {
  return request(`${base}/${id}/adjustments/`, { method: 'POST', body: values });
}

// ---- authorised reviewers (admins) only ------------------------------------

/** Approve the recoverable VAT: { amount, reason, documents: [ids], tax_period? }. */
export async function confirmSupplierVat(id, values) {
  return request(`${base}/${id}/confirm-vat/`, { method: 'POST', body: values });
}

export async function withdrawSupplierVat(id, reason) {
  return request(`${base}/${id}/withdraw-vat/`, { method: 'POST', body: { reason } });
}

/** The VAT return period confirmed by accounting, "2026-Q4" ('' clears it). */
export async function setSupplierTaxPeriod(id, taxPeriod) {
  return request(`${base}/${id}/tax-period/`, { method: 'POST', body: { tax_period: taxPeriod } });
}

// ---- an administrator adds a PDF received by e-mail ------------------------------

/**
 * Before saving: is this exact PDF already stored? Answers the copies found
 * ([{ id, booking_id, shipping_number, original_name, uploaded_at }]), [] if none.
 * Administrators only (the server refuses anyone else).
 */
export async function checkSupplierInvoiceUpload(bookingId, file) {
  const formData = new FormData();
  formData.append('booking', String(bookingId));
  formData.append('file', file);
  return request(`${base}/check-upload/`, { method: 'POST', formData });
}

/**
 * Saves the PDF as a supplier invoice of that booking ("Received by email").
 * The customer is always the booking's own customer. Answers the whole
 * invoice. It is scanned and shows up in Document review; the customer sees
 * nothing until shareSupplierInvoice(id, true).
 */
export async function uploadSupplierInvoice({ bookingId, file, orderId, note }) {
  const formData = new FormData();
  formData.append('booking', String(bookingId));
  formData.append('file', file);
  if (orderId) formData.append('order', String(orderId));
  if (note) formData.append('note', note);
  return request(`${base}/upload/`, { method: 'POST', formData });
}

/** "Zichtbaar voor klant": show (true) or hide (false) the PDF on the customer's booking. */
export async function shareSupplierInvoice(id, visible) {
  return request(`${base}/${id}/share/`, { method: 'POST', body: { visible } });
}

// ---- the customer ------------------------------------------------------------

/**
 * The status of the signed-in customer's own supplier invoice uploads on one
 * booking: [{ id, original_name, shop_name, status: 'received'|'in_review'|'processed' }].
 * No amounts: the VAT work is the office's.
 */
export async function getMySupplierInvoices(bookingId) {
  return request(`/bookings/mine/${bookingId}/supplier-invoices/`);
}

/** The address of one of the customer's own supplier invoice PDFs, for a link. */
export function mySupplierInvoiceFileUrl(bookingId, invoiceId) {
  return apiUrl(`/bookings/mine/${bookingId}/supplier-invoices/${invoiceId}/file/`);
}
