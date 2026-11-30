// src/pages/Dashboard/offer/ValidityCalendar.jsx
//
// The days an offer's price is valid: the first day (today for a draft, the
// day it was sent otherwise) and the last, large, with a calendar of the weeks
// between them underneath. It shows the dates; it does not set them - the
// server decides the end day (32 days, backend offers/models.py).

import { useLanguage } from '../../../i18n/useLanguage';
import { usePageText } from '../usePageText';
import { addDays, weeksBetween } from './calendarDays';
import styles from './ValidityCalendar.module.css';

const DAY = 24 * 60 * 60 * 1000;

/** The same calendar day, whatever the time of day. */
const dayOnly = (date) => addDays(date, 0);

/**
 * @param {object} props
 * @param {Date} props.from  the first day the price is valid
 * @param {Date} props.to    the last day it is valid
 */
export default function ValidityCalendar({ from, to }) {
  const d = usePageText('offers');
  const { language } = useLanguage();
  // Browsers have no Papiamentu dates; Dutch is the site's default.
  const locale = language === 'en' ? 'en-GB' : 'nl-NL';

  const first = dayOnly(from);
  const last = dayOnly(to);
  const today = dayOnly(new Date());
  // Rounded: a day on which the clocks change is not exactly 24 hours.
  const days = Math.round((last - first) / DAY);

  const format = (options) => new Intl.DateTimeFormat(locale, options);
  const long = format({ day: 'numeric', month: 'long', year: 'numeric' });
  const monthYear = format({ month: 'long', year: 'numeric' });
  const shortMonth = format({ month: 'short' });
  const weekday = format({ weekday: 'short' });
  // 5 January 2026 was a Monday.
  const weekdays = Array.from({ length: 7 }, (_, i) => weekday.format(new Date(2026, 0, 5 + i)));
  const weeks = weeksBetween(first, last);

  /** Where a day sits: 'first', 'last', 'valid' (between) or '' (outside). */
  function placeOf(day) {
    if (day.getTime() === first.getTime()) return 'first';
    if (day.getTime() === last.getTime()) return 'last';
    return day > first && day < last ? 'valid' : '';
  }

  /** One of the two large dates at the top. */
  const edge = (label, date, kind) => (
    <p className={styles.edge} data-kind={kind}>
      <span className={styles.edgeLabel}>{label}</span>
      <span className={styles.edgeDay} aria-hidden="true">
        {date.getDate()}
      </span>
      <span className={styles.edgeMonth} aria-hidden="true">
        {monthYear.format(date)}
      </span>
      {/* The whole date in one piece for screen readers. */}
      <span className={styles.srOnly}>{long.format(date)}</span>
    </p>
  );

  return (
    <div className={styles.calendar}>
      <div className={styles.summary}>
        <p className={styles.heading}>{d('calendarTitle')}</p>
        <span className={styles.count}>{d('calendarDays', { days })}</span>
        <div className={styles.edges}>
          {edge(d('calendarFrom'), first, 'first')}
          <span className={styles.arrow} aria-hidden="true">
            →
          </span>
          {edge(d('calendarUntil'), last, 'last')}
        </div>
      </div>

      <table className={styles.grid} aria-label={d('calendarTitle')}>
        <thead>
          <tr>
            {weekdays.map((name) => (
              <th key={name} scope="col">
                {name.slice(0, 2)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0].getTime()}>
              {week.map((day, column) => {
                const isToday = day.getTime() === today.getTime();
                // The month is named where it starts, and on the first row.
                const namesMonth = day.getDate() === 1 || (week === weeks[0] && column === 0);
                return (
                  <td
                    key={day.getTime()}
                    aria-label={long.format(day)}
                    aria-current={isToday ? 'date' : undefined}
                    data-place={placeOf(day) || undefined}
                    data-today={isToday || undefined}
                  >
                    <span className={styles.day}>
                      {namesMonth && <small>{shortMonth.format(day)}</small>}
                      {day.getDate()}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
