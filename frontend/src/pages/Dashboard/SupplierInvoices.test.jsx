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
import { getSupplierInvoiceSummary, listSupplierInvoices } from '../../api/supplierInvoices';
import SupplierInvoices from './SupplierInvoices';

vi.mock('../../api/supplierInvoices', () => ({
  listSupplierInvoices: vi.fn(),
  getSupplierInvoiceSummary: vi.fn(),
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
