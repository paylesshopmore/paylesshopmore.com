// src/api/myRequests.js
//
// The signed-in customer's quote requests, with our answers, for "My
// requests" on the profile page (backend enquiries/customer_views.py). The
// server decides whose they are from the session.

import { toMyOffer } from './offers';
import { request } from './client';

export async function listMyRequests() {
  const data = await request('/my-requests/?page_size=100');
  return (data.results ?? data).map((row) => ({
    id: row.id,
    destination: row.destination,
    message: row.message,
    // 'new', 'quoted', 'accepted' or 'declined'.
    status: row.status,
    createdAt: row.created_at,
    replies: row.replies.map((reply) => ({
      id: reply.id,
      body: reply.body,
      sentAt: reply.sent_at,
      authorName: reply.author_name,
    })),
    offers: row.offers.map(toMyOffer),
  }));
}
