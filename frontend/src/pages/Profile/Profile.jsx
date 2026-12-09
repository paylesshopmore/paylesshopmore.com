// src/pages/Profile/Profile.jsx
//
// CONNECTED PAGES  (the whole map: docs/WEBSITE-MAP.md)
//   Address:      /profile  (and /tracking, which redirects to /profile#tracking)
//   Who can open: anyone signed in (RequireAuth in App.jsx)
//   Links to:     / (Home), /booking, /contact, /dashboard (staff), /warehouse (warehouse workers)
//   Linked from:  the Header account menu, Log in, Sign up, Booking, Home
//   Backend:      api/profile.js, api/booking.js, api/invoices.js, api/auth.js

import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  USING_PLACEHOLDER_DATA,
  changePassword,
  deleteAccount,
  getProfile,
  updateNotifications,
  updateProfile,
} from '../../api/profile';
import MyBookings from './MyBookings';
import MyInvoices from './MyInvoices';
import MyOffers from './MyOffers';
import MyRequests from './MyRequests';
import MyTickets from './MyTickets';
import { listMyTickets } from '../../api/support';
import { listMyRequests } from '../../api/myRequests';
import { useLiveList, useMyInvoices } from './useMyInvoices';
import { listMyOffers } from '../../api/offers';
import NextSteps from './NextSteps';
import WarehousePinCard from './WarehousePinCard';
import MyPackagePhotos from './MyPackagePhotos';
import Shipments from './Shipments';
import { AUTH_ERRORS } from '../../api/auth';
import { useAuth } from '../../auth/useAuth';
import { homeFor, isFloorWorker } from '../../auth/home';
import Loading from '../../components/Loading/Loading';
import ConnectionError from '../../components/ConnectionError/ConnectionError';
import TrackingPanel from '../../components/TrackingPanel/TrackingPanel';
import TrackedOrder from './TrackedOrder';
import PreAlerts from './PreAlerts';
import WarehouseAddressCard from './WarehouseAddressCard';
import { useLanguage } from '../../i18n/useLanguage';
import TwoFactorCard from './TwoFactorCard';
import styles from './Profile.module.css';
import { sanitizePhone } from '../../utils/phone';
import { intlLanguage } from '../../i18n/dateLocale';

// Destinations we ship to. Values are ISO codes so the server never has to
// parse a display name.


// The e-mail switches under "Meldingen". Only shipping updates: the offers
// and newsletter switches were removed, as the company does not send those.
const NOTIFICATION_KEYS = ['shipping'];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MIN_PASSWORD_LENGTH = 12;

const EMPTY_PASSWORDS = {
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
};

// Both validators return translation keys, so an error on screen follows the
// visitor when they switch language.
function validateDetails({ firstName, lastName, email }) {
  const errors = {};

  if (!firstName.trim()) errors.firstName = 'profile.errors.firstNameRequired';
  if (!lastName.trim()) errors.lastName = 'profile.errors.lastNameRequired';

  if (!email.trim()) errors.email = 'profile.errors.emailRequired';
  else if (!EMAIL_PATTERN.test(email.trim()))
    errors.email = 'profile.errors.emailInvalid';

  return errors;
}

function validatePasswords({ currentPassword, newPassword, confirmPassword }) {
  const errors = {};

  if (!currentPassword) errors.currentPassword = 'profile.errors.currentRequired';

  if (newPassword.length < MIN_PASSWORD_LENGTH)
    errors.newPassword = 'profile.errors.passwordShort';

  if (newPassword !== confirmPassword)
    errors.confirmPassword = 'profile.errors.confirmMismatch';

  return errors;
}

const FAILURE_KEYS = {
  [AUTH_ERRORS.NOT_IMPLEMENTED]: 'profile.notImplemented',
  [AUTH_ERRORS.VALIDATION]: 'profile.errors.currentRequired',
  [AUTH_ERRORS.INVALID_CREDENTIALS]: 'profile.errors.currentRequired',
  [AUTH_ERRORS.UNAVAILABLE]: 'profile.errors.offline',
  [AUTH_ERRORS.UNAUTHENTICATED]: 'profile.errors.offline',
};

