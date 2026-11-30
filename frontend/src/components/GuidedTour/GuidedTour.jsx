// src/components/GuidedTour/GuidedTour.jsx
//
// A step-by-step tour of ONE part of a page, on the page itself: the screen is
// dimmed, the element a step talks about is lit with a pulsing yellow outline,
// and a small card next to it explains it. It works on top of a pop-up window.
//
//   const [tourOpen, setTourOpen] = useState(false);
//   <GuidedTour
//     steps={[{ target: '[data-tour="x"]', title: 'Title', content: 'Text' }]}
//     open={tourOpen}
//     onClose={(finished) => setTourOpen(false)}
//   />
//
// Target elements by data-tour="..." attributes, not by class names: CSS
// module class names change between builds. A step without a target, or whose
// target is not on the page, shows its card in the middle.
//
// NOT TO BE CONFUSED with components/Tutorial, the site-wide onboarding tour:
// that one scrolls the whole page and is tied to the site's list of tours.
// This one is a self-contained component that also scrolls inside pop-ups.
// The two share their button labels (translations.js `onboarding`).
//
// While open: clicks on the page are blocked, Tab stays inside the card,
// Escape closes only the tour, the arrow keys move between steps, and focus
// returns to where it was when the tour closes.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fill } from '../../i18n/fill';
import { useLanguage } from '../../i18n/useLanguage';
import { toPagePixels, viewportSize } from '../../utils/pageZoom';
import styles from './GuidedTour.module.css';
import { placeTour, scrollBlock } from './placement';

// Measured again this long after a step starts (ms): by then a pop-up's
// opening animation and the scroll to the element have finished.
const SETTLE_DELAYS = [100, 350, 700];

/** The element a selector points at, or null (also for a bad selector). */
function findTarget(selector) {
  if (!selector) return null;
  try {
    return document.querySelector(selector);
  } catch {
    return null;
  }
}

/** Where the element is on screen, or null when it takes up no space. */
function rectOf(element) {
  if (!element) return null;
  const box = element.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return null;
  // The site can be zoomed on large screens: see utils/pageZoom.js.
  return {
    top: toPagePixels(box.top),
    left: toPagePixels(box.left),
    width: toPagePixels(box.width),
    height: toPagePixels(box.height),
  };
}

const prefersReducedMotion = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * @param {object} props
 * @param {{ target?: string, title: string, content: import('react').ReactNode }[]} props.steps
 * @param {boolean} props.open
 * @param {(finished: boolean) => void} props.onClose  `finished` is true only
 *   for "Got it" on the last step; Skip, × and Escape give false
 * @param {HTMLElement} [props.container]  where to render; document.body
 */
export default function GuidedTour({ steps, open, onClose, container }) {
  // A fresh Tour each time it opens, so it always starts at step 1.
  if (!open || steps.length === 0) return null;
  return createPortal(<Tour steps={steps} onClose={onClose} />, container ?? document.body);
}

