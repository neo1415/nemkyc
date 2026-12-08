/**
 * Drives a Smart claim page the way a customer would (typing, ticking, pressing the buttons),
 * once for the hand-written page and once for the form-engine page, from one set of answers.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import type { FormSchema } from '../../formEngine';

export type Witness = { name: string; address: string };

/** One customer's answers. Dates are calendar days ("2026-03-05"). A missing key is left untouched. */
export type SmartAnswers = {
  [key: string]: string | boolean | Witness[] | undefined;
  witnesses?: Witness[];
};

export const isoDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export const daysFromToday = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return isoDay(date);
};

const ddmmyyyy = (day: string) => day.split('-').reverse().join('/');

export const heading = () => document.querySelector('h2')?.textContent ?? '';

const fieldsOf = (schema: FormSchema, sectionIndex: number) =>
  schema.sections[sectionIndex].fields.filter(field => field.type !== 'static');

/** Whether the page is still asking the same step after "Next" / "Continue" was pressed. */
export const pressAndSeeIfMoved = async (button: HTMLElement) => {
  const before = heading();
  await act(async () => { fireEvent.click(button); });
  await act(async () => { await Promise.resolve(); });
  return heading() !== before;
};

// ---------------------------------------------------------------------------------------------
// The hand-written page (react-hook-form, MultiStepForm, summary window).
// ---------------------------------------------------------------------------------------------

const legacyInput = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`legacy page has no #${id}`);
  return el as HTMLInputElement;
};
const legacyType = (id: string, value: string) => fireEvent.change(legacyInput(id), { target: { value } });

async function legacyChooseUsualDoctor(answers: SmartAnswers) {
  const choice = answers.isUsualDoctor as string | undefined;
  const doctor = (answers.doctorNameAddress as string | undefined) ?? '';
  if (choice === undefined) {
    if (answers.doctorNameAddress !== undefined) legacyType('doctorNameAddress', doctor);
    return;
  }
  // The choice only shows while a doctor is named.
  legacyType('doctorNameAddress', doctor || 'x');
  const select = await waitFor(() => {
    const el = document.querySelector('select');
    if (!el) throw new Error('usual-doctor choice not shown');
    return el;
  });
  fireEvent.change(select, { target: { value: choice } });
  if (!doctor) legacyType('doctorNameAddress', '');
}

export async function fillLegacyStep(schema: FormSchema, sectionIndex: number, answers: SmartAnswers) {
  for (const field of fieldsOf(schema, sectionIndex)) {
    const value = answers[field.key];
    if (field.key === 'doctorNameAddress') { await legacyChooseUsualDoctor(answers); continue; }
    if (field.key === 'isUsualDoctor' || value === undefined) continue;
    if (field.type === 'date') legacyType(field.key, ddmmyyyy(value as string));
    else if (field.type === 'checkbox') { if (value === true) fireEvent.click(legacyInput(field.key)); }
    else if (field.type === 'repeater') {
      const rows = value as Witness[];
      for (let i = 0; i < rows.length; i++) {
        fireEvent.click(screen.getByRole('button', { name: /add witness/i }));
        await waitFor(() => legacyInput(`witnesses.${i}.name`));
        legacyType(`witnesses.${i}.name`, rows[i].name);
        legacyType(`witnesses.${i}.address`, rows[i].address);
      }
    } else legacyType(field.key, value as string);
  }
}

/**
 * Fills the old page and presses every button up to the final Submit.
 * Returns false when the page refused to go on (a required answer missing or a value refused).
 */
export async function submitLegacyPage(schema: FormSchema, answers: SmartAnswers, validationToast: { mock: { calls: unknown[] } }): Promise<boolean> {
  await waitFor(() => legacyInput('policyNumber'));
  const last = schema.sections.length - 1;
  for (let i = 0; i <= last; i++) {
    await fillLegacyStep(schema, i, answers);
    if (i < last && !(await pressAndSeeIfMoved(screen.getByRole('button', { name: /next/i })))) return false;
  }
  const toastsBefore = validationToast.mock.calls.length;
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /submit claim/i })); });
  // Either the summary window opens, or the page says what to fix.
  const opened = await waitFor(() => {
    if (screen.queryByRole('button', { name: 'Submit' })) return true;
    if (validationToast.mock.calls.length > toastsBefore) return false;
    throw new Error('waiting for the summary window or a validation message');
  }, { timeout: 5000 });
  if (!opened) return false;
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Submit' })); });
  return true;
}

// ---------------------------------------------------------------------------------------------
// The form-engine page.
// ---------------------------------------------------------------------------------------------

const engineControl = (key: string, within: ParentNode = document) => {
  const el = within.querySelector(`[data-field="${key}"] input, [data-field="${key}"] textarea, [data-field="${key}"] select`);
  if (!el) throw new Error(`engine page has no control for ${key}`);
  return el as HTMLInputElement;
};
const engineType = (key: string, value: string, within?: ParentNode) =>
  fireEvent.change(engineControl(key, within), { target: { value } });

async function engineChooseUsualDoctor(answers: SmartAnswers) {
  const choice = answers.isUsualDoctor as string | undefined;
  const doctor = (answers.doctorNameAddress as string | undefined) ?? '';
  if (choice === undefined) {
    if (answers.doctorNameAddress !== undefined) engineType('doctorNameAddress', doctor);
    return;
  }
  engineType('doctorNameAddress', doctor || 'x');
  await waitFor(() => engineControl('isUsualDoctor'));
  engineType('isUsualDoctor', choice);
  if (!doctor) engineType('doctorNameAddress', '');
}

export async function fillEngineStep(schema: FormSchema, sectionIndex: number, answers: SmartAnswers) {
  for (const field of fieldsOf(schema, sectionIndex)) {
    const value = answers[field.key];
    if (field.key === 'doctorNameAddress') { await engineChooseUsualDoctor(answers); continue; }
    if (field.key === 'isUsualDoctor' || value === undefined) continue;
    if (field.type === 'checkbox') { if (value === true) fireEvent.click(engineControl(field.key)); }
    else if (field.type === 'repeater') {
      const list = document.querySelector(`[data-field="${field.key}"]`)!;
      const rows = value as Witness[];
      for (let i = 0; i < rows.length; i++) {
        const add = Array.from(list.querySelectorAll('button')).find(b => /^Add /.test(b.textContent ?? ''))!;
        fireEvent.click(add);
        await waitFor(() => { if (list.querySelectorAll('[data-field="name"] input').length <= i) throw new Error('row not added'); });
        fireEvent.change(list.querySelectorAll('[data-field="name"] input')[i], { target: { value: rows[i].name } });
        fireEvent.change(list.querySelectorAll('[data-field="address"] textarea')[i], { target: { value: rows[i].address } });
      }
    } else engineType(field.key, value as string);
  }
}

/** The same as submitLegacyPage, for the engine page. */
export async function submitEnginePage(schema: FormSchema, answers: SmartAnswers): Promise<boolean> {
  await waitFor(() => engineControl('policyNumber'));
  for (let i = 0; i < schema.sections.length; i++) {
    await fillEngineStep(schema, i, answers);
    if (!(await pressAndSeeIfMoved(screen.getByRole('button', { name: 'Continue' })))) return false;
  }
  expect(heading()).toBe('Check your answers');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Submit Claim' })); });
  // Still on the review step with nothing to fix means the form was handed to the submit hook.
  return heading() === 'Check your answers' && !screen.queryByText(/thing(s)? to fix/);
}
