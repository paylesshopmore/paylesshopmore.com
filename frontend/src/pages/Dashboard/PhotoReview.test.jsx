// Photo review: the work queue. Nothing is sent without a yes to a named customer,
// and only the photos staff ticked are sent.

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assignPhotos,
  listPhotoReview,
  rejectPhotos,
  searchPhotoCustomers,
  sendPhotos,
  undoRejectPhotos,
} from '../../api/warehouse';
import { ApiError } from '../../api/client';
import { renderWithProviders } from '../../test/utils';
import PhotoReview from './PhotoReview';

vi.mock('../../api/warehouse', async (importOriginal) => ({
  ...(await importOriginal()),
  listPhotoReview: vi.fn(),
  searchPhotoCustomers: vi.fn(),
  assignPhotos: vi.fn(),
  approvePhotos: vi.fn(),
  rejectPhotos: vi.fn(),
  undoRejectPhotos: vi.fn(),
  sendPhotos: vi.fn(),
}));
vi.mock('../../auth/useAuth', () => ({ useAuth: () => ({ user: { role: 'manager' } }) }));

const ANA = { id: 4, name: 'Ana Jansen', email: 'ana@example.com', code: 'PLSM-C00004', city: 'Willemstad' };
const BEA = { id: 5, name: 'Bea Smit', email: 'bea@example.com' };

const photo = (id, extra) => ({
  id,
  url: `/staff/package-photos/${id}/file/`,
  status: 'approved',
  worker: 'Wim',
  uploaded_at: '2026-12-01T10:00:10Z',
  approved_by: 'Mia',
  approved_at: '2026-12-01T11:00:20Z',
  ...extra,
});
const COUNTS = { pending: 0, approved: 3, sent: 0, rejected: 0, replacement_needed: 0 };
const group = (extra) => ({
  key: 'sheet-1',
  sheet_id: 7,
  intake_number: 'PLSM-00005',
  tracking_number: '',
  customer: null,
  customer_fixed: false,
  state: 'needs_customer',
  tasks: ['needs_customer'],
  needs_action: true,
  counts: COUNTS,
  suggestion: null,
  photos: [photo(1), photo(2), photo(3)],
  ...extra,
});
const answer = (g) => ({ results: [g], count: 1, page: 1, has_next: false });

beforeEach(() => {
  listPhotoReview.mockReset();
  sendPhotos.mockReset().mockResolvedValue(null);
  assignPhotos.mockReset().mockResolvedValue(null);
  rejectPhotos.mockReset().mockResolvedValue(null);
  undoRejectPhotos.mockReset().mockResolvedValue(null);
  searchPhotoCustomers.mockReset().mockResolvedValue([ANA, BEA]);
});

