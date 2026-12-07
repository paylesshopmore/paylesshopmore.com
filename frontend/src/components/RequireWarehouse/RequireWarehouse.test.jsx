// The guard in front of /warehouse: a warehouse worker who is already signed
// in walks straight in; somebody switched off does not.

import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enterWarehouse } from '../../api/profile';
import { renderWithProviders } from '../../test/utils';
import RequireWarehouse from './RequireWarehouse';

const auth = { isAuthenticated: true, isChecking: false, user: null, refreshUser: vi.fn() };
vi.mock('../../auth/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../../api/profile', async (importOriginal) => ({
  ...(await importOriginal()),
  enterWarehouse: vi.fn(),
}));

function renderAt(route) {
  return renderWithProviders(
    <Routes>
      <Route
        path="/warehouse/*"
        element={
          <RequireWarehouse>
            <p>Warehouse</p>
          </RequireWarehouse>
        }
      />
      <Route path="/" element={<p>Home page</p>} />
      <Route path="/warehouse/login" element={<p>E-mail and PIN</p>} />
    </Routes>,
    { route },
  );
}

beforeEach(() => {
  auth.user = null;
  auth.refreshUser = vi.fn().mockResolvedValue({});
  enterWarehouse.mockReset().mockResolvedValue(null);
});

const worker = { isWarehouse: true, isStaff: false, warehouseUnlocked: false };

describe('RequireWarehouse', () => {
  it('lets a signed-in worker walk in without another login', async () => {
    auth.user = worker;
    renderAt('/warehouse/scan');

    await vi.waitFor(() => expect(auth.refreshUser).toHaveBeenCalled());
    expect(enterWarehouse).toHaveBeenCalledTimes(1);
  });

  it('falls back to e-mail and PIN when the server says no', async () => {
    enterWarehouse.mockRejectedValue(new Error('refused'));
    auth.user = worker;
    renderAt('/warehouse/scan');

    expect(await screen.findByText('E-mail and PIN')).toBeInTheDocument();
  });

  it('keeps out somebody whose warehouse access is switched off', () => {
    auth.user = { isStaff: true, warehouseBlocked: true };
    renderAt('/warehouse');

    expect(screen.getByText('Home page')).toBeInTheDocument();
    expect(enterWarehouse).not.toHaveBeenCalled();
  });

  it('shows the page once the warehouse is open', () => {
    auth.user = { ...worker, warehouseUnlocked: true };
    renderAt('/warehouse');

    expect(screen.getByText('Warehouse')).toBeInTheDocument();
  });

  it('does not ask the office', () => {
    auth.user = { isWarehouse: false, isStaff: true, warehouseUnlocked: false };
    renderAt('/warehouse');

    expect(screen.getByText('Warehouse')).toBeInTheDocument();
  });
});
