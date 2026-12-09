// Dashboard -> Warehouse mailbox: list, read, mark read, failed mail.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listWarehouseMail, markWarehouseMailRead } from '../../api/staff';
import { renderWithProviders } from '../../test/utils';
import Mailbox from './Mailbox';

vi.mock('../../api/staff', async (importOriginal) => ({
  ...(await importOriginal()),
  listWarehouseMail: vi.fn(),
  markWarehouseMailRead: vi.fn(),
}));

const MAIL = {
  id: 1,
  to_address: 'loods@paylesshopmore.com',
  subject: 'New pre-alert 3SABC1234567',
  body: 'Contents: <b>Computer motherboard</b>',
  status: 'sent',
  error: '',
  created_at: '2026-12-09T10:00:00Z',
  unread: true,
  prealert_reference: 'PA-1',
};

describe('Mailbox', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    markWarehouseMailRead.mockResolvedValue(null);
  });

  it('says so when there is no mail', async () => {
    listWarehouseMail.mockResolvedValue({ unread: 0, results: [] });
    renderWithProviders(<Mailbox />);
    expect(await screen.findByText(/No e-mail yet|Nog geen e-mail/)).toBeInTheDocument();
  });

  it('opens a mail as plain text and marks it read', async () => {
    listWarehouseMail.mockResolvedValue({ unread: 1, results: [MAIL] });
    renderWithProviders(<Mailbox />);

    await userEvent.click(await screen.findByRole('button', { name: /3SABC1234567/ }));

    // The "<b>" the customer typed is shown as text, not turned into bold.
    expect(screen.getByText(/<b>Computer motherboard<\/b>/)).toBeInTheDocument();
    expect(markWarehouseMailRead).toHaveBeenCalledWith(1);
  });

  it('shows a warning for a mail that could not be sent', async () => {
    listWarehouseMail.mockResolvedValue({
      unread: 0,
      results: [{ ...MAIL, unread: false, status: 'failed', error: 'OSError' }],
    });
    renderWithProviders(<Mailbox />);

    await userEvent.click(await screen.findByRole('button', { name: /3SABC1234567/ }));

    expect(screen.getByText(/OSError/)).toBeInTheDocument();
    expect(markWarehouseMailRead).not.toHaveBeenCalled();
  });
});
