import React from 'react';

/**
 * Turns a field's code name into words: "policeEscort" -> "police escort",
 * "accountOpeningDate2" -> "account opening date 2", "NAICOMForm" -> "NAICOM form".
 */
export function fieldLabel(path: string): string {
  const parts = path.split('.').filter(part => part !== 'root');
  const name = [...parts].reverse().find(part => !/^\d+$/.test(part)) ?? path;
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map(word => (word.length > 1 && word === word.toUpperCase() ? word : word.toLowerCase()))
    .join(' ');
  // "directors.0.firstName" -> "first name (item 1)"
  const position = parts.find(part => /^\d+$/.test(part));
  return position !== undefined ? `${words} (item ${Number(position) + 1})` : words;
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Yup writes its own message, starting with the field's code name, when a rule has none
 * ("policeEscort must be one of the following values: yes, no", "lossDate is a required field").
 * Those reach customers, so they are replaced with plain English. Messages a form wrote itself
 * are left exactly as they are.
 */
export function plainErrorMessage(message: unknown, path: string): string {
  const text = typeof message === 'string' ? message : '';
  if (!text) return 'Please check this answer.';
  const segments = path.split('.');
  const codeName = [...segments].reverse().find(part => !/^\d+$/.test(part) && part !== 'root') ?? path;
  const startsWithCodeName = text.startsWith(`${path} `) || text.startsWith(`${codeName} `)
    || /^[\w$]+(\[\d+\])?(\.[\w$]+(\[\d+\])?)+ /.test(text);
  if (!startsWithCodeName) return text;

  const label = fieldLabel(path);
  if (/must be one of the following values/.test(text)) return `Please choose an answer for ${label}.`;
  if (/is a required field/.test(text)) return `Please fill in ${label}.`;
  if (/must be a `date` type/.test(text)) return `Please enter a valid date for ${label}.`;
  if (/must be a `number` type/.test(text)) return `Please enter a number for ${label}.`;
  if (/must be a valid email/.test(text)) return `Please enter a valid email address for ${label}.`;
  if (/field must have at least/.test(text)) return `Please add at least one entry for ${label}.`;
  if (/must be a `boolean` type/.test(text)) return `Please confirm ${label}.`;
  const rest = text.slice(text.indexOf(' ') + 1);
  return `${capitalise(label)} ${rest}`;
}

type AnyProps = Record<string, unknown> & { name?: unknown; children?: React.ReactNode };

/**
 * Whether a step's questions (the JSX given as the step's component) include a field, found by
 * the `name` prop on any element inside it, e.g. <FormField name="expiryDate" /> or
 * <input {...register('expiryDate')} />. Fields drawn by a child component's own code cannot be
 * seen this way, so a `false` means "not found", not "not there".
 */
export function stepRendersField(node: React.ReactNode, path: string, depth = 0): boolean {
  if (depth > 40 || node === null || node === undefined || typeof node === 'boolean') return false;
  if (Array.isArray(node)) return node.some(child => stepRendersField(child, path, depth + 1));
  if (!React.isValidElement(node)) return false;
  const props = (node.props || {}) as AnyProps;
  const name = typeof props.name === 'string' ? props.name : null;
  if (name && (name === path || path.startsWith(`${name}.`) || name.startsWith(`${path}.`))) return true;
  return Object.entries(props).some(([key, value]) =>
    key !== 'name' && (React.isValidElement(value) || Array.isArray(value) || key === 'children')
      ? stepRendersField(value as React.ReactNode, path, depth + 1)
      : false
  );
}
