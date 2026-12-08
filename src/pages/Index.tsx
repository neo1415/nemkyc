import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, Mail, MapPin, Phone } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import Footer from '../components/layout/Footer';
import { LANDING_PHOTOS, type LandingPhoto } from './landing/photos';

/**
 * Public landing page. Its job is to get each visitor to the right form quickly:
 * a claim, or one of the compliance forms (KYC, CDD, NFIU). Every link goes to a real route,
 * and every contact detail matches the footer.
 */

type ClaimGroup = { title: string; photo: LandingPhoto; blurb: string; forms: { label: string; to: string }[] };

const CLAIM_GROUPS: ClaimGroup[] = [
  {
    title: 'Car and motor',
    photo: LANDING_PHOTOS.motor,
    blurb: 'Accident, theft or damage to your vehicle, including Smart Motorist cover.',
    forms: [
      { label: 'Motor claim', to: '/claims/motor' },
      { label: 'Smart Motorist Protection', to: '/claims/smart-motorist-protection' },
    ],
  },
  {
    title: 'Home and property',
    photo: LANDING_PHOTOS.home,
    blurb: 'Fire, burglary or damage at home or at your premises.',
    forms: [
      { label: 'NEM Home Protection', to: '/claims/nem-home-protection' },
      { label: 'Fire and special perils', to: '/claims/fire-special-perils' },
      { label: 'Burglary', to: '/claims/burglary' },
      { label: 'All risk', to: '/claims/all-risk' },
    ],
  },
  {
    title: 'Business',
    photo: LANDING_PHOTOS.business,
    blurb: 'Stock, cash, goods on the move, staff and third parties.',
    forms: [
      { label: 'Goods in transit', to: '/claims/goods-in-transit' },
      { label: 'Money insurance', to: '/claims/money-insurance' },
      { label: 'Public liability', to: '/claims/public-liability' },
      { label: 'Fidelity guarantee', to: '/claims/fidelity-guarantee' },
    ],
  },
  {
    title: 'Farm and agriculture',
    photo: LANDING_PHOTOS.farm,
    blurb: 'Crops, livestock, poultry, fish farms and farm property.',
    forms: [
      { label: 'Multi-perils crop', to: '/claims/multi-perils-crop' },
      { label: 'Livestock', to: '/claims/livestock' },
      { label: 'Poultry', to: '/claims/poultry' },
      { label: 'Fishery and fish farm', to: '/claims/fishery-fish-farm' },
    ],
  },
];

const COMPLIANCE = [
  {
    title: 'Know Your Customer (KYC)',
    who: 'Every policyholder, when you take out cover or when we ask you to update your details.',
    links: [{ label: 'Individual KYC', to: '/kyc/individual' }, { label: 'Corporate KYC', to: '/kyc/corporate' }],
  },
  {
    title: 'Customer Due Diligence (CDD)',
    who: 'Individuals, companies, partnerships, agents and brokers who do business with NEM.',
    links: [{ label: 'Individual', to: '/cdd/individual' }, { label: 'Corporate', to: '/cdd/corporate' }, { label: 'Partners', to: '/cdd/partners' }, { label: 'Agents', to: '/cdd/agents' }, { label: 'Brokers', to: '/cdd/brokers' }, { label: 'All CDD forms', to: '/cdd' }],
  },
  {
    title: 'NFIU reporting',
    who: 'Details we must report to the Nigerian Financial Intelligence Unit, for individuals and companies.',
    links: [{ label: 'Individual NFIU', to: '/nfiu/individual' }, { label: 'Corporate NFIU', to: '/nfiu/corporate' }],
  },
];

const STEPS = [
  { title: 'Tell us what happened', body: 'Choose your claim form, answer the questions and upload photos and documents from your phone. Your answers are kept as you go.' },
  { title: 'We review it', body: 'A claims officer checks your claim. If anything is missing, we tell you exactly what to send.' },
  { title: 'Settlement', body: 'When your claim is approved you get an offer to accept. You can follow every step from your account.' },
];

function Photo({ photo, className = '', eager = false, sizes }: { photo: LandingPhoto; className?: string; eager?: boolean; sizes: string }) {
  return (
    <picture className="contents">
    <source type="image/webp" srcSet={`${photo.smallWebp} 800w, ${photo.webp} 1600w`} sizes={sizes} />
    <img
      src={photo.src}
      srcSet={`${photo.small} 800w, ${photo.src} 1600w`}
      sizes={sizes}
      alt={photo.alt}
      width={photo.width}
      height={photo.height}
      loading={eager ? 'eager' : 'lazy'}
      // React 18 only passes the lowercase attribute through; it tells the browser to fetch the
      // first visible photo before anything else.
      {...(eager ? { fetchpriority: 'high' } : {})}
      decoding={eager ? 'sync' : 'async'}
      className={`h-full w-full object-cover ${className}`}
      style={{ objectPosition: photo.focus ?? 'center' }}
    />
    </picture>
  );
}

