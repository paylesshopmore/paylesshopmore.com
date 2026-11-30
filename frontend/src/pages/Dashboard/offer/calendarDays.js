// src/pages/Dashboard/offer/calendarDays.js
//
// The date arithmetic behind ValidityCalendar.jsx. Every date is a local
// calendar day (midnight), so summer time cannot move one.

/** `count` days after `date`. */
export function addDays(date, count) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);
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
