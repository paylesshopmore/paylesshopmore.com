// src/pages/Dashboard/supplierInvoice/money.js
//
// How an amount from the server is SHOWN. The server sends money as text such
// as "25.50" (it does all the arithmetic, with exact decimals); this only
// formats it for the screen and never adds or compares amounts.

/** "25.50" -> "€ 25,50". Empty -> "—". An unknown currency code is shown as text. */
export function showMoney(value, currency) {
  if (value === null || value === undefined || value === '') return '—';
  const number = Number(value);
  if (Number.isNaN(number)) return String(value);
  try {
    return new Intl.NumberFormat('nl-NL', { style: 'currency', currency: currency || 'EUR' }).format(number);
  } catch {
    return `${currency} ${value}`;
  }
}
