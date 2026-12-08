// src/pages/Warehouse/CheckCounts.jsx
//
// The four numbers on the warehouse home page, each opening its list on
// /warehouse/checks. A part this account may not see is left out.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getCheckCounts } from '../../api/warehouseChecks';
import { usePageText } from '../Dashboard/usePageText';
import styles from './Home.module.css';

const LISTS = ['duplicates', 'unassigned', 'measurements', 'invoices'];

/** @param {{ attempt: {n: number, timed: boolean} }} props the home page's refresh */
export default function CheckCounts({ attempt }) {
  const w = usePageText('warehouseChecks');
  const [counts, setCounts] = useState(null);

  useEffect(() => {
    let cancelled = false;
    // A failed refresh keeps the numbers it had.
    getCheckCounts({ background: attempt.timed })
      ?.then((data) => !cancelled && setCounts(data))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (!counts) return null;

  return (
    <nav aria-label={w('heading')}>
      <h2 className={styles.checksTitle}>{w('heading')}</h2>
      <div className={styles.tiles}>
        {LISTS.filter((name) => typeof counts[name] === 'number').map((name) => (
          <Link
            key={name}
            to={`/warehouse/checks?list=${name}`}
            className={`${styles.tile} ${styles.checkTile} ${counts[name] > 0 ? styles.tile_warn : ''}`}
          >
            <span className={styles.tileTop}>
              <span className={styles.tileLabel}>{w(`lists.${name}`)}</span>
            </span>
            <span className={styles.tileValue}>{counts[name]}</span>
          </Link>
        ))}
      </div>
    </nav>
  );
}
