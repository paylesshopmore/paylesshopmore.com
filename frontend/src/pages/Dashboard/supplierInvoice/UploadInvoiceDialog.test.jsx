// The upload form: customer first, then one of THEIR bookings, or "Unassigned".

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/utils';
import {
  checkSupplierInvoiceUpload,
  getInvoiceCustomerBookings,
  searchInvoiceCustomers,
  uploadSupplierInvoice,
} from '../../../api/supplierInvoices';
import UploadInvoiceDialog from './UploadInvoiceDialog';

vi.mock('../../../api/supplierInvoices', () => ({
  checkSupplierInvoiceUpload: vi.fn(),
  getInvoiceCustomerBookings: vi.fn(),
  searchInvoiceCustomers: vi.fn(),
  uploadSupplierInvoice: vi.fn(),
}));

const ANA = { id: 7, name: 'Ana Customer', email: 'ana@example.com' };
const BOOKING = { id: 70, shipping_number: 'PLSM-00070', status: 'new', orders: [{ id: 700, shop_name: 'MediaMarkt' }] };

beforeEach(() => {
  searchInvoiceCustomers.mockReset().mockResolvedValue([ANA]);
  getInvoiceCustomerBookings.mockReset().mockResolvedValue([BOOKING]);
  checkSupplierInvoiceUpload.mockReset().mockResolvedValue([]);
  uploadSupplierInvoice.mockReset().mockResolvedValue({ id: 5 });
});

const pdf = () => new File(['%PDF-1.4'], 'mail.pdf', { type: 'application/pdf' });

describe('uploading an invoice that came by e-mail', () => {
  it('loads only the chosen customer\'s bookings and saves on one of them', async () => {
    const user = userEvent.setup();
    const onAdded = vi.fn();
    renderWithProviders(<UploadInvoiceDialog onClose={() => {}} onAdded={onAdded} />);

    await screen.findByRole('option', { name: /Ana Customer/ });
    await user.selectOptions(screen.getByLabelText('Customer'), '7');
    expect(getInvoiceCustomerBookings).toHaveBeenCalledWith('7');
    await user.selectOptions(await screen.findByLabelText('Booking number'), '70');
    await user.selectOptions(await screen.findByLabelText('Store (optional)'), '700');
    await user.upload(screen.getByLabelText(/Invoice file/), pdf());
    await user.click(screen.getByRole('button', { name: 'Check and continue' }));
    await user.click(await screen.findByRole('button', { name: 'Confirm and save' }));

    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ id: 5 }));
    expect(uploadSupplierInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: '7', bookingId: '70', orderId: '700' }),
    );
  });

  it('allows "Unassigned": a customer with no booking, or nobody at all', async () => {
    const user = userEvent.setup();
    renderWithProviders(<UploadInvoiceDialog onClose={() => {}} onAdded={() => {}} />);
    // The booking list is disabled until a customer is chosen; "Unassigned" is the starting value.
    expect(await screen.findByLabelText('Booking number')).toBeDisabled();
    await user.upload(screen.getByLabelText(/Invoice file/), pdf());
    await user.click(screen.getByRole('button', { name: 'Check and continue' }));
    expect(await screen.findByText(/UNASSIGNED supplier invoice/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm and save' }));
    await waitFor(() => expect(uploadSupplierInvoice).toHaveBeenCalled());
    expect(uploadSupplierInvoice.mock.calls[0][0]).toMatchObject({ customerId: null, bookingId: null });
  });

  it('warns when the same file is already stored', async () => {
    const user = userEvent.setup();
    checkSupplierInvoiceUpload.mockResolvedValue([{ id: 2, booking_id: 3, shipping_number: 'PLSM-00003', original_name: 'earlier.pdf' }]);
    renderWithProviders(<UploadInvoiceDialog onClose={() => {}} onAdded={() => {}} />);
    await user.upload(await screen.findByLabelText(/Invoice file/), pdf());
    await user.click(screen.getByRole('button', { name: 'Check and continue' }));
    expect(await screen.findByText(/already stored.*PLSM-00003: earlier\.pdf/)).toBeInTheDocument();
  });

  it('shows the server\'s refusal for a booking that is not the customer\'s', async () => {
    const user = userEvent.setup();
    uploadSupplierInvoice.mockRejectedValue({ fields: { booking: 'That booking does not belong to the selected customer.' } });
    renderWithProviders(<UploadInvoiceDialog onClose={() => {}} onAdded={() => {}} />);
    await user.upload(await screen.findByLabelText(/Invoice file/), pdf());
    await user.click(screen.getByRole('button', { name: 'Check and continue' }));
    await user.click(await screen.findByRole('button', { name: 'Confirm and save' }));
    expect(await screen.findByText('That booking does not belong to the selected customer.')).toBeInTheDocument();
  });

  it('refuses a file that is not a PDF, JPG or PNG without asking the server', async () => {
    const user = userEvent.setup({ applyAccept: false });
    renderWithProviders(<UploadInvoiceDialog onClose={() => {}} onAdded={() => {}} />);
    await user.upload(await screen.findByLabelText(/Invoice file/), new File(['x'], 'notes.txt', { type: 'text/plain' }));
    await user.click(screen.getByRole('button', { name: 'Check and continue' }));
    expect(await screen.findByText('Only a PDF, JPG or PNG can be added as a supplier invoice.')).toBeInTheDocument();
    expect(checkSupplierInvoiceUpload).not.toHaveBeenCalled();
  });
});
