import { create } from 'zustand';
import { useEnemiesStore } from './enemiesStore';
import { useProjectilesStore } from './projectilesStore';
import { usePlayerDeckStore } from './playerDeckStore';
import { useStationsStore } from './stationsStore';

/**
 * Fighters are player-side ally entities summoned by Fighter Pilot cards.
 * Each fighter is linked to the card uid that summoned it; on death the
 * card moves from playArea to discardPile.
 */
export type Fighter = {
  id: string;
  cardUid: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rotation: number;
  hp: number;
  hpMax: number;
  shields: number;
  shieldsMax: number;
  energy: number;
  energyMax: number;
  fireCooldown: number; // seconds since last shot (we use energy-gated firing though)
  thrusting: boolean;
};

// ----- Fighter tuning -----
// Same accel/speed as player-with-afterburner.
const FIGHTER_ACCEL = 266 * 1.3;
const FIGHTER_MAX_SPEED = 378 * 1.3;
const FIGHTER_DRAG = 0.6;
const FIGHTER_TURN_SPEED = 4.2;

const FIGHTER_ENGAGE_RANGE = 165; // short range — same as Point Laser short
const FIGHTER_FIRE_RANGE = 165;
const FIGHTER_FIRE_HALF_ANGLE = 0.25; // only fire when target is roughly in front
const FIGHTER_HP_REGEN = 0.05;
const FIGHTER_ENERGY_REGEN = 0.2;
const FIGHTER_SHIELD_REGEN = 0.1;
const FIGHTER_LASER_DAMAGE = 1;
const FIGHTER_LASER_COST = 1;
const FIGHTER_LASER_LIFETIME = 0.45;

// Behavior: stay close to the player; auto-engage enemies near the player;
// never wander beyond LEASH from the player.
const FIGHTER_LEASH = 1540; // 2 × long range — hard recall distance
const FIGHTER_THREAT_RANGE = 600; // auto-engage enemies within this radius of player
const FIGHTER_FORMATION_RADIUS = 95; // distance from player ship to formation slot
const FIGHTER_FORMATION_TOLERANCE = 18; // close enough — stop thrusting

type FightersState = {
  fighters: Fighter[];
  /** Player-selected fighter for the info panel (NOT a weapon target). */
  selectedFighterId: string | null;

  spawn: (x: number, y: number, cardUid: string) => void;
  clearAll: () => void;
  selectFighter: (id: string | null) => void;

  /** Apply n damage to a fighter (shields first). On death, the linked
   *  card moves from playArea to discardPile. */
  damageFighter: (id: string, n: number) => void;

  tick: (
    dt: number,
    player: { x: number; y: number; rotation: number },
    worldW: number,
    worldH: number,
  ) => void;
};

let nextFid = 0;
const newId = () => `f${++nextFid}`;

function shortestAngleDelta(from: number, to: number) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function isAlive(f: Fighter) {
  return f.hp >= 1;
}

