// src/pages/Dashboard/Mailbox.jsx
//
// The warehouse mailbox: a copy of every e-mail the site sends to the
// warehouse address (a new pre-alert, for now), like the info@ inbox.
// Admins and warehouse managers read it; opening an e-mail marks it read.
// The text is shown as plain text, so nothing a customer typed can act as HTML.

import { useEffect, useState } from 'react';
import { listWarehouseMail, markWarehouseMailRead } from '../../api/staff';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import Loading from '../../components/Loading/Loading';
import { formatDateTime } from './format';
import { Banner, Empty, StatusBadge } from './ui';
import { usePageText } from './usePageText';
import styles from './Dashboard.module.css';
import mailStyles from './Mailbox.module.css';

const DEFAULT_ADDRESS = 'loods@paylesshopmore.com';

export default function Mailbox() {
  const d = usePageText('mailbox');
  const [state, setState] = useState('loading');
  const [mails, setMails] = useState([]);
  const [selectedId, setSelectedId] = useState(null);

  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    listWarehouseMail()
      .then((data) => {
        if (!live) return;
        setMails(data.results ?? []);
        setState('ready');
      })
      .catch(() => {
        if (live) setState('error');
      });
    return () => {
      live = false;
    };
  }, [attempt]);

  // "Try again" on the connection error: show the spinner, then load again.
  function load() {
    setState('loading');
    setAttempt((n) => n + 1);
  }

  async function open(mail) {
    setSelectedId(mail.id);
    if (!mail.unread) return;
    // Show it as read at once; the server keeps the record for everybody.
    setMails((rows) => rows.map((row) => (row.id === mail.id ? { ...row, unread: false } : row)));
    try {
      await markWarehouseMailRead(mail.id);
    } catch {
      // Not marking it read is harmless: it is simply still unread next time.
    }
  }

  if (state === 'loading') return <Loading inline />;
  if (state === 'error') return <ConnectionError inline onRetry={load} />;

  const selected = mails.find((mail) => mail.id === selectedId) ?? null;
  const unreadCount = mails.filter((mail) => mail.unread).length;
  const address = mails[0]?.to_address ?? DEFAULT_ADDRESS;

  return (
    <>
      <header className={styles.head}>
        <h1 className={styles.title}>
          {d('title')}
          {unreadCount > 0 && <> <StatusBadge tone="attention">{d('unread', { count: unreadCount })}</StatusBadge></>}
        </h1>
      </header>
      <Banner tone="info">{d('subtitle', { address })}</Banner>

      {mails.length === 0 ? (
        <Empty>{d('none')}</Empty>
      ) : (
        <div className={mailStyles.layout}>
          <ul className={mailStyles.list} aria-label={d('list')}>
            {mails.map((mail) => (
              <li key={mail.id}>
                <button
                  type="button"
                  className={[
                    mailStyles.item,
                    mail.unread ? mailStyles.unread : '',
                    mail.id === selectedId ? mailStyles.selected : '',
                  ].join(' ')}
                  aria-label={d('openMail', { subject: mail.subject })}
                  aria-current={mail.id === selectedId ? 'true' : undefined}
                  onClick={() => open(mail)}
                >
                  <span className={mailStyles.subject}>{mail.subject}</span>
                  <span className={mailStyles.when}>
                    {formatDateTime(mail.created_at)}
                    {mail.status === 'failed' && <> · {d('failed')}</>}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          <article className={mailStyles.reader} aria-live="polite">
            {selected ? (
              <>
                <h2 className={mailStyles.readerTitle}>{selected.subject}</h2>
                <p className={mailStyles.meta}>
                  {d('from')}: {formatDateTime(selected.created_at)} · {d('to')}: {selected.to_address} ·{' '}
                  <StatusBadge tone={selected.status === 'failed' ? 'attention' : 'done'}>
                    {selected.status === 'failed' ? d('failed') : d('sent')}
                  </StatusBadge>
                  {selected.prealert_reference && <> · {d('prealert', { reference: selected.prealert_reference })}</>}
                </p>
                {selected.status === 'failed' && (
                  <Banner tone="error">{d('failedNote', { error: selected.error || '?' })}</Banner>
                )}
                <pre className={mailStyles.body}>{selected.body}</pre>
              </>
            ) : (
              <p>{d('pick')}</p>
            )}
          </article>
        </div>
      )}
    </>
  );
}
