import { describe, expect, it } from 'vitest';
import { weightWarning } from './weightCheck';

describe('weightWarning', () => {
  it.each([
    ['Laptop', 23],
    ['PC', 78],
    ['2 pcs', 88],
    ['iPhone 15', '12,5'],
  ])('warns for %s of %s kg', (description, kilos) => {
    expect(weightWarning(description, kilos)).not.toBeNull();
  });

  it.each([
    ['Laptop', 2.5],
    ['3x laptop', 20],
    ['PC en laptop', 33],
    ['Kleding en boeken', 80],
    ['Laptop', ''],
    ['', 23],
  ])('says nothing for "%s" of "%s" kg', (description, kilos) => {
    expect(weightWarning(description, kilos)).toBeNull();
  });
});