export const useFightersStore = create<FightersState>((set, get) => ({
  fighters: [],
  selectedFighterId: null,

  spawn: (x, y, cardUid) => {
    const id = newId();
    const fighter: Fighter = {
      id,
      cardUid,
      x,
      y,
      vx: 0,
      vy: 0,
      rotation: 0,
      hp: 2,
      hpMax: 2,
      shields: 1,
      shieldsMax: 1,
      energy: 1,
      energyMax: 1,
      fireCooldown: 0,
      thrusting: false,
    };
    set({ fighters: [...get().fighters, fighter] });
  },

  clearAll: () => set({ fighters: [], selectedFighterId: null }),

  selectFighter: (id) => {
    if (id === null) {
      set({ selectedFighterId: null });
      return;
    }
    if (get().fighters.some((f) => f.id === id)) {
      // Mutually exclusive with enemy target and station selection.
      useEnemiesStore.getState().setTarget(null);
      useStationsStore.setState({ selectedStationId: null });
      set({ selectedFighterId: id });
    }
  },

  damageFighter: (id, n) => {
    const before = get().fighters;
    const updated = before.map((f) => {
      if (f.id !== id) return f;
      let shields = f.shields;
      let hp = f.hp;
      for (let i = 0; i < n; i++) {
        if (shields >= 1) shields -= 1;
        else { shields = 0; hp = Math.max(0, hp - 1); }
      }
      return { ...f, shields, hp };
    });
    const dead = updated.filter((f) => !isAlive(f));
    const alive = updated.filter(isAlive);
    // Release any cards linked to dead fighters into the trash.
    for (const d of dead) {
      usePlayerDeckStore.getState().releaseFromPlayArea(d.cardUid);
    }
    const currentSel = get().selectedFighterId;
    const selectedFighterId = currentSel && alive.some((f) => f.id === currentSel)
      ? currentSel
      : null;
    set({ fighters: alive, selectedFighterId });
  },

  tick: (dt, player, worldW, worldH) => {
    const enemiesStore = useEnemiesStore.getState();
    const enemies = enemiesStore.enemies;
    const playerTargetId = enemiesStore.targetId;
    const playerTarget = playerTargetId
      ? enemies.find((e) => e.id === playerTargetId)
      : undefined;

    const fightersBefore = get().fighters;
    const fighterCount = fightersBefore.length;
    const fighters = fightersBefore.map((f, idx) => {
      const next: Fighter = { ...f };

      // Passive regen.
      next.energy = Math.min(next.energyMax, next.energy + FIGHTER_ENERGY_REGEN * dt);
      next.shields = Math.min(next.shieldsMax, next.shields + FIGHTER_SHIELD_REGEN * dt);
      next.hp = Math.min(next.hpMax, next.hp + FIGHTER_HP_REGEN * dt);
      next.fireCooldown = Math.max(0, next.fireCooldown - dt);

      const distFromPlayer = Math.hypot(player.x - next.x, player.y - next.y);

      // Pick a target by priority:
      //   1) player's locked target (if any)
      //   2) nearest enemy within THREAT_RANGE of the player (auto-engage)
      //   3) none → follow player
      // If we're outside LEASH, drop the target and return to player.
      let target: typeof enemies[number] | undefined;
      const leashed = distFromPlayer > FIGHTER_LEASH;
      if (!leashed) {
        if (playerTarget) {
          target = playerTarget;
        } else {
          let nearestDist = FIGHTER_THREAT_RANGE;
          for (const e of enemies) {
            const dToPlayer = Math.hypot(e.x - player.x, e.y - player.y);
            if (dToPlayer > FIGHTER_THREAT_RANGE) continue;
            const dToFighter = Math.hypot(e.x - next.x, e.y - next.y);
            if (dToFighter < nearestDist) {
              nearestDist = dToFighter;
              target = e;
            }
          }
        }
      }

      let dirX = 0;
      let dirY = 0;
      let accel = 0;
      let maxSpeed = 0;
      let faceX = 0;
      let faceY = 0;

      if (target) {
        const dx = target.x - next.x;
        const dy = target.y - next.y;
        const dist = Math.hypot(dx, dy);
        faceX = dx;
        faceY = dy;

        // Move toward target until in engage range.
        if (dist > FIGHTER_ENGAGE_RANGE * 0.8) {
          dirX = dx / dist;
          dirY = dy / dist;
          accel = FIGHTER_ACCEL;
          maxSpeed = FIGHTER_MAX_SPEED;
        }

        // Fire when in range, lined up with target, and energy >= cost.
        if (
          dist <= FIGHTER_FIRE_RANGE &&
          next.energy >= FIGHTER_LASER_COST &&
          next.fireCooldown <= 0
        ) {
          const desiredAim = Math.atan2(dy, dx);
          const aimDelta = Math.abs(shortestAngleDelta(next.rotation, desiredAim));
          if (aimDelta <= FIGHTER_FIRE_HALF_ANGLE) {
            next.energy = Math.max(0, next.energy - FIGHTER_LASER_COST);
            next.fireCooldown = 0.15;
            useEnemiesStore.getState().damageEnemy(target.id, FIGHTER_LASER_DAMAGE);
            useProjectilesStore.getState().spawn({
              kind: 'hitscan',
              ownerSide: 'player',
              visual: 'laser',
              x: next.x,
              y: next.y,
              vx: 0,
              vy: 0,
              rotation: desiredAim,
              damage: FIGHTER_LASER_DAMAGE,
              lifetime: FIGHTER_LASER_LIFETIME,
              radius: 2,
              endX: target.x,
              endY: target.y,
              hitscanTargetId: target.id,
            });
          }
        }
      } else {
        // No target → take a formation slot around the player. Each fighter
        // gets an even slice of the circle based on its array index; slots
        // re-balance dynamically when fighters spawn or die.
        const slotAngle = fighterCount > 0
          ? (idx / fighterCount) * Math.PI * 2
          : 0;
        const formX = player.x + Math.cos(slotAngle) * FIGHTER_FORMATION_RADIUS;
        const formY = player.y + Math.sin(slotAngle) * FIGHTER_FORMATION_RADIUS;
        const fdx = formX - next.x;
        const fdy = formY - next.y;
        const distToForm = Math.hypot(fdx, fdy);

        if (distToForm > FIGHTER_FORMATION_TOLERANCE) {
          // Heading to the formation slot — face the direction we're moving.
          dirX = fdx / distToForm;
          dirY = fdy / distToForm;
          accel = leashed ? FIGHTER_ACCEL : FIGHTER_ACCEL * 0.7;
          maxSpeed = leashed ? FIGHTER_MAX_SPEED : FIGHTER_MAX_SPEED * 0.8;
          faceX = fdx;
          faceY = fdy;
        } else {
          // Settled in formation — line up parallel to the player so the
          // sprite reads "upright" relative to your ship.
          faceX = Math.cos(player.rotation);
          faceY = Math.sin(player.rotation);
        }
      }

      // Apply kinematics.
      if (accel > 0) {
        next.vx += dirX * accel * dt;
        next.vy += dirY * accel * dt;
      }
      const decay = Math.max(0, 1 - FIGHTER_DRAG * dt);
      next.vx *= decay;
      next.vy *= decay;
      if (maxSpeed > 0) {
        const speed = Math.hypot(next.vx, next.vy);
        if (speed > maxSpeed) {
          const k = maxSpeed / speed;
          next.vx *= k;
          next.vy *= k;
        }
      }
      next.x += next.vx * dt;
      next.y += next.vy * dt;
      const m = 25;
      if (next.x < m) { next.x = m; if (next.vx < 0) next.vx = 0; }
      if (next.x > worldW - m) { next.x = worldW - m; if (next.vx > 0) next.vx = 0; }
      if (next.y < m) { next.y = m; if (next.vy < 0) next.vy = 0; }
      if (next.y > worldH - m) { next.y = worldH - m; if (next.vy > 0) next.vy = 0; }

      next.thrusting = accel > 0;

      // Smoothly face the target (or drift direction).
      if (faceX !== 0 || faceY !== 0) {
        const desired = Math.atan2(faceY, faceX);
        const delta = shortestAngleDelta(next.rotation, desired);
        const step = FIGHTER_TURN_SPEED * dt;
        next.rotation += Math.max(-step, Math.min(step, delta));
      }

      return next;
    });

    set({ fighters });
  },
}));
