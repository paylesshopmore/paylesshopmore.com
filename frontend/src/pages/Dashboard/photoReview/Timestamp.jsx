// src/pages/Dashboard/photoReview/Timestamp.jsx
//
// A time in the reviewer's own time zone, short ("10 Dec 2026, 14:32"), with
// the complete timestamp (weekday, seconds, time zone) in a small tip on hover
// AND when the time is reached with the keyboard (it can take focus). The same
// full text is the accessible name, so a screen reader reads it too.

import { dateLocale } from '../../../i18n/dateLocale';
import { formatDateTime } from '../format';
import css from './PhotoReview.module.css';

export default function Timestamp({ value }) {
  if (!value) return null;
  const full = new Intl.DateTimeFormat(dateLocale(), { dateStyle: 'full', timeStyle: 'long' }).format(new Date(value));
  return (
    <time dateTime={value} tabIndex={0} className={css.time} data-full={full} aria-label={full}>
      {formatDateTime(value)}
    </time>
  );
}
