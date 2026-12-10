// src/api/warehouse.js
//
// The warehouse floor's package operations: scan, measure, pack, report
// damage, and the activity trail they leave. All under /api/staff/warehouse/,
// open to warehouse workers and the office, and checked on the server - the
// worker is always the signed-in account, never something sent from here.
//
// The shipment list, board and stage moves predate this file and stay in
// api/staff.js.

import { request } from './client';

function query(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === '' || value === null || value === undefined) continue;
    search.set(key, String(value));
  }
  const string = search.toString();
  return string ? `?${string}` : '';
}

function toPage(data) {
  if (Array.isArray(data)) return { results: data, count: data.length };
  return {
    results: data?.results ?? [],
    count: data?.count ?? 0,
    hasNext: Boolean(data?.next),
    hasPrevious: Boolean(data?.previous),
  };
}

const SHIPMENTS = '/staff/warehouse/shipments';

/** Records that the worker scanned this package. Answers with the shipment. */
export async function recordScan(id, code = '') {
  return request(`${SHIPMENTS}/${id}/scanned/`, { method: 'POST', body: { code } });
}

/** Moves the package to a warehouse stage. 403 if the role may not set it. */
export async function moveStage(id, stage) {
  return request(`${SHIPMENTS}/${id}/stage/`, { method: 'POST', body: { stage } });
}

/** Sets the rack/shelf location. Blank clears it. */
export async function setLocation(id, location) {
  return request(`${SHIPMENTS}/${id}/location/`, { method: 'POST', body: { location } });
}

/**
 * Saves a measurement. The server computes volume and dimensional weight.
 *
 * @param {number} id
 * @param {{ weight_kg: string, length_cm: string, width_cm: string, height_cm: string }} values
 * @returns {Promise<{ measurement: object, shipment: object }>}
 */
export async function saveMeasurement(id, values) {
  return request(`${SHIPMENTS}/${id}/measurements/`, { method: 'POST', body: values });
}

export async function listPackageMeasurements(id) {
  return request(`${SHIPMENTS}/${id}/measurements/`);
}

/**
 * @param {number} id
 * @param {{ packaging_type: string, quantity: number, notes?: string }} values
 * @returns {Promise<{ packaging: object, shipment: object }>}
 */
export async function addPackaging(id, values) {
  return request(`${SHIPMENTS}/${id}/packaging/`, { method: 'POST', body: values });
}

export async function listPackagePackaging(id) {
  return request(`${SHIPMENTS}/${id}/packaging/`);
}

/**
 * Files a damage report with up to six photos.
 *
 * @param {number} id
 * @param {{ damage_type: string, description: string, photos: File[] }} report
 * @returns {Promise<{ damage_report: object, shipment: object }>}
 */
export async function reportDamage(id, { damage_type, description, photos = [] }) {
  const body = new FormData();
  body.append('damage_type', damage_type);
  body.append('description', description);
  for (const photo of photos) body.append('photos', photo);
  return request(`${SHIPMENTS}/${id}/damage/`, { method: 'POST', formData: body });
}

/**
 * What warehouse workers may see, as set by an admin (backend
 * warehouse/access.py): { sections, choices, mine, updated_at }.
 * `mine` is what the asking account itself may use.
 */
export async function getWarehouseAccess() {
  return request('/staff/warehouse/access/');
}

/** Admins only. @param {Record<string, boolean>} sections */
export async function saveWarehouseAccess(sections) {
  return request('/staff/warehouse/access/', { method: 'PUT', body: { sections } });
}

/** Photos of a package for its customer (see pages/Warehouse/PackagePhotos.jsx). */
export async function listPackagePhotos(id) {
  return request(`${SHIPMENTS}/${id}/photos/`);
}

/**
 * Uploads photos of a package; returns the package's full photo list.
 * @param {number} id
 * @param {File[]} photos
 */
export async function uploadPackagePhotos(id, photos) {
  const body = new FormData();
  for (const photo of photos) body.append('photos', photo);
  return request(`${SHIPMENTS}/${id}/photos/`, { method: 'POST', formData: body });
}

