import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { CONTACTS, CONTACT_LIST, REPORT_PROBLEM_LINK, SECTION_LINKS, accountPath } from './siteLinks';

const link = 'inline-flex min-h-[44px] items-center hover:text-brand-yellow focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-yellow';

/** Site footer: the same sections as the navbar, NEM's real contact details, and the legal line. */
const Footer = () => {
  const { user, isAdmin } = useAuth();
  const account = user ? { label: 'My account', to: accountPath(isAdmin()) } : { label: 'Sign in', to: '/auth/signin' };

  return (
    <footer className="bg-primary-dark text-white">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1fr_1.4fr] lg:px-8 lg:py-16">
        <div>
          <p className="text-lg font-semibold">NEM Forms</p>
          <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-white/70">Claims and compliance forms for NEM Insurance Plc customers.</p>
          <ul className="mt-4 flex flex-col text-[15px]">
            {[...SECTION_LINKS, REPORT_PROBLEM_LINK, account].map(l => (
              <li key={l.to}><Link to={l.to} className={link}>{l.label}</Link></li>
            ))}
          </ul>
        </div>

        <dl className="grid content-start gap-x-8 gap-y-5 text-[15px] sm:grid-cols-2">
          {CONTACT_LIST.map(c => (
            <div key={c.id} className="min-w-0">
              <dt className="text-white/60">{c.title}</dt>
              <dd>
                <a
                  href={c.link.href}
                  {...(c.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                  className={`${link} break-all font-semibold`}
                >
                  {c.link.label}
                </a>
              </dd>
            </div>
          ))}
          <div className="sm:col-span-2">
            <dt className="text-white/60">Office</dt>
            <dd className="mt-2.5 font-semibold leading-snug">{CONTACTS.address}</dd>
          </div>
        </dl>
      </div>

      {/* Bottom padding leaves room for the floating Help button. */}
      <div className="border-t border-white/10 pb-20 sm:pb-16">
        <div className="mx-auto flex max-w-7xl flex-col gap-1 px-4 py-6 text-sm text-white/60 sm:px-6 md:flex-row md:items-center md:justify-between lg:px-8">
          <p>© {new Date().getFullYear()} NEM Insurance Plc. Authorised and regulated by NAICOM (RIC047).</p>
          <a href="https://nem-insurance.com/Data-Privacy-Policy" target="_blank" rel="noopener noreferrer" className={link}>
            Data privacy policy
          </a>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
