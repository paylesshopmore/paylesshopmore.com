// src/pages/Profile/MyRequests.jsx
//
// "My requests": the customer's quote requests as a conversation - what they
// asked on the right, our answers and offers on the left, oldest first. One
// request is open at a time, the newest to begin with.
//
// Which requests and answers there are is decided by the server (backend
// enquiries/customer_views.py). The profile page leaves the card out when
// there is none, and asks again every minute, so an answer appears by itself.

import { useState } from 'react';
import { ChevronRightIcon } from '../../components/Icons/icons';
import { fill } from '../../i18n/fill';
import { useLanguage } from '../../i18n/useLanguage';
import styles from './Profile.module.css';
import thread from './MyRequests.module.css';
import { intlLanguage } from '../../i18n/dateLocale';

/** '2026-12-31' as a local date (new Date() would read it as UTC midnight). */
function localDay(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/** Our answers and offers for one request, oldest first. */
function answersOf(item) {
  return [
    ...item.replies.map((reply) => ({ key: `reply-${reply.id}`, at: reply.sentAt, reply })),
    ...item.offers.map((offer) => ({ key: `offer-${offer.id}`, at: offer.sentAt, offer })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));
}

/** The word on the request's bar: where it stands. */
function standing(item) {
  if (item.status === 'accepted' || item.status === 'declined') return item.status;
  const answered = item.status === 'quoted' || item.replies.length > 0 || item.offers.length > 0;
  return answered ? 'answered' : 'waiting';
}

/**
 * @param {object} props
 * @param {object[]} props.requests   from listMyRequests(), newest first
 * @param {boolean} props.failed      the list could not be loaded
 * @param {() => void} props.onRetry
 * @param {React.ReactNode} props.icon  the heading's icon
 */
export default function MyRequests({ requests, failed, onRetry, icon }) {
  const { t, language } = useLanguage();
  const r = (key, values) => fill(t(`profile.requests.${key}`), values);
  // The id that is open; null: all closed; undefined: not chosen yet.
  const [chosen, setChosen] = useState(undefined);
  const openId = chosen === undefined ? requests[0]?.id : chosen;

  const day = new Intl.DateTimeFormat(intlLanguage(language), { day: 'numeric', month: 'short', year: 'numeric' });
  const moment = new Intl.DateTimeFormat(intlLanguage(language), {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  const money = new Intl.NumberFormat(language, { style: 'currency', currency: 'EUR' });

  /** One of our messages, with who and when above it. */
  const ours = (key, name, at, children) => (
    <li key={key} className={thread.ours}>
      <span className={thread.avatar} aria-hidden="true">
        PL
      </span>
      <div className={thread.body}>
        <p className={thread.meta}>
          <strong>{name ? `${name} · ${r('company')}` : r('company')}</strong>
          <span>{moment.format(new Date(at))}</span>
        </p>
        {children}
      </div>
    </li>
  );

  return (
    <section className={styles.card} id="requests">
      <h2 className={styles.cardTitle}>
        {icon}
        {t('profile.sections.requests')}
      </h2>

      <p className={styles.cardIntro}>{r('intro')}</p>

      {failed ? (
        <p className={styles.failure} role="alert">
          {r('failed')}{' '}
          <button type="button" className={styles.linkButton} onClick={onRetry}>
            {t('profile.invoices.retry')}
          </button>
        </p>
      ) : (
        <ul className={thread.requests}>
          {requests.map((item) => {
            const open = item.id === openId;
            const answers = answersOf(item);
            const state = standing(item);

            return (
              <li key={item.id} className={thread.request}>
                <button
                  type="button"
                  className={thread.bar}
                  aria-expanded={open}
                  onClick={() => setChosen(open ? null : item.id)}
                >
                  <span className={thread.barText}>
                    <span className={thread.barTitle}>
                      {r('asked', { destination: item.destination })}
                    </span>
                    <span className={thread.barDate}>{day.format(new Date(item.createdAt))}</span>
                  </span>
                  <span className={thread.state} data-state={state}>
                    {r(`state.${state}`)}
                  </span>
                  <ChevronRightIcon size={20} className={thread.chevron} />
                </button>

                {open && (
                  <ol className={thread.thread}>
                    <li className={thread.theirs}>
                      <div className={thread.body}>
                        <p className={thread.meta}>
                          <strong>{r('you')}</strong>
                          <span>{moment.format(new Date(item.createdAt))}</span>
                        </p>
                        <p className={thread.bubble}>{item.message || r('noMessage')}</p>
                      </div>
                    </li>

                    {answers.map(({ key, at, reply, offer }) =>
                      reply
                        ? ours(
                            key,
                            reply.authorName,
                            at,
                            <p className={thread.bubble}>{reply.body}</p>,
                          )
                        : ours(
                            key,
                            '',
                            at,
                            <div className={thread.offer}>
                              <p className={thread.offerTitle}>
                                {r('offer', { number: offer.number })}
                                <strong>{money.format(Number(offer.totalEur))}</strong>
                              </p>
                              <p className={thread.offerMeta}>
                                {fill(t('profile.offers.validUntil'), {
                                  date: day.format(localDay(offer.validUntil)),
                                })}
                                {offer.state === 'expired' &&
                                  ` · ${t('profile.offers.state.expired')}`}
                              </p>
                              <p className={thread.offerActions}>
                                <a
                                  className={styles.invoiceDownload}
                                  href={offer.viewUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label={`${t('profile.invoices.view')} ${offer.number}`}
                                >
                                  {t('profile.invoices.view')}
                                </a>
                                <a
                                  className={styles.invoiceDownload}
                                  href={offer.downloadUrl}
                                  download
                                  aria-label={`${t('profile.invoices.download')} ${offer.number}`}
                                >
                                  {t('profile.invoices.download')}
                                </a>
                              </p>
                            </div>,
                          ),
                    )}

                    {answers.length === 0 && <li className={thread.waiting}>{r('waiting')}</li>}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
