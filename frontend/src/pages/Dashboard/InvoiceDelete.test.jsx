// Deleting a wrong invoice from the Invoices page: only offered to admins, and
// only done after "are you sure?".

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteInvoice } from '../../api/invoiceEditor';
import { listCustomers, listInvoices } from '../../api/staff';
import { renderWithProviders } from '../../test/utils';
import Invoices from './Invoices';

vi.mock('../../api/invoiceEditor', async (importOriginal) => ({
  ...(await importOriginal()),
  deleteInvoice: vi.fn(),
}));
vi.mock('../../api/staff', async (importOriginal) => ({
  ...(await importOriginal()),
  listInvoices: vi.fn(),
  listCustomers: vi.fn(),
}));

const SENT = {
  id: 13,
  number: 'INV-2026-00013',
  customer: 'Christopher Test',
  customer_id: 52,
  customer_email: 'klant@example.com',
  tracking_number: 'PLSM-1001',
  shipment_status: 'Quote sent',
  status: 'sent',
  status_display: 'Sent',
  dated_on: '2026-11-30',
  sent_at: '2026-11-30T10:14:00Z',
  created_at: '2026-11-30T10:14:00Z',
  value_eur: null,
  print_url: '/api/staff/invoices/13/pdf/',
  can_delete: true,
};

function show(invoice) {
  vi.mocked(listInvoices).mockResolvedValue({ results: [invoice], count: 1 });
  renderWithProviders(<Invoices />);
  return userEvent.setup();
}

beforeEach(() => {
  vi.mocked(listCustomers).mockResolvedValue({ results: [] });
  vi.mocked(deleteInvoice).mockReset().mockResolvedValue(null);
});

describe('Deleting an invoice', () => {
  it('deletes it after "are you sure?", and takes it off the list', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = show(SENT);

    await user.click(await screen.findByRole('button', { name: 'Delete' }));

    expect(ask).toHaveBeenCalledWith(expect.stringContaining('already sent to Christopher Test'));
    expect(deleteInvoice).toHaveBeenCalledWith(13);
    expect(await screen.findByText(/Invoice INV-2026-00013 deleted/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('does nothing when the answer is no', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const user = show(SENT);

    await user.click(await screen.findByRole('button', { name: 'Delete' }));

    expect(deleteInvoice).not.toHaveBeenCalled();
    expect(screen.getByText('INV-2026-00013')).toBeInTheDocument();
  });

  it('keeps the invoice and says so when the server refuses', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.mocked(deleteInvoice).mockRejectedValue(new Error('refused'));
    const user = show(SENT);

    await user.click(await screen.findByRole('button', { name: 'Delete' }));

    expect(await screen.findByText(/could not be deleted/)).toBeInTheDocument();
    expect(screen.getByText('INV-2026-00013')).toBeInTheDocument();
  });

  it('is not offered to someone who may not', async () => {
    show({ ...SENT, can_delete: false });

    expect(await screen.findByText('INV-2026-00013')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });
});
