import { create } from 'zustand';

/**
 * Lightweight bridge from React UI hover state into the Pixi world layer.
 * Used for ephemeral visual hints like "show a range circle around the
 * player ship while hovering this card."
 */
type WorldFx = {
  rangePreview: { radius: number; color: number; arcHalf: number } | null;
  setRangePreview: (rp: WorldFx['rangePreview']) => void;
};

export const useWorldFx = create<WorldFx>((set) => ({
  rangePreview: null,
  setRangePreview: (rp) => set({ rangePreview: rp }),
}));
