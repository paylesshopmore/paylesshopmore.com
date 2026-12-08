// src/api/support.js
//
// The customer's side of the helpdesk (backend helpdesk/views.py): how to
// reach a person, and the signed-in customer's own support tickets. The
// server decides whose tickets they are from the session.

import { request } from './client';

/** Contact details, opening hours and whether a person is there now. Public. */
export function getSupportInfo() {
  return request('/support/info/', { silentAuthFailure: true });
}

/** The FAQ questions an admin added on the dashboard. Public. */
export function getManagedFaq() {
  return request('/support/faq/', { silentAuthFailure: true });
}

export function listMyTickets() {
  return request('/support/tickets/', { silentAuthFailure: true, background: true });
}

/** The package and booking numbers the customer can attach to a ticket. */
export function listMyReferences() {
  return request('/support/tickets/references/');
}

/**
 * @param {{ subject: string, description: string, reference?: string,
 *   conversationId?: string, language: string }} ticket
 */
export function createTicket({ subject, description, reference, conversationId, language }) {
  return request('/support/tickets/', {
    method: 'POST',
    body: {
      subject,
      description,
      reference: reference || '',
      conversation_id: conversationId || null,
      language,
    },
  });
}

export function replyToMyTicket(id, body) {
  return request(`/support/tickets/${id}/messages/`, { method: 'POST', body: { body } });
}
