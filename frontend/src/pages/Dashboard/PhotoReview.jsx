// src/pages/Dashboard/PhotoReview.jsx
//
// READ THIS FIRST
// ---------------
// "Package Photo Review": the photos the warehouse took, grouped per shipment
// or intake number. For each group an admin or warehouse manager:
//
//   1. assigns the customer (only when the goods are not on a shipment yet -
//      a shipment's photos can only go to its own customer),
//   2. approves the good photos and rejects the bad ones, with a reason,
//   3. sends the approved ones - after confirming who gets them.
//
// Every button calls the server, which checks the rules again (backend
// warehouse/photo_review.py), and then the list is loaded fresh.
//
// CONNECTED PAGES  (the whole map: docs/WEBSITE-MAP.md)
//   Address:      /dashboard/photo-review
//   Who can open: admins and warehouse managers
//   Linked from:  the dashboard sidebar
//   Backend:      api/warehouse.js (listPhotoReview and friends)

import { useEffect, useState } from 'react';
import { apiUrl } from '../../api/client';
import {
  approvePhotos,
  assignPhotos,
  fieldError,
  listPhotoReview,
  rejectPhotos,
  searchPhotoCustomers,
  sendPhotos,
} from '../../api/warehouse';
import { useAuth } from '../../auth/useAuth';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import Loading from '../../components/Loading/Loading';
import StoredPhoto from '../../components/StoredPhoto/StoredPhoto';
import { formatDateTime } from './format';
import { canManageWarehouse } from './managerAccess';
import { Banner, Empty, FilterSelect, Pagination, SearchInput, StatusBadge, Toolbar } from './ui';
import { usePageText } from './usePageText';
import styles from './Dashboard.module.css';

const STATUSES = ['pending', 'approved', 'sent', 'rejected'];
const TONES = { pending: 'attention', approved: 'progress', sent: 'done', rejected: 'off' };

