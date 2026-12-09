// src/pages/Warehouse/TrustedSignIn.jsx
//
// "Who is working?" on a browser a worker signed in on with their password:
// tap your name (first name and last initial, never an e-mail address), type
// your PIN on the big number pad, and you are in.
//
// The list comes from the server and is only ever the workers THIS browser is
// trusted for (cookie the page cannot read, 30 days from their last password
// sign-in). A browser nobody has trusted gets an empty list, so WarehouseLogin
// shows the password form instead - a PIN is useless anywhere else, and the
// server refuses it there whatever this page does.

import { useRef, useState } from 'react';
import { useAuth } from '../../auth/useAuth';
import PinPad, { MIN_PIN_LENGTH } from '../../components/PinPad/PinPad';
import { pinErrorText } from '../../components/PinPad/pinError';
import { fill } from '../../i18n/fill';
import { useLanguage } from '../../i18n/useLanguage';
import styles from '../Login/Login.module.css';

/**
 * @param {{ workers: { id: number, name: string }[],
 *           onSignedIn: (profile: object) => void,
 *           onUsePassword: () => void }} props
 */
export default function TrustedSignIn({ workers, onSignedIn, onUsePassword }) {
  const { t } = useLanguage();
  const { signInWithTrustedPin } = useAuth();
  const [pickedId, setPickedId] = useState(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // A double tap must not send the PIN twice: that would spend two tries.
  const sending = useRef(false);

  const picked = workers.find((worker) => worker.id === pickedId) ?? null;

  function pick(worker) {
    setPickedId(worker?.id ?? null);
    setPin('');
    setError('');
  }

  async function submit() {
    if (sending.current || pin.length < MIN_PIN_LENGTH) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      onSignedIn(await signInWithTrustedPin({ worker: picked.id, pin }));
    } catch (failure) {
      setError(pinErrorText(failure, t));
      // Never keep a secret around after a failed attempt.
      setPin('');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (!picked) {
    return (
      <>
        <ul className={styles.roster} aria-label={t('trustedLogin.workers')}>
          {workers.map((worker) => (
            <li key={worker.id}>
              <button type="button" className={styles.rosterButton} onClick={() => pick(worker)}>
                <span className={styles.rosterName}>{worker.name}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className={styles.floorLinks}>
          <button type="button" className={styles.floorLink} onClick={onUsePassword}>
            {t('trustedLogin.usePassword')}
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <button type="button" className={styles.floorLink} onClick={() => pick(null)}>
        {t('trustedLogin.notYou')}
      </button>
      <h2 className={styles.floorName}>{picked.name}</h2>
      <PinPad
        value={pin}
        onChange={(value) => {
          setPin(value);
          setError('');
        }}
        onSubmit={submit}
        busy={busy}
        error={error}
        label={fill(t('trustedLogin.pinFor'), { name: picked.name })}
        submitLabel={busy ? t('trustedLogin.signingIn') : t('trustedLogin.signIn')}
        autoFocus
      />
      <div className={styles.floorLinks}>
        <button type="button" className={styles.floorLink} onClick={onUsePassword}>
          {t('trustedLogin.usePassword')}
        </button>
      </div>
    </>
  );
}
