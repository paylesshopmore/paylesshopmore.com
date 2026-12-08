// A soft warning for a weight that does not fit what is in the box ("a laptop
// of 23 kg"). It never blocks saving: a box can hold more than the description
// says.

// Normal weight of ONE item with its packaging, in kg: [lowest, highest].
const ITEMS = [
  [/laptops?|notebooks?|macbooks?/, 0.5, 8],
  [/(?:smart|i)?phones?|telefoons?|mobiel(?:tje)?s?/, 0.1, 2],
  [/tablets?|ipads?/, 0.2, 3],
  [/pcs?|computers?|desktops?/, 2, 30],
  [/tv'?s?|televisies?|televisions?/, 3, 60],
  [/shoes|sneakers|schoenen/, 0.2, 8],
];

/** @returns {{item: string, low: number, high: number} | null} */
export function weightWarning(description, kilos) {
  const weight = Number(String(kilos ?? '').replace(',', '.'));
  if (!(weight > 0)) return null;

  const text = String(description ?? '').toLowerCase();
  const found = [];
  for (const [words, low, high] of ITEMS) {
    // "2x laptop" and "2 laptops" may weigh twice as much.
    const match = text.match(new RegExp(`(?:\\b(\\d{1,2})\\s*x?\\s*)?\\b(${words.source})\\b`));
    if (match) found.push({ item: match[2], low, high: high * Number(match[1] || 1) });
  }
  if (found.length === 0) return null;

  // Several kinds of item: they may all be in the same box.
  const low = Math.min(...found.map((row) => row.low));
  const high = found.reduce((total, row) => total + row.high, 0);
  if (weight >= low && weight <= high) return null;
  return { item: found.map((row) => row.item).join(', '), low, high };
}
