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
  // No currency (or the "?" the server uses for none): never assume euros and never print "? 0.00".
  // Just the number; the screens say that the currency is unknown.
  if (!/^[A-Z]{3}$/.test(currency || '')) {
    return new Intl.NumberFormat('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(number);
  }
  try {
    return new Intl.NumberFormat('nl-NL', { style: 'currency', currency }).format(number);
  } catch {
    return `${currency} ${value}`;
  }
}
