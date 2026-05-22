import { asset } from '../asset';

/**
 * Powers — card-shaped abilities that always sit alongside the ship,
 * not in the deck. They cost energy + recharge cards from hand, and have
 * a cooldown.
 */

export type PowerDef = {
  defId: string;
  name: string;
  /**
   * Energy cost — ALSO the number of random cards recharged from hand.
   * (Powers aren't in the hand themselves, so all the recharges come
   * from hand cards.)
   */
  cost: number;
  cooldown: number; // seconds — starts at activation time
  /** Optional active duration for time-limited effects (Afterburner, …). */
  duration?: number;
  description: string;
  accent: string;
  art: string;
};

export const POWERS: Record<string, PowerDef> = {
  shields_up: {
    defId: 'shields_up',
    name: 'Shields Up',
    cost: 1,
    cooldown: 10,
    description: 'Restore 1 shield. Only usable when shields are at zero.',
    accent: '#6cb4ff',
    art: asset('ShieldsUp.png'),
  },
  afterburner: {
    defId: 'afterburner',
    name: 'Afterburner',
    cost: 1,
    cooldown: 30,
    duration: 10,
    description:
      '+30% acceleration, top speed, and turn rate for 10 seconds.',
    accent: '#ff9a3a',
    art: asset('AfterBurner.png'),
  },
};
