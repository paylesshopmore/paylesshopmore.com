// What a customer sees of the supplier invoices our team added to their
// booking: a link to the PDF, once it is shared. Nothing else.

import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/utils';
import { getMySupplierInvoices } from '../../api/supplierInvoices';
import { SharedSupplierInvoices } from './OrderDocuments';

vi.mock('../../api/supplierInvoices', () => ({
  getMySupplierInvoices: vi.fn(),
  mySupplierInvoiceFileUrl: (booking, invoice) => `/files/${booking}/${invoice}`,
}));

beforeEach(() => getMySupplierInvoices.mockReset());

describe('invoices our team shared', () => {
  it('lists only the PDFs the office added, as links', async () => {
    getMySupplierInvoices.mockResolvedValue([
      { id: 1, original_name: 'own-upload.pdf', added_by_office: false, order_id: 4, status: 'received' },
      { id: 2, original_name: 'from-the-shop.pdf', added_by_office: true, order_id: null, status: 'in_review' },
    ]);
    renderWithProviders(<SharedSupplierInvoices bookingId={9} />);
    const link = await screen.findByRole('link', { name: /from-the-shop\.pdf/ });
    expect(link).toHaveAttribute('href', '/files/9/2');
    expect(screen.queryByText(/own-upload\.pdf/)).not.toBeInTheDocument();
  });

  it('draws nothing when nothing is shared', async () => {
    getMySupplierInvoices.mockResolvedValue([]);
    renderWithProviders(<SharedSupplierInvoices bookingId={9} />);
    await vi.waitFor(() => expect(getMySupplierInvoices).toHaveBeenCalled());
    expect(screen.queryByTestId('shared-supplier-invoices')).not.toBeInTheDocument();
  });
});
