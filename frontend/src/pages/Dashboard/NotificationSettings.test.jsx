// Dashboard -> Notifications: an admin sees the fixed shared inbox and one
// e-mail switch per internal alert; anybody else is told only an admin can.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/utils';
import { getNotificationSettings, saveNotificationSettings } from '../../api/staff';
import NotificationSettings from './NotificationSettings';

vi.mock('../../api/staff', async (importOriginal) => ({
  ...(await importOriginal()),
  getNotificationSettings: vi.fn(),
  saveNotificationSettings: vi.fn(),
}));

const auth = { user: { isAdmin: true } };
vi.mock('../../auth/useAuth', () => ({ useAuth: () => auth }));

const state = (intake = true) => ({
  recipient: 'info@paylesshopmore.com',
  alerts: [
    { key: 'warehouse_intake_submitted', label: 'Warehouse intake submitted', description: '', email: intake },
    { key: 'new_booking', label: 'New booking', description: '', email: true },
  ],
});

beforeEach(() => {
  auth.user = { isAdmin: true };
  getNotificationSettings.mockReset().mockResolvedValue(state());
  saveNotificationSettings.mockReset();
});

describe('Notification settings', () => {
  it('shows the fixed shared inbox and a switch for each alert', async () => {
    renderWithProviders(<NotificationSettings />);

    expect(await screen.findByTestId('alert-recipient')).toHaveTextContent('info@paylesshopmore.com');
    // The inbox is text, not a field: it cannot be edited here.
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('switch', { name: /Warehouse intake submitted/ })).toBeChecked();
    expect(screen.getByRole('switch', { name: /New booking/ })).toBeChecked();
  });

  it('lets an admin switch the intake e-mail off', async () => {
    const user = userEvent.setup();
    saveNotificationSettings.mockResolvedValue(state(false));
    renderWithProviders(<NotificationSettings />);

    const intake = await screen.findByRole('switch', { name: /Warehouse intake submitted/ });
    await user.click(intake);

    expect(saveNotificationSettings).toHaveBeenCalledWith({ warehouse_intake_submitted: false });
    expect(await screen.findByText(/e-mail off/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /Warehouse intake submitted/ })).not.toBeChecked();
  });

  it('is closed to anybody who is not an admin', async () => {
    auth.user = { isAdmin: false };
    renderWithProviders(<NotificationSettings />);

    expect(await screen.findByText('Only an admin can change these.')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(getNotificationSettings).not.toHaveBeenCalled();
  });
});
