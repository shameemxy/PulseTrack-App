import { Platform, type TextStyle, type ViewStyle } from 'react-native';
import type { AppThemeMode } from '../types';

export interface DesignTokens {
  isDark: boolean;
  bg: string;
  card: string;
  cardInner: string;
  cardPressed: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  primaryBg: string;
  primaryText: string;
  crimson: string;
  crimsonSoft: string;
  emerald: string;
  emeraldSoft: string;
  amber: string;
  amberSoft: string;
  blue: string;
  blueSoft: string;
  switchOn: string;
  switchOff: string;
  divider: string;
}

export const LIGHT_TOKENS: DesignTokens = {
  isDark: false,
  bg: '#F7F7F8',
  card: '#FFFFFF',
  cardInner: '#F3F4F6',
  cardPressed: '#ECEEF1',
  textPrimary: '#111317',
  textSecondary: '#525866',
  textMuted: '#868C98',
  primaryBg: '#111317',
  primaryText: '#FFFFFF',
  crimson: '#DC2626',
  crimsonSoft: '#FEF2F2',
  emerald: '#059669',
  emeraldSoft: '#ECFDF5',
  amber: '#D97706',
  amberSoft: '#FFFBEB',
  blue: '#2563EB',
  blueSoft: '#EFF6FF',
  switchOn: '#34C759',
  switchOff: '#D1D5DB',
  divider: 'rgba(17, 19, 23, 0.06)',
};

export const DARK_TOKENS: DesignTokens = {
  isDark: true,
  bg: '#000000',
  card: '#1C1C1E',
  cardInner: '#2C2C2E',
  cardPressed: '#3A3A3C',
  textPrimary: '#FFFFFF',
  textSecondary: '#AEAEB2',
  textMuted: '#8E8E93',
  primaryBg: '#FFFFFF',
  primaryText: '#000000',
  crimson: '#FF453A',
  crimsonSoft: 'rgba(255, 69, 58, 0.16)',
  emerald: '#30D158',
  emeraldSoft: 'rgba(48, 209, 88, 0.16)',
  amber: '#FFD60A',
  amberSoft: 'rgba(255, 214, 10, 0.16)',
  blue: '#0A84FF',
  blueSoft: 'rgba(10, 132, 255, 0.16)',
  switchOn: '#30D158',
  switchOff: '#39393D',
  divider: 'rgba(255, 255, 255, 0.08)',
};

export const OLED_TOKENS: DesignTokens = {
  ...DARK_TOKENS,
  bg: '#000000',
  card: '#0A0A0C',
  cardInner: '#141416',
};

export function getDesignTokens(theme: AppThemeMode, isStealth = false): DesignTokens {
  if (isStealth || theme === 'oled') return OLED_TOKENS;
  return theme === 'dark' ? DARK_TOKENS : LIGHT_TOKENS;
}

/** Borderless Vercel / Apple shadow elevation for rounded Bento cards (zero borders). */
export function cardShadow(isDark: boolean): ViewStyle {
  if (Platform.OS === 'android') {
    return { elevation: isDark ? 3 : 4 };
  }
  return {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: isDark ? 6 : 8 },
    shadowOpacity: isDark ? 0.35 : 0.06,
    shadowRadius: isDark ? 16 : 20,
  };
}

export function pillShadow(isDark: boolean): ViewStyle {
  if (Platform.OS === 'android') {
    return { elevation: isDark ? 2 : 3 };
  }
  return {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: isDark ? 0.25 : 0.05,
    shadowRadius: 10,
  };
}

export const MIN_TOUCH = 48;

export const tabular: Pick<TextStyle, 'fontVariant'> = {
  fontVariant: ['tabular-nums'],
};
