import { create } from 'zustand';

/**
 * Misc UI/state toggles that aren't tied to a specific entity store.
 */
type UiState = {
  /** When true, Tab cycles enemies + fighters + stations.
   *  When false (default), Tab cycles only enemies. */
  tabIncludesAllies: boolean;
  toggleTabIncludesAllies: () => void;
};

export const useUiStore = create<UiState>((set, get) => ({
  tabIncludesAllies: false,
  toggleTabIncludesAllies: () =>
    set({ tabIncludesAllies: !get().tabIncludesAllies }),
}));
