// src/api/helpdesk.js
//
// The dashboard's AI Helpdesk page, /api/staff/helpdesk/ (backend
// helpdesk/staff_views.py). The server decides who may read and change what.

import { request } from './client';

const BASE = '/staff/helpdesk';

/** Turns `{ status: 'open', search: '' }` into `?status=open`, dropping blanks. */
function query(params) {
  const search = new URLSearchParams(
    Object.entries(params).filter(([, value]) => value !== '' && value !== undefined && value !== null),
  ).toString();
  return search ? `?${search}` : '';
}

/** A paged answer in the shape useCollection expects. */
const toPage = (data) => ({
  results: data?.results ?? [],
  count: data?.count ?? 0,
  hasNext: Boolean(data?.next),
  hasPrevious: Boolean(data?.previous),
});

export const listTickets = async (filters) => toPage(await request(`${BASE}/tickets/${query(filters)}`));

/** @param {{ status?: string, assigned_to?: number|null }} changes */
export const updateTicket = (id, changes) =>
  request(`${BASE}/tickets/${id}/`, { method: 'PATCH', body: changes });

export const replyToTicket = (id, body) =>
  request(`${BASE}/tickets/${id}/reply/`, { method: 'POST', body: { body } });

export const listAssignees = () => request(`${BASE}/assignees/`);

export const listConversations = async (filters) =>
  toPage(await request(`${BASE}/conversations/${query(filters)}`));

export const listKnowledge = () => request(`${BASE}/knowledge/`);

/** Creates the entry, or updates it when it has an id. */
export const saveKnowledge = ({ id, ...entry }) =>
  request(id ? `${BASE}/knowledge/${id}/` : `${BASE}/knowledge/`, {
    method: id ? 'PATCH' : 'POST',
    body: entry,
  });

export const deleteKnowledge = (id) => request(`${BASE}/knowledge/${id}/`, { method: 'DELETE' });

export const getHelpdeskSettings = () => request(`${BASE}/settings/`);

export const saveHelpdeskSettings = (settings) =>
  request(`${BASE}/settings/`, { method: 'PUT', body: settings });
