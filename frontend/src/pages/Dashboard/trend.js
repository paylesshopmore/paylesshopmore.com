/**
 * The change from the previous period: (current - previous) / previous * 100.
 *
 * Returns null when there is nothing to compare, and { direction, percent },
 * where percent is null for "new": there was nothing before, so there is no
 * percentage to give.
 *
 * The number shown above it must be `current` itself. Showing a running total
 * with a change that is about the period gave "17 customers, -100%".
 */
export function change(trend) {
  if (!trend) return null;
  const { current, previous } = trend;
  if (current === previous) return { direction: 'flat', percent: 0 };
  if (previous === 0) return { direction: 'up', percent: null };
  return {
    direction: current > previous ? 'up' : 'down',
    percent: Math.round(((current - previous) / previous) * 100),
  };
}
