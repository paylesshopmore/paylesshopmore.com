// src/pages/Dashboard/NotificationSettings.jsx
//
// "Notifications": which internal admin alerts are also e-mailed. Every one of
// them goes to ONE shared inbox (shown, not editable); this page only switches
// the e-mail for each alert on or off. Saved the moment a switch is flipped and
// shared by all admins. The dashboard side of every alert is unaffected: an
// intake still shows in Warehouse submissions whether its e-mail is on or off.
//
// Account e-mails (password reset, sign-in codes) and customer e-mails
// (invoices, bookings) are not listed: they are never routed to the inbox.
//
// CONNECTED PAGES  (the whole map: docs/WEBSITE-MAP.md)
//   Address:      /dashboard/notifications
//   Who can open: admins
//   Linked from:  the dashboard sidebar
//   Backend:      api/staff.js (backend staff/notification_settings.py)

import { useEffect, useState } from 'react';
import { getNotificationSettings, saveNotificationSettings } from '../../api/staff';
import { useAuth } from '../../auth/useAuth';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import Loading from '../../components/Loading/Loading';
import { Banner } from './ui';
import styles from './Dashboard.module.css';
import { usePageText } from './usePageText';

export default function NotificationSettings() {
  const { user } = useAuth();
  const d = usePageText('notifications');
  const c = usePageText('common');
  const isAdmin = Boolean(user?.isAdmin);

  const [state, setState] = useState('loading');
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    // The server refuses anyone but an admin, so do not even ask.
    if (!isAdmin) return undefined;
    let live = true;
    getNotificationSettings()
      .then((settings) => {
        if (!live) return;
        setData(settings);
        setState('ready');
      })
      .catch(() => {
        if (live) setState('error');
      });
    return () => {
      live = false;
    };
  }, [attempt, isAdmin]);

  const header = (
    <header className={styles.head}>
      <h1 className={styles.title}>{d('title')}</h1>
      <p className={styles.subtitle}>{d('subtitle')}</p>
    </header>
  );

  if (!isAdmin) {
    return (
      <>
        {header}
        <Banner tone="info">{d('onlyAdmin')}</Banner>
      </>
    );
  }
  if (state === 'loading') return <Loading inline />;
  if (state === 'error') {
    return (
      <ConnectionError
        inline
        onRetry={() => {
          setState('loading');
          setAttempt((n) => n + 1);
        }}
      />
    );
  }

  async function toggle(alert, next) {
    setBusy(true);
    setMessage(null);
    try {
      setData(await saveNotificationSettings({ [alert.key]: next }));
      setMessage({
        tone: 'success',
        text: d('saved', { name: d(alert.key), state: next ? d('stateOn') : d('stateOff') }),
      });
    } catch {
      setMessage({ tone: 'error', text: d('saveFailed') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {header}
      <Banner tone={message?.tone}>{message?.text}</Banner>

      <section className={styles.accessCard}>
        <h2 className={styles.accessTitle}>{d('recipientTitle')}</h2>
        <p className={styles.accessDescription}>{d('recipientAbout')}</p>
        <p>
          <strong data-testid="alert-recipient">{data.recipient}</strong>
        </p>
      </section>

      <section className={styles.accessCard}>
        <ul className={styles.accessList}>
          {data.alerts.map((alert) => {
            const id = `notification-${alert.key}`;
            return (
              <li key={alert.key} className={styles.accessRow}>
                <label htmlFor={id} className={styles.accessText}>
                  <span className={styles.accessTitle}>{d(alert.key)}</span>
                  <span className={styles.accessDescription}>{d(`${alert.key}About`)}</span>
                </label>
                <span className={styles.switch}>
                  <input
                    id={id}
                    type="checkbox"
                    role="switch"
                    checked={alert.email}
                    disabled={busy}
                    onChange={(event) => toggle(alert, event.target.checked)}
                  />
                  <span className={styles.switchTrack} aria-hidden="true" />
                </span>
                <span className={alert.email ? styles.accessOn : styles.accessOff}>
                  {busy ? c('saving') : alert.email ? d('on') : d('off')}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
