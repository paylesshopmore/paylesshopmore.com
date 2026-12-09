// src/components/PinPad/PinPad.jsx
//
// A PIN field with a big on-screen number pad, for warehouse workers who may be
// wearing gloves. The same field is a real <input>, so a keyboard (or a phone's
// own number pad) works too: type digits, Enter sends, Tab walks the pad.
//
// Every button is at least 56x56 px (PinPad.module.css) - the guideline is 44.
// The PIN is shown as dots, never digits: somebody may be standing behind them.
//
// This component only collects digits. Whether the PIN is right is for the
// server, and it says so in `error`.

import { useId } from 'react';
import { useLanguage } from '../../i18n/useLanguage';
import styles from './PinPad.module.css';

export const MIN_PIN_LENGTH = 4;
export const MAX_PIN_LENGTH = 6;

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

const onlyDigits = (value) => value.replace(/\D/g, '').slice(0, MAX_PIN_LENGTH);

/**
 * @param {{ value: string, onChange: (value: string) => void,
 *           onSubmit: () => void, submitLabel: string, busy?: boolean,
 *           error?: string, label?: string, autoFocus?: boolean }} props
 */
export default function PinPad({
  value,
  onChange,
  onSubmit,
  submitLabel,
  busy = false,
  error = '',
  label,
  autoFocus = false,
}) {
  const { t } = useLanguage();
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const ready = value.length >= MIN_PIN_LENGTH && !busy;

  function press(digit) {
    if (!busy) onChange(onlyDigits(value + digit));
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (ready) onSubmit();
  }

  return (
    <form className={styles.pad} onSubmit={handleSubmit} noValidate>
      <label className={styles.label} htmlFor={id}>
        {label ?? t('trustedLogin.pinLabel')}
      </label>
      <input
        id={id}
        className={styles.input}
        // Dots, not digits.
        type="password"
        // The number pad on a phone or tablet.
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={MAX_PIN_LENGTH}
        // Never offered for saving: warehouse devices are shared.
        autoComplete="off"
        autoFocus={autoFocus}
        value={value}
        disabled={busy}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? `${hintId} ${errorId}` : hintId}
        onChange={(event) => onChange(onlyDigits(event.target.value))}
      />
      <span className={styles.hint} id={hintId}>
        {t('trustedLogin.pinHint')}
      </span>
      {error && (
        <p className={styles.error} id={errorId} role="alert">
          {error}
        </p>
      )}

      <div className={styles.keys} role="group" aria-label={t('trustedLogin.keypad')}>
        {KEYS.map((digit) => (
          <button
            key={digit}
            type="button"
            className={styles.key}
            onClick={() => press(digit)}
            disabled={busy}
          >
            {digit}
          </button>
        ))}
        <button
          type="button"
          className={`${styles.key} ${styles.keyQuiet}`}
          onClick={() => onChange(value.slice(0, -1))}
          disabled={busy || value.length === 0}
          aria-label={t('trustedLogin.deleteDigit')}
        >
          ⌫
        </button>
        <button type="button" className={styles.key} onClick={() => press('0')} disabled={busy}>
          0
        </button>
        <button type="submit" className={`${styles.key} ${styles.keyGo}`} disabled={!ready}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
