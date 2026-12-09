// src/components/RequireWarehouse/RequireWarehouse.jsx
import { Navigate, useLocation } from 'react-router-dom';
import Loading from '../Loading/Loading';
import EnterWarehouse from './EnterWarehouse';
import LockScreen from './LockScreen';
import { useAuth } from '../../auth/useAuth';
import { TWO_FACTOR_PATH, needsTwoFactor } from '../../auth/twoFactor';

/**
 * The guard in front of /warehouse: the floor, and the office as well.
 *
 * Office staff are let in because the intake sheets are theirs to read too,
 * and the handover e-mail links here for everybody. The server agrees -
 * IsWarehouseOrStaff is what answers every request these pages make.
 *
 * Presentation only, like RequireStaff. A customer who edits this away still
 * gets a 403 from every route behind it.
 */
export default function RequireWarehouse({ children }) {
  const { isAuthenticated, isChecking, user } = useAuth();
  const location = useLocation();

  if (isChecking) return <Loading />;

  if (!isAuthenticated) {
    return (
      <Navigate
        // The warehouse's own sign-in page (e-mail and PIN); it links on to
        // the ordinary /login for office staff, who use a password.
        to="/warehouse/login"
        replace
        // The query string too: /warehouse/intake?sheet=41 from the handover
        // e-mail should still open that sheet after signing in.
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }

  // Signed in with a password, but the authenticator code is still to come.
  if (needsTwoFactor(user)) {
    return <Navigate to={TWO_FACTOR_PATH} replace state={{ from: `${location.pathname}${location.search}` }} />;
  }

  // Also somebody whose warehouse access has been switched off.
  if (user?.warehouseBlocked || (!user?.isStaff && !user?.isWarehouse)) {
    return <Navigate to="/" replace />;
  }

  if (!user?.isStaff && !user?.warehouseUnlocked) {
    // Signed in with a password and still without a PIN: choose one (twice)
    // before anything else. The server keeps the warehouse shut until then.
    if (user?.pinSetupRequired) {
      if (location.pathname === '/warehouse/pin') return children;
      return (
        <Navigate
          to="/warehouse/pin"
          replace
          state={{ from: `${location.pathname}${location.search}` }}
        />
      );
    }
    // Locked after sitting idle: the PIN opens it again.
    if (user?.canUnlockWithPin) return <LockScreen />;
    // A warehouse worker already signed in on the website: straight in, no
    // second login. EnterWarehouse tells the server, which decides.
    return <EnterWarehouse />;
  }

  // Signed in with a PIN a manager generated: their own PIN first. The
  // server refuses every warehouse request until then anyway; this just
  // takes them to the page that fixes it instead of a page full of errors.
  if (user?.mustChangePin && location.pathname !== '/warehouse/pin') {
    return (
      <Navigate
        to="/warehouse/pin"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }

  return children;
}
