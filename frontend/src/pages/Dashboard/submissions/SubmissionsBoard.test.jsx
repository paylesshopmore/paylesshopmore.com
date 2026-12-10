// Warehouse submissions: what the warehouse submitted, its status, and who may act on it.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reviewIntakeSheet } from '../../../api/staff';
import { listPhotoReview, listSubmissions } from '../../../api/warehouse';
import { renderWithProviders } from '../../../test/utils';
import SubmissionsBoard from './SubmissionsBoard';

vi.mock('../../../api/warehouse', async (importOriginal) => ({
  ...(await importOriginal()),
  listSubmissions: vi.fn(),
  listPhotoReview: vi.fn(),
}));
vi.mock('../../../api/staff', async (importOriginal) => ({
  ...(await importOriginal()),
  reviewIntakeSheet: vi.fn(),
}));
const auth = vi.hoisted(() => ({ user: { role: 'manager' } }));
vi.mock('../../../auth/useAuth', () => ({ useAuth: () => ({ user: auth.user }) }));

const COUNTS = { pending: 0, approved: 3, sent: 0, rejected: 0, replacement_needed: 0, total: 3, remaining: 3 };
const row = (extra) => ({
  id: 7,
  intake_number: 'PLSM-00005',
  tracking_number: '',
  submitted_by: 'Wim',
  submitted_by_id: 2,
  submitted_at: '2026-12-10T09:30:00Z',
  status: 'needs_review',
  review_status: 'awaiting_review',
  customer: null,
  counts: COUNTS,
  last_sent_at: null,
  last_sent_by: '',
  feedback: [],
  ...extra,
});
const SUMMARY = { needs_review: 1, needs_customer: 0, ready_to_send: 0, sent: 0, needs_action: 1, all: 1 };
const answer = (rows, extra) => ({ results: rows, count: rows.length, page: 1, has_next: false, summary: SUMMARY, ...extra });

beforeEach(() => {
  auth.user = { role: 'manager' };
  listSubmissions.mockReset();
  listPhotoReview.mockReset().mockResolvedValue({ results: [], count: 0, page: 1, has_next: false });
  reviewIntakeSheet.mockReset().mockResolvedValue({});
});

describe('Warehouse submissions', () => {
  it('lists what was submitted with its number, worker, time and status', async () => {
    listSubmissions.mockResolvedValue(answer([row()]));
    renderWithProviders(<SubmissionsBoard />);

    expect(await screen.findByRole('link', { name: 'Open intake sheet PLSM-00005' })).toHaveAttribute(
      'href',
      '/warehouse/intake?sheet=7',
    );
    expect(screen.getByText('No tracking yet')).toBeInTheDocument();
    expect(screen.getByText('Submitted by Wim')).toBeInTheDocument();
    expect(screen.getAllByText('Needs review').length).toBeGreaterThan(0);
    expect(listSubmissions).toHaveBeenCalledWith({ status: 'needs_action', search: '', page: 1 });
  });

  it('shows what was sent and what remains, and keeps the submission in the to-do list', async () => {
    listSubmissions.mockResolvedValue(
      answer([
        row({
          status: 'ready_to_send',
          customer: { id: 4, name: 'Ana Jansen', email: 'ana@example.com' },
          counts: { ...COUNTS, approved: 1, sent: 2, remaining: 1 },
          last_sent_by: 'Mia',
          last_sent_at: '2026-12-10T10:00:00Z',
        }),
      ]),
    );
    renderWithProviders(<SubmissionsBoard />);

    expect(await screen.findByText('2 of 3 photos sent · 1 remaining')).toBeInTheDocument();
    expect(screen.getByText(/Last sent by Mia/)).toBeInTheDocument();
    expect(screen.getByText('Ana Jansen · ana@example.com')).toBeInTheDocument();
  });

  it('lets a manager open the review panel and approve the intake', async () => {
    const user = userEvent.setup();
    listSubmissions.mockResolvedValue(answer([row()]));
    renderWithProviders(<SubmissionsBoard />);

    await user.click(await screen.findByRole('button', { name: 'Review and send' }));
    expect(listPhotoReview).toHaveBeenCalledWith({ sheet: 7, state: '' });
    await user.click(await screen.findByRole('button', { name: 'Approve intake' }));
    expect(reviewIntakeSheet).toHaveBeenCalledWith(7, 'approve', undefined);
  });

  it('sends an intake back with a note the worker will read', async () => {
    const user = userEvent.setup();
    listSubmissions.mockResolvedValue(answer([row()]));
    renderWithProviders(<SubmissionsBoard />);

    await user.click(await screen.findByRole('button', { name: 'Review and send' }));
    await user.click(await screen.findByRole('button', { name: 'Send back for correction' }));
    await user.type(screen.getByRole('textbox', { name: 'What should the worker fix?' }), 'Weigh it again');
    await user.click(screen.getByRole('button', { name: 'Send back' }));
    expect(reviewIntakeSheet).toHaveBeenCalledWith(7, 'correction', 'Weigh it again');
  });

  it('gives a worker their progress and feedback, without the manager actions', async () => {
    auth.user = { role: 'warehouse' };
    listSubmissions.mockResolvedValue(
      answer([row({ feedback: [{ kind: 'photo', photo: 3, text: 'Too dark' }] })], {
        corrections: [{ id: 9, intake_number: 'PLSM-00004', note: 'Weigh it again', reviewed_by: 'Mia', reviewed_at: null }],
      }),
    );
    renderWithProviders(<SubmissionsBoard mine />);

    expect(await screen.findByRole('heading', { name: 'My submissions' })).toBeInTheDocument();
    expect(screen.getByText('Waiting for a manager to check the intake and its photos.')).toBeInTheDocument();
    expect(screen.getByText('Photo to retake: Too dark')).toBeInTheDocument();
    expect(screen.getByText(/Mia wrote: Weigh it again/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Review and send' })).not.toBeInTheDocument();
  });
});