// Initials for the avatar circle: "Voorbeeld Klant" becomes "VK".
function initialsOf(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

// One per section, so a glance down the page tells the sections apart. Same
// family as the rest of the site: 24-box, no fill, 1.9 stroke, round caps.
function SectionIcon({ name }) {
  const paths = {
    details: (
      <>
        <circle cx="12" cy="8" r="3.8" />
        <path d="M4.5 20v-1.6A4.9 4.9 0 0 1 9.4 13.5h5.2a4.9 4.9 0 0 1 4.9 4.9V20" />
      </>
    ),
    address: (
      <>
        <path d="M12 2.5a7 7 0 0 1 7 7c0 5-7 12-7 12s-7-7-7-12a7 7 0 0 1 7-7Z" />
        <circle cx="12" cy="9.5" r="2.6" />
      </>
    ),
    // The warehouse address card: the same map pin.
    'warehouse-address': (
      <>
        <path d="M12 2.5a7 7 0 0 1 7 7c0 5-7 12-7 12s-7-7-7-12a7 7 0 0 1 7-7Z" />
        <circle cx="12" cy="9.5" r="2.6" />
      </>
    ),
    tracking: (
      <>
        <circle cx="10.5" cy="10.5" r="6" />
        <path d="m15 15 5.5 5.5" />
        <path d="M8 10.5h5M10.5 8v5" />
      </>
    ),
    // A camera, for "Package Photos".
    photos: (
      <>
        <path d="M4 8h3l1.5-2.5h7L17 8h3v11H4Z" />
        <circle cx="12" cy="13" r="3.4" />
      </>
    ),
    shipments: (
      <>
        <path d="M3 8.5 12 4l9 4.5v7L12 20l-9-4.5Z" />
        <path d="M3 8.5 12 13l9-4.5" />
        <path d="M12 13v7" />
      </>
    ),
    bookings: (
      <>
        <rect x="5" y="4" width="14" height="17" rx="2" />
        <path d="M9 4V2.8h6V4" />
        <path d="m8.5 12.5 2.2 2.2 4.8-4.8" />
      </>
    ),
    requests: (
      <>
        <path d="M4 5.500h16v11H9l-5 4Z" />
        <path d="M8 9.500h8M8 12.800h5" />
      </>
    ),
    support: (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <circle cx="12" cy="12" r="3.5" />
        <path d="m6 6 3.5 3.5M18 6l-3.5 3.5M6 18l3.5-3.5M18 18l-3.5-3.5" />
      </>
    ),
    offers: (
      <>
        <path d="M20 12.5 12.5 20 4 11.500V4h7.500Z" />
        <circle cx="8.500" cy="8.500" r="1.400" />
      </>
    ),
    invoices: (
      <>
        <path d="M6 3h9l3.5 3.5V21H6Z" />
        <path d="M14.6 3v3.9h3.9" />
        <path d="M9 12h6" />
        <path d="M9 16h4" />
      </>
    ),
    'warehouse-pin': (
      <>
        <rect x="4.5" y="4" width="15" height="16" rx="2.5" />
        <path d="M8.5 9h.01M12 9h.01M15.5 9h.01M8.5 12.5h.01M12 12.5h.01M15.5 12.5h.01M12 16h.01" />
      </>
    ),
    password: (
      <>
        <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
        <path d="M8 10.5V7.2a4 4 0 0 1 8 0v3.3" />
        <circle cx="12" cy="15.5" r="1.2" />
      </>
    ),
    notifications: (
      <>
        <path d="M6 10a6 6 0 0 1 12 0c0 4 1.5 5.5 1.5 5.5h-15S6 14 6 10Z" />
        <path d="M10 18.5a2 2 0 0 0 4 0" />
      </>
    ),
    danger: (
      <>
        <path d="M12 3.5 21 19H3Z" />
        <path d="M12 10v4" />
        <circle cx="12" cy="16.6" r=".9" fill="currentColor" stroke="none" />
      </>
    ),
  };

  return (
    <svg
      className={styles.sectionIcon}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

// The order they appear in, for the side navigation.
const SECTIONS = [
  { id: 'details', labelKey: 'profile.sections.details' },
  // The warehouse address to order to - see WarehouseAddressCard.jsx.
  { id: 'warehouse-address', labelKey: 'profile.sections.warehouseAddress' },
  { id: 'tracking', labelKey: 'profile.sections.tracking' },
  { id: 'shipments', labelKey: 'profile.sections.shipments' },
  { id: 'photos', labelKey: 'profile.sections.photos' },
  { id: 'bookings', labelKey: 'profile.sections.bookings' },
  { id: 'requests', labelKey: 'profile.sections.requests' },
  // Questions to customer service, from the chat - see MyTickets.jsx.
  { id: 'support', labelKey: 'support.tickets.title' },
  { id: 'offers', labelKey: 'profile.sections.offers' },
  { id: 'invoices', labelKey: 'profile.sections.invoices' },
  { id: 'warehouse-pin', labelKey: 'profile.sections.warehousePin' },
  { id: 'password', labelKey: 'profile.sections.password' },
  { id: 'two-factor', labelKey: 'profile.sections.twoFactor' },
  { id: 'notifications', labelKey: 'profile.sections.notifications' },
  { id: 'danger', labelKey: 'profile.sections.danger' },
];

export default function Profile() {
  const { t, language } = useLanguage();
  // setUser, because the header, the booking form and the dashboard's
  // customer table all render from the copy <AuthProvider> holds. Saving here
  // has to republish it, or the header goes on greeting the old name.
  const { signOut, setUser, user: signedIn } = useAuth();
  // A warehouse worker's work is signed with their name and e-mail address,
  // so only a manager or admin may change those. The server refuses too
  // (backend accounts/identity.py); this just says so up front.
  const identityLocked = signedIn?.role === 'warehouse';
  const navigate = useNavigate();
  const location = useLocation();
  const { hash } = location;
  // Warehouse workers choose their own PIN here (WarehousePinCard).
  const hasPinCard = signedIn?.role === 'warehouse' && !signedIn?.warehouseBlocked;

  const [profile, setProfile] = useState(null);
  const [details, setDetails] = useState(null);
  const [passwords, setPasswords] = useState(EMPTY_PASSWORDS);
  const [notifications, setNotifications] = useState(null);

  // Asked for only while the e-mail box differs from the saved address: the
  // server refuses an e-mail change without it, because that address is
  // where a password-reset link goes.
  const [emailPassword, setEmailPassword] = useState('');
  const [detailErrors, setDetailErrors] = useState({});
  const [passwordErrors, setPasswordErrors] = useState({});

  // One status slot per section, so saving the address does not clear a
  // message sitting above the password form.
  const [status, setStatus] = useState({});
  const [busy, setBusy] = useState({});
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  // null | 'deleted' | 'anonymised' — set once the account is gone.
  const [deleted, setDeleted] = useState(null);

  // 'loading' | 'ready' | 'error'. Bumping `attempt` re-runs the fetch, which
  // is what the retry button does.
  const [loadState, setLoadState] = useState('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;

    getProfile()
      .then((loaded) => {
        if (cancelled) return;
        // The role as the server has it right now. A customer an admin has
        // just made a warehouse worker leaves this page for the warehouse.
        if (isFloorWorker(loaded)) {
          navigate(homeFor(loaded), { replace: true });
          return;
        }
        setProfile(loaded);
        setDetails(loaded);
        setNotifications(loaded.notifications);
        setLoadState('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setLoadState('error');
      });

    return () => {
      // Stops a slow response from overwriting state after the visitor has
      // navigated away, or after a retry has already superseded it.
      cancelled = true;
    };
  }, [attempt, navigate]);

  // The invoices load on their own, separately from the profile above: a slow
  // or failing invoice list must not keep the visitor from changing their
  // password. Asked again after a retry and on arriving at #invoices.
  const {
    invoices,
    state: invoiceState,
    reload: reloadInvoices,
  } = useMyInvoices(`${attempt}:${hash === '#invoices'}`);
  // "My invoices" - the card and its link - is only on the page when there is
  // an invoice to show, or when we could not find out (so it can be retried).
  const showInvoices =
    invoiceState === 'error' || (invoiceState === 'ready' && invoices.length > 0);
  // The card appears after the page does, so a jump to a section waits for it:
  // the sections below it move down, and #invoices does not exist until then.
  const invoicesSettled = invoiceState !== 'loading';
  const invoicesTargeted = hash === '#invoices' && showInvoices;

  // The offers sent to this account, shown the same way as the invoices.
  const {
    rows: offers,
    state: offerState,
    reload: reloadOffers,
  } = useLiveList(listMyOffers, `${attempt}:${hash === '#offers'}`);
  const showOffers = offerState === 'error' || (offerState === 'ready' && offers.length > 0);
  const offersSettled = offerState !== 'loading';
  const offersTargeted = hash === '#offers' && showOffers;

  // Their quote requests and our answers.
  const {
    rows: requests,
    state: requestState,
    reload: reloadRequests,
  } = useLiveList(listMyRequests, `${attempt}:${hash === '#requests'}`);
  const showRequests =
    requestState === 'error' || (requestState === 'ready' && requests.length > 0);
  const requestsSettled = requestState !== 'loading';
  const requestsTargeted = hash === '#requests' && showRequests;

  // Their support tickets. Like requests: no card until there is one.
  const {
    rows: tickets,
    state: ticketState,
    reload: reloadTickets,
  } = useLiveList(listMyTickets, `${attempt}:${hash === '#support'}`);
  const showTickets = ticketState === 'error' || (ticketState === 'ready' && tickets.length > 0);
  const ticketsSettled = ticketState !== 'loading';
  const ticketsTargeted = hash === '#support' && showTickets;

  // Arriving from another page with a section in the address - the header's
  // Track & Trace link, the old /tracking address - lands on that card. The
  // browser's own jump fires before the profile has loaded, when the cards
  // are not on the page yet, so it is made again once they are.
  useEffect(() => {
    if (loadState !== 'ready' || !hash) return;
    document
      .getElementById(decodeURIComponent(hash.slice(1)))
      ?.scrollIntoView({ block: 'start' });
  }, [
    loadState,
    hash,
    invoicesSettled,
    invoicesTargeted,
    offersSettled,
    offersTargeted,
    requestsSettled,
    requestsTargeted,
    ticketsSettled,
    ticketsTargeted,
  ]);

  // Back to the spinner, then bump `attempt` to re-run the effect above.
  function retry() {
    setLoadState('loading');
    setAttempt((n) => n + 1);
  }

  if (loadState === 'error') {
    return (
      <main className={styles.page}>
        <ConnectionError onRetry={retry} />
      </main>
    );
  }

  if (loadState === 'loading' || !details) {
    return (
      <main className={styles.page}>
        <Loading />
      </main>
    );
  }

  function setSectionStatus(section, value) {
    setStatus((current) => ({ ...current, [section]: value }));
  }

  function handleDetailChange(event) {
    const { name, value } = event.target;

    // Same rule as the signup form: the phone field refuses letters as they
    // are typed, rather than letting them through to the server.
    const sanitized = name === 'phone' ? sanitizePhone(value) : value;

    setDetails((current) => ({ ...current, [name]: sanitized }));
    setDetailErrors((current) => {
      if (!current[name]) return current;
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  function handlePasswordChange(event) {
    const { name, value } = event.target;
    setPasswords((current) => ({ ...current, [name]: value }));
    setPasswordErrors((current) => {
      if (!current[name]) return current;
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  // Shared shape for all four save handlers: run the call, report honestly.
  async function runSave(section, call, onSuccess) {
    setBusy((current) => ({ ...current, [section]: true }));
    setSectionStatus(section, null);

    try {
      await call();
      setSectionStatus(section, { ok: true, key: 'profile.saved' });
      onSuccess?.();
    } catch (error) {
      setSectionStatus(section, {
        ok: false,
        key: FAILURE_KEYS[error.code] ?? 'profile.errors.offline',
      });
    } finally {
      setBusy((current) => ({ ...current, [section]: false }));
    }
  }

  const emailChanging = Boolean(
    profile &&
      details &&
      details.email.trim().toLowerCase() !== (profile.email ?? '').toLowerCase(),
  );

  function handleDetailsSubmit(event) {
    event.preventDefault();
    const found = validateDetails(details);
    if (emailChanging && !emailPassword) {
      found.emailPassword = 'profile.errors.currentRequired';
    }
    setDetailErrors(found);
    if (Object.keys(found).length > 0) return;

    runSave('details', async () => {
      const saved = await updateProfile({
        firstName: details.firstName.trim(),
        lastName: details.lastName.trim(),
        email: details.email.trim(),
        phone: details.phone.trim(),
        ...(emailChanging ? { currentPassword: emailPassword } : {}),
      });

      // Never leave a password sitting in state after the request.
      setEmailPassword('');
      setProfile(saved);
      // Only the identity fields: the address form below shares this state,
      // and an unsaved edit sitting in it should not be thrown away by a save
      // that was never about the address.
      setDetails((current) => ({
        ...current,
        name: saved.name,
        firstName: saved.firstName,
        lastName: saved.lastName,
        email: saved.email,
        phone: saved.phone,
      }));
      setUser(saved);
    });
  }

 

  function handlePasswordSubmit(event) {
    event.preventDefault();
    const found = validatePasswords(passwords);
    setPasswordErrors(found);
    if (Object.keys(found).length > 0) return;

    runSave(
      'password',
      () =>
        changePassword({
          currentPassword: passwords.currentPassword,
          newPassword: passwords.newPassword,
        }),
      // Never leave passwords sitting in state after the request.
      () => setPasswords(EMPTY_PASSWORDS),
    );
  }

  function handleNotificationsSubmit(event) {
    event.preventDefault();
    runSave('notifications', () => updateNotifications({ notifications }));
  }

  function handleDelete(event) {
    event.preventDefault();

    // The server demands the password too; checking here saves a round trip
    // and gives the same message as the other forms.
    if (!deletePassword) {
      setSectionStatus('danger', {
        ok: false,
        key: 'profile.errors.currentRequired',
      });
      return;
    }

    runSave(
      'danger',
      async () => {
        const result = await deleteAccount({ currentPassword: deletePassword });
        // Shipment records may have to be kept; say which happened rather
        // than claiming everything is gone.
        setDeleted(result?.anonymised ? 'anonymised' : 'deleted');
      },
      () => {
        setDeletePassword('');
        setConfirmingDelete(false);
      },
    );
  }

  const memberSince = new Intl.DateTimeFormat(intlLanguage(language), {
    year: 'numeric',
    month: 'long',
  }).format(new Date(profile.memberSince));

  async function handleSignOut() {
    setBusy((current) => ({ ...current, logout: true }));

    try {
      await signOut();
    } finally {
      // Home rather than staying put: this page needs an account, so the
      // route guard would bounce them to the login form the moment the
      // session went away.
      navigate('/', { replace: true });
    }
  }

  // Rendered under every form; null when that section has nothing to report.
  function statusFor(section) {
    const value = status[section];
    if (!value) return null;

    return (
      <p
        className={value.ok ? styles.ok : styles.failure}
        role={value.ok ? 'status' : 'alert'}
      >
        {t(value.key)}
      </p>
    );
  }

  // The name at the top of the page, from the two boxes below as typed.
  const displayName = `${details.firstName} ${details.lastName}`.trim();

  return (
    <main className={styles.page}>

      {/* Removed automatically once profile.js talks to a real server */}
      {USING_PLACEHOLDER_DATA && (
        <p className={styles.notice} role="status">
          {t('profile.demoNotice')}
        </p>
      )}

      {/* The identity leads the page rather than sitting in a sidebar: it is
          the answer to "whose account is this", which is the first thing
          anyone checks. */}
      <section className={styles.identity}>
        <div className={styles.identityInner}>
          <span className={styles.avatar} aria-hidden="true">
            {initialsOf(displayName)}
          </span>
          <div className={styles.identityText}>
            <h1 className={styles.identityName}>{displayName}</h1>
            <p className={styles.identityEmail}>{details.email}</p>
            <p className={styles.identityMeta}>
              {t('profile.memberSince')} {memberSince}
              {profile.isStaff && (
                <span className={styles.staffBadge}>{t(`dashboard.roles.${signedIn?.role ?? 'customer'}`)}</span>
              )}
            </p>
          </div>

          <div className={styles.identityActions}>
            {/* Admins, office staff and warehouse managers get the
                dashboard; warehouse workers (and managers) get the
                warehouse. Shortcuts, not permissions: both places check
                again on the server. */}
            {(profile.isStaff || signedIn?.isWarehouseManager) && (
              // Untranslated: the back office's own word.
              <Link to="/dashboard" className={styles.dashboardLink}>
                Dashboard
              </Link>
            )}
            {!profile.isStaff && profile.isWarehouse && (
              <Link to="/warehouse" className={styles.dashboardLink}>
                {t('profile.goToWarehouse')}
              </Link>
            )}
            <button
              type="button"
              className={styles.logout}
              onClick={handleSignOut}
              disabled={busy.logout}
            >
              {t('account.logout')}
            </button>
          </div>
        </div>
      </section>

      {/* "What to do next" - customers only. Staff and warehouse workers
          land here too but never book shipments, so they skip it. */}
      {!profile.isStaff && !profile.isWarehouse && (
        <div className={styles.nextStepsWrap}>
          <NextSteps />
        </div>
      )}

      <div className={styles.layout}>
        {/* Five sections is enough that jumping beats scrolling. */}
        <nav className={styles.sideNav} aria-label={t('profile.title')}>
          {SECTIONS.filter((section) => {
            // No invoices, no "My invoices" link.
            if (section.id === 'invoices') return showInvoices;
            if (section.id === 'offers') return showOffers;
            if (section.id === 'requests') return showRequests;
            if (section.id === 'support') return showTickets;
            // A worker has no "delete account" card to jump to.
            if (section.id === 'danger') return !identityLocked;
            if (section.id === 'warehouse-pin') return hasPinCard;
            // The two-factor card only exists while the admin has it on -
            // or for an admin, who sets up their own app before switching it on.
            return (
              section.id !== 'two-factor' ||
              (signedIn?.twoFactorMode ?? 'disabled') !== 'disabled' ||
              Boolean(signedIn?.isAdmin)
            );
          }).map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              className={
                section.id === 'danger'
                  ? `${styles.sideLink} ${styles.sideLinkDanger}`
                  : styles.sideLink
              }
            >
              <SectionIcon name={section.id} />
              {t(section.labelKey)}
            </a>
          ))}
        </nav>

        <div className={styles.sections}>
          {/* Personal details */}
          <section className={styles.card} id="details">
            <h2 className={styles.cardTitle}>
              <SectionIcon name="details" />
              {t('profile.sections.details')}
            </h2>

            <form className={styles.form} onSubmit={handleDetailsSubmit} noValidate>
              {identityLocked && <p className={styles.dangerText}>{t('profile.identityLocked')}</p>}

              {/* First and last name in their own boxes, as the account
                  stores them - no guessing where a name splits. */}
              <div className={styles.row}>
                <label className={styles.field}>
                  <span className={styles.label}>{t('profile.fields.firstName')}</span>
                  <input
                    className={styles.input}
                    type="text"
                    name="firstName"
                    value={details.firstName}
                    onChange={handleDetailChange}
                    autoComplete="given-name"
                    readOnly={identityLocked}
                    aria-invalid={Boolean(detailErrors.firstName)}
                  />
                  {detailErrors.firstName && (
                    <span className={styles.error}>{t(detailErrors.firstName)}</span>
                  )}
                </label>

                <label className={styles.field}>
                  <span className={styles.label}>{t('profile.fields.lastName')}</span>
                  <input
                    className={styles.input}
                    type="text"
                    name="lastName"
                    value={details.lastName}
                    onChange={handleDetailChange}
                    autoComplete="family-name"
                    readOnly={identityLocked}
                    aria-invalid={Boolean(detailErrors.lastName)}
                  />
                  {detailErrors.lastName && (
                    <span className={styles.error}>{t(detailErrors.lastName)}</span>
                  )}
                </label>
              </div>

              <div className={styles.row}>
                <label className={styles.field}>
                  <span className={styles.label}>{t('profile.fields.email')}</span>
                  <input
                    className={styles.input}
                    type="email"
                    name="email"
                    value={details.email}
                    onChange={handleDetailChange}
                    autoComplete="email"
                    readOnly={identityLocked}
                    aria-invalid={Boolean(detailErrors.email)}
                  />
                  {detailErrors.email && (
                    <span className={styles.error}>{t(detailErrors.email)}</span>
                  )}
                </label>

                {emailChanging && (
                  <label className={styles.field}>
                    <span className={styles.label}>
                      {t('profile.fields.currentPassword')}
                    </span>
                    <input
                      className={styles.input}
                      type="password"
                      name="emailPassword"
                      value={emailPassword}
                      onChange={(event) => {
                        setEmailPassword(event.target.value);
                        setDetailErrors((current) => {
                          if (!current.emailPassword) return current;
                          const next = { ...current };
                          delete next.emailPassword;
                          return next;
                        });
                      }}
                      autoComplete="current-password"
                      aria-invalid={Boolean(detailErrors.emailPassword)}
                    />
                    {detailErrors.emailPassword && (
                      <span className={styles.error}>{t(detailErrors.emailPassword)}</span>
                    )}
                  </label>
                )}

                <label className={styles.field}>
                  <span className={styles.label}>{t('profile.fields.phone')}</span>
                  <input
                    className={styles.input}
                    type="tel"
                    name="phone"
                    value={details.phone}
                    onChange={handleDetailChange}
                    autoComplete="tel"
                  />
                </label>
              </div>

              <button
                type="submit"
                className={styles.submit}
                disabled={busy.details}
              >
                {busy.details ? t('profile.saving') : t('profile.saveDetails')}
              </button>

              {statusFor('details')}
            </form>
          </section>

          {/* The address to type into a webshop's checkout, so the order
              comes to our warehouse. The name is the saved one, not what is
              being typed in the form above. */}
          <WarehouseAddressCard
            firstName={profile.firstName}
            lastName={profile.lastName}
            icon={<SectionIcon name="address" />}
          />

          {/* Track & Trace lives here, in the account, rather than on a page
              of its own: a tracking number alone is not enough to follow a
              shipment, and the lookup only finds this customer's own. */}
          <section className={styles.card} id="tracking">
            <h2 className={styles.cardTitle}>
              <SectionIcon name="tracking" />
              {t('profile.sections.tracking')}
            </h2>

            {/* With renderDetails, a number found here opens the whole
                order: booking, shipment, invoice and every webshop order
                with its courier - see TrackedOrder.jsx. */}
            <TrackingPanel
              variant="inline"
              renderDetails={(result) => <TrackedOrder result={result} invoices={invoices} />}
            />
          </section>

          {/* Every shipment on its own, in the order they happened. A
              customer whose first shipment has already gone has a second one
              for what they bought afterwards, and telling which things are on
              which boat is only possible if the two are never merged. */}
          <section className={styles.card} id="shipments">
            <h2 className={styles.cardTitle}>
              <SectionIcon name="shipments" />
              {t('profile.sections.shipments')}
            </h2>

            {/* Parcels the customer told us about, still on their way to
                our warehouse (or waiting to go into a shipment). */}
            <PreAlerts />

            {/* The invoices loaded for "Mijn facturen" below, so each
                shipment can show its own without a second request. */}
            <Shipments invoices={invoices} />
          </section>

          {/* Photos the warehouse sent to this customer. */}
          <section className={styles.card} id="photos">
            <h2 className={styles.cardTitle}>
              <SectionIcon name="photos" />
              {t('profile.sections.photos')}
            </h2>
            <MyPackagePhotos />
          </section>

          {/* The booking forms this customer sent while signed in - what
              they placed, exactly as they filled it in. */}
          <section className={styles.card} id="bookings">
            <h2 className={styles.cardTitle}>
              <SectionIcon name="bookings" />
              {t('profile.sections.bookings')}
            </h2>
            <MyBookings />
          </section>

          {/* Their support tickets with our answers - see MyTickets.jsx. */}
          {showTickets && (
            <MyTickets
              tickets={Array.isArray(tickets) ? tickets : []}
              failed={ticketState === 'error'}
              onRetry={reloadTickets}
              onChanged={reloadTickets}
              icon={<SectionIcon name="support" />}
            />
          )}

          {/* Their quote requests with our answers - see MyRequests.jsx. */}
          {showRequests && (
            <MyRequests
              requests={requests}
              failed={requestState === 'error'}
              onRetry={reloadRequests}
              icon={<SectionIcon name="requests" />}
            />
          )}

          {/* Offers the office has sent to this account - see MyOffers.jsx. */}
          {showOffers && (
            <MyOffers
              offers={offers}
              failed={offerState === 'error'}
              onRetry={reloadOffers}
              icon={<SectionIcon name="offers" />}
            />
          )}

          {/* Invoices the office has sent - see MyInvoices.jsx. */}
          {showInvoices && (
            <MyInvoices
              invoices={invoices}
              failed={invoiceState === 'error'}
              onRetry={reloadInvoices}
              icon={<SectionIcon name="invoices" />}
            />
          )}

          {hasPinCard && <WarehousePinCard icon={<SectionIcon name="password" />} />}

          {/* Change password */}
          <section className={styles.card} id="password">
            <h2 className={styles.cardTitle}>
              <SectionIcon name="password" />
              {t('profile.sections.password')}
            </h2>

            <form
              className={styles.form}
              onSubmit={handlePasswordSubmit}
              noValidate
            >
              <label className={styles.field}>
                <span className={styles.label}>
                  {t('profile.fields.currentPassword')}
                </span>
                <input
                  className={styles.input}
                  type="password"
                  name="currentPassword"
                  value={passwords.currentPassword}
                  onChange={handlePasswordChange}
                  autoComplete="current-password"
                  aria-invalid={Boolean(passwordErrors.currentPassword)}
                />
                {passwordErrors.currentPassword && (
                  <span className={styles.error}>
                    {t(passwordErrors.currentPassword)}
                  </span>
                )}
              </label>

              <div className={styles.row}>
                <label className={styles.field}>
                  <span className={styles.label}>
                    {t('profile.fields.newPassword')}
                  </span>
                  <input
                    className={styles.input}
                    type="password"
                    name="newPassword"
                    value={passwords.newPassword}
                    onChange={handlePasswordChange}
                    autoComplete="new-password"
                    aria-invalid={Boolean(passwordErrors.newPassword)}
                  />
                  {passwordErrors.newPassword && (
                    <span className={styles.error}>
                      {t(passwordErrors.newPassword)}
                    </span>
                  )}
                </label>

                <label className={styles.field}>
                  <span className={styles.label}>
                    {t('profile.fields.confirmPassword')}
                  </span>
                  <input
                    className={styles.input}
                    type="password"
                    name="confirmPassword"
                    value={passwords.confirmPassword}
                    onChange={handlePasswordChange}
                    autoComplete="new-password"
                    aria-invalid={Boolean(passwordErrors.confirmPassword)}
                  />
                  {passwordErrors.confirmPassword && (
                    <span className={styles.error}>
                      {t(passwordErrors.confirmPassword)}
                    </span>
                  )}
                </label>
              </div>

              <button
                type="submit"
                className={styles.submit}
                disabled={busy.password}
              >
                {busy.password ? t('profile.saving') : t('profile.savePassword')}
              </button>

              {statusFor('password')}
            </form>
          </section>

          {/* Two-factor sign-in: drawn only while the admin has it switched on. */}
          <TwoFactorCard icon={<SectionIcon name="password" />} />

          {/* Notification preferences */}
          <section className={styles.card} id="notifications">
            <h2 className={styles.cardTitle}>
              <SectionIcon name="notifications" />
              {t('profile.sections.notifications')}
            </h2>

            <form className={styles.form} onSubmit={handleNotificationsSubmit}>
              <ul className={styles.toggles}>
                {NOTIFICATION_KEYS.map((key) => (
                  <li key={key}>
                    <label className={styles.toggle}>
                      {/* A real checkbox, hidden but focusable, with the
                          switch drawn beside it — so the keyboard, the label
                          click and the screen reader all behave normally. */}
                      <input
                        type="checkbox"
                        className={styles.toggleInput}
                        checked={notifications[key]}
                        onChange={(event) =>
                          setNotifications((current) => ({
                            ...current,
                            [key]: event.target.checked,
                          }))
                        }
                      />
                      <span className={styles.switch} aria-hidden="true">
                        <span className={styles.switchThumb} />
                      </span>
                      <span className={styles.toggleLabel}>
                        {t(`profile.notifications.${key}`)}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>

              <button
                type="submit"
                className={styles.submit}
                disabled={busy.notifications}
              >
                {busy.notifications ? t('profile.saving') : t('profile.saveNotifications')}
              </button>

              {statusFor('notifications')}
            </form>
          </section>

          {/* Deleting is irreversible, so it is visually separated and needs a
              second, explicit confirmation. */}
          {!identityLocked && (
            <section className={`${styles.card} ${styles.danger}`} id="danger">
              <h2 className={styles.cardTitle}>
                <SectionIcon name="danger" />
                {t('profile.sections.danger')}
              </h2>
              <p className={styles.dangerText}>{t('profile.dangerText')}</p>

              {deleted ? (
                // The account is gone; there is nothing left to act on here.
                <p className={styles.ok} role="status">
                  {deleted === 'anonymised'
                    ? t('profile.deleteAnonymised')
                    : t('profile.deleteDone')}
                </p>
              ) : confirmingDelete ? (
                <form className={styles.confirm} onSubmit={handleDelete}>
                  <p className={styles.confirmText}>{t('profile.deleteConfirm')}</p>

                  {/* The password is required by the server too. A destructive,
                      irreversible action should not ride on a session alone. */}
                  <label className={styles.field}>
                    <span className={styles.label}>
                      {t('profile.deletePasswordLabel')}
                    </span>
                    <input
                      className={styles.input}
                      type="password"
                      value={deletePassword}
                      onChange={(event) => setDeletePassword(event.target.value)}
                      autoComplete="current-password"
                    />
                  </label>

                  <div className={styles.confirmActions}>
                    <button
                      type="button"
                      className={styles.cancel}
                      onClick={() => {
                        setDeletePassword('');
                        setConfirmingDelete(false);
                      }}
                    >
                      {t('profile.deleteCancel')}
                    </button>
                    <button
                      type="submit"
                      className={styles.deleteConfirmed}
                      disabled={busy.danger}
                    >
                      {t('profile.deleteYes')}
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  className={styles.delete}
                  onClick={() => setConfirmingDelete(true)}
                >
                  {t('profile.deleteAccount')}
                </button>
              )}

              {statusFor('danger')}
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
