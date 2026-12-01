// The offer builder: starting from a quote request, who may change the name,
// the total, saving and sending, and a sent (or expired) offer being read-only.

import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getInvoiceConfig } from '../../../api/invoiceEditor';
import {
  copyOffer,
  getOffer,
  getOfferDefaults,
  linkOffer,
  saveOffer,
  sendOffer,
} from '../../../api/offers';
import { listCustomers, listQuotes } from '../../../api/staff';
import { renderWithProviders } from '../../../test/utils';
import OfferEditor from './OfferEditor';

vi.mock('../../../api/invoiceEditor', async (importOriginal) => ({
  ...(await importOriginal()),
  getInvoiceConfig: vi.fn(),
}));
vi.mock('../../../api/offers', async (importOriginal) => ({
  ...(await importOriginal()),
  getOffer: vi.fn(),
  getOfferDefaults: vi.fn(),
  saveOffer: vi.fn(),
  sendOffer: vi.fn(),
  copyOffer: vi.fn(),
  linkOffer: vi.fn(),
  deleteOffer: vi.fn(),
}));

vi.mock('../../../api/staff', async (importOriginal) => ({
  ...(await importOriginal()),
  listCustomers: vi.fn(),
  listQuotes: vi.fn(),
}));

const REQUEST = {
  id: 7,
  full_name: 'Ana Silva',
  email: 'ana@example.com',
  destination: 'Curaçao',
  message: 'Two boxes',
  created_at: '2026-11-28T10:00:00Z',
  file_url: null,
};

const CUSTOMER = {
  id: 12,
  name: 'Bo Jansen',
  email: 'bo@example.com',
  addresses: [
    { street: 'Oude weg', house_number: '1', postal_code: '', city: 'Kralendijk', country: '', is_default: false },
    { street: 'Kaya Grandi', house_number: '24', postal_code: '0000', city: 'Willemstad', country: 'CW', is_default: true },
  ],
};

const CONFIG = {
  settings: {
    standard_vat_rate: '21.00',
    export_vat_rate: '0.00',
    insurance_rate_percent: null,
    insurance_minimum: null,
  },
  ports: [],
  charge_types: [{ id: 1, name: 'Zeevracht', freight: 'sea', active: true, default_amount: '100.00' }],
  permissions: { can_adjust: false },
};

const DEFAULTS = {
  quote: 7,
  customer_name: 'Ana Silva',
  email: 'ana@example.com',
  language: 'en',
  request: { destination: 'Curaçao', message: 'Two boxes' },
  valid_days: 30,
  can_rename: false,
};

const saved = (extra = {}) => ({
  id: 3,
  number: 'PLSM-O-0003',
  state: 'draft',
  quote: 7,
  customer: null,
  account_name: null,
  customer_name: 'Ana Silva',
  customer_address: '',
  email: 'ana@example.com',
  language: 'en',
  freight: 'sea',
  port_of_loading: '',
  port_of_discharge: '',
  goods_description: '',
  pieces: null,
  weight_kg: null,
  volume_m3: null,
  export_verified: false,
  vat_rate: '21.00',
  offer_date: null,
  valid_until: null,
  send_error: '',
  lines: [{ kind: 'charge', description: 'Zeevracht', amount: '100.00' }],
  can_edit: true,
  can_rename: false,
  ...extra,
});

function open(route) {
  renderWithProviders(
    <Routes>
      <Route path="/dashboard/offers/new" element={<OfferEditor />} />
      <Route path="/dashboard/offers/:id" element={<OfferEditor />} />
    </Routes>,
    { route },
  );
  return userEvent.setup();
}

const button = (name) => screen.getByRole('button', { name });
const nameBox = () => screen.findByRole('textbox', { name: 'Name' });

beforeEach(() => {
  vi.mocked(getInvoiceConfig).mockReset().mockResolvedValue(CONFIG);
  vi.mocked(getOfferDefaults).mockReset().mockResolvedValue(DEFAULTS);
  vi.mocked(getOffer).mockReset().mockResolvedValue(saved());
  vi.mocked(saveOffer).mockReset().mockResolvedValue(saved());
  vi.mocked(sendOffer).mockReset();
  vi.mocked(listQuotes).mockReset().mockResolvedValue({
    // The search also finds addresses that only contain the text.
    results: [REQUEST, { ...REQUEST, id: 8, email: 'diana@example.com', message: 'Not hers' }],
  });
  vi.mocked(copyOffer).mockReset();
});

