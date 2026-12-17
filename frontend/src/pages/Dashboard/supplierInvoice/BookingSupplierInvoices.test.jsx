// The booking's Documents section: the button for administrators, the
// check -> confirm -> save steps, the duplicate warning, and "Visible to
// customer". The server (not these tests) decides who may do what; here we
// check what is shown and what is sent.

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/utils';
import {
  checkSupplierInvoiceUpload,
  listSupplierInvoices,
  shareSupplierInvoice,
  uploadSupplierInvoice,
} from '../../../api/supplierInvoices';
import BookingSupplierInvoices from './BookingSupplierInvoices';

let mockUser = { isAdmin: true };
vi.mock('../../../auth/useAuth', () => ({ useAuth: () => ({ user: mockUser }) }));
vi.mock('../../../api/supplierInvoices', () => ({
  listSupplierInvoices: vi.fn(),
  checkSupplierInvoiceUpload: vi.fn(),
  uploadSupplierInvoice: vi.fn(),
  shareSupplierInvoice: vi.fn(),
}));

const BOOKING = {
  id: 7,
  shipping_number: 'PLSM-00007',
  account: { id: 3, name: 'Ana Customer', email: 'ana@example.com' },
  orders: [{ id: 11, shop_name: 'MediaMarkt' }],
};

const ROW = {
  id: 5,
  original_name: 'mail.pdf',
  source: 'email',
  status: 'needs_review',
  counts_in_totals: true,
  uploaded_by: 'Admin Person',
  uploaded_at: '2026-12-01T10:00:00Z',
  internal_note: 'Sent on Monday',
  visible_to_customer: false,
  shared_at: null,
  confirmed_recoverable: null,
  document_job_id: 9,
};

function show() {
  return renderWithProviders(<BookingSupplierInvoices booking={BOOKING} />);
}

beforeEach(() => {
  mockUser = { isAdmin: true };
  listSupplierInvoices.mockReset().mockResolvedValue({ results: [], count: 0 });
  checkSupplierInvoiceUpload.mockReset().mockResolvedValue([]);
  uploadSupplierInvoice.mockReset().mockResolvedValue({ id: 5 });
  shareSupplierInvoice.mockReset().mockResolvedValue({ id: 5, visible_to_customer: true });
});

describe('the button', () => {
  it('is there for an administrator and not for anybody else', async () => {
    show();
    expect(await screen.findByRole('button', { name: 'Add supplier invoice' })).toBeInTheDocument();
  });

  it('is not shown to office staff', async () => {
    mockUser = { isAdmin: false };
    show();
    await screen.findByText('No supplier invoices on this booking yet.');
    expect(screen.queryByRole('button', { name: 'Add supplier invoice' })).not.toBeInTheDocument();
  });
});

describe('adding an e-mailed PDF', () => {
  it('fills in the customer and booking, asks to confirm, then saves with the note', async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Add supplier invoice' }));

    expect(screen.getByLabelText('Customer')).toHaveValue('Ana Customer');
    expect(screen.getByLabelText('Booking number')).toHaveValue('PLSM-00007');

    const file = new File(['%PDF-1.4'], 'mail.pdf', { type: 'application/pdf' });
    await user.upload(screen.getByLabelText('PDF received by e-mail'), file);
    await user.type(screen.getByLabelText(/Internal note/), 'Sent on Monday');
    await user.click(screen.getByRole('button', { name: 'Check and continue' }));

    // Nothing is saved until the confirmation.
    expect(uploadSupplierInvoice).not.toHaveBeenCalled();
    expect(await screen.findByText(/Save mail\.pdf as a supplier invoice on booking PLSM-00007 of Ana Customer/)).toBeInTheDocument();
    expect(screen.getByText(/Received by e-mail/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Confirm and save' }));
    await waitFor(() =>
      expect(uploadSupplierInvoice).toHaveBeenCalledWith({
        bookingId: 7,
        file,
        orderId: '',
        note: 'Sent on Monday',
      }),
    );
    expect(await screen.findByText(/Added\. It is being scanned/)).toBeInTheDocument();
  });

  it('warns before saving when the same PDF is already stored', async () => {
    checkSupplierInvoiceUpload.mockResolvedValue([
      { id: 2, booking_id: 7, shipping_number: 'PLSM-00007', original_name: 'earlier.pdf', uploaded_at: '2026-11-30T09:00:00Z' },
    ]);
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Add supplier invoice' }));
    await user.upload(
      screen.getByLabelText('PDF received by e-mail'),
      new File(['%PDF-1.4'], 'again.pdf', { type: 'application/pdf' }),
    );
    await user.click(screen.getByRole('button', { name: 'Check and continue' }));
    expect(await screen.findByText(/already stored \(PLSM-00007: earlier\.pdf\)/)).toBeInTheDocument();
    expect(screen.getByText(/left out of the totals/)).toBeInTheDocument();
  });

  it('refuses a missing file and a non-PDF without asking the server', async () => {
    const user = userEvent.setup({ applyAccept: false });
    show();
    await user.click(await screen.findByRole('button', { name: 'Add supplier invoice' }));
    await user.click(screen.getByRole('button', { name: 'Check and continue' }));
    expect(await screen.findByText('Choose the PDF first.')).toBeInTheDocument();
    await user.upload(
      screen.getByLabelText('PDF received by e-mail'),
      new File(['x'], 'notes.txt', { type: 'text/plain' }),
    );
    await user.click(screen.getByRole('button', { name: 'Check and continue' }));
    expect(await screen.findByText('Only a PDF, JPG or PNG can be added as a supplier invoice.')).toBeInTheDocument();
    expect(checkSupplierInvoiceUpload).not.toHaveBeenCalled();
  });
});

describe('the list', () => {
  it('shows the source, who added it, the note, and that the recoverable VAT is still to be reviewed', async () => {
    listSupplierInvoices.mockResolvedValue({ results: [ROW], count: 1 });
    show();
    const item = (await screen.findByTestId('booking-supplier-invoice'));
    expect(within(item).getByText('Received by e-mail')).toBeInTheDocument();
    expect(within(item).getByText(/Added by Admin Person/)).toBeInTheDocument();
    expect(within(item).getByText(/Note: Sent on Monday/)).toBeInTheDocument();
    expect(within(item).getByText('Recoverable VAT: still to be reviewed')).toBeInTheDocument();
    expect(within(item).getByRole('link', { name: 'Open in Document review' })).toHaveAttribute(
      'href',
      '/dashboard/document-review?open=9',
    );
    // Hidden from the customer until the box is ticked.
    expect(within(item).getByRole('checkbox', { name: 'Visible to customer' })).not.toBeChecked();
  });

  it('"Visible to customer" asks the server, then reloads the list', async () => {
    listSupplierInvoices.mockResolvedValue({ results: [ROW], count: 1 });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('checkbox', { name: 'Visible to customer' }));
    await waitFor(() => expect(shareSupplierInvoice).toHaveBeenCalledWith(5, true));
    expect(listSupplierInvoices).toHaveBeenCalledTimes(2);
  });

  it('marks a possible duplicate as not counted', async () => {
    listSupplierInvoices.mockResolvedValue({ results: [{ ...ROW, counts_in_totals: false }], count: 1 });
    show();
    expect(await screen.findByText('Possible duplicate: not counted in totals')).toBeInTheDocument();
  });
});
