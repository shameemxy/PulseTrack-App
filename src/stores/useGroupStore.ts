import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { LatLngPoint } from '../types';

export interface GroupPeer {
  peerId: string;
  defaultName: string;
  rssi: number | null;
  lastSeenAt: number;
  status: 'ok' | 'sos' | 'stale';
  rollCallOk?: boolean;
}

interface GroupState {
  squadCode: string;
  nicknames: Record<string, string>;
  peers: Record<string, GroupPeer>;
  rallyPoint: (LatLngPoint & { label: string }) | null;
  lastRollCallAt: number | null;
  setSquadCode: (code: string) => void;
  setPeerNickname: (peerId: string, nickname: string) => void;
  removePeerNickname: (peerId: string) => void;
  upsertPeer: (peer: GroupPeer) => void;
  setRallyPoint: (pt: (LatLngPoint & { label: string }) | null) => void;
  triggerRollCall: () => void;
  markPeerRollCallOk: (peerId: string) => void;
  clearPeers: () => void;
}

export const useGroupStore = create<GroupState>()(
  persist(
    (set) => ({
      squadCode: '',
      nicknames: {},
      peers: {},
      rallyPoint: null,
      lastRollCallAt: null,

      setSquadCode: (code) => set({ squadCode: code.trim().toUpperCase().slice(0, 12) }),

      setPeerNickname: (peerId, nickname) =>
        set((state) => {
          const clean = nickname.trim().slice(0, 40);
          if (!clean) {
            const next = { ...state.nicknames };
            delete next[peerId];
            return { nicknames: next };
          }
          return { nicknames: { ...state.nicknames, [peerId]: clean } };
        }),

      removePeerNickname: (peerId) =>
        set((state) => {
          const next = { ...state.nicknames };
          delete next[peerId];
          return { nicknames: next };
        }),

      upsertPeer: (peer) =>
        set((state) => ({
          peers: { ...state.peers, [peer.peerId]: peer },
        })),

      setRallyPoint: (rallyPoint) => set({ rallyPoint }),

      triggerRollCall: () =>
        set((state) => {
          const updated: Record<string, GroupPeer> = {};
          Object.entries(state.peers).forEach(([k, v]) => {
            updated[k] = { ...v, rollCallOk: false };
          });
          return { peers: updated, lastRollCallAt: Date.now() };
        }),

      markPeerRollCallOk: (peerId) =>
        set((state) => {
          const existing = state.peers[peerId];
          if (!existing) return state;
          return {
            peers: { ...state.peers, [peerId]: { ...existing, rollCallOk: true } },
          };
        }),

      clearPeers: () => set({ peers: {} }),
    }),
    {
      name: 'pulsetrack.group.v2',
      version: 2,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        squadCode: state.squadCode,
        nicknames: state.nicknames,
        rallyPoint: state.rallyPoint,
      }),
    }
  )
);
