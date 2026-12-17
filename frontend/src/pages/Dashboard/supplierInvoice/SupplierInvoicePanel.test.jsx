// The supplier invoice review panel. What matters:
//   * the VAT printed on the invoice stays visible while the recoverable
//     amount is waiting, and the waiting amount says so in words (never 0);
//   * missing / conflicting values are highlighted, and a flag can only be
//     accepted with a note;
//   * only an authorised reviewer gets the confirm buttons, and a confirmation
//     is sent with its reason and supporting documents;
//   * the source page button jumps the PDF to that page.
//
// jsdom reports an English browser, so these read the English texts.

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/utils';
import {
  acknowledgeSupplierInvoiceFlag,
  confirmSupplierVat,
  editSupplierInvoiceFields,
  getSupplierEvidenceCandidates,
  getSupplierInvoice,
  rereadSupplierInvoice,
} from '../../../api/supplierInvoices';
import SupplierInvoicePanel from './SupplierInvoicePanel';

vi.mock('../../../api/supplierInvoices', () => ({
  acknowledgeSupplierInvoiceFlag: vi.fn(),
  addSupplierVatAdjustment: vi.fn(),
  confirmSupplierVat: vi.fn(),
  decideSupplierInvoiceDuplicate: vi.fn(),
  editSupplierInvoiceAssessment: vi.fn(),
  editSupplierInvoiceFields: vi.fn(),
  getSupplierEvidenceCandidates: vi.fn(),
  getSupplierInvoice: vi.fn(),
  linkSupplierCreditNote: vi.fn(),
  markSupplierInvoiceReviewed: vi.fn(),
  rereadSupplierInvoice: vi.fn(),
  setSupplierInvoiceOrder: vi.fn(),
  setSupplierTaxPeriod: vi.fn(),
  withdrawSupplierVat: vi.fn(),
}));

const INVOICE = {
  id: 5,
  booking_id: 3,
  shipping_number: 'PLSM-B00003',
  order_id: 9,
  shop_name: 'MediaMarkt',
  order_number: 'ORD-555',
  kind: 'invoice',
  status: 'reviewed',
  supplier_name: 'Acme BV',
  supplier_vat_id: 'NL123456789B01',
  buyer_name: 'Pay Less Shop More',
  invoice_number: 'INV-100',
  invoice_date: '2026-11-03',
  order_reference: 'ORD-555',
  currency: 'EUR',
  total_excl: '150.00',
  vat_charged: '25.50',
  total_incl: '175.50',
  document_discount: null,
  confirmed_recoverable: null,
  tax_period: '',
  resolved_vat: '0.00',
  duplicate_status: 'none',
  duplicate_of: null,
  credit_for: null,
  lines: [{ description: 'Monitor', quantity: '1', unit_price: '100.00', discount: '', net_amount: '100.00', vat_rate: '21', page: 1 }],
  vat_breakdown: [
    { rate: '21', base: '100.00', vat: '21.00', page: 1 },
    { rate: '9', base: '50.00', vat: '4.50', page: 1 },
  ],
  amount_pages: { total_excl: 2, total_vat: 2, total_incl: 2 },
  unreadable_fields: [],
  page_count: 2,
  is_scanned: false,
  original_name: 'factuur.pdf',
  last_error: '',
  original_extraction: { supplier_name: 'Acme BV' },
  flags: [],
  reviewed_by: 'Office Worker',
  reviewed_at: '2026-11-04T09:00:00Z',
  assessment: {
    addressed_to: 'paylessshopmore',
    purchaser: 'paylessshopmore',
    role: 'buyer',
    buyer_name: 'Pay Less Shop More',
    edited: true,
    booking: { destination: 'CW', destination_label: 'Curaçao', freight: 'sea', freight_label: 'Zeevracht', sea_status: 'shipped' },
    export_evidence: { status: 'missing', documents: [] },
    suggestion: {
      route: 'manual_review',
      amount: null,
      rules_version: '',
      reasons: [{ code: 'rules_not_approved', message: 'The accountant has not approved the VAT rules yet.' }],
    },
    rules: { approved: false, version: '' },
  },
  confirmation: { confirmed: false, amount: null, label: 'Nog te beoordelen', reason: '', by: '', at: null, documents: [] },
  adjustments: [],
  credit_notes: [],
  events: [{ id: 1, action: 'received', action_display: 'Received', actor: '', field: '', reason: '', created_at: '2026-11-03T09:00:00Z' }],
  booking_orders: [{ id: 9, label: 'MediaMarkt ORD-555' }],
  related_invoices: [],
  can_confirm_vat: false,
};