const Index = () => {
  const { user, isAdmin } = useAuth();
  const dashboard = user ? (isAdmin() ? '/admin' : '/dashboard') : null;
  const location = useLocation();

  // The navbar links to sections here (/#claims, /#compliance, /#help). The router does not scroll
  // to a hash by itself, so do it on every navigation, including a repeat tap on the same link.
  useEffect(() => {
    const id = location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, [location.key, location.hash]);

  return (
    <div className="min-h-screen bg-[#fbf8f6] text-[#1f1a1a]">
      {/* Hero */}
      <section className="mx-auto grid max-w-7xl items-center gap-10 px-4 pb-14 pt-10 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:gap-14 lg:px-8 lg:pb-20 lg:pt-16">
        <div className="max-w-xl">
          <p className="text-sm font-semibold uppercase tracking-[0.14em] text-primary">NEM Insurance Plc</p>
          <h1 className="mt-4 text-[2.4rem] font-semibold leading-[1.08] tracking-tight sm:text-5xl lg:text-[3.6rem]">
            Make a claim or update your details, online.
          </h1>
          <p className="mt-5 text-lg leading-relaxed text-[#5b5150]">
            Fill in the form on your phone or computer, upload your documents, and follow your claim from your account.
            No printing and no trip to the office.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link to="/claims" className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-primary px-6 text-base font-semibold text-white shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              Make a claim <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <a href="#compliance" className="inline-flex min-h-[52px] items-center justify-center rounded-xl border border-[#d9cfcb] bg-white px-6 text-base font-semibold transition-colors hover:border-primary hover:text-primary">
              KYC, CDD or NFIU form
            </a>
          </div>
          {dashboard ? (
            <p className="mt-6 text-sm text-[#5b5150]">
              Signed in as {user?.name || user?.email}.{' '}
              <Link to={dashboard} className="font-semibold text-primary underline-offset-4 hover:underline">Go to your account</Link>
            </p>
          ) : (
            <p className="mt-6 text-sm text-[#5b5150]">
              Already sent us something?{' '}
              <Link to="/auth/signin" className="font-semibold text-primary underline-offset-4 hover:underline">Sign in to follow it</Link>
            </p>
          )}
        </div>
        <div className="relative">
          <div className="aspect-[4/3] overflow-hidden rounded-[28px] bg-[#eadfda]">
            <Photo photo={LANDING_PHOTOS.hero} eager sizes="(min-width: 1024px) 45vw, 100vw" />
          </div>
          <div className="absolute -bottom-5 left-4 right-4 flex items-center gap-3 rounded-2xl bg-white p-4 shadow-[0_10px_30px_-12px_rgba(60,20,20,0.35)] sm:left-auto sm:right-6 sm:w-80">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Phone className="h-5 w-5" aria-hidden /></span>
            <span className="text-sm leading-snug">
              <span className="block text-[#5b5150]">Need help with a claim?</span>
              <a href="tel:+2348117935563" className="font-semibold hover:text-primary">+234 811 793 5563</a>
            </span>
          </div>
        </div>
      </section>

      {/* Claims by type */}
      <section id="claims" aria-labelledby="claims-heading" className="scroll-mt-16 border-t border-[#ece3df] bg-white py-16 lg:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div className="max-w-2xl">
              <h2 id="claims-heading" className="text-3xl font-semibold tracking-tight sm:text-4xl">What would you like to claim for?</h2>
              <p className="mt-3 text-lg text-[#5b5150]">Pick the form for your policy. Each one asks only what applies to your loss.</p>
            </div>
            <Link to="/claims" className="inline-flex items-center gap-2 font-semibold text-primary underline-offset-4 hover:underline">
              See all 26 claim forms <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>

          <div className="mt-10 grid gap-6 md:grid-cols-2">
            {CLAIM_GROUPS.map(group => (
              <article key={group.title} className="grid overflow-hidden rounded-3xl border border-[#ece3df] bg-[#fbf8f6] sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
                <div className="aspect-[16/10] sm:aspect-auto sm:min-h-[260px]">
                  <Photo photo={group.photo} sizes="(min-width: 768px) 22vw, 100vw" />
                </div>
                <div className="flex flex-col p-6">
                  <h3 className="text-xl font-semibold">{group.title}</h3>
                  <p className="mt-1.5 text-[15px] leading-relaxed text-[#5b5150]">{group.blurb}</p>
                  <ul className="mt-4 flex flex-col">
                    {group.forms.map(f => (
                      <li key={f.to}>
                        <Link to={f.to} className="group flex min-h-[44px] items-center justify-between gap-3 border-t border-[#ece3df] py-2 text-[15px] font-medium hover:text-primary">
                          {f.label}
                          <ArrowRight className="h-4 w-4 text-[#b9aaa5] transition-transform group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            ))}
          </div>
          <p className="mt-6 text-[15px] text-[#5b5150]">
            Also: personal accident, employers' liability, professional indemnity, rent assurance, plant and machinery, and the Smart protection plans.{' '}
            <Link to="/claims" className="font-semibold text-primary underline-offset-4 hover:underline">Find your form</Link>
          </p>
        </div>
      </section>

      {/* How a claim works */}
      <section aria-labelledby="steps-heading" className="py-16 lg:py-24">
        <div className="mx-auto grid max-w-7xl gap-12 px-4 sm:px-6 lg:grid-cols-[1fr_1.1fr] lg:items-center lg:px-8">
          <div className="order-2 aspect-[4/3] overflow-hidden rounded-[28px] bg-[#eadfda] lg:order-1">
            <Photo photo={LANDING_PHOTOS.phone} sizes="(min-width: 1024px) 45vw, 100vw" />
          </div>
          <div className="order-1 lg:order-2">
            <h2 id="steps-heading" className="text-3xl font-semibold tracking-tight sm:text-4xl">How a claim works</h2>
            <ol className="mt-8 flex flex-col gap-7">
              {STEPS.map((s, i) => (
                <li key={s.title} className="grid grid-cols-[44px_1fr] gap-4">
                  <span className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-primary text-lg font-semibold text-primary" aria-hidden>{i + 1}</span>
                  <div>
                    <h3 className="text-lg font-semibold">{s.title}</h3>
                    <p className="mt-1 leading-relaxed text-[#5b5150]">{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* Compliance forms */}
      <section id="compliance" aria-labelledby="compliance-heading" className="scroll-mt-16 bg-[#2a1112] py-16 text-white lg:py-24">
        <div className="mx-auto grid max-w-7xl gap-12 px-4 sm:px-6 lg:grid-cols-[0.9fr_1.1fr] lg:px-8">
          <div>
            <h2 id="compliance-heading" className="text-3xl font-semibold tracking-tight sm:text-4xl">KYC, CDD and NFIU forms</h2>
            <p className="mt-4 text-lg leading-relaxed text-white/75">
              Nigerian law requires insurers to know who they insure. These forms collect that information once, securely,
              and we check your NIN or CAC number as you fill them in.
            </p>
            <div className="mt-8 hidden aspect-[4/3] overflow-hidden rounded-[24px] lg:block">
              <Photo photo={LANDING_PHOTOS.office} sizes="40vw" />
            </div>
          </div>
          <ul className="flex flex-col gap-4">
            {COMPLIANCE.map(c => (
              <li key={c.title} className="rounded-3xl border border-white/10 bg-white/[0.04] p-6 sm:p-7">
                <h3 className="text-xl font-semibold">{c.title}</h3>
                <p className="mt-2 leading-relaxed text-white/75"><span className="font-semibold text-[#f2c94c]">Who fills it in: </span>{c.who}</p>
                <div className="mt-5 flex flex-wrap items-center gap-2">
                  {c.links.map(l => (
                    <Link key={l.label} to={l.to} className="inline-flex min-h-[40px] items-center rounded-full border border-white/20 px-4 text-sm font-medium hover:border-[#f2c94c] hover:text-[#f2c94c]">
                      {l.label}
                    </Link>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Help */}
      <section id="help" aria-labelledby="help-heading" className="mx-auto max-w-7xl scroll-mt-16 px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="grid overflow-hidden rounded-[28px] border border-[#ece3df] bg-white lg:grid-cols-[1.2fr_1fr]">
          <div className="p-8 sm:p-12">
            <h2 id="help-heading" className="text-3xl font-semibold tracking-tight">Talk to a person</h2>
            <p className="mt-3 text-lg text-[#5b5150]">Not sure which form you need, or stuck part-way? Call or write to us.</p>
            <dl className="mt-8 grid gap-6 sm:grid-cols-2">
              <div>
                <dt className="flex items-center gap-2 text-sm text-[#5b5150]"><Phone className="h-4 w-4" aria-hidden /> Claims</dt>
                <dd className="mt-1"><a href="tel:+2348117935563" className="text-lg font-semibold hover:text-primary">+234 811 793 5563</a></dd>
              </div>
              <div>
                <dt className="flex items-center gap-2 text-sm text-[#5b5150]"><Phone className="h-4 w-4" aria-hidden /> Underwriting</dt>
                <dd className="mt-1"><a href="tel:+2348077284631" className="text-lg font-semibold hover:text-primary">+234 807 728 4631</a></dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="flex items-center gap-2 text-sm text-[#5b5150]"><Mail className="h-4 w-4" aria-hidden /> Email</dt>
                <dd className="mt-1"><a href="mailto:nemsupport@nem-insurance.com" className="break-words text-lg font-semibold hover:text-primary">nemsupport@nem-insurance.com</a></dd>
              </div>
              <div>
                <dt className="flex items-center gap-2 text-sm text-[#5b5150]"><MapPin className="h-4 w-4" aria-hidden /> Office</dt>
                <dd className="mt-1 font-medium leading-snug">199 Ikorodu Road, Obanikoro, Lagos</dd>
              </div>
            </dl>
            <p className="mt-8 border-t border-[#ece3df] pt-6 text-[15px] text-[#5b5150]">
              Something on this website not working?{' '}
              <Link to="/support" className="font-semibold text-primary underline-offset-2 hover:underline">Report a problem</Link>
            </p>
          </div>
          <div className="relative min-h-[300px]">
            <Photo photo={LANDING_PHOTOS.support} className="absolute inset-0" sizes="(min-width: 1024px) 45vw, 100vw" />
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
};

export default Index;
