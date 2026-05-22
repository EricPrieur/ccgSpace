import { create } from 'zustand';
import { useShipStore } from './shipStore';
import { useEnemiesStore } from './enemiesStore';
import { useFightersStore } from './fightersStore';

export type ProjKind = 'hitscan' | 'ballistic' | 'cone';
export type ProjVisual = 'laser' | 'pulse' | 'magma' | 'acid';
export type ProjOwnerSide = 'player' | 'enemy';

export type Projectile = {
  id: string;
  kind: ProjKind;
  ownerSide: ProjOwnerSide;
  visual: ProjVisual;

  // Position
  x: number;
  y: number;
  // Ballistic only
  vx: number;
  vy: number;
  // Facing angle (radians)
  rotation: number;

  damage: number;
  age: number;
  lifetime: number;

  // Collision config
  radius: number; // ballistic & hitscan (latter: visual only)
  coneHalfAngle?: number; // radians, 'cone' only
  // For hitscan we still draw a line; this is the endpoint.
  endX?: number;
  endY?: number;

  // Track which entity ids have already been hit by THIS projectile
  // (prevents double-damage on cones and lets ballistics survive
  // grazing past a dead target).
  hitTargets: Set<string>;

  /**
   * Optional: pin the projectile's origin to an entity id (currently
   * only enemy ids — the bug carrying an acid cone). The position is
   * snapped each tick. Direction stays at spawn-time value.
   */
  attachedTo?: string;

  /**
   * Optional homing — when set, the projectile bends its velocity toward
   * the given entity each tick, limited by turnRate (rad/s). On target
   * death, homing stops but the projectile keeps flying straight.
   * Only meaningful for ballistic projectiles.
   */
  homingTargetId?: string;
  turnRate?: number;

  /**
   * For hitscan: id of the entity the beam is locked onto. Each tick we
   * refresh endX/endY to that entity's current position so the visual
   * beam follows a moving target during its short lifetime.
   */
  hitscanTargetId?: string;
};

type ProjectilesState = {
  list: Projectile[];
  spawn: (p: Omit<Projectile, 'id' | 'age' | 'hitTargets'> & {
    age?: number;
    hitTargets?: Set<string>;
  }) => void;
  clear: () => void;
  tick: (dt: number, worldW: number, worldH: number) => void;
};

let nextId = 0;
const newId = () => `p${++nextId}`;

