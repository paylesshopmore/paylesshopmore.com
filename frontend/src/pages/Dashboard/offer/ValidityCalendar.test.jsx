// The calendar of the days an offer's price is valid.

import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/utils';
import { weeksBetween } from './calendarDays';
import ValidityCalendar from './ValidityCalendar';

afterEach(() => vi.useRealTimers());

describe('ValidityCalendar', () => {
  it('runs in whole weeks, Monday first, from the first day to the last', () => {
    // Monday 30 November 2026 to Friday 1 January 2027.
    const weeks = weeksBetween(new Date(2026, 10, 30), new Date(2027, 0, 1));

    expect(weeks).toHaveLength(5);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks[0][0]).toEqual(new Date(2026, 10, 30));
    expect(weeks.at(-1)[6]).toEqual(new Date(2027, 0, 3));
  });

  it('cannot be clicked unless it may be changed', () => {
    renderWithProviders(
      <ValidityCalendar from={new Date(2026, 10, 30)} to={new Date(2026, 11, 30)} />,
    );

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Last day')).not.toBeInTheDocument();
  });

  it('marks the first day, the last day, the days between and today', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 30, 12));
    renderWithProviders(
      <ValidityCalendar from={new Date(2026, 10, 30, 15)} to={new Date(2027, 0, 1)} />,
    );

    expect(screen.getByText('32 days')).toBeInTheDocument();
    const day = (name) => screen.getByRole('cell', { name });
    expect(day('30 November 2026')).toHaveAttribute('data-place', 'first');
    expect(day('30 November 2026')).toHaveAttribute('aria-current', 'date');
    expect(day('15 December 2026')).toHaveAttribute('data-place', 'valid');
    expect(day('1 January 2027')).toHaveAttribute('data-place', 'last');
    expect(day('2 January 2027')).not.toHaveAttribute('data-place');
  });
});
