// src/pages/Dashboard/photoReview/Group.jsx
//
// One package's card in Photo review: its state badge, the intake link, the
// customer (search, or confirm the label scan's suggestion), the photos with
// approve / reject / preview, and "Send N photos" with its confirmation.
//
// Used by the Photo review page AND by the Warehouse submissions page (inside
// a submission's "Review and send" panel), so both do the same thing in the
// same way. See PhotoReview.jsx for how the states and the flow fit together.
//
// Props:  group   one result of listPhotoReview
//         d       the photoReview words (usePageText('photoReview'))
//         onDone  called after anything changed, so the list is loaded again
//         onToast shows a message (and an Undo) - see useToast.jsx

import { useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiUrl } from '../../../api/client';
import {
  approvePhotos,
  assignPhotos,
  fieldError,
  rejectPhotos,
  sendPhotos,
  undoRejectPhotos,
} from '../../../api/warehouse';
import StoredPhoto from '../../../components/StoredPhoto/StoredPhoto';
import CustomerPicker from './CustomerPicker';
import Lightbox from './Lightbox';
import SendDialog from './SendDialog';
import Timestamp from './Timestamp';
import css from './PhotoReview.module.css';

// ---------------------------------------------------------------- small helpers

/** The name (and the minute) that every photo of a package has in common, if any. */
function sharedBy(photos, whoKey, whenKey) {
  const rows = photos.filter((photo) => photo[whoKey]);
  if (rows.length < 2) return null; // one photo: nothing to share, show it on the photo
  const name = rows[0][whoKey];
  if (!rows.every((photo) => photo[whoKey] === name)) return null;
  const minute = (value) => (value ? value.slice(0, 16) : '');
  const sameTime = rows.every((photo) => minute(photo[whenKey]) === minute(rows[0][whenKey]));
  return { name, at: sameTime ? rows[0][whenKey] : null };
}

/** A line like "Taken by Wim · 10 Dec 2026, 14:32", leaving out what the card header already says. */
function Credit({ text, who, at, shared }) {
  const showName = !shared || shared.name !== who;
  const showTime = !shared || !shared.at;
  if (!showName && !showTime) return null;
  return (
    <span>
      {showName ? text : null}
      {showName && showTime ? ' · ' : null}
      {showTime ? <Timestamp value={at} /> : null}
    </span>
  );
}

/** "2 sent · 1 ready to send": what is left of a package, beside the badge. */
function countsText(group, d) {
  const { counts, customer } = group;
  const parts = [];
  if (counts.sent) parts.push(d('counts.sent', { count: counts.sent }));
  if (counts.approved) parts.push(d(customer ? 'counts.ready' : 'counts.approved', { count: counts.approved }));
  if (counts.pending) parts.push(d('counts.pending', { count: counts.pending }));
  if (counts.replacement_needed) parts.push(d('counts.replacement', { count: counts.replacement_needed }));
  return parts.join(' · ');
}

/** Why the Send button cannot be used yet, or '' when it can. */
function blockedReason(customer, picked, d) {
  if (!customer) return d('blocked.noCustomer');
  if (picked === 0) return d('blocked.noSelection');
  return '';
}

// ------------------------------------------------------------------- one photo