beforeEach(() => {
  getSupplierInvoice.mockReset().mockResolvedValue(INVOICE);
  getSupplierEvidenceCandidates.mockReset().mockResolvedValue([{ id: 31, name: 'export-declaration.pdf', kind_label: 'Customs form' }]);
  confirmSupplierVat.mockReset().mockResolvedValue({
    ...INVOICE,
    confirmation: { confirmed: true, amount: '25.50', reason: 'Bought by PLSM', by: 'Admin', at: '2026-11-05T09:00:00Z', documents: [] },
  });
  acknowledgeSupplierInvoiceFlag.mockReset().mockResolvedValue(INVOICE);
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, blob: () => Promise.resolve(new Blob(['%PDF'])) })));
  URL.createObjectURL = vi.fn(() => 'blob:invoice');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function open() {
  renderWithProviders(<SupplierInvoicePanel invoiceId={5} />);
  return screen.findByRole('region', { name: 'VAT on the supplier invoice' });
}

describe('the three VAT blocks', () => {
  it('shows the printed VAT while the recoverable amount is waiting', async () => {
    const printed = await open();
    // The VAT printed on the invoice is there...
    expect(within(printed).getByTestId('printed-vat')).toHaveTextContent('25,50');
    // ...and the confirmed amount is a sentence, not a zero.
    const confirmed = screen.getByRole('region', { name: 'Confirmed recoverable VAT' });
    expect(within(confirmed).getByTestId('confirmed-vat')).toHaveTextContent('Still to be reviewed');
    expect(within(confirmed).getByTestId('confirmed-vat')).not.toHaveTextContent('0,00');
  });

  it('shows the assessment: booking facts, missing evidence and why it is manual', async () => {
    await open();
    const assessment = screen.getByRole('region', { name: 'VAT assessment' });
    expect(within(assessment).getByText('Curaçao')).toBeInTheDocument();
    expect(within(assessment).getByText(/shipped/)).toBeInTheDocument();
    expect(within(assessment).getByText('No export evidence linked')).toBeInTheDocument();
    expect(within(assessment).getByText('Manual review')).toBeInTheDocument();
    expect(within(assessment).getByText(/nothing is suggested/)).toBeInTheDocument();
    expect(within(assessment).getByText('The accountant has not approved the VAT rules yet.')).toBeInTheDocument();
    // The other two kinds of VAT are explicitly kept out.
    expect(within(assessment).getByText(/assessed separately/)).toBeInTheDocument();
  });

  it('shows who confirmed, why and with what, once confirmed', async () => {
    getSupplierInvoice.mockResolvedValue({
      ...INVOICE,
      confirmation: {
        confirmed: true,
        amount: '25.50',
        reason: 'Bought by PLSM',
        by: 'Admin Person',
        at: '2026-11-05T09:00:00Z',
        documents: [{ id: 31, name: 'export-declaration.pdf' }],
        tax_period_by: '',
      },
    });
    await open();
    const confirmed = screen.getByRole('region', { name: 'Confirmed recoverable VAT' });
    expect(within(confirmed).getByTestId('confirmed-vat')).toHaveTextContent('25,50');
    expect(within(confirmed).getByText(/Admin Person/)).toBeInTheDocument();
    expect(within(confirmed).getByText('Bought by PLSM')).toBeInTheDocument();
    expect(within(confirmed).getByText('export-declaration.pdf')).toBeInTheDocument();
  });
});

describe('who may confirm', () => {
  it('office workers get no confirm button, only the explanation', async () => {
    await open();
    expect(screen.queryByRole('button', { name: 'Confirm recoverable VAT' })).not.toBeInTheDocument();
    expect(screen.getByText(/Only an authorised reviewer/)).toBeInTheDocument();
  });

  it('an authorised reviewer confirms with a reason and supporting documents', async () => {
    getSupplierInvoice.mockResolvedValue({ ...INVOICE, can_confirm_vat: true });
    const user = userEvent.setup();
    await open();

    await user.click(screen.getByRole('button', { name: 'Confirm recoverable VAT' }));
    await user.click(await screen.findByRole('checkbox', { name: /export-declaration\.pdf/ }));
    const confirmButton = screen.getByRole('button', { name: 'Confirm' });
    // A reason is required.
    expect(confirmButton).toBeDisabled();
    await user.type(screen.getByLabelText('Reason'), 'Bought by PLSM');
    await user.click(confirmButton);

    expect(confirmSupplierVat).toHaveBeenCalledWith(5, {
      amount: '25.50',
      reason: 'Bought by PLSM',
      documents: [31],
      tax_period: '',
    });
    expect(await screen.findByText('The recoverable VAT is confirmed.')).toBeInTheDocument();
  });

  it('cannot confirm before the extraction is marked correct', async () => {
    getSupplierInvoice.mockResolvedValue({ ...INVOICE, can_confirm_vat: true, status: 'needs_review' });
    await open();
    expect(screen.getByRole('button', { name: 'Confirm recoverable VAT' })).toBeDisabled();
  });
});

