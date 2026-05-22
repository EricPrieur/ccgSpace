import { create } from 'zustand';
import { usePlayerDeckStore, HAND_MAX, STARTING_HAND_SIZE } from './playerDeckStore';
import { defOf } from './cards';

const ENERGY_REGEN = 0.2; // per second
const SHIELD_REGEN = 0.1;

/**
 * Energy max is fixed at the starting hand size (4). Energy CAN briefly
 * exceed this via the debug "+ CARD" path, but never regenerates above
 * the cap.
 */
export const ENERGY_MAX = STARTING_HAND_SIZE;

/**
 * Ship state — energy, shields, pose.
 *
 *   HP     is **derived from the deck** (usePlayerDeckStore.totalRemaining()).
 *          Hull damage from takeDamage is routed via applyHullDamage.
 *
 *   Shields are *dynamic*:
 *     • Default: shieldsMax = 0, shields = 0 → "OFFLINE" (never powered).
 *     • First Shields Up activation: shieldsMax = 1, shields = 1.
 *     • Damage reducing shields to 0 (with max > 0) → "BROKEN" (regen
 *       disabled). The broken state is *derived* (shieldsMax > 0 &&
 *       shields <= 0) so partial-shield wipes register correctly.
 *
 *   Energy regenerates over time, capped at ENERGY_MAX. Each integer
 *   threshold the energy crosses during regen triggers a card draw IF
 *   the hand size is currently below that threshold.
 */
type ShipState = {
  energy: number;
  shields: number;
  shieldsMax: number;
  shieldsUpCooldown: number; // seconds remaining

  // Afterburner — time-limited buff with independent active timer and cooldown.
  afterburnerActive: boolean;
  afterburnerDuration: number; // seconds remaining of active effect
  afterburnerCooldown: number; // seconds remaining of cooldown

  // Pose, mirrored from GameScene each frame so React panels can read it.
  x: number;
  y: number;
  rotation: number;
  setPose: (x: number, y: number, rotation: number) => void;
  tick: (dt: number) => void;
  spendEnergy: (n: number) => boolean;
  takeDamage: (n: number) => void;
  /**
   * Restore shields to `amount`. Bumps shieldsMax to at least `amount`
   * (so the first activation enables the shield system). Starts the
   * cooldown.
   */
  activateShields: (amount: number, cooldown: number) => void;
  /**
   * Start the Afterburner effect: active for `duration` seconds, cooldown
   * counts down from `cooldown` seconds starting now (so total cycle =
   * cooldown, not duration + cooldown).
   */
  activateAfterburner: (duration: number, cooldown: number) => void;
  reset: () => void;
};

const initial = {
  energy: 0,
  shields: 0,
  shieldsMax: 0, // OFFLINE until first activation
  shieldsUpCooldown: 0,
  afterburnerActive: false,
  afterburnerDuration: 0,
  afterburnerCooldown: 0,
  x: 0,
  y: 0,
  rotation: 0,
};

/** Derived: shields are broken when they have capacity (>0) but are empty. */
export function shieldsAreBroken(shields: number, shieldsMax: number) {
  return shieldsMax > 0 && shields <= 0;
}

