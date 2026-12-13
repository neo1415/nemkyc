'use strict';

/**
 * Server-side port of src/utils/verificationMatcher.ts. Guests never receive registry data, so the
 * comparison between what they typed and what the NIN/CAC registry holds happens here and only the
 * verdict goes back. Messages never reveal the registry values.
 *
 * The same matcher decides "verified" when a form is submitted (submissionIdentity.cjs).
 */

const COMPANY_SUFFIXES = {
  'public limited company': 'plc',
  'private limited company': 'ltd',
  'limited liability company': 'llc',
  limited: 'ltd',
  incorporated: 'inc',
  corporation: 'corp',
  company: 'co',
};

function normalizeText(text) {
  if (!text) return '';
  // Punctuation becomes a space so "Okafor-Eze" and "NEM Insurance Plc." compare word by word.
  let normalized = String(text).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().replace(/\s+/g, ' ');
  for (const [full, abbr] of Object.entries(COMPANY_SUFFIXES)) {
    normalized = normalized.replace(new RegExp(`\\s+${full}$`, 'g'), ` ${abbr}`);
    normalized = normalized.replace(new RegExp(`\\s+${full}\\s+`, 'g'), ` ${abbr} `);
  }
  return normalized;
}

const words = (text) => normalizeText(text).split(' ').filter(Boolean);

/**
 * Word-overlap similarity (0-1), weighted towards the shorter name so abbreviations still match.
 * Whole words only (audit S-08): part of a word never counts, so "a" does not match "Adebayo".
 */
function calculateSimilarity(str1, str2) {
  const words1 = words(str1);
  const unmatched = words(str2);
  const total2 = unmatched.length;
  if (!words1.length || !total2) return 0;

  let matchCount = 0;
  for (const word of words1) {
    const index = unmatched.indexOf(word);
    if (index === -1) continue;
    matchCount++;
    unmatched.splice(index, 1);
  }
  const shortSimilarity = matchCount / Math.min(words1.length, total2);
  const longSimilarity = matchCount / Math.max(words1.length, total2);
  return shortSimilarity * 0.7 + longSimilarity * 0.3;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY_MS = 24 * 60 * 60 * 1000;
const monthNumber = (name) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

const validDay = (year, month, day) => (year >= 1900 && year <= 2100 && month >= 1 && month <= 12
  && day >= 1 && day <= 31 ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : null);

/**
 * Reduces any date the form or a registry produces to a calendar day 'YYYY-MM-DD', without ever
 * going through a time zone:
 *   1990-05-22 / 22-05-1990 / 22/05/1990 / 22-May-1990 / 22 May 1990   (registry and form values)
 *   1990-05-21T23:00:00.000Z   (a date picker's local midnight serialised in UTC+1)
 *   Tue May 22 1990 00:00:00 GMT+0100 (West Africa Standard Time)   (a Date turned into text; the
 *                                    KYC and NFIU forms save dates this way)
 * A timestamp is rounded to the nearest UTC day: local midnight anywhere from UTC-11 to UTC+12
 * lands on the day the customer picked. Comparing in UTC without rounding made every Nigerian
 * birthday look a day early.
 */
function toCalendarDay(value) {
  if (!value) return null;
  if (value instanceof Date) value = value.toISOString();
  const str = String(value).trim();

  if (/\dT\d/.test(str)) {
    const time = Date.parse(str);
    if (isNaN(time)) return null;
    const day = new Date(Math.round(time / DAY_MS) * DAY_MS);
    return validDay(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate());
  }

  let m = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) return validDay(+m[1], +m[2], +m[3]);
  m = str.match(/^(\d{1,2})[-/ ](\d{1,2})[-/ ](\d{4})$/);
  if (m) return validDay(+m[3], +m[2], +m[1]);
  m = str.match(/^(\d{1,2})[-/ ]([A-Za-z]{3,})[-/ ,]*(\d{4})$/);
  if (m) return validDay(+m[3], monthNumber(m[2]), +m[1]);
  // Date.toString(): the day as the customer's own clock showed it, so no time zone maths.
  m = str.match(/^[A-Za-z]{3},? ([A-Za-z]{3}) (\d{1,2}),? (\d{4})\b/);
  if (m) return validDay(+m[3], monthNumber(m[1]), +m[2]);
  return null;
}

/** Same calendar day. Fails closed: a missing or unreadable date is never a match (audit S-08). */
function datesMatch(a, b) {
  const d1 = toCalendarDay(a);
  const d2 = toCalendarDay(b);
  return Boolean(d1 && d2 && d1 === d2);
}

