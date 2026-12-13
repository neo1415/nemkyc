import data from '@/data/countries.json';

/** One country: ISO 3166 code, its English name and the nationality word ("Nigeria", "Nigerian"). */
export type Country = { code: string; name: string; nationality: string; aliases?: string[] };

export const COUNTRIES: readonly Country[] = (data as { countries: Country[] }).countries;

/** What a country or nationality field stores: the name ("Nigeria") or the nationality ("Nigerian"). */
export type PlaceKind = 'country' | 'nationality';

/**
 * The flag as an emoji, built from the two letters of the ISO code, so no image is downloaded.
 * Devices without flag emoji show the two letters instead, which still reads fine.
 */
export function flagEmoji(code: string): string {
  if (!/^[A-Z]{2}$/i.test(code)) return '';
  return String.fromCodePoint(...code.toUpperCase().split('').map(c => 0x1f1e6 + c.charCodeAt(0) - 65));
}

const fold = (text: string) =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The text a field of this kind stores for a country. */
export const storedValue = (country: Country, kind: PlaceKind) =>
  kind === 'nationality' ? country.nationality || country.name : country.name;

/**
 * The country a stored answer refers to, matching the name, the nationality word or a common
 * alias ("UK", "Ivory Coast"). Undefined for anything else, which is still shown as typed.
 */
export function findCountry(value: unknown): Country | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const key = fold(value);
  // A bare code counts only when typed as one ("NG"); "Ni" half-way through "Nigeria" is not Nicaragua.
  const code = /^[A-Z]{2}$/.test(value.trim()) ? value.trim() : '';
  return COUNTRIES.find(c =>
    fold(c.name) === key || (c.nationality && fold(c.nationality) === key) || c.code === code
    || c.aliases?.some(a => fold(a) === key));
}

/** Nigeria first, then the neighbours people most often name, then everyone else A to Z. */
const PINNED = ['NG', 'GH', 'GB', 'US'];

/**
 * The countries to offer for what has been typed: names that start with it first, then names
 * that contain it (4+ letters), then nationality words and aliases. Nigeria leads an empty search.
 */
export function searchCountries(query: string, kind: PlaceKind, limit = 300): Country[] {
  const list = kind === 'nationality' ? COUNTRIES.filter(c => c.nationality) : COUNTRIES;
  const q = fold(query);
  if (!q) {
    const pinned = PINNED.map(code => list.find(c => c.code === code)).filter((c): c is Country => !!c);
    return [...pinned, ...list.filter(c => !PINNED.includes(c.code))].slice(0, limit);
  }
  const scored: Array<[number, Country]> = [];
  for (const c of list) {
    const primary = fold(storedValue(c, kind));
    const other = fold(kind === 'nationality' ? c.name : c.nationality);
    const aliases = (c.aliases ?? []).map(fold);
    let score = -1;
    if (primary.startsWith(q)) score = 0;
    else if (primary.split(' ').some(w => w.startsWith(q))) score = 1;
    else if (other.startsWith(q) || aliases.some(a => a.startsWith(q)) || c.code.toLowerCase() === q) score = 2;
    // Letters in the middle of a name ("ni" in "Albania") only count once the search is longer.
    else if (q.length >= 4 && primary.includes(q)) score = 3;
    if (score >= 0) scored.push([score + (c.code === 'NG' ? -0.5 : 0), c]);
  }
  return scored.sort((a, b) => a[0] - b[0]).map(([, c]) => c).slice(0, limit);
}
