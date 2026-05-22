import { useShipStore } from './shipStore';
import { useEnemiesStore } from './enemiesStore';
import { usePlayerDeckStore } from './playerDeckStore';
import { defOf, RANGE_PX } from './cards';
import { POWERS } from './powers';
import { useProjectilesStore } from './projectilesStore';
import { usePendingPlayStore } from './pendingPlayStore';
import { useFightersStore } from './fightersStore';
import { useStationsStore } from './stationsStore';
import { useUiStore } from './uiStore';

// ----------------------------------------------------------------------------
// Failure reasons
// ----------------------------------------------------------------------------
export type PlayFailReason = 'card_missing' | 'no_energy' | 'no_hand';
export type PowerFailReason =
  | 'power_missing'
  | 'no_energy'
  | 'no_hand'
  | 'on_cooldown'
  | 'not_needed';

export type PlayResult = { ok: true } | { ok: false; reason: PlayFailReason };
export type PowerResult = { ok: true } | { ok: false; reason: PowerFailReason };

// ----------------------------------------------------------------------------
// User entry points
// ----------------------------------------------------------------------------

/**
 * Start playing a card. If the card's cost requires extra recharges beyond
 * the played card itself, we enter PENDING — UI asks the user to click N
 * more hand cards. If cost is 1 (only self), fire immediately.
 *
 * Out-of-range is no longer a block: the action proceeds, hitscan auto-misses
 * a target beyond range, ballistic just flies as far as its lifetime allows.
 */
export function tryPlayCard(uid: string): PlayResult {
  const deck = usePlayerDeckStore.getState();
  const card = deck.hand.find((c) => c.uid === uid);
  if (!card) return { ok: false, reason: 'card_missing' };

  const def = defOf(card);
  const ship = useShipStore.getState();
  if (ship.energy < def.cost) return { ok: false, reason: 'no_energy' };
  if (deck.hand.length < def.cost) return { ok: false, reason: 'no_hand' };

  const extras = def.cost - 1; // self counts as 1 recharge already
  if (extras === 0) {
    fireCard(uid, []);
  } else {
    usePendingPlayStore.getState().begin(
      { kind: 'card', uid, defId: def.defId },
      extras,
    );
  }
  return { ok: true };
}

/**
 * Start playing a power. Powers aren't in hand, so all of cost is paid by
 * picking hand cards. Cost 0 → fire immediately. Cost > 0 → pending.
 */
export function tryPlayPower(powerId: string): PowerResult {
  const def = POWERS[powerId];
  if (!def) return { ok: false, reason: 'power_missing' };

  const ship = useShipStore.getState();
  if (powerId === 'shields_up' && ship.shields > 0) {
    return { ok: false, reason: 'not_needed' };
  }
  if (powerId === 'shields_up' && ship.shieldsUpCooldown > 0) {
    return { ok: false, reason: 'on_cooldown' };
  }
  if (powerId === 'afterburner' && ship.afterburnerActive) {
    return { ok: false, reason: 'not_needed' };
  }
  if (powerId === 'afterburner' && ship.afterburnerCooldown > 0) {
    return { ok: false, reason: 'on_cooldown' };
  }
  if (ship.energy < def.cost) return { ok: false, reason: 'no_energy' };
  const deck = usePlayerDeckStore.getState();
  if (deck.hand.length < def.cost) return { ok: false, reason: 'no_hand' };

  const extras = def.cost;
  if (extras === 0) {
    firePower(powerId, []);
  } else {
    usePendingPlayStore.getState().begin({ kind: 'power', powerId }, extras);
  }
  return { ok: true };
}

/**
 * Click a hand card while a play is pending. Returns true if the click was
 * accepted as a pick. Auto-commits when enough picks are gathered.
 */
export function pickForPending(uid: string): boolean {
  const accepted = usePendingPlayStore.getState().pick(uid);
  if (!accepted) return false;
  if (usePendingPlayStore.getState().isComplete()) commitPending();
  return true;
}

export function cancelPending() {
  usePendingPlayStore.getState().cancel();
}

/**
 * Cycle the currently selected target across the entity pool. By default
 * cycles enemies only. When `useUiStore.tabIncludesAllies` is on, the pool
 * also includes ally fighters and neutral stations. Dispatches to the
 * appropriate store's set/select based on entity kind.
 */