function Photo({ photo, number, total, name, shared, selected, busy, onSelect, onOpen, onApprove, onReject, onUndo, d }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const canAct = photo.status === 'pending' || photo.status === 'approved';
  const alt = d('photoAlt', { number, total, name });
  const src = apiUrl(photo.url);

  return (
    <li className={css.photo}>
      <div className={css.thumbWrap}>
        <button type="button" className={css.thumb} onClick={onOpen} aria-label={d('openPreview', { number })}>
          <StoredPhoto src={src} alt={alt} className={css.thumbImage} />
        </button>
        {photo.status === 'approved' && (
          <label className={css.check}>
            <input
              type="checkbox"
              checked={selected}
              onChange={(event) => onSelect(event.target.checked)}
              aria-label={d('selectPhoto', { number })}
            />
          </label>
        )}
      </div>

      <strong>{d(`status.${photo.status}`)}</strong>

      <span className={css.photoMeta}>
        {/* Who took / approved / sent it - only what differs from the whole package. */}
        <Credit text={d('takenBy', { name: photo.worker })} who={photo.worker} at={photo.uploaded_at} shared={shared.taken} />
        {photo.approved_by && (
          <Credit
            text={d('approvedBy', { name: photo.approved_by })}
            who={photo.approved_by}
            at={photo.approved_at}
            shared={shared.approved}
          />
        )}
        {photo.sent_by && (
          <Credit text={d('sentBy', { name: photo.sent_by })} who={photo.sent_by} at={photo.sent_at} shared={shared.sent} />
        )}
        {photo.status === 'rejected' && (
          <>
            <span>
              {d('rejectedBy', { name: photo.rejected_by })} · <Timestamp value={photo.rejected_at} />
            </span>
            <span className={css.reason}>{d('reasonLabel', { reason: photo.rejection_reason })}</span>
          </>
        )}
      </span>

      {photo.can_undo && (
        <button type="button" className={css.secondary} disabled={busy} onClick={onUndo}>
          {d('undo')}
        </button>
      )}

      {canAct &&
        (rejecting ? (
          <form
            className={css.rejectBox}
            onSubmit={(event) => {
              event.preventDefault();
              if (reason.trim()) onReject(reason.trim());
            }}
          >
            <input
              value={reason}
              maxLength={300}
              onChange={(event) => setReason(event.target.value)}
              aria-label={d('rejectReason')}
              placeholder={d('rejectReason')}
              // The reviewer just chose to reject: the cursor goes straight to the reason.
              autoFocus
              onKeyDown={(event) => event.key === 'Escape' && setRejecting(false)}
            />
            <span className={css.photoButtons}>
              <button type="submit" className={css.primary} disabled={busy || !reason.trim()}>
                {d('rejectConfirm')}
              </button>
              <button type="button" className={css.secondary} onClick={() => setRejecting(false)}>
                {d('cancel')}
              </button>
            </span>
          </form>
        ) : (
          <span className={css.photoButtons}>
            {photo.status === 'pending' && (
              <button type="button" className={css.secondary} disabled={busy} onClick={onApprove}>
                {d('approve')}
              </button>
            )}
            <button type="button" className={css.secondary} onClick={() => setRejecting(true)}>
              {d('reject')}
            </button>
          </span>
        ))}
    </li>
  );
}

// ------------------------------------------------------------------ one package

