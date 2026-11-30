// src/components/GuidedTour/placement.js
//
// Where the tour's card and spotlight go. Plain arithmetic, kept apart from
// the component so it can be tested without a browser that lays pages out.
// Everything is in CSS pixels, measured from the top-left of the visible page.

/** Space between the highlighted element and the spotlight's edge. */
export const PADDING = 8;
/** The card never comes closer to the screen's edge than this. */
export const MARGIN = 12;
/** Space between the spotlight and the card. */
export const GAP = 12;

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * How to scroll the element into view: centred when the card then still fits
 * under it, otherwise to the top, which leaves the most room below.
 */
export function scrollBlock(targetHeight, cardHeight, viewportHeight) {
  const below = (viewportHeight - targetHeight) / 2 - PADDING;
  return below >= cardHeight + GAP + MARGIN ? 'center' : 'start';
}

/**
 * @param {{top:number,left:number,width:number,height:number}|null} target
 *        the highlighted element, or null for a card in the middle
 * @param {{width:number,height:number}} card
 * @param {{width:number,height:number}} viewport
 * @returns {{ card: {top:number,left:number},
 *             spot: {top:number,left:number,width:number,height:number}|null }}
 */
export function placeTour(target, card, viewport) {
  const maxTop = viewport.height - card.height - MARGIN;
  const maxLeft = viewport.width - card.width - MARGIN;

  if (!target) {
    return {
      card: {
        top: clamp((viewport.height - card.height) / 2, MARGIN, maxTop),
        left: clamp((viewport.width - card.width) / 2, MARGIN, maxLeft),
      },
      spot: null,
    };
  }

  // The spotlight, kept on the screen so its outline can always be seen.
  let top = Math.max(target.top - PADDING, 4);
  let bottom = Math.min(target.top + target.height + PADDING, viewport.height - 4);
  const left = Math.max(target.left - PADDING, 4);
  const right = Math.min(target.left + target.width + PADDING, viewport.width - 4);

  const below = bottom + GAP;
  const above = top - GAP - card.height;
  let cardTop;
  if (below <= maxTop) {
    cardTop = Math.max(below, MARGIN);
  } else if (above >= MARGIN) {
    cardTop = Math.min(above, maxTop);
  } else if (viewport.height - bottom >= top) {
    // A tall element: neither side has room. The card goes to the roomier
    // edge, and the spotlight stops where the card starts.
    cardTop = Math.max(maxTop, MARGIN);
    bottom = Math.min(bottom, cardTop - GAP);
  } else {
    cardTop = MARGIN;
    top = Math.max(top, cardTop + card.height + GAP);
  }

  return {
    card: {
      top: cardTop,
      left: clamp(target.left + target.width / 2 - card.width / 2, MARGIN, maxLeft),
    },
    spot: { top, left, width: Math.max(right - left, 0), height: Math.max(bottom - top, 0) },
  };
}
