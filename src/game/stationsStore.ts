import { create } from 'zustand';
import { useEnemiesStore } from './enemiesStore';
import { useFightersStore } from './fightersStore';

/**
 * Stations are stationary, neutral, currently invulnerable structures
 * (e.g. Space Station). They're targetable for info but take no damage.
 */
export type Station = {
  id: string;
  kind: 'space_station';
  x: number;
  y: number;
  hp: number;
  hpMax: number;
};

type StationsState = {
  stations: Station[];
  selectedStationId: string | null;

  spawnSpaceStation: (x: number, y: number) => void;
  clearAll: () => void;
  selectStation: (id: string | null) => void;
};

let nextId = 0;
const newId = () => `s${++nextId}`;

export const useStationsStore = create<StationsState>((set, get) => ({
  stations: [],
  selectedStationId: null,

  spawnSpaceStation: (x, y) => {
    const station: Station = {
      id: newId(),
      kind: 'space_station',
      x,
      y,
      hp: 100,
      hpMax: 100,
    };
    set({ stations: [...get().stations, station] });
  },

  clearAll: () => set({ stations: [], selectedStationId: null }),

  selectStation: (id) => {
    if (id === null) {
      set({ selectedStationId: null });
      return;
    }
    if (get().stations.some((s) => s.id === id)) {
      // Selecting a station clears enemy target + fighter selection.
      useEnemiesStore.getState().setTarget(null);
      useFightersStore.setState({ selectedFighterId: null });
      set({ selectedStationId: id });
    }
  },
}));
