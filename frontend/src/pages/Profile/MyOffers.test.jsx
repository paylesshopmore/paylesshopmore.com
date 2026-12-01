// "My offers" on the profile page.

import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { translations } from '../../i18n/translations';
import { renderWithProviders } from '../../test/utils';
import MyOffers from './MyOffers';

const OFFER = {
  id: 1,
  number: 'PLSM-O-0001',
  state: 'sent',
  validUntil: '2027-01-01',
  description: 'Two boxes',
  totalEur: '181.50',
  viewUrl: '/api/offers/1/pdf/?view=1',
  downloadUrl: '/api/offers/1/pdf/',
};

describe('MyOffers', () => {
  it('shows the number, total, last valid day and both PDF links', () => {
    renderWithProviders(<MyOffers offers={[OFFER]} failed={false} onRetry={() => {}} />);

    expect(screen.getByRole('heading', { name: 'My offers' })).toBeInTheDocument();
    expect(screen.getByText('PLSM-O-0001')).toBeInTheDocument();
    expect(screen.getByText('Price valid until Jan 1, 2027')).toBeInTheDocument();
    expect(screen.getByText(/181\.50/)).toBeInTheDocument();
    expect(screen.getByText('Valid')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View PDF PLSM-O-0001' })).toHaveAttribute(
      'href',
      OFFER.viewUrl,
    );
    expect(screen.getByRole('link', { name: 'Download PDF PLSM-O-0001' })).toHaveAttribute(
      'href',
      OFFER.downloadUrl,
    );
  });

  it('says when a price has expired', () => {
    renderWithProviders(
      <MyOffers offers={[{ ...OFFER, state: 'expired' }]} failed={false} onRetry={() => {}} />,
    );

    expect(screen.getByText('Expired')).toBeInTheDocument();
  });

  it.each(['nl', 'en', 'pap'])('has its words in %s', (language) => {
    const { profile } = translations[language];

    expect(profile.sections.offers).toBeTruthy();
    expect(Object.keys(profile.offers).sort()).toEqual(['failed', 'intro', 'state', 'validRange', 'validUntil']);
  });
});