export function cycleTargetUnified() {
  const includeAllies = useUiStore.getState().tabIncludesAllies;
  const enemies = useEnemiesStore.getState().enemies;
  const fighters = includeAllies ? useFightersStore.getState().fighters : [];
  const stations = includeAllies ? useStationsStore.getState().stations : [];

  type Entry = { id: string; side: 'enemy' | 'ally' | 'neutral' };
  const all: Entry[] = [
    ...enemies.map<Entry>((e) => ({ id: e.id, side: 'enemy' })),
    ...fighters.map<Entry>((f) => ({ id: f.id, side: 'ally' })),
    ...stations.map<Entry>((s) => ({ id: s.id, side: 'neutral' })),
  ];
  if (all.length === 0) return;

  const curEnemy = useEnemiesStore.getState().targetId;
  const curFighter = useFightersStore.getState().selectedFighterId;
  const curStation = useStationsStore.getState().selectedStationId;
  const currentIdx = all.findIndex(
    (x) => x.id === curEnemy || x.id === curFighter || x.id === curStation,
  );
  const nextIdx = (currentIdx + 1) % all.length;
  const next = all[nextIdx];

  if (next.side === 'enemy') {
    useEnemiesStore.getState().setTarget(next.id);
  } else if (next.side === 'ally') {
    useFightersStore.getState().selectFighter(next.id);
  } else {
    useStationsStore.getState().selectStation(next.id);
  }
}

/**
 * Unified entry point for "user activated a hand card" — whether by click
 * or number hotkey. Routes to the right action based on pending state.
 */
export function handleHandCardActivation(uid: string) {
  const pending = usePendingPlayStore.getState().pending;
  if (pending) {
    if (pending.source.kind === 'card' && pending.source.uid === uid) {
      cancelPending();
      return;
    }
    if (pending.picked.includes(uid)) return; // already queued
    pickForPending(uid);
    return;
  }
  tryPlayCard(uid);
}

// ----------------------------------------------------------------------------
// Internal: commit + fire
// ----------------------------------------------------------------------------

function commitPending() {
  const p = usePendingPlayStore.getState().pending;
  if (!p) return;
  if (p.source.kind === 'card') {
    fireCard(p.source.uid, p.picked);
  } else {
    firePower(p.source.powerId, p.picked);
  }
  usePendingPlayStore.getState().cancel();
}

