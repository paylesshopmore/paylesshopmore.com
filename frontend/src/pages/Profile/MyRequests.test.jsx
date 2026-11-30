// "My requests": the customer's quote requests and our answers as a chat.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { translations } from '../../i18n/translations';
import { renderWithProviders } from '../../test/utils';
import MyRequests from './MyRequests';

const REQUEST = {
  id: 2,
  destination: 'Curaçao',
  message: 'Two boxes',
  status: 'quoted',
  createdAt: '2026-11-28T10:00:00Z',
  replies: [{ id: 5, body: 'The price is EUR 120.', sentAt: '2026-11-29T09:00:00Z', authorName: 'Chris' }],
  offers: [
    {
      id: 1,
      number: 'PLSM-O-0001',
      state: 'sent',
      sentAt: '2026-11-30T09:00:00Z',
      validUntil: '2027-01-01',
      totalEur: '181.50',
      viewUrl: '/api/offers/1/pdf/?view=1',
      downloadUrl: '/api/offers/1/pdf/',
    },
  ],
};

const OLDER = { ...REQUEST, id: 1, destination: 'Aruba', status: 'new', replies: [], offers: [] };

const show = (requests) =>
  renderWithProviders(<MyRequests requests={requests} failed={false} onRetry={() => {}} />);

describe('MyRequests', () => {
  it('shows the newest request as a conversation, answers in order', () => {
    show([REQUEST, OLDER]);

    expect(screen.getByText('Two boxes')).toBeInTheDocument();
    expect(screen.getByText('The price is EUR 120.')).toBeInTheDocument();
    expect(screen.getByText('Chris · Pay Less Shop More')).toBeInTheDocument();
    expect(screen.getByText('Offer PLSM-O-0001')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View PDF PLSM-O-0001' })).toHaveAttribute(
      'href',
      '/api/offers/1/pdf/?view=1',
    );
    const text = document.body.textContent;
    expect(text.indexOf('The price is EUR 120.')).toBeLessThan(text.indexOf('Offer PLSM-O-0001'));
  });

  it('opens one request at a time', async () => {
    const user = userEvent.setup();
    show([REQUEST, OLDER]);

    await user.click(screen.getByRole('button', { name: /Aruba/ }));

    expect(screen.queryByText('The price is EUR 120.')).not.toBeInTheDocument();
    expect(screen.getByText(/Our answer will appear here/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Aruba/ }));
    expect(screen.queryByText(/Our answer will appear here/)).not.toBeInTheDocument();
  });

  it('says where each request stands', () => {
    show([REQUEST, OLDER]);

    expect(screen.getByRole('button', { name: /Curaçao.*Answered/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Aruba.*Waiting/ })).toBeInTheDocument();
  });

  it.each(['nl', 'en', 'pap'])('has all its words in %s', (language) => {
    const { profile } = translations[language];
    const keys = (value) => Object.keys(value).sort();

    expect(profile.sections.requests).toBeTruthy();
    expect(keys(profile.requests)).toEqual(keys(translations.en.profile.requests));
    expect(keys(profile.requests.state)).toEqual(['accepted', 'answered', 'declined', 'waiting']);
  });
});
