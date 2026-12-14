import { BRAND } from '@/theme/brand';
/**
 * Chart colours and axis styles for the analytics pages: NEM red for the main series, warm
 * greys for the others, status colours only where a series is a status (success, failure).
 */
export const CHART = {
  primary: BRAND.primary,
  secondary: BRAND.lineStrong,
  tertiary: BRAND.mutedForeground,
  success: BRAND.success,
  danger: BRAND.destructive,
  grid: BRAND.border,
  axis: { fill: BRAND.mutedForeground, fontSize: 12 },
  tooltip: { borderRadius: 12, borderColor: BRAND.border, fontSize: 13 },
  cursor: { fill: BRAND.accent },
} as const;

export const formatNaira = (amount: number) =>
  `₦${amount.toLocaleString('en-NG', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

/** 'YYYY-MM-DD' to '3 Jan', for chart axes. Leaves anything else as it is. */
export const shortDate = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};
