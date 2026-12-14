import React, { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, SearchX, X } from 'lucide-react';
import { PageHeader, EmptyState } from '../../components/common/States';
import { FormListGroup, FormListHelp, FormListPage, type FormListItem } from '../../components/common/FormList';

type ClaimGroup = { id: string; title: string; items: FormListItem[] };

// Every claim form, grouped the way customers think about their policy. Each path is a route in App.tsx.
const CLAIM_GROUPS: ClaimGroup[] = [
  {
    id: 'motor-personal',
    title: 'Motor and personal accident',
    items: [
      { id: 'motor', title: 'Motor', path: '/claims/motor', description: 'Damage to your vehicle, an accident or theft.' },
      { id: 'group-personal-accident', title: 'Group personal accident', path: '/claims/group-personal-accident', description: 'Injury or death of someone covered by a group personal accident policy.' },
    ],
  },
  {
    id: 'property',
    title: 'Property',
    items: [
      { id: 'burglary', title: 'Burglary, housebreaking and larceny', path: '/claims/burglary', description: 'Property stolen in a burglary, break-in or theft.' },
      { id: 'fire-special-perils', title: 'Fire and special perils', path: '/claims/fire-special-perils', description: 'Damage from fire or another peril named in your policy.' },
      { id: 'all-risk', title: 'All risk', path: '/claims/all-risk', description: 'Loss of or damage to items covered by an all risk policy.' },
      { id: 'nem-home-protection', title: 'NEM Home Protection Policy', path: '/claims/nem-home-protection', description: 'Damage to your home or its contents.' },
      { id: 'rent-assurance', title: 'Rent assurance', path: '/claims/rent-assurance', description: 'Rent a tenant has not paid, under a rent assurance policy.' },
    ],
  },
  {
    id: 'business-liability',
    title: 'Business and liability',
    items: [
      { id: 'professional-indemnity', title: 'Professional indemnity', path: '/claims/professional-indemnity', description: 'A claim against you for an error or omission in your professional work.' },
      { id: 'public-liability', title: 'Public liability', path: '/claims/public-liability', description: 'Injury to someone, or damage to their property, that you may be liable for.' },
      { id: 'employers-liability', title: 'Employers liability', path: '/claims/employers-liability', description: 'An employee injured at work.' },
      { id: 'combined-gpa-employers-liability', title: 'Combined GPA and employers liability', path: '/claims/combined-gpa-employers-liability', description: 'A claim under a combined group personal accident and employers liability policy.' },
      { id: 'money-insurance', title: 'Money insurance', path: '/claims/money-insurance', description: 'Money lost in transit or stolen from your premises or safe.' },
      { id: 'goods-in-transit', title: 'Goods in transit', path: '/claims/goods-in-transit', description: 'Goods lost or damaged while being moved.' },
      { id: 'contractors-plant-machinery', title: 'Contractors, plant and machinery', path: '/claims/contractors-plant-machinery', description: 'Damage to or theft of contractors’ equipment and machinery.' },
      { id: 'fidelity-guarantee', title: 'Fidelity guarantee', path: '/claims/fidelity-guarantee', description: 'Money or goods lost through an employee’s dishonesty.' },
    ],
  },
  {
    id: 'agriculture',
    title: 'Agriculture',
    items: [
      { id: 'livestock', title: 'Livestock', path: '/claims/livestock', description: 'Death or loss of livestock.' },
      { id: 'farm-property-produce', title: 'Farm property and produce', path: '/claims/farm-property-produce', description: 'Damage to farm property, or loss of produce.' },
      { id: 'poultry', title: 'Poultry', path: '/claims/poultry', description: 'Death or loss of poultry.' },
      { id: 'fishery-fish-farm', title: 'Fishery and fish farm', path: '/claims/fishery-fish-farm', description: 'Loss of fish or damage at a fishery or fish farm.' },
      { id: 'yield-index-insurance', title: 'Yield index insurance', path: '/claims/yield-index-insurance', description: 'A crop yield below the index in your policy.' },
      { id: 'multi-perils-crop', title: 'Multi-perils crop insurance', path: '/claims/multi-perils-crop', description: 'Crops damaged by weather, pests or another covered peril.' },
    ],
  },
  {
    id: 'smart-protection',
    title: 'Smart protection',
    items: [
      { id: 'smart-motorist-protection', title: 'Smart Motorist Protection', path: '/claims/smart-motorist-protection', description: 'Personal accident cover for motorists and drivers.' },
      { id: 'smart-students-protection', title: 'Smart Students Protection', path: '/claims/smart-students-protection', description: 'Personal accident cover for students.' },
      { id: 'smart-traveller-protection', title: 'Smart Traveller Protection', path: '/claims/smart-traveller-protection', description: 'Personal accident cover while travelling.' },
      { id: 'smart-artisan-protection', title: 'Smart Artisan Protection', path: '/claims/smart-artisan-protection', description: 'Personal accident cover for artisans and craftspeople.' },
      { id: 'smart-generation-z-protection', title: 'Smart Generation Z Protection', path: '/claims/smart-generation-z-protection', description: 'Personal accident cover for young adults.' },
    ],
  },
];

const normalise = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const ClaimsForms: React.FC = () => {
  const [query, setQuery] = useState('');
  const searchId = useId();
  const words = useMemo(() => normalise(query).split(' ').filter(Boolean), [query]);

  const groups = useMemo(() => {
    if (words.length === 0) return CLAIM_GROUPS;
    return CLAIM_GROUPS
      .map(group => ({
        ...group,
        items: group.items.filter(item => {
          const haystack = normalise(`${item.title} ${item.description} ${group.title}`);
          return words.every(word => haystack.includes(word));
        }),
      }))
      .filter(group => group.items.length > 0);
  }, [words]);

  const matches = groups.reduce((total, group) => total + group.items.length, 0);

  return (
    <FormListPage>
      <PageHeader
        title="Make a claim"
        description="Choose the form for your policy. Answer every question you can and add the documents it asks for, so we can deal with your claim quickly."
      />

      <div className="flex flex-col gap-2">
        <label htmlFor={searchId} className="text-sm font-medium text-foreground">Search claim forms</label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder="For example: motor, fire, livestock"
            autoComplete="off"
            className="h-12 w-full rounded-xl border border-input bg-white pl-10 pr-12 text-base text-foreground placeholder:text-subtle focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>
        <p className="sr-only" aria-live="polite">
          {words.length > 0 ? `${matches} ${matches === 1 ? 'form matches' : 'forms match'} your search` : ''}
        </p>
      </div>

      {groups.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title={`No form matches “${query.trim()}”`}
          description="Try another word, such as the kind of policy you have. Or clear the search to see every claim form."
          action={
            <button
              type="button"
              onClick={() => setQuery('')}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-input bg-white px-4 font-semibold text-foreground hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              Clear search
            </button>
          }
        />
      ) : (
        groups.map(group => (
          <FormListGroup key={group.id} headingId={`claims-${group.id}`} title={group.title} items={group.items} />
        ))
      )}

      <FormListHelp>
        <p>
          If you are not sure which form fits your claim, our team will help you choose.
        </p>
        <Link
          to={`/support?from=${encodeURIComponent('/claims')}`}
          className="inline-flex min-h-[44px] items-center rounded-xl border border-input bg-white px-4 font-semibold text-foreground hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          Contact support
        </Link>
      </FormListHelp>
    </FormListPage>
  );
};

export default ClaimsForms;
