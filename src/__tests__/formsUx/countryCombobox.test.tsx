import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { CountryInput } from '@/components/forms/places/PlaceInputs';
import { COUNTRIES, findCountry, flagEmoji, searchCountries } from '@/components/forms/places/countries';
import { FormField, FormSelect } from '@/components/forms/LegacyFields';

// Owner: "one shared searchable combobox (type to filter, keyboard accessible, mobile friendly)
// showing the country flag ... Keep stored values the same format".

function Controlled({ kind, initial = '' }: { kind: 'country' | 'nationality'; initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label htmlFor="c">Country</label>
      <CountryInput id="c" kind={kind} value={value} onChange={setValue} />
      <output data-testid="value">{value}</output>
    </>
  );
}

describe('country data', () => {
  it('has every country with a flag made from its code, Nigeria first', () => {
    expect(COUNTRIES.length).toBeGreaterThan(240);
    expect(flagEmoji('NG')).toBe('\u{1F1F3}\u{1F1EC}');
    expect(searchCountries('', 'country')[0].name).toBe('Nigeria');
    expect(searchCountries('ni', 'country')[0].name).toBe('Nigeria');
    expect(searchCountries('nigerian', 'nationality')[0].nationality).toBe('Nigerian');
  });
  it('recognises names, nationality words and common aliases', () => {
    expect(findCountry('nigeria')?.code).toBe('NG');
    expect(findCountry('Nigerian')?.code).toBe('NG');
    expect(findCountry('UK')?.name).toBe('United Kingdom');
    expect(findCountry("Cote d'Ivoire")?.code).toBe('CI');
    expect(findCountry('Atlantis')).toBeUndefined();
  });
  it('does not take half a word for a country code or a match in the middle of a name', () => {
    expect(findCountry('Ni')).toBeUndefined();
    expect(findCountry('NG')?.name).toBe('Nigeria');
    const names = searchCountries('Ni', 'nationality').map(c => c.nationality);
    expect(names).toContain('Nicaraguan');
    expect(names).not.toContain('Albanian');
    expect(searchCountries('bania', 'country').map(c => c.name)).toContain('Albania');
  });
});

describe('CountryInput', () => {
  it('filters as you type and is used with the keyboard', async () => {
    render(<Controlled kind="country" />);
    const box = screen.getByRole('combobox', { name: 'Country' });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'gha' } });
    const list = screen.getByRole('listbox');
    expect(within(list).getAllByRole('option')[0]).toHaveTextContent('Ghana');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(box).toHaveAttribute('aria-activedescendant');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByTestId('value')).toHaveTextContent('Ghana');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('shows flags in the list and for the chosen answer', () => {
    render(<Controlled kind="country" initial="Nigeria" />);
    const box = screen.getByRole('combobox');
    fireEvent.click(box);
    const first = within(screen.getByRole('listbox')).getAllByRole('option')[0];
    expect(first).toHaveTextContent('Nigeria');
    expect(first.textContent).toContain(flagEmoji('NG'));
    // The whole list opens even though the box already holds a country.
    expect(within(screen.getByRole('listbox')).getAllByRole('option').length).toBeGreaterThan(100);
  });

  it('stores nationality words for nationality fields', () => {
    render(<Controlled kind="nationality" />);
    const box = screen.getByRole('combobox');
    fireEvent.change(box, { target: { value: 'brit' } });
    fireEvent.click(within(screen.getByRole('listbox')).getAllByRole('option')[0]);
    expect(screen.getByTestId('value')).toHaveTextContent('British');
  });

  it('keeps what was typed when it is not in the list, and tidies known spellings', () => {
    render(<Controlled kind="country" />);
    const box = screen.getByRole('combobox');
    fireEvent.change(box, { target: { value: 'Biafra' } });
    fireEvent.blur(box);
    expect(screen.getByTestId('value')).toHaveTextContent('Biafra');
    fireEvent.change(box, { target: { value: 'uk' } });
    fireEvent.blur(box);
    expect(screen.getByTestId('value')).toHaveTextContent('United Kingdom');
  });

  it('shows an old saved answer as it was stored', () => {
    render(<Controlled kind="nationality" initial="Nigerian/British" />);
    expect(screen.getByRole('combobox')).toHaveValue('Nigerian/British');
  });
});

function LegacyForm() {
  const methods = useForm({ defaultValues: { nationality: 'Nigerian', directors: [{ country: '' }], issuingCountry: '' } });
  return (
    <FormProvider {...methods}>
      <FormField name="nationality" label="Nationality" required />
      <FormSelect name="directors.0.country" label="Country" options={[{ value: 'Nigeria', label: 'Nigeria' }, { value: 'Other', label: 'Other' }]} />
      <FormField name="issuingCountry" label="Issuing country" />
      <output data-testid="values">{JSON.stringify(methods.watch())}</output>
    </FormProvider>
  );
}

describe('hand-written forms get the combobox from the field name', () => {
  it('turns nationality and country fields (text or select) into the combobox, same values', async () => {
    render(<LegacyForm />);
    expect(screen.getAllByRole('combobox')).toHaveLength(3);
    expect(screen.getByLabelText(/Nationality/)).toHaveValue('Nigerian');
    // A choice that is not a country ("Other") can still be picked.
    const directorCountry = screen.getByLabelText(/^Country/);
    fireEvent.change(directorCountry, { target: { value: 'oth' } });
    await act(async () => { fireEvent.click(within(screen.getByRole('listbox')).getByText('Other')); });
    expect(JSON.parse(screen.getByTestId('values').textContent || '{}').directors[0].country).toBe('Other');
  });
});
