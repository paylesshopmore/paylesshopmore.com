// The warehouse assistant's screens: the lists, their buttons and the
// duplicate warning. The matching itself is tested on the backend
// (warehouse/test_checks.py).

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../api/warehouseChecks';
import DuplicateWarning from './DuplicateWarning';
import WarehouseChecks from './WarehouseChecks';

vi.mock('../../api/warehouseChecks', () => ({
  getCheckList: vi.fn(),
  findDuplicates: vi.fn(),
  decideDuplicate: vi.fn(),
}));
vi.mock('../../components/Loading/Loading', () => ({ default: () => null }));
vi.mock('../../auth/useAuth', () => ({ useAuth: () => ({ user: { isStaff: false } }) }));
vi.mock('../Dashboard/usePageText', async () => {
  const { warehouseChecks } = await import('../../i18n/pages/warehouseChecks');
  const text = (key, values = {}) =>
    key
      .split('.')
      .reduce((node, part) => node?.[part], warehouseChecks.en)
      .replace(/\{(\w+)\}/g, (_, name) => values[name]);
  return { usePageText: () => text };
});

const OLD = { sheet_id: 7, number: '007', received_on: '2026-01-05', state: 'new' };

const show = (node, at = '/warehouse/checks') => render(<MemoryRouter initialEntries={[at]}>{node}</MemoryRouter>);

beforeEach(() => vi.resetAllMocks());

describe('DuplicateWarning', () => {
  const props = { sheetId: 9, trackingNumber: '1Z999AA10123456784', courier: 'UPS', locked: false };

  it('names the existing record and saves before flagging', async () => {
    api.findDuplicates.mockResolvedValue({ matches: [OLD] });
    api.decideDuplicate.mockResolvedValue({ matches: [{ ...OLD, state: 'duplicate_flagged' }] });
    const ensureSaved = vi.fn().mockResolvedValue(true);
    show(<DuplicateWarning {...props} ensureSaved={ensureSaved} />);

    expect(await screen.findByText('Intake 007')).toBeInTheDocument();
    expect(screen.getByText('Received 2026-01-05')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Flag for review' }));

    expect(ensureSaved).toHaveBeenCalled();
    expect(api.decideDuplicate).toHaveBeenCalledWith(9, 'duplicate_flagged');
    expect(await screen.findByText('Flagged for review', { selector: 'span' })).toBeInTheDocument();
  });

  it('records nothing when the sheet cannot be saved', async () => {
    api.findDuplicates.mockResolvedValue({ matches: [OLD] });
    show(<DuplicateWarning {...props} ensureSaved={() => Promise.resolve(false)} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Same shipment, several pieces' }));
    expect(api.decideDuplicate).not.toHaveBeenCalled();
  });
});

describe('WarehouseChecks', () => {
  it('says which values are missing and opens the measurement step', async () => {
    api.getCheckList.mockResolvedValue({
      count: 1,
      results: [{ sheet_id: 4, number: '004', missing: [{ line: 2, fields: ['height_cm', 'weight_kg'] }] }],
    });
    show(<WarehouseChecks />, '/warehouse/checks?list=measurements');

    expect(await screen.findByText('Package 2 is missing: height, actual weight')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open measurement form' })).toHaveAttribute(
      'href',
      '/warehouse/intake?sheet=4&step=measure',
    );
  });

  it('shows a draft invoice as in progress', async () => {
    api.getCheckList.mockResolvedValue({ count: 1, results: [{ package_id: 3, reference: 'PLSM-3', state: 'in_progress' }] });
    show(<WarehouseChecks />, '/warehouse/checks?list=invoices');

    expect(await screen.findByText('Invoice in progress')).toBeInTheDocument();
  });

  it('gives a worker no way to settle a flagged duplicate', async () => {
    api.getCheckList.mockResolvedValue({
      count: 1,
      results: [{ sheet_id: 9, number: '009', matches: [{ ...OLD, state: 'duplicate_flagged', flagged_by: 'Wanda' }] }],
    });
    show(<WarehouseChecks />);

    expect(await screen.findByText('Flagged by Wanda')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Not a duplicate' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Same shipment, several pieces' })).not.toBeInTheDocument();
  });
});
