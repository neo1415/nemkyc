import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import { LANDING_PHOTOS } from '../../pages/landing/photos';
import { BRAND } from '@/theme/brand';

/**
 * Frame for every account page (sign in, sign up, password reset, two-step code). The site navbar
 * sits above it. On wide screens a photo panel says what an account is for; phones get the form only.
 */
const AuthLayout: React.FC<{
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Hide the photo panel (for short status screens such as "Check your email"). */
  narrow?: boolean;
}> = ({ title, description, children, footer, narrow }) => {
  const photo = LANDING_PHOTOS.phone;
  return (
    <div className="bg-background text-foreground">
      <div
        className={
          narrow
            ? 'mx-auto flex min-h-[calc(100vh-4rem)] max-w-md items-start px-4 py-10 sm:items-center sm:py-16'
            : 'mx-auto grid min-h-[calc(100vh-4rem)] max-w-6xl gap-10 px-4 py-10 sm:px-6 sm:py-16 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:items-center lg:gap-16 lg:px-8'
        }
      >
        <div className="w-full">
          <h1 className="text-[28px] font-semibold leading-tight tracking-tight sm:text-[32px]">{title}</h1>
          {description && <p className="mt-2 text-[15px] text-muted-foreground">{description}</p>}
          <div className="mt-8">{children}</div>
          {footer && <div className="mt-8 border-t border-border pt-6 text-[15px] text-muted-foreground">{footer}</div>}
        </div>

        {!narrow && (
          <aside className="relative hidden overflow-hidden rounded-3xl lg:block" aria-label="What your account is for">
            <picture>
              <source srcSet={photo.webp} type="image/webp" />
              <img
                src={photo.src}
                alt=""
                width={photo.width}
                height={photo.height}
                className="h-[560px] w-full object-cover"
                style={{ objectPosition: photo.focus }}
              />
            </picture>
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-foreground/85 via-foreground/50 to-transparent p-8 pt-24 text-white">
              <p className="text-xl font-semibold">One account for your NEM forms</p>
              <ul className="mt-4 space-y-2 text-[15px] text-white/90">
                {['Make a claim and follow its progress', 'Pick up a saved form where you left off', 'Reply to our questions in one place'].map((line) => (
                  <li key={line} className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};

export default AuthLayout;

/** Error box shared by the account pages. */
export const AuthError: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div role="alert" className="mb-5 rounded-xl border border-destructive-line bg-destructive-soft px-4 py-3 text-[15px] text-destructive">
    {children}
  </div>
);

/** Google's "G" mark for the Google sign-in button. */
export const GoogleMark: React.FC = () => (
  <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden>
    <path fill={BRAND.brandYellow} d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill={BRAND.destructive} d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill={BRAND.success} d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill={BRAND.info} d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
);
