// src/components/PinPad/pinError.js
//
// The sentence to show for a PIN the server did not accept, in the reader's
// language. The server sends a `code` (and `tries_left`) for exactly this: the
// words are chosen here so they follow the language switch.

import { API_ERRORS } from '../../api/client';
import { fill } from '../../i18n/fill';

/**
 * @param {Error & { code?: string, fields?: object }} error from a PIN request
 * @param {(key: string) => string} t
 */
export function pinErrorText(error, t) {
  if (error?.code === API_ERRORS.RATE_LIMITED) return t('trustedLogin.coolingOff');
  if (error?.code === API_ERRORS.UNAVAILABLE) return t('trustedLogin.offline');

  const body = error?.fields ?? {};
  if (body.code === 'pin_locked') return t('trustedLogin.locked');
  if (body.code === 'wrong_pin') {
    return body.tries_left === 1
      ? t('trustedLogin.wrongPinOne')
      : fill(t('trustedLogin.wrongPin'), { count: body.tries_left });
  }
  // "use_password": this browser is not trusted for that worker (or the PIN is
  // gone, or locked). Everything else is the same advice.
  return t('trustedLogin.useYourPassword');
}
