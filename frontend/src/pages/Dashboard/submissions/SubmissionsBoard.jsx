// src/pages/Dashboard/submissions/SubmissionsBoard.jsx
//
// READ THIS FIRST
// ---------------
// "Warehouse submissions": the intakes the warehouse has SUBMITTED (the
// "Submit intake" button releases the intake sheet), and what is left to do
// with each. One board, two dashboards:
//
//   Admin dashboard   /dashboard/submissions   every submission
//   Worker dashboard  /warehouse/submissions   a worker sees only their own
//                                              (the server decides, not this page)
//
// It is the SAME intake record and the same photos everywhere: nothing here
// is a copy. A draft is not submitted, so it never appears.
//
// STATUS (worked out by the server, backend warehouse/submissions.py):
//   Needs review -> Needs customer -> Ready to send -> Sent to customer.
// If only some photos were sent, the card says "2 of 3 photos sent · 1
// remaining" and stays in the "To do" list until nothing is left.
//
// WHO CAN DO WHAT
//   A worker:             reads their own submissions, their progress, and
//                         anything to correct (a note from the manager, or a
//                         photo to retake). The intake number opens the sheet.
//   Admins and managers:  also "Review and send" on a card: approve the intake
//                         or send it back, review the photos, choose the
//                         customer and send the approved photos. That panel is
//                         the same card as Photo review (photoReview/Group.jsx).
//   The server checks all of it again on every call.
//
// CONNECTED PAGES  (the whole map: docs/WEBSITE-MAP.md)
//   Address:      /dashboard/submissions and /warehouse/submissions
//   Links to:     /warehouse/intake?sheet=<id> (the full intake sheet)
//   Backend:      api/warehouse.js listSubmissions, listPhotoReview; api/staff.js reviewIntakeSheet

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { reviewIntakeSheet } from '../../../api/staff';
import { listPhotoReview, listSubmissions } from '../../../api/warehouse';
import { useAuth } from '../../../auth/useAuth';
import ConnectionError from '../../../components/ConnectionError/ConnectionError';
import Loading from '../../../components/Loading/Loading';
import { canManageWarehouse } from '../managerAccess';
import PhotoGroup from '../photoReview/Group';
import css from '../photoReview/PhotoReview.module.css';
import Timestamp from '../photoReview/Timestamp';
import useToast from '../photoReview/useToast';
import { Empty, Pagination, SearchInput } from '../ui';
import { usePageText } from '../usePageText';
import own from './Submissions.module.css';

const STATUSES = ['needs_review', 'needs_customer', 'ready_to_send', 'sent'];

