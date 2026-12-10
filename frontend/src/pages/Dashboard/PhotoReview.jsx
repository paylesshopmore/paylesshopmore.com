// src/pages/Dashboard/PhotoReview.jsx
//
// READ THIS FIRST
// ---------------
// "Photo review": the work queue for the photos the warehouse took. One card
// per package (a shipment, or an intake number while it has no shipment yet).
// The staff job on each card, in this order:
//
//   1. review the photos  - open them large, approve or reject (with a reason),
//   2. choose the customer - search by name or e-mail, or confirm the match the
//                            label scan suggests; saved on the intake sheet, so
//                            the intake page shows the same customer,
//   3. send the chosen photos - tick the approved photos to send, confirm the
//                            recipient, and only those photos reach the customer.
//
// THE STATES. The server works out what each package is waiting for
// (backend warehouse/photo_review.py queue_state) and the badge shows the next
// thing to do:  Needs review -> Needs customer -> Ready to send -> Needs
// replacement.  "Sent" means nothing is left. A package can wait for several
// things at once; the badge shows the first and the photo counts show the rest
// ("2 sent · 1 ready to send"), so a package with one photo still to send stays
// in the default "Needs action" list.
//
// Every button calls the server, which checks everything again (who you are,
// the customer, each photo's status); then the list is loaded fresh.
//
// CONNECTED PAGES  (the whole map: docs/WEBSITE-MAP.md)
//   Address:      /dashboard/photo-review
//   Who can open: admins and warehouse managers
//   Links to:     /warehouse/intake?sheet=<id> (the intake sheet of a package)
//   Linked from:  the dashboard sidebar
//   Backend:      api/warehouse.js (listPhotoReview and friends)

import { useCallback, useEffect, useState } from 'react';
import { listPhotoReview } from '../../api/warehouse';
import { useAuth } from '../../auth/useAuth';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import Loading from '../../components/Loading/Loading';
import { canManageWarehouse } from './managerAccess';
import { Empty, FilterSelect, Pagination, SearchInput } from './ui';
import { usePageText } from './usePageText';
import PhotoGroup from './photoReview/Group';
import useToast from './photoReview/useToast';
import css from './photoReview/PhotoReview.module.css';

const STATES = ['needs_review', 'needs_customer', 'ready_to_send', 'needs_replacement', 'sent'];

// ----------------------------------------------------------------------- page

export default function PhotoReview() {
  const d = usePageText('photoReview');
  const { user } = useAuth();
  const [state, setState] = useState('needs_action');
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
    listPhotoReview({ state, search, page })
      .then((data) => live && setAnswer({ data, failed: false }))
      .catch(() => live && setAnswer({ data: null, failed: true }));
    return () => {
      live = false;
    };
  }, [state, search, page, version]);

  const reload = useCallback(() => setVersion((n) => n + 1), []);
  const { showToast, toastNode } = useToast(d, reload);

  // The server refuses office staff anyway; say so instead of failing.
  if (!canManageWarehouse(user)) return <Empty>{d('loadFailed')}</Empty>;

  const { data, failed } = answer;

  return (
    <>
      {/* One compact toolbar: the title, the search and the status filter. */}
      <div className={css.bar}>
        <h1 className={css.barTitle}>{d('title')}</h1>
        <SearchInput
          value={typed}
          onChange={setTyped}
          label={d('searchLabel')}
          placeholder={d('searchPlaceholder')}
        />
        <FilterSelect
          label={d('statusLabel')}
          value={state}
          onChange={(value) => {
            setState(value);
            setPage(1);
          }}
          options={[
            { value: 'needs_action', label: d('filters.needs_action') },
            ...STATES.map((value) => ({ value, label: d(`states.${value}`) })),
          ]}
          allLabel={d('allPackages')}
        />
      </div>

      {failed && <ConnectionError inline onRetry={reload} />}
      {!data && !failed && <Loading inline />}
      {data && data.results.length === 0 && <Empty>{search ? d('emptySearch') : d('empty')}</Empty>}
      {data?.results.map((group) => (
        <PhotoGroup key={group.key} group={group} d={d} onDone={reload} onToast={showToast} />
      ))}
      {data && (
        <Pagination page={page} count={data.count} hasNext={data.has_next} hasPrevious={page > 1} onChange={setPage} />
      )}

      {toastNode}
    </>
  );
}
