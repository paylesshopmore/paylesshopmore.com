// Package Photo Review: nothing is sent without a yes to a named customer.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assignPhotos, listPhotoReview, searchPhotoCustomers, sendPhotos } from '../../api/warehouse';
import { renderWithProviders } from '../../test/utils';
import PhotoReview from './PhotoReview';

vi.mock('../../api/warehouse', async (importOriginal) => ({
  ...(await importOriginal()),
  listPhotoReview: vi.fn(),
  searchPhotoCustomers: vi.fn(),
  assignPhotos: vi.fn(),
  approvePhotos: vi.fn(),
  rejectPhotos: vi.fn(),
  sendPhotos: vi.fn(),
}));
vi.mock('../../auth/useAuth', () => ({ useAuth: () => ({ user: { role: 'manager' } }) }));

const ANA = { id: 4, name: 'Ana Jansen', email: 'ana@example.com' };
const photo = { id: 9, url: '/staff/package-photos/9/file/', status: 'approved', worker: 'Wim', uploaded_at: '2026-12-01T10:00:00Z', approved_by: 'Mia', approved_at: '2026-12-01T11:00:00Z' };
const group = (extra) => ({
  key: 'sheet-1', intake_number: 'PLSM00900', tracking_number: '', customer: null, customer_fixed: false, photos: [photo], ...extra,
});
const answer = (g) => ({ results: [g], count: 1, page: 1, has_next: false });

beforeEach(() => {
  listPhotoReview.mockReset();
  sendPhotos.mockReset().mockResolvedValue(null);
  assignPhotos.mockReset().mockResolvedValue(null);
  searchPhotoCustomers.mockReset().mockResolvedValue([ANA]);
});

describe('Package Photo Review', () => {
  it('cannot send before a customer is assigned, and assigns one found by name', async () => {
    const user = userEvent.setup();
    listPhotoReview.mockResolvedValue(answer(group()));
    renderWithProviders(<PhotoReview />);

    expect(await screen.findByRole('button', { name: 'Send to customer (1)' })).toBeDisabled();
    expect(screen.getByText('PLSM00900')).toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: 'Find a customer by name or e-mail' }), 'ana');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await user.click(await screen.findByRole('button', { name: 'Assign' }));

    expect(assignPhotos).toHaveBeenCalledWith([9], 4);
  });

  it('sends only after the confirmation names the customer', async () => {
    const user = userEvent.setup();
    listPhotoReview.mockResolvedValue(answer(group({ customer: ANA })));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderWithProviders(<PhotoReview />);

    const send = await screen.findByRole('button', { name: 'Send to customer (1)' });
    await user.click(send);
    expect(sendPhotos).not.toHaveBeenCalled();
    expect(confirm.mock.calls[0][0]).toContain('Ana Jansen (ana@example.com)');

    await user.click(send);
    expect(sendPhotos).toHaveBeenCalledWith([9], 4);
    confirm.mockRestore();
  });
});
