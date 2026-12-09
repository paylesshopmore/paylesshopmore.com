// src/pages/Profile/WarehousePinCard.jsx
//
// "Warehouse PIN" on a warehouse worker's profile page: choose your own
// six-digit PIN. From then on /warehouse/login takes your work e-mail address
// and that PIN.
//
// Your account password is asked as proof it is you (somebody holding a device
// you left signed in cannot change your PIN). The password itself does not
// change. The server checks both (backend accounts WarehousePinChangeView).

import { useState } from 'react';
import { changeWarehousePin } from '../../api/profile';
import { useAuth } from '../../auth/useAuth';
import { useLanguage } from '../../i18n/useLanguage';
import styles from './Profile.module.css';

const SIX_DIGITS = /^\d{4,6}$/;
const digits = (value) => value.replace(/\D/g, '').slice(0, 6);
const EMPTY = { password: '', pin: '', repeat: '' };
const T = 'profile.warehousePin.';

/** @param {{ icon?: import('react').ReactNode }} props */
export default function WarehousePinCard({ icon }) {
  const { user, refreshUser } = useAuth();
  const { t } = useLanguage();
  const [form, setForm] = useState(EMPTY);
  // { key } for our own words, or { text } for the server's reason.
  const [failure, setFailure] = useState(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  function change(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
    setFailure(null);
    setSaved(false);
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    if (!form.password) return setFailure({ key: `${T}errors.password` });
    if (!SIX_DIGITS.test(form.pin)) return setFailure({ key: `${T}errors.pin` });
    if (form.pin !== form.repeat) return setFailure({ key: `${T}errors.mismatch` });

    setBusy(true);
    setFailure(null);
    try {
      await changeWarehousePin({ password: form.password, pin: form.pin });
      setForm(EMPTY);
      setSaved(true);
      await refreshUser?.();
    } catch (error) {
      const reason = error?.fields?.password ?? error?.fields?.pin;
      setFailure(
        reason
          ? { text: String(Array.isArray(reason) ? reason[0] : reason) }
          : { key: `${T}errors.failed` },
      );
    } finally {
      setBusy(false);
    }
  }

  const field = (name, extra) => (
    <label className={styles.field}>
      <span className={styles.label}>{t(`${T}${name}`)}</span>
      <input
        className={styles.input}
        type="password"
        name={name}
        value={form[name]}
        {...extra}
      />
    </label>
  );
  const pinProps = (name) => ({
    inputMode: 'numeric',
    // Never offered for saving: warehouse computers are shared.
    autoComplete: 'off',
    onChange: (event) => change(name, digits(event.target.value)),
  });

  return (
    <section className={styles.card} id="warehouse-pin">
      <h2 className={styles.cardTitle}>
        {icon}
        {t('profile.sections.warehousePin')}
      </h2>
      <p className={styles.unlockHelp}>{t(user?.hasPin ? `${T}leadChange` : `${T}lead`)}</p>

      <form className={styles.form} onSubmit={submit} noValidate>
        {field('password', {
          autoComplete: 'current-password',
          onChange: (event) => change('password', event.target.value),
        })}
        {field('pin', pinProps('pin'))}
        {field('repeat', pinProps('repeat'))}

        {failure && (
          <p className={styles.failure} role="alert">
            {failure.text ?? t(failure.key)}
          </p>
        )}
        {saved && (
          <p className={styles.unlockHelp} role="status">
            {t(`${T}saved`)}
          </p>
        )}

        <button type="submit" className={styles.submit} disabled={busy}>
          {busy ? t('profile.saving') : t(`${T}submit`)}
        </button>
      </form>
    </section>
  );
}
