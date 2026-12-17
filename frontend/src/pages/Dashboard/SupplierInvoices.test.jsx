// Dashboard -> Supplier invoices. What matters: one row per invoice, totals per
// group come from the server (never added up in the browser), an invoice still
// waiting for the VAT review shows its printed VAT and "Still to be reviewed",
// and the quarter and VAT-report views ask the server for the right grouping.
//
// jsdom reports an English browser, so these read the English texts.

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/utils';
import { getSupplierInvoiceSummary, getSupplierInvoiceTotals, listSupplierInvoices } from '../../api/supplierInvoices';
import SupplierInvoices from './SupplierInvoices';

vi.mock('../../auth/useAuth', () => ({ useAuth: () => ({ user: { isAdmin: true } }) }));
vi.mock('../../api/supplierInvoices', () => ({
  listSupplierInvoices: vi.fn(),
  getSupplierInvoiceSummary: vi.fn(),
  getSupplierInvoiceTotals: vi.fn(() => new Promise(() => {})),
  searchInvoiceCustomers: vi.fn(() => Promise.resolve([])),
  getSupplierInvoice: vi.fn(() => new Promise(() => {})),
}));

const ROW = {
  id: 5,
  booking_id: 3,
  shipping_number: 'PLSM-B00003',
  shop_name: 'MediaMarkt',
  order_number: 'ORD-555',
  kind: 'invoice',
  supplier_name: 'Acme BV',
  invoice_number: 'INV-100',
  invoice_date: '2026-11-03',
  currency: 'EUR',
  total_excl: '150.00',
  vat_charged: '25.50',
  total_incl: '175.50',
  confirmed_recoverable: null,
  status: 'needs_review',
  counts_in_totals: true,
};

const TOTALS = {
  invoice_count: 1,
  total_excl: '150.00',
  vat_charged: '25.50',
  total_incl: '175.50',
  confirmed_recoverable: '0.00',
  resolved_vat: '0.00',
  awaiting_review: 1,
  incomplete: 0,
  excluded_duplicates: 0,
};

const SUMMARY = {
  view: 'order',
  groups: [
    { label: 'PLSM-B00003', sub_label: 'MediaMarkt', period: '', currency: 'EUR', booking_id: 3, order_id: 9, totals: TOTALS, invoices: [ROW] },
  ],
  grand_totals: { EUR: TOTALS },
};

beforeEach(() => {
  listSupplierInvoices.mockReset().mockResolvedValue({ results: [ROW], count: 1 });
  getSupplierInvoiceSummary.mockReset().mockResolvedValue(SUMMARY);
});

describe('the upload button', () => {
  it('is there for administrators', async () => {
    listSupplierInvoices.mockResolvedValue({ results: [] });
    renderWithProviders(<SupplierInvoices />);
    expect(await screen.findByRole('button', { name: 'Upload invoice' })).toBeInTheDocument();
  });
});

describe('the invoice list', () => {
  it('shows one row per invoice with the printed VAT and "Still to be reviewed"', async () => {
    renderWithProviders(<SupplierInvoices />);
    const row = (await screen.findByText('Acme BV')).closest('tr');
    expect(within(row).getByText(/25,50/)).toBeInTheDocument();
    // Not 0: nobody has decided yet.
    expect(within(row).getByText('Still to be reviewed')).toBeInTheDocument();
    expect(within(row).getByText('Needs review')).toBeInTheDocument();
  });
});

describe('the order and quarter views', () => {
  it('shows the server totals per order and currency, and counts what is waiting', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SupplierInvoices />);
    await user.click(await screen.findByRole('button', { name: 'Per order' }));

    const group = await screen.findByRole('region', { name: /PLSM-B00003 MediaMarkt/ });
    expect(getSupplierInvoiceSummary).toHaveBeenCalledWith('order', { year: '' });
    const totals = within(group).getByText(/Totals \(EUR\)/).closest('tr');
    expect(within(totals).getByText(/150,00/)).toBeInTheDocument();
    expect(within(totals).getByText(/25,50/)).toBeInTheDocument();
    expect(within(totals).getByText(/175,50/)).toBeInTheDocument();
    expect(within(totals).getByText(/1 waiting for review/)).toBeInTheDocument();
  });

  it('the quarter view asks for the invoice date, the VAT report for the confirmed tax period', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SupplierInvoices />);
    await user.click(await screen.findByRole('button', { name: 'Per quarter' }));
    expect(await screen.findByText('Grouped by the invoice date.')).toBeInTheDocument();
    expect(getSupplierInvoiceSummary).toHaveBeenLastCalledWith('quarter', { year: String(new Date().getFullYear()) });

    await user.click(screen.getByRole('button', { name: 'VAT report' }));
    expect(await screen.findByText(/confirmed by accounting/)).toBeInTheDocument();
    expect(getSupplierInvoiceSummary).toHaveBeenLastCalledWith('vat', { year: String(new Date().getFullYear()) });
  });
});

