import { create } from 'zustand';
import { useProjectilesStore } from './projectilesStore';
import { useFightersStore } from './fightersStore';
import { useStationsStore } from './stationsStore';

export type EnemyKind = 'bug' | 'queen';
export type EnemyAiState = 'patrol' | 'chase' | 'spray' | 'summoning';

export type Enemy = {
  id: string;
  kind: EnemyKind;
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
  state: EnemyAiState;
  /** Bug acid-spray wind-up timer. */
  sprayWindup: number;
  /** Queen summon wind-up timer. */
  summonWindup: number;
  /** For bugs spawned by a queen — used to enforce the per-queen cap. */
  summonedBy?: string;
  /** True for the frame when the AI is actively thrusting. Drives VFX. */
  thrusting: boolean;
  wanderTarget: { x: number; y: number };
  wanderTimer: number;
};

// ---------------- Bug tuning ----------------
const BUG_PATROL_SPEED = 110;
const BUG_CHASE_SPEED = 220;
const BUG_ACCEL = 280;
const BUG_DRAG = 0.6;
const BUG_TURN_SPEED = 4.5;

const BUG_AGGRO_RADIUS = 320;
const BUG_DEAGGRO_RADIUS = 460;

const BUG_SPRAY_RANGE = 180;
const BUG_SPRAY_WINDUP = 1.0;
const BUG_SPRAY_DAMAGE = 1;
const BUG_SPRAY_ENERGY_COST = 1;
const BUG_SPRAY_CONE_LENGTH = 200;
const BUG_SPRAY_CONE_HALF_ANGLE = Math.PI / 6;
const BUG_SPRAY_LIFETIME = 0.7;

const BUG_ENERGY_REGEN = 0.2;
const BUG_HP_REGEN = 0.1;

// ---------------- Queen tuning ----------------
const QUEEN_PATROL_SPEED = 70;
const QUEEN_ACCEL = 150;
const QUEEN_DRAG = 0.6;
const QUEEN_TURN_SPEED = 2.0;

const QUEEN_ENERGY_REGEN = 0.2;
const QUEEN_HP_REGEN = 0.1;

const QUEEN_SUMMON_WINDUP = 1.5;
const QUEEN_SUMMON_ENERGY_COST = 5;
const QUEEN_SUMMON_HULL_COST = 5;
const QUEEN_SUMMON_CAP = 5; // per queen
const QUEEN_SUMMON_OFFSET_MIN = 100;
const QUEEN_SUMMON_OFFSET_MAX = 180;

type EnemiesState = {
  enemies: Enemy[];
  targetId: string | null;

  spawnBug: (x: number, y: number, summonedBy?: string) => void;
  spawnQueen: (x: number, y: number) => void;
  clearAll: () => void;
  setTarget: (id: string | null) => void;
  cycleTarget: (direction: 1 | -1) => void;
  damageEnemy: (id: string, n: number) => void;

  tick: (
    dt: number,
    player: { x: number; y: number },
    worldW: number,
    worldH: number,
  ) => void;
};

let nextId = 0;
const newId = () => `e${++nextId}`;

function pickWanderTarget(x: number, y: number, worldW: number, worldH: number) {
  const angle = Math.random() * Math.PI * 2;
  const dist = 220 + Math.random() * 220;
  return {
    x: Math.max(60, Math.min(worldW - 60, x + Math.cos(angle) * dist)),
    y: Math.max(60, Math.min(worldH - 60, y + Math.sin(angle) * dist)),
  };
}

function shortestAngleDelta(from: number, to: number) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Death threshold: under 1 HP counts as dead, so a partial-regen value
 *  (e.g. 0.3) doesn't keep an enemy alive. */
function isAlive(e: Enemy) {
  return e.hp >= 1;
}

