// "My invoices" on the profile page: only there when the office has sent an
// invoice, kept up to date while the page is open, and showing each invoice's
// number, date, amount, payment status and PDF links.

import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listInvoices } from '../../api/invoices';
import { renderWithProviders } from '../../test/utils';
import MyInvoices from './MyInvoices';
import { POLL_MS, useMyInvoices } from './useMyInvoices';

vi.mock('../../api/invoices', () => ({ listInvoices: vi.fn() }));

const INVOICE = {
  id: 4,
  number: 'PLSM20260011',
  trackingNumber: 'PLSM-1001',
  description: 'Laptop',
  valueEur: '120.50',
  datedOn: '2026-10-15',
  sentAt: '2026-10-17T10:00:00Z',
  paymentStatus: 'unpaid',
  viewUrl: '/api/invoices/4/pdf/?view=1',
  downloadUrl: '/api/invoices/4/pdf/',
};

/** The profile page's rule for showing the card, in as few lines as it takes. */
function Section({ refreshKey = 'a' }) {
  const { invoices, state, reload } = useMyInvoices(refreshKey);
  if (state === 'loading' || (state === 'ready' && invoices.length === 0)) return null;
  return <MyInvoices invoices={invoices} failed={state === 'error'} onRetry={reload} />;
}

const heading = () => screen.queryByRole('heading', { name: 'My invoices' });
/** Lets the pending requests answer. */
const settle = () => act(async () => {});

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(listInvoices).mockReset();
});

afterEach(() => vi.useRealTimers());

describe('MyInvoices', () => {
  it('shows the number, date, amount, payment status and both PDF links', () => {
    renderWithProviders(<MyInvoices invoices={[INVOICE]} failed={false} onRetry={() => {}} />);

    expect(screen.getByText('PLSM20260011')).toBeInTheDocument();
    // The day on the document, whatever the visitor's time zone.
    expect(screen.getByText(/Oct 15, 2026/)).toBeInTheDocument();
    expect(screen.getByText(/120\.50/)).toBeInTheDocument();
    expect(screen.getByText('Not paid')).toBeInTheDocument();
    const view = screen.getByRole('link', { name: 'View PDF PLSM20260011' });
    expect(view).toHaveAttribute('href', INVOICE.viewUrl);
    expect(view).toHaveAttribute('target', '_blank');
    const download = screen.getByRole('link', { name: 'Download PDF PLSM20260011' });
    expect(download).toHaveAttribute('href', INVOICE.downloadUrl);
    expect(download).toHaveAttribute('download');
  });

  it('is not there at all without a sent invoice', async () => {
    vi.mocked(listInvoices).mockResolvedValue([]);
    renderWithProviders(<Section />);
    await settle();

    expect(heading()).not.toBeInTheDocument();
  });

  it('appears when one is sent and disappears when none is left', async () => {
    vi.useFakeTimers();
    vi.mocked(listInvoices).mockResolvedValue([]);
    renderWithProviders(<Section />);
    await settle();
    expect(heading()).not.toBeInTheDocument();

    vi.mocked(listInvoices).mockResolvedValue([INVOICE]);
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS));
    expect(heading()).toBeInTheDocument();

    vi.mocked(listInvoices).mockResolvedValue([]);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(heading()).not.toBeInTheDocument();
  });

  it('keeps the list when a refresh fails', async () => {
    vi.mocked(listInvoices).mockResolvedValue([INVOICE]);
    renderWithProviders(<Section />);
    await settle();

    vi.mocked(listInvoices).mockRejectedValue(new Error('offline'));
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });

    expect(screen.getByText('PLSM20260011')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers to try again when the first load fails', async () => {
    vi.mocked(listInvoices).mockRejectedValueOnce(new Error('offline'));
    renderWithProviders(<Section />);
    await settle();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    vi.mocked(listInvoices).mockResolvedValue([INVOICE]);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('PLSM20260011')).toBeInTheDocument();
  });
});
