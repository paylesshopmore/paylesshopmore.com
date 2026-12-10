// Printable package labels on the intake form: one pallet and two boxes give
// three labels with the same intake number, "Alle labels afdrukken" previews
// all of them, and reprinting one box previews only that one without saving
// or creating anything.

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getIntakeLabels, listIntakeSheets, updateIntakeSheet } from '../../api/staff';
import { renderWithProviders } from '../../test/utils';
import Intake from './Intake';

vi.mock('../../api/staff', async (importOriginal) => ({
  ...(await importOriginal()),
  listIntakeSheets: vi.fn(),
  getIntakeRecipients: vi.fn().mockResolvedValue({ count: 2, addresses: ['a@example.com', 'b@example.com'] }),
  listIntakePhotos: vi.fn().mockResolvedValue([]),
  updateIntakeSheet: vi.fn(),
  getIntakeSheet: vi.fn().mockResolvedValue(null),
  getIntakeLabels: vi.fn(),
}));
const auth = { user: { id: 1, role: 'office', notifications: { warehouse: true } }, refreshUser: vi.fn() };
vi.mock('../../auth/useAuth', () => ({ useAuth: () => auth }));

const piece = (id, packaging, l, w, h, kg) => ({
  id,
  quantity: 1,
  packaging,
  length_cm: l,
  width_cm: w,
  height_cm: h,
  weight_kg: kg,
  volumetric_weight_kg: null,
  chargeable_weight_kg: null,
  weight_unit: 'kg',
  dimension_unit: 'cm',
  note: '',
});

const SHEET = {
  id: 11,
  label: 'PLSM-00005',
  reference: 'PLSM-00005',
  status: 'draft',
  status_display: 'Draft',
  released: false,
  revision: 1,
  packaging: 'doos',
  created_by_name: '',
  employee_name: '',
  measurements: [
    piece(101, 'pallet', '201.0', '122.0', '227.0', '325.00'),
    piece(102, 'doos', '60.0', '40.0', '30.0', '12.50'),
    piece(103, 'doos', '80.0', '50.0', '45.0', '18.00'),
  ],
  missing: [],
  received_on: '2026-12-10',
  freight: 'sea',
};

const label = (pieceId, index, kind, dims, weight, extra = {}) => ({
  piece: pieceId,
  index,
  number: index + 1,
  total: 3,
  intake_number: 'PLSM-00005',
  heading: `PLSM-00005 · Colli ${index + 1}/3`,
  customer_name: 'Ana Martina',
  unassigned_text: '',
  packaging: kind,
  dimensions: dims,
  weight,
  received_on: '10-12-2026',
  problems: [],
  ready: true,
  ...extra,
});

const ALL = [
  label(101, 0, 'PALLET', '201 × 122 × 227 cm (L × B × H)', '325 kg'),
  label(102, 1, 'DOOS', '60 × 40 × 30 cm (L × B × H)', '12,5 kg'),
  label(103, 2, 'DOOS', '80 × 50 × 45 cm (L × B × H)', '18 kg'),
];
const STOCK = { width_mm: 152.4, height_mm: 101.6 };

async function openForm(user) {
  renderWithProviders(
    <Routes>
      <Route path="/warehouse/intake" element={<Intake />} />
    </Routes>,
    { route: '/warehouse/intake' },
  );
  await user.click(await screen.findByRole('button', { name: 'Open sheet' }));
  const dialog = screen.getByRole('dialog', { name: /Intake sheet/ });
  await user.click(within(dialog).getByRole('button', { name: 'Whole form' }));
  return dialog;
}

beforeEach(() => {
  window.localStorage.removeItem('plsm.intakeMode');
  auth.user = { id: 1, role: 'office', notifications: { warehouse: true } };
  listIntakeSheets.mockReset().mockResolvedValue({ results: [SHEET], count: 1, hasNext: false, hasPrevious: false });
  updateIntakeSheet.mockReset();
  getIntakeLabels.mockReset();
});

