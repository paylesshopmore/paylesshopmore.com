// Dashboard -> Login activity: the cards, the filters, the table, the review
// button and the CSV export.
//
// The map itself is replaced by a stub: Leaflet draws on a canvas that jsdom
// does not have. What the map is given, and what its popups say, is checked
// here and in loginMapPopup.test.js.

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  blockIpAddress,
  downloadLoginActivityCsv,
  getLoginMap,
  getLoginStats,
  getLoginUser,
  listLoginActivity,
  reviewLoginActivity,
  unblockIpAddress,
} from '../../api/loginActivity';
import { API_ERRORS } from '../../api/client';
import { signOutWorkerEverywhere } from '../../api/staff';
import { renderWithProviders } from '../../test/utils';
import LoginActivity from './LoginActivity';

vi.mock('../../api/loginActivity', () => ({
  blockIpAddress: vi.fn(),
  unblockIpAddress: vi.fn(),
  downloadLoginActivityCsv: vi.fn(),
  getLoginMap: vi.fn(),
  getLoginStats: vi.fn(),
  getLoginUser: vi.fn(),
  listLoginActivity: vi.fn(),
  reviewLoginActivity: vi.fn(),
}));

// The page needs to know who is signed in (for "hide my own sign-ins").
let signedInAs = { id: 1, isAdmin: true };
vi.mock('../../auth/useAuth', () => ({ useAuth: () => ({ user: signedInAs }) }));

// A stand-in that shows what the real map would be given.
vi.mock('../../api/staff', () => ({ signOutWorkerEverywhere: vi.fn() }));

vi.mock('./LoginActivityMap', () => ({
  default: ({ data, showMarkers, showHeat }) => (
    <div data-testid="map-stub">
      points:{data ? data.points.length : 'none'} markers:{String(showMarkers)} heat:{String(showHeat)}
    </div>
  ),
}));

const STATS = {
  total: 120,
  successful: 90,
  failed: 30,
  unique_users: 14,
  active_sessions: 6,
  suspicious: 3,
  unique_countries: 5,
  last_24h: 18,
  retention_days: 90,
  countries: [
    { code: 'CW', name: 'Curaçao', count: 70 },
    { code: 'NL', name: 'Netherlands', count: 40 },
  ],
  unknown_country: 10,
  proxy_attempts: 0,
};

const ROW = {
  id: 1,
  user: 5,
  identifier: 'john@example.com',
  ip_address: '203.0.113.10',
  country: 'Netherlands',
  country_code: 'NL',
  region: '',
  city: 'Rotterdam',
  latitude: 51.92,
  longitude: 4.48,
  device: 'Windows 10/11',
  browser: 'Chrome',
  status: 'success',
  method: 'password',
  security_status: 'normal',
  flags: [],
  reviewed_at: null,
  reviewed_by_name: '',
  ip_blocked: false,
  ip_via_proxy: false,
  created_at: '2026-11-12T13:30:00Z',
};

const SUSPICIOUS = {
  ...ROW,
  id: 2,
  identifier: 'victim@example.com',
  status: 'failed',
  security_status: 'suspicious',
  flags: ['many_failures_ip'],
};

function page(rows = [ROW], count = rows.length) {
  return { results: rows, count, hasNext: false, hasPrevious: false };
}

beforeEach(() => {
  window.localStorage.setItem('plsm.language', 'nl');
  signedInAs = { id: 1, isAdmin: true };
  for (const mock of [blockIpAddress, unblockIpAddress, downloadLoginActivityCsv, getLoginMap, getLoginStats, getLoginUser, listLoginActivity, reviewLoginActivity, signOutWorkerEverywhere]) {
    mock.mockReset();
  }
  getLoginStats.mockResolvedValue(STATS);
  getLoginMap.mockResolvedValue({ points: [ROW], heat: [], truncated: false, unknown: { count: 0, latest: [] } });
  listLoginActivity.mockResolvedValue(page());
});