describe('the Review button', () => {
  it('opens the invoice from the row, only for invoices that still need a look', async () => {
    const user = userEvent.setup();
    listSupplierInvoices.mockResolvedValue({
      results: [ROW, { ...ROW, id: 6, invoice_number: 'INV-200', status: 'reviewed' }],
      count: 2,
    });
    renderWithProviders(<SupplierInvoices />);
    const button = await screen.findByRole('button', { name: 'Review invoice INV-100' });
    expect(screen.queryByRole('button', { name: 'Review invoice INV-200' })).not.toBeInTheDocument();
    await user.click(button);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});

describe('filters and totals', () => {
  const TOTALS = {
    totals: [
      { currency: 'EUR', invoice_count: 2, credit_notes: 1, total_excl: '80.00', total_vat: '16.80', total_incl: '96.80' },
      { currency: 'USD', invoice_count: 1, credit_notes: 0, total_excl: '10.00', total_vat: '0.00', total_incl: '10.00' },
    ],
    excluded: { duplicates: 1, not_read: 0, not_reviewed: 2, unknown_currency: 1, missing_amounts: 0 },
    excluded_count: 4,
    include_unreviewed: false,
    selected: false,
  };
  const ROWS = [
    { ...ROW, id: 5, quarter: '2026-Q2', year: 2026 },
    { ...ROW, id: 6, invoice_number: 'INV-200', quarter: '2026-Q3', year: 2026 },
  ];

  beforeEach(() => {
    listSupplierInvoices.mockReset().mockResolvedValue({ results: ROWS, count: 2 });
    getSupplierInvoiceTotals.mockReset().mockResolvedValue(TOTALS);
  });

  it('shows the quarter and year of every invoice', async () => {
    renderWithProviders(<SupplierInvoices />);
    expect(await screen.findByText('2026 Q2 · 2026')).toBeInTheDocument();
    expect(screen.getByText('2026 Q3 · 2026')).toBeInTheDocument();
  });

  it('shows one total per currency, the credit notes subtracted and what was left out', async () => {
    renderWithProviders(<SupplierInvoices />);
    const totals = await screen.findByRole('region', { name: 'Totals' });
    expect(await within(totals).findByRole('rowheader', { name: 'EUR' })).toBeInTheDocument();
    expect(within(totals).getByRole('rowheader', { name: 'USD' })).toBeInTheDocument();
    expect(within(totals).getByText(/1 credit note\(s\) subtracted/)).toBeInTheDocument();
    expect(within(totals).getByText(/4 left out:/)).toBeInTheDocument();
    expect(within(totals).getByText(/2 not reviewed yet/)).toBeInTheDocument();
    expect(within(totals).getByText(/1 without a currency/)).toBeInTheDocument();
    expect(within(totals).getByText('All 2 invoice(s) that match the filters')).toBeInTheDocument();
  });

  it('asks the server for the filters, keeps them in the address and clears them', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SupplierInvoices />, { route: '/dashboard/supplier-invoices?supplier=acme&year=2026&q=2' });
    await screen.findByRole('region', { name: 'Totals' });
    expect(listSupplierInvoices).toHaveBeenLastCalledWith(
      expect.objectContaining({ supplier: 'acme', year: '2026', quarter: '2026-Q2' }),
    );
    expect(screen.getByLabelText('Supplier')).toHaveValue('acme');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByLabelText('Supplier')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
    expect(listSupplierInvoices).toHaveBeenLastCalledWith(expect.objectContaining({ supplier: '', quarter: '' }));
  });

  it('totals only the ticked rows', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SupplierInvoices />);
    await screen.findByRole('region', { name: 'Totals' });
    await user.click(screen.getByRole('checkbox', { name: 'Select invoice INV-200' }));
    expect(await screen.findByText('Only the 1 ticked invoice(s)')).toBeInTheDocument();
    expect(getSupplierInvoiceTotals).toHaveBeenLastCalledWith(expect.objectContaining({ ids: '6' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select all invoices shown' }));
    expect(getSupplierInvoiceTotals).toHaveBeenLastCalledWith(expect.objectContaining({ ids: '5,6' }));
  });

  it('can include the invoices that are not reviewed yet', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SupplierInvoices />);
    await screen.findByRole('region', { name: 'Totals' });
    await user.click(screen.getByRole('checkbox', { name: 'Include invoices that are not reviewed yet' }));
    expect(getSupplierInvoiceTotals).toHaveBeenLastCalledWith(expect.objectContaining({ include_unreviewed: '1' }));
  });

  it('never prints a question mark in front of an amount when the currency is unknown', async () => {
    const { showMoney } = await import('./supplierInvoice/money');
    expect(showMoney('0.00', '?')).not.toMatch(/\?/);
    expect(showMoney('12.5', '')).toBe('12,50');
    expect(showMoney('12.5', 'EUR')).toMatch(/12,50/);
  });
});