function angleDelta(a: number, b: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export const useProjectilesStore = create<ProjectilesState>((set, get) => ({
  list: [],

  spawn: (p) => {
    const proj: Projectile = {
      id: newId(),
      age: 0,
      hitTargets: new Set(),
      ...p,
    } as Projectile;
    set({ list: [...get().list, proj] });
  },

  clear: () => set({ list: [] }),

  tick: (dt, worldW, worldH) => {
    const enemies = useEnemiesStore.getState().enemies;
    const ship = useShipStore.getState();

    const surviving: Projectile[] = [];
    for (const p of get().list) {
      p.age += dt;

      // Track attached entity (enemy only for now).
      if (p.attachedTo) {
        const owner = enemies.find((e) => e.id === p.attachedTo);
        if (!owner) {
          // Host died — projectile vanishes too.
          continue;
        }
        p.x = owner.x;
        p.y = owner.y;
      }

      // Hitscan visual: just age out, no collision (damage already applied at fire).
      if (p.kind === 'hitscan') {
        if (p.age >= p.lifetime) continue;
        // If beam is locked to a target, follow its current position
        // so the visual line tracks moving targets like the Queen.
        if (p.hitscanTargetId) {
          const t = enemies.find((e) => e.id === p.hitscanTargetId);
          if (t) {
            p.endX = t.x;
            p.endY = t.y;
          }
        }
        surviving.push(p);
        continue;
      }

      if (p.kind === 'ballistic') {
        // Homing — rotate velocity toward the locked target, clamped by turn rate.
        if (p.homingTargetId && p.turnRate && p.turnRate > 0) {
          // For now only player-side projectiles home onto enemies.
          if (p.ownerSide === 'player') {
            const t = enemies.find((e) => e.id === p.homingTargetId);
            if (t) {
              const desired = Math.atan2(t.y - p.y, t.x - p.x);
              const current = Math.atan2(p.vy, p.vx);
              let delta = ((desired - current + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
              const maxStep = p.turnRate * dt;
              if (delta > maxStep) delta = maxStep;
              else if (delta < -maxStep) delta = -maxStep;
              const newAngle = current + delta;
              const speed = Math.hypot(p.vx, p.vy);
              p.vx = Math.cos(newAngle) * speed;
              p.vy = Math.sin(newAngle) * speed;
              p.rotation = newAngle;
            }
          }
        }

        p.x += p.vx * dt;
        p.y += p.vy * dt;

        // Expire on lifetime or leaving world.
        if (
          p.age >= p.lifetime ||
          p.x < -50 || p.x > worldW + 50 ||
          p.y < -50 || p.y > worldH + 50
        ) {
          continue;
        }

        // Collision vs opposing side.
        if (p.ownerSide === 'player') {
          let consumed = false;
          for (const e of enemies) {
            if (p.hitTargets.has(e.id)) continue;
            // Hitbox per enemy kind — queens are big bosses.
            const enemyRadius = e.kind === 'queen' ? 70 : 24;
            const d = Math.hypot(e.x - p.x, e.y - p.y);
            if (d <= p.radius + enemyRadius) {
              useEnemiesStore.getState().damageEnemy(e.id, p.damage);
              p.hitTargets.add(e.id);
              consumed = true;
              break;
            }
          }
          if (consumed) continue; // ballistic dies on first hit
        } else {
          // Enemy projectile — hits player OR an ally fighter.
          let consumed = false;
          if (!p.hitTargets.has('player')) {
            const shipRadius = 28;
            const d = Math.hypot(ship.x - p.x, ship.y - p.y);
            if (d <= p.radius + shipRadius) {
              useShipStore.getState().takeDamage(p.damage);
              p.hitTargets.add('player');
              consumed = true;
            }
          }
          if (!consumed) {
            const fighters = useFightersStore.getState().fighters;
            for (const f of fighters) {
              if (p.hitTargets.has(f.id)) continue;
              const fighterRadius = 14;
              const d = Math.hypot(f.x - p.x, f.y - p.y);
              if (d <= p.radius + fighterRadius) {
                useFightersStore.getState().damageFighter(f.id, p.damage);
                p.hitTargets.add(f.id);
                consumed = true;
                break;
              }
            }
          }
          if (consumed) continue;
        }

        surviving.push(p);
        continue;
      }

      if (p.kind === 'cone') {
        // Static cone — no movement. Check who's inside each tick.
        // Damage once per target.
        if (p.age >= p.lifetime) continue;
        const halfAngle = p.coneHalfAngle ?? Math.PI / 6;

        const checkAndHit = (id: string, tx: number, ty: number) => {
          if (p.hitTargets.has(id)) return;
          const dx = tx - p.x;
          const dy = ty - p.y;
          const d = Math.hypot(dx, dy);
          if (d > p.radius) return;
          const targetAngle = Math.atan2(dy, dx);
          if (Math.abs(angleDelta(p.rotation, targetAngle)) > halfAngle) return;
          // Inside cone — damage.
          if (p.ownerSide === 'enemy') {
            if (id === 'player') {
              useShipStore.getState().takeDamage(p.damage);
            } else {
              // Must be a fighter id.
              useFightersStore.getState().damageFighter(id, p.damage);
            }
          } else if (p.ownerSide === 'player') {
            useEnemiesStore.getState().damageEnemy(id, p.damage);
          }
          p.hitTargets.add(id);
        };

        if (p.ownerSide === 'enemy') {
          checkAndHit('player', ship.x, ship.y);
          const fighters = useFightersStore.getState().fighters;
          for (const f of fighters) checkAndHit(f.id, f.x, f.y);
        } else {
          for (const e of enemies) checkAndHit(e.id, e.x, e.y);
        }

        surviving.push(p);
        continue;
      }
    }

    set({ list: surviving });
  },
}));
