// src/pages/Dashboard/offer/offerForm.js
//
// The offer builder's form: what it starts with, what is wrong with it, and
// what is sent to the server. The sums are the invoice editor's own
// (computeInvoice in ../invoice/invoiceForm.js), so an offer and an invoice
// with the same charges always come to the same total.

import { apiNumber, defaultPort, emptyForm, newKey } from '../invoice/invoiceForm';
import { centsToDecimal, parseCents } from '../invoice/invoiceMath';

/** A decimal from the API ("199.00") as a Dutch user types it ("199,00"). */
function dutch(value) {
  return value === null || value === undefined ? '' : String(value).replace('.', ',');
}

/** A new offer. `defaults` comes from GET offers/defaults/. */
export function formFromDefaults(defaults, config) {
  return {
    // The invoice editor's blank form, for the fields its sections read.
    ...emptyForm(),
    quote: defaults.quote ?? null,
    // The account whose profile shows it; null: e-mail only.
    customer: null,
    // The picked days ('YYYY-MM-DD'); null: from sending, for the standard
    // length.
    valid_from: null,
    valid_until: null,
    customer_name: defaults.customer_name ?? '',
    customer_address: '',
    email: defaults.email ?? '',
    language: defaults.language ?? 'nl',
    port_of_loading: defaultPort(config.ports, 'sea', 'loading'),
    port_of_discharge: defaultPort(config.ports, 'sea', 'discharge'),
  };
}

/** The form for a saved offer. */
export function formFromOffer(offer) {
  return {
    ...emptyForm(),
    quote: offer.quote,
    customer: offer.customer ?? null,
    valid_from: offer.valid_from ?? null,
    valid_until: offer.valid_until ?? null,
    customer_name: offer.customer_name,
    customer_address: offer.customer_address,
    email: offer.email,
    language: offer.language,
    freight: offer.freight,
    port_of_loading: offer.port_of_loading,
    port_of_discharge: offer.port_of_discharge,
    goods_description: offer.goods_description,
    pieces: offer.pieces === null ? '' : String(offer.pieces),
    weight_kg: dutch(offer.weight_kg),
    volume_m3: dutch(offer.volume_m3),
    export_verified: offer.export_verified,
    lines: offer.lines.map((line) => ({
      key: newKey(),
      kind: line.kind,
      description: line.description,
      amount: dutch(line.amount),
    })),
  };
}

/** "CW" -> "Curaçao", in Dutch like the rest of the printed offer. */
function countryName(code) {
  try {
    return new Intl.DisplayNames(['nl'], { type: 'region' }).of(code) ?? code;
  } catch {
    // Not a two-letter country code: print it as it is.
    return code;
  }
}

/**
 * What choosing a customer fills in. `customer` is a row from
 * /api/staff/customers/. The offer only gets this text: it is not linked to
 * the account, and changing it later never changes the account.
 */
export function recipientFromCustomer(customer) {
  const addresses = customer.addresses ?? [];
  const address = addresses.find((row) => row.is_default) ?? addresses[0];
  const lines = address
    ? [
        `${address.street ?? ''} ${address.house_number ?? ''}`.trim(),
        [address.postal_code, address.city].filter(Boolean).join(' '),
        address.country ? countryName(address.country) : '',
      ]
    : [];

  return {
    customer: customer.id,
    customer_name: customer.name || customer.username || '',
    email: customer.email ?? '',
    customer_address: lines.filter(Boolean).join('\n'),
  };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * What is wrong with the form, as message keys (offers.errors.<key>):
 * { ok, fields: { name: key }, lines: { lineKey: key }, list: [keys] }.
 * The server checks everything again.
 */
export function validateOffer(form) {
  const fields = {};
  const lines = {};

  if (!form.customer_name.trim()) fields.customer_name = 'name';
  if (!EMAIL.test(form.email.trim())) fields.email = 'email';

  const isNumber = (text) => /^\d+([.,]\d{1,3})?$/.test(text.trim());
  if (form.weight_kg !== '' && !isNumber(form.weight_kg)) fields.weight_kg = 'number';
  if (form.volume_m3 !== '' && !isNumber(form.volume_m3)) fields.volume_m3 = 'number';
  if (form.pieces !== '' && !/^\d+$/.test(form.pieces.trim())) fields.pieces = 'wholeNumber';

  if (form.lines.length === 0) fields.lines = 'noLines';
  for (const line of form.lines) {
    const cents = parseCents(line.amount);
    if (line.kind === 'charge' && !line.description.trim()) lines[line.key] = 'description';
    else if (cents === null) lines[line.key] = 'amount';
    else if (line.kind === 'charge' && cents < 0) lines[line.key] = 'negative';
  }

  const list = [...new Set([...Object.values(fields), ...Object.values(lines)])];
  return { ok: list.length === 0, fields, lines, list };
}

/** The form as the API wants it. Call only on a valid form. */
export function toOfferBody(form) {
  return {
    quote: form.quote,
    customer: form.customer,
    valid_from: form.valid_from,
    valid_until: form.valid_until,
    customer_name: form.customer_name.trim(),
    customer_address: form.customer_address.trim(),
    email: form.email.trim(),
    language: form.language,
    freight: form.freight,
    port_of_loading: form.port_of_loading,
    port_of_discharge: form.port_of_discharge,
    goods_description: form.goods_description,
    pieces: form.pieces === '' ? null : Number.parseInt(form.pieces, 10),
    weight_kg: apiNumber(form.weight_kg),
    volume_m3: apiNumber(form.volume_m3),
    export_verified: form.export_verified,
    lines: form.lines.map((line) => ({
      kind: line.kind,
      description: line.description.trim(),
      amount: centsToDecimal(parseCents(line.amount)),
    })),
  };
}
