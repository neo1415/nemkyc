import { CONTACTS, CONTACT_LIST } from '@/components/layout/siteLinks';

const inlineLink = 'font-semibold text-foreground underline-offset-2 hover:text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

/**
 * The small "Need help?" line under every form (the multi-step frame and the Form CMS renderer
 * both draw it), so nobody filling in a form is left without a number to call.
 */
export function FormHelpStrip() {
  const items = [
    { label: 'Claims', link: CONTACTS.claimsPhone },
    { label: 'Customer care', link: CONTACTS.supportPhone },
    { label: 'Email', link: CONTACTS.email },
  ];
  return (
    <aside
      aria-label="Help with this form"
      data-testid="form-help-strip"
      className="flex flex-col gap-y-1 rounded-xl border border-border bg-white px-4 py-3 text-sm leading-relaxed text-muted-foreground sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-4"
    >
      <span className="font-semibold text-foreground">Need help?</span>
      {items.map(item => (
        <span key={item.label}>
          {item.label}{' '}
          <a href={item.link.href} className={inlineLink}>{item.link.label}</a>
        </span>
      ))}
    </aside>
  );
}

/** Every NEM contact as a list of links, for help panels (landing page, dashboards). */
export function ContactList({ className = '' }: { className?: string }) {
  return (
    <dl className={`grid gap-x-6 gap-y-4 sm:grid-cols-2 ${className}`} data-testid="contact-list">
      {CONTACT_LIST.map(c => (
        <div key={c.id} className="min-w-0">
          <dt className="text-sm text-muted-foreground">{c.title}</dt>
          <dd className="mt-0.5">
            <a
              href={c.link.href}
              {...(c.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
              className={`${inlineLink} inline-flex min-h-[32px] items-center break-all text-[15px]`}
            >
              {c.link.label}
            </a>
          </dd>
        </div>
      ))}
      <div className="min-w-0 sm:col-span-2">
        <dt className="text-sm text-muted-foreground">Office</dt>
        <dd className="mt-0.5 text-[15px] font-medium text-foreground">{CONTACTS.address}</dd>
      </div>
    </dl>
  );
}
