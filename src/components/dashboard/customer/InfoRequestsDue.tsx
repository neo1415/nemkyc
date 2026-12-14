import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { infoRequestsApi } from '@/services/infoRequestsApi';
import { formatDisplayDate } from '@/utils/dateFormatter';

type Due = Awaited<ReturnType<typeof infoRequestsApi.mine>>['requests'][number];

/**
 * Open "we need more information" requests on the signed-in customer's own submissions, so they
 * can answer from here as well as from the emailed link. Shows nothing when there are none.
 */
const InfoRequestsDue: React.FC = () => {
  const [due, setDue] = useState<Due[]>([]);
  useEffect(() => {
    let live = true;
    infoRequestsApi.mine().then((r) => { if (live) setDue(r.requests); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!due.length) return null;
  return (
    <section aria-labelledby="info-requests-heading" data-testid="info-requests-due">
      <h2 id="info-requests-heading" className="text-xl font-semibold">Information we need from you</h2>
      <ul className="mt-4 flex flex-col gap-3">
        {due.map((r) => (
          <li key={r.id}>
            <Link to={`/dashboard/requests/${r.id}`}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl border border-warning-line bg-warning-soft px-5 py-4 hover:border-brand-yellow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-foreground">{r.formTitle}{r.reference ? ` · ${r.reference}` : ''}</span>
                <span className="block text-sm text-muted-foreground">
                  {r.itemCount === 1 ? '1 thing to answer' : `${r.itemCount} things to answer`} · answer by {formatDisplayDate(r.expiresAt)}
                </span>
              </span>
              <span className="inline-flex items-center gap-1 text-sm font-semibold text-primary">Answer now <ArrowRight className="h-4 w-4" aria-hidden /></span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
};

export default InfoRequestsDue;
