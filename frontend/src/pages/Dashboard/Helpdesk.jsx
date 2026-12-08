// src/pages/Dashboard/Helpdesk.jsx
//
// CONNECTED PAGES  (the whole map: docs/WEBSITE-MAP.md)
//   Address:      /dashboard/helpdesk
//   Who can open: office staff; warehouse managers see only the knowledge base
//                 and the contact details and hours
//   Links to:     nothing
//   Linked from:  the dashboard sidebar, Messages (a message that is a ticket)
//   Backend:      api/helpdesk.js
//
// The page is only the tab row; each tab is its own file next to this one.

import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/useAuth';
import HelpdeskConversations from './HelpdeskConversations';
import HelpdeskKnowledge from './HelpdeskKnowledge';
import HelpdeskSettings from './HelpdeskSettings';
import HelpdeskTickets from './HelpdeskTickets';
import { canManageWarehouse, isManagerOnly } from './managerAccess';
import styles from './Dashboard.module.css';
import { usePageText } from './usePageText';

export default function Helpdesk() {
  const { user } = useAuth();
  const d = usePageText('helpdesk');
  const [params] = useSearchParams();

  // Tickets and chats hold customers' data: office only (the server agrees).
  const tabs = isManagerOnly(user)
    ? ['knowledge', 'settings']
    : ['tickets', 'conversations', 'knowledge', 'settings'];
  const [tab, setTab] = useState(tabs[0]);
  const canEdit = canManageWarehouse(user);

  return (
    <>
      <header className={styles.head}>
        <h1 className={styles.title}>{d('title')}</h1>
        <p className={styles.subtitle}>{d('subtitle')}</p>
      </header>

      <div className={`${styles.reportTabs} ${styles.helpdeskTabs}`} role="group" aria-label={d('tabsLabel')}>
        {tabs.map((id) => (
          <button
            key={id}
            type="button"
            className={tab === id ? `${styles.reportTab} ${styles.reportTabActive}` : styles.reportTab}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {d(`tabs.${id}`)}
          </button>
        ))}
      </div>

      {tab === 'tickets' && <HelpdeskTickets initialSearch={params.get('search') ?? ''} />}
      {tab === 'conversations' && <HelpdeskConversations />}
      {tab === 'knowledge' && <HelpdeskKnowledge canEdit={canEdit} />}
      {tab === 'settings' && <HelpdeskSettings canEdit={canEdit} />}
    </>
  );
}
