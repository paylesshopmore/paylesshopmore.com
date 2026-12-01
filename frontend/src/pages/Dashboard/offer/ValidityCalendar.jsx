// src/pages/Dashboard/offer/ValidityCalendar.jsx
//
// The days an offer's price is valid: the first and the last, large, with a
// calendar of the weeks between them. A switch, remembered in this browser,
// turns the two date boxes on or off. Off only hides them; picked days stay
// as they are.
//
// On a draft both days can be changed: type them in the two boxes, or choose
// "First day" or "Last day" and click a day in the calendar. Without a choice
// the price counts from the day it is sent, for the standard number of days
// (30, backend offers/models.py). The server checks the days again.

import { useState } from 'react';
import { useLanguage } from '../../../i18n/useLanguage';
import { usePageText } from '../usePageText';
import { addDays, isoDay, weeksBetween } from './calendarDays';
import styles from './ValidityCalendar.module.css';

const DAY = 24 * 60 * 60 * 1000;

/** The furthest day from today the server accepts (offers/models.py). */
export const MAX_DAYS = 365;

// While editing, this many days after the last one are on screen to click.
const ROOM_AFTER = 21;

// Where the switch is remembered.
const BOXES_KEY = 'plsm.offer.dateBoxes';

/**
 * An on/off setting remembered in this browser: on until somebody turns it
 * off. Returns [on, toggle].
 */
function useRememberedSwitch(key) {
  const [on, setOn] = useState(() => {
    try {
      return window.localStorage.getItem(key) !== 'off';
    } catch {
      return true;
    }
  });

  function toggle() {
    setOn(!on);
    try {
      window.localStorage.setItem(key, on ? 'off' : 'on');
    } catch {
      // Then it is on again next visit. Harmless.
    }
  }

  return [on, toggle];
}

/** An on/off switch with its name beside it. */
function Switch({ on, onToggle, children }) {
  return (
    <button type="button" role="switch" aria-checked={on} className={styles.switch} onClick={onToggle}>
      <span className={styles.track} aria-hidden="true">
        <span className={styles.thumb} />
      </span>
      {children}
    </button>
  );
}

/**
 * One of the two date boxes. A day is passed on only once it is a whole one
 * that may be picked: while a year is being typed the box holds days such as
 * 0002-01-01, which must not reach the calendar. An emptied box means "no
 * choice"; anything else left unfinished goes back when the box is left.
 */
function DateBox({ label, value, min, max, onPick }) {
  // What is in the box while it is typed; starts over when the day changes.
  const [draft, setDraft] = useState({ of: value, text: value });
  const text = draft.of === value ? draft.text : value;

  return (
    <label className={styles.editorField}>
      <span>{label}</span>
      <input
        type="date"
        value={text}
        min={min}
        max={max}
        onChange={(event) => {
          const typed = event.target.value;
          setDraft({ of: value, text: typed });
          if (typed.length === 10 && typed >= min && typed <= max) onPick(typed);
        }}
        onBlur={() => {
          if (text === '') onPick(null);
          setDraft({ of: value, text: value });
        }}
      />
    </label>
  );
}

/** The same calendar day, whatever the time of day. */
const dayOnly = (date) => addDays(date, 0);

/**
 * @param {object} props
 * @param {Date} props.from  the first day the price is valid
 * @param {Date} props.to    the last day it is valid
 * @param {(changes: {valid_from?: string|null, valid_until?: string|null}) => void}
 *   [props.onChange]  makes both days editable; days are 'YYYY-MM-DD', null
 *   means "no choice"
 * @param {boolean} [props.chosen]   a day was picked by hand
 * @param {number} [props.standardDays]  the standard length, for the button
 */
