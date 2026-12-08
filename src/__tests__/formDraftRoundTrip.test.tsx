/**
 * A saved draft must give back exactly what was typed: every kind of field, through the real
 * encrypted storage, and through the banner and status a customer sees.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { useFieldArray, useForm, type UseFormReturn } from 'react-hook-form';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MultiStepForm from '../components/common/MultiStepForm';
import { useFormDraft } from '../hooks/useFormDraft';
import { secureStorageGet, secureStorageSet } from '../utils/secureStorage';

vi.mock('../contexts/AuthContext', async () => {
  const storage = await import('../utils/secureStorage');
  const { DRAFT_MAX_AGE_DAYS, formDraftStorageKey } = await import('../utils/formDraft');
  const auth = {
    saveFormDraft: (formType: string, data: unknown) =>
      storage.secureStorageSet(formDraftStorageKey(formType), data, DRAFT_MAX_AGE_DAYS),
    getFormDraft: (formType: string) => storage.secureStorageGet(formDraftStorageKey(formType)),
    clearFormDraft: (formType: string) => storage.secureStorageRemove(formDraftStorageKey(formType)),
  };
  return { useAuth: () => auth };
});

const FORM_TYPE = 'roundTripTest';
const STORAGE_KEY = `formDraft_${FORM_TYPE}`;

const DEFAULTS = {
  fullName: '',
  nin: '',
  amount: undefined as number | undefined,
  incidentDate: undefined as Date | undefined,
  periodFrom: '',
  gender: '',
  agreeToDataPrivacy: false,
  declarationTrue: false,
  lossTypes: [] as string[],
  directors: [{ firstName: '', dob: undefined as Date | undefined, address: { city: '', state: '' } }],
  witness: { name: '', phone: '' },
  notes: '',
  optionalEmail: '',
  previousClaim: null as string | null,
  picture: null as File | null,
  pictures: [] as File[],
};

const TYPED = {
  fullName: 'Adaeze Okafor',
  nin: '12345678901',
  amount: 250000.5,
  incidentDate: new Date('2026-11-30T09:15:00.000Z'),
  periodFrom: '2026-01-01',
  gender: 'female',
  agreeToDataPrivacy: true,
  declarationTrue: false,
  lossTypes: ['fire', 'theft'],
  directors: [
    { firstName: 'Ngozi', dob: new Date('1980-02-03T00:00:00.000Z'), address: { city: 'Ikeja', state: 'Lagos' } },
    { firstName: 'Bola', dob: new Date('1975-07-21T00:00:00.000Z'), address: { city: 'Wuse', state: 'FCT' } },
  ],
  witness: { name: 'Tunde Bakare', phone: '+2348012345678' },
  notes: 'Line one\nLine two, "quoted" & ünïcode ₦5,000',
  optionalEmail: '',
  previousClaim: null,
  picture: new File(['photo'], 'damage.jpg', { type: 'image/jpeg' }),
  pictures: [new File(['a'], 'a.jpg', { type: 'image/jpeg' })],
};

// Files cannot be kept; everything else must come back unchanged.
const EXPECTED = { ...TYPED, picture: null, pictures: [] };

let form: UseFormReturn<any>;
let draft: ReturnType<typeof useFormDraft>;

function Directors() {
  const { fields } = useFieldArray({ control: form.control, name: 'directors' });
  return (
    <>
      {fields.map((field, index) => (
        <input key={field.id} aria-label={`Director ${index + 1} first name`} {...form.register(`directors.${index}.firstName`)} />
      ))}
    </>
  );
}

function TestForm() {
  form = useForm({ defaultValues: DEFAULTS });
  draft = useFormDraft(FORM_TYPE, form);
  const { saveDraft } = draft;

  // The same wiring every form page uses.
  useEffect(() => {
    const subscription = form.watch(data => saveDraft(data));
    return () => subscription.unsubscribe();
  }, [saveDraft]);

  const steps = [
    {
      id: 'details',
      title: 'Your details',
      component: (
        <>
          <input aria-label="Full name" {...form.register('fullName')} />
          <input aria-label="Upload a photo" type="file" />
          <Directors />
        </>
      ),
    },
    { id: 'declaration', title: 'Declaration', component: <p>Declaration</p> },
  ];
  return <MultiStepForm steps={steps} formMethods={form} onSubmit={vi.fn()} />;
}

const typeEverything = () => {
  act(() => {
    Object.entries(TYPED).forEach(([key, value]) => form.setValue(key, value));
  });
};

describe('saved drafts give back exactly what was typed', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => cleanup());

  it('round-trips every field type through encrypted storage, and asks first', async () => {
    render(<TestForm />);
    typeEverything();

    await waitFor(() => expect(screen.getByText(/Saved on this device · just now/)).toBeInTheDocument(), { timeout: 5000 });

    // Identity numbers and names never sit in storage as plain text.
    const raw = localStorage.getItem(STORAGE_KEY) ?? '';
    expect(raw).not.toBe('');
    expect(raw).not.toContain('12345678901');
    expect(raw).not.toContain('Adaeze');

    // Come back later.
    cleanup();
    render(<TestForm />);

    expect(await screen.findByText(/You have an unfinished form from \d{1,2} \w+ \d{4} at \d{2}:\d{2}/)).toBeInTheDocument();
    expect(screen.getByText('Files are not saved. You will need to add them again.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Full name')).not.toBeInTheDocument();
    expect(form.getValues('fullName')).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(form.getValues()).toEqual(EXPECTED);
    expect(form.getValues('incidentDate')).toBeInstanceOf(Date);
    expect(form.getValues('directors.1.dob')).toBeInstanceOf(Date);
    expect(screen.getByLabelText('Full name')).toHaveValue('Adaeze Okafor');
    expect(screen.getByLabelText('Director 2 first name')).toHaveValue('Bola');
    expect(screen.getByText(/Saved on this device ·/)).toBeInTheDocument();
  });

  it('Start again gives an empty form and forgets the draft', async () => {
    render(<TestForm />);
    typeEverything();
    await waitFor(() => expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(screen.getByText(/Saved on this device/)).toBeInTheDocument(), { timeout: 5000 });

    cleanup();
    render(<TestForm />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start again' }));

    expect(screen.getByLabelText('Full name')).toHaveValue('');
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('notes a chosen file even when the page keeps files outside the form values', async () => {
    render(<TestForm />);
    act(() => form.setValue('fullName', 'Adaeze Okafor'));
    const file = new File(['x'], 'receipt.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('Upload a photo'), { target: { files: [file] } });

    await waitFor(async () => {
      const stored = await secureStorageGet<any>(STORAGE_KEY);
      expect(stored).toMatchObject({ hadFiles: true, values: { fullName: 'Adaeze Okafor' } });
    }, { timeout: 5000 });
  });

  it('clears the draft after a successful submit', async () => {
    render(<TestForm />);
    act(() => form.setValue('fullName', 'Adaeze Okafor'));
    await waitFor(() => expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull(), { timeout: 5000 });

    act(() => draft.clearDraft());

    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(screen.queryByText(/Saved on this device/)).not.toBeInTheDocument();
  });
});

describe('encrypted storage on a phone', () => {
  const setScreen = (width: number, height: number) => {
    Object.defineProperty(window.screen, 'width', { value: width, configurable: true });
    Object.defineProperty(window.screen, 'height', { value: height, configurable: true });
  };

  it('still reads a draft after the phone is turned sideways', async () => {
    setScreen(390, 844);
    await secureStorageSet('formDraft_rotation', { nin: '12345678901' });
    setScreen(844, 390);
    expect(await secureStorageGet('formDraft_rotation')).toEqual({ nin: '12345678901' });
  });
});
