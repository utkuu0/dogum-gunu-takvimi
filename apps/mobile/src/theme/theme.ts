export const lightColors = {
  background: '#F6F6F4',
  surface: '#FFFFFF',
  border: '#E4E4E0',
  textPrimary: '#161614',
  textSecondary: '#5F5F59',
  textMuted: '#8E8E87',
  primary: '#1F5C4A',
  primarySoft: '#E5EEEB',
  onPrimary: '#FFFFFF',
  danger: '#B3372F',
  dangerSoft: '#F7E9E7',
};

export type ThemeColors = typeof lightColors;

export const darkColors: ThemeColors = {
  background: '#111110',
  surface: '#1A1A18',
  border: '#2E2E2B',
  textPrimary: '#EDEDE9',
  textSecondary: '#ABABA4',
  textMuted: '#7A7A73',
  primary: '#6FBFA5',
  primarySoft: '#1E2F29',
  onPrimary: '#0C1F18',
  danger: '#E5847C',
  dangerSoft: '#331D1B',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  full: 999,
} as const;

function makeTypography(colors: ThemeColors) {
  return {
    title: { fontSize: 26, fontWeight: '700' as const, color: colors.textPrimary },
    heading: { fontSize: 18, fontWeight: '600' as const, color: colors.textPrimary },
    subheading: { fontSize: 16, fontWeight: '600' as const, color: colors.textPrimary },
    body: { fontSize: 15, color: colors.textPrimary },
    caption: { fontSize: 13, color: colors.textSecondary },
    small: { fontSize: 13, fontWeight: '600' as const, color: colors.textMuted },
  };
}

export function createTheme(isDark: boolean) {
  const colors = isDark ? darkColors : lightColors;
  return { isDark, colors, typography: makeTypography(colors) };
}

export type Theme = ReturnType<typeof createTheme>;
