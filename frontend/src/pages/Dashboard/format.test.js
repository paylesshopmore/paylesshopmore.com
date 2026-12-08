import { afterEach, describe, expect, it } from 'vitest';
import { setDateLanguage } from '../../i18n/dateLocale';
import { formatDate } from './format';

afterEach(() => setDateLanguage('nl'));

describe('formatDate', () => {
  it.each([
    ['nl', /22 okt 2026/],
    ['en', /22 Oct 2026/],
    ['pap', /22 okt 2026/],
  ])('follows the chosen language (%s)', (language, expected) => {
    setDateLanguage(language);
    expect(formatDate('2026-10-22T12:00:00Z')).toMatch(expected);
  });
});
