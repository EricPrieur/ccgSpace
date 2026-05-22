import { asset } from '../asset';

/**
 * Weapon-card data. Cards in the player's deck represent both their HP
 * pool (deck size = HP) and the actions they can take in combat.
 *
 * Three ranges (px in world units, WORLD_SCALE = 2.5):
 *   short  ≈ 150  — close-quarters
 *   medium ≈ 350  — about Bug aggro distance
 *   long   ≈ 700  — strikes well before aggro
 */

export type Range = 'short' | 'medium' | 'long';

export const RANGE_PX: Record<Range, number> = {
  short: 165,
  medium: 385,
  long: 770,
};

export type ProjectileConfig =
  | { kind: 'hitscan'; visual: 'laser'; lifetime: number; arcHalf: number }
  | {
      kind: 'ballistic';
      visual: 'pulse' | 'magma';
      speed: number;
      lifetime: number;
      radius: number;
      arcHalf: number;
      /** Turn rate in radians/sec. Undefined = no tracking. */
      tracking?: number;
    };

export type WeaponDef = {
  defId: string;
  name: string;
  range: Range;
  damage: number;
  /**
   * Energy cost — ALSO the total number of cards recharged when this card
   * is played. For cards, one of those recharges is the played card itself,
   * the remaining (cost − 1) come from random other cards in your hand.
   */
  cost: number;
  /** Cards drawn as part of the card's effect (on top of the cost mechanic). */
  drawOnPlay: number;
  /** How the projectile / hit manifests in the world. Optional — utility
   *  cards (e.g. Repair Bots) have no projectile. */
  projectile?: ProjectileConfig;
  /** Effect: take top N cards from trash and put them at the bottom of the deck. */
  repairAmount?: number;
  /** If true, the played card goes to TRASH instead of recharging to the deck.
   *  Useful for utility cards whose "cost" is being permanently discarded
   *  (until something else repairs them). Only affects the played card —
   *  any extra-recharge picks still go to the deck normally. */
  trashOnPlay?: boolean;
  /** Defense block — when present and the card is in hand, the card is
   *  auto-played as a reaction to incoming hull damage, paying its energy
   *  cost and recharging into the deck, reducing damage by this amount. */
  block?: number;
  /** When true, playing the card spawns a Fighter ally and moves the card
   *  to the deck's playArea (not deck, not trash). On fighter death the
   *  card returns to the trash. */
  summonsFighter?: boolean;
  description: string;
  accent: string; // hex color for the card's accent / glow
  art: string; // public asset path
};

export const WEAPONS: Record<string, WeaponDef> = {
  point_laser: {
    defId: 'point_laser',
    name: 'Point Laser',
    range: 'short',
    damage: 1,
    cost: 1,
    drawOnPlay: 1,
    projectile: { kind: 'hitscan', visual: 'laser', lifetime: 0.45, arcHalf: Math.PI / 4 }, // ±45°
    description: 'Pinpoint coherent beam. Strike, then draw a card.',
    accent: '#5aa8ff',
    art: asset('LaserCannon.png'),
  },
  magma_cannon: {
    defId: 'magma_cannon',
    name: 'Magma Cannon',
    range: 'long',
    damage: 3,
    cost: 2,
    drawOnPlay: 0,
    projectile: {
      kind: 'ballistic', visual: 'magma',
      // 770u range / 320 px·s⁻¹ ≈ 2.41 s; cap lifetime to match.
      speed: 320, lifetime: 770 / 320, radius: 14,
      arcHalf: Math.PI / 18, // ±10°
      tracking: (130 * Math.PI) / 180, // 130°/s — substantial homing
    },
    description: 'Devastating molten slug. Slow but devastating at long range.',
    accent: '#ff7a3a',
    art: asset('MagmaCannon.png'),
  },
  fighter_pilot: {
    defId: 'fighter_pilot',
    name: 'Fighter Pilot',
    range: 'short',
    damage: 0,
    cost: 2,
    drawOnPlay: 0,
    summonsFighter: true,
    description:
      'Launch a Fighter ally that attacks nearby enemies. The card stays ' +
      'in play while the fighter lives; on its death it goes to trash.',
    accent: '#ffd66a',
    art: asset('FighterPilot.png'),
  },
  ship_plating: {
    defId: 'ship_plating',
    name: 'Ship Plating',
    range: 'short', // unused (no projectile)
    damage: 0,
    cost: 1,
    drawOnPlay: 0,
    block: 2,
    description:
      'Defense plating. Auto-played from hand when you take hull damage — ' +
      'blocks 2 damage, then recharges into your deck.',
    accent: '#6cdcff',
    art: asset('ShipPlating.png'),
  },
  repair_bots: {
    defId: 'repair_bots',
    name: 'Repair Bots',
    range: 'short', // unused (no projectile) — kept for type-completeness
    damage: 0,
    cost: 1,
    drawOnPlay: 0,
    repairAmount: 2,
    trashOnPlay: true,
    description:
      'Recover the top 2 cards from your trash to the bottom of your deck. ' +
      'This card goes to trash on use.',
    accent: '#5aff8a',
    art: asset('RepairBots.png'),
  },
  pulse_cannon: {
    defId: 'pulse_cannon',
    name: 'Pulse Cannon',
    range: 'medium',
    damage: 2,
    cost: 1,
    drawOnPlay: 0,
    projectile: {
      kind: 'ballistic', visual: 'pulse',
      // 385u range / 800 px·s⁻¹ ≈ 0.48 s; cap lifetime to match.
      speed: 800, lifetime: 385 / 800, radius: 16,
      arcHalf: Math.PI / 18, // ±10°
      tracking: (50 * Math.PI) / 180, // 50°/s — minor course correction
    },
    description: 'Rapid energy burst. Reliable at medium range.',
    accent: '#b56cff',
    art: asset('PulseBlaster.png'),
  },
};

export type Card = {
  uid: string; // unique per-instance id
  defId: string;
};

let nextUid = 0;
export const makeCardUid = () => `card-${++nextUid}`;

export function createCard(defId: string): Card {
  return { uid: makeCardUid(), defId };
}

export function defOf(card: Card): WeaponDef {
  return WEAPONS[card.defId];
}