export const useEnemiesStore = create<EnemiesState>((set, get) => ({
  enemies: [],
  targetId: null,

  spawnBug: (x, y, summonedBy) => {
    const id = newId();
    const bug: Enemy = {
      id,
      kind: 'bug',
      x,
      y,
      vx: 0,
      vy: 0,
      rotation: 0,
      hp: 5,
      hpMax: 5,
      shields: 0,
      shieldsMax: 0,
      energy: 1,
      energyMax: 1,
      state: 'patrol',
      sprayWindup: 0,
      summonWindup: 0,
      thrusting: false,
      summonedBy,
      wanderTarget: { x, y },
      wanderTimer: 0,
    };
    set({ enemies: [...get().enemies, bug] });
  },

  spawnQueen: (x, y) => {
    const id = newId();
    const queen: Enemy = {
      id,
      kind: 'queen',
      x,
      y,
      vx: 0,
      vy: 0,
      rotation: 0,
      hp: 50,
      hpMax: 50,
      shields: 0,
      shieldsMax: 0,
      energy: 5,
      energyMax: 5,
      state: 'patrol',
      sprayWindup: 0,
      summonWindup: 0,
      thrusting: false,
      wanderTarget: { x, y },
      wanderTimer: 0,
    };
    set({ enemies: [...get().enemies, queen] });
  },

  clearAll: () => set({ enemies: [], targetId: null }),

  setTarget: (id) => {
    if (id === null) {
      set({ targetId: null });
      return;
    }
    if (get().enemies.some((e) => e.id === id)) {
      // Selecting an enemy target clears any fighter / station selection.
      useFightersStore.setState({ selectedFighterId: null });
      useStationsStore.setState({ selectedStationId: null });
      set({ targetId: id });
    }
  },

  cycleTarget: (dir) => {
    const list = get().enemies;
    if (list.length === 0) return;
    const cur = get().targetId;
    const i = cur ? list.findIndex((e) => e.id === cur) : -1;
    const nextIdx = (i + dir + list.length) % list.length;
    set({ targetId: list[nextIdx].id });
  },

  damageEnemy: (id, n) => {
    const enemies = get()
      .enemies.map((e) => {
        if (e.id !== id) return e;
        let shields = e.shields;
        let hp = e.hp;
        for (let i = 0; i < n; i++) {
          if (shields >= 1) {
            shields -= 1;
          } else {
            shields = 0;
            hp = Math.max(0, hp - 1);
          }
        }
        return { ...e, shields, hp };
      })
      .filter(isAlive);

    const currentTarget = get().targetId;
    const targetId = currentTarget && enemies.some((e) => e.id === currentTarget)
      ? currentTarget
      : null;
    set({ enemies, targetId });
  },

  tick: (dt, player, worldW, worldH) => {
    // First pass: count per-queen summons so we can gate new summons.
    const summonCounts = new Map<string, number>();
    for (const e of get().enemies) {
      if (e.kind === 'bug' && e.summonedBy) {
        summonCounts.set(e.summonedBy, (summonCounts.get(e.summonedBy) ?? 0) + 1);
      }
    }

    // Bugs spawned this tick by queen summons (added after the map below).
    const newBugs: Enemy[] = [];

    const enemies = get().enemies.map((e) => {
      const next: Enemy = { ...e };

      // ------ Per-kind passive ticks ------
      if (next.kind === 'bug') {
        next.energy = Math.min(next.energyMax, next.energy + BUG_ENERGY_REGEN * dt);
        next.hp = Math.min(next.hpMax, next.hp + BUG_HP_REGEN * dt);
      } else if (next.kind === 'queen') {
        next.energy = Math.min(next.energyMax, next.energy + QUEEN_ENERGY_REGEN * dt);
        next.hp = Math.min(next.hpMax, next.hp + QUEEN_HP_REGEN * dt);
      }

      const dx = player.x - next.x;
      const dy = player.y - next.y;
      const distToPlayer = Math.hypot(dx, dy);

      // ============================================================
      // BUG AI
      // ============================================================
      if (next.kind === 'bug') {
        // Pick best threat: player + fighters. score = weight / (1 + dist/200).
        // Player weight 1.0, fighter 0.7 — equidistant favors the player.
        const fighters = useFightersStore.getState().fighters;
        type Threat = { id: string; x: number; y: number };
        let bestThreat: Threat | undefined;
        let bestScore = -Infinity;
        const SCORE_K = 200;
        const considerPlayer = distToPlayer <= BUG_DEAGGRO_RADIUS;
        if (considerPlayer) {
          const s = 1.0 / (1 + distToPlayer / SCORE_K);
          if (s > bestScore) { bestScore = s; bestThreat = { id: 'player', x: player.x, y: player.y }; }
        }
        for (const f of fighters) {
          const d = Math.hypot(f.x - next.x, f.y - next.y);
          if (d > BUG_DEAGGRO_RADIUS) continue;
          const s = 0.7 / (1 + d / SCORE_K);
          if (s > bestScore) { bestScore = s; bestThreat = { id: f.id, x: f.x, y: f.y }; }
        }

        const tx = bestThreat ? bestThreat.x - next.x : 0;
        const ty = bestThreat ? bestThreat.y - next.y : 0;
        const distToThreat = bestThreat ? Math.hypot(tx, ty) : Infinity;

        // State transitions — aggro based on best threat.
        if (next.state === 'patrol') {
          if (bestThreat && distToThreat < BUG_AGGRO_RADIUS) next.state = 'chase';
        } else if (next.state === 'chase') {
          if (!bestThreat || distToThreat > BUG_DEAGGRO_RADIUS) {
            next.state = 'patrol';
            next.wanderTimer = 0;
          } else if (
            distToThreat < BUG_SPRAY_RANGE &&
            next.energy >= BUG_SPRAY_ENERGY_COST
          ) {
            next.state = 'spray';
            next.sprayWindup = BUG_SPRAY_WINDUP;
          }
        } else if (next.state === 'spray') {
          next.sprayWindup -= dt;
          if (next.sprayWindup <= 0) {
            // Aim at current best threat's position (could be player or fighter).
            const aimX = bestThreat ? tx : dx;
            const aimY = bestThreat ? ty : dy;
            const aim = Math.atan2(aimY, aimX);
            useProjectilesStore.getState().spawn({
              kind: 'cone',
              ownerSide: 'enemy',
              visual: 'acid',
              x: next.x,
              y: next.y,
              vx: 0,
              vy: 0,
              rotation: aim,
              damage: BUG_SPRAY_DAMAGE,
              lifetime: BUG_SPRAY_LIFETIME,
              radius: BUG_SPRAY_CONE_LENGTH,
              coneHalfAngle: BUG_SPRAY_CONE_HALF_ANGLE,
              attachedTo: next.id,
            });
            next.energy = Math.max(0, next.energy - BUG_SPRAY_ENERGY_COST);
            next.sprayWindup = 0;
            next.state = 'chase';
          }
        }

        // Movement
        let dirX = 0;
        let dirY = 0;
        let accel = 0;
        let maxSpeed = 0;

        if (next.state === 'patrol') {
          next.wanderTimer -= dt;
          const wdx = next.wanderTarget.x - next.x;
          const wdy = next.wanderTarget.y - next.y;
          const wdist = Math.hypot(wdx, wdy);
          if (wdist < 30 || next.wanderTimer <= 0) {
            next.wanderTarget = pickWanderTarget(next.x, next.y, worldW, worldH);
            next.wanderTimer = 2 + Math.random() * 2;
          } else {
            dirX = wdx / wdist;
            dirY = wdy / wdist;
            accel = BUG_ACCEL * 0.6;
            maxSpeed = BUG_PATROL_SPEED;
          }
        } else if (next.state === 'chase') {
          if (bestThreat && distToThreat > 0) {
            dirX = tx / distToThreat;
            dirY = ty / distToThreat;
            accel = BUG_ACCEL;
            maxSpeed = BUG_CHASE_SPEED;
          }
        }
        // spray = no thrust

        next.thrusting = accel > 0;
        applyKinematics(next, dirX, dirY, accel, maxSpeed, BUG_DRAG, dt, worldW, worldH);
        faceTowards(
          next,
          next.state === 'chase' || next.state === 'spray'
            ? { x: bestThreat ? tx : dx, y: bestThreat ? ty : dy }
            : { x: next.wanderTarget.x - next.x, y: next.wanderTarget.y - next.y },
          BUG_TURN_SPEED,
          dt,
        );
      }

      // ============================================================
      // QUEEN AI
      // ============================================================
      if (next.kind === 'queen') {
        // State transitions
        if (next.state === 'patrol') {
          const myCount = summonCounts.get(next.id) ?? 0;
          if (
            myCount < QUEEN_SUMMON_CAP &&
            next.energy >= QUEEN_SUMMON_ENERGY_COST &&
            next.hp > QUEEN_SUMMON_HULL_COST // need to survive the hull cost
          ) {
            next.state = 'summoning';
            next.summonWindup = QUEEN_SUMMON_WINDUP;
          }
        } else if (next.state === 'summoning') {
          next.summonWindup -= dt;
          if (next.summonWindup <= 0) {
            // Pay costs.
            next.energy = Math.max(0, next.energy - QUEEN_SUMMON_ENERGY_COST);
            next.hp = Math.max(0, next.hp - QUEEN_SUMMON_HULL_COST);
            // Spawn a bug nearby (random offset, world-clamped).
            const a = Math.random() * Math.PI * 2;
            const r =
              QUEEN_SUMMON_OFFSET_MIN +
              Math.random() * (QUEEN_SUMMON_OFFSET_MAX - QUEEN_SUMMON_OFFSET_MIN);
            const sx = Math.max(60, Math.min(worldW - 60, next.x + Math.cos(a) * r));
            const sy = Math.max(60, Math.min(worldH - 60, next.y + Math.sin(a) * r));
            newBugs.push(makeSummonedBug(sx, sy, next.id));
            // Track in the per-queen count for any other queens evaluating
            // later in this tick (rarely matters but keeps semantics sane).
            summonCounts.set(next.id, (summonCounts.get(next.id) ?? 0) + 1);
            next.summonWindup = 0;
            next.state = 'patrol';
          }
        }

        // Movement — slow patrol, no chase.
        let dirX = 0;
        let dirY = 0;
        let accel = 0;
        let maxSpeed = 0;
        if (next.state === 'patrol') {
          next.wanderTimer -= dt;
          const wdx = next.wanderTarget.x - next.x;
          const wdy = next.wanderTarget.y - next.y;
          const wdist = Math.hypot(wdx, wdy);
          if (wdist < 40 || next.wanderTimer <= 0) {
            next.wanderTarget = pickWanderTarget(next.x, next.y, worldW, worldH);
            next.wanderTimer = 3 + Math.random() * 3;
          } else {
            dirX = wdx / wdist;
            dirY = wdy / wdist;
            accel = QUEEN_ACCEL;
            maxSpeed = QUEEN_PATROL_SPEED;
          }
        }
        // summoning = no thrust

        next.thrusting = accel > 0;
        applyKinematics(next, dirX, dirY, accel, maxSpeed, QUEEN_DRAG, dt, worldW, worldH);
        // Queen always faces toward the player for ominousness.
        faceTowards(next, { x: dx, y: dy }, QUEEN_TURN_SPEED, dt);
      }

      return next;
    });

    const allAfter = [...enemies, ...newBugs];
    const survivors = allAfter.filter(isAlive);

    const currentTarget = get().targetId;
    const targetId = currentTarget && survivors.some((e) => e.id === currentTarget)
      ? currentTarget
      : null;
    set({ enemies: survivors, targetId });
  },
}));

