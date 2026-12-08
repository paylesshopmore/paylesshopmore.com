// "Speak to an employee": when the button appears, what it offers a visitor
// and a signed-in customer, and that signing out empties the chat. The server
// is mocked.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/utils';
import ChatPanel from './ChatPanel';
import ChatProvider from './ChatProvider';

vi.mock('../../api/assistant', () => ({
  assistantEnabled: vi.fn(() => Promise.resolve(true)),
  askAssistant: vi.fn(),
  sendNotHelpful: vi.fn(() => Promise.resolve()),
}));

vi.mock('../../api/support', () => ({
  getSupportInfo: vi.fn(),
  listMyReferences: vi.fn(),
  createTicket: vi.fn(),
}));

let signedIn = null;
vi.mock('../../auth/useAuth', () => ({ useAuth: () => ({ user: signedIn }) }));

const { askAssistant, sendNotHelpful } = await import('../../api/assistant');
const { getSupportInfo, listMyReferences, createTicket } = await import('../../api/support');

const INFO = {
  phone: '06 1234 5678',
  phone_href: 'tel:+31612345678',
  email: 'help@example.com',
  timezone: 'Europe/Amsterdam',
  availability: {
    configured: true,
    open_now: false,
    closes_at: null,
    next_open: { date: '2026-12-14', day: 'mon', time: '09:00' },
  },
};

const chat = (
  <ChatProvider>
    <ChatPanel />
  </ChatProvider>
);

async function ask(user, question) {
  await user.type(screen.getByLabelText('Type your question…'), `${question}{Enter}`);
}

const speakButton = () => screen.queryByRole('button', { name: 'Speak to an employee' });

beforeEach(() => {
  signedIn = null;
  askAssistant.mockReset().mockResolvedValue({
    reply: 'Here is an answer.',
    tool_calls: [],
    offer_human: null,
    conversation_id: 'chat-1',
  });
  sendNotHelpful.mockClear();
  getSupportInfo.mockReset().mockResolvedValue(INFO);
  listMyReferences.mockReset().mockResolvedValue([{ number: 'PLSM123', type: 'package' }]);
  createTicket.mockReset().mockResolvedValue({ number: 'SUP-00001' });
});

describe('Speak to an employee', () => {
  it('appears when the assistant asks for a person', async () => {
    askAssistant.mockResolvedValue({ reply: 'I do not know.', tool_calls: [], offer_human: 'cannot_answer' });
    const user = userEvent.setup();
    renderWithProviders(chat);

    expect(speakButton()).not.toBeInTheDocument();
    await ask(user, 'Something odd');
    await screen.findByText('I do not know.');
    expect(speakButton()).toBeInTheDocument();
  });

  it('appears after "This did not help", and offers a visitor the contact options', async () => {
    const user = userEvent.setup();
    renderWithProviders(chat);
    await ask(user, 'Where is my box?');
    await user.click(await screen.findByRole('button', { name: 'This did not help' }));
    expect(sendNotHelpful).toHaveBeenCalledWith('chat-1');

    await user.click(speakButton());
    expect(await screen.findByRole('link', { name: /Call customer service/ })).toHaveAttribute(
      'href',
      'tel:+31612345678',
    );
    expect(screen.getByRole('link', { name: /Send an email/ })).toHaveAttribute('href', 'mailto:help@example.com');
    expect(screen.getByRole('link', { name: 'Send a message through the website' })).toHaveAttribute(
      'href',
      '/contact',
    );
    // Closed now: says so, and that a message can still be left.
    expect(screen.getByText(/Closed now\./)).toHaveTextContent('09:00');
    expect(screen.getByText(/Closed now\./)).toHaveTextContent('You can always leave a message.');
  });

  it('lets a signed-in customer send a ticket with the chat and a package number', async () => {
    signedIn = { id: 7 };
    const user = userEvent.setup();
    renderWithProviders(chat);
    await ask(user, 'My parcel is damaged');
    await user.click(await screen.findByRole('button', { name: 'This did not help' }));
    await user.click(speakButton());
    await user.click(await screen.findByRole('button', { name: 'Send a message through the website' }));
    await user.selectOptions(await screen.findByLabelText('Package or booking (optional)'), 'PLSM123');
    await user.click(screen.getByRole('button', { name: 'Send ticket' }));

    expect(await screen.findByRole('status')).toHaveTextContent('SUP-00001');
    expect(createTicket).toHaveBeenCalledWith({
      subject: 'My parcel is damaged',
      description: 'My parcel is damaged',
      reference: 'PLSM123',
      conversationId: 'chat-1',
      language: 'en',
    });
  });

  it('empties the chat when the customer signs out', async () => {
    signedIn = { id: 7 };
    const user = userEvent.setup();
    const { rerender } = renderWithProviders(chat);
    await ask(user, 'Where is my package?');
    await screen.findByText('Here is an answer.');

    signedIn = null;
    // A new element, so React renders the provider again.
    rerender(
      <ChatProvider>
        <ChatPanel />
      </ChatProvider>,
    );
    expect(screen.queryByText('Here is an answer.')).not.toBeInTheDocument();
    expect(screen.queryByText('Where is my package?')).not.toBeInTheDocument();
  });
});