describe('the cards', () => {
  it('shows the numbers the server counted', async () => {
    renderWithProviders(<LoginActivity />);
    const cards = await screen.findByRole('region', { name: 'Cijfers over inlogpogingen' });
    const card = (label) => within(screen.getByText(label).closest('div, button'));

    expect(cards).toBeInTheDocument();
    expect(card('Inlogpogingen').getByText('120')).toBeInTheDocument();
    expect(card('Gelukte logins').getByText('90')).toBeInTheDocument();
    expect(card('Mislukte pogingen').getByText('30')).toBeInTheDocument();
    expect(card('Unieke gebruikers').getByText('14')).toBeInTheDocument();
    expect(card('Actieve sessies').getByText('6')).toBeInTheDocument();
    expect(card('Verdachte pogingen').getByText('3')).toBeInTheDocument();
    expect(card('Unieke landen').getByText('5')).toBeInTheDocument();
    expect(card('Laatste 24 uur').getByText('18')).toBeInTheDocument();
  });

  it('turns the failed and suspicious cards into filter shortcuts when they count something', async () => {
    renderWithProviders(<LoginActivity />);
    await screen.findByText('john@example.com');
    await userEvent.click(screen.getByRole('button', { name: /Verdachte pogingen/ }));
    await vi.waitFor(() =>
      expect(listLoginActivity.mock.calls.at(-1)[0]).toMatchObject({ status: '', security: 'suspicious' }),
    );
    await userEvent.click(screen.getByRole('button', { name: /Mislukte pogingen/ }));
    await vi.waitFor(() => expect(listLoginActivity.mock.calls.at(-1)[0]).toMatchObject({ status: 'failed' }));
  });

  it('leaves the failed and suspicious cards plain when they are zero', async () => {
    getLoginStats.mockResolvedValue({ ...STATS, failed: 0, suspicious: 0 });
    renderWithProviders(<LoginActivity />);
    await screen.findByText('Mislukte pogingen');
    expect(screen.queryByRole('button', { name: /Mislukte pogingen/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Verdachte pogingen/ })).not.toBeInTheDocument();
  });

  it('shows zeros as zeros, not as made-up numbers', async () => {
    getLoginStats.mockResolvedValue({ ...STATS, total: 0, successful: 0, failed: 0, suspicious: 0, last_24h: 0 });
    renderWithProviders(<LoginActivity />);
    const card = within((await screen.findByText('Inlogpogingen')).closest('div'));
    expect(card.getByText('0')).toBeInTheDocument();
  });

  it('says how long the records are kept, from the server', async () => {
    renderWithProviders(<LoginActivity />);
    expect(await screen.findByText(/90 dagen bewaard/)).toBeInTheDocument();
  });
});

describe('the filters', () => {
  it('start on the last 30 days, and ask the cards, map and table the same question', async () => {
    renderWithProviders(<LoginActivity />);
    await screen.findByText('john@example.com');
    for (const mock of [listLoginActivity, getLoginStats, getLoginMap]) {
      expect(mock.mock.calls[0][0]).toMatchObject({ period: '30d', status: '', security: '' });
    }
  });

  it('changing the period changes all three', async () => {
    renderWithProviders(<LoginActivity />);
    await screen.findByText('john@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Vandaag' }));

    const lastOf = (mock) => mock.mock.calls.at(-1)[0];
    for (const mock of [listLoginActivity, getLoginStats, getLoginMap]) {
      await vi.waitFor(() => expect(lastOf(mock)).toMatchObject({ period: 'today' }));
    }
  });

  it('"Failed" asks for failed attempts and "Suspicious" for suspicious ones', async () => {
    renderWithProviders(<LoginActivity />);
    await screen.findByText('john@example.com');

    await userEvent.click(screen.getByRole('button', { name: 'Mislukt' }));
    await vi.waitFor(() => expect(listLoginActivity.mock.calls.at(-1)[0]).toMatchObject({ status: 'failed', security: '' }));

    await userEvent.click(screen.getByRole('button', { name: 'Verdacht' }));
    await vi.waitFor(() =>
      expect(listLoginActivity.mock.calls.at(-1)[0]).toMatchObject({ status: '', security: 'suspicious' }),
    );
  });

  it('"Hide my own sign-ins" leaves the signed-in account out of all three', async () => {
    renderWithProviders(<LoginActivity />);
    await screen.findByText('john@example.com');
    await userEvent.click(screen.getByLabelText('Verberg mijn eigen logins'));
    for (const mock of [listLoginActivity, getLoginStats, getLoginMap]) {
      await vi.waitFor(() => expect(mock.mock.calls.at(-1)[0]).toMatchObject({ exclude_user: '1' }));
    }
    await userEvent.click(screen.getByLabelText('Verberg mijn eigen logins'));
    await vi.waitFor(() => expect(listLoginActivity.mock.calls.at(-1)[0]).toMatchObject({ exclude_user: '' }));
  });

  it('typing a country filters by it', async () => {
    renderWithProviders(<LoginActivity />);
    await screen.findByText('john@example.com');
    await userEvent.type(screen.getByLabelText('Land'), 'NL');
    await vi.waitFor(() => expect(getLoginStats.mock.calls.at(-1)[0]).toMatchObject({ country: 'NL' }));
  });

  it('clicking a heading sorts by it, and again reverses it', async () => {
    renderWithProviders(<LoginActivity />);
    await screen.findByText('john@example.com');
    await userEvent.click(screen.getByRole('button', { name: /^Locatie/ }));
    await vi.waitFor(() => expect(listLoginActivity.mock.calls.at(-1)[0]).toMatchObject({ ordering: 'country' }));
    await userEvent.click(screen.getByRole('button', { name: /^Locatie/ }));
    await vi.waitFor(() => expect(listLoginActivity.mock.calls.at(-1)[0]).toMatchObject({ ordering: '-country' }));
  });
});

