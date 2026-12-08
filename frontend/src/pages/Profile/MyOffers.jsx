// src/pages/Profile/MyOffers.jsx
//
// The "My offers" card on the profile page: each offer the office sent to this
// account, with its number, total, how long the price counts, and the PDF to
// view or download.
//
// Which offers there are is decided by the server (backend
// offers/customer_views.py). The profile page leaves the card out - and its
// link in the side navigation - when there is none.

import { fill } from '../../i18n/fill';
import { useLanguage } from '../../i18n/useLanguage';
import styles from './Profile.module.css';
import { intlLanguage } from '../../i18n/dateLocale';

/** '2026-12-31' as a local date: new Date() would read it as UTC midnight,
 *  which on the islands is still the day before. */
function localDay(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/**
 * @param {object} props
 * @param {object[]} props.offers     from listMyOffers()
 * @param {boolean} props.failed      the list could not be loaded
 * @param {() => void} props.onRetry
 * @param {React.ReactNode} props.icon  the heading's icon
 */
export default function MyOffers({ offers, failed, onRetry, icon }) {
  const { t, language } = useLanguage();
  const dateFormat = new Intl.DateTimeFormat(intlLanguage(language), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  const money = new Intl.NumberFormat(language, { style: 'currency', currency: 'EUR' });

  return (
    <section className={styles.card} id="offers">
      <h2 className={styles.cardTitle}>
        {icon}
        {t('profile.sections.offers')}
      </h2>

      <p className={styles.cardIntro}>{t('profile.offers.intro')}</p>

      {failed ? (
        <p className={styles.failure} role="alert">
          {t('profile.offers.failed')}{' '}
          <button type="button" className={styles.linkButton} onClick={onRetry}>
            {t('profile.invoices.retry')}
          </button>
        </p>
      ) : (
        // Laid out like the invoices list.
        <ul className={styles.invoiceList}>
          {offers.map((offer) => (
            <li key={offer.id} className={styles.invoice}>
              <div className={styles.invoiceText}>
                <p className={styles.invoiceNumber}>{offer.number}</p>
                <p className={styles.invoiceMeta}>
                  {/* "From ... until" for a price that starts later. */}
                  {offer.validFrom > offer.offerDate
                    ? fill(t('profile.offers.validRange'), {
                        from: dateFormat.format(localDay(offer.validFrom)),
                        date: dateFormat.format(localDay(offer.validUntil)),
                      })
                    : fill(t('profile.offers.validUntil'), {
                        date: dateFormat.format(localDay(offer.validUntil)),
                      })}
                </p>
                {offer.description && <p className={styles.invoiceMeta}>{offer.description}</p>}
              </div>

              <div className={styles.invoiceRight}>
                {/* The badge colours of the invoices: green, or grey. */}
                <span
                  className={styles.paymentStatus}
                  data-status={offer.state === 'sent' ? 'paid' : 'expired'}
                >
                  {t(`profile.offers.state.${offer.state}`)}
                </span>
                <span className={styles.invoiceAmount}>{money.format(Number(offer.totalEur))}</span>
                <span className={styles.invoiceActions}>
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
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
