// src/pages/Profile/MyInvoices.jsx
//
// The "My invoices" card on the profile page: each invoice the office has sent
// to this customer, with its number, date, amount, payment status and the PDF
// to view or download. Read-only: an invoice is a record of what was charged.
//
// Which invoices there are is decided by the server (only SENT ones, only this
// customer's - see backend invoicing/views.py). Whether the card is on the page
// at all is decided by the profile page, which does not render it (nor its link
// in the side navigation) when there is nothing to show.

import { useLanguage } from '../../i18n/useLanguage';
import styles from './Profile.module.css';
import { intlLanguage } from '../../i18n/dateLocale';

/**
 * The invoice's date as a Date. `datedOn` is a calendar day ('2026-10-15');
 * new Date() would read that as midnight UTC, which on the islands is still the
 * day before, so it is built as a local date instead.
 */
function invoiceDay({ datedOn, sentAt }) {
  if (datedOn) {
    const [year, month, day] = datedOn.split('-').map(Number);
    return new Date(year, month - 1, day);
  }
  return sentAt ? new Date(sentAt) : null;
}

/**
 * @param {object} props
 * @param {object[]} props.invoices       from listInvoices()
 * @param {boolean} props.failed          the list could not be loaded
 * @param {() => void} props.onRetry      load it again
 * @param {React.ReactNode} props.icon    the heading's icon
 */
export default function MyInvoices({ invoices, failed, onRetry, icon }) {
  const { t, language } = useLanguage();

  const dateFormat = new Intl.DateTimeFormat(intlLanguage(language), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  // Euros, because that is what the API sends and what the document says.
  const money = new Intl.NumberFormat(language, {
    style: 'currency',
    currency: 'EUR',
  });

  return (
    <section className={styles.card} id="invoices">
      <h2 className={styles.cardTitle}>
        {icon}
        {t('profile.sections.invoices')}
      </h2>

      <p className={styles.cardIntro}>{t('profile.invoices.intro')}</p>

      {failed ? (
        <p className={styles.failure} role="alert">
          {t('profile.invoices.failed')}{' '}
          <button type="button" className={styles.linkButton} onClick={onRetry}>
            {t('profile.invoices.retry')}
          </button>
        </p>
      ) : (
        <ul className={styles.invoiceList}>
          {invoices.map((invoice) => {
            const day = invoiceDay(invoice);

            return (
              <li key={invoice.id} className={styles.invoice}>
                <div className={styles.invoiceText}>
                  <p className={styles.invoiceNumber}>{invoice.number}</p>
                  <p className={styles.invoiceMeta}>
                    {/* The date on the document, so it matches the PDF. */}
                    {day && `${dateFormat.format(day)} · `}
                    {t('profile.invoices.tracking')} {invoice.trackingNumber}
                  </p>
                  {invoice.description && (
                    <p className={styles.invoiceMeta}>{invoice.description}</p>
                  )}
                </div>

                <div className={styles.invoiceRight}>
                  {invoice.paymentStatus && (
                    // data-status picks the badge's colour in the CSS.
                    <span className={styles.paymentStatus} data-status={invoice.paymentStatus}>
                      {t(`profile.invoices.paymentStatus.${invoice.paymentStatus}`)}
                    </span>
                  )}
                  {invoice.valueEur != null && (
                    <span className={styles.invoiceAmount}>
                      {money.format(Number(invoice.valueEur))}
                    </span>
                  )}
                  {/* Plain links, not a fetch: the session cookie rides along
                      on a normal navigation, and the browser shows or saves
                      the PDF by itself. */}
                  <span className={styles.invoiceActions}>
                    <a
                      className={styles.invoiceDownload}
                      href={invoice.viewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`${t('profile.invoices.view')} ${invoice.number}`}
                    >
                      {t('profile.invoices.view')}
                    </a>
                    <a
                      className={styles.invoiceDownload}
                      href={invoice.downloadUrl}
                      download
                      aria-label={`${t('profile.invoices.download')} ${invoice.number}`}
                    >
                      {t('profile.invoices.download')}
                    </a>
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