/** Search by name or e-mail and pick whom the photos are for. */
function AssignCustomer({ busy, onAssign, d }) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState(null);

  async function find(event) {
    event.preventDefault();
    try {
      setFound(await searchPhotoCustomers(query.trim()));
    } catch {
      setFound([]);
    }
  }

  return (
    <>
      <form className={styles.docActionRow} onSubmit={find}>
        <input
          className={styles.docInput}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={d('findCustomer')}
          aria-label={d('findCustomer')}
        />
        <button type="submit" className={styles.rowButton} disabled={query.trim().length < 2}>
          {d('find')}
        </button>
      </form>
      {found && (
        <ul className={styles.docProposals}>
          {found.length === 0 && <li className={styles.mutedCell}>{d('noCustomers')}</li>}
          {found.map((customer) => (
            <li key={customer.id}>
              <span>
                {customer.name} · {customer.email}
              </span>
              <button
                type="button"
                className={styles.linkButton}
                disabled={busy}
                onClick={() => {
                  setFound(null);
                  setQuery('');
                  onAssign(customer.id);
                }}
              >
                {d('assign')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Photo({ photo, number, name, busy, onApprove, onReject, d }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const src = apiUrl(photo.url);

  return (
    <li className={styles.reviewPhoto}>
      <a href={src} target="_blank" rel="noopener noreferrer">
        <StoredPhoto src={src} alt={d('photoAlt', { number, name })} className={styles.reviewImage} />
      </a>
      <StatusBadge tone={TONES[photo.status]}>{d(`status.${photo.status}`)}</StatusBadge>
      <span className={styles.mutedCell}>
        {d('takenBy', { name: photo.worker, when: formatDateTime(photo.uploaded_at) })}
      </span>
      {photo.approved_by && (
        <span className={styles.mutedCell}>
          {d('approvedBy', { name: photo.approved_by, when: formatDateTime(photo.approved_at) })}
        </span>
      )}
      {photo.sent_by && (
        <span className={styles.mutedCell}>
          {d('sentBy', { name: photo.sent_by, when: formatDateTime(photo.sent_at) })}
        </span>
      )}
      {photo.status === 'rejected' && (
        <span className={styles.mutedCell}>
          {d('rejectedBy', { name: photo.rejected_by, reason: photo.rejection_reason })}
        </span>
      )}

      {(photo.status === 'pending' || photo.status === 'approved') &&
        (rejecting ? (
          <span className={styles.reviewButtons}>
            <input
              className={styles.docInput}
              value={reason}
              maxLength={300}
              onChange={(event) => setReason(event.target.value)}
              aria-label={d('rejectReason')}
              placeholder={d('rejectReason')}
            />
            <button
              type="button"
              className={styles.deleteButton}
              disabled={busy || !reason.trim()}
              onClick={() => onReject(photo.id, reason.trim())}
            >
              {d('rejectConfirm')}
            </button>
            <button type="button" className={styles.linkButton} onClick={() => setRejecting(false)}>
              {d('cancel')}
            </button>
          </span>
        ) : (
          <span className={styles.reviewButtons}>
            {photo.status === 'pending' && (
              <button type="button" className={styles.rowButton} disabled={busy} onClick={() => onApprove(photo.id)}>
                {d('approve')}
              </button>
            )}
            <button type="button" className={styles.linkButton} onClick={() => setRejecting(true)}>
              {d('reject')}
            </button>
          </span>
        ))}
    </li>
  );
}

/** One shipment or intake with its photos and the buttons that act on them. */
function Group({ group, onDone, d }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { customer } = group;
  const name = group.tracking_number || group.intake_number;
  const pending = group.photos.filter((photo) => photo.status === 'pending').map((photo) => photo.id);
  const approved = group.photos.filter((photo) => photo.status === 'approved').map((photo) => photo.id);
  const unsent = group.photos.filter((photo) => photo.status !== 'sent').map((photo) => photo.id);

  async function run(call) {
    setBusy(true);
    setError('');
    try {
      await call();
      onDone();
    } catch (problem) {
      setError(fieldError(problem, 'customer') || fieldError(problem, 'photos') || d('failed'));
    } finally {
      setBusy(false);
    }
  }

  function send() {
    // Nothing leaves without a yes to exactly this person.
    const question = d('sendConfirm', { count: approved.length, name: customer.name, email: customer.email });
    if (window.confirm(question)) run(() => sendPhotos(approved, customer.id));
  }

  return (
    <article className={styles.reviewGroup} aria-label={name}>
      <dl className={styles.reviewFacts}>
        <div>
          <dt>{d('intake')}</dt>
          <dd>{group.intake_number || d('noValue')}</dd>
        </div>
        <div>
          <dt>{d('tracking')}</dt>
          <dd>{group.tracking_number || d('noValue')}</dd>
        </div>
        <div>
          <dt>{d('customer')}</dt>
          <dd>{customer ? `${customer.name} · ${customer.email}` : d('notAssigned')}</dd>
        </div>
      </dl>

      <ul className={styles.reviewPhotos}>
        {group.photos.map((photo, index) => (
          <Photo
            key={photo.id}
            photo={photo}
            number={index + 1}
            name={name}
            busy={busy}
            d={d}
            onApprove={(id) => run(() => approvePhotos([id]))}
            onReject={(id, reason) => run(() => rejectPhotos([id], reason))}
          />
        ))}
      </ul>

      <Banner tone="error">{error}</Banner>

      {!group.customer_fixed && unsent.length > 0 && (
        <AssignCustomer busy={busy} d={d} onAssign={(id) => run(() => assignPhotos(unsent, id))} />
      )}

      <div className={styles.reviewButtons}>
        {pending.length > 1 && (
          <button type="button" className={styles.rowButton} disabled={busy} onClick={() => run(() => approvePhotos(pending))}>
            {d('approveAll', { count: pending.length })}
          </button>
        )}
        {approved.length > 0 && (
          <button type="button" className={styles.primaryButton} disabled={busy || !customer} onClick={send}>
            {d('send', { count: approved.length })}
          </button>
        )}
        {approved.length > 0 && !customer && <span className={styles.mutedCell}>{d('assignFirst')}</span>}
      </div>
    </article>
  );
}

export default function PhotoReview() {
  const d = usePageText('photoReview');
  const { user } = useAuth();
  const [status, setStatus] = useState('pending');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [answer, setAnswer] = useState({ data: null, failed: false });

  // Search a moment after the typing stops, not on every key.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(typed.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [typed]);

  useEffect(() => {
    let live = true;
    listPhotoReview({ status, search, page })
      .then((data) => live && setAnswer({ data, failed: false }))
      .catch(() => live && setAnswer({ data: null, failed: true }));
    return () => {
      live = false;
    };
  }, [status, search, page, version]);

  // The server refuses office staff anyway; say so instead of failing.
  if (!canManageWarehouse(user)) return <Empty>{d('loadFailed')}</Empty>;

  const { data, failed } = answer;
  const reload = () => setVersion((n) => n + 1);

  return (
    <>
      <header className={styles.head}>
        <h1 className={styles.title}>{d('title')}</h1>
        <p className={styles.subtitle}>{d('subtitle')}</p>
      </header>

      <Toolbar>
        <SearchInput value={typed} onChange={setTyped} label={d('searchLabel')} placeholder={d('searchPlaceholder')} />
        <FilterSelect
          label={d('statusLabel')}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
          options={STATUSES.map((value) => ({ value, label: d(`status.${value}`) }))}
          allLabel={d('allStatuses')}
        />
      </Toolbar>

      {failed && <ConnectionError inline onRetry={reload} />}
      {!data && !failed && <Loading inline />}
      {data && data.results.length === 0 && <Empty>{d('empty')}</Empty>}
      {data?.results.map((group) => (
        <Group key={group.key} group={group} d={d} onDone={reload} />
      ))}
      {data && (
        <Pagination
          page={page}
          count={data.count}
          hasNext={data.has_next}
          hasPrevious={page > 1}
          onChange={setPage}
        />
      )}
    </>
  );
}
