// Dashboard -> Drafts: asks the server for the drafts, and each one opens in
// the invoice editor.

import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/utils';
import { listInvoices } from '../../api/staff';
import InvoiceDrafts from './InvoiceDrafts';

vi.mock('../../api/staff', async (importOriginal) => ({
  ...(await importOriginal()),
  listInvoices: vi.fn(),
}));

it('lists the drafts, each with an Edit link into the editor', async () => {
  listInvoices.mockResolvedValue({
    results: [{ id: 42, number: 'PLSM20260012', customer: 'John Smith', status: 'pending_review', value_eur: '885.00' }],
    count: 1,
  });
  renderWithProviders(<InvoiceDrafts />);

  expect(await screen.findByText('PLSM20260012')).toBeInTheDocument();
  expect(listInvoices).toHaveBeenCalledWith(expect.objectContaining({ status: 'drafts' }));
  expect(screen.getByRole('link', { name: 'Edit' })).toHaveAttribute('href', '/dashboard/invoices/42/edit');
});

it('says so when there are none', async () => {
  listInvoices.mockResolvedValue({ results: [], count: 0 });
  renderWithProviders(<InvoiceDrafts />);

  expect(await screen.findByText(/No drafts/)).toBeInTheDocument();
});
