// src/components/RequireWarehouse/EnterWarehouse.jsx
//
// A warehouse worker who is already signed in walks into the warehouse without
// logging in again: tell the server (it records the entry and starts the
// warehouse's short idle timeout), then reload who we are. RequireWarehouse
// shows the page once the session says it is open. If the server says no, the
// e-mail + PIN sign-in is the way in.

import { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import Loading from '../Loading/Loading';
import { enterWarehouse } from '../../api/profile';
import { useAuth } from '../../auth/useAuth';

export default function EnterWarehouse() {
  const { refreshUser } = useAuth();
  const location = useLocation();
  const [refused, setRefused] = useState(false);
  // Asked once, also when React runs the effect twice in development.
  const asked = useRef(false);

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    enterWarehouse()
      .then(() => refreshUser())
      .catch(() => setRefused(true));
  }, [refreshUser]);

  if (refused) {
    return (
      <Navigate
        to="/warehouse/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }
  return <Loading />;
}
