// src/api/dailyReport.js
//
// The saved morning report (backend dailyreport/). Read only.

import { request } from './client';

/**
 * @param {string} [date] "YYYY-MM-DD"; left out = the latest report
 * @returns {Promise<{can_browse: boolean, dates: string[], run_time: string, report: object|null}>}
 */
export const getDailyReport = (date) => request(`/staff/daily-report/${date ? `?date=${date}` : ''}`);
