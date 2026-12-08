// src/pages/Dashboard/HelpdeskTickets.jsx
//
// The "Tickets" tab of the AI Helpdesk page: find a ticket, give it to an
// employee, change its status and answer it. A ticket is also a message on the
// Messages page, so a reply from either place is the same reply.

import { useEffect, useState } from 'react';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import HelpDialog from '../../components/HelpDialog/HelpDialog';
import Loading from '../../components/Loading/Loading';
import { listAssignees, listTickets, replyToTicket, updateTicket } from '../../api/helpdesk';
import { formatDateTime } from './format';
import { Chip, Field, Group } from './sheet';
import { Banner, Empty, FilterSelect, Pagination, SearchInput, StatusBadge, Toolbar } from './ui';
import { useCollection } from './useCollection';
import styles from './Dashboard.module.css';
import { usePageText } from './usePageText';

const STATUSES = ['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'];
const TONES = {
  open: 'attention',
  in_progress: 'progress',
  waiting_customer: 'neutral',
  resolved: 'done',
  closed: 'neutral',
};

/** One ticket in a pop-up. Mounted per ticket, so the reply box starts empty. */
function TicketDialog({ ticket, assignees, onChanged, onClose }) {
  const d = usePageText('helpdesk');
  const c = usePageText('common');
  const [reply, setReply] = useState('');
  const [replyState, setReplyState] = useState('idle'); // 'idle' | 'sending' | 'sent' | 'failed'
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function change(changes) {
    setSaving(true);
    setError('');
    try {
      onChanged(await updateTicket(ticket.id, changes));
    } catch {
      setError(c('changeFailed'));
    } finally {
      setSaving(false);
    }
  }

  async function send() {
    setReplyState('sending');
    try {
      const updated = await replyToTicket(ticket.id, reply.trim());
      onChanged(updated);
      // The server keeps the reply even when the e-mail fails.
      if (updated.replies.at(-1)?.sent) {
        setReply('');
        setReplyState('sent');
      } else {
        setReplyState('failed');
      }
    } catch {
      setReplyState('failed');
    }
  }

  const { customer } = ticket;

  return (
    <HelpDialog
      open
      wide
      onClose={onClose}
      title={`${ticket.number} · ${ticket.subject}`}
      closeLabel={c('close')}
      doneLabel={c('close')}
    >
      <Group title={d('customer')}>
        <Field label={d('name')}>{customer.name}</Field>
        <Field label={d('accountId')}>{customer.id ?? <Chip tone="off">{d('none')}</Chip>}</Field>
        <Field label={d('customerCode')}>{customer.code || <Chip tone="off">{d('none')}</Chip>}</Field>
        <Field label={c('email')}>
          <a className={styles.link} href={`mailto:${customer.email}`}>
            {customer.email}
          </a>
        </Field>
        <Field label={d('phone')}>
          {customer.phone ? (
            <a className={styles.link} href={`tel:${customer.phone.replace(/[^+\d]/g, '')}`}>
              {customer.phone}
            </a>
          ) : (
            <Chip tone="off">{d('none')}</Chip>
          )}
        </Field>
      </Group>

      <Group title={d('ticket')}>
        <Field label={d('created')}>{formatDateTime(ticket.created_at)}</Field>
        <Field label={d('reference')}>{ticket.reference || <Chip tone="off">{d('none')}</Chip>}</Field>
        <Field label={d('statusLabel')}>
          <select
            className={styles.select}
            aria-label={d('statusLabel')}
            value={ticket.status}
            disabled={saving}
            onChange={(event) => change({ status: event.target.value })}
          >
            {STATUSES.map((value) => (
              <option key={value} value={value}>
                {d(`status.${value}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={d('colAssigned')}>
          <select
            className={styles.select}
            aria-label={d('colAssigned')}
            value={ticket.assigned_to ?? ''}
            disabled={saving}
            onChange={(event) => change({ assigned_to: event.target.value ? Number(event.target.value) : null })}
          >
            <option value="">{d('nobody')}</option>
            {assignees.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={d('problem')} wide>
          <div className={styles.bkQuote}>{ticket.description}</div>
        </Field>
      </Group>
      <Banner tone="error">{error}</Banner>

      {ticket.transcript.length > 0 && (
        <Group title={d('chatHistory')}>
          <Field label={d('conversation')} wide>
            <ol className={styles.replyList}>
              {ticket.transcript.map((line, index) => (
                <li key={index} className={styles.replyItem}>
                  <p className={styles.replyMeta}>{d(line.role === 'user' ? 'roleUser' : 'roleAssistant')}</p>
                  <div className={styles.bkQuote}>{line.content}</div>
                </li>
              ))}
            </ol>
          </Field>
        </Group>
      )}

      <Group title={d('replies')}>
        {ticket.replies.length > 0 && (
          <Field label={d('replies')} wide>
            <ol className={styles.replyList}>
              {ticket.replies.map((item) => (
                <li key={item.id} className={styles.replyItem}>
                  <p className={styles.replyMeta}>
                    {item.from_customer ? customer.name : item.author_name} · {formatDateTime(item.created_at)}{' '}
                    {item.from_customer ? (
                      <Chip tone="off">{d('fromCustomer')}</Chip>
                    ) : (
                      <Chip tone={item.sent ? 'good' : 'bad'}>{d(item.sent ? 'sent' : 'notSent')}</Chip>
                    )}
                  </p>
                  <div className={styles.bkQuote}>{item.body}</div>
                </li>
              ))}
            </ol>
          </Field>
        )}
        <Field label={d('writeReply')} wide>
          <textarea
            className={styles.replyInput}
            rows={5}
            maxLength={10000}
            aria-label={d('writeReply')}
            value={reply}
            onChange={(event) => {
              setReply(event.target.value);
              if (replyState !== 'sending') setReplyState('idle');
            }}
          />
          <span className={styles.bkActions}>
            <button
              type="button"
              className={`${styles.bkAction} ${styles.bkActionDone}`}
              disabled={replyState === 'sending' || !reply.trim()}
              onClick={send}
            >
              {d(replyState === 'sending' ? 'sending' : 'sendReply')}
            </button>
          </span>
          {replyState === 'sent' && <Banner tone="success">{d('replySent')}</Banner>}
          {replyState === 'failed' && <Banner tone="error">{d('replyFailed')}</Banner>}
        </Field>
      </Group>
    </HelpDialog>
  );
}

export default function HelpdeskTickets({ initialSearch }) {
  const d = usePageText('helpdesk');
  const list = useCollection(listTickets, { status: '', assigned: '' }, initialSearch);
  const [assignees, setAssignees] = useState([]);
  const [openId, setOpenId] = useState(null);
  const open = list.rows.find((ticket) => ticket.id === openId) ?? null;

  useEffect(() => {
    let cancelled = false;
    listAssignees().then(
      (rows) => !cancelled && setAssignees(rows),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      <Toolbar>
        <SearchInput
          value={list.searchInput}
          onChange={list.setSearchInput}
          label={d('searchTickets')}
          placeholder={d('searchTicketsPlaceholder')}
        />
        <FilterSelect
          label={d('statusLabel')}
          value={list.filters.status}
          onChange={(value) => list.setFilter('status', value)}
          options={STATUSES.map((value) => ({ value, label: d(`status.${value}`) }))}
        />
        <FilterSelect
          label={d('assignedLabel')}
          value={list.filters.assigned}
          onChange={(value) => list.setFilter('assigned', value)}
          options={[
            { value: 'me', label: d('assignedMe') },
            { value: 'none', label: d('assignedNone') },
          ]}
        />
      </Toolbar>

      {list.state === 'loading' && <Loading inline />}
      {list.state === 'error' && <ConnectionError inline onRetry={list.reload} />}

      {list.state === 'ready' &&
        (list.rows.length === 0 ? (
          <Empty>{d('noTickets')}</Empty>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{d('colTicket')}</th>
                  <th scope="col">{d('colCustomer')}</th>
                  <th scope="col">{d('statusLabel')}</th>
                  <th scope="col">{d('colAssigned')}</th>
                  <th scope="col">{d('colUpdated')}</th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((ticket) => (
                  <tr key={ticket.id} className={styles.rowOpens} onClick={() => setOpenId(ticket.id)}>
                    <td>
                      <div className={styles.primaryCell}>{ticket.subject}</div>
                      {/* A real button, so the keyboard can open it too. */}
                      <button type="button" className={styles.linkButton} aria-haspopup="dialog">
                        {d('open')} {ticket.number}
                      </button>
                    </td>
                    <td>
                      {ticket.customer.name}
                      <div className={styles.mutedCell}>{ticket.customer.email}</div>
                    </td>
                    <td>
                      <StatusBadge tone={TONES[ticket.status]}>{d(`status.${ticket.status}`)}</StatusBadge>
                    </td>
                    <td>{ticket.assigned_to_name || <span className={styles.mutedCell}>{d('nobody')}</span>}</td>
                    <td className={styles.dateCell}>{formatDateTime(ticket.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      {open && (
        <TicketDialog
          key={open.id}
          ticket={open}
          assignees={assignees}
          onChanged={list.replaceRow}
          onClose={() => setOpenId(null)}
        />
      )}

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
