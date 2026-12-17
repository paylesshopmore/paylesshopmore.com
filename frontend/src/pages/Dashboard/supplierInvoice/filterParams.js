// The overview's filters as they live in the page address, and as the server names them.

/** The filters in the address, as short names. */
export const FILTER_KEYS = ['search', 'supplier', 'customer', 'customer_name', 'from', 'to', 'year', 'q'];

export function readFilters(params) {
  const filters = Object.fromEntries(FILTER_KEYS.map((key) => [key, params.get(key) ?? '']));
  filters.unreviewed = params.get('unreviewed') === '1';
  return filters;
}

/** The filters as the server's names. */
export function serverFilters(filters) {
  return {
    search: filters.search,
    supplier: filters.supplier,
    customer: filters.customer,
    date_from: filters.from,
    date_to: filters.to,
    year: filters.year,
    // A quarter only means something together with its year.
    quarter: filters.year && filters.q ? `${filters.year}-Q${filters.q}` : '',
  };
}

export function hasFilters(filters) {
  return FILTER_KEYS.some((key) => key !== 'customer_name' && filters[key]);
}
