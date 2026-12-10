// src/pages/Dashboard/photoReview/CustomerPicker.jsx
//
// "Who are these photos for?" - a search box that suggests customers while
// staff type, by name or e-mail. Each suggestion shows the e-mail, the
// customer number and the town, so two customers with the same name can be
// told apart.
//
// It is an ARIA "combobox": the Up / Down keys move through the suggestions,
// Enter picks the highlighted one, Escape closes the list. Picking calls
// `onPick(customer)`; saving it is the page's job.
//
// The server only answers staff (admins and warehouse managers), needs two
// letters, returns ten customers at most, and rate-limits the lookups.

import { useEffect, useId, useState } from 'react';
import { searchPhotoCustomers } from '../../../api/warehouse';
import css from './PhotoReview.module.css';

const MIN_LETTERS = 2;
const PAUSE_MS = 250;

export default function CustomerPicker({ onPick, disabled, d }) {
  const listId = useId();
  const [text, setText] = useState('');
  // The latest answer, labelled with the search it answers. Anything typed
  // since then makes it stale, and a stale answer is simply not shown.
  const [answer, setAnswer] = useState({ term: '', rows: null });
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);

  const term = text.trim();
  const found = answer.term === term ? answer.rows : null;
  const searching = term.length >= MIN_LETTERS && found === null;

  // Ask the server a moment after typing stops. `live` makes a slow answer to
  // an older search harmless.
  useEffect(() => {
    if (term.length < MIN_LETTERS) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      searchPhotoCustomers(term)
        .then((rows) => live && setAnswer({ term, rows }))
        .catch(() => live && setAnswer({ term, rows: [] }));
    }, PAUSE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [term]);

  function pick(customer) {
    setOpen(false);
    setText('');
    onPick(customer);
  }

  function onKeyDown(event) {
    const count = found?.length ?? 0;
    if (event.key === 'ArrowDown' && count) {
      event.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % count);
    } else if (event.key === 'ArrowUp' && count) {
      event.preventDefault();
      setActive((i) => (i <= 0 ? count - 1 : i - 1));
    } else if (event.key === 'Enter' && open && active >= 0 && found?.[active]) {
      event.preventDefault();
      pick(found[active]);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
    }
  }

  const showList = open && term.length >= MIN_LETTERS;

  return (
    <div className={css.picker}>
      <input
        type="text"
        role="combobox"
        aria-label={d('customerSearchLabel')}
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        className={css.pickerInput}
        value={text}
        disabled={disabled}
        autoComplete="off"
        placeholder={d('customerSearchPlaceholder')}
        onChange={(event) => {
          setText(event.target.value);
          setActive(-1);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      <ul id={listId} role="listbox" aria-label={d('customerSearchLabel')} className={css.pickerList} hidden={!showList}>
        {searching && <li className={css.pickerNote}>{d('customerSearching')}</li>}
        {!searching && found?.length === 0 && <li className={css.pickerNote}>{d('noCustomers')}</li>}
        {found?.map((customer, index) => (
          <li
            key={customer.id}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === active}
            className={`${css.pickerOption} ${index === active ? css.pickerActive : ''}`}
            // mousedown, not click: it must win against the input losing focus.
            onMouseDown={(event) => {
              event.preventDefault();
              pick(customer);
            }}
          >
            <span className={css.pickerName}>{customer.name}</span>
            <span className={css.pickerMeta}>
              {[customer.email, customer.code, customer.city].filter(Boolean).join(' · ')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
