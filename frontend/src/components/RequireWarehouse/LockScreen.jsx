// src/components/RequireWarehouse/LockScreen.jsx
//
// What the warehouse shows after 10 minutes with nobody touching it: the
// worker is still signed in, but the screen is locked until their PIN is typed
// again. The server is what locks (accounts/middleware.py) and what checks the
// PIN (TrustedUnlockView); this only asks for it.
//
// Shown by RequireWarehouse in place of the page, so whatever the worker was
// doing is still there behind it afterwards - nothing is thrown away.

import { useRef, useState } from 'react';
import { useAuth } from '../../auth/useAuth';
import { fill } from '../../i18n/fill';
import { useLanguage } from '../../i18n/useLanguage';
import PinPad, { MIN_PIN_LENGTH } from '../PinPad/PinPad';
import { pinErrorText } from '../PinPad/pinError';
import styles from '../../pages/Login/Login.module.css';

export default function LockScreen() {
  const { t } = useLanguage();
  const { user, unlockWithPin, signOut } = useAuth();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  const minutes = Math.max(1, Math.round((user?.warehouseLockSeconds ?? 600) / 60));

  async function submit() {
    if (sending.current || pin.length < MIN_PIN_LENGTH) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      // RequireWarehouse shows the page again once the profile says it is open.
      await unlockWithPin(pin);
    } catch (failure) {
      setError(pinErrorText(failure, t));
      setPin('');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <h1 className={styles.title}>{t('trustedLogin.lockTitle')}</h1>
        <p className={styles.subtitle}>
          {user?.name
            ? fill(t('trustedLogin.lockText'), { minutes, name: user.name })
            : t('trustedLogin.lockTextNoName')}
        </p>
        <PinPad
          value={pin}
          onChange={(value) => {
            setPin(value);
            setError('');
          }}
          onSubmit={submit}
          busy={busy}
          error={error}
          submitLabel={busy ? t('trustedLogin.unlocking') : t('trustedLogin.unlock')}
          autoFocus
        />
        <div className={styles.floorLinks}>
          <button type="button" className={styles.floorLink} onClick={signOut}>
            {t('trustedLogin.notYouSignOut')}
          </button>
        </div>
      </div>
    </main>
  );
}
