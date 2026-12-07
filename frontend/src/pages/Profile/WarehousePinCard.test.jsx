// A warehouse worker choosing their six-digit PIN on the profile page.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { changeWarehousePin } from '../../api/profile';
import { renderWithProviders } from '../../test/utils';
import WarehousePinCard from './WarehousePinCard';

vi.mock('../../api/profile', async (importOriginal) => ({
  ...(await importOriginal()),
  changeWarehousePin: vi.fn(),
}));
vi.mock('../../auth/useAuth', () => ({
  useAuth: () => ({ user: { hasPin: false }, refreshUser: vi.fn() }),
}));

async function fillIn(user, pin) {
  await user.type(screen.getByLabelText(/Your password/), 'my-password');
  await user.type(screen.getByLabelText('New PIN'), pin);
  await user.type(screen.getByLabelText('New PIN again'), pin);
  await user.click(screen.getByRole('button', { name: 'Save PIN' }));
}

beforeEach(() => {
  window.localStorage.setItem('plsm.language', 'en');
  changeWarehousePin.mockReset().mockResolvedValue(null);
});

describe('WarehousePinCard', () => {
  it('saves six digits with the password', async () => {
    const user = userEvent.setup();
    renderWithProviders(<WarehousePinCard />);
    await fillIn(user, '493817');

    expect(changeWarehousePin).toHaveBeenCalledWith({ password: 'my-password', pin: '493817' });
    expect(await screen.findByRole('status')).toHaveTextContent('Your PIN has been saved.');
  });

  it('sends nothing for a PIN that is too short', async () => {
    const user = userEvent.setup();
    renderWithProviders(<WarehousePinCard />);
    await fillIn(user, '4938');

    expect(screen.getByRole('alert')).toHaveTextContent('A PIN is exactly six digits.');
    expect(changeWarehousePin).not.toHaveBeenCalled();
  });
});
