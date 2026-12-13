#!/usr/bin/env node
/**
 * Builds the bundled place data used by the country picker and the city suggestions:
 *   src/data/countries.json  every country: ISO code, name and nationality word
 *   src/data/cities.json     cities with their state and country (loaded lazily, only on forms with a city field)
 *
 * Sources (all free, no API calls at run time):
 *   - GeoNames gazetteer (CC BY 4.0, https://www.geonames.org) through the npm packages
 *     `all-the-cities` (MIT code, cities with population >= 1000) and `cities.json` (admin1 names).
 *   - `countries-list` (MIT) for country names, `i18n-nationality` (MIT) for nationality words.
 *
 * Kept: every Nigerian city in the gazetteer, and cities elsewhere with population >= 15,000.
 *
 * Run from an empty folder outside the repo:
 *   npm i --no-save all-the-cities@3.1.0 cities.json@1.1.67 countries-list@3.4.1 i18n-nationality@1.4.0
 *   NODE_PATH=$PWD/node_modules node <repo>/scripts/data/generate-place-data.cjs <repo>/src/data
 */
const fs = require('fs');
const path = require('path');

const out = process.argv[2];
if (!out) { console.error('Usage: generate-place-data.cjs <output folder>'); process.exit(1); }

const allCities = require('all-the-cities');
const admin1 = require('cities.json/admin1.json');
const { countries } = require('countries-list');
const nationality = require('i18n-nationality');
nationality.registerLocale(require('i18n-nationality/langs/en.json'));

// Names people in Nigeria write; old answers with the other spelling still display as typed.
const COUNTRY_NAME_OVERRIDES = {
  CI: "Côte d'Ivoire",
  CD: 'Democratic Republic of the Congo',
  CG: 'Republic of the Congo',
};
const ALIASES = {
  CI: ['Ivory Coast'], GB: ['UK', 'Britain', 'England', 'Scotland', 'Wales'], US: ['USA', 'America'],
  AE: ['UAE', 'Dubai'], CD: ['DRC', 'Congo'], CG: ['Congo'], NL: ['Holland'], KR: ['Korea'],
};

const countryList = Object.entries(countries)
  .map(([code, c]) => ({
    code,
    name: COUNTRY_NAME_OVERRIDES[code] || c.name,
    nationality: nationality.getName(code, 'en') || '',
    ...(ALIASES[code] ? { aliases: ALIASES[code] } : {}),
  }))
  .sort((a, b) => a.name.localeCompare(b.name, 'en'));

const admin1Name = new Map(admin1.map(a => [a.code, a.name]));
/** GeoNames writes some Nigerian states as "Ondo State"; the forms have always used "Ondo". */
const stateName = (country, code) => {
  let name = admin1Name.get(`${country}.${code}`) || '';
  if (country === 'NG') {
    name = name.replace(/ State$/, '');
    if (name === 'FCT') name = 'Federal Capital Territory';
  }
  return name;
};

const kept = allCities
  .filter(c => c.country === 'NG' || c.population >= 15000)
  .filter(c => countries[c.country]);
// Nigeria first, then the biggest places, so the first suggestions are the likely ones.
kept.sort((a, b) => (a.country === 'NG' ? 0 : 1) - (b.country === 'NG' ? 0 : 1) || b.population - a.population);

const states = [];
const stateIndex = new Map();
const cities = [];
const seen = new Set();
for (const c of kept) {
  const state = stateName(c.country, c.adminCode);
  const key = `${c.country}|${state}`;
  const dedupe = `${c.name}|${key}`;
  if (seen.has(dedupe)) continue;
  seen.add(dedupe);
  if (!stateIndex.has(key)) { stateIndex.set(key, states.length); states.push([c.country, state]); }
  cities.push([c.name, stateIndex.get(key)]);
}

fs.writeFileSync(path.join(out, 'countries.json'), JSON.stringify({
  source: 'countries-list (MIT) and i18n-nationality (MIT)',
  countries: countryList,
}) + '\n');
fs.writeFileSync(path.join(out, 'cities.json'), JSON.stringify({
  source: 'GeoNames (CC BY 4.0, https://www.geonames.org) via all-the-cities and cities.json',
  states,
  cities,
}) + '\n');
console.log(`countries: ${countryList.length}, states: ${states.length}, cities: ${cities.length}`);
