// src/auth/home.js
//
// Where a signed-in user's "home" is. Shared by the login page (where to go
// after signing in) and RedirectIfSignedIn (where to send somebody who opens
// the login page while already signed in), so the two cannot disagree.

/**
 * A warehouse worker as opposed to the office, a manager or an admin: somebody
 * the profile page is not for, whose place is the warehouse app.
 */
export function isFloorWorker(profile) {
  return Boolean(profile?.isWarehouse && !profile?.isStaff && !profile?.isWarehouseManager);
}

/**
 * Where somebody lands after signing in. A warehouse worker goes to the
 * warehouse login (their PIN); a warehouse manager straight to the warehouse. An admin lands on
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
  if (isFloorWorker(profile)) {
    // Already in (a PIN or code sign-in): the warehouse. Signed in with a
    // password only: the warehouse's own sign-in page, where the PIN opens it
    // and takes them on to /warehouse (a worker still choosing a PIN goes on
    // to /warehouse/pin from there). It never loops: that page sends a worker
    // who is in straight on.
    return profile.warehouseUnlocked ? '/warehouse' : '/warehouse/login';
  }
  if (profile?.isWarehouse && !profile?.isStaff) return '/warehouse';
  if (profile?.isAdmin) return '/profile';
  // Office staff keep their profile inside the warehouse - unless their
  // warehouse access is switched off.
  if (profile?.isStaff) return profile.warehouseBlocked ? '/profile' : '/warehouse/profile';
  return '/profile';
}