export const useShipStore = create<ShipState>((set, get) => ({
  ...initial,

  setPose: (x, y, rotation) => {
    const s = get();
    if (s.x !== x || s.y !== y || s.rotation !== rotation) {
      set({ x, y, rotation });
    }
  },

  tick: (dt) => {
    const s = get();

    // Shields regen only while not broken and max > 0.
    const broken = shieldsAreBroken(s.shields, s.shieldsMax);
    const shields = broken || s.shieldsMax === 0
      ? s.shields
      : Math.min(s.shields + SHIELD_REGEN * dt, s.shieldsMax);

    // Cooldown timers.
    const shieldsUpCooldown = Math.max(0, s.shieldsUpCooldown - dt);
    const afterburnerCooldown = Math.max(0, s.afterburnerCooldown - dt);
    let afterburnerDuration = Math.max(0, s.afterburnerDuration - dt);
    let afterburnerActive = s.afterburnerActive;
    if (afterburnerActive && afterburnerDuration <= 0) {
      afterburnerActive = false;
      afterburnerDuration = 0;
    }

    // Energy regen — fixed cap at ENERGY_MAX (4). Energy can exceed 4 from
    // sources like the debug "+ CARD" button; we never auto-decay it, we
    // just don't regen further.
    const oldEnergy = s.energy;
    let energy = oldEnergy;
    if (energy < ENERGY_MAX) {
      energy = Math.min(energy + ENERGY_REGEN * dt, ENERGY_MAX);
    }
    // Threshold-cross auto-draw: when energy regens past an integer that's
    // above the current hand size, draw a card so the hand refills toward
    // ENERGY_MAX (≤ 4 naturally).
    const oldFloor = Math.floor(oldEnergy);
    const newFloor = Math.floor(energy);
    if (newFloor > oldFloor) {
      const deck = usePlayerDeckStore.getState();
      for (let t = oldFloor + 1; t <= newFloor; t++) {
        const cur = usePlayerDeckStore.getState();
        if (cur.hand.length >= HAND_MAX) break;
        if (cur.hand.length < t) {
          if (cur.drawPile.length > 0 || cur.discardPile.length > 0) {
            deck.drawCards(1);
          }
        }
      }
    }

    if (
      shields !== s.shields ||
      energy !== s.energy ||
      shieldsUpCooldown !== s.shieldsUpCooldown ||
      afterburnerCooldown !== s.afterburnerCooldown ||
      afterburnerDuration !== s.afterburnerDuration ||
      afterburnerActive !== s.afterburnerActive
    ) {
      set({
        shields,
        energy,
        shieldsUpCooldown,
        afterburnerCooldown,
        afterburnerDuration,
        afterburnerActive,
      });
    }
  },

  spendEnergy: (n) => {
    const s = get();
    if (s.energy < n) return false;
    set({ energy: s.energy - n });
    return true;
  },

  takeDamage: (n) => {
    const s = get();
    let shields = s.shields;
    let hullDamage = 0;
    // Step 1: shields absorb. Discrete rule: each point either consumes a
    // full shield (when ≥1) OR wipes the partial shield AND chunks 1 HP.
    // Broken flag is derived from (shieldsMax > 0 && shields == 0).
    for (let i = 0; i < n; i++) {
      if (shields >= 1) {
        shields -= 1;
        if (shields < 0) shields = 0;
      } else {
        shields = 0;
        hullDamage += 1;
      }
    }

    // Step 2: defense cards auto-trigger. Walk the hand in order; for each
    // card with a block effect, if the player can afford its energy cost,
    // pay it, recharge the card into the deck, and reduce hull damage by
    // block. Stop when hull damage hits 0 or no more defenses qualify.
    let energy = s.energy;
    if (hullDamage > 0) {
      const handSnapshot = usePlayerDeckStore.getState().hand.slice();
      for (const card of handSnapshot) {
        if (hullDamage <= 0) break;
        const def = defOf(card);
        if (!def.block || def.block <= 0) continue;
        if (energy < def.cost) continue;
        energy -= def.cost;
        hullDamage = Math.max(0, hullDamage - def.block);
        usePlayerDeckStore.getState().playCard(card.uid);
      }
    }

    if (shields !== s.shields || energy !== s.energy) {
      set({ shields, energy });
    }

    // Step 3: any remaining hull damage mills cards from the deck.
    if (hullDamage > 0) {
      usePlayerDeckStore.getState().applyHullDamage(hullDamage);
    }
  },

  activateShields: (amount, cooldown) => {
    const s = get();
    const shieldsMax = Math.max(s.shieldsMax, amount);
    const shields = Math.min(shieldsMax, Math.max(s.shields, amount));
    set({ shieldsMax, shields, shieldsUpCooldown: cooldown });
  },

  activateAfterburner: (duration, cooldown) =>
    set({
      afterburnerActive: true,
      afterburnerDuration: duration,
      afterburnerCooldown: cooldown,
    }),

  reset: () => set({ ...initial }),
}));

/**
 * Helper called from GameScene right after the starter hand is built so
 * combat begins with energy = current hand size.
 */
export function syncEnergyToHand() {
  const handSize = usePlayerDeckStore.getState().hand.length;
  useShipStore.setState({ energy: handSize });
}