function fireCard(uid: string, extraPicks: string[]) {
  const deck = usePlayerDeckStore.getState();
  const card = deck.hand.find((c) => c.uid === uid);
  if (!card) return;
  const def = defOf(card);
  const ship = useShipStore.getState();

  // Re-evaluate target at fire time (it might have died while picking).
  const enemies = useEnemiesStore.getState();
  const target = enemies.targetId
    ? enemies.enemies.find((e) => e.id === enemies.targetId)
    : undefined;

  // Aim — clamp to firing arc when target is present. Utility cards (no
  // projectile) skip aim entirely.
  const shipFacing = ship.rotation;
  let aimAngle = shipFacing;
  let targetInArc = false;
  let targetInRange = false;
  if (def.projectile && target) {
    const arcHalf = def.projectile.arcHalf;
    const dx = target.x - ship.x;
    const dy = target.y - ship.y;
    const dist = Math.hypot(dx, dy);
    targetInRange = dist <= RANGE_PX[def.range];
    const desired = Math.atan2(dy, dx);
    let delta = ((desired - shipFacing + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    if (Math.abs(delta) > arcHalf) {
      delta = delta > 0 ? arcHalf : -arcHalf;
      targetInArc = false;
    } else {
      targetInArc = true;
    }
    aimAngle = shipFacing + delta;
  }

  // Effect first: repair pulls from PRE-PLAY trash, so a trashOnPlay
  // card (e.g. Repair Bots) cannot recover itself.
  if (def.repairAmount && def.repairAmount > 0) {
    usePlayerDeckStore.getState().repairFromTrash(def.repairAmount);
  }

  // Pay costs: spend energy, route the played card to playArea / trash /
  // bottom of deck, then recharge any extra picks to the bottom of the deck.
  ship.spendEnergy(def.cost);
  if (def.summonsFighter) {
    deck.moveToPlayArea(uid);
  } else if (def.trashOnPlay) {
    deck.discardCard(uid);
  } else {
    deck.playCard(uid);
  }
  for (const pickUid of extraPicks) {
    usePlayerDeckStore.getState().playCard(pickUid);
  }

  // Draw effect — happens after cost so newly-recharged cards may shuffle
  // into the deck before the draw (rare edge case but consistent).
  if (def.drawOnPlay > 0) {
    usePlayerDeckStore.getState().drawCards(def.drawOnPlay);
  }
  if (def.summonsFighter) {
    // Spawn fighter just behind & to the side of the ship.
    const sideAngle = ship.rotation + Math.PI; // behind
    const offset = 50;
    useFightersStore.getState().spawn(
      ship.x + Math.cos(sideAngle) * offset,
      ship.y + Math.sin(sideAngle) * offset,
      uid,
    );
  }

  // No projectile (utility / fighter card) → we're done.
  if (!def.projectile) return;

  // Projectile spawn.
  const range = RANGE_PX[def.range];
  if (def.projectile.kind === 'hitscan') {
    let hitTarget: { id: string; x: number; y: number } | undefined;
    if (target && targetInArc && targetInRange) {
      hitTarget = target;
    } else if (!target) {
      hitTarget = findHitscanTarget(ship.x, ship.y, aimAngle, range, enemies.enemies);
    }
    let endX: number;
    let endY: number;
    if (hitTarget) {
      useEnemiesStore.getState().damageEnemy(hitTarget.id, def.damage);
      endX = hitTarget.x;
      endY = hitTarget.y;
    } else {
      endX = ship.x + Math.cos(aimAngle) * range;
      endY = ship.y + Math.sin(aimAngle) * range;
    }
    useProjectilesStore.getState().spawn({
      kind: 'hitscan',
      ownerSide: 'player',
      visual: def.projectile.visual,
      x: ship.x,
      y: ship.y,
      vx: 0,
      vy: 0,
      rotation: aimAngle,
      damage: def.damage,
      lifetime: def.projectile.lifetime,
      radius: 2,
      endX,
      endY,
      hitscanTargetId: hitTarget?.id,
    });
  } else {
    const speed = def.projectile.speed;
    useProjectilesStore.getState().spawn({
      kind: 'ballistic',
      ownerSide: 'player',
      visual: def.projectile.visual,
      x: ship.x,
      y: ship.y,
      vx: Math.cos(aimAngle) * speed,
      vy: Math.sin(aimAngle) * speed,
      rotation: aimAngle,
      damage: def.damage,
      lifetime: def.projectile.lifetime,
      radius: def.projectile.radius,
      homingTargetId: target ? target.id : undefined,
      turnRate: target ? def.projectile.tracking : undefined,
    });
  }
}

function firePower(powerId: string, extraPicks: string[]) {
  const def = POWERS[powerId];
  if (!def) return;
  const ship = useShipStore.getState();

  // Re-validate (state may have changed during pending).
  if (powerId === 'shields_up' && (ship.shields > 0 || ship.shieldsUpCooldown > 0)) return;
  if (powerId === 'afterburner' && (ship.afterburnerActive || ship.afterburnerCooldown > 0)) return;

  ship.spendEnergy(def.cost);
  for (const pickUid of extraPicks) {
    usePlayerDeckStore.getState().playCard(pickUid);
  }

  if (powerId === 'shields_up') {
    useShipStore.getState().activateShields(1, def.cooldown);
  } else if (powerId === 'afterburner' && def.duration) {
    useShipStore.getState().activateAfterburner(def.duration, def.cooldown);
  }
}

// ----------------------------------------------------------------------------
// Playability queries (no mutation) — used by UI for dim/warn states
// ----------------------------------------------------------------------------

/**
 * Hard playability — can this card legally start? Energy + cards-in-hand are
 * the only hard gates. OUT OF RANGE is a non-blocking warning the UI handles
 * separately.
 */
export function canPlayCard(uid: string): PlayResult {
  const deck = usePlayerDeckStore.getState();
  const card = deck.hand.find((c) => c.uid === uid);
  if (!card) return { ok: false, reason: 'card_missing' };
  const def = defOf(card);
  const ship = useShipStore.getState();
  if (ship.energy < def.cost) return { ok: false, reason: 'no_energy' };
  if (deck.hand.length < def.cost) return { ok: false, reason: 'no_hand' };
  return { ok: true };
}

export function canPlayPower(powerId: string): PowerResult {
  const def = POWERS[powerId];
  if (!def) return { ok: false, reason: 'power_missing' };
  const ship = useShipStore.getState();
  if (powerId === 'shields_up' && ship.shields > 0) {
    return { ok: false, reason: 'not_needed' };
  }
  if (powerId === 'shields_up' && ship.shieldsUpCooldown > 0) {
    return { ok: false, reason: 'on_cooldown' };
  }
  if (powerId === 'afterburner' && ship.afterburnerActive) {
    return { ok: false, reason: 'not_needed' };
  }
  if (powerId === 'afterburner' && ship.afterburnerCooldown > 0) {
    return { ok: false, reason: 'on_cooldown' };
  }
  if (ship.energy < def.cost) return { ok: false, reason: 'no_energy' };
  const deck = usePlayerDeckStore.getState();
  if (deck.hand.length < def.cost) return { ok: false, reason: 'no_hand' };
  return { ok: true };
}

// ----------------------------------------------------------------------------
// Internal helpers
// ----------------------------------------------------------------------------

/** Find the nearest enemy within `range` whose bearing from the ship is
 *  within HITSCAN_HALF_ANGLE radians of `aimAngle`. Used for the no-target
 *  free-fire path on hitscan weapons. */
const HITSCAN_HALF_ANGLE = 0.2; // ~11.5°

function findHitscanTarget(
  sx: number,
  sy: number,
  aim: number,
  range: number,
  enemies: { id: string; x: number; y: number }[],
) {
  let best: { id: string; x: number; y: number } | undefined;
  let bestDist = range;
  for (const e of enemies) {
    const dx = e.x - sx;
    const dy = e.y - sy;
    const d = Math.hypot(dx, dy);
    if (d > range) continue;
    const ang = Math.atan2(dy, dx);
    let delta = ((ang - aim + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    if (Math.abs(delta) > HITSCAN_HALF_ANGLE) continue;
    if (d < bestDist) {
      best = e;
      bestDist = d;
    }
  }
  return best;
}
