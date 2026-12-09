// What the warehouse shows after sitting idle: locked until the PIN is typed again.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_ERRORS, AuthError } from '../../api/auth';
import { renderWithProviders } from '../../test/utils';
import LockScreen from './LockScreen';

const auth = {
  user: { name: 'Wim Tromp', warehouseLockSeconds: 600 },
  unlockWithPin: vi.fn(),
  signOut: vi.fn(),
};
vi.mock('../../auth/useAuth', () => ({ useAuth: () => auth }));

beforeEach(() => {
  auth.unlockWithPin.mockReset();
  auth.signOut.mockReset();
});

async function typePin(user, digits) {
  for (const digit of digits) await user.click(screen.getByRole('button', { name: digit }));
}

describe('LockScreen', () => {
  it('says why it is locked and who it is waiting for', () => {
    renderWithProviders(<LockScreen />);

    expect(screen.getByRole('heading', { name: 'Locked' })).toBeInTheDocument();
    expect(screen.getByText(/nothing happened for 10 minutes/)).toHaveTextContent('Wim Tromp');
  });

  it('unlocks with the PIN', async () => {
    const user = userEvent.setup();
    auth.unlockWithPin.mockResolvedValue({});
    renderWithProviders(<LockScreen />);

    await typePin(user, '482639');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));

    expect(auth.unlockWithPin).toHaveBeenCalledWith('482639');
  });

  it('shows the tries left for a wrong PIN', async () => {
    const user = userEvent.setup();
    auth.unlockWithPin.mockRejectedValue(
      new AuthError(AUTH_ERRORS.INVALID_CREDENTIALS, { code: 'wrong_pin', tries_left: 1 }, 401),
    );
    renderWithProviders(<LockScreen />);

    await typePin(user, '482639');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong PIN. 1 try left.');
  });

  it('lets somebody else sign out', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LockScreen />);

    await user.click(screen.getByRole('button', { name: 'Not you? Sign out' }));

    expect(auth.signOut).toHaveBeenCalled();
  });
});