describe('Photo review queue', () => {
  it('asks for the packages that need action by default, with one compact toolbar', async () => {
    listPhotoReview.mockResolvedValue(answer(group()));
    renderWithProviders(<PhotoReview />);

    await screen.findByText('Needs customer');
    expect(listPhotoReview).toHaveBeenCalledWith({ state: 'needs_action', search: '', page: 1 });
    expect(screen.getByRole('heading', { name: 'Photo review' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search packages' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('needs_action');
  });

  it('shows the next action as the badge and the rest in the counts', async () => {
    listPhotoReview.mockResolvedValue(
      answer(
        group({
          customer: ANA,
          state: 'ready_to_send',
          counts: { ...COUNTS, approved: 1, sent: 2 },
          photos: [photo(1, { status: 'sent' }), photo(2, { status: 'sent' }), photo(3)],
        }),
      ),
    );
    renderWithProviders(<PhotoReview />);

    expect(await screen.findByText('Ready to send')).toBeInTheDocument();
    expect(screen.getByText('2 sent · 1 ready to send')).toBeInTheDocument();
  });

  it('links the intake sheet, copies its number and says when there is no tracking', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard ?? (navigator.clipboard = { writeText() {} }), 'writeText').mockResolvedValue();
    listPhotoReview.mockResolvedValue(answer(group()));
    renderWithProviders(<PhotoReview />);

    expect(await screen.findByRole('link', { name: 'Open intake sheet PLSM-00005' })).toHaveAttribute('href', '/warehouse/intake?sheet=7');
    expect(screen.getByText('No tracking yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy intake number PLSM-00005' }));
    expect(writeText).toHaveBeenCalledWith('PLSM-00005');
  });

  it('cannot send before a customer is chosen, says why, and saves the one picked from the list', async () => {
    const user = userEvent.setup();
    listPhotoReview.mockResolvedValue(answer(group()));
    renderWithProviders(<PhotoReview />);

    const send = await screen.findByRole('button', { name: 'Send photos' });
    expect(send).toHaveAttribute('aria-disabled', 'true');
    expect(send).toHaveAccessibleDescription('Choose a customer before sending.');

    await user.type(screen.getByRole('combobox', { name: 'Search customer by name or e-mail' }), 'ana');
    // Enough detail to tell two customers with the same name apart.
    const option = await screen.findByRole('option', { name: /Ana Jansen/ });
    expect(option).toHaveTextContent('ana@example.com · PLSM-C00004 · Willemstad');
    await user.click(option);

    expect(assignPhotos).toHaveBeenCalledWith([1, 2, 3], 4);
  });

  it('shows the evidence for a label-scan match and keeps the package unassigned until confirmed', async () => {
    const user = userEvent.setup();
    listPhotoReview.mockResolvedValue(
      answer(
        group({
          suggestion: {
            id: 4,
            name: 'Ana Jansen',
            code: 'PLSM-C00004',
            email: 'a••@example.com',
            city: 'Willemstad',
            strong: true,
            reasons: [{ code: 'prealert_tracking', value: 'PA-12' }],
          },
        }),
      ),
    );
    renderWithProviders(<PhotoReview />);

    expect(await screen.findByText('The label scan suggests Ana Jansen')).toBeInTheDocument();
    expect(screen.getByText('tracking number on pre-alert PA-12')).toBeInTheDocument();
    expect(assignPhotos).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Confirm this is the customer' }));
    expect(assignPhotos).toHaveBeenCalledWith([1, 2, 3], 4, 'Label scan: tracking number on pre-alert PA-12');
  });

  it('sends only the ticked photos, after a confirmation that names the customer', async () => {
    const user = userEvent.setup();
    listPhotoReview.mockResolvedValue(answer(group({ customer: ANA, state: 'ready_to_send' })));
    renderWithProviders(<PhotoReview />);

    await screen.findByText('Ready to send');
    const send = screen.getByRole('button', { name: 'Send photos' });
    expect(send).toHaveAccessibleDescription('Select at least one approved photo to send.');

    await user.click(screen.getByRole('checkbox', { name: 'Select photo 1 for sending' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select photo 2 for sending' }));
    await user.click(screen.getByRole('button', { name: 'Send 2 photos' }));

    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText('Ana Jansen')).toBeInTheDocument();
    expect(within(dialog).getByText('ana@example.com')).toBeInTheDocument();
    expect(within(dialog).getByText('2')).toBeInTheDocument();
    expect(sendPhotos).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Send to this customer' }));
    expect(sendPhotos).toHaveBeenCalledTimes(1);
    expect(sendPhotos).toHaveBeenCalledWith([1, 2], 4);
  });

  it('asks again when the recipient changed since the confirmation opened', async () => {
    const user = userEvent.setup();
    sendPhotos.mockRejectedValueOnce(
      new ApiError('unavailable', { code: 'recipient_changed', customer: { id: 5, name: 'Bea Smit', email: 'bea@example.com' } }, 409),
    );
    listPhotoReview.mockResolvedValue(answer(group({ customer: ANA, state: 'ready_to_send' })));
    renderWithProviders(<PhotoReview />);

    await user.click(await screen.findByRole('checkbox', { name: 'Select photo 1 for sending' }));
    await user.click(screen.getByRole('button', { name: 'Send 1 photo' }));
    await user.click(screen.getByRole('button', { name: 'Send to this customer' }));

    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('The customer changed')).toBeInTheDocument();
    expect(within(dialog).getByText('bea@example.com')).toBeInTheDocument();
    expect(sendPhotos).toHaveBeenCalledTimes(1); // nothing was sent to Bea without a new yes

    await user.click(within(dialog).getByRole('button', { name: 'Send to this customer' }));
    expect(sendPhotos).toHaveBeenLastCalledWith([1], 5);
  });

  it('opens a larger preview with descriptive alt text and closes it with Escape', async () => {
    const user = userEvent.setup();
    listPhotoReview.mockResolvedValue(answer(group()));
    renderWithProviders(<PhotoReview />);

    expect(await screen.findByAltText('Photo 1 of 3, package PLSM-00005')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open photo 2 larger' }));

    const preview = screen.getByRole('dialog', { name: 'Photo preview' });
    expect(within(preview).getByAltText('Photo 2 of 3, package PLSM-00005')).toBeInTheDocument();
    await user.click(within(preview).getByRole('button', { name: 'Zoom in' }));
    expect(within(preview).getByText('Zoom 150%')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Photo preview' })).not.toBeInTheDocument();
  });

  it('rejects with a reason and offers an Undo', async () => {
    const user = userEvent.setup();
    listPhotoReview.mockResolvedValue(answer(group({ customer: ANA, photos: [photo(1, { status: 'pending' })] })));
    renderWithProviders(<PhotoReview />);

    await user.click(await screen.findByRole('button', { name: 'Reject' }));
    await user.type(screen.getByRole('textbox', { name: /Short reason/ }), 'Too dark');
    await user.click(screen.getByRole('button', { name: 'Reject photo' }));
    expect(rejectPhotos).toHaveBeenCalledWith([1], 'Too dark');

    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(undoRejectPhotos).toHaveBeenCalledWith([1]);
  });

  it('says what is shared once and shows different people on their own photo', async () => {
    listPhotoReview.mockResolvedValue(
      answer(group({ photos: [photo(1), photo(2), photo(3, { approved_by: 'Bo' })] })),
    );
    renderWithProviders(<PhotoReview />);

    // All three were taken by Wim at the same minute: said once, in the header.
    expect(await screen.findAllByText(/Taken by Wim/)).toHaveLength(1);
    // Only photo 3 was approved by somebody else, so only it names its approver.
    expect(screen.getAllByText(/Approved by/)).toHaveLength(3);
    expect(screen.getByText(/Approved by Bo/)).toBeInTheDocument();
  });
});
