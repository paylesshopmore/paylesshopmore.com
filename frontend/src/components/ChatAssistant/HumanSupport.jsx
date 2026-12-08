// src/components/ChatAssistant/HumanSupport.jsx
//
// "Speak to an employee", shown inside the chat panel in place of the
// conversation:
//
//   - whether somebody is there now (business hours, set on the dashboard);
//   - call (a tel: link, so a phone dials it) or e-mail, with the details
//     from the company settings;
//   - "Send a message through the website": a support ticket for a signed-in
//     customer, or the contact form for a visitor.
//
// The ticket goes to the office's Messages page with this chat attached
// (backend helpdesk/). The server fills in who is asking from the session.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { createTicket, getSupportInfo, listMyReferences } from '../../api/support';
import { useAuth } from '../../auth/useAuth';
import { fill } from '../../i18n/fill';
import { useLanguage } from '../../i18n/useLanguage';
import styles from './ChatPanel.module.css';
import { intlLanguage } from '../../i18n/dateLocale';

/** The line saying whether a person is available. Nothing is claimed while no hours are set. */
function Availability({ info }) {
  const { t, language } = useLanguage();
  const state = info.availability;
  if (!state?.configured) return <p className={styles.hours}>{t('support.leaveMessage')}</p>;

  const zone = t(`support.zones.${info.timezone}`);
  if (state.open_now) {
    return (
      <p className={`${styles.hours} ${styles.open}`}>
        {fill(t('support.openNow'), { time: state.closes_at })} ({zone})
      </p>
    );
  }

  let line = t('support.closedLong');
  if (state.next_open) {
    const [year, month, day] = state.next_open.date.split('-').map(Number);
    // Papiamentu has no date formatting in browsers; Dutch reads well enough.
    const weekday = new Intl.DateTimeFormat(intlLanguage(language), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(new Date(year, month - 1, day));
    line = `${fill(t('support.closedNow'), { day: weekday, time: state.next_open.time })} (${zone})`;
  }
  return (
    <p className={styles.hours}>
      {line} {t('support.leaveMessage')}
    </p>
  );
}

function TicketForm({ draft, conversationId }) {
  const { t, language } = useLanguage();
  const [form, setForm] = useState({ subject: draft.slice(0, 100), description: draft, reference: '' });
  const [references, setReferences] = useState([]);
  const [state, setState] = useState('idle'); // 'idle' | 'sending' | 'short' | 'failed'
  const [sent, setSent] = useState(null);

  useEffect(() => {
    let cancelled = false;
    // Without the list the ticket can still be sent, just without a number.
    listMyReferences().then(
      (rows) => !cancelled && setReferences(rows),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const change = (name) => (event) => {
    setForm((current) => ({ ...current, [name]: event.target.value }));
    setState('idle');
  };

  async function submit(event) {
    event.preventDefault();
    if (!form.subject.trim() || form.description.trim().length < 10) {
      setState('short');
      return;
    }
    setState('sending');
    try {
      setSent(await createTicket({ ...form, conversationId, language }));
    } catch {
      setState('failed');
    }
  }

  if (sent) {
    return (
      <div role="status">
        <p>{fill(t('support.form.sent'), { number: sent.number })}</p>
        <Link to="/profile#support">{t('support.form.view')}</Link>
      </div>
    );
  }

  return (
    <form className={styles.ticketForm} onSubmit={submit}>
      <h3 className={styles.supportTitle}>{t('support.form.title')}</h3>
      <label>
        {t('support.form.subject')}
        <input value={form.subject} maxLength={100} onChange={change('subject')} />
      </label>
      <label>
        {t('support.form.description')}
        <textarea rows={4} maxLength={5000} value={form.description} onChange={change('description')} />
      </label>
      {references.length > 0 && (
        <label>
          {t('support.form.reference')}
          <select value={form.reference} onChange={change('reference')}>
            <option value="">{t('support.form.noReference')}</option>
            {references.map((row) => (
              <option key={row.number} value={row.number}>
                {row.number}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className={styles.formNote}>{t('support.form.includesChat')}</p>
      {(state === 'short' || state === 'failed') && (
        <p className={styles.error} role="alert">
          {t(state === 'short' ? 'support.form.tooShort' : 'support.form.failed')}
        </p>
      )}
      <button type="submit" className={styles.speak} disabled={state === 'sending'}>
        {t(state === 'sending' ? 'support.form.sending' : 'support.form.send')}
      </button>
    </form>
  );
}

/**
 * @param {object} props
 * @param {() => void} props.onBack
 * @param {string} props.draft  the customer's last question, to start the ticket with
 * @param {string|null} props.conversationId  the stored chat, attached to the ticket
 */
export default function HumanSupport({ onBack, draft, conversationId }) {
  const { t } = useLanguage();
  const { user } = useAuth();
  const [info, setInfo] = useState(null);
  const [failed, setFailed] = useState(false);
  const [writing, setWriting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getSupportInfo().then(
      (loaded) => !cancelled && setInfo(loaded),
      () => !cancelled && setFailed(true),
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className={styles.support}>
      <button type="button" className={styles.linkButton} onClick={writing ? () => setWriting(false) : onBack}>
        ← {t('support.back')}
      </button>

      {writing ? (
        <TicketForm draft={draft} conversationId={conversationId} />
      ) : (
        <>
          <h3 className={styles.supportTitle}>{t('support.heading')}</h3>
          {!info && !failed && <p className={styles.hours}>{t('support.loading')}</p>}
          {info && <Availability info={info} />}

          {info?.phone_href && (
            <a className={styles.option} href={info.phone_href}>
              <strong>{t('support.call')}</strong>
              <span>{info.phone}</span>
            </a>
          )}
          {info?.email && (
            <a className={styles.option} href={`mailto:${info.email}`}>
              <strong>{t('support.email')}</strong>
              <span>{info.email}</span>
            </a>
          )}
          {user ? (
            <button type="button" className={styles.option} onClick={() => setWriting(true)}>
              <strong>{t('support.message')}</strong>
            </button>
          ) : (
            <>
              <Link className={styles.option} to="/contact">
                <strong>{t('support.message')}</strong>
              </Link>
              <p className={styles.formNote}>
                {t('support.signInHint')} <Link to="/login">{t('support.signIn')}</Link>
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
