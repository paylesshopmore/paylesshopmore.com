// src/pages/Dashboard/Offers.jsx
//
// CONNECTED PAGES  (the whole map: docs/WEBSITE-MAP.md)
//   Address:      /dashboard/offers
//   Who can open: office staff
//   Links to:     /dashboard/offers/new and /dashboard/offers/<id> (offer/OfferEditor.jsx)
//   Linked from:  the dashboard sidebar
//   Backend:      api/offers.js
//
// Every offer made in the builder: whose it is, its total, and whether it is a
// draft, sent (price still valid) or expired (its last day has passed).

import { Link } from 'react-router-dom';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import Loading from '../../components/Loading/Loading';
import { listOffers } from '../../api/offers';
import styles from './Dashboard.module.css';
import { formatDate, formatMoney } from './format';
import { Empty, FilterSelect, Pagination, SearchInput, StatusBadge, Toolbar } from './ui';
import { useCollection } from './useCollection';
import { usePageText } from './usePageText';

const TONES = { draft: 'attention', sent: 'progress', expired: 'off' };

export default function Offers() {
  const d = usePageText('offers');
  const c = usePageText('common');
  const list = useCollection(listOffers, { state: '' });

  return (
    <>
      <header className={styles.headWithAction}>
        <div>
          <h1 className={styles.title}>{d('title')}</h1>
          <p className={styles.subtitle}>{d('subtitle')}</p>
        </div>
        <Link className={styles.primaryButton} to="/dashboard/offers/new">
          + {d('newOffer')}
        </Link>
      </header>

      <Toolbar>
        <SearchInput
          value={list.searchInput}
          onChange={list.setSearchInput}
          label={d('searchLabel')}
          placeholder={d('searchPlaceholder')}
        />
        <FilterSelect
          label={c('status')}
          value={list.filters.state}
          onChange={(value) => list.setFilter('state', value)}
          options={['draft', 'sent', 'expired'].map((value) => ({ value, label: d(`state.${value}`) }))}
          allLabel={c('anyStatus')}
        />
      </Toolbar>

      {list.state === 'loading' && <Loading inline />}
      {list.state === 'error' && <ConnectionError inline onRetry={list.reload} />}

      {list.state === 'ready' &&
        (list.rows.length === 0 ? (
          <Empty>{d('noMatch')}</Empty>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{d('colNumber')}</th>
                  <th scope="col">{d('colCustomer')}</th>
                  <th scope="col">{d('colTotal')}</th>
                  <th scope="col">{c('status')}</th>
                  <th scope="col">{d('colValidUntil')}</th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((offer) => (
                  <tr key={offer.id}>
                    <td>
                      <Link className={styles.link} to={`/dashboard/offers/${offer.id}`}>
                        {offer.number}
                      </Link>
                    </td>
                    <td>
                      <div className={styles.primaryCell}>{offer.customer_name}</div>
                      <div className={styles.mutedCell}>{offer.email}</div>
                    </td>
                    <td className={styles.numberCell}>{formatMoney(offer.totals.total)}</td>
                    <td>
                      <StatusBadge tone={TONES[offer.state]}>{d(`state.${offer.state}`)}</StatusBadge>
                    </td>
                    <td className={styles.dateCell}>
                      {/* T00:00 makes it local time; a bare day is read as UTC. */}
                      {offer.valid_until ? formatDate(`${offer.valid_until}T00:00:00`) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      <Pagination
        page={list.page}
        count={list.count}
        hasNext={list.hasNext}
        hasPrevious={list.hasPrevious}
        onChange={list.setPage}
      />
    </>
  );
}
