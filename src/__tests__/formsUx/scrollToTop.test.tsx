import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import ScrollToTop from '@/components/layout/ScrollToTop';
import MultiStepForm from '@/components/common/MultiStepForm';

vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));

// Owner, live test: "going to another page keeps the old scroll position".

let scrollTo: ReturnType<typeof vi.fn>;
beforeEach(() => {
  scrollTo = vi.fn();
  Object.defineProperty(window, 'scrollTo', { value: scrollTo, writable: true, configurable: true });
});
afterEach(() => vi.restoreAllMocks());

function Nav() {
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => navigate('/kyc/individual')}>to form</button>
      <button onClick={() => navigate('/#claims')}>to section</button>
      <button onClick={() => navigate(-1)}>back</button>
    </>
  );
}

const app = (
  <MemoryRouter initialEntries={['/']}>
    <ScrollToTop />
    <Nav />
    <Routes>
      <Route path="/" element={<p>home</p>} />
      <Route path="/kyc/individual" element={<p>form</p>} />
    </Routes>
  </MemoryRouter>
);

describe('ScrollToTop', () => {
  it('starts a newly opened page at the top', () => {
    render(app);
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('to form'));
    expect(screen.getByText('form')).toBeInTheDocument();
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'auto' });
  });

  it('leaves links to a section (/#claims) to the page', () => {
    render(app);
    fireEvent.click(screen.getByText('to section'));
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('leaves Back and Forward to the browser', () => {
    render(app);
    fireEvent.click(screen.getByText('to form'));
    scrollTo.mockClear();
    fireEvent.click(screen.getByText('back'));
    expect(screen.getByText('home')).toBeInTheDocument();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

function TwoSteps() {
  const formMethods = useForm({ defaultValues: { a: '', b: '' } });
  return (
    <MultiStepForm
      formMethods={formMethods}
      onSubmit={() => {}}
      steps={[
        { id: 'one', title: 'First step', component: <input aria-label="A" {...formMethods.register('a')} /> },
        { id: 'two', title: 'Second step', component: <input aria-label="B" {...formMethods.register('b')} /> },
      ]}
    />
  );
}

describe('MultiStepForm step changes', () => {
  it('scrolls to the top of the next step and focuses its title, on Continue and on Back', async () => {
    render(<TwoSteps />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /continue/i })); });
    expect(await screen.findByRole('heading', { name: 'Second step' })).toHaveFocus();
    expect(scrollTo).toHaveBeenCalled();
    scrollTo.mockClear();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /back/i })); });
    expect(await screen.findByRole('heading', { name: 'First step' })).toHaveFocus();
    expect(scrollTo).toHaveBeenCalled();
  });
});

