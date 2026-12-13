import { allFields } from './conditions';
import type { Answers, FormSchema } from './types';

/**
 * Some legacy forms store a list of files as numbered keys (pictureOfLoss1, pictureOfLoss2, …).
 * The schema writes such a field's key as "pictureOfLoss{n}". In the form it is one list;
 * these helpers convert to and from the stored shape so records stay identical to the old ones.
 */
const INDEXED = /^([A-Za-z_]\w*)\{n\}$/;

export const isIndexedKey = (key: string) => INDEXED.test(key);

/** Form answers -> stored document. */
export function toStored(schema: FormSchema, answers: Answers): Answers {
  const out: Answers = { ...answers };
  for (const { field, parent } of allFields(schema)) {
    if (parent) continue;
    const m = field.key.match(INDEXED);
    if (!m || !(field.key in out)) continue;
    const list = Array.isArray(out[field.key]) ? (out[field.key] as unknown[]) : [out[field.key]];
    delete out[field.key];
    list.forEach((v, i) => { out[`${m[1]}${i + 1}`] = v; });
  }
  return out;
}

/** Stored document -> form answers (for drafts, staff records and PDFs of old submissions). */
export function fromStored(schema: FormSchema, doc: Answers): Answers {
  const out: Answers = { ...doc };
  for (const { field, parent } of allFields(schema)) {
    if (parent) continue;
    const m = field.key.match(INDEXED);
    if (!m) continue;
    const re = new RegExp(`^${m[1]}(\\d+)$`);
    const found = Object.keys(out).map(k => [k, k.match(re)] as const).filter(([, x]) => x)
      .sort((a, b) => Number(a[1]![1]) - Number(b[1]![1]));
    if (!found.length) continue;
    out[field.key] = found.map(([k]) => out[k]);
    for (const [k] of found) delete out[k];
  }
  return out;
}
