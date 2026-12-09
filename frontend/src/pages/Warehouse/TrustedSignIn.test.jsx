// The worker picker + PIN pad on a browser the worker signed in on with a password.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_ERRORS, AuthError } from '../../api/auth';
import { renderWithProviders } from '../../test/utils';
import TrustedSignIn from './TrustedSignIn';

const auth = { signInWithTrustedPin: vi.fn() };
vi.mock('../../auth/useAuth', () => ({ useAuth: () => auth }));

const WORKERS = [
  { id: 3, name: 'Wim T.' },
  { id: 4, name: 'Ana S.' },
];

function renderIt(props = {}) {
  const onSignedIn = vi.fn();
  const onUsePassword = vi.fn();
  renderWithProviders(
    <TrustedSignIn workers={WORKERS} onSignedIn={onSignedIn} onUsePassword={onUsePassword} {...props} />,
  );
  return { onSignedIn, onUsePassword };
}

async function typePin(user, digits) {
  for (const digit of digits) await user.click(screen.getByRole('button', { name: digit }));
}

beforeEach(() => {
  auth.signInWithTrustedPin.mockReset();
});

describe('TrustedSignIn', () => {
  it('lists names only', () => {
    renderIt();

    expect(screen.getByRole('button', { name: 'Wim T.' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ana S.' })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('@');
  });

  it('signs in with the tapped worker and the typed PIN', async () => {
    const user = userEvent.setup();
    auth.signInWithTrustedPin.mockResolvedValue({ name: 'Wim' });
    const { onSignedIn } = renderIt();

    await user.click(screen.getByRole('button', { name: 'Wim T.' }));
    await typePin(user, '482639');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(auth.signInWithTrustedPin).toHaveBeenCalledWith({ worker: 3, pin: '482639' });
    expect(onSignedIn).toHaveBeenCalledWith({ name: 'Wim' });
  });

  it('says how many tries are left and clears the PIN', async () => {
    const user = userEvent.setup();
    auth.signInWithTrustedPin.mockRejectedValue(
      new AuthError(AUTH_ERRORS.INVALID_CREDENTIALS, { code: 'wrong_pin', tries_left: 3 }, 401),
    );
    renderIt();

    await user.click(screen.getByRole('button', { name: 'Wim T.' }));
    await typePin(user, '482639');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong PIN. 3 tries left.');
    expect(screen.getByLabelText('PIN for Wim T.')).toHaveValue('');
  });

  it('says to use the password when the PIN is locked', async () => {
    const user = userEvent.setup();
    auth.signInWithTrustedPin.mockRejectedValue(
      new AuthError(AUTH_ERRORS.INVALID_CREDENTIALS, { code: 'pin_locked', tries_left: 0 }, 401),
    );
    renderIt();

    await user.click(screen.getByRole('button', { name: 'Wim T.' }));
    await typePin(user, '482639');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('PIN locked, use your password.');
  });

  it('offers the password as the other way in', async () => {
    const user = userEvent.setup();
    const { onUsePassword } = renderIt();

    await user.click(screen.getByRole('button', { name: 'Sign in with password' }));

    expect(onUsePassword).toHaveBeenCalled();
  });
});
