import React, { useEffect, useRef, useState } from 'react';
import { Pressable, Text, StyleSheet } from 'react-native';
import {
  NavigationContainer,
  DefaultTheme,
  DarkTheme,
  createNavigationContainerRef,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { ProtectionScreen } from '../screens/ProtectionScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { VictimDashboardScreen } from '../screens/VictimDashboardScreen';
import { SafeDashboardScreen } from '../screens/SafeDashboardScreen';
import { SurvivalGuideScreen } from '../screens/SurvivalGuideScreen';
import { BriefingScreen } from '../screens/onboarding/BriefingScreen';
import { ProfileScreen } from '../screens/onboarding/ProfileScreen';
import { ContactsScreen } from '../screens/onboarding/ContactsScreen';
import { PermissionsScreen } from '../screens/onboarding/PermissionsScreen';
import { BrandSplash } from '../components/common/BrandSplash';
import { AbortCountdownModal } from '../components/emergency/AbortCountdownModal';
import { useAppStore } from '../stores/useAppStore';
import { useProfileStore } from '../stores/useProfileStore';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { setCountdownDispatchHandler } from '../services/countdownController';
import { getDesignTokens, OLED_TOKENS } from '../theme/design';

export type RootStackParamList = {
  Briefing: undefined;
  Profile: undefined;
  Contacts: undefined;
  Permissions: undefined;
  ModeHub: undefined;
  Home: undefined;
  Protection: undefined;
  DefaultMode: undefined;
  TravelMode: undefined;
  DisasterMode: undefined;
  Settings: undefined;
  VictimDashboard: undefined;
  SafeDashboard: undefined;
  SurvivalGuide: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();
const navRef = createNavigationContainerRef<RootStackParamList>();

// The countdown controller (services/countdownController.ts) dispatches the SOS; once it has, go to the SOS screen.
setCountdownDispatchHandler(() => {
  if (navRef.isReady()) navRef.navigate('VictimDashboard');
});
const HYDRATION_TIMEOUT_MS = 3000;

export const RootNavigator: React.FC = () => {
  const theme = useAppStore((state) => state.theme);
  const appHydrated = useAppStore((state) => state.hasHydrated);
  const profileHydrated = useProfileStore((state) => state.hasHydrated);
  const onboardingCompleted = useProfileStore((state) => state.onboardingCompleted);
  const isStealthMode = useEmergencyStore((state) => state.isStealthMode);
  const setStealthMode = useEmergencyStore((state) => state.setStealthMode);

  const [hydrationTimedOut, setHydrationTimedOut] = useState(false);
  const [splashDone, setSplashDone] = useState(false);
  const lastStealthTapRef = useRef(0);
  const ready = (appHydrated && profileHydrated) || hydrationTimedOut;

  useEffect(() => {
    if (ready) return;
    const t = setTimeout(() => setHydrationTimedOut(true), HYDRATION_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [ready]);

  if (!ready || !splashDone) {
    return <BrandSplash onMinElapsed={() => setSplashDone(true)} />;
  }

  const tokens = getDesignTokens(theme, isStealthMode);
  const base = tokens.isDark ? DarkTheme : DefaultTheme;
  const navTheme = {
    ...base,
    colors: {
      ...base.colors,
      background: tokens.bg,
      card: tokens.card,
      text: tokens.textPrimary,
      border: tokens.divider,
      primary: tokens.crimson,
    },
  };

  const handleStealthTap = () => {
    const now = Date.now();
    if (now - lastStealthTapRef.current < 450) {
      setStealthMode(false);
    }
    lastStealthTapRef.current = now;
  };

  return (
    <>
      <NavigationContainer ref={navRef} theme={navTheme}>
        {onboardingCompleted ? (
          <Stack.Navigator
            initialRouteName="Protection"
            screenOptions={{
              headerShown: false,
              animation: 'slide_from_right',
              contentStyle: { backgroundColor: tokens.bg },
            }}
          >
            <Stack.Screen name="Protection" component={ProtectionScreen} />
            {/* Legacy route aliases: every old navigate('ModeHub' | 'Home' | 'DefaultMode' | 'TravelMode' |
                'DisasterMode') lands on the Protection landing screen. */}
            <Stack.Screen name="ModeHub" component={ProtectionScreen} />
            <Stack.Screen name="Home" component={ProtectionScreen} />
            <Stack.Screen name="DefaultMode" component={ProtectionScreen} />
            <Stack.Screen name="TravelMode" component={ProtectionScreen} />
            <Stack.Screen name="DisasterMode" component={ProtectionScreen} />
            <Stack.Screen name="Settings" component={SettingsScreen} />
            <Stack.Screen
              name="VictimDashboard"
              component={VictimDashboardScreen}
              options={{ gestureEnabled: false }}
            />
            <Stack.Screen name="SafeDashboard" component={SafeDashboardScreen} />
            <Stack.Screen name="SurvivalGuide" component={SurvivalGuideScreen} />
          </Stack.Navigator>
        ) : (
          <Stack.Navigator
            initialRouteName="Profile"
            screenOptions={{
              headerShown: false,
              animation: 'slide_from_right',
              contentStyle: { backgroundColor: tokens.bg },
            }}
          >
            <Stack.Screen name="Profile" component={ProfileScreen} />
            <Stack.Screen name="Briefing" component={BriefingScreen} />
            <Stack.Screen name="Contacts" component={ContactsScreen} />
            <Stack.Screen name="Permissions" component={PermissionsScreen} />
          </Stack.Navigator>
        )}
      </NavigationContainer>

      {/* Global 10s / 15s Abort Countdown Modal */}
      <AbortCountdownModal />

      {/* OLED Stealth Blackout Veil (Double-Tap anywhere to wake screen) */}
      {isStealthMode ? (
        <Pressable onPress={handleStealthTap} style={styles.stealthVeil}>
          <Text style={styles.stealthHint}>DOUBLE TAP TO EXIT STEALTH MODE</Text>
        </Pressable>
      ) : null}
    </>
  );
};

const styles = StyleSheet.create({
  stealthVeil: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: OLED_TOKENS.bg,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
  },
  stealthHint: {
    color: OLED_TOKENS.textMuted,
    opacity: 0.15,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.5,
  },
});
