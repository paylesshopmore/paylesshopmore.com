// src/pages/Dashboard/offer/RequestMessages.jsx
//
// What the client wrote: the quote requests sent from the offer's e-mail
// address, newest first, shown in the builder while the price is made.
//
// "Answer this one" ties a draft to a request, so the offer appears under it
// in the client's conversation on their profile page ("My requests").

import { useEffect, useState } from 'react';
import { listQuotes } from '../../../api/staff';
import { formatDateTime } from '../format';
import { usePageText } from '../usePageText';
import styles from './OfferEditor.module.css';

// Waits for the typing to stop before asking for the messages.
const TYPING_PAUSE_MS = 400;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** The requests sent from exactly this address (the search also finds parts). */
async function requestsFrom(email) {
  const page = await listQuotes({ search: email });
  return page.results.filter((quote) => quote.email.toLowerCase() === email.toLowerCase());
}

/**
 * @param {object} props
 * @param {string} props.email          the offer's e-mail address
 * @param {number|null} props.answering the request this offer answers
 * @param {(quote: object) => void} [props.onAnswer]  shows "Answer this one"
 *   when given: only while the offer is not tied to a request yet
 */
export default function RequestMessages({ email, answering, onAnswer }) {
  const d = usePageText('offers');
  const address = email.trim();
  const valid = EMAIL.test(address);
  // The answer, with the address it is for: an older one is not shown.
  const [found, setFound] = useState({ address: '', rows: [], failed: false });

  useEffect(() => {
    if (!valid) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      requestsFrom(address).then(
        (rows) => !cancelled && setFound({ address, rows, failed: false }),
        () => !cancelled && setFound({ address, rows: [], failed: true }),
      );
    }, TYPING_PAUSE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [address, valid]);

  const current = found.address === address;

  return (
    <section className={styles.messages} aria-label={d('messagesTitle')}>
      <h3 className={styles.messagesTitle}>{d('messagesTitle')}</h3>

      {!valid && <p className={styles.messagesNote}>{d('messagesNoEmail')}</p>}
      {valid && !current && <p className={styles.messagesNote}>{d('loading')}</p>}
      {valid && current && found.failed && (
        <p className={styles.messagesNote}>{d('messagesFailed')}</p>
      )}
      {valid && current && !found.failed && found.rows.length === 0 && (
        <p className={styles.messagesNote}>{d('messagesNone')}</p>
      )}

      {valid && current && found.rows.length > 0 && (
        <ul className={styles.messageList}>
          {found.rows.map((quote) => (
            <li key={quote.id} className={styles.message} data-answering={quote.id === answering}>
              <p className={styles.messageHead}>
                <strong>{quote.full_name}</strong>
                <span>
                  {quote.destination} · {formatDateTime(quote.created_at)}
                </span>
              </p>
              <p className={styles.messageText}>{quote.message || d('messagesEmpty')}</p>
              <p className={styles.messageFoot}>
                {quote.file_url && (
                  <a href={quote.file_url} target="_blank" rel="noreferrer">
                    ↓ {quote.file_name || d('messagesFile')}
                  </a>
                )}
                {quote.id === answering && (
                  <span className={styles.messageTag}>{d('messagesAnswering')}</span>
                )}
                {onAnswer && quote.id !== answering && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-primary"
                    onClick={() => onAnswer(quote)}
                  >
                    {d('messagesAnswer')}
                  </button>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
