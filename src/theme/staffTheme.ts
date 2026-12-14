import { createTheme } from '@mui/material/styles';
import type {} from '@mui/x-data-grid/themeAugmentation';
import { BRAND } from '@/theme/brand';

/**
 * One Material UI theme for every staff screen, matching the Tailwind tokens in `src/index.css`
 * (warm neutrals, NEM red #822627, Poppins). Pages used to make their own burgundy-and-gold theme.
 */
export const staffColors = {
  primary: BRAND.primary,
  primaryDark: BRAND.primaryDark,
  ink: BRAND.foreground,
  muted: BRAND.mutedForeground,
  border: BRAND.border,
  input: BRAND.input,
  page: BRAND.background,
  hover: BRAND.accent,
  soft: BRAND.muted,
  danger: BRAND.destructive,
  success: BRAND.success,
  warning: BRAND.warning,
} as const;

/** DataGrid look, applied to every staff grid through the theme. */
const staffGridStyles = {
  border: `1px solid ${staffColors.border}`,
  borderRadius: '16px',
  background: BRAND.white,
  fontSize: 14,
  '& .MuiDataGrid-columnHeaders, & .MuiDataGrid-columnHeader': { background: staffColors.page },
  '& .MuiDataGrid-columnHeaderTitle': { fontWeight: 600, color: staffColors.muted },
  '& .MuiDataGrid-cell': { borderColor: staffColors.border },
  '& .MuiDataGrid-row:hover': { background: staffColors.hover },
  '& .MuiDataGrid-toolbarContainer': { padding: '12px', gap: '8px', borderBottom: `1px solid ${staffColors.border}` },
  '& .MuiDataGrid-footerContainer': { borderColor: staffColors.border },
} as const;

const font = "'Poppins', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

export const staffTheme = createTheme({
  palette: {
    primary: { main: staffColors.primary, dark: staffColors.primaryDark, contrastText: BRAND.white },
    secondary: { main: staffColors.muted, contrastText: BRAND.white },
    error: { main: staffColors.danger },
    success: { main: staffColors.success },
    warning: { main: staffColors.warning },
    text: { primary: staffColors.ink, secondary: staffColors.muted },
    divider: staffColors.border,
    background: { default: staffColors.page, paper: BRAND.white },
    action: { hover: staffColors.hover },
  },
  shape: { borderRadius: 12 },
  typography: {
    fontFamily: font,
    fontSize: 14,
    h4: { fontSize: '1.75rem', fontWeight: 600, letterSpacing: '-0.01em' },
    h5: { fontSize: '1.375rem', fontWeight: 600 },
    h6: { fontSize: '1.125rem', fontWeight: 600 },
    subtitle1: { fontWeight: 600 },
    button: { textTransform: 'none', fontWeight: 600 },
  },
  components: {
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: { borderRadius: 10, minHeight: 40, paddingInline: 16 },
        outlined: { borderColor: staffColors.input, color: staffColors.ink, '&:hover': { borderColor: staffColors.primary, color: staffColors.primary, background: BRAND.white } },
      },
    },
    MuiPaper: {
      defaultProps: { elevation: 0 },
      styleOverrides: {
        root: { backgroundImage: 'none' },
        outlined: { borderColor: staffColors.border },
        elevation0: { border: `1px solid ${staffColors.border}` },
      },
    },
    MuiCard: { defaultProps: { variant: 'outlined' }, styleOverrides: { root: { borderRadius: 16, borderColor: staffColors.border } } },
    MuiDialog: { styleOverrides: { paper: { borderRadius: 16, border: 'none', boxShadow: '0 24px 48px -12px rgba(26,26,26,.25)' } } },
    MuiDialogTitle: { styleOverrides: { root: { fontWeight: 600, fontSize: '1.125rem' } } },
    MuiMenu: { styleOverrides: { paper: { border: `1px solid ${staffColors.border}`, boxShadow: '0 12px 32px -8px rgba(26,26,26,.18)' } } },
    MuiChip: { styleOverrides: { root: { borderRadius: 999, fontWeight: 600 } } },
    MuiOutlinedInput: {
      styleOverrides: {
        root: { borderRadius: 10, background: BRAND.white, '& .MuiOutlinedInput-notchedOutline': { borderColor: staffColors.input } },
      },
    },
    MuiTableCell: { styleOverrides: { head: { fontWeight: 600, color: staffColors.muted, background: staffColors.page }, root: { borderColor: staffColors.border } } },
    MuiTooltip: { styleOverrides: { tooltip: { background: staffColors.ink, fontSize: 12 } } },
    MuiTab: { styleOverrides: { root: { textTransform: 'none', fontWeight: 600, minHeight: 44 } } },
    MuiAlert: { styleOverrides: { root: { borderRadius: 12 } } },
    MuiDataGrid: { styleOverrides: { root: staffGridStyles } },
  },
});

