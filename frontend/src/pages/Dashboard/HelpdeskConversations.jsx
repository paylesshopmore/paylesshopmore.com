// src/pages/Dashboard/HelpdeskConversations.jsx
//
// The "AI conversations" tab: read back what customers asked and what the AI
// answered. Read-only. "Needs attention" shows the chats where a person was
// wanted or the customer was not happy - good places to find facts that are
// missing from the knowledge base.

import { useState } from 'react';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import HelpDialog from '../../components/HelpDialog/HelpDialog';
import Loading from '../../components/Loading/Loading';
import { listConversations } from '../../api/helpdesk';
import { formatDateTime } from './format';
import { Field, Group } from './sheet';
import { Empty, FilterSelect, Pagination, SearchInput, StatusBadge, Toolbar } from './ui';
import { useCollection } from './useCollection';
import styles from './Dashboard.module.css';
import { usePageText } from './usePageText';

export default function HelpdeskConversations() {
  const d = usePageText('helpdesk');
  const c = usePageText('common');
  const list = useCollection(listConversations, { flagged: '' });
  const [openId, setOpenId] = useState(null);
  const open = list.rows.find((conversation) => conversation.id === openId) ?? null;

  const flags = (conversation) => (
    <span className={styles.sortChips}>
      {conversation.needs_human && <StatusBadge tone="attention">{d('needsHuman')}</StatusBadge>}
      {conversation.unhappy && <StatusBadge tone="off">{d('unhappy')}</StatusBadge>}
    </span>
  );

  return (
    <>
      <Toolbar>
        <SearchInput value={list.searchInput} onChange={list.setSearchInput} label={d('searchChats')} />
        <FilterSelect
          label={d('flaggedLabel')}
          value={list.filters.flagged}
          onChange={(value) => list.setFilter('flagged', value)}
          options={[{ value: '1', label: d('flaggedOnly') }]}
        />
      </Toolbar>

      {list.state === 'loading' && <Loading inline />}
      {list.state === 'error' && <ConnectionError inline onRetry={list.reload} />}

      {list.state === 'ready' &&
        (list.rows.length === 0 ? (
          <Empty>{d('noChats')}</Empty>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{d('colQuestion')}</th>
                  <th scope="col">{d('colWho')}</th>
                  <th scope="col">{d('colFlags')}</th>
                  <th scope="col">{d('colUpdated')}</th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((conversation) => (
                  <tr key={conversation.id} className={styles.rowOpens} onClick={() => setOpenId(conversation.id)}>
                    <td>
                      <div className={styles.excerpt}>{conversation.first_question}</div>
                      <button type="button" className={styles.linkButton} aria-haspopup="dialog">
                        {d('open')}
                      </button>
                    </td>
                    <td>{conversation.customer_name || d('visitor')}</td>
                    <td>{flags(conversation)}</td>
                    <td className={styles.dateCell}>{formatDateTime(conversation.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      {open && (
        <HelpDialog
          open
          wide
          onClose={() => setOpenId(null)}
          title={open.customer_name || d('visitor')}
          closeLabel={c('close')}
          doneLabel={c('close')}
        >
          {flags(open)}
          <Group title={d('conversation')}>
            <Field label={formatDateTime(open.created_at)} wide>
              <ol className={styles.replyList}>
                {open.messages.map((message, index) => (
                  <li key={index} className={styles.replyItem}>
                    <p className={styles.replyMeta}>
                      {d(message.role === 'user' ? 'roleUser' : 'roleAssistant')} · {formatDateTime(message.at)}
                    </p>
                    {/* Plain text: a stranger may have written this. */}
                    <div className={styles.bkQuote}>{message.content}</div>
                  </li>
                ))}
              </ol>
            </Field>
            {open.tickets.length > 0 && (
              <Field label={d('ticketsFromChat')} wide>
                {open.tickets.map((ticket) => ticket.number).join(', ')}
              </Field>
            )}
          </Group>
        </HelpDialog>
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
