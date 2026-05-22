import { create } from 'zustand';
import { type Card, createCard } from './cards';
import { useShipStore } from './shipStore';

export const HAND_MAX = 10;
export const STARTING_HAND_SIZE = 4;

// Starter deck: 2 of each weapon + 2 Repair Bots + 2 Ship Plating
// + 1 Fighter Pilot (11 total). Deck size = HP.
const STARTER_DECK_DEFS: string[] = [
  'point_laser', 'point_laser',
  'magma_cannon', 'magma_cannon',
  'pulse_cannon', 'pulse_cannon',
  'repair_bots', 'repair_bots',
  'ship_plating', 'ship_plating',
  'fighter_pilot',
];

function shuffle<T>(arr: T[]): T[] {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Lowest 1..HAND_MAX slot not already used by `used`. */
function nextFreeSlot(used: Set<number>): number | null {
  for (let s = 1; s <= HAND_MAX; s++) {
    if (!used.has(s)) return s;
  }
  return null;
}

type DeckState = {
  masterDeck: Card[];
  drawPile: Card[];
  hand: Card[];
  discardPile: Card[];
  /**
   * Cards currently linked to a live entity in the world (e.g. a Fighter
   * Pilot card while its fighter is alive). They count as "still in play"
   * — not in deck, not in trash. On the linked entity's death they move
   * to discardPile.
   */
  playArea: Card[];
  /** Stable hotkey slot per card uid (1..HAND_MAX). */
  slotMap: Record<string, number>;

  /** Total cards remaining (anything not yet in the discard pile). HP === this. */
  totalRemaining: () => number;

  /** True when both drawPile and hand are empty (combat over by HP). */
  isDead: () => boolean;

  /** Most recently trashed card, or null. */
  topOfTrash: () => Card | null;

  /** Wipe state and build a fresh starter deck. Does NOT draw. */
  resetDeck: () => void;

  /** Draw up to `n` cards from the draw pile into the hand, respecting HAND_MAX. */
  drawCards: (n: number) => void;

  /** Reshuffle discard back into draw pile (used when draw runs out). */
  reshuffleDiscardIntoDraw: () => void;

  /**
   * Play a card: remove from hand, push to bottom of drawPile (so it can be
   * redrawn later). Returns the played card or null if not in hand.
   */
  playCard: (uid: string) => Card | null;

  /**
   * Like playCard, but the card goes to the discard (trash) instead of the
   * bottom of the deck. Used by cards that trash themselves on play.
   */
  discardCard: (uid: string) => Card | null;

  /**
   * Move a card from hand into the playArea (linked to a live entity).
   * Releases its hand slot. Returns the card or null if not in hand.
   */
  moveToPlayArea: (uid: string) => Card | null;

  /**
   * Move a card from the playArea to the discardPile (when the linked
   * entity dies). Returns the card or null if not in playArea.
   */
  releaseFromPlayArea: (uid: string) => Card | null;

  /**
   * Take the top N cards from the discard pile and put them at the bottom
   * of the draw pile. Returns the number actually moved.
   */
  repairFromTrash: (n: number) => number;

  /**
   * Apply `n` hull damage: mill from the top of the draw pile into discard;
   * once draw is empty, mill a random card from the hand into discard.
   * Returns the number of damage points actually applied.
   */
  applyHullDamage: (n: number) => number;

  /**
   * Debug/testing: inject a fresh card with the given defId straight into
   * the hand (also added to masterDeck so HP math stays consistent). Returns
   * the new Card or null if the hand is full.
   */
  addCardToHand: (defId: string) => Card | null;
};

export const usePlayerDeckStore = create<DeckState>((set, get) => ({
  masterDeck: [],
  drawPile: [],
  hand: [],
  discardPile: [],
  playArea: [],
  slotMap: {},

  totalRemaining: () => {
    const s = get();
    return s.drawPile.length + s.hand.length + s.playArea.length;
  },

  isDead: () => {
    const s = get();
    return (
      s.masterDeck.length > 0 &&
      s.drawPile.length === 0 &&
      s.hand.length === 0 &&
      s.playArea.length === 0
    );
  },

  topOfTrash: () => {
    const s = get();
    return s.discardPile.length > 0 ? s.discardPile[s.discardPile.length - 1] : null;
  },

  resetDeck: () => {
    const masterDeck = STARTER_DECK_DEFS.map(createCard);
    set({
      masterDeck,
      drawPile: shuffle(masterDeck),
      hand: [],
      discardPile: [],
      playArea: [],
      slotMap: {},
    });
  },

  reshuffleDiscardIntoDraw: () => {
    const s = get();
    if (s.discardPile.length === 0) return;
    const newDraw = shuffle([...s.drawPile, ...s.discardPile]);
    set({ drawPile: newDraw, discardPile: [] });
  },

  drawCards: (n) => {
    const s = get();
    const hand = s.hand.slice();
    const drawPile = s.drawPile.slice();
    let discardPile = s.discardPile.slice();
    const slotMap = { ...s.slotMap };
    const used = new Set<number>(Object.values(slotMap));

    for (let i = 0; i < n; i++) {
      if (hand.length >= HAND_MAX) break;
      if (drawPile.length === 0) {
        if (discardPile.length === 0) break;
        const reshuffled = shuffle(discardPile);
        drawPile.push(...reshuffled);
        discardPile = [];
      }
      const card = drawPile.pop()!;
      hand.push(card);
      // Assign the lowest free hotkey slot (stable across other draws/plays).
      const slot = nextFreeSlot(used);
      if (slot !== null) {
        slotMap[card.uid] = slot;
        used.add(slot);
      }
    }

    set({ drawPile, hand, discardPile, slotMap });
  },

  playCard: (uid) => {
    const s = get();
    const idx = s.hand.findIndex((c) => c.uid === uid);
    if (idx === -1) return null;
    const card = s.hand[idx];
    const hand = s.hand.slice();
    hand.splice(idx, 1);
    // Bottom of pile = beginning of array (we pop from the end to draw).
    const drawPile = [card, ...s.drawPile];
    const slotMap = { ...s.slotMap };
    delete slotMap[uid];
    set({ hand, drawPile, slotMap });
    return card;
  },

  discardCard: (uid) => {
    const s = get();
    const idx = s.hand.findIndex((c) => c.uid === uid);
    if (idx === -1) return null;
    const card = s.hand[idx];
    const hand = s.hand.slice();
    hand.splice(idx, 1);
    const discardPile = [...s.discardPile, card];
    const slotMap = { ...s.slotMap };
    delete slotMap[uid];
    set({ hand, discardPile, slotMap });
    return card;
  },

  moveToPlayArea: (uid) => {
    const s = get();
    const idx = s.hand.findIndex((c) => c.uid === uid);
    if (idx === -1) return null;
    const card = s.hand[idx];
    const hand = s.hand.slice();
    hand.splice(idx, 1);
    const playArea = [...s.playArea, card];
    const slotMap = { ...s.slotMap };
    delete slotMap[uid];
    set({ hand, playArea, slotMap });
    return card;
  },

  releaseFromPlayArea: (uid) => {
    const s = get();
    const idx = s.playArea.findIndex((c) => c.uid === uid);
    if (idx === -1) return null;
    const card = s.playArea[idx];
    const playArea = s.playArea.slice();
    playArea.splice(idx, 1);
    const discardPile = [...s.discardPile, card];
    set({ playArea, discardPile });
    return card;
  },

  repairFromTrash: (n) => {
    const s = get();
    const take = Math.min(n, s.discardPile.length);
    if (take === 0) return 0;
    const discardPile = s.discardPile.slice();
    // Top of trash = end of array. Take the last `take` cards.
    const recovered = discardPile.splice(s.discardPile.length - take, take);
    // Bottom of draw = start of array.
    const drawPile = [...recovered, ...s.drawPile];
    set({ discardPile, drawPile });
    return take;
  },

  addCardToHand: (defId) => {
    const s = get();
    if (s.hand.length >= HAND_MAX) return null;
    const card = createCard(defId);
    const masterDeck = [...s.masterDeck, card];
    const hand = [...s.hand, card];
    const slotMap = { ...s.slotMap };
    const used = new Set<number>(Object.values(slotMap));
    const slot = nextFreeSlot(used);
    if (slot !== null) slotMap[card.uid] = slot;
    set({ masterDeck, hand, slotMap });
    // Energy max = hand size, so a new card bumps current energy too.
    const ship = useShipStore.getState();
    useShipStore.setState({ energy: ship.energy + 1 });
    return card;
  },

  applyHullDamage: (n) => {
    const s = get();
    const drawPile = s.drawPile.slice();
    const hand = s.hand.slice();
    const discardPile = s.discardPile.slice();
    const slotMap = { ...s.slotMap };
    let applied = 0;

    for (let i = 0; i < n; i++) {
      if (drawPile.length > 0) {
        // Top of pile = end of array.
        const card = drawPile.pop()!;
        discardPile.push(card);
        applied++;
      } else if (hand.length > 0) {
        const idx = Math.floor(Math.random() * hand.length);
        const [card] = hand.splice(idx, 1);
        discardPile.push(card);
        delete slotMap[card.uid];
        applied++;
      } else {
        break; // dead
      }
    }

    if (applied > 0) {
      set({ drawPile, hand, discardPile, slotMap });
    }
    return applied;
  },
}));