// ----------------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------------

function applyKinematics(
  e: Enemy,
  dirX: number,
  dirY: number,
  accel: number,
  maxSpeed: number,
  drag: number,
  dt: number,
  worldW: number,
  worldH: number,
) {
  if (accel > 0) {
    e.vx += dirX * accel * dt;
    e.vy += dirY * accel * dt;
  }
  const decay = Math.max(0, 1 - drag * dt);
  e.vx *= decay;
  e.vy *= decay;
  if (maxSpeed > 0) {
    const speed = Math.hypot(e.vx, e.vy);
    if (speed > maxSpeed) {
      const k = maxSpeed / speed;
      e.vx *= k;
      e.vy *= k;
    }
  }
  e.x += e.vx * dt;
  e.y += e.vy * dt;
  const m = 25;
  if (e.x < m) { e.x = m; if (e.vx < 0) e.vx = 0; }
  if (e.x > worldW - m) { e.x = worldW - m; if (e.vx > 0) e.vx = 0; }
  if (e.y < m) { e.y = m; if (e.vy < 0) e.vy = 0; }
  if (e.y > worldH - m) { e.y = worldH - m; if (e.vy > 0) e.vy = 0; }
}

function faceTowards(e: Enemy, dir: { x: number; y: number }, turnSpeed: number, dt: number) {
  if (dir.x === 0 && dir.y === 0) return;
  const desired = Math.atan2(dir.y, dir.x);
  const delta = shortestAngleDelta(e.rotation, desired);
  const step = turnSpeed * dt;
  e.rotation += Math.max(-step, Math.min(step, delta));
}

function makeSummonedBug(x: number, y: number, queenId: string): Enemy {
  return {
    id: newId(),
    kind: 'bug',
    x,
    y,
    vx: 0,
    vy: 0,
    rotation: 0,
    hp: 5,
    hpMax: 5,
    shields: 0,
    shieldsMax: 0,
    energy: 1,
    energyMax: 1,
    state: 'patrol',
    sprayWindup: 0,
    summonWindup: 0,
    thrusting: false,
    summonedBy: queenId,
    wanderTarget: { x, y },
    wanderTimer: 0,
  };
}