describe('what needs checking', () => {
  const FLAGGED = {
    ...INVOICE,
    status: 'needs_review',
    invoice_number: '',
    flags: [
      { code: 'missing:invoice_number', severity: 'blocking', field: 'invoice_number', message: 'The invoice number was not found.', acknowledgeable: false, accepted: null },
      { code: 'recon:vat_sum', severity: 'blocking', field: 'total_vat', message: 'The VAT of all rates does not add up to the total VAT.', acknowledgeable: true, accepted: null },
    ],
  };

  it('highlights the problem fields and lists every flag', async () => {
    getSupplierInvoice.mockResolvedValue(FLAGGED);
    await open();
    expect(screen.getByText(/The invoice number was not found/)).toBeInTheDocument();
    expect(document.querySelector('tr[data-field="invoice_number"]').className).toMatch(/problem/);
    expect(document.querySelector('tr[data-field="total_vat"]').className).toMatch(/problem/);
    expect(document.querySelector('tr[data-field="supplier_name"]').className).not.toMatch(/problem/);
  });

  it('a missing value cannot be accepted, a mismatch can - with a note', async () => {
    getSupplierInvoice.mockResolvedValue(FLAGGED);
    const user = userEvent.setup();
    await open();

    const missing = document.querySelector('[data-flag="missing:invoice_number"]');
    expect(within(missing).queryByRole('button', { name: 'Accept as printed' })).not.toBeInTheDocument();

    const mismatch = document.querySelector('[data-flag="recon:vat_sum"]');
    await user.click(within(mismatch).getByRole('button', { name: 'Accept as printed' }));
    const accept = within(mismatch).getByRole('button', { name: 'Accept' });
    expect(accept).toBeDisabled();
    await user.type(within(mismatch).getByLabelText('Why is this accepted? (required)'), 'Printed like that');
    await user.click(accept);
    expect(acknowledgeSupplierInvoiceFlag).toHaveBeenCalledWith(5, 'recon:vat_sum', 'Printed like that');
  });
});

describe('opened with the Edit button in the list', () => {
  it('starts in the edit form, filled in, and Cancel leaves it closed', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SupplierInvoicePanel invoiceId={5} startEditing />);

    expect(await screen.findByDisplayValue('ORD-555')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByDisplayValue('ORD-555')).not.toBeInTheDocument();
  });
});

describe('an invoice stuck on "Being read"', () => {
  it('can still be read again', async () => {
    getSupplierInvoice.mockResolvedValue({ ...INVOICE, status: 'reading' });
    renderWithProviders(<SupplierInvoicePanel invoiceId={5} />);

    expect(await screen.findByRole('button', { name: /read again/i })).toBeEnabled();
  });
});

describe('what was found', () => {
  const WITH_STATUS = {
    ...INVOICE,
    billing_address: 'Kade 1, Amsterdam',
    delivery_address: '',
    quarter: '2026-Q2',
    year: 2026,
    vat_rates: ['21', '9'],
    field_status: {
      billing_address: { status: 'found', value: 'Kade 1, Amsterdam' },
      delivery_address: { status: 'not_found', value: null },
      total_incl: { status: 'needs_review', value: '175.50' },
      vat_rate: { status: 'found', value: '21, 9' },
    },
  };

  it('shows two separate addresses, the quarter and year, and every VAT rate', async () => {
    getSupplierInvoice.mockResolvedValue(WITH_STATUS);
    await open();
    expect(screen.getByText('Kade 1, Amsterdam')).toBeInTheDocument();
    const delivery = document.querySelector('[data-field="delivery_address"]');
    expect(delivery).toHaveTextContent('Delivery address');
    expect(delivery).toHaveTextContent('not found');
    expect(document.querySelector('[data-field="quarter"]')).toHaveTextContent('2026 Q2 · 2026');
    expect(document.querySelector('[data-field="vat_rate"]')).toHaveTextContent('21%, 9%');
  });

  it('says "Needs review" in words next to a doubtful value', async () => {
    getSupplierInvoice.mockResolvedValue(WITH_STATUS);
    await open();
    expect(document.querySelector('[data-field="total_incl"]')).toHaveTextContent('Needs review');
  });

  it('labels a shipping line so it is not mistaken for a product', async () => {
    getSupplierInvoice.mockResolvedValue({
      ...WITH_STATUS,
      lines: [
        ...INVOICE.lines,
        { description: 'Freight', quantity: '1', unit_price: '99.00', discount: '', net_amount: '99.00', vat_rate: '21', page: 1, line_type: 'shipping' },
      ],
    });
    await open();
    expect(await screen.findByText('Shipping')).toBeInTheDocument();
  });

  it('shows a photo or scan as a picture', async () => {
    getSupplierInvoice.mockResolvedValue({ ...WITH_STATUS, content_type: 'image/png', page_count: 1, is_scanned: true });
    await open();
    expect(await screen.findByRole('img', { name: /preview|original/i })).toBeInTheDocument();
  });
});