export async function deletePackagePhoto(id, photoId) {
  return request(`${SHIPMENTS}/${id}/photos/${photoId}/`, { method: 'DELETE' });
}

/** The same photos, on an intake sheet - which may have no customer yet. */
export async function listSheetPhotos(sheetId) {
  return request(`/staff/intake/${sheetId}/package-photos/`);
}

export async function uploadSheetPhotos(sheetId, photos) {
  const body = new FormData();
  for (const photo of photos) body.append('photos', photo);
  return request(`/staff/intake/${sheetId}/package-photos/`, { method: 'POST', formData: body });
}

export async function deleteSheetPhoto(sheetId, photoId) {
  return request(`/staff/intake/${sheetId}/package-photos/${photoId}/`, { method: 'DELETE' });
}

// ---- Package Photo Review (admins and warehouse managers) -------------------

/**
 * Photos grouped per shipment or intake: { results, count, page, has_next }.
 * `state`: needs_action, needs_review, needs_customer, ready_to_send,
 * needs_replacement, sent - or '' for every package.
 */
export async function listPhotoReview({ state = '', search = '', page = 1, sheet = null } = {}) {
  const query = new URLSearchParams({ state, search, page: String(page) });
  // One intake sheet's card only (the Warehouse submissions review panel).
  if (sheet) query.set('sheet', String(sheet));
  return request(`/staff/package-photos/?${query}`);
}

export async function searchPhotoCustomers(q) {
  return request(`/staff/package-photos/customers/?${new URLSearchParams({ q })}`);
}

/** `matchedBy`: how staff recognised the customer ("label scan: ..."), for the intake's record. */
export async function assignPhotos(photos, customer, matchedBy = '') {
  const body = matchedBy ? { photos, customer, matched_by: matchedBy } : { photos, customer };
  return request('/staff/package-photos/assign/', { method: 'POST', body });
}

/** Put a rejection made a moment ago back as it was (the server says when it is too late). */
export async function undoRejectPhotos(photos) {
  return request('/staff/package-photos/undo-reject/', { method: 'POST', body: { photos } });
}

export async function approvePhotos(photos) {
  return request('/staff/package-photos/approve/', { method: 'POST', body: { photos } });
}

export async function rejectPhotos(photos, reason) {
  return request('/staff/package-photos/reject/', { method: 'POST', body: { photos, reason } });
}

/** Call only after the person confirmed: `customer` is who they confirmed. */
export async function sendPhotos(photos, customer) {
  return request('/staff/package-photos/send/', { method: 'POST', body: { photos, customer, confirm: true } });
}

// ---- Warehouse submissions (released intakes and what is left to do) --------

/**
 * Submitted intakes: { results, count, page, has_next, summary, corrections? }.
 * `status`: needs_action (default), needs_review, needs_customer,
 * ready_to_send, sent or all. A warehouse worker gets only their own, plus
 * `corrections` (sheets sent back to them); managers and admins get all.
 */
export async function listSubmissions({ status = 'needs_action', search = '', page = 1 } = {}) {
  const query = new URLSearchParams({ status, search, page: String(page) });
  return request(`/staff/submissions/?${query}`);
}

// ---- The customer's own photos ----------------------------------------------

export async function listMyPackagePhotos() {
  return request('/package-photos/');
}

export async function listPackageDamage(id) {
  return request(`${SHIPMENTS}/${id}/damage/`);
}

/** The package's timeline, oldest first. */
export async function getPackageTimeline(id) {
  return request(`${SHIPMENTS}/${id}/activity/`);
}

/** @param {{ mine?: string, today?: string, package?: number, action?: string, page?: number }} filters */
export async function listActivity(filters) {
  return toPage(await request(`/staff/warehouse/activity/${query(filters)}`));
}

/** @param {{ mine?: string, today?: string, page?: number }} filters */
export async function listMeasurements(filters) {
  return toPage(await request(`/staff/warehouse/measurements/${query(filters)}`));
}

