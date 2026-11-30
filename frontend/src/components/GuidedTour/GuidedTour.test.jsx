// The guided tour: moving through the steps, the keyboard, focus, what it
// remembers, and where it puts the card.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/utils';
import HelpDialog from '../HelpDialog/HelpDialog';
import GuidedTour from './GuidedTour';
import { MARGIN, placeTour, scrollBlock } from './placement';
import { hasSeenTour, markTourSeen } from './tourStorage';

const STEPS = [
  { title: 'Welcome', content: 'First text' },
  { target: '[data-tour="not-there"]', title: 'Missing', content: 'Second text' },
  { title: 'End', content: 'Third text' },
];

/** A page with a pop-up, and a button in it that opens the tour. */
function Page({ onClose = () => {}, onDialogClose = () => {} }) {
  const [open, setOpen] = useState(false);
  return (
    <HelpDialog open onClose={onDialogClose} title="Booking" closeLabel="Close booking" doneLabel="Done">
      <button type="button" onClick={() => setOpen(true)}>
        Show me
      </button>
      <GuidedTour
        steps={STEPS}
        open={open}
        onClose={(finished) => {
          setOpen(false);
          onClose(finished);
        }}
      />
    </HelpDialog>
  );
}

async function openTour(props) {
  const user = userEvent.setup();
  renderWithProviders(<Page {...props} />);
  await user.click(screen.getByRole('button', { name: 'Show me' }));
  return user;
}

const tour = () => screen.queryByRole('dialog', { name: /Welcome|Missing|End/ });
const button = (name) => screen.getByRole('button', { name });

describe('GuidedTour', () => {
  it('is a labelled dialog with Next focused', async () => {
    await openTour();

    expect(tour()).toHaveAttribute('aria-modal', 'true');
    expect(tour()).toHaveAccessibleName('Welcome');
    expect(tour()).toHaveAccessibleDescription('First text');
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument();
    expect(button('Next')).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
  });

  it('shows a step whose target is not on the page, without a spotlight', async () => {
    const user = await openTour();
    await user.click(button('Next'));

    expect(screen.getByText('Second text')).toBeInTheDocument();
    expect(screen.queryByTestId('tour-spotlight')).not.toBeInTheDocument();
    expect(button('Next')).toHaveFocus();
  });

  it('finishes with Got it, and says it was finished', async () => {
    const onClose = vi.fn();
    const user = await openTour({ onClose });
    await user.click(button('Next'));
    await user.click(button('Next'));
    expect(screen.queryByRole('button', { name: 'Skip' })).not.toBeInTheDocument();
    await user.click(button('Got it'));

    expect(onClose).toHaveBeenCalledWith(true);
    expect(tour()).not.toBeInTheDocument();
  });

  it.each(['Skip', 'Close tutorial'])('closes with %s as not finished', async (name) => {
    const onClose = vi.fn();
    const user = await openTour({ onClose });
    await user.click(button(name));

    expect(onClose).toHaveBeenCalledWith(false);
  });

  it('moves with the arrow keys, and Right does not close it at the end', async () => {
    const onClose = vi.fn();
    const user = await openTour({ onClose });
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}');
    expect(screen.getByText('Third text')).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByText('Second text')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes only itself on Escape, and gives the focus back', async () => {
    const onClose = vi.fn();
    const onDialogClose = vi.fn();
    const user = await openTour({ onClose, onDialogClose });
    await user.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledWith(false);
    expect(onDialogClose).not.toHaveBeenCalled();
    expect(button('Show me')).toHaveFocus();

    // With the tour gone, Escape is the pop-up's again.
    await user.keyboard('{Escape}');
    expect(onDialogClose).toHaveBeenCalledOnce();
  });

  it('keeps Tab inside the card', async () => {
    const user = await openTour();
    const inside = [button('Close tutorial'), button('Skip'), button('Next')];

    await user.tab();
    expect(inside[0]).toHaveFocus();
    await user.tab();
    await user.tab();
    expect(inside[2]).toHaveFocus();
    await user.tab({ shift: true });
    expect(inside[1]).toHaveFocus();
  });

  it('starts at the first step again when reopened', async () => {
    const user = await openTour();
    await user.click(button('Next'));
    await user.keyboard('{Escape}');
    await user.click(button('Show me'));

    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument();
  });
});

describe('tour storage', () => {
  it('remembers a seen tour', () => {
    expect(hasSeenTour('a-tour')).toBe(false);
    markTourSeen('a-tour');
    expect(hasSeenTour('a-tour')).toBe(true);
  });

  it('still remembers it for this visit when storage is blocked', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.spyOn(window.localStorage.__proto__, 'getItem').mockImplementation(blocked);
    vi.spyOn(window.localStorage.__proto__, 'setItem').mockImplementation(blocked);

    expect(hasSeenTour('blocked-tour')).toBe(false);
    markTourSeen('blocked-tour');
    expect(hasSeenTour('blocked-tour')).toBe(true);
  });
});

describe('placing the card', () => {
  const card = { width: 340, height: 220 };
  const phone = { width: 375, height: 667 };

  /** The card is on the screen and does not cover the spotlight. */
  function expectClear(place, viewport) {
    const { top, left } = place.card;
    expect(top).toBeGreaterThanOrEqual(MARGIN);
    expect(left).toBeGreaterThanOrEqual(MARGIN);
    expect(top + card.height).toBeLessThanOrEqual(viewport.height - MARGIN);
    expect(left + card.width).toBeLessThanOrEqual(viewport.width - MARGIN);
    const { spot } = place;
    expect(spot.top + spot.height <= top || spot.top >= top + card.height).toBe(true);
  }

  it('goes under the element', () => {
    const place = placeTour({ top: 100, left: 30, width: 150, height: 40 }, card, phone);

    expect(place.spot).toEqual({ top: 92, left: 22, width: 166, height: 56 });
    expect(place.card.top).toBe(160);
    expectClear(place, phone);
  });

  it('flips above when there is no room below', () => {
    const place = placeTour({ top: 560, left: 200, width: 150, height: 40 }, card, phone);

    expect(place.card.top + card.height).toBeLessThan(560);
    expectClear(place, phone);
  });

  it.each([
    ['taller than the screen', { top: 0, left: 20, width: 335, height: 900 }],
    ['filling the middle', { top: 150, left: 20, width: 335, height: 370 }],
    ['low and tall', { top: 220, left: 20, width: 335, height: 440 }],
  ])('never covers the spotlight of an element %s', (_, target) => {
    const place = placeTour(target, card, phone);

    expect(place.spot.height).toBeGreaterThan(0);
    expectClear(place, phone);
  });

  it('sits in the middle without an element', () => {
    expect(placeTour(null, card, phone)).toEqual({ card: { top: 223.5, left: 17.5 }, spot: null });
  });

  it('centres a small element and puts a tall one at the top', () => {
    expect(scrollBlock(60, 220, 667)).toBe('center');
    expect(scrollBlock(420, 220, 667)).toBe('start');
  });
});
