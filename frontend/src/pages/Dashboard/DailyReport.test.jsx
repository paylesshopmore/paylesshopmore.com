// The daily report on screen. The counting is tested on the backend
// (dailyreport/tests.py).

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDailyReport } from '../../api/dailyReport';
import { renderWithProviders } from '../../test/utils';
import DailyReport from './DailyReport';

vi.mock('../../api/dailyReport', () => ({ getDailyReport: vi.fn() }));

const REPORT = {
  date: '2026-12-08',
  generated_at: '2026-12-08T07:00:00+00:00',
  summary: { status: 'failed', text: '', priorities: [] },
  sections: {
    messages: { available: false },
    delayed: {
      available: true,
      count: 0,
      rows: [],
      check_count: 1,
      check: [{ direction: 'outgoing', reason: 'missing', package_id: 4, reference: 'PLSM-4', tracking_number: '' }],
    },
  },
};

const answer = (extra) => ({ can_browse: false, dates: [], run_time: '08:00', report: REPORT, ...extra });

const show = () => renderWithProviders(<DailyReport />);

beforeEach(() => getDailyReport.mockReset().mockResolvedValue(answer()));

describe('DailyReport', () => {
  it('keeps the numbers when the summary failed, and never shows a broken part as zero', async () => {
    show();

    expect(await screen.findByText(/summary could not be made/)).toBeInTheDocument();
    const card = screen.getByRole('button', { name: /Unanswered messages/ });
    expect(card).toBeDisabled();
    expect(card).toHaveTextContent('—');
    expect(card).not.toHaveTextContent('0');
  });

  it('opens the records behind a card', async () => {
    const user = userEvent.setup();
    show();

    await user.click(await screen.findByRole('button', { name: /Delayed shipments/ }));

    expect(screen.getByRole('link', { name: /PLSM-4/ })).toHaveAttribute('href', '/warehouse/packages/4');
    expect(screen.getByText('No tracking information')).toBeInTheDocument();
  });

  it('lets those who may open an earlier date', async () => {
    const user = userEvent.setup();
    getDailyReport.mockResolvedValue(answer({ can_browse: true, dates: ['2026-12-08', '2026-12-07'] }));
    show();

    await user.selectOptions(await screen.findByLabelText('Report date'), '2026-12-07');

    expect(getDailyReport).toHaveBeenLastCalledWith('2026-12-07');
  });

  it('says when the first report is still to come', async () => {
    getDailyReport.mockResolvedValue(answer({ report: null }));
    show();

    expect(await screen.findByText(/every morning at 08:00/)).toBeInTheDocument();
  });
});
