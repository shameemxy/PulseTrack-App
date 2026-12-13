import React from 'react';
import { KeyboardAvoidingView, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

interface KeyboardSafeProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Extra offset for screens with a fixed header above the avoiding view. */
  verticalOffset?: number;
}

/**
 * SDK 57 / RN 0.86 renders edge-to-edge on Android, so the system no longer resizes the window for the keyboard.
 * `behavior="padding"` is therefore needed on BOTH platforms (the old `ios ? 'padding' : undefined` left Android
 * inputs hidden behind the keyboard).
 */
export const KeyboardSafe: React.FC<KeyboardSafeProps> = ({ children, style, verticalOffset = 0 }) => (
  <KeyboardAvoidingView
    behavior="padding"
    keyboardVerticalOffset={verticalOffset}
    style={[styles.flex, style]}
  >
    {children}
  </KeyboardAvoidingView>
);

const styles = StyleSheet.create({ flex: { flex: 1 } });
