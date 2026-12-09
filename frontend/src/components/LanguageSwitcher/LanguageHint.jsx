// src/components/LanguageSwitcher/LanguageHint.jsx
import { useContext, useEffect, useState } from 'react';
import { useLanguage } from '../../i18n/useLanguage';
import { translations } from '../../i18n/translations';
import { TutorialContext } from '../Tutorial/context';
import styles from './LanguageHint.module.css';

// localStorage keys. LANGUAGE_KEY is written by LanguageContext as soon as the
// visitor picks a language, so a returning visitor never needs the hint.
// SEEN_KEY is ours: it remembers that the hint was shown and dealt with.
const LANGUAGE_KEY = 'plsm.language';
const SEEN_KEY = 'plsm.languageHintSeen';

// How long to wait after the page loads, so the hint does not fight with the
// first paint for the visitor's attention.
const SHOW_DELAY_MS = 1200;

// True only on a first visit. If storage is blocked (private browsing) we
// cannot remember a dismissal, so the hint would come back on every page load.
// Better to never show it than to nag.
function isFirstVisit() {
  try {
    return (
      !window.localStorage.getItem(LANGUAGE_KEY) &&
      !window.localStorage.getItem(SEEN_KEY)
    );
  } catch {
    return false;
  }
}

function markSeen() {
  try {
    window.localStorage.setItem(SEEN_KEY, '1');
  } catch {
    // Nothing to do: isFirstVisit() already refuses to show without storage.
  }
}

/**
 * First-visit pop-up beside the fixed flag: "This website is also in English"
 * (or the Dutch equivalent) with a button that switches over.
 *
 * The message is written in the language it OFFERS, read from that
 * language's own translations. Somebody who only reads English would not
 * understand a Dutch sentence telling them the site is available in English.
 *
 * `menuOpen` is whether the flag menu is open: opening it means the visitor
 * found the language control themselves, so the hint is no longer needed.
 */
export default function LanguageHint({ menuOpen }) {
  const { language, setLanguage, languages, t } = useLanguage();
  // Not useTutorial(): that throws without a provider, and this hint should
  // work (and be testable) either way. No provider means no tour is open.
  const tourOpen = Boolean(useContext(TutorialContext)?.isOpen);

  // Decided once, on mount. Later changes to localStorage (like us marking it
  // seen) must not make a visible hint vanish mid-click.
  const [eligible] = useState(isFirstVisit);
  const [waited, setWaited] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!eligible) return undefined;
    const timer = window.setTimeout(() => setWaited(true), SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [eligible]);

  // Opening the flag menu counts as dealing with the hint. Set during render
  // (React's pattern for state derived from a prop) rather than in an effect.
  if (menuOpen && !dismissed) setDismissed(true);

  // Every way of closing it ends up here, so it is remembered in one place.
  useEffect(() => {
    if (dismissed) markSeen();
  }, [dismissed]);

  const visible = eligible && waited && !dismissed && !menuOpen && !tourOpen;

  useEffect(() => {
    if (!visible) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setDismissed(true);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [visible]);

  if (!visible) return null;

  // The language we are offering: simply the other one.
  const other = languages.find((lang) => lang.code !== language);
  const offer = other ? translations[other.code]?.language : undefined;
  if (!other || !offer) return null;

  return (
    // role="status" is a polite live region: announced without taking focus.
    <div className={styles.hint} role="status">
      {/* lang= makes a screen reader pronounce the text in its own language. */}
      <p className={styles.message} lang={other.code}>
        {offer.available}
      </p>
      <button
        type="button"
        className={styles.action}
        lang={other.code}
        onClick={() => {
          setLanguage(other.code);
          setDismissed(true);
        }}
      >
        {offer.switchTo}
      </button>
      <button
        type="button"
        className={styles.close}
        // The visitor's current language: the page around them is in it.
        aria-label={t('language.dismiss')}
        onClick={() => setDismissed(true)}
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}
