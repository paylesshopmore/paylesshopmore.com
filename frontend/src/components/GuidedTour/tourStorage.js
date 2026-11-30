// src/components/GuidedTour/tourStorage.js
//
// Remembers, in this browser, which guided tours (GuidedTour.jsx) have been
// seen, so a tour opens by itself only the first time.
//
// localStorage throws in private windows and when site data is blocked, so
// every call is wrapped. The tour is then remembered in memory instead: it
// opens once per visit rather than every time.

const seenThisVisit = new Set();

/** @param {string} key  the tour's own key, e.g. "plsm-tour-...-v1" */
export function hasSeenTour(key) {
  if (seenThisVisit.has(key)) return true;
  try {
    return window.localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

export function markTourSeen(key) {
  try {
    window.localStorage.setItem(key, 'true');
  } catch {
    // Only when it cannot be saved: otherwise localStorage is the one answer,
    // and clearing it (to see the tour again) works without a reload.
    seenThisVisit.add(key);
  }
}