export default function PhotoGroup({ group, d, onDone, onToast }) {
  const hintId = useId();
  const sendingRef = useRef(false); // stops a second click before the first has finished
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [changing, setChanging] = useState(false);
  const [preview, setPreview] = useState(null); // index of the photo shown large
  const [dialog, setDialog] = useState(null); // { recipient, changed, error }
  const [copied, setCopied] = useState(false);

  const { customer, suggestion } = group;
  const name = group.tracking_number || group.intake_number;
  const total = group.photos.length;
  const pending = group.photos.filter((photo) => photo.status === 'pending');
  const approved = group.photos.filter((photo) => photo.status === 'approved');
  const unsentIds = group.photos.filter((photo) => photo.status !== 'sent').map((photo) => photo.id);
  // Ticks for photos that are no longer approved (just sent, say) do not count.
  const picked = approved.filter((photo) => selected.has(photo.id));
  const blocked = blockedReason(customer, picked.length, d);

  const shared = {
    taken: sharedBy(group.photos, 'worker', 'uploaded_at'),
    approved: sharedBy(group.photos, 'approved_by', 'approved_at'),
    sent: sharedBy(group.photos, 'sent_by', 'sent_at'),
  };

  async function run(call, failedKey = 'failed') {
    setBusy(true);
    setError('');
    try {
      await call();
      onDone();
      return true;
    } catch (problem) {
      setError(fieldError(problem, 'customer') || fieldError(problem, 'photos') || fieldError(problem, 'reason') || d(failedKey));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function assign(id, matchedBy) {
    const done = await run(() => (matchedBy ? assignPhotos(unsentIds, id, matchedBy) : assignPhotos(unsentIds, id)), 'assignFailed');
    if (done) setChanging(false);
  }

  function confirmSuggestion() {
    const evidence = suggestion.reasons
      .map((reason) => d(`suggestion.reasons.${reason.code}`, { value: reason.value }))
      .join('; ');
    assign(suggestion.id, d('suggestion.matchedBy', { evidence }));
  }

  async function reject(photo, reason) {
    const done = await run(() => rejectPhotos([photo.id], reason));
    if (done) onToast({ message: d('rejectedToast'), undoLabel: d('undo'), undo: () => undoRejectPhotos([photo.id]) });
  }

  async function copyNumber() {
    try {
      await navigator.clipboard.writeText(group.intake_number);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard not allowed (an insecure page, say): nothing to do but stay quiet.
    }
  }

  async function confirmSend() {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setBusy(true);
    try {
      await sendPhotos(
        picked.map((photo) => photo.id),
        dialog.recipient.id,
      );
      onToast({ message: d('sentToast', { count: picked.length, name: dialog.recipient.name }) });
      setDialog(null);
      setSelected(new Set());
      onDone();
    } catch (problem) {
      if (problem?.fields?.code === 'recipient_changed' && problem.fields.customer) {
        // Somebody changed the customer meanwhile: show the new one and ask again.
        setDialog({ recipient: problem.fields.customer, changed: true, error: '' });
        onDone();
      } else {
        setDialog((current) => ({
          ...current,
          error: fieldError(problem, 'customer') || fieldError(problem, 'photos') || d('failed'),
        }));
      }
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  }

  const previewPhotos = group.photos.map((photo, index) => ({
    id: photo.id,
    src: apiUrl(photo.url),
    alt: d('photoAlt', { number: index + 1, total, name }),
  }));

  return (
    <article className={css.card} aria-label={name}>
      <header className={css.cardHead}>
        <span className={`${css.badge} ${css[`state_${group.state}`]}`}>{d(`states.${group.state}`)}</span>
        <span className={css.counts}>{countsText(group, d)}</span>

        <span className={css.ids}>
          <span>
            {group.sheet_id ? (
              <Link className={css.intakeLink} to={`/warehouse/intake?sheet=${group.sheet_id}`} aria-label={d('intakeOpen', { number: group.intake_number })}>
                {group.intake_number}
              </Link>
            ) : (
              <strong>{group.intake_number || '—'}</strong>
            )}{' '}
            {group.intake_number && (
              <button type="button" className={css.copyButton} onClick={copyNumber} aria-label={d('copyLabel', { number: group.intake_number })}>
                {copied ? '✓' : d('copy')}
              </button>
            )}
            <span role="status" className={css.srOnly} aria-live="polite">
              {copied ? d('copied', { number: group.intake_number }) : ''}
            </span>
          </span>
          <span className={group.tracking_number ? undefined : css.muted}>{group.tracking_number || d('noTracking')}</span>
        </span>
      </header>

      {/* ---- the customer ---- */}
      <div className={css.customerRow}>
        <span className={css.customerLabel}>{d('customer')}</span>
        {customer && !changing && (
          <>
            <strong>
              {customer.name} · {customer.email}
            </strong>
            {!group.customer_fixed && unsentIds.length > 0 && (
              <button type="button" className={css.secondary} onClick={() => setChanging(true)}>
                {d('change')}
              </button>
            )}
          </>
        )}
        {(!customer || changing) && !group.customer_fixed && (
          <>
            {!customer && <span className={css.muted}>{d('notAssigned')}</span>}
            <CustomerPicker d={d} disabled={busy} onPick={(chosen) => assign(chosen.id)} />
            {changing && (
              <button type="button" className={css.secondary} onClick={() => setChanging(false)}>
                {d('cancel')}
              </button>
            )}
          </>
        )}
      </div>

      {/* The label scan's best guess. It links nothing until staff confirm it. */}
      {!customer && suggestion && (
        <section className={css.suggestion} aria-label={d('suggestion.title', { name: suggestion.name })}>
          <p>
            <strong>{d('suggestion.title', { name: suggestion.name })}</strong>
          </p>
          <p>{d('suggestion.details', { code: suggestion.code, email: suggestion.email, city: suggestion.city })}</p>
          <ul className={css.evidence}>
            {suggestion.reasons.map((reason) => (
              <li key={`${reason.code}-${reason.value}`}>{d(`suggestion.reasons.${reason.code}`, { value: reason.value })}</li>
            ))}
          </ul>
          <p className={css.muted}>{suggestion.strong ? d('suggestion.notAssigned') : d('suggestion.weak')}</p>
          <button type="button" className={css.secondary} disabled={busy} onClick={confirmSuggestion}>
            {d('suggestion.confirm')}
          </button>
        </section>
      )}

      {/* What every photo of this package has in common, said once. */}
      {(shared.taken || shared.approved || shared.sent) && (
        <p className={css.shared}>
          {shared.taken && (
            <span>
              {d('shared.takenBy', { name: shared.taken.name })}
              {shared.taken.at && (
                <>
                  {' · '}
                  <Timestamp value={shared.taken.at} />
                </>
              )}
            </span>
          )}
          {shared.approved && (
            <span>
              {d('shared.approvedBy', { name: shared.approved.name })}
              {shared.approved.at && (
                <>
                  {' · '}
                  <Timestamp value={shared.approved.at} />
                </>
              )}
            </span>
          )}
          {shared.sent && (
            <span>
              {d('shared.sentBy', { name: shared.sent.name })}
              {shared.sent.at && (
                <>
                  {' · '}
                  <Timestamp value={shared.sent.at} />
                </>
              )}
            </span>
          )}
        </p>
      )}

      <ul className={css.photos} aria-label={d('photosHeading')}>
        {group.photos.map((photo, index) => (
          <Photo
            key={photo.id}
            photo={photo}
            number={index + 1}
            total={total}
            name={name}
            shared={shared}
            selected={selected.has(photo.id)}
            busy={busy}
            d={d}
            onSelect={(on) =>
              setSelected((current) => {
                const next = new Set(current);
                if (on) next.add(photo.id);
                else next.delete(photo.id);
                return next;
              })
            }
            onOpen={() => setPreview(index)}
            onApprove={() => run(() => approvePhotos([photo.id]))}
            onReject={(reason) => reject(photo, reason)}
            onUndo={() => run(() => undoRejectPhotos([photo.id]), 'undoFailed')}
          />
        ))}
      </ul>

      {error && (
        <p className={css.error} role="alert">
          {error}
        </p>
      )}

      <div className={css.actions}>
        {pending.length > 1 && (
          <button type="button" className={css.secondary} disabled={busy} onClick={() => run(() => approvePhotos(pending.map((p) => p.id)))}>
            {d('approveAll', { count: pending.length })}
          </button>
        )}
        {approved.length > 1 && (
          <label>
            <input
              type="checkbox"
              checked={picked.length === approved.length}
              onChange={(event) => setSelected(event.target.checked ? new Set(approved.map((photo) => photo.id)) : new Set())}
            />{' '}
            {d('selectAll')}
          </label>
        )}
        {approved.length > 0 && (
          <>
            {/* aria-disabled, not disabled: it stays reachable, so its reason is read out. */}
            <button
              type="button"
              className={css.primary}
              aria-disabled={Boolean(blocked) || busy}
              aria-describedby={blocked ? hintId : undefined}
              onClick={() => !blocked && !busy && setDialog({ recipient: customer, changed: false, error: '' })}
            >
              {picked.length === 0 ? d('sendNone') : picked.length === 1 ? d('sendOne') : d('sendMany', { count: picked.length })}
            </button>
            {blocked && (
              <span id={hintId} className={css.hint}>
                {blocked}
              </span>
            )}
          </>
        )}
      </div>

      {preview !== null && (
        <Lightbox photos={previewPhotos} index={preview} onIndex={setPreview} onClose={() => setPreview(null)} d={d} />
      )}

      {dialog && (
        <SendDialog
          recipient={dialog.recipient}
          count={picked.length}
          changed={dialog.changed}
          error={dialog.error}
          busy={busy}
          d={d}
          onConfirm={confirmSend}
          onCancel={() => setDialog(null)}
        />
      )}
    </article>
  );
}
