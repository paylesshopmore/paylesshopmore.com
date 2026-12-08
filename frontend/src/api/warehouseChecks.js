// src/api/warehouseChecks.js
//
// The warehouse assistant's checks (backend warehouse/checks.py): possible
// duplicates, goods without a customer, missing measurements, needs invoice.

import { request } from './client';

/** {duplicates, unassigned, measurements, invoices}; null = not for you. */
export const getCheckCounts = ({ background = false } = {}) =>
  request('/staff/warehouse/checks/', { background });

/** @returns {Promise<{count: number, results: object[]}>} */
export const getCheckList = (name) => request(`/staff/warehouse/checks/${name}/`);

/** Records already holding this courier and tracking number. */
export const findDuplicates = ({ trackingNumber, courier, sheetId }) => {
  const query = new URLSearchParams({ tracking_number: trackingNumber, courier, sheet: sheetId });
  return request(`/staff/warehouse/duplicates/?${query}`);
};

/** @param {'duplicate_flagged'|'multi_piece'|'not_duplicate'|'duplicate'} decision */
export const decideDuplicate = (sheetId, decision, other) =>
  request(`/staff/intake/${sheetId}/duplicate-decision/`, {
    method: 'POST',
    body: other ? { decision, other } : { decision },
  });

/** Who the goods may belong to, and why. Links nothing. */
export const suggestCustomers = (sheetId) =>
  request(`/staff/intake/${sheetId}/suggest-customer/`, { method: 'POST' });
