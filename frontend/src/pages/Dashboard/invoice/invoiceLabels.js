// The words printed around the data on an invoice ("Factuurnummer", "Stuks").
// A copy of backend/invoicing/labels.py DEFAULTS: the server prints the PDF
// from the settings and the live preview does the same, so both must start
// from the same words. The settings page (InvoiceSettingsPage.jsx) edits them.

export const DEFAULT_LABELS = {
  title: 'FACTUUR',
  invoice_number: 'Factuurnummer',
  invoice_date: 'Factuurdatum',
  order_number: 'Ordernummer',
  shipment_number: 'Zendingsnummer',
  loading_port: 'Laadhaven',
  discharge_port: 'Loshaven',
  goods: 'Goederen omschrijving',
  pieces: 'Stuks',
  weight: 'Gewicht',
  volume: 'Volume',
  volume_weight: 'Volumegewicht',
  subtotal: 'Subtotaal dienstverlening',
  total_excl: 'Totaal excl. BTW:',
  vat: 'Totaal BTW',
  vat_export: 'Export',
  total: 'Totaal te betalen:',
  credit: 'Creditbedrag (te ontvangen):',
  kvk: 'KVK',
  vat_number: 'BTW',
  iban: 'IBAN',
  email: 'E-mail',
  website: 'Website',
  phone: 'Telefoonnummer',
  continued: '(vervolg)',
};

/** The stored words laid over the defaults; blank means the default. */
export function mergeLabels(stored) {
  const merged = {};
  for (const [key, fallback] of Object.entries(DEFAULT_LABELS)) {
    merged[key] = String(stored?.[key] ?? '').trim() || fallback;
  }
  return merged;
}
