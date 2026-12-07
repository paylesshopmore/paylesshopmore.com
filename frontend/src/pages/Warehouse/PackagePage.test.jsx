// The package page is kept short for the floor: the next step is on screen,
// and the things only needed now and then are in closed sections.

import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { getWarehouseShipment } from '../../api/staff';
import { warehouseFlowTranslations } from '../../i18n/warehouseFlowTranslations';
import { renderWithProviders } from '../../test/utils';
import PackagePage from './PackagePage';

const shipment = {
  id: 5,
  package_number: 'PKG-000005',
  tracking_number: 'PLSM-5',
  customer: 'Client Client',
  warehouse_stage: 'ready',
  workflow_status_display: 'Ready for shipping',
  status: 'paid',
  status_display: 'Paid',
  description: 'Birthday presents',
  allowed_stages: [],
};

vi.mock('../../api/staff', async (importOriginal) => ({
  ...(await importOriginal()),
  getWarehouseShipment: vi.fn(async () => shipment),
  getIntakeSheet: vi.fn(async () => ({ id: 9, status: 'draft', released: false, measurements: [] })),
  getIntakeRecipients: vi.fn(async () => ({ count: 0, addresses: [] })),
}));
vi.mock('../../auth/useAuth', () => ({ useAuth: () => ({ user: {} }) }));
vi.mock('../../api/warehouse', async (importOriginal) => ({
  ...(await importOriginal()),
  getPackageTimeline: vi.fn(async () => []),
  listPackageDamage: vi.fn(async () => []),
  listPackagePhotos: vi.fn(async () => []),
}));

describe('warehouse package page', () => {
  it('shows the work up front and keeps the rest closed', async () => {
    renderWithProviders(
      <Routes>
        <Route path="/warehouse/packages/:id" element={<PackagePage />} />
      </Routes>,
      { route: '/warehouse/packages/5' },
    );

    expect(await screen.findByRole('button', { name: 'Next Package' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Something wrong?' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Report a problem' })).toBeVisible();
    expect(screen.getByText('Birthday presents')).toBeVisible();
    // A fact nobody filled in is left out of the top card.
    expect(screen.queryByText('Destination')).toBeNull();
    expect(screen.getByText('More details').closest('details')).not.toHaveAttribute('open');
  });

  it('is translated into Dutch', async () => {
    window.localStorage.setItem('plsm.language', 'nl');
    renderWithProviders(
      <Routes>
        <Route path="/warehouse/packages/:id" element={<PackagePage />} />
      </Routes>,
      { route: '/warehouse/packages/5' },
    );

    expect(await screen.findByRole('button', { name: 'Intakeformulier starten' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Producten' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Probleem melden' })).toBeVisible();
  });

  it('has the intake sheet on the same page', async () => {
    getWarehouseShipment.mockResolvedValueOnce({ ...shipment, intake: { id: 9, label: 'PLSM-5' } });
    renderWithProviders(
      <Routes>
        <Route path="/warehouse/packages/:id" element={<PackagePage />} />
      </Routes>,
      { route: '/warehouse/packages/5' },
    );

    expect(await screen.findByText('Intake sheet PLSM-5')).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Next' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Start intake sheet' })).toBeNull();
  });

  // Papiamentu is switched off in LANGUAGES, so it cannot be shown here.
  // Checking the words are all there keeps it ready to be switched on.
  it('has every word in all three languages', () => {
    const words = (language) => Object.keys(warehouseFlowTranslations[language].card).sort();
    expect(words('nl')).toEqual(words('en'));
    expect(words('pap')).toEqual(words('en'));
  });
});