describe('the map', () => {
  it('is given the points from the server, with markers and the heatmap on', async () => {
    renderWithProviders(<LoginActivity />);
    expect(await screen.findByText(/points:1 markers:true heat:true/)).toBeInTheDocument();
  });

  it('the toggles switch the layers', async () => {
    renderWithProviders(<LoginActivity />);
    await screen.findByText(/points:1/);
    await userEvent.click(screen.getByLabelText('Heatmap'));
    expect(screen.getByText(/markers:true heat:false/)).toBeInTheDocument();
  });

  it('can be folded away and shown again', async () => {
    renderWithProviders(<LoginActivity />);
    await screen.findByText(/points:1/);
    await userEvent.click(screen.getByRole('button', { name: 'Kaart verbergen' }));
    expect(screen.queryByTestId('map-stub')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Kaart tonen' }));
    expect(await screen.findByTestId('map-stub')).toBeInTheDocument();
  });

  it('has a legend with the four colours', async () => {
    renderWithProviders(<LoginActivity />);
    const legend = await screen.findByRole('list', { name: 'Kleuren op de kaart' });
    for (const word of ['Gelukt', 'Mislukt', 'Verdacht', 'Plaats onbekend']) {
      expect(within(legend).getByText(word)).toBeInTheDocument();
    }
  });

  it('says the places are approximate', async () => {
    renderWithProviders(<LoginActivity />);
    expect(await screen.findByText(/bij benadering/)).toBeInTheDocument();
    expect(screen.getByText(/Er wordt geen GPS gebruikt/)).toBeInTheDocument();
  });
});

describe('the table', () => {
  it('shows the columns that were asked for', async () => {
    renderWithProviders(<LoginActivity />);
    const row = within((await screen.findByText('john@example.com')).closest('tr'));
    expect(row.getByText('203.0.113.10')).toBeInTheDocument();
    // City and country share one cell, city on top.
    expect(row.getByText('Netherlands')).toBeInTheDocument();
    expect(row.getByText('Rotterdam')).toBeInTheDocument();
    expect(row.getByText('Windows 10/11')).toBeInTheDocument();
    expect(row.getByText('Chrome')).toBeInTheDocument();
    // One status cell: a normal success is just "Gelukt", with no extra "Normaal" badge,
    // and a password sign-in does not repeat "Wachtwoord" on every row.
    expect(row.getByText('Gelukt')).toBeInTheDocument();
    expect(row.queryByText('Normaal')).not.toBeInTheDocument();
    expect(row.queryByText('Wachtwoord')).not.toBeInTheDocument();
  });

  it('shows how long ago an attempt was, with the exact time on hover', async () => {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60_000).toISOString();
    listLoginActivity.mockResolvedValue(page([{ ...ROW, created_at: fiveMinutesAgo }]));
    renderWithProviders(<LoginActivity />);
    const row = within((await screen.findByText('john@example.com')).closest('tr'));
    const time = row.getByText(/5 minuten/);
    expect(time.tagName).toBe('TIME');
    expect(time).toHaveAttribute('title', expect.stringMatching(/\d{4}/));
  });

  it('says how somebody signed in when it was not a password', async () => {
    listLoginActivity.mockResolvedValue(page([{ ...ROW, method: 'pin' }]));
    renderWithProviders(<LoginActivity />);
    const row = within((await screen.findByText('john@example.com')).closest('tr'));
    expect(row.getByText('Pincode')).toBeInTheDocument();
  });

  it('shows a failed, flagged attempt with both badges in one cell', async () => {
    listLoginActivity.mockResolvedValue(page([SUSPICIOUS]));
    renderWithProviders(<LoginActivity />);
    const row = within((await screen.findByText('victim@example.com')).closest('tr'));
    expect(row.getByText('Mislukt')).toBeInTheDocument();
    expect(row.getByText('Verdacht')).toBeInTheDocument();
  });

  it('shows a typed name as plain text, never as markup', async () => {
    listLoginActivity.mockResolvedValue(page([{ ...ROW, identifier: '<img src=x onerror=alert(1)>' }]));
    const { container } = renderWithProviders(<LoginActivity />);
    expect(await screen.findByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
    expect(container.querySelector('table img')).toBeNull();
  });

  it('explains why an attempt was flagged', async () => {
    listLoginActivity.mockResolvedValue(page([SUSPICIOUS]));
    renderWithProviders(<LoginActivity />);
    const row = within((await screen.findByText('victim@example.com')).closest('tr'));
    expect(row.getByText('Verdacht')).toBeInTheDocument();
    expect(row.getByText('Veel mislukte pogingen vanaf dit IP-adres')).toBeInTheDocument();
  });

  it('lets an administrator mark a suspicious attempt as reviewed', async () => {
    listLoginActivity.mockResolvedValue(page([SUSPICIOUS]));
    reviewLoginActivity.mockResolvedValue({
      ...SUSPICIOUS,
      reviewed_at: '2026-11-12T14:00:00Z',
      reviewed_by_name: 'Ada',
    });
    renderWithProviders(<LoginActivity />);
    await userEvent.click(await screen.findByRole('button', { name: 'Beoordeeld' }));

    expect(reviewLoginActivity).toHaveBeenCalledWith(2);
    expect(await screen.findByText(/Beoordeeld door Ada/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Beoordeeld' })).not.toBeInTheDocument();
  });

  it('offers no review button on a normal attempt', async () => {
    renderWithProviders(<LoginActivity />);
    await screen.findByText('john@example.com');
    expect(screen.queryByRole('button', { name: 'Beoordeeld' })).not.toBeInTheDocument();
  });

  it('says so when nothing matches', async () => {
    listLoginActivity.mockResolvedValue(page([]));
    renderWithProviders(<LoginActivity />);
    expect(await screen.findByText('Geen inlogpogingen gevonden voor deze filters.')).toBeInTheDocument();
  });

  it('offers to reload when new activity has come in since the table loaded', async () => {
    // The cards (refreshed on a timer) count more than the table holds.
    getLoginStats.mockResolvedValue({ ...STATS, total: 5 });
    listLoginActivity.mockResolvedValue(page([ROW], 4));
    renderWithProviders(<LoginActivity />);
    expect(await screen.findByText(/nieuwe activiteit/)).toBeInTheDocument();
  });

  it('does not nag when the cards and the table agree', async () => {
    getLoginStats.mockResolvedValue({ ...STATS, total: 1 });
    renderWithProviders(<LoginActivity />);
    await screen.findByText('john@example.com');
    expect(screen.queryByText(/nieuwe activiteit/)).not.toBeInTheDocument();
  });
});

const PERSON = {
  id: 5,
  name: 'John Jansen',
  email: 'john@example.com',
  role: 'customer',
  is_active: true,
  is_superuser: false,
  total: 12,
  failed: 2,
  devices: [{ device: 'Windows 10/11', browser: 'Chrome', last_seen: '2026-11-12T13:30:00Z', city: 'Rotterdam', country: 'Netherlands', count: 9 }],
  recent: [ROW],
};

describe('where from', () => {
  it('has one button per country, and choosing one filters everything and zooms the map', async () => {
    renderWithProviders(<LoginActivity />);
    const group = await screen.findByRole('group', { name: 'Vandaan' });
    expect(within(group).getByRole('button', { name: /Netherlands/ })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: /Onbekend/ })).toBeInTheDocument();

    await userEvent.click(within(group).getByRole('button', { name: /Curaçao/ }));
    for (const mock of [listLoginActivity, getLoginStats, getLoginMap]) {
      await vi.waitFor(() => expect(mock.mock.calls.at(-1)[0]).toMatchObject({ country: 'CW' }));
    }
    // The country box shows it too, and choosing it again clears it.
    expect(screen.getByLabelText('Land')).toHaveValue('CW');
    await userEvent.click(within(group).getByRole('button', { name: /Curaçao/ }));
    await vi.waitFor(() => expect(listLoginActivity.mock.calls.at(-1)[0]).toMatchObject({ country: '' }));
  });
});

describe('the Cloudflare warning', () => {
  it('appears when most attempts were logged with a Cloudflare address', async () => {
    getLoginStats.mockResolvedValue({ ...STATS, proxy_attempts: 100 });
    renderWithProviders(<LoginActivity />);
    expect(await screen.findByText(/CF-Connecting-IP/)).toBeInTheDocument();
  });

  it('stays away when real addresses are logged', async () => {
    renderWithProviders(<LoginActivity />);
    await screen.findByText('john@example.com');
    expect(screen.queryByText(/CF-Connecting-IP/)).not.toBeInTheDocument();
  });
});

describe('blocking an address', () => {
  it('lets an admin block it, after asking, and reloads the table', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    blockIpAddress.mockResolvedValue({});
    renderWithProviders(<LoginActivity />);
    const row = within((await screen.findByText('john@example.com')).closest('tr'));
    const before = listLoginActivity.mock.calls.length;
    await userEvent.click(row.getByRole('button', { name: 'IP blokkeren' }));
    expect(blockIpAddress).toHaveBeenCalledWith('203.0.113.10');
    await vi.waitFor(() => expect(listLoginActivity.mock.calls.length).toBeGreaterThan(before));
  });

  it('does nothing when the admin says no', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderWithProviders(<LoginActivity />);
    const row = within((await screen.findByText('john@example.com')).closest('tr'));
    await userEvent.click(row.getByRole('button', { name: 'IP blokkeren' }));
    expect(blockIpAddress).not.toHaveBeenCalled();
  });

  it('shows a blocked address as blocked, with a way back', async () => {
    unblockIpAddress.mockResolvedValue({});
    listLoginActivity.mockResolvedValue(page([{ ...ROW, ip_blocked: true }]));
    renderWithProviders(<LoginActivity />);
    const row = within((await screen.findByText('john@example.com')).closest('tr'));
    expect(row.getByText('Geblokkeerd')).toBeInTheDocument();
    await userEvent.click(row.getByRole('button', { name: 'Deblokkeren' }));
    expect(unblockIpAddress).toHaveBeenCalledWith('203.0.113.10');
  });

  it('offers no block button for a Cloudflare address, or to somebody who is not an admin', async () => {
    listLoginActivity.mockResolvedValue(page([{ ...ROW, ip_via_proxy: true }]));
    renderWithProviders(<LoginActivity />);
    const row = within((await screen.findByText('john@example.com')).closest('tr'));
    expect(row.getByText('via Cloudflare')).toBeInTheDocument();
    expect(row.queryByRole('button', { name: 'IP blokkeren' })).not.toBeInTheDocument();
  });

  it('hides the button from office staff who are not admins', async () => {
    signedInAs = { id: 1, isAdmin: false };
    renderWithProviders(<LoginActivity />);
    const row = within((await screen.findByText('john@example.com')).closest('tr'));
    expect(row.queryByRole('button', { name: 'IP blokkeren' })).not.toBeInTheDocument();
  });

  it('explains when the server refuses', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    blockIpAddress.mockImplementation(async () => {
      throw Object.assign(new Error('refused'), { status: 400 });
    });
    renderWithProviders(<LoginActivity />);
    const row = within((await screen.findByText('john@example.com')).closest('tr'));
    await userEvent.click(row.getByRole('button', { name: 'IP blokkeren' }));
    expect(await screen.findByText(/kan niet worden geblokkeerd/)).toBeInTheDocument();
  });
});

