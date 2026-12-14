/**
 * Chart colours and axis styles for the analytics pages: NEM red for the main series, warm
 * greys for the others, status colours only where a series is a status (success, failure).
 */
export const CHART = {
  primary: '#822627',
  secondary: '#b3b3b3',
  tertiary: '#595959',
  success: '#067647',
  danger: '#b42318',
  grid: '#e8e8e8',
  axis: { fill: '#595959', fontSize: 12 },
  tooltip: { borderRadius: 12, borderColor: '#e8e8e8', fontSize: 13 },
  cursor: { fill: '#f9f1f1' },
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
