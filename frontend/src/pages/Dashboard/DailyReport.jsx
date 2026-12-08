// src/pages/Dashboard/DailyReport.jsx
//
// CONNECTED PAGES  (the whole map: docs/WEBSITE-MAP.md)
//   Address:      on /dashboard (Overview), and on its own at /dashboard/daily-report
//   Who can open: office staff and warehouse managers (the server decides what each sees)
//   Links to:     the record behind every row: intake, invoices, messages,
//                 bookings, courier tracking, warehouse packages
//   Backend:      api/dailyReport.js (backend dailyreport/)
//
// The saved morning report: a written summary, six counts, and under each
// count the records it is about. Nothing is changed from here: every row
// opens the page where the work is done.

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getDailyReport } from '../../api/dailyReport';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import Loading from '../../components/Loading/Loading';
import { useLanguage } from '../../i18n/useLanguage';
import { Banner } from './ui';
import styles from './Dashboard.module.css';
import { usePageText } from './usePageText';

const SECTIONS = ['received', 'invoices', 'messages', 'unassigned', 'delayed', 'bookings'];
const LOCALES = { nl: 'nl-NL', en: 'en-GB', pap: 'nl-CW' };

/** Dates and times as the Netherlands reads them, in the chosen language. */
function useFormats() {
  const { language } = useLanguage();
  const locale = LOCALES[language] ?? 'nl-NL';
  const format = (value, options) => new Intl.DateTimeFormat(locale, options).format(new Date(value));
  return {
    // A plain "YYYY-MM-DD" is a day, not a moment: never shifted by a time zone.
    day: (value) => (value ? format(value.slice(0, 10), { dateStyle: 'medium', timeZone: 'UTC' }) : ''),
    moment: (value) =>
      value.length > 10
        ? format(value, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Amsterdam' })
        : format(value, { dateStyle: 'medium', timeZone: 'UTC' }),
  };
}

function Row({ to, title, notes, aside }) {
  return (
    <li>
      <Link to={to} className={styles.panelRow}>
        <span>
          <strong>{title.filter(Boolean).join(' · ')}</strong>
          {notes.filter(Boolean).map((note) => (
            <span key={note} className={styles.reportNote}>
              {note}
            </span>
          ))}
        </span>
        {aside && <span className={styles.panelValue}>{aside}</span>}
      </Link>
    </li>
  );
}

/** One list, with a heading when the section has more than one. */
function List({ heading, rows, total, children }) {
  const r = usePageText('dailyReport');
  return (
    <>
      {heading && <h4 className={styles.summaryHeading}>{heading}</h4>}
      {rows.length === 0 ? (
        <p className={styles.feedMeta}>{r('none')}</p>
      ) : (
        <ul className={styles.panelList}>{rows.map(children)}</ul>
      )}
      {total > rows.length && <p className={styles.feedMeta}>{r('showing', { shown: rows.length, count: total })}</p>}
    </>
  );
}

function ReceivedRows({ section }) {
  const r = usePageText('dailyReport');
  const f = useFormats();
  return (
    <List rows={section.rows} total={section.count}>
      {(row) => (
        <Row
          key={`${row.sheet_id}-${row.package_id}`}
          to={row.sheet_id ? `/warehouse/intake?sheet=${row.sheet_id}` : `/warehouse/packages/${row.package_id}`}
          title={[row.number && r('intake', { number: row.number }), row.reference, row.customer]}
          notes={[r('receivedAt', { date: f.moment(row.received_at) }), !row.sheet_id && r('noSheet')]}
        />
      )}
    </List>
  );
}

function InvoiceRows({ section }) {
  const r = usePageText('dailyReport');
  const f = useFormats();
  const row = (invoice) => (
    <Row
      key={invoice.invoice_id}
      to={`/dashboard/invoices?status=${invoice.status}&search=${encodeURIComponent(invoice.reference)}`}
      title={[invoice.number, invoice.reference, invoice.customer]}
      notes={[invoice.status === 'sent' && r('sentOn', { date: f.moment(invoice.since) })]}
    />
  );
  const groups = Object.entries(section.by_status).filter(([, count]) => count > 0);
  return (
    <>
      {groups.length === 0 && <p className={styles.feedMeta}>{r('none')}</p>}
      {groups.map(([status, count]) => (
        <List
          key={status}
          heading={`${r(`invoiceStatus.${status}`)} (${count})`}
          rows={section.rows.filter((item) => item.status === status)}
          total={count}
        >
          {row}
        </List>
      ))}
      <List
        heading={r('overdueHeading', { count: section.overdue_count, days: section.payment_days })}
        rows={section.overdue}
        total={section.overdue_count}
      >
        {row}
      </List>
    </>
  );
}

function MessageRows({ section }) {
  const r = usePageText('dailyReport');
  const waited = (hours) =>
    hours >= 48 ? r('days', { count: Math.floor(hours / 24) }) : r('hours', { count: hours });
  return (
    <List rows={section.rows} total={section.count}>
      {(row) => (
        <Row
          key={row.message_id}
          to={`/dashboard/messages?handled=false&search=${encodeURIComponent(row.email)}`}
          title={[row.customer, row.subject, row.ticket]}
          notes={[row.send_failed && r('sendFailed')]}
          aside={r('waiting', { time: waited(row.waited_hours) })}
        />
      )}
    </List>
  );
}

function UnassignedRows({ section }) {
  const r = usePageText('dailyReport');
  const wc = usePageText('warehouseChecks');
  const f = useFormats();
  return (
    <List rows={section.rows} total={section.count}>
      {(row) => (
        <Row
          key={row.sheet_id}
          to={`/warehouse/assign/${row.sheet_id}`}
          title={[row.number && r('intake', { number: row.number }), row.reference]}
          notes={[
            row.received_on && r('receivedAt', { date: f.day(row.received_on) }),
            row.suggestion
              ? r(row.suggestion.strong ? 'suggested' : 'suggestedWeak', {
                  name: row.suggestion.customer,
                  why: row.suggestion.reasons
                    .map((reason) => wc(`why.${reason.code}`, { value: reason.value }))
                    .join('; '),
                })
              : r('noSuggestion'),
          ]}
        />
      )}
    </List>
  );
}

function DelayedRows({ section }) {
  const r = usePageText('dailyReport');
  const f = useFormats();
  const row = (item) => (
    <Row
      key={`${item.direction}-${item.package_id ?? item.tracking_number}`}
      to={
        item.package_id
          ? `/warehouse/packages/${item.package_id}`
          : `/dashboard/courier-tracking?search=${encodeURIComponent(item.tracking_number)}`
      }
      title={[item.reference, item.tracking_number, item.customer]}
      notes={[
        r(`direction.${item.direction}`),
        r(`delayReason.${item.reason}`),
        item.expected && r('expected', { date: f.day(item.expected) }),
      ]}
    />
  );
  return (
    <>
      <List heading={`${r('delayedHeading')} (${section.count})`} rows={section.rows} total={section.count}>
        {row}
      </List>
      <List heading={`${r('checkHeading')} (${section.check_count})`} rows={section.check} total={section.check_count}>
        {row}
      </List>
    </>
  );
}

function BookingRows({ section }) {
  const r = usePageText('dailyReport');
  const wc = usePageText('warehouseChecks');
  const why = (reason) => {
    if (reason.code === 'measurements_missing') {
      return r('bookingReason.measurements_missing', {
        fields: reason.fields.map((name) => wc(`field.${name}`)).join(', '),
      });
    }
    return r(`bookingReason.${reason.code}`);
  };
  return (
    <List rows={section.rows} total={section.count}>
      {(row) => (
        <Row
          key={row.booking_id}
          to={`/dashboard/bookings?booking=${row.booking_id}&search=${encodeURIComponent(row.email)}`}
          title={[row.reference || r('booking', { number: row.booking_id }), row.customer]}
          notes={row.reasons.map(why)}
        />
      )}
    </List>
  );
}

const ROWS = {
  received: ReceivedRows,
  invoices: InvoiceRows,
  messages: MessageRows,
  unassigned: UnassignedRows,
  delayed: DelayedRows,
  bookings: BookingRows,
};

/** The short line under a card's count. */
function cardNote(name, section, r, f) {
  if (name === 'received') return f.day(section.date);
  if (name === 'invoices') return r('overdueCount', { count: section.overdue_count });
  if (name === 'delayed') return r('checkCount', { count: section.check_count });
  if (name === 'messages') return r('over24', { count: section.over_24_hours });
  return r('open');
}

export default function DailyReport() {
  const r = usePageText('dailyReport');
  const f = useFormats();
  const [date, setDate] = useState('');
  const [open, setOpen] = useState(null);
  // The answer, labelled with the date it was asked for.
  const [answer, setAnswer] = useState({ date: null, data: null, failed: false });

  const load = useCallback(
    () =>
      getDailyReport(date || undefined)?.then(
        (data) => setAnswer({ date, data, failed: false }),
        () => setAnswer({ date, data: null, failed: true }),
      ),
    [date],
  );

  useEffect(() => {
    load();
  }, [load]);

  const current = answer.date === date;
  const data = current ? answer.data : null;
  const report = data?.report;
  const Rows = open && ROWS[open];

  return (
    <section className={`${styles.panel} ${styles.section}`} aria-labelledby="daily-report">
      <div className={styles.panelHead}>
        <h2 id="daily-report" className={styles.panelTitle}>
          {r('title')}
        </h2>
        {answer.data?.dates?.length > 0 && (
          <label className={styles.rangePicker}>
            <span className={styles.srOnly}>{r('pickDate')}</span>
            <select
              className={styles.rangeSelect}
              value={date || answer.data.dates[0]}
              onChange={(event) => setDate(event.target.value)}
            >
              {answer.data.dates.map((value) => (
                <option key={value} value={value}>
                  {f.day(value)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {!current && <Loading inline />}
      {current && answer.failed && <ConnectionError inline onRetry={load} />}
      {data && !report && <p className={styles.feedMeta}>{r('noReport', { time: data.run_time })}</p>}
      {data && (
        <p className={styles.feedMeta}>
          {r('lastGenerated', { time: data.last_generated ? f.moment(data.last_generated) : r('never') })}
        </p>
      )}
      {data?.missed && <Banner tone="error">{r('missed', { time: data.run_time })}</Banner>}

      {report && (
        <>
          <p className={styles.feedMeta}>{r('made', { date: f.day(report.date), time: f.moment(report.generated_at) })}</p>

          {report.summary.status === 'ok' && (
            <div className={styles.summaryStart}>
              <p>{report.summary.text}</p>
              {report.summary.priorities.length > 0 && (
                <>
                  <h3 className={styles.summaryHeading}>{r('priorities')}</h3>
                  <ol className={styles.summaryLines}>
                    {report.summary.priorities.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ol>
                </>
              )}
            </div>
          )}
          {report.summary.status === 'failed' && <Banner tone="error">{r('summaryFailed')}</Banner>}

          <div className={styles.queues}>
            {SECTIONS.filter((name) => report.sections[name]).map((name) => {
              const section = report.sections[name];
              const ok = section.available;
              return (
                <button
                  key={name}
                  type="button"
                  className={`${styles.queue} ${styles.reportCard} ${ok && section.count > 0 ? styles.queueBusy : ''}`}
                  disabled={!ok}
                  aria-expanded={open === name}
                  onClick={() => setOpen(open === name ? null : name)}
                >
                  <span className={styles.queueCount}>{ok ? section.count : '—'}</span>
                  <span className={styles.queueText}>
                    <span className={styles.queueLabel}>{r(`sections.${name}`)}</span>
                    <span className={styles.queueHint}>{ok ? cardNote(name, section, r, f) : r('unavailable')}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <p className={styles.feedMeta}>{r('asOf')}</p>

          {Rows && report.sections[open]?.available && (
            <div>
              <h3 className={styles.summaryHeading}>{r(`sections.${open}`)}</h3>
              <Rows section={report.sections[open]} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
