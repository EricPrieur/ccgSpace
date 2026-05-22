import { create } from 'zustand';

/**
 * Pending play — when a card or power needs MORE recharge cards than its
 * "self" can pay, we enter pending state and ask the user to click extra
 * cards in the hand to spend. Once enough picks are gathered, the action
 * auto-commits.
 *
 * cost == total recharges. For a card, 1 of those is the played card
 * itself, so extras = cost - 1. For a power (not in hand), extras = cost.
 */
export type PendingSource =
  | { kind: 'card'; uid: string; defId: string }
  | { kind: 'power'; powerId: string };

export type PendingPlay = {
  source: PendingSource;
  needed: number; // total extra cards to pick
  picked: string[]; // uids of hand cards picked so far
};

type PendingPlayState = {
  pending: PendingPlay | null;

  begin: (source: PendingSource, picksNeeded: number) => void;
  /** Returns true if the pick was accepted. */
  pick: (uid: string) => boolean;
  cancel: () => void;

  isComplete: () => boolean;
};

export const usePendingPlayStore = create<PendingPlayState>((set, get) => ({
  pending: null,

  begin: (source, picksNeeded) =>
    set({ pending: { source, needed: picksNeeded, picked: [] } }),

  pick: (uid) => {
    const p = get().pending;
    if (!p) return false;
    if (p.source.kind === 'card' && p.source.uid === uid) return false; // can't pick self
    if (p.picked.includes(uid)) return false;
    if (p.picked.length >= p.needed) return false;
    set({ pending: { ...p, picked: [...p.picked, uid] } });
    return true;
  },

  cancel: () => set({ pending: null }),

  isComplete: () => {
    const p = get().pending;
    return !!p && p.picked.length >= p.needed;
  },
}));
