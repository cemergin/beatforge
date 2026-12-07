import type { Difficulty, Genre, KitId, Pattern, RegionId } from '../../patterns/types';

export interface FilterState {
  meters: string[];
  regions: RegionId[];
  genres: Genre[];
  kits: KitId[];
  /** Source filter — 'all' shows everything, 'local' shows only
   *  user-saved (UserPattern records have user: true), 'seed' shows
   *  only the curated corpus. */
  source: 'all' | 'local' | 'seed';
  difficulties?: Difficulty[];
  oddOnly?: boolean;
  polyOnly?: boolean;
  mnemonicsOnly?: boolean;
}

export const DEFAULT_FILTERS: FilterState = {
  meters: [],
  regions: [],
  genres: [],
  kits: [],
  source: 'all',
  difficulties: [],
  oddOnly: false,
  polyOnly: false,
  mnemonicsOnly: false,
};

const EVEN_NUMERATORS = new Set([2, 3, 4, 6, 8, 12, 16]);

export function isOddMeter(timeSig: string): boolean {
  const num = parseInt(timeSig.split('/')[0] ?? '', 10);
  return Number.isFinite(num) && !EVEN_NUMERATORS.has(num);
}

/** Sort time signatures numerically by numerator, then denominator
 *  (2/4, 3/4, 4/4, 5/4, 5/8, 6/8, 7/8, 9/8, 10/8, 11/16, 12/8…). */
export function sortMetersNumerically(meters: readonly string[]): string[] {
  return [...meters].sort((a, b) => {
    const [an, ad] = a.split('/').map(Number);
    const [bn, bd] = b.split('/').map(Number);
    if (an !== bn) return (an || 99) - (bn || 99);
    return (ad || 99) - (bd || 99);
  });
}

export function countActiveFilters(f: FilterState): number {
  return (
    f.meters.length
    + f.regions.length
    + f.genres.length
    + f.kits.length
    + (f.difficulties?.length ?? 0)
    + (f.source !== 'all' ? 1 : 0)
    + (f.oddOnly ? 1 : 0)
    + (f.polyOnly ? 1 : 0)
    + (f.mnemonicsOnly ? 1 : 0)
  );
}

/** Apply the filter chips to a list of patterns. Empty arrays mean
 *  "no filter on this axis" — the AND-of-rows / OR-within-rows
 *  combinator the chip UI implies.
 *
 *  Pure function — extracted from Library.tsx for testability. */
export function applyFilters(patterns: Pattern[], filters: FilterState): Pattern[] {
  return patterns.filter((p) => {
    if (filters.meters.length && !filters.meters.includes(p.timeSig)) return false;
    if (filters.regions.length && !filters.regions.includes(p.region)) return false;
    if (filters.genres.length && !filters.genres.includes(p.genre)) return false;
    if (filters.kits.length && !filters.kits.includes(p.defaultKit)) return false;
    if (filters.difficulties?.length && !filters.difficulties.includes(p.difficulty)) return false;
    if (filters.oddOnly && !isOddMeter(p.timeSig)) return false;
    if (filters.polyOnly && !p.poly) return false;
    if (filters.mnemonicsOnly && !(p.mnemonics && p.mnemonics.length > 0)) return false;
    if (filters.source === 'local' && !isUserPattern(p)) return false;
    if (filters.source === 'seed' && isUserPattern(p)) return false;
    return true;
  });
}

/** Is this a user-saved pattern? UserPattern carries user: true on
 *  the Pattern object, but Pattern's TS type doesn't include the
 *  flag — read it as a structural property without widening the
 *  base type. */
export function isUserPattern(p: Pattern): boolean {
  return (p as Pattern & { user?: boolean }).user === true;
}
