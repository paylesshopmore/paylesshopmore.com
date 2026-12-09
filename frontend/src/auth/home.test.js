// Where each kind of account lands after signing in, and who the profile page
// is not for.

import { describe, expect, it } from 'vitest';
import { homeFor, isFloorWorker } from './home';

const worker = { role: 'warehouse', isWarehouse: true, isStaff: false, isWarehouseManager: false };

describe('homeFor', () => {
  it('sends a warehouse worker to the warehouse login, not the profile', () => {
    expect(homeFor(worker)).toBe('/warehouse/login');
  });

  it('sends a worker who is already in (PIN or code) to the warehouse', () => {
    expect(homeFor({ ...worker, warehouseUnlocked: true })).toBe('/warehouse');
  });

  it('leaves the other destinations as they were', () => {
    expect(homeFor({ role: 'customer' })).toBe('/profile');
    expect(homeFor({ role: 'admin', isAdmin: true, isStaff: true })).toBe('/profile');
    expect(homeFor({ role: 'driver' })).toBe('/driver');
    expect(homeFor({ role: 'staff', isStaff: true })).toBe('/warehouse/profile');
    expect(homeFor({ role: 'staff', isStaff: true, warehouseBlocked: true })).toBe('/profile');
    expect(homeFor({ isWarehouse: true, isWarehouseManager: true, isStaff: false })).toBe('/warehouse');
  });
});

describe('isFloorWorker', () => {
  it('is true for a worker only', () => {
    expect(isFloorWorker(worker)).toBe(true);
    expect(isFloorWorker({ ...worker, isWarehouseManager: true })).toBe(false);
    expect(isFloorWorker({ ...worker, isStaff: true })).toBe(false);
    expect(isFloorWorker({ role: 'customer' })).toBe(false);
    expect(isFloorWorker(null)).toBe(false);
  });
});
