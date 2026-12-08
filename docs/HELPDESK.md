# AI Helpdesk

The chat assistant answers customers day and night, and hands over to a person
when it should.

## How it fits together

- **The chat** is the existing assistant (`backend/assistant/`). It answers
  only from the knowledge base and the price calculator. For a signed-in
  customer it can look up that customer's own shipments, bookings, pre-alerts,
  sent invoices and tickets - the server takes the account from the session,
  never from the chat.
- **"Speak to an employee"** appears when the AI cannot answer, is asked for a
  person, meets an unhappy customer or a problem that needs looking into, when
  it fails, or after "This did not help". It offers call, e-mail and a website
  message.
- **A support ticket is a contact message** (`enquiries.ContactMessage`) with
  ticket details next to it (`helpdesk.SupportTicket`). So it also shows on the
  Messages page, and replies from either page are the same replies. The
  customer gets an e-mail and a notification, and follows the thread under
  "My support tickets" on their profile.

Tickets need an account. Visitors who are not signed in use the contact form.

## Setting it up

1. Run `python manage.py migrate`. This also fills an empty knowledge base with
   a starting set of facts.
2. On **Dashboard > AI Helpdesk > Contact and hours**: check the telephone
   number and e-mail address, and enter the opening hours. No hours are set at
   first, and until they are the website says nothing about open or closed.
3. On **Knowledge base**: read the starting facts and correct them.

The chat itself needs the same OpenAI settings as before (`assistant/`).

## Who may do what

| | Office and admins | Warehouse managers |
|---|---|---|
| Tickets and AI conversations | read, assign, reply | no |
| Knowledge base, contact details, hours | read (admins change) | read and change |

## Privacy

Chats are stored so staff can review them, for `HELPDESK_CONVERSATION_DAYS`
days (default 90). Old ones are removed once a day when a new chat starts, or
with `python manage.py purge_ai_conversations`. Deleting or anonymising an
account removes its chats. Text that looks like a password or PIN code is
blanked before it is stored, but that is a safety net, not a guarantee.

## Languages

Dutch, English and Papiamentu texts exist. Papiamentu is switched off for the
whole website in `frontend/src/i18n/translations.js` (the `LANGUAGES` list);
the AI still answers in Papiamentu when somebody writes in it.
