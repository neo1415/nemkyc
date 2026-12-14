import HelpContactsPanel from '@/components/dashboard/HelpContactsPanel';

/** /admin/help: NEM's published contact details, for staff answering customers. */
export default function AdminHelp() {
  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 id="admin-help-heading" className="text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">Help and contacts</h1>
        <p className="mt-1 text-[15px] text-muted-foreground">The same numbers customers see on the website and under every form.</p>
      </header>
      <HelpContactsPanel audience="staff" headingId="admin-help-heading" showHeading={false} />
    </div>
  );
}