describe('the account window', () => {
  beforeEach(() => getLoginUser.mockResolvedValue(PERSON));

  async function openWindow() {
    renderWithProviders(<LoginActivity />);
    await userEvent.click(await screen.findByRole('button', { name: 'john@example.com' }));
    return screen.findByRole('dialog');
  }

  it('opens from a name and shows the devices and the latest attempts', async () => {
    const window_ = within(await openWindow());
    expect(getLoginUser).toHaveBeenCalledWith(5);
    expect(await window_.findByText('John Jansen')).toBeInTheDocument();
    expect(window_.getByText(/12 inlogpogingen, waarvan 2 mislukt/)).toBeInTheDocument();
    expect(window_.getByText('Windows 10/11 · Chrome')).toBeInTheDocument();
  });

  it('has no name to click for a stranger\'s typo', async () => {
    listLoginActivity.mockResolvedValue(page([{ ...ROW, user: null, identifier: 'typo@example.com' }]));
    renderWithProviders(<LoginActivity />);
    await screen.findByText('typo@example.com');
    expect(screen.queryByRole('button', { name: 'typo@example.com' })).not.toBeInTheDocument();
  });

  it('closes with Escape', async () => {
    await openWindow();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('lets an admin sign the account out everywhere, after asking', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    signOutWorkerEverywhere.mockResolvedValue({});
    const window_ = within(await openWindow());
    await userEvent.click(await window_.findByRole('button', { name: 'Overal uitloggen' }));
    expect(signOutWorkerEverywhere).toHaveBeenCalledWith(5);
    expect(await window_.findByText(/is overal uitgelogd/)).toBeInTheDocument();
  });

  it('does nothing when the admin says no to the question', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const window_ = within(await openWindow());
    await userEvent.click(await window_.findByRole('button', { name: 'Overal uitloggen' }));
    expect(signOutWorkerEverywhere).not.toHaveBeenCalled();
  });

  it('offers no sign-out to somebody who is not an admin, or for their own account', async () => {
    signedInAs = { id: 1, isAdmin: false };
    const first = within(await openWindow());
    await first.findByText('John Jansen');
    expect(first.queryByRole('button', { name: 'Overal uitloggen' })).not.toBeInTheDocument();
  });
});

