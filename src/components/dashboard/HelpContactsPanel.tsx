import { Link } from 'react-router-dom';
import { ContactList } from '@/components/common/ContactHelp';
import { REPORT_PROBLEM_LINK } from '@/components/layout/siteLinks';

type Props = {
  /** Staff see a line about passing customers on; customers see one about their claims. */
  audience: 'customer' | 'staff';
  headingId?: string;
  /** False when the page already has this heading (the staff help page). */
  showHeading?: boolean;
};

/** "Help and contacts": every NEM line and inbox, for the customer and staff dashboards. */
export default function HelpContactsPanel({ audience, headingId = 'help-contacts-heading', showHeading = true }: Props) {
  return (
    <section aria-labelledby={headingId} data-testid="help-contacts" className="rounded-3xl border border-border bg-white p-6 sm:p-8">
      {showHeading && <h2 id={headingId} className="text-xl font-semibold text-foreground">Help and contacts</h2>}
      <p className={`${showHeading ? 'mt-1 ' : ''}max-w-2xl text-[15px] text-muted-foreground`}>
        {audience === 'customer'
          ? 'Questions about a claim or a form? Call or write to NEM. Have your reference ready if you have one.'
          : 'NEM’s published lines and inboxes, to give customers who ask how to reach us.'}
      </p>
      <ContactList className="mt-6" />
      <p className="mt-6 border-t border-border pt-5 text-[15px] text-muted-foreground">
        Something on this website not working?{' '}
        <Link to={REPORT_PROBLEM_LINK.to} className="font-semibold text-primary underline-offset-2 hover:underline">{REPORT_PROBLEM_LINK.label}</Link>
      </p>
    </section>
  );
}