describe('Package labels', () => {
  it('lists each piece as its own Colli with its own button', async () => {
    const dialog = await openForm(userEvent.setup());

    expect(within(dialog).getByText('Colli 1')).toBeInTheDocument();
    expect(within(dialog).getByText('Colli 3')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('button', { name: 'Print label' })).toHaveLength(3);
    expect(within(dialog).getByRole('button', { name: 'Print all labels' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '+ Add colli' })).toBeInTheDocument();
  });

  it('previews all three labels with the same intake number and the right pieces', async () => {
    const user = userEvent.setup();
    getIntakeLabels.mockResolvedValue({ stock: STOCK, labels: ALL });
    const dialog = await openForm(user);

    await user.click(within(dialog).getByRole('button', { name: 'Print all labels' }));

    expect(getIntakeLabels).toHaveBeenCalledWith(11, undefined);
    const preview = await screen.findByRole('dialog', { name: 'Labels' });
    const labels = within(preview).getAllByTestId('package-label');
    expect(labels).toHaveLength(3);
    expect(labels[0]).toHaveTextContent('PLSM-00005 · Colli 1/3');
    expect(labels[0]).toHaveTextContent('PALLET');
    expect(labels[0]).toHaveTextContent('201 × 122 × 227 cm (L × B × H)');
    expect(labels[0]).toHaveTextContent('325 kg');
    // How many pieces, big: 1/3, 2/3, 3/3.
    expect(labels[0]).toHaveTextContent('1/3');
    expect(labels[2]).toHaveTextContent('3/3');
    expect(labels[1]).toHaveTextContent('PLSM-00005 · Colli 2/3');
    expect(labels[1]).toHaveTextContent('12,5 kg');
    expect(labels[2]).toHaveTextContent('PLSM-00005 · Colli 3/3');
    expect(labels[2]).toHaveTextContent('Ana Martina');
    // Nothing was saved or created by printing.
    expect(updateIntakeSheet).not.toHaveBeenCalled();
  });

  it('reprints only the second box, from the same piece record', async () => {
    const user = userEvent.setup();
    getIntakeLabels.mockResolvedValue({ stock: STOCK, labels: [ALL[1]] });
    const dialog = await openForm(user);

    await user.click(within(dialog).getAllByRole('button', { name: 'Print label' })[1]);

    expect(getIntakeLabels).toHaveBeenCalledWith(11, 102);
    const preview = await screen.findByRole('dialog', { name: 'Labels' });
    const labels = within(preview).getAllByTestId('package-label');
    expect(labels).toHaveLength(1);
    expect(labels[0]).toHaveTextContent('PLSM-00005 · Colli 2/3');
    expect(updateIntakeSheet).not.toHaveBeenCalled();
  });

  it('prints through the browser, once, and hides everything else while printing', async () => {
    const user = userEvent.setup();
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    getIntakeLabels.mockResolvedValue({ stock: STOCK, labels: [ALL[1]] });
    const dialog = await openForm(user);
    await user.click(within(dialog).getAllByRole('button', { name: 'Print label' })[1]);
    const preview = await screen.findByRole('dialog', { name: 'Labels' });

    await user.click(within(preview).getByRole('button', { name: 'Print' }));

    expect(print).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains('plsm-printing')).toBe(true);
    // The page is exactly the configured stock, with no margin.
    expect(preview.querySelector('style').textContent).toContain('size: 152.4mm 101.6mm');
    window.dispatchEvent(new Event('afterprint'));
    expect(document.body.classList.contains('plsm-printing')).toBe(false);
    print.mockRestore();
  });

  it('highlights a piece with missing measurements instead of printing', async () => {
    const user = userEvent.setup();
    getIntakeLabels.mockResolvedValue({
      stock: STOCK,
      labels: [
        ALL[0],
        { ...ALL[1], ready: false, problems: ['height_cm', 'weight_kg'], dimensions: '', weight: '' },
        ALL[2],
      ],
    });
    const dialog = await openForm(user);

    await user.click(within(dialog).getByRole('button', { name: 'Print all labels' }));

    expect(await within(dialog).findByText(/highlighted fields of colli 2/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Labels' })).toBeNull();
    const flagged = dialog.querySelectorAll('[aria-invalid="true"]');
    expect(flagged).toHaveLength(2);
  });

  it('shows an internal label for a customer who is not assigned yet', async () => {
    const user = userEvent.setup();
    getIntakeLabels.mockResolvedValue({
      stock: STOCK,
      labels: [{ ...ALL[0], customer_name: '', unassigned_text: 'Klant nog niet toegewezen' }],
    });
    const dialog = await openForm(user);
    await user.click(within(dialog).getAllByRole('button', { name: 'Print label' })[0]);

    const preview = await screen.findByRole('dialog', { name: 'Labels' });
    expect(within(preview).getByText('Klant nog niet toegewezen')).toBeInTheDocument();
  });

  it('saves unsaved typing first, because labels come from saved pieces', async () => {
    const user = userEvent.setup();
    updateIntakeSheet.mockImplementation(async (id, fields) => ({ ...SHEET, ...fields }));
    getIntakeLabels.mockResolvedValue({ stock: STOCK, labels: ALL });
    const dialog = await openForm(user);

    await user.type(within(dialog).getByRole('textbox', { name: 'Supplier' }), 'Bol.com');
    await user.click(within(dialog).getByRole('button', { name: 'Print all labels' }));

    await screen.findByRole('dialog', { name: 'Labels' });
    expect(updateIntakeSheet).toHaveBeenCalledTimes(1);
    expect(updateIntakeSheet.mock.calls[0][1].measurements.map((m) => m.id)).toEqual([101, 102, 103]);
  });

  it('keeps the sheet Packaging in step with the Colli, in one place', async () => {
    const user = userEvent.setup();
    const dialog = await openForm(user);
    // Pallet + two boxes: the boxes win. No separate Packaging box any more.
    expect(within(dialog).queryByRole('combobox', { name: 'Packaging' })).toBeNull();
    expect(within(dialog).getByTestId('colli-summary')).toHaveTextContent('3 colli · packaging: Box');

    const kinds = within(dialog).getAllByRole('combobox', { name: 'Kind' });
    await user.selectOptions(kinds[1], 'pallet');
    expect(within(dialog).getByTestId('colli-summary')).toHaveTextContent('packaging: Pallet');
  });

  it('ends with one summary of the whole intake, with a way back to each part', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route path="/warehouse/intake" element={<Intake />} />
      </Routes>,
      { route: '/warehouse/intake' },
    );
    await user.click(await screen.findByRole('button', { name: 'Open sheet' }));
    const dialog = screen.getByRole('dialog', { name: /Intake sheet/ });
    await user.click(within(dialog).getByRole('button', { name: /Review and send/ }));

    const summary = within(dialog).getByTestId('intake-summary');
    // Every Colli with kind, size and weight, and the totals.
    expect(within(summary).getAllByRole('row')).toHaveLength(4);
    expect(summary).toHaveTextContent('201.0 × 122.0 × 227.0 cm');
    expect(summary).toHaveTextContent('3 colli');
    expect(summary).toHaveTextContent('355,5 kg');
    // One part per step, each with Edit.
    expect(within(summary).getAllByRole('button', { name: 'Edit' })).toHaveLength(3);
  });
});
