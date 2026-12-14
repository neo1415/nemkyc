import React, { useEffect, useMemo, useState } from 'react';
import { Combobox, type ComboOption } from './Combobox';
import { findCountry, flagEmoji, searchCountries, storedValue, type PlaceKind } from './countries';
import { loadCityIndex, type CityIndex, type CityMatch } from './cityLookup';
import { NIGERIAN_STATES } from './nigerianStates';

type Common = {
  id?: string;
  name?: string;
  value: string;
  onChange: (text: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  placeholder?: string;
  'aria-describedby'?: string;
  'aria-required'?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
};

/**
 * Country or nationality, with flags. Stores the same text the forms always stored: the country
 * name ("Nigeria") or the nationality word ("Nigerian"). Anything typed that is not in the list is
 * kept as typed, so older answers still show.
 */
export function CountryInput({ kind, extraOptions = [], ...props }: Common & { kind: PlaceKind; extraOptions?: string[] }) {
  const { value, onChange } = props;
  const known = findCountry(value);
  // When the box already holds a country, opening it shows the whole list, not just that one.
  const query = known && storedValue(known, kind).toLowerCase() === value.trim().toLowerCase() ? '' : value;
  const options = useMemo<ComboOption[]>(() => {
    const found = searchCountries(query, kind).map(c => ({
      key: c.code, value: storedValue(c, kind), label: storedValue(c, kind), flag: flagEmoji(c.code),
      hint: kind === 'nationality' ? c.name : undefined,
    }));
    const extras = extraOptions
      .filter(text => !query || text.toLowerCase().startsWith(query.trim().toLowerCase()))
      .map(text => ({ key: `extra-${text}`, value: text, label: text, flag: '' }));
    return [...found, ...extras];
  }, [query, kind, extraOptions]);

  return (
    <Combobox
      {...props}
      options={options}
      leadingFlag={known ? flagEmoji(known.code) : undefined}
      placeholder={props.placeholder ?? (kind === 'nationality' ? 'Start typing, e.g. Nigerian' : 'Start typing, e.g. Nigeria')}
      emptyText="No match. You can keep what you typed."
      autoComplete={kind === 'country' ? 'country-name' : 'off'}
      onCommit={text => {
        // "nigeria" or "UK" becomes the usual spelling; anything else stays as typed.
        const match = findCountry(text);
        if (match && storedValue(match, kind) !== text) onChange(storedValue(match, kind));
      }}
    />
  );
}

let cityIndex: CityIndex | null = null;

/** The city list, loaded on first use. Re-renders the caller once it has arrived. */
function useCityIndex(): [CityIndex | null, () => void] {
  const [index, setIndex] = useState<CityIndex | null>(cityIndex);
  const load = () => {
    if (cityIndex) { setIndex(cityIndex); return; }
    loadCityIndex().then(loaded => { cityIndex = loaded; setIndex(loaded); }).catch(() => { /* suggestions are optional */ });
  };
  return [index, load];
}

const placeOption = (m: CityMatch): ComboOption => ({
  key: `${m.city}|${m.state}|${m.countryCode}`,
  value: m.city,
  label: m.city,
  hint: [m.state, m.country].filter(Boolean).join(', '),
  flag: flagEmoji(m.countryCode),
});

/** The credit the GeoNames licence (CC BY 4.0) asks for, under lists built from its data. */
export function GeoNamesCredit() {
  return (
    <span data-testid="geonames-credit">
      Place suggestions:{' '}
      <a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">GeoNames</a>,{' '}
      <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">CC BY 4.0</a>
    </span>
  );
}

/**
 * City with suggestions from the bundled list (Nigeria first). Choosing a suggestion, or leaving
 * the box with a name that is in the list, reports the matching places so the state and country
 * can be filled in. Typing any other place is fine.
 */
export function CityInput({ onPlaces, ...props }: Common & {
  /** The places the city could be: one when a suggestion was chosen, all with the name otherwise. */
  onPlaces?: (matches: CityMatch[]) => void;
}) {
  const [index, load] = useCityIndex();
  const options = useMemo(() => (index ? index.suggest(props.value, 8).map(placeOption) : []), [index, props.value]);
  return (
    <Combobox
      {...props}
      options={options}
      onFirstUse={load}
      footer={options.length > 0 ? <GeoNamesCredit /> : undefined}
      autoComplete="address-level2"
      placeholder={props.placeholder ?? 'e.g. Ikeja'}
      onSelect={option => {
        const [city, state, code] = option.key.split('|');
        const match = index?.lookup(city).find(m => m.state === state && m.countryCode === code);
        if (match) onPlaces?.([match]);
      }}
      onCommit={text => {
        if (!text.trim() || !onPlaces) return;
        // The list may still be on its way if the person typed and moved on quickly.
        if (index) onPlaces(index.lookup(text));
        else loadCityIndex().then(loaded => onPlaces(loaded.lookup(text))).catch(() => { /* optional */ });
      }}
    />
  );
}

/** Same as CityInput's list, for a state field: the states a city name could be in. */
export function useStatesForCity(city: string | undefined): CityMatch[] {
  const [index, load] = useCityIndex();
  useEffect(() => { if (city && city.trim()) load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [city]);
  return useMemo(() => {
    if (!index || !city?.trim()) return [];
    const seen = new Set<string>();
    return index.lookup(city).filter(m => {
      const key = `${m.countryCode}|${m.state}`;
      if (seen.has(key) || !m.state) return false;
      seen.add(key);
      return true;
    });
  }, [index, city]);
}

/**
 * State or region. When the city next to it is in the list, only that city's states are offered
 * (Lagos: Lagos, Nigeria or Faro, Portugal) and picking one reports it so the country can be
 * filled. Otherwise Nigerian states are suggested while the country is Nigeria or empty.
 */
export function StateInput({ cityStates, country, onPlace, ...props }: Common & {
  cityStates: CityMatch[];
  country?: string;
  onPlace?: (match: CityMatch) => void;
}) {
  const typed = props.value.trim().toLowerCase();
  const options = useMemo<ComboOption[]>(() => {
    if (cityStates.length > 0) {
      return cityStates.map(m => ({ key: `${m.countryCode}|${m.state}`, value: m.state, label: m.state, hint: m.country, flag: flagEmoji(m.countryCode) }));
    }
    const inNigeria = !country?.trim() || findCountry(country)?.code === 'NG';
    if (!inNigeria) return [];
    const exact = NIGERIAN_STATES.some(s => s.toLowerCase() === typed);
    return NIGERIAN_STATES
      .filter(s => exact || !typed || s.toLowerCase().includes(typed))
      .map(s => ({ key: s, value: s, label: s }));
  }, [cityStates, country, typed]);

  return (
    <Combobox
      {...props}
      options={options}
      footer={cityStates.length > 0 ? <GeoNamesCredit /> : undefined}
      autoComplete="address-level1"
      placeholder={props.placeholder ?? (cityStates.length > 1 ? 'Choose the state' : 'e.g. Lagos')}
      onSelect={option => {
        const match = cityStates.find(m => `${m.countryCode}|${m.state}` === option.key);
        if (match) onPlace?.(match);
      }}
    />
  );
}
