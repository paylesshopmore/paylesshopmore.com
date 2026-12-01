// src/pages/Dashboard/offer/calendarDays.js
//
// The date arithmetic behind ValidityCalendar.jsx. Every date is a local
// calendar day (midnight), so summer time cannot move one.

/** `count` days after `date`. */
export function addDays(date, count) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);
}

/** A date as 'YYYY-MM-DD', the value <input type="date"> and the API use. */
export function isoDay(date) {
  const two = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The weeks, Monday first, from the one holding `from` to the one holding `to`. */
export function weeksBetween(from, to) {
  // getDay() counts from Sunday; the calendar starts on Monday.
  const monday = addDays(from, -((from.getDay() + 6) % 7));
  const weeks = [];
  for (let start = monday; start <= to; start = addDays(start, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, day) => addDays(start, day)));
  }
  return weeks;
}