describe('Read again on an invoice a person worked on', () => {
  it('asks the clearer question and sends the confirmation', async () => {
    const user = userEvent.setup();
    getSupplierInvoice.mockResolvedValue({ ...INVOICE, has_reviewed_values: true });
    rereadSupplierInvoice.mockResolvedValue({ ...INVOICE, status: 'queued' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await open();
    await user.click(await screen.findByRole('button', { name: /read again/i }));
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/REPLACES those values/));
    expect(rereadSupplierInvoice).toHaveBeenCalledWith(5, { confirmOverwrite: true });
  });

  it('does nothing when the person says no', async () => {
    const user = userEvent.setup();
    getSupplierInvoice.mockResolvedValue({ ...INVOICE, has_reviewed_values: true });
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await open();
    await user.click(await screen.findByRole('button', { name: /read again/i }));
    expect(rereadSupplierInvoice).not.toHaveBeenCalled();
  });

  it('does not ask for the confirmation when nothing was reviewed', async () => {
    const user = userEvent.setup();
    getSupplierInvoice.mockResolvedValue({ ...INVOICE, status: 'needs_review', has_reviewed_values: false });
    rereadSupplierInvoice.mockResolvedValue({ ...INVOICE, status: 'queued' });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await open();
    await user.click(await screen.findByRole('button', { name: /read again/i }));
    expect(rereadSupplierInvoice).toHaveBeenCalledWith(5, { confirmOverwrite: false });
  });
});

describe('customer and booking', () => {
  it('shows where an unassigned invoice is and offers administrators to assign it', async () => {
    getSupplierInvoice.mockResolvedValue({ ...INVOICE, booking_id: null, customer: '', customer_id: null, shipping_number: '', can_confirm_vat: true });
    await open();
    expect(screen.getByText('Now: Unassigned · Unassigned')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign or move' })).toBeInTheDocument();
  });

  it('does not offer the move to anyone who is not an administrator', async () => {
    getSupplierInvoice.mockResolvedValue({ ...INVOICE, can_confirm_vat: false });
    await open();
    expect(screen.queryByRole('button', { name: 'Assign or move' })).not.toBeInTheDocument();
  });
});

describe('the currency', () => {
  it('offers one click to set a missing currency to euro', async () => {
    const user = userEvent.setup();
    getSupplierInvoice.mockResolvedValue({ ...INVOICE, currency: '', status: 'needs_review', confirmation: { ...INVOICE.confirmation, confirmed: false } });
    editSupplierInvoiceFields.mockResolvedValue({ ...INVOICE, currency: 'EUR' });
    await open();
    await user.click(await screen.findByRole('button', { name: 'Set to € EUR' }));
    expect(editSupplierInvoiceFields).toHaveBeenCalledWith(5, { currency: 'EUR' }, '');
  });
});

describe('the PDF', () => {
  it('jumps to the page an amount was read from', async () => {
    const user = userEvent.setup();
    await open();
    // Must be an iframe: index.html's policy (object-src 'none') blocks an <object>.
    const frame = () => document.querySelector('iframe');
    // The PDF is fetched first; the frame appears when it has arrived.
    await waitFor(() => expect(frame()).not.toBeNull());
    expect(frame().getAttribute('src')).toBe('blob:invoice#page=1');

    await user.click(screen.getAllByRole('button', { name: 'Show page 2' })[0]);
    expect(frame().getAttribute('src')).toBe('blob:invoice#page=2');
  });
});
