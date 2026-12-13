import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FormProvider, useForm } from 'react-hook-form';
import data from '@/data/cities.json';
import { buildCityIndex, countryForState, loadCityIndex, resolveCity } from '@/components/forms/places/cityLookup';
import { FormField } from '@/components/forms/LegacyFields';

// Owner: "Akure -> Ondo, Nigeria. Lagos -> Lagos State Nigeria, and Lagos Portugal: the state field
// offers only those states; picking a state fills the country. Nothing is compulsory ... nothing
// auto-fill overwrites a value the person already typed".

const index = buildCityIndex(data as unknown as Parameters<typeof buildCityIndex>[0]);

describe('city lookup rules', () => {
  it('fills state and country when the city is in one place only', () => {
    const matches = index.lookup('akure');
    expect(matches).toHaveLength(1);
    expect(resolveCity(matches).fill).toEqual({ state: 'Ondo', country: 'Nigeria' });
  });

  it('offers only the possible states when the city is in several, Nigeria first', () => {
    const { fill, stateOptions } = resolveCity(index.lookup('Lagos'));
    expect(fill).toEqual({});
    expect(stateOptions.map(o => `${o.state}, ${o.country}`)).toEqual(['Lagos, Nigeria', 'Faro, Portugal']);
    expect(countryForState(stateOptions[1])).toEqual({ country: 'Portugal' });
  });

  it('never replaces a state or country the person typed', () => {
    expect(resolveCity(index.lookup('Akure'), { state: 'Ekiti', country: '' }).fill).toEqual({ country: 'Nigeria' });
    expect(resolveCity(index.lookup('Akure'), { state: 'Ekiti', country: 'Ghana' }).fill).toEqual({});
    expect(countryForState(resolveCity(index.lookup('Lagos')).stateOptions[0], { country: 'Benin' })).toEqual({});
  });

  it('changes nothing for a city that is not in the list', () => {
    expect(resolveCity(index.lookup('Ilu Titun Okeigbo Ward 3'))).toEqual({ fill: {}, stateOptions: [] });
  });

  it('suggests Nigerian places first', () => {
    expect(index.suggest('Ab', 3)[0].country).toBe('Nigeria');
    expect(index.suggest('a')).toEqual([]);
  });
});

function Address({ defaults = {} }: { defaults?: Record<string, string> }) {
  const methods = useForm({ defaultValues: { city: '', state: '', country: '', ...defaults } });
  return (
    <FormProvider {...methods}>
      <FormField name="city" label="City" required />
      <FormField name="state" label="State" required />
      <FormField name="country" label="Country" required />
    </FormProvider>
  );
}

describe('address block on a hand-written form', () => {
  it('Akure fills Ondo and Nigeria', async () => {
    await loadCityIndex();
    render(<Address />);
    const city = screen.getByLabelText(/^City/);
    fireEvent.focus(city);
    fireEvent.change(city, { target: { value: 'Akure' } });
    await act(async () => { fireEvent.blur(city); });
    await waitFor(() => expect(screen.getByLabelText(/^State/)).toHaveValue('Ondo'));
    expect(screen.getByLabelText(/^Country/)).toHaveValue('Nigeria');
  });

  it('Lagos: the state field offers Lagos and Faro, and picking Faro fills Portugal', async () => {
    await loadCityIndex();
    render(<Address />);
    const city = screen.getByLabelText(/^City/);
    fireEvent.focus(city);
    fireEvent.change(city, { target: { value: 'Lagos' } });
    await act(async () => { fireEvent.blur(city); });
    expect(screen.getByLabelText(/^State/)).toHaveValue('');
    expect(screen.getByLabelText(/^Country/)).toHaveValue('');
    const state = screen.getByLabelText(/^State/);
    await act(async () => { fireEvent.click(state); });
    const options = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(options.map(o => o.textContent)).toEqual([expect.stringContaining('Lagos'), expect.stringContaining('Faro')]);
    // The CC BY 4.0 credit sits under the list, outside the options.
    expect(screen.getByTestId('geonames-credit')).toHaveTextContent('Place suggestions: GeoNames, CC BY 4.0');
    expect(screen.getByRole('link', { name: 'GeoNames' })).toHaveAttribute('href', 'https://www.geonames.org/');
    await act(async () => { fireEvent.click(options[1]); });
    expect(state).toHaveValue('Faro');
    expect(screen.getByLabelText(/^Country/)).toHaveValue('Portugal');
  });

  it('city suggestions carry the GeoNames credit', async () => {
    await loadCityIndex();
    render(<Address />);
    const city = screen.getByLabelText(/^City/);
    fireEvent.focus(city);
    fireEvent.change(city, { target: { value: 'Ak' } });
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(0));
    expect(screen.getByRole('link', { name: 'CC BY 4.0' })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by/4.0/');
  });

  it('keeps a state the person typed', async () => {
    await loadCityIndex();
    render(<Address defaults={{ state: 'Ekiti' }} />);
    const city = screen.getByLabelText(/^City/);
    fireEvent.focus(city);
    fireEvent.change(city, { target: { value: 'Akure' } });
    await act(async () => { fireEvent.blur(city); });
    await waitFor(() => expect(screen.getByLabelText(/^Country/)).toHaveValue('Nigeria'));
    expect(screen.getByLabelText(/^State/)).toHaveValue('Ekiti');
  });
});