const firstString = (source, keys) => {
  for (const key of keys) {
    const value = source?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
};

/** Normalizes current and legacy DataPro/cache response shapes. */
function normalizeNINVerificationData(rawData) {
  let source = rawData?.ResponseData || rawData?.responseData || rawData?.data || rawData || {};
  if (source?.ResponseData || source?.responseData) source = source.ResponseData || source.responseData;
  return {
    firstName: firstString(source, ['firstName', 'firstname', 'FirstName', 'first_name', 'givenName', 'forename']),
    middleName: firstString(source, ['middleName', 'middlename', 'MiddleName', 'middle_name', 'otherNames']),
    lastName: firstString(source, ['lastName', 'lastname', 'LastName', 'last_name', 'surname', 'Surname', 'familyName']),
    fullName: firstString(source, ['fullName', 'fullname', 'FullName', 'full_name', 'name', 'Name']),
    birthdate: firstString(source, ['birthdate', 'birthDate', 'BirthDate', 'date_of_birth']),
    dateOfBirth: firstString(source, ['dateOfBirth', 'DateOfBirth', 'dob', 'DOB']),
    gender: firstString(source, ['gender', 'Gender', 'sex', 'Sex']),
  };
}

const GENDER_VARIANTS = [['male', 'm', 'man'], ['female', 'f', 'woman']];
const MIN_NAME_LENGTH = 2;

/**
 * Collects a comparison's findings. The verdict fails closed (audit S-08): `matches` is true only
 * when every required detail was compared and agreed.
 *   mismatches    the customer's details differ from the registry (they can correct them)
 *   inconclusive  a detail could not be compared at all (missing or unreadable on either side);
 *                 not something the customer can fix, so the submission goes to manual review,
 *                 unverified
 * Messages never contain registry values.
 */
function createVerdict() {
  const mismatches = [];
  const warnings = [];
  const fields = [];
  const inconclusive = [];
  return {
    mismatch(field, message) { fields.push(field); mismatches.push(message); },
    warn(message) { warnings.push(message); },
    cannotCompare(reason) { inconclusive.push(reason); },
    result: () => ({ matches: mismatches.length === 0 && inconclusive.length === 0, mismatches, warnings, fields, inconclusive }),
  };
}

/** Compares a date the customer entered with the registry's. Both must be readable. */
function compareDates(verdict, { field, label, entered, registry, registryName }) {
  const registryDay = toCalendarDay(registry);
  const enteredDay = toCalendarDay(entered);
  if (!registryDay) verdict.cannotCompare(`The ${registryName} record has no readable ${label}.`);
  else if (!enteredDay) verdict.cannotCompare(`The ${label} entered is missing or could not be read.`);
  else if (enteredDay !== registryDay) {
    verdict.mismatch(field, `The ${label} you entered does not match the ${registryName} verification records. Please verify the date is correct.`);
  }
}

/**
 * First name, last name and date of birth must all agree with the registry.
 * @param entered { firstName, lastName, dateOfBirth, gender } as typed by the customer
 * @param verificationData registry response
 * @returns { matches, mismatches: string[], warnings: string[], fields: string[], inconclusive: string[] }
 */
function matchNINData(entered = {}, verificationData = {}) {
  const verdict = createVerdict();
  const v = normalizeNINVerificationData(verificationData);
  const registryWords = words([v.firstName, v.middleName, v.lastName, v.fullName].filter(Boolean).join(' '));
  const inRegistry = (value) => words(value).length > 0 && words(value).every((word) => registryWords.includes(word));
  // Registries sometimes hold the names in another order (surname first, middle name as first name).
  const bothNamesInRegistry = inRegistry(entered.firstName) && inRegistry(entered.lastName);

  if (registryWords.length === 0) verdict.cannotCompare('The NIN record has no name.');
  const checkName = (field, label, registryValue) => {
    const value = entered[field];
    if (!words(value).some((word) => word.length >= MIN_NAME_LENGTH)) {
      verdict.mismatch(field, `Please enter your full ${label}.`);
      return;
    }
    if (registryWords.length === 0) return;
    const matchesField = registryValue ? calculateSimilarity(value, registryValue) >= 0.6 : inRegistry(value);
    if (!matchesField && !bothNamesInRegistry) {
      verdict.mismatch(field, `The ${label} you entered does not match the NIN verification records. Please verify the ${label} is correct.`);
    }
  };
  checkName('firstName', 'first name', v.firstName);
  checkName('lastName', 'last name', v.lastName);

  compareDates(verdict, {
    field: 'dateOfBirth', label: 'date of birth', entered: entered.dateOfBirth, registry: v.birthdate || v.dateOfBirth, registryName: 'NIN',
  });

  if (entered.gender && v.gender) {
    const g1 = normalizeText(entered.gender);
    const g2 = normalizeText(v.gender);
    const same = g1 === g2 || GENDER_VARIANTS.some((set) => set.includes(g1) && set.includes(g2));
    if (!same) verdict.warn('The gender differs from NIN records. Please verify this is correct.');
  }

  return verdict.result();
}

/**
 * Company name and incorporation date must both agree with the registry.
 * @param entered { companyName, registrationDate, address } as typed by the customer
 * @param verificationData registry response ({ name, registrationDate, address? })
 */
function matchCACData(entered = {}, verificationData = {}) {
  const verdict = createVerdict();

  if (words(entered.companyName).length === 0) {
    verdict.mismatch('companyName', 'Please enter the company name.');
  } else if (words(verificationData.name).length === 0) {
    verdict.cannotCompare('The CAC record has no company name.');
  } else {
    const similarity = calculateSimilarity(entered.companyName, verificationData.name);
    if (similarity < 0.5) {
      verdict.mismatch('companyName', 'The company name you entered does not match the CAC verification records. Please verify the company name is correct.');
    } else if (similarity < 0.8) {
      verdict.warn('The company name you entered is similar but not an exact match with CAC records. Please verify this is correct.');
    }
  }

  compareDates(verdict, {
    field: 'registrationDate', label: 'incorporation date', entered: entered.registrationDate, registry: verificationData.registrationDate, registryName: 'CAC',
  });

  if (entered.address && verificationData.address && calculateSimilarity(entered.address, verificationData.address) < 0.3) {
    verdict.warn('The office address differs from CAC records. Please verify the address is correct.');
  }

  return verdict.result();
}

module.exports = {
  calculateSimilarity,
  datesMatch,
  toCalendarDay,
  matchCACData,
  matchNINData,
  normalizeNINVerificationData,
};