/** The manager's panel on one card: approve or send back the intake, then the photo card. */
function ReviewPanel({ row, s, d, onChanged, onToast }) {
  const [group, setGroup] = useState(undefined); // undefined = loading, null = no photos
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const [note, setNote] = useState(null); // null = not sending back; string = typing the note
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    listPhotoReview({ sheet: row.id, state: '' })
      .then((data) => {
        if (!live) return;
        setGroup(data.results[0] ?? null);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [row.id, version]);

  // Anything that changed: reload this panel and the list behind it.
  const changed = useCallback(() => {
    setVersion((n) => n + 1);
    onChanged();
  }, [onChanged]);

  async function decide(decision, text) {
    setBusy(true);
    setError('');
    try {
      await reviewIntakeSheet(row.id, decision, text);
      onToast({ message: s(decision === 'approve' ? 'approved' : 'sentBack') });
      setNote(null);
      changed();
    } catch {
      setError(s('failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={own.panel}>
      {row.review_status === 'awaiting_review' && (
        <div className={own.decide}>
          {note === null ? (
            <>
              <button type="button" className={css.primary} disabled={busy} onClick={() => decide('approve')}>
                {s('approveIntake')}
              </button>
              <button type="button" className={css.secondary} disabled={busy} onClick={() => setNote('')}>
                {s('sendBack')}
              </button>
            </>
          ) : (
            <form
              className={own.decide}
              onSubmit={(event) => {
                event.preventDefault();
                if (note.trim()) decide('correction', note.trim());
              }}
            >
              <input
                className={own.noteInput}
                value={note}
                maxLength={500}
                aria-label={s('sendBackNote')}
                placeholder={s('sendBackNote')}
                onChange={(event) => setNote(event.target.value)}
              />
              <button type="submit" className={css.primary} disabled={busy || !note.trim()}>
                {s('sendBackConfirm')}
              </button>
              <button type="button" className={css.secondary} onClick={() => setNote(null)}>
                {s('cancel')}
              </button>
            </form>
          )}
        </div>
      )}
      {error && (
        <p className={css.error} role="alert">
          {error}
        </p>
      )}

      {failed && <ConnectionError inline onRetry={() => setVersion((n) => n + 1)} />}
      {group === undefined && !failed && <Loading inline />}
      {group === null && <Empty>{s('panelEmpty')}</Empty>}
      {group && <PhotoGroup group={group} d={d} onDone={changed} onToast={onToast} />}
    </div>
  );
}

/** "2 of 3 photos sent · 1 remaining" - what is done and what is left. */
function photoLine(row, s) {
  const { total, sent, remaining } = row.counts;
  if (total === 0) return s('photos.none');
  if (remaining === 0 && sent === total) return s('photos.allSent', { total });
  return s('photos.progress', { sent, total, remaining });
}

function Submission({ row, s, d, manage, onChanged, onToast }) {
  const [open, setOpen] = useState(false);
  const { counts } = row;

  return (
    <article className={css.card} aria-label={row.intake_number}>
      <header className={css.cardHead}>
        <span className={`${css.badge} ${css[`state_${row.status}`]}`}>{s(`statuses.${row.status}`)}</span>
        <span className={css.counts}>{photoLine(row, s)}</span>
        <span className={css.ids}>
          <Link
            className={css.intakeLink}
            to={`/warehouse/intake?sheet=${row.id}`}
            aria-label={s('openSheet', { number: row.intake_number })}
          >
            {row.intake_number}
          </Link>
          <span className={row.tracking_number ? undefined : css.muted}>
            {row.tracking_number || s('noTracking')}
          </span>
        </span>
      </header>

      <p className={own.line}>
        <span>{s('submittedBy', { name: row.submitted_by })}</span>
        <Timestamp value={row.submitted_at} />
        <span>
          {s('customer')}: <strong>{row.customer ? `${row.customer.name} · ${row.customer.email}` : s('noCustomer')}</strong>
        </span>
        {counts.sent > 0 && row.last_sent_by && (
          <span>
            {s('photos.lastSent', { name: row.last_sent_by })} · <Timestamp value={row.last_sent_at} />
          </span>
        )}
      </p>

      {!manage && <p className={css.muted}>{s(`progress.${row.status}`)}</p>}
      {(counts.pending > 0 || counts.replacement_needed > 0) && (
        <p className={css.muted}>
          {[
            counts.pending ? s('pending', { count: counts.pending }) : '',
            counts.replacement_needed ? s('replacement', { count: counts.replacement_needed }) : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}

      {/* What the worker has to put right. */}
      {row.feedback.length > 0 && (
        <section className={own.feedback} aria-label={s('feedbackTitle')}>
          <strong>{s('feedbackTitle')}</strong>
          <ul>
            {row.feedback.map((item) => (
              <li key={`${item.kind}-${item.photo ?? 'sheet'}`}>
                {item.kind === 'photo' ? s('feedbackPhoto', { text: item.text }) : item.text}
              </li>
            ))}
          </ul>
        </section>
      )}

      {manage && (
        <>
          <button
            type="button"
            className={css.secondary}
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? s('hide') : s('review')}
          </button>
          {open && <ReviewPanel row={row} s={s} d={d} onChanged={onChanged} onToast={onToast} />}
        </>
      )}
    </article>
  );
}

/** @param {{ mine?: boolean }} props `mine`: the worker's own view (words only; the server scopes the data) */
export default function SubmissionsBoard({ mine = false }) {
  const s = usePageText('submissions');
  const d = usePageText('photoReview');
  const { user } = useAuth();
  const manage = canManageWarehouse(user);
  const [status, setStatus] = useState('needs_action');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [answer, setAnswer] = useState({ data: null, failed: false });

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(typed.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [typed]);

  useEffect(() => {
    let live = true;
    listSubmissions({ status, search, page })
      .then((data) => live && setAnswer({ data, failed: false }))
      .catch(() => live && setAnswer({ data: null, failed: true }));
    return () => {
      live = false;
    };
  }, [status, search, page, version]);

  const reload = useCallback(() => setVersion((n) => n + 1), []);
  const { showToast, toastNode } = useToast(d, reload);
  const { data, failed } = answer;
  const choose = (value) => {
    setStatus(value);
    setPage(1);
  };

  return (
    <>
      <header className={own.head}>
        <h1 className={css.barTitle}>{s(mine ? 'titleMine' : 'titleAll')}</h1>
        <p className={css.muted}>{s(mine ? 'subtitleMine' : 'subtitleAll')}</p>
      </header>

      <div className={css.bar}>
        {/* The four statuses with their counts: also the filter. */}
        <div className={own.chips} role="group" aria-label={s('searchLabel')}>
          {['needs_action', ...STATUSES, 'all'].map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={status === value}
              className={`${own.chip} ${status === value ? own.chipOn : ''}`}
              onClick={() => choose(value)}
            >
              {value === 'needs_action' || value === 'all' ? s(`filters.${value}`) : s(`statuses.${value}`)}
              {data?.summary && <span className={own.chipCount}>{data.summary[value]}</span>}
            </button>
          ))}
        </div>
        <SearchInput value={typed} onChange={setTyped} label={s('searchLabel')} placeholder={s('searchPlaceholder')} />
      </div>

      {/* Intakes the manager sent back: drafts again, waiting for the worker. */}
      {data?.corrections?.length > 0 && (
        <section className={own.feedback} aria-label={s('corrections.title')}>
          <strong>{s('corrections.title')}</strong>
          <ul>
            {data.corrections.map((item) => (
              <li key={item.id}>
                <Link to={`/warehouse/intake?sheet=${item.id}`} aria-label={s('corrections.open', { number: item.intake_number })}>
                  {item.intake_number}
                </Link>
                {' · '}
                {s('corrections.note', { who: item.reviewed_by, note: item.note })}
              </li>
            ))}
          </ul>
        </section>
      )}

      {failed && <ConnectionError inline onRetry={reload} />}
      {!data && !failed && <Loading inline />}
      {data && data.results.length === 0 && <Empty>{s(mine ? 'emptyMine' : 'empty')}</Empty>}
      {data?.results.map((row) => (
        <Submission key={row.id} row={row} s={s} d={d} manage={manage} onChanged={reload} onToast={showToast} />
      ))}
      {data && (
        <Pagination page={page} count={data.count} hasNext={data.has_next} hasPrevious={page > 1} onChange={setPage} />
      )}
      {toastNode}
    </>
  );
}