function Tour({ steps, onClose }) {
  const { t } = useLanguage();
  const [index, setIndex] = useState(0);
  // Where the card and the spotlight are; null until first measured.
  const [layout, setLayout] = useState(null);
  const cardRef = useRef(null);
  const nextRef = useRef(null);
  const titleId = useId();
  const textId = useId();

  // The steps can be a new array on every render (they follow the language),
  // so the effects depend on the step's selector, not on the object.
  const current = Math.min(index, steps.length - 1);
  const { target, title, content } = steps[current];
  const first = current === 0;
  const last = current === steps.length - 1;

  const next = useCallback(
    () => setIndex((value) => Math.min(value + 1, steps.length - 1)),
    [steps.length],
  );
  const back = useCallback(() => setIndex((value) => Math.max(value - 1, 0)), []);

  const measure = useCallback(() => {
    const card = cardRef.current;
    if (!card) return;
    setLayout(
      placeTour(
        rectOf(findTarget(target)),
        { width: card.offsetWidth, height: card.offsetHeight },
        viewportSize(),
      ),
    );
  }, [target]);

  // Placed before the browser paints, so the card never flashes elsewhere.
  useLayoutEffect(() => {
    measure();
  }, [measure, current, content]);

  // On each step: scroll to the element, then keep up with whatever moves it.
  useEffect(() => {
    function scrollToTarget() {
      const element = findTarget(target);
      if (!element || !cardRef.current) return;
      const height = rectOf(element)?.height ?? 0;
      element.scrollIntoView?.({
        block: scrollBlock(height, cardRef.current.offsetHeight, viewportSize().height),
        inline: 'nearest',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    }
    function onResize() {
      scrollToTarget();
      measure();
    }

    scrollToTarget();
    const timers = SETTLE_DELAYS.map((delay) => window.setTimeout(measure, delay));
    window.addEventListener('resize', onResize);
    // Capture: scrolling inside a pop-up does not bubble up to the window.
    window.addEventListener('scroll', measure, true);
    // A picture that finishes loading pushes the content down.
    document.addEventListener('load', measure, true);
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', measure, true);
      document.removeEventListener('load', measure, true);
    };
  }, [target, measure]);

  // Give the focus back to whatever had it before the tour opened.
  useEffect(() => {
    const previous = document.activeElement;
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  // Declared after the effect above, which has to see the old focus first.
  useEffect(() => {
    nextRef.current?.focus({ preventScroll: true });
  }, [current]);

  // The keyboard. Listening on the window in the capture phase means a key is
  // handled here first; stopPropagation then keeps it from the page, so Escape
  // closes the tour and not the pop-up underneath it.
  useEffect(() => {
    function onKeyDown(event) {
      const { key } = event;
      if (!['Escape', 'ArrowRight', 'ArrowLeft', 'Tab'].includes(key)) return;
      event.stopPropagation();
      // Alt+Left is the browser's own "back".
      if (event.altKey || event.ctrlKey || event.metaKey) return;

      if (key === 'Tab') {
        const items = [...cardRef.current.querySelectorAll('button, a[href]')].filter(
          (item) => !item.disabled,
        );
        const at = items.indexOf(document.activeElement);
        const step = event.shiftKey ? -1 : 1;
        // From outside the card (at -1), start at the first or last button.
        const to = at === -1 ? (event.shiftKey ? items.length - 1 : 0) : at + step;
        event.preventDefault();
        items[(to + items.length) % items.length]?.focus();
        return;
      }

      event.preventDefault();
      if (key === 'Escape') onClose(false);
      else if (key === 'ArrowRight') next();
      else back();
    }

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, next, back]);

  const spot = layout?.spot;

  return (
    // React passes events from a portal on to the component that rendered it;
    // a click in the tour must not reach the page.
    <div className={styles.root} onClick={(event) => event.stopPropagation()}>
      {/* Catches every click that is not on the card. */}
      <div className={spot ? styles.shield : `${styles.shield} ${styles.dim}`} aria-hidden="true" />
      {spot && (
        <div className={styles.spotlight} style={spot} data-testid="tour-spotlight" aria-hidden="true">
          <span className={styles.pulse} />
        </div>
      )}

      <div
        ref={cardRef}
        className={styles.card}
        style={layout?.card}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
      >
        <button
          type="button"
          className={styles.close}
          onClick={() => onClose(false)}
          aria-label={t('onboarding.close')}
        >
          ×
        </button>
        <p className={styles.count}>
          {fill(t('onboarding.stepOf'), { current: current + 1, total: steps.length })}
        </p>
        {/* Read out when the step changes: the focus stays on Next. */}
        <div aria-live="polite">
          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          <div id={textId} className={styles.text}>
            {content}
          </div>
        </div>

        <div className={styles.dots} aria-hidden="true">
          {steps.map((step, i) => (
            <span key={step.title} className={styles.dot} data-active={i === current} />
          ))}
        </div>

        <div className={styles.actions}>
          {!last && (
            <button type="button" className={styles.skip} onClick={() => onClose(false)}>
              {t('guidedTour.skip')}
            </button>
          )}
          <span className={styles.moves}>
            {!first && (
              <button type="button" className={styles.back} onClick={back}>
                {t('onboarding.back')}
              </button>
            )}
            <button
              ref={nextRef}
              type="button"
              className={styles.next}
              onClick={last ? () => onClose(true) : next}
            >
              {last ? t('guidedTour.gotIt') : t('onboarding.next')}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}
