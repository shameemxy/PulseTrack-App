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

/**
 * Literal colours bff5315 used inline: white text/icons/switch thumbs on saturated fills (crimson SOS pill, active
 * banner) and the modal backdrop (VictimDashboard). Named here so components stop repeating the hex.
 */
export const ON_FILL = '#FFFFFF';
export const SCRIM = 'rgba(0, 0, 0, 0.55)';

/**
 * Layout metrics, taken 1:1 from bff5315 ModeHubScreen / ProtectionScreen: 18 px screen padding, 24 px card radius,
 * 18 px card padding, 14 px gap between cards, 42 px icon badges with 14 px radius.
 */
export const LAYOUT = {
  screenPad: 18,
  cardRadius: 24,
  cardPad: 18,
  compactRadius: 18,
  gap: 14,
  iconBadge: 42,
  iconBadgeRadius: 14,
} as const;

/**
 * Apple SF-style type roles (UI_ARCHITECTURE.md §3): 600 Semibold for titles, buttons and metric numbers;
 * 500 Medium for labels and pills; 400 Regular for subtitles. Nothing heavier than 600.
 */
export const TYPE = {
  /** Small uppercase label above a card title ("ACTIVE · MOTION & AUDIO"). */
  eyebrow: { fontSize: 11, fontWeight: '500', letterSpacing: 0.9 } as TextStyle,
  /** Muted uppercase section header between card groups ("SELECT OPERATING MODE"). */
  sectionLabel: { fontSize: 11, fontWeight: '500', letterSpacing: 1.2 } as TextStyle,
  cardTitle: { fontSize: 15, fontWeight: '600' } as TextStyle,
  /** Uppercase micro labels inside cards ("MOTION PEAK"). */
  micro: { fontSize: 10, fontWeight: '500', letterSpacing: 0.8 } as TextStyle,
  pill: { fontSize: 10, fontWeight: '500', letterSpacing: 0.8 } as TextStyle,
  /** Card subtitles / descriptions. */
  sub: { fontSize: 12, fontWeight: '400', lineHeight: 17 } as TextStyle,
} as const;
