import { COUNTRIES } from './countries';

/** A place a city name can mean: "Lagos" is Lagos, Nigeria and also Lagos, Faro, Portugal. */
export type CityMatch = { city: string; state: string; country: string; countryCode: string };

type CityData = { states: Array<[string, string]>; cities: Array<[string, number]> };

const fold = (text: string) =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const countryName = new Map(COUNTRIES.map(c => [c.code, c.name]));

export type CityIndex = {
  /** Every place with exactly this name (any case or accents), Nigeria first. */
  lookup: (name: string) => CityMatch[];
  /** Names that start with what was typed, for suggestions, Nigeria and big places first. */
  suggest: (prefix: string, limit?: number) => CityMatch[];
};

/** Builds the lookup from the bundled data (src/data/cities.json). Exported for tests. */
export function buildCityIndex(data: CityData): CityIndex {
  const all: Array<CityMatch & { key: string }> = data.cities.map(([city, stateIndex]) => {
    const [countryCode, state] = data.states[stateIndex];
    return { city, state, countryCode, country: countryName.get(countryCode) ?? countryCode, key: fold(city) };
  });
  const byName = new Map<string, CityMatch[]>();
  for (const { key, ...match } of all) {
    const list = byName.get(key) ?? [];
    list.push(match);
    byName.set(key, list);
  }
  return {
    lookup: name => byName.get(fold(name)) ?? [],
    suggest: (prefix, limit = 8) => {
      const q = fold(prefix);
      if (q.length < 2) return [];
      const out: CityMatch[] = [];
      for (const { key, ...match } of all) {
        if (key.startsWith(q)) out.push(match);
        if (out.length >= limit) break;
      }
      return out;
    },
  };
}

let loading: Promise<CityIndex> | null = null;

/**
 * The city list is about 200 KB, so it is fetched only when someone starts typing in a city
 * field, once per visit.
 */
export function loadCityIndex(): Promise<CityIndex> {
  loading ??= import('@/data/cities.json').then(module => buildCityIndex((module.default ?? module) as unknown as CityData));
  return loading;
}

/**
 * What choosing a city does to the state and country next to it:
 *  - one place with that name: fill both (Akure: Ondo, Nigeria);
 *  - several: offer only those states, and fill the country only if they share it;
 *  - none: nothing changes, the typed city is kept as it is.
 * A state or country the person typed themselves is never replaced: `fill` holds only empty fields.
 */
export function resolveCity(
  matches: CityMatch[],
  current: { state?: string; country?: string } = {},
): { fill: { state?: string; country?: string }; stateOptions: CityMatch[] } {
  if (matches.length === 0) return { fill: {}, stateOptions: [] };
  const empty = (value?: string) => !value || !value.trim();
  const places = dedupe(matches);
  if (places.length === 1) {
    const [only] = places;
    return {
      fill: {
        ...(empty(current.state) && only.state ? { state: only.state } : {}),
        ...(empty(current.country) ? { country: only.country } : {}),
      },
      stateOptions: places,
    };
  }
  const countries = new Set(places.map(p => p.country));
  return {
    fill: countries.size === 1 && empty(current.country) ? { country: places[0].country } : {},
    stateOptions: places,
  };
}

/** Picking one of the offered states fills the country, if it is still empty. */
export function countryForState(option: CityMatch, current: { country?: string } = {}): { country?: string } {
  return !current.country || !current.country.trim() ? { country: option.country } : {};
}

const dedupe = (matches: CityMatch[]) => {
  const seen = new Set<string>();
  return matches.filter(m => {
    const key = `${m.countryCode}|${m.state}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};
