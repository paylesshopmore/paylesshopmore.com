// src/auth/home.js
//
// Where a signed-in user's "home" is. Shared by the login page (where to go
// after signing in) and RedirectIfSignedIn (where to send somebody who opens
// the login page while already signed in), so the two cannot disagree.

/**
 * Where somebody lands after signing in. A warehouse worker or manager goes
 * straight to the warehouse, whichever way they signed in. An admin lands on
 * the profile page with a "Dashboard" button at the top. The rest of the office
 * lands on its own profile, because /profile sends them there anyway
 * (CustomerProfile in App.jsx).
 *
 * @param {object} profile the signed-in user
 * @param {'password' | 'code'} method how they signed in
 */
export function homeFor(profile) {
  if (profile?.role === 'driver') return '/driver';
  // A warehouse manager runs the floor from their own computer: no PIN step.
  if (profile?.isWarehouseManager && !profile?.isStaff) return '/warehouse';
  if (profile?.isWarehouse && !profile?.isStaff) {
    // Straight to the floor, whichever way they signed in. A worker still
    // choosing a PIN is sent to /warehouse/pin first (Login.jsx), and one whose
    // session is locked is asked for the PIN there (RequireWarehouse).
    return '/warehouse';
  }
  if (profile?.isAdmin) return '/profile';
  // Office staff keep their profile inside the warehouse - unless their
  // warehouse access is switched off.
  if (profile?.isStaff) return profile.warehouseBlocked ? '/profile' : '/warehouse/profile';
  return '/profile';
}
