import { describe, expect, it } from 'vitest';
import { change } from './trend';

describe('change', () => {
  it.each([
    ['previous 0 is "new", not a percentage', 3, 0, { direction: 'up', percent: null }],
    ['equal', 5, 5, { direction: 'flat', percent: 0 }],
    ['both 0', 0, 0, { direction: 'flat', percent: 0 }],
    ['up', 15, 10, { direction: 'up', percent: 50 }],
    ['down', 5, 10, { direction: 'down', percent: -50 }],
    ['down to nothing', 0, 2, { direction: 'down', percent: -100 }],
  ])('%s', (_, current, previous, expected) => {
    expect(change({ current, previous })).toEqual(expected);
  });

  it('says nothing without a trend', () => {
    expect(change(undefined)).toBeNull();
  });
});
