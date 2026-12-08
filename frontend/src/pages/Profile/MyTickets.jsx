// src/pages/Profile/MyTickets.jsx
//
// "My support tickets": what the customer asked customer service, our answers,
// and a box to write more. Tickets are made from the chat ("Speak to an
// employee"). Which tickets and messages there are is decided by the server
// (backend helpdesk/views.py). Looks like "My requests" (same stylesheet).

import { useState } from 'react';
import { replyToMyTicket } from '../../api/support';
import { ChevronRightIcon } from '../../components/Icons/icons';
import { fill } from '../../i18n/fill';
import { useLanguage } from '../../i18n/useLanguage';
import styles from './Profile.module.css';
import thread from './MyRequests.module.css';
import { intlLanguage } from '../../i18n/dateLocale';

// The coloured word on the bar, reusing the colours of "My requests".
const BAR_STATE = {
  open: 'waiting',
  in_progress: 'waiting',
  waiting_customer: 'answered',
  resolved: 'accepted',
  closed: 'declined',
};

function ReplyBox({ ticketId, onSent }) {
  const { t } = useLanguage();
  const [body, setBody] = useState('');
  const [state, setState] = useState('idle'); // 'idle' | 'sending' | 'failed'

  async function submit(event) {
    event.preventDefault();
    if (!body.trim()) return;
    setState('sending');
    try {
      await replyToMyTicket(ticketId, body.trim());
      setBody('');
      setState('idle');
      onSent();
    } catch {
      setState('failed');
    }
  }

  return (
    <form className={thread.reply} onSubmit={submit}>
      <textarea
        rows={3}
        maxLength={5000}
        value={body}
        aria-label={t('support.tickets.write')}
        placeholder={t('support.tickets.write')}
        onChange={(event) => setBody(event.target.value)}
      />
      {state === 'failed' && (
        <p className={styles.failure} role="alert">
          {t('support.tickets.sendFailed')}
        </p>
      )}
      <button type="submit" className={styles.invoiceDownload} disabled={state === 'sending' || !body.trim()}>
        {t('support.tickets.send')}
      </button>
    </form>
  );
}

/**
 * @param {object} props
 * @param {object[]} props.tickets  from listMyTickets(), newest first
 * @param {boolean} props.failed    the list could not be loaded
 * @param {() => void} props.onRetry
 * @param {() => void} props.onChanged  after the customer wrote something
 * @param {React.ReactNode} props.icon  the heading's icon
 */
export default function MyTickets({ tickets, failed, onRetry, onChanged, icon }) {
  const { t, language } = useLanguage();
  // The id that is open; null: all closed; undefined: not chosen yet.
  const [chosen, setChosen] = useState(undefined);
  const openId = chosen === undefined ? tickets[0]?.id : chosen;

  const moment = new Intl.DateTimeFormat(intlLanguage(language), {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

  /** One message in the thread: theirs on the right, ours on the left. */
  const bubble = (key, mine, name, at, body) => (
    <li key={key} className={mine ? thread.theirs : thread.ours}>
      {!mine && (
        <span className={thread.avatar} aria-hidden="true">
          PL
        </span>
      )}
      <div className={thread.body}>
        <p className={thread.meta}>
          <strong>{name}</strong>
          <span>{moment.format(new Date(at))}</span>
        </p>
        <p className={thread.bubble}>{body}</p>
      </div>
    </li>
  );

  return (
    <section className={styles.card} id="support">
      <h2 className={styles.cardTitle}>
        {icon}
        {t('support.tickets.title')}
      </h2>
      <p className={styles.cardIntro}>{t('support.tickets.intro')}</p>

      {failed ? (
        <p className={styles.failure} role="alert">
          {t('support.tickets.failed')}{' '}
          <button type="button" className={styles.linkButton} onClick={onRetry}>
            {t('support.tickets.retry')}
          </button>
        </p>
      ) : (
        <ul className={thread.requests}>
          {tickets.map((ticket) => {
            const open = ticket.id === openId;
            return (
              <li key={ticket.id} className={thread.request}>
                <button
                  type="button"
                  className={thread.bar}
                  aria-expanded={open}
                  onClick={() => setChosen(open ? null : ticket.id)}
                >
                  <span className={thread.barText}>
                    <span className={thread.barTitle}>{ticket.subject}</span>
                    <span className={thread.barDate}>
                      {ticket.number} · {moment.format(new Date(ticket.created_at))}
                      {ticket.reference &&
                        ` · ${fill(t('support.tickets.about'), { reference: ticket.reference })}`}
                    </span>
                  </span>
                  <span className={thread.state} data-state={BAR_STATE[ticket.status]}>
                    {t(`support.tickets.status.${ticket.status}`)}
                  </span>
                  <ChevronRightIcon size={20} className={thread.chevron} />
                </button>

                {open && (
                  <>
                    <ol className={thread.thread}>
                      {bubble('first', true, t('support.tickets.you'), ticket.created_at, ticket.description)}
                      {ticket.messages.map((message) =>
                        bubble(
                          message.id,
                          message.from_customer,
                          message.from_customer
                            ? t('support.tickets.you')
                            : [message.author_name, t('support.tickets.company')].filter(Boolean).join(' · '),
                          message.sent_at,
                          message.body,
                        ),
                      )}
                    </ol>
                    {ticket.status === 'closed' ? (
                      <p className={thread.waiting}>{t('support.tickets.closed')}</p>
                    ) : (
                      <ReplyBox ticketId={ticket.id} onSent={onChanged} />
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
