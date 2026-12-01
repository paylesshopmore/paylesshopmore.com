// src/api/offers.js
//
// Every request the offer builder makes (backend offers/views.py). Staff only:
// the server refuses everybody else.

import { apiUrl, request } from './client';

/** The list, newest first. `state` is '', 'draft', 'sent' or 'expired'. */
export async function listOffers({ state = '', search = '', page } = {}) {
  const query = new URLSearchParams();
  if (state) query.set('state', state);
  if (search) query.set('search', search);
  if (page && page > 1) query.set('page', String(page));
  const text = query.toString();
  const data = await request(`/staff/offers/${text ? `?${text}` : ''}`);
  return {
    results: data?.results ?? [],
    count: data?.count ?? 0,
    hasNext: Boolean(data?.next),
    hasPrevious: Boolean(data?.previous),
  };
}

export function getOffer(id) {
  return request(`/staff/offers/${id}/`);
}

/** What a new offer starts with; filled in from a quote request when given. */
export function getOfferDefaults(quoteId) {
  return request(`/staff/offers/defaults/${quoteId ? `?quote=${encodeURIComponent(quoteId)}` : ''}`);
}

/** Save a draft: a new one without an id, a change with one. */
export function saveOffer(body, id) {
  return id
    ? request(`/staff/offers/${id}/`, { method: 'PUT', body })
    : request('/staff/offers/', { method: 'POST', body });
}

export function deleteOffer(id) {
  return request(`/staff/offers/${id}/`, { method: 'DELETE' });
}

/** E-mail it. The answer's `state` is 'sent', or 'draft' with a `send_error`. */
export function sendOffer(id) {
  return request(`/staff/offers/${id}/send/`, { method: 'POST' });
}

/** A new draft with the same content, for an expired or changed price. */
export function copyOffer(id) {
  return request(`/staff/offers/${id}/copy/`, { method: 'POST' });
}

/** The PDF the form would give, as { filename, pdf: base64 }. Saves nothing. */
export function previewOffer(body, id) {
  return request(`/staff/offers/preview/${id ? `?offer=${id}` : ''}`, { method: 'POST', body });
}

/**
 * Show a saved offer on a customer's profile page (`customerId`), or take it
 * off (null). The account's e-mail address must be the offer's.
 */
export function linkOffer(id, customerId) {
  return request(`/staff/offers/${id}/link/`, { method: 'POST', body: { customer: customerId } });
}

/**
 * The signed-in CUSTOMER's offers, for "My offers" on the profile page.
 * The server decides which: sent ones linked to this account.
 */
export async function listMyOffers() {
  const data = await request('/offers/?page_size=200');
  return (data.results ?? data).map(toMyOffer);
}

/** A customer's offer row from the API, as the profile page uses it. */
export function toMyOffer(row) {
  return {
    id: row.id,
    number: row.number,
    // 'sent' (the price still counts) or 'expired'.
    state: row.state,
    offerDate: row.offer_date,
    sentAt: row.sent_at,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    description: row.goods_description,
    totalEur: row.total_eur,
    viewUrl: row.view_url,
    downloadUrl: row.download_url,
  };
}

/** The address that downloads a saved offer's PDF. */
export function offerPdfUrl(id) {
  return apiUrl(`/staff/offers/${id}/pdf/?download=1`);
}