export default function ValidityCalendar({ from, to, onChange, chosen = false, standardDays }) {
  const d = usePageText('offers');
  const { language } = useLanguage();
  // Browsers have no Papiamentu dates; Dutch is the site's default.
  const locale = language === 'en' ? 'en-GB' : 'nl-NL';
  const [boxesShown, toggleBoxes] = useRememberedSwitch(BOXES_KEY);
  // Which day a click in the calendar changes.
  const [target, setTarget] = useState('last');

  const first = dayOnly(from);
  const last = dayOnly(to);
  const today = dayOnly(new Date());
  const latest = addDays(today, MAX_DAYS);
  // Rounded: a day on which the clocks change is not exactly 24 hours.
  const days = Math.round((last - first) / DAY);

  const format = (options) => new Intl.DateTimeFormat(locale, options);
  const long = format({ day: 'numeric', month: 'long', year: 'numeric' });
  const monthYear = format({ month: 'long', year: 'numeric' });
  const shortMonth = format({ month: 'short' });
  const weekday = format({ weekday: 'short' });
  // 5 January 2026 was a Monday.
  const weekdays = Array.from({ length: 7 }, (_, i) => weekday.format(new Date(2026, 0, 5 + i)));
  // Choosing a first day needs the days from today; otherwise it starts at the
  // first day.
  const start = onChange && target === 'first' ? today : first;
  const wanted = onChange ? addDays(last, ROOM_AFTER) : last;
  // Never more than a year and a bit of weeks, whatever the days say.
  const furthest = addDays(start, MAX_DAYS + ROOM_AFTER);
  const weeks = weeksBetween(start, wanted < furthest ? wanted : furthest);

  /** Where a day sits: 'first', 'last', 'valid' (between) or '' (outside). */
  function placeOf(day) {
    if (day.getTime() === last.getTime()) return 'last';
    if (day.getTime() === first.getTime()) return 'first';
    return day > first && day < last ? 'valid' : '';
  }

  /** A first day after the last one drops the picked last day. */
  function chooseFirst(iso) {
    const later = iso && iso > isoDay(last);
    onChange({ valid_from: iso, ...(later ? { valid_until: null } : {}) });
  }

  const pick = (iso) =>
    target === 'first' ? chooseFirst(iso) : onChange({ valid_until: iso });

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

        {onChange && (
          <div className={styles.editor}>
            {/* On or off: the "First day" and "Last day" boxes. */}
            <Switch on={boxesShown} onToggle={toggleBoxes}>
              {d('calendarBoxes')}
            </Switch>
            {boxesShown && (
              <>
                <div className={styles.boxes}>
                  <DateBox
                    label={d('calendarFirstDay')}
                    value={isoDay(first)}
                    min={isoDay(today)}
                    max={isoDay(latest)}
                    onPick={chooseFirst}
                  />
                  <DateBox
                    label={d('calendarLastDay')}
                    value={isoDay(last)}
                    min={isoDay(first)}
                    max={isoDay(latest)}
                    onPick={(iso) => onChange({ valid_until: iso })}
                  />
                </div>
                {chosen && (
                  <button
                    type="button"
                    className={styles.reset}
                    onClick={() => onChange({ valid_from: null, valid_until: null })}
                  >
                    {d('calendarReset', { days: standardDays })}
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>

      <div className={styles.month}>
        {onChange && (
          <div className={styles.targets} role="group" aria-label={d('calendarHint')}>
            <span aria-hidden="true">{d('calendarHint')}</span>
            {['first', 'last'].map((which) => (
              <button
                key={which}
                type="button"
                className={styles.target}
                aria-pressed={target === which}
                onClick={() => setTarget(which)}
              >
                {d(which === 'first' ? 'calendarFirstDay' : 'calendarLastDay')}
              </button>
            ))}
          </div>
        )}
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
                  const namesMonth =
                    day.getDate() === 1 || (week === weeks[0] && column === 0);
                  const content = (
                    <>
                      {namesMonth && <small>{shortMonth.format(day)}</small>}
                      {day.getDate()}
                    </>
                  );
                  const earliest = target === 'first' ? today : first;
                  const pickable = onChange && day >= earliest && day <= latest;
                  return (
                    <td
                      key={day.getTime()}
                      aria-label={long.format(day)}
                      aria-current={isToday ? 'date' : undefined}
                      data-place={placeOf(day) || undefined}
                      data-today={isToday || undefined}
                    >
                      {pickable ? (
                        <button
                          type="button"
                          className={styles.day}
                          aria-label={d(
                            target === 'first' ? 'calendarPickFirst' : 'calendarPick',
                            { date: long.format(day) },
                          )}
                          onClick={() => pick(isoDay(day))}
                        >
                          {content}
                        </button>
                      ) : (
                        <span className={styles.day}>{content}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