/** @param {{ mine?: string, today?: string, page?: number }} filters */
export async function listPackaging(filters) {
  return toPage(await request(`/staff/warehouse/packaging/${query(filters)}`));
}

/** @param {{ status?: 'open'|'resolved', page?: number }} filters */
export async function listDamageReports(filters) {
  return toPage(await request(`/staff/warehouse/damage/${query(filters)}`));
}

export async function resolveDamageReport(id, note) {
  return request(`/staff/warehouse/damage/${id}/resolve/`, { method: 'POST', body: { note } });
}

export const PACKAGING_TYPES = [
  { value: 'bubble_wrap', label: 'Bubble wrap' },
  { value: 'tape', label: 'Tape' },
  { value: 'box', label: 'Box' },
  { value: 'protection', label: 'Protection' },
  { value: 'other', label: 'Other' },
];

export const DAMAGE_TYPES = [
  { value: 'box_damaged', label: 'Box damaged' },
  { value: 'contents_damaged', label: 'Contents damaged' },
  { value: 'wet_package', label: 'Wet package' },
  { value: 'broken_packaging', label: 'Broken packaging' },
  { value: 'other', label: 'Other' },
];

// Mirrors warehouse/models.py. The server re-checks every one.
export const MEASUREMENT_LIMITS = {
  weight_kg: { min: 0.01, max: 5000, places: 2, unit: 'kg', label: 'Weight' },
  length_cm: { min: 0.1, max: 1500, places: 1, unit: 'cm', label: 'Length' },
  width_cm: { min: 0.1, max: 1500, places: 1, unit: 'cm', label: 'Width' },
  height_cm: { min: 0.1, max: 1500, places: 1, unit: 'cm', label: 'Height' },
};

// IATA volumetric divisor, the same as the server's VOLUMETRIC_DIVISOR.
// Defined once, in utils/volumeWeight.js, and passed on from here.
export { VOLUMETRIC_DIVISOR } from '../utils/volumeWeight';

/** The first server message for a field, if any. */
export function fieldError(error, field) {
  const messages = error?.fields?.[field];
  return Array.isArray(messages) ? messages[0] : messages || '';
}

/**
 * A sentence for the worker from any failed request.
 *
 * @param {object} error
 * @param {string} [fallback] shown when the server gave no reason
 * @param {(key: string) => string} [t] the translator; English without one
 */
export function errorMessage(error, fallback, t) {
  const detail = error?.fields?.detail;
  if (typeof detail === 'string' && detail) return detail;
  if (error?.status === 403) {
    return t ? t('dashboard.flow.errors.notAllowed') : 'Your account is not allowed to do that.';
  }
  if (error?.status === 404) {
    return t ? t('dashboard.flow.errors.notFound') : 'That package could not be found.';
  }
  return fallback ?? (t ? t('dashboard.flow.errors.generic') : 'That did not save. Check the connection and try again.');
}

// ---- The warehouse manager's dashboard (/warehouse/manager) ----------------
// Admins and warehouse managers only; the server refuses everyone else.

/**
 * The overview: counts, who is signed in now, today's work per worker, and
 * the packages that need somebody. See backend warehouse/manager.py.
 */
export async function getManagerStats() {
  return request('/staff/warehouse/manager/stats/');
}

/**
 * One page of the warehouse activity log, newest first.
 * @param {{ worker?: number|string, action?: string, tracking?: string,
 *           package?: number|string, date_from?: string, date_to?: string,
 *           page?: number, options?: boolean }} params
 *   `options: true` also returns the people and actions for the filters.
 */
export async function getManagerActivity(params = {}) {
  const { options, ...rest } = params;
  return request(`/staff/warehouse/manager/activity/${query({ ...rest, options: options ? 1 : '' })}`);
}

/**
 * One page of the manager's review list (warehouse/review.py).
 * @param {{ status?: 'awaiting_review'|'needs_correction'|'approved'|'completed'|'all',
 *           issue?: string, page?: number }} params
 */
export async function getReviewQueue(params = {}) {
  return request(`/staff/warehouse/manager/review/${query(params)}`);
}
