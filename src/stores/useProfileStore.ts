import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import type { BloodGroup, EmergencyContact } from '../types';

export const MAX_CONTACTS = 5;
export const NAME_NOT_PROVIDED = 'Name not provided';

export function normalizePhone(input: string): string | null {
  const cleaned = input.replace(/[\s\-().]/g, '');
  return /^\+?[0-9]{5,15}$/.test(cleaned) ? cleaned : null;
}

export const AGE_MIN = 0;
export const AGE_MAX = 120;

/** '' -> null (optional). A whole number 0-120 -> that number. Anything else -> undefined (invalid). */
export function parseAge(input: string): number | null | undefined {
  const s = input.trim();
  if (s === '') return null;
  if (!/^\d{1,3}$/.test(s)) return undefined;
  const n = Number(s);
  return n >= AGE_MIN && n <= AGE_MAX ? n : undefined;
}

export type ContactInput = { name: string; relationship: string; phone: string };
export type ContactResult = { ok: true; contact: EmergencyContact } | { ok: false; error: string };

interface ProfileState {
  phoneNumber: string;
  fullName: string;
  age: number | null;
  bloodGroup: BloodGroup | null;
  nativePlace: string;
  medicalNotes: string;
  contacts: EmergencyContact[];

  onboardingCompleted: boolean;
  briefingSeen: boolean;

  profileRevision: number;
  syncedRevision: number;
  hasHydrated: boolean;

  setProfile: (
    patch: Partial<
      Pick<ProfileState, 'phoneNumber' | 'fullName' | 'age' | 'bloodGroup' | 'nativePlace' | 'medicalNotes'>
    >
  ) => void;
  addContact: (input: ContactInput) => ContactResult;
  updateContact: (id: string, input: ContactInput) => ContactResult;
  removeContact: (id: string) => void;
  completeOnboarding: () => void;
  resetSession: () => void;
  setBriefingSeen: () => void;
  markSynced: (revision: number) => void;
  setHasHydrated: (value: boolean) => void;
}

function validateContact(input: ContactInput): { ok: true; value: ContactInput } | { ok: false; error: string } {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 80) {
    return { ok: false, error: 'Enter the contact name (up to 80 characters).' };
  }
  const phone = normalizePhone(input.phone);
  if (!phone) {
    return { ok: false, error: 'Enter a valid phone number (5 to 15 digits, optional leading +).' };
  }
  const relationship = input.relationship.trim().slice(0, 40);
  return { ok: true, value: { name, relationship, phone } };
}

export const useProfileStore = create<ProfileState>()(
  persist(
    (set, get) => ({
      phoneNumber: '',
      fullName: '',
      age: null,
      bloodGroup: null,
      nativePlace: '',
      medicalNotes: '',
      contacts: [],
      onboardingCompleted: false,
      briefingSeen: false,
      profileRevision: 0,
      syncedRevision: 0,
      hasHydrated: false,

      setProfile: (patch) =>
        set((state) => ({
          ...patch,
          age: patch.age === undefined ? state.age : patch.age === null ? null : Math.min(AGE_MAX, Math.max(AGE_MIN, Math.round(patch.age))),
          phoneNumber: (patch.phoneNumber ?? state.phoneNumber).slice(0, 24),
          fullName: (patch.fullName ?? state.fullName).slice(0, 80),
          nativePlace: (patch.nativePlace ?? state.nativePlace).slice(0, 80),
          medicalNotes: (patch.medicalNotes ?? state.medicalNotes).slice(0, 500),
          profileRevision: state.profileRevision + 1,
        })),

      addContact: (input) => {
        if (get().contacts.length >= MAX_CONTACTS) {
          return { ok: false, error: `You can save up to ${MAX_CONTACTS} emergency contacts.` };
        }
        const checked = validateContact(input);
        if (!checked.ok) return checked;
        if (get().contacts.some((c) => c.phone === checked.value.phone)) {
          return { ok: false, error: 'That phone number is already saved.' };
        }
        const contact: EmergencyContact = { id: Crypto.randomUUID(), ...checked.value };
        set((state) => ({
          contacts: [...state.contacts, contact],
          profileRevision: state.profileRevision + 1,
        }));
        return { ok: true, contact };
      },

      updateContact: (id, input) => {
        const existing = get().contacts.find((c) => c.id === id);
        if (!existing) return { ok: false, error: 'Contact no longer exists.' };
        const checked = validateContact(input);
        if (!checked.ok) return checked;
        if (get().contacts.some((c) => c.id !== id && c.phone === checked.value.phone)) {
          return { ok: false, error: 'That phone number is already saved.' };
        }
        const contact: EmergencyContact = { id, ...checked.value };
        set((state) => ({
          contacts: state.contacts.map((c) => (c.id === id ? contact : c)),
          profileRevision: state.profileRevision + 1,
        }));
        return { ok: true, contact };
      },

      removeContact: (id) =>
        set((state) => ({
          contacts: state.contacts.filter((c) => c.id !== id),
          profileRevision: state.profileRevision + 1,
        })),

      completeOnboarding: () => set({ onboardingCompleted: true }),
      resetSession: () => set({ onboardingCompleted: false, briefingSeen: true }),
      setBriefingSeen: () => set({ briefingSeen: true }),
      markSynced: (revision) =>
        set((state) => ({ syncedRevision: Math.max(state.syncedRevision, revision) })),
      setHasHydrated: (hasHydrated) => set({ hasHydrated }),
    }),
    {
      name: 'pulsetrack.profile.v2',
      version: 2,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        phoneNumber: state.phoneNumber,
        fullName: state.fullName,
        age: state.age,
        bloodGroup: state.bloodGroup,
        nativePlace: state.nativePlace,
        medicalNotes: state.medicalNotes,
        contacts: state.contacts,
        onboardingCompleted: state.onboardingCompleted,
        briefingSeen: state.briefingSeen,
        profileRevision: state.profileRevision,
        syncedRevision: state.syncedRevision,
      }),
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true);
      },
    }
  )
);