describe('Offer builder', () => {
  it('starts from a quote request, and the office cannot change the name', async () => {
    open('/dashboard/offers/new?quote=7');

    expect(await nameBox()).toHaveValue('Ana Silva');
    expect(await nameBox()).toBeDisabled();
    expect(screen.getByText('Only an admin can change the name.')).toBeInTheDocument();
    expect(await screen.findByText('Two boxes')).toBeInTheDocument();
    expect(screen.getByText(/valid for 30 days/)).toBeInTheDocument();
    expect(getOfferDefaults).toHaveBeenCalledWith('7');
  });

  it('shows the calendar from today to the end day', async () => {
    open('/dashboard/offers/new?quote=7');
    await nameBox();

    expect(screen.getByText('Price valid')).toBeInTheDocument();
    const today = new Date();
    const end = new Date();
    end.setDate(end.getDate() + 30);
    const long = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    expect(screen.getByText('30 days')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: long.format(today) })).toHaveAttribute('data-place', 'first');
    expect(screen.getByRole('cell', { name: long.format(end) })).toHaveAttribute('data-place', 'last');
  });

  it('lets an admin change the name', async () => {
    vi.mocked(getOfferDefaults).mockResolvedValue({ ...DEFAULTS, can_rename: true });
    const user = open('/dashboard/offers/new?quote=7');

    await user.clear(await nameBox());
    await user.type(await nameBox(), 'Silva Trading');
    await user.click(button('+ Zeevracht'));
    await user.click(button('Save draft'));

    expect(saveOffer).toHaveBeenCalledWith(
      expect.objectContaining({
        quote: 7,
        customer_name: 'Silva Trading',
        lines: [{ kind: 'charge', description: 'Zeevracht', amount: '100.00' }],
      }),
      undefined,
    );
  });

  it('can be filled in by typing, which is what it starts on', async () => {
    vi.mocked(getOfferDefaults).mockResolvedValue({ ...DEFAULTS, quote: null, customer_name: '', email: '', request: null });
    const user = open('/dashboard/offers/new');

    await user.type(await nameBox(), 'christopher');

    expect(screen.getByRole('radio', { name: 'Type it myself' })).toBeChecked();
    expect(await nameBox()).toHaveValue('christopher');
    expect(screen.queryByRole('combobox', { name: 'Find the customer' })).not.toBeInTheDocument();
  });

  it('can be filled in by choosing a customer', async () => {
    vi.mocked(getOfferDefaults).mockResolvedValue({ ...DEFAULTS, quote: null, customer_name: '', email: '', request: null });
    vi.mocked(listCustomers).mockResolvedValue({ results: [CUSTOMER] });
    const user = open('/dashboard/offers/new');
    await nameBox();

    await user.click(screen.getByRole('radio', { name: 'Choose a customer' }));
    await user.type(screen.getByRole('combobox', { name: 'Find the customer' }), 'bo');
    await user.click(await screen.findByRole('option', { name: /Bo Jansen/ }));

    expect(await nameBox()).toHaveValue('Bo Jansen');
    expect(await nameBox()).toHaveAttribute('readonly');
    expect(screen.getByRole('textbox', { name: 'E-mail' })).toHaveValue('bo@example.com');
    expect(screen.getByRole('textbox', { name: 'Address (optional)' })).toHaveValue(
      'Kaya Grandi 24\n0000 Willemstad\nCura\u00e7ao',
    );
  });

  it('does not let the office choose another name for a quote request', async () => {
    open('/dashboard/offers/new?quote=7');
    await nameBox();

    expect(screen.getByRole('radio', { name: 'Choose a customer' })).toBeDisabled();
  });

  it('saves the chosen customer, and drops the link when the e-mail changes', async () => {
    vi.mocked(getOfferDefaults).mockResolvedValue({ ...DEFAULTS, quote: null, customer_name: '', email: '', request: null });
    vi.mocked(listCustomers).mockResolvedValue({ results: [CUSTOMER] });
    const user = open('/dashboard/offers/new');
    await nameBox();
    await user.click(button('+ Zeevracht'));
    await user.click(screen.getByRole('radio', { name: 'Choose a customer' }));
    await user.type(screen.getByRole('combobox', { name: 'Find the customer' }), 'bo');
    await user.click(await screen.findByRole('option', { name: /Bo Jansen/ }));
    expect(screen.getByText(/will appear under My offers/)).toBeInTheDocument();

    await user.click(button('Save draft'));
    expect(saveOffer).toHaveBeenLastCalledWith(expect.objectContaining({ customer: 12 }), undefined);
  });

  it('drops the chosen account once another address is typed', async () => {
    vi.mocked(getOffer).mockResolvedValue(saved({ quote: null, customer: 12, account_name: 'Bo Jansen', can_rename: true }));
    const user = open('/dashboard/offers/3');
    await nameBox();
    expect(screen.getByText(/on the profile of Bo Jansen/)).toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: 'E-mail' }), 'x');

    expect(screen.getByText(/if this e-mail address belongs to an account/)).toBeInTheDocument();
  });

  it('can put an offer that was already sent on a profile', async () => {
    const sent = saved({ state: 'sent', offer_date: '2026-11-30', valid_until: '2027-01-01', can_edit: false });
    vi.mocked(getOffer).mockResolvedValue(sent);
    vi.mocked(listCustomers).mockResolvedValue({ results: [CUSTOMER] });
    vi.mocked(linkOffer).mockResolvedValue({ ...sent, customer: 12, account_name: 'Bo Jansen' });
    const user = open('/dashboard/offers/3');
    await nameBox();
    expect(screen.getByText(/no customer can see this offer/)).toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: 'Show it on a customer’s profile' }));
    await user.click(await screen.findByRole('option', { name: /Bo Jansen/ }));

    expect(linkOffer).toHaveBeenCalledWith(3, 12);
    // It opens on the offer's own address.
    expect(listCustomers).toHaveBeenCalledWith(expect.objectContaining({ search: 'ana@example.com' }));
    expect(await screen.findByText(/on the profile of Bo Jansen/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove from the profile' })).toBeInTheDocument();
  });

  it('shows what this client wrote, and nobody else', async () => {
    open('/dashboard/offers/3');
    await nameBox();

    expect(await screen.findByText('Two boxes')).toBeInTheDocument();
    expect(screen.queryByText('Not hers')).not.toBeInTheDocument();
    expect(listQuotes).toHaveBeenCalledWith({ search: 'ana@example.com' });
  });

  it('can tie a draft to one of their messages', async () => {
    vi.mocked(getOfferDefaults).mockResolvedValue({
      ...DEFAULTS, quote: null, customer_name: '', request: null,
    });
    const user = open('/dashboard/offers/new');
    await nameBox();
    await user.click(button('+ Zeevracht'));

    await user.click(await screen.findByRole('button', { name: 'Answer this one' }));
    expect(screen.getByText('This offer answers it')).toBeInTheDocument();
    await user.click(button('Save draft'));

    // Not an admin: the name is the request's.
    expect(saveOffer).toHaveBeenCalledWith(
      expect.objectContaining({ quote: 7, customer_name: 'Ana Silva' }),
      undefined,
    );
  });

  it('lets the last day be picked, and given up again', async () => {
    const user = open('/dashboard/offers/new?quote=7');
    await nameBox();
    await user.click(button('+ Zeevracht'));
    const day = new Date();
    day.setDate(day.getDate() + 35);
    const long = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    const iso = [day.getFullYear(), day.getMonth() + 1, day.getDate()]
      .map((part) => String(part).padStart(2, '0'))
      .join('-');

    await user.click(button(`Make ${long.format(day)} the last day`));

    expect(screen.getByText('35 days')).toBeInTheDocument();
    expect(screen.getByLabelText('Last day', { selector: 'input' })).toHaveValue(iso);
    await user.click(button('Save draft'));
    expect(saveOffer).toHaveBeenLastCalledWith(
      expect.objectContaining({ valid_from: null, valid_until: iso }),
      undefined,
    );
  });

  it('lets the first day be picked too, which moves the standard last day', async () => {
    const user = open('/dashboard/offers/new?quote=7');
    await nameBox();
    await user.click(button('+ Zeevracht'));
    const day = new Date();
    day.setDate(day.getDate() + 40);
    const iso = (date) =>
      [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map((part) => String(part).padStart(2, '0'))
        .join('-');

    // After the standard last day: typed into the first day's box.
    fireEvent.change(screen.getByLabelText('First day', { selector: 'input' }), {
      target: { value: iso(day) },
    });

    expect(screen.getByText('30 days')).toBeInTheDocument();
    const end = new Date(day);
    end.setDate(end.getDate() + 30);
    expect(screen.getByLabelText('Last day', { selector: 'input' })).toHaveValue(iso(end));
    await user.click(button('Save draft'));
    expect(saveOffer).toHaveBeenLastCalledWith(
      expect.objectContaining({ valid_from: iso(day), valid_until: null }),
      undefined,
    );
  });

  it('can switch the first and last day boxes off and on, keeping the days', async () => {
    const user = open('/dashboard/offers/new?quote=7');
    await nameBox();
    await user.click(button('+ Zeevracht'));
    const lastBox = () => screen.queryByLabelText('Last day', { selector: 'input' });
    const chosen = new Date();
    chosen.setDate(chosen.getDate() + 60);
    const iso = [chosen.getFullYear(), chosen.getMonth() + 1, chosen.getDate()]
      .map((part) => String(part).padStart(2, '0'))
      .join('-');
    fireEvent.change(lastBox(), { target: { value: iso } });
    const toggle = screen.getByRole('switch', { name: 'Show first and last day' });
    expect(toggle).toBeChecked();

    await user.click(toggle);

    expect(lastBox()).not.toBeInTheDocument();
    expect(screen.queryByLabelText('First day', { selector: 'input' })).not.toBeInTheDocument();
    expect(window.localStorage.getItem('plsm.offer.dateBoxes')).toBe('off');
    // Back on: the same day. Off again, and saving still sends it. (Saving a
    // new offer opens its own page, so it comes last.)
    await user.click(toggle);
    expect(lastBox()).toHaveValue(iso);
    await user.click(toggle);
    await user.click(button('Save draft'));
    expect(saveOffer).toHaveBeenLastCalledWith(
      expect.objectContaining({ valid_until: iso }),
      undefined,
    );
  });

  it('ignores a day that cannot be picked, such as a half-typed year', async () => {
    open('/dashboard/offers/new?quote=7');
    await nameBox();
    const firstBox = screen.getByLabelText('First day', { selector: 'input' });

    for (const value of ['0002-01-01', '2099-01-01']) {
      fireEvent.change(firstBox, { target: { value } });
    }

    expect(screen.getByText('30 days')).toBeInTheDocument();
    // Left unfinished: the box goes back to today.
    fireEvent.blur(firstBox);
    expect(firstBox).not.toHaveValue('2099-01-01');
  });

  it('goes back to the standard length', async () => {
    const user = open('/dashboard/offers/new?quote=7');
    await nameBox();
    const day = new Date();
    day.setDate(day.getDate() + 5);
    const long = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    await user.click(button(`Make ${long.format(day)} the last day`));

    await user.click(button('Back to 30 days'));

    expect(screen.getByText('30 days')).toBeInTheDocument();
  });

  it('adds up the charges with VAT', async () => {
    const user = open('/dashboard/offers/new?quote=7');
    await nameBox();

    await user.click(button('+ Zeevracht'));

    expect(screen.getByTestId('summary-total')).toHaveTextContent('121,00');
    expect(screen.getByText('Offer total')).toBeInTheDocument();
  });

  it('says what is missing instead of saving', async () => {
    const user = open('/dashboard/offers/new?quote=7');
    await nameBox();

    await user.click(button('Save draft'));

    expect(screen.getByRole('alert')).toHaveTextContent('Add at least one charge.');
    expect(saveOffer).not.toHaveBeenCalled();
  });

  it('asks before sending, saves first, then sends', async () => {
    vi.mocked(sendOffer).mockResolvedValue(
      saved({ state: 'sent', offer_date: '2026-11-30', valid_until: '2027-01-01', can_edit: false }),
    );
    const user = open('/dashboard/offers/3');
    await nameBox();

    await user.click(button('Send offer'));
    expect(sendOffer).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Send offer' }));

    expect(await screen.findByText(/PLSM-O-0003 sent to ana@example.com/)).toBeInTheDocument();
    expect(saveOffer).toHaveBeenCalledWith(expect.any(Object), 3);
    expect(sendOffer).toHaveBeenCalledWith(3);
    expect(screen.getByText(/This offer has been sent/)).toBeInTheDocument();
  });

  it('says when the e-mail did not go out', async () => {
    vi.mocked(sendOffer).mockResolvedValue(saved({ send_error: 'mail is down' }));
    const user = open('/dashboard/offers/3');
    await nameBox();

    await user.click(button('Send offer'));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Send offer' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('mail is down');
  });

  it('shows an expired offer read-only, and can make a new one from it', async () => {
    vi.mocked(getOffer).mockResolvedValue(
      saved({ state: 'expired', offer_date: '2026-08-30', valid_until: '2026-10-01', can_edit: false }),
    );
    vi.mocked(copyOffer).mockResolvedValue(saved({ id: 4 }));
    const user = open('/dashboard/offers/3');

    expect(await nameBox()).toBeDisabled();
    expect(screen.getByText(/Expired: this price was valid until/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send offer' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download PDF' })).toHaveAttribute(
      'href',
      '/api/staff/offers/3/pdf/?download=1',
    );

    await user.click(button('Make a new offer from this one'));
    expect(copyOffer).toHaveBeenCalledWith(3);
  });
});
