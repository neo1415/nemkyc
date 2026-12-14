/**
 * NEM brand palette: the one list of colours for the whole app.
 * Screens use these through Tailwind classes (bg-primary, text-muted-foreground, border-border ...),
 * which read the CSS variables in src/index.css. Places that cannot read CSS variables (PDFs, emails,
 * charts, MUI's theme) import BRAND from here. src/__tests__/brandPalette.test.ts checks that
 * src/index.css and this file agree.
 * Burgundy #822627 and yellow #e8ca33 are NEM's own colours from nem-insurance.com.
 */
export const BRAND = {
  primary: '#822627',
  primaryDark: '#6a1b1b',
  brandYellow: '#e8ca33',
  foreground: '#1a1a1a',
  inkSoft: '#3a3a3a',
  mutedForeground: '#595959',
  subtle: '#737373',
  lineStrong: '#b3b3b3',
  input: '#d6d6d6',
  border: '#e8e8e8',
  sunken: '#eeeeee',
  muted: '#f2f2f2',
  background: '#fafafa',
  white: '#ffffff',
  accent: '#f9f1f1',
  accentLine: '#ead5d5',
  destructive: '#b42318',
  destructiveStrong: '#912018',
  destructiveSoft: '#fef3f2',
  destructiveLine: '#f2c4c0',
  success: '#067647',
  successSoft: '#ecfdf3',
  successLine: '#abefc6',
  warning: '#b54708',
  warningStrong: '#8a5a00',
  warningSoft: '#fffaeb',
  warningLine: '#fedf89',
  info: '#3538cd',
  infoSoft: '#eff4ff',
} as const;

export type BrandColour = keyof typeof BRAND;

/** CSS variable for each colour, for inline styles: style={{ color: brandVar('primary') }}. */
export const BRAND_VARS: Partial<Record<BrandColour, string>> = {
  primary: '--primary',
  primaryDark: '--primary-dark',
  brandYellow: '--brand-yellow',
  foreground: '--foreground',
  inkSoft: '--ink-soft',
  mutedForeground: '--muted-foreground',
  subtle: '--subtle',
  lineStrong: '--line-strong',
  input: '--input',
  border: '--border',
  sunken: '--sunken',
  muted: '--muted',
  background: '--background',
  accent: '--accent',
  accentLine: '--accent-line',
  destructive: '--destructive',
  destructiveStrong: '--destructive-strong',
  destructiveSoft: '--destructive-soft',
  destructiveLine: '--destructive-line',
  success: '--success',
  successSoft: '--success-soft',
  successLine: '--success-line',
  warning: '--warning',
  warningStrong: '--warning-strong',
  warningSoft: '--warning-soft',
  warningLine: '--warning-line',
  info: '--info',
  infoSoft: '--info-soft',
};

export const brandVar = (c: BrandColour): string => (BRAND_VARS[c] ? `hsl(var(${BRAND_VARS[c]}))` : BRAND[c]);

/** [r, g, b] for a brand colour, for APIs that take numbers (jsPDF setTextColor / setDrawColor). */
export const brandRgb = (c: BrandColour): [number, number, number] => {
  const h = BRAND[c];
  return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};
