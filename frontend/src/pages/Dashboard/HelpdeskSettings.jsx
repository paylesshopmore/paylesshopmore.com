// src/pages/Dashboard/HelpdeskSettings.jsx
//
// The "Contact and hours" tab: the telephone number and e-mail address the
// chat shows, and when a person is there. Empty contact fields mean "use the
// company details". The AI itself is always on; hours are only about people.

import { useEffect, useState } from 'react';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import Loading from '../../components/Loading/Loading';
import { getHelpdeskSettings, saveHelpdeskSettings } from '../../api/helpdesk';
import { Banner } from './ui';
import styles from './Dashboard.module.css';
import { usePageText } from './usePageText';

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export default function HelpdeskSettings({ canEdit }) {
  const d = usePageText('helpdesk');
  const [form, setForm] = useState(null);
  const [failed, setFailed] = useState(false);
  const [newDate, setNewDate] = useState('');
  const [state, setState] = useState('idle'); // 'idle' | 'saving' | 'saved' | 'failed'
  const [reason, setReason] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getHelpdeskSettings().then(
      (loaded) => {
        if (cancelled) return;
        setForm(loaded);
        setFailed(false);
      },
      () => !cancelled && setFailed(true),
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (failed) return <ConnectionError inline onRetry={() => setAttempt((n) => n + 1)} />;
  if (!form) return <Loading inline />;

  const set = (name, value) => {
    setForm((current) => ({ ...current, [name]: value }));
    setState('idle');
  };

  // A day without a time window is closed.
  const setDay = (day, window) => {
    const hours = { ...form.weekly_hours };
    if (window) hours[day] = window;
    else delete hours[day];
    set('weekly_hours', hours);
  };

  async function submit(event) {
    event.preventDefault();
    setState('saving');
    setReason('');
    try {
      setForm(
        await saveHelpdeskSettings({
          support_phone: form.support_phone,
          support_email: form.support_email,
          timezone: form.timezone,
          weekly_hours: form.weekly_hours,
          closed_dates: form.closed_dates,
        }),
      );
      setState('saved');
    } catch (error) {
      setReason(Object.values(error?.fields ?? {}).flat().join(' '));
      setState('failed');
    }
  }

  const { availability, shown } = form;
  let now = d('noHours');
  if (availability.configured) {
    now = availability.open_now ? d('openNow', { time: availability.closes_at }) : d('closedNow');
  }

  return (
    <form className={styles.helpdeskForm} onSubmit={submit}>
      {!canEdit && <Banner>{d('readOnly')}</Banner>}
      {/* A disabled fieldset switches every control inside it off at once. */}
      <fieldset className={styles.helpdeskFieldset} disabled={!canEdit}>
        <div className={`${styles.card} ${styles.helpdeskForm}`}>
          <h2 className={styles.cardTitle}>{d('contactTitle')}</h2>
          <label className={styles.officeField}>
            <span className={styles.officeLabel}>{d('supportPhone')}</span>
            <input
              className={styles.officeInput}
              type="tel"
              maxLength={30}
              value={form.support_phone}
              onChange={(event) => set('support_phone', event.target.value)}
            />
          </label>
          <label className={styles.officeField}>
            <span className={styles.officeLabel}>{d('supportEmail')}</span>
            <input
              className={styles.officeInput}
              type="email"
              value={form.support_email}
              onChange={(event) => set('support_email', event.target.value)}
            />
          </label>
          <p className={styles.mutedCell}>{d('leaveEmpty')}</p>
          <p>{d('shownNow', { phone: shown.phone || '—', email: shown.email || '—' })}</p>
        </div>

        <div className={`${styles.card} ${styles.helpdeskForm}`}>
          <h2 className={styles.cardTitle}>{d('hoursTitle')}</h2>
          <label className={styles.officeField}>
            <span className={styles.officeLabel}>{d('timezone')}</span>
            <select
              className={styles.officeInput}
              value={form.timezone}
              onChange={(event) => set('timezone', event.target.value)}
            >
              {form.timezones.map((zone) => (
                <option key={zone.value} value={zone.value}>
                  {zone.label}
                </option>
              ))}
            </select>
          </label>

          {DAYS.map((day) => {
            const window = form.weekly_hours[day];
            const name = d(`day.${day}`);
            return (
              <div key={day} className={styles.helpdeskDay}>
                <label className={styles.helpdeskCheck}>
                  <input
                    type="checkbox"
                    checked={Boolean(window)}
                    onChange={(event) =>
                      setDay(day, event.target.checked ? { open: '09:00', close: '17:00' } : null)
                    }
                  />
                  {name}
                </label>
                {window && (
                  <>
                    <input
                      className={styles.officeInput}
                      type="time"
                      required
                      aria-label={d('opens', { day: name })}
                      value={window.open}
                      onChange={(event) => setDay(day, { ...window, open: event.target.value })}
                    />
                    <span aria-hidden="true">–</span>
                    <input
                      className={styles.officeInput}
                      type="time"
                      required
                      aria-label={d('closes', { day: name })}
                      value={window.close}
                      onChange={(event) => setDay(day, { ...window, close: event.target.value })}
                    />
                  </>
                )}
              </div>
            );
          })}

          <span className={styles.officeLabel}>{d('closedDates')}</span>
          <div className={styles.helpdeskDay}>
            <input
              className={styles.officeInput}
              type="date"
              aria-label={d('closedDates')}
              value={newDate}
              onChange={(event) => setNewDate(event.target.value)}
            />
            <button
              type="button"
              className={styles.bkAction}
              disabled={!newDate}
              onClick={() => {
                set('closed_dates', [...new Set([...form.closed_dates, newDate])].sort());
                setNewDate('');
              }}
            >
              {d('addDate')}
            </button>
          </div>
          <span className={styles.bkActions}>
            {form.closed_dates.map((date) => (
              <button
                key={date}
                type="button"
                className={styles.bkAction}
                aria-label={d('removeDate', { date })}
                onClick={() =>
                  set(
                    'closed_dates',
                    form.closed_dates.filter((other) => other !== date),
                  )
                }
              >
                {date} ×
              </button>
            ))}
          </span>
          <p className={styles.mutedCell}>{now}</p>
        </div>
      </fieldset>

      {state === 'saved' && <Banner tone="success">{d('saved')}</Banner>}
      {state === 'failed' && <Banner tone="error">{`${d('saveFailed')} ${reason}`}</Banner>}
      {canEdit && (
        <p>
          <button type="submit" className={styles.primaryButton} disabled={state === 'saving'}>
            {d(state === 'saving' ? 'saving' : 'save')}
          </button>
        </p>
      )}
    </form>
  );
}