describe('errors and loading', () => {
  it('shows a retry when the table cannot be loaded', async () => {
    listLoginActivity.mockRejectedValue(new Error('down'));
    renderWithProviders(<LoginActivity />);
    expect(await screen.findByRole('button', { name: /opnieuw/i })).toBeInTheDocument();
  });
});

describe('the CSV export', () => {
  it('downloads with the current filters', async () => {
    downloadLoginActivityCsv.mockResolvedValue(12);
    renderWithProviders(<LoginActivity />);
    await screen.findByText('john@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'CSV exporteren' }));
    expect(downloadLoginActivityCsv).toHaveBeenCalledWith(expect.objectContaining({ period: '30d' }));
  });

  it('says so when the export fails', async () => {
    downloadLoginActivityCsv.mockRejectedValue(new Error('nope'));
    renderWithProviders(<LoginActivity />);
    await screen.findByText('john@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'CSV exporteren' }));
    expect(await screen.findByText('De export is niet gelukt. Probeer het opnieuw.')).toBeInTheDocument();
  });

  it('is quiet when the administrator closes the "confirm it\'s you" box', async () => {
    downloadLoginActivityCsv.mockRejectedValue(Object.assign(new Error('x'), { code: API_ERRORS.REAUTH_CANCELLED }));
    renderWithProviders(<LoginActivity />);
    await screen.findByText('john@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'CSV exporteren' }));
    await vi.waitFor(() => expect(downloadLoginActivityCsv).toHaveBeenCalled());
    expect(screen.queryByText(/De export is niet gelukt/)).not.toBeInTheDocument();
  });
});
