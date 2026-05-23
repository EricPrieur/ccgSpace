# ccgSpace — Design & State Snapshot

A real-time 2D space game with a CCG combat layer. Deck size = HP. Cards are
weapons, defenses, utilities, or squadron summons. Active-pause / real-time
hybrid where playing a card spends energy *and* recharges cards back to the
bottom of the deck.

Repo: `https://github.com/EricPrieur/ccgSpace` → deployed at
`https://ericprieur.github.io/ccgSpace/`.

---

## Stack

- **Vite 6** + **React 18** + **TypeScript** (strict)
- **Pixi.js 8** for the world canvas (WebGL/WebGPU)
- **Zustand** for state (one store per domain)
- HTML/CSS overlays for HUD, panels, cards
- GitHub Pages deploy via `actions/deploy-pages`

### Scripts

```
npm run dev      # vite, port 3002, base /ccgSpace/
npm run build    # tsc -b && vite build → dist/
npm run preview  # serve dist locally
```

---

## File map

```
src/
  asset.ts                  # asset('Foo.png') → BASE_URL + 'assets/Foo.png'
  vite-env.d.ts             # /// <reference types="vite/client" />
  main.tsx, App.tsx         # entry + screen router (main ↔ combat)
  styles.css                # html/body reset

  game/
    GameScene.ts            # Pixi Application, scene graph, tick loop, input
    shipStore.ts            # player energy / shields / pose, takeDamage
    enemiesStore.ts         # bugs + queens, AI state machines
    fightersStore.ts        # ally fighters, formation + combat AI
    stationsStore.ts        # neutral invulnerable structures (Space Station)
    projectilesStore.ts     # hitscan / ballistic / cone — all combat fx
    playerDeckStore.ts      # master/draw/hand/discard/playArea + slotMap
    pendingPlayStore.ts     # multi-step play (Magma needs an extra pick)
    worldFxStore.ts         # range circle hover from UI to world
    uiStore.ts              # tabIncludesAllies toggle
    powers.ts               # POWERS dict (shields_up, afterburner)
    cards.ts                # WEAPONS dict + types + RANGE_PX
    combat.ts               # tryPlayCard / tryPlayPower / cycleTargetUnified

  screens/
    MainScreen.tsx/.css     # title screen + Start Demo
    CombatDemo.tsx/.css     # combat HUD: ship panel, hand, target panel, etc.
    Hand.tsx/.css           # hand row, card hover, pending picks
    PowerCard.tsx/.css      # Shields Up + Afterburner cards (slot 0, slot 1)
    TargetPanel.tsx         # right-side panel, kind-aware
    TrashPile.tsx/.css      # bottom-right of ship panel, hover preview
    FleetIndicator.tsx/.css # bottom-left of ship panel, fighter count
    PlayToaster.tsx/.css    # "click N cards to recharge" prompt

public/assets/              # All in-game art (served via BASE_URL)
.github/workflows/deploy.yml  # build + deploy on push to main
```

---

## Core loop (GameScene.update)

Per frame (Pixi `Ticker`):
1. `shipStore.tick(dt)` — shield/energy regen, cooldowns, threshold auto-draw
2. Apply player WASD: rotation, momentum thrust (with afterburner multiplier)
3. Integrate ship velocity, clamp to world bounds
4. Publish ship pose to shipStore (`setPose`) for React panels
5. `enemiesStore.tick(dt, player, worldW, worldH)` — AI state machines
6. `fightersStore.tick(dt, {x, y, rotation}, worldW, worldH)` — formation + combat
7. `projectilesStore.tick(dt, worldW, worldH)` — integration + collisions
8. Sync sprite layers (enemies, stations, fighters)
9. Draw world graphics (target ring, shields, HP bars, range preview, projectiles, afterburner FX)
10. Update camera (deadzone 25% edge margin, clamps to world)

---

## Entities

| Entity     | Kind          | Store              | Drag  | Notes |
|-----------|--------------|-------------------|-------|-------|
| Player    | ship          | (sprite + shipStore) | 0.05  | Asteroids-like momentum |
| Bug       | enemy.bug    | enemiesStore      | 0.6   | patrol → chase → spray |
| Bug Queen | enemy.queen  | enemiesStore      | 0.6   | patrol + summon bugs (capped 5/queen) |
| Fighter   | ally         | fightersStore     | 0.6   | formation → auto-engage → attack |
| Station   | neutral      | stationsStore     | n/a   | stationary, invulnerable |

### Player ship tuning (GameScene.ts)

- `SHIP_ACCEL = 266` (base, -30% from original 380)
- `SHIP_MAX_SPEED = 378` (base, -30% from 540)
- `SHIP_DRAG = 0.05`
- `SHIP_ROT_SPEED = 3.2` rad/s
- `SHIP_SCALE = 0.84`
- `AFTERBURNER_MULT = 1.3` (applied to all three when active)

### Bug tuning (enemiesStore.ts)

- HP 5, energy 1/1, no shields. Energy regen 0.2/s. HP regen 0.1/s.
- AGGRO 320, DEAGGRO 460.
- SPRAY_RANGE 180, WINDUP 1.0s, COST 1 energy, DAMAGE 1, lifetime 0.7s,
  cone half-angle 30°, length 200.

### Queen tuning

- HP 50, energy 5/5. Regens 0.2 energy / 0.1 HP per sec. No shields.
- Patrol only (no chase). 70 px/s.
- SUMMON: windup 1.5s, costs **5 energy + 5 hull**, cap 5 summons per queen.
- Summoned bug spawn 100-180 px offset, tagged `summonedBy: queenId`.

### Fighter tuning

- HP 2, shields 1/1, energy 1/1. Regen 0.2 / 0.1 / 0.05 per sec.
- Accel + max speed = player × 1.3 (= afterburner-level).
- ENGAGE_RANGE 165, FIRE_RANGE 165, fire half-angle ~14°.
- Laser: 1 dmg, 1 energy, hitscan (same as Point Laser, no draw effect).
- `FIGHTER_FORMATION_RADIUS 95`, tolerance 18, `LEASH 1540`,
  `THREAT_RANGE 600` (auto-engage radius around player).
- Idle: faces same direction as player (parallel formation).

---

## Discrete HP rule

Enemies use **float HP** (regen) but die when `hp < 1` — not just `<= 0`. So
0.3 HP from regen is still dead. Damage is integer chunks. Applies to bugs
and queens (and would apply to any other enemy with regen).

---

## Card system (cards.ts, playerDeckStore.ts)

**Card = HP**. `masterDeck.length` = HP max. Cards live in:
- `drawPile`, `hand`, `discardPile` (trash)
- `playArea` — cards linked to a live entity (Fighter Pilot while fighter alive)
- HP = drawPile + hand + playArea (everything except trash)

### slotMap

`slotMap[uid] → 1..10` — stable hotkey assignments. Slots persist across
draws/plays so the player can rely on "card 3" always meaning the same card
until it leaves their hand.

### Cost == Recharges rule

Energy cost N means N total cards recharged on play:
- For a card: the played card is 1 recharge, **(cost − 1)** extras picked
  by the player (Magma cost 2 → click Magma, then click 1 more card).
- For a power: power isn't in hand, so cost = N picks from hand.
- Pending flow: clicking a card with extras enters `pendingPlay`. UI
  highlights pickable hand cards (yellow pulse), source card lifts and
  shows "PLAYING" badge. Picking the source again cancels.

### Card variants

| Kind            | Marker on def           | Routing on play                                          |
|-----------------|------------------------|---------------------------------------------------------|
| Weapon          | `projectile` set       | Played card → bottom of deck                            |
| Defense         | `block` set            | Auto-played on incoming hull damage; → bottom of deck   |
| Utility         | `repairAmount` etc.    | Played card → bottom of deck                            |
| Trash-on-use    | `trashOnPlay: true`    | Played card → trash (Repair Bots)                       |
| Squadron        | `summonsFighter: true` | Played card → playArea (returns to trash on death)      |

### Current cards

| Name           | Range  | Dmg | Cost | Notes                                                |
|----------------|--------|-----|------|------------------------------------------------------|
| Point Laser    | short  | 1   | 1    | Hitscan ±45° arc, lifetime 0.45s, **draw 1 on play** |
| Pulse Cannon   | medium | 2   | 1    | Ballistic 800 px/s, ±10° arc, **tracking 50°/s**     |
| Magma Cannon   | long   | 3   | 2    | Ballistic 320 px/s, ±10° arc, **tracking 130°/s**    |
| Ship Plating   | —      | 0   | 1    | Defense, block 2, auto-trigger on hull damage        |
| Repair Bots    | —      | 0   | 1    | trashOnPlay; repair 2 (BEFORE the bots are trashed)  |
| Fighter Pilot  | —      | 0   | 2    | summonsFighter; card stays in play while fighter alive |

`RANGE_PX = { short: 165, medium: 385, long: 770 }` (all bumped +10% from
original 150/350/700).

### Repair Bots specifically

Effect runs **before** the card is routed. So `repairFromTrash(2)` sees the
pre-play trash. Repair Bots **cannot** self-recover — it always lands in
trash on play. To recover Repair Bots from trash, play another Repair Bots
or some future card.

### Defense auto-trigger (shipStore.takeDamage)

After shields absorb damage but before hull damage:
1. Walk hand in order; for each card with `block > 0`...
2. If player has enough energy: spend it, push card to bottom of deck,
   subtract `block` from remaining hull damage.
3. Stops when damage hits 0 or no defenses qualify.

### Starter deck (11 cards = HP 11)

`2× point_laser, 2× magma_cannon, 2× pulse_cannon, 2× repair_bots,
2× ship_plating, 1× fighter_pilot`

### HAND_MAX = 10, STARTING_HAND_SIZE = 4

---

## Energy

- `ENERGY_MAX = STARTING_HAND_SIZE` (fixed at 4).
- Regen 0.2/sec. **Only regenerates if `energy < ENERGY_MAX`** — never
  decays if you exceed 4.
- Can exceed 4 via the debug `+ CARD` button (which bumps energy by 1
  when adding a card to hand).
- **Threshold-cross auto-draw**: when energy crosses an integer N during
  regen AND `hand.length < N`, draw 1 card. Naturally caps at 4 (the
  regen ceiling), so hand auto-refills up to 4.

---

## Powers (powers.ts)

| Power        | Cost | Cooldown | Duration | Effect                              |
|--------------|------|---------|----------|-------------------------------------|
| Shields Up   | 1    | 10s      | n/a      | Restore 1 shield (only when shields == 0). Bumps shieldsMax to 1 on first use. |
| Afterburner  | 1    | 30s      | 10s      | +30% accel / top speed / turn rate  |

Both take their `cost` in hand cards (no "self" since powers aren't in
hand). UI: stacked right of the ship panel, slot 0 (shields, bottom) and
slot 1 (afterburner, top). 154 × 161 px each — together exactly matches
the 330 px ship-panel height.

### Shields

- Default: `shields = 0, shieldsMax = 0` (OFFLINE).
- Shields Up first activation: `shieldsMax = 1, shields = 1`.
- Once `shields == 0` and `shieldsMax > 0` → **broken**; no regen until
  reactivated.
- Bar reads `OFFLINE` / `BREAK` / `X.X / 1` accordingly.

---

## Projectiles (projectilesStore.ts)

Three kinds:

| Kind      | Behavior                                                              |
|-----------|----------------------------------------------------------------------|
| hitscan   | Instant; damage at fire time. Visual beam (0.45s). Endpoint follows `hitscanTargetId` so beam tracks moving targets like the Queen. |
| ballistic | Moves at fixed speed with optional `tracking` (rad/s turn rate). Locked target via `homingTargetId`. On target death, keeps current heading. |
| cone      | Static area; alive for `lifetime`. Per-frame check of who's in cone. Once-per-target damage via `hitTargets`. Bug spray uses `attachedTo: bugId` so the cone follows the bug. |

### Collision radius

- Bug: 24
- Queen: 70  (kind-aware in tick — bug-sized hitbox couldn't hit her)
- Player ship: 28
- Fighter: 14

### Range cap

Ballistic lifetime = `range / speed` so projectiles can't travel beyond
their listed range even with tracking.

### Firing arcs

Stored as `arcHalf` per projectile config. Aim clamps to within arc edges:
- Laser ±45° (90° total cone)
- Pulse / Magma ±10° (20° total)
- Hitscan with target outside arc: auto-miss (beam fires at arc edge, no damage)
- Ballistic with target outside arc: fires at clamped angle, may still hit
  via natural collision

### Free fire

If no target selected: aim = ship facing. Hitscan does a forward-cone
ray-test (~±11.5°) to pick a target. Ballistic just flies forward. Range
warning suppressed (OUT OF RANGE only shown when a target *is* locked
but too far).

---

## Damage flow

### Player takes damage (shipStore.takeDamage(n))

1. Shields absorb: each integer shield = -1 damage; partial shields get
   wiped AND eat 1 hull damage.
2. Defense cards auto-trigger (hand-order). Each card with `block > 0`
   and affordable energy pays its cost, recharges to deck, reduces hull
   damage by block.
3. Any remaining hull damage → `playerDeckStore.applyHullDamage(n)` —
   mills from top of draw pile to trash; once draw empty, milled
   randomly from hand.

### Enemy takes damage (enemiesStore.damageEnemy(id, n))

Per damage point: shields ≥1 absorb; else hp -= 1 (clamped to 0).
Death when `hp < 1`. Target auto-clears if killed.

### Game over

`drawPile + hand + playArea == 0` while `masterDeck.length > 0` → SHIP
DESTROYED overlay + return to main.

---

## Targeting

Three stores can hold a "selected" entity, mutually exclusive (selecting
one clears the others):
- `enemiesStore.targetId` — weapon target (gold reticle)
- `fightersStore.selectedFighterId` — ally info (green reticle)
- `stationsStore.selectedStationId` — neutral info (pale blue reticle)

`TargetPanel` reads all three with priority enemy > fighter > station.

### Tab cycle

- Default: Tab cycles enemies only.
- Backtick (`` ` ``) toggles `uiStore.tabIncludesAllies`. When on, Tab
  cycles enemies + fighters + stations. HUD badge shows current mode.
- `cycleTargetUnified` in combat.ts walks the pool and dispatches to the
  right store.

---

## HUD layout

```
┌──────────────────────────────────────────────────────────────────┐
│ BACK  [enemy▾ SPAWN]  [card▾ + CARD]   TAB: ENEMIES  hint…       │  ← top HUD
│                                                                  │
│                       (Pixi world canvas)                        │
│                                                                  │
│                                                                  │
│ ┌──────────────┐ ┌──┐   ┌──── cards in hand ────┐  ┌────────────┐│
│ │ OUTRIDER     │ │AB│   │  [1][2][3][4]…        │  │ TARGET     ││
│ │ [art]        │ │SU│   │                       │  │ [art+ring] ││
│ │ ENG SHD HP   │ └──┘   │                       │  │ ENG/SHD/HP ││
│ │ [fleet][trash]│        └───────────────────────┘  └────────────┘│
│ └──────────────┘                                                 │
└──────────────────────────────────────────────────────────────────┘
```

- Ship panel: 312 × 330 (bottom-left).
- Power column right of panel: 154 wide × 330 tall (2 slots × 161 + gap).
- Hand: between power column and target panel; auto-shrinks when crowded.
- Target panel: 312 × 330 (bottom-right).
- Fleet indicator + Trash docked inside ship panel bottom-left / right.

---

## Inputs

| Key      | Action                                              |
|----------|----------------------------------------------------|
| W        | Thrust along facing                                 |
| A / D    | Rotate left / right                                 |
| Shift    | Afterburner power                                   |
| Q        | Shields Up power                                    |
| Tab      | Cycle target (enemies, or all if ` toggled)         |
| `        | Toggle whether Tab includes allies + stations       |
| 1-9, 0   | Activate hand card by slot (1=slot1 … 0=slot10)     |
| Click    | Click enemy / fighter / station to select; click bg to clear |

`e.repeat` is ignored on keydown so holding a key doesn't double-fire.

---

## VFX

- **Thrust trails** — single Graphics layer drawn each frame. Per-entity
  size/color via `drawFlame`.
  - Player normal: subtle blue twin trail (28 px, width 7)
  - Player afterburner: orange twin trail (70 px, width 12)
  - Bug: single small orange (16 px)
  - Queen: twin orange (42 px)
  - Fighter: small blue twin (14 px)
- **Wind-up flash** — bug sprite tints red during spray windup, queen
  during summon windup.
- **Hover range circle** — when hovering a card in hand, a translucent
  circle (radius = card range) draws around the ship with arc-edge lines.

---

## Asset paths

All assets under `public/assets/`. Reference via `asset('Foo.png')` from
`src/asset.ts` — prefixes Vite's `BASE_URL`. Hardcoded `/assets/...`
strings break under the `/ccgSpace/` base.

CSS background-images on processed stylesheets in `src/` do NOT get rebased
by Vite. Where needed, set the background-image inline via JSX (see
`MainScreen.tsx`).

Current assets:
- `Outrider.png` (player + fighter sprite, 134×74)
- `Bug.png` (90×50), `BugQueen.png` (222×148)
- `SpaceStation.png` (139×143)
- `SpaceField01.png` (1456×816, world background, scaled 2.5×)
- `MainScreenBG.png` (title background)
- Cards: `LaserCannon.png`, `PulseBlaster.png`, `MagmaCannon.png`,
  `ShipPlating.png`, `RepairBots.png`, `FighterPilot.png` (896×1344 each)
- Powers: `ShieldsUp.png`, `AfterBurner.png`

---

## Deployment

GitHub Pages via `.github/workflows/deploy.yml`:
- Triggers on push to `main` (or manual `workflow_dispatch`).
- Steps: checkout → setup-node 20 → `npm ci` → `npm run build` →
  `actions/upload-pages-artifact` (dist/) → `actions/deploy-pages`.
- Repo Settings → Pages → Source: **GitHub Actions** (not branch-based).
- Live URL: `https://ericprieur.github.io/ccgSpace/`.

`vite.config.ts` has `base: '/ccgSpace/'` matching the repo path.

---

## Known limits / next steps

- Bug aggro is "nearest weighted threat" (player ×1.0, fighter ×0.7),
  picked fresh each frame. Bugs can thrash between targets if multiple
  are equidistant. Promote to "sticky with damage handoff" when density
  warrants.
- Repair Bots is the only deck-recovery card. Magma's cost 2 quickly
  drains hand without it.
- No multi-combat / progression yet — single combat, BACK returns to
  main and replaying re-runs init.
- Pixi can't HMR cleanly on `GameScene.ts` changes — refresh the tab.
- React StrictMode is on; init/cleanup races are guarded via the
  `disposed` flag in GameScene.

---

## Adding new content quickly

### A new card

1. Add a `WeaponDef` entry to `WEAPONS` in `src/game/cards.ts`. Set
   `projectile` for weapons, `block` for defense, `summonsFighter`,
   `repairAmount`, `drawOnPlay`, `trashOnPlay` as needed.
2. Drop the art PNG into `public/assets/` and reference via
   `asset('FooBar.png')`.
3. If it's part of the starter deck, append to `STARTER_DECK_DEFS` in
   `playerDeckStore.ts`. Or add via the in-game debug picker.

### A new enemy

1. Extend `EnemyKind` in `enemiesStore.ts`; add tuning constants.
2. Add a `spawnX(...)` action that builds the Enemy with kind-specific
   stats.
3. Branch in the AI section of `tick`.
4. Load the texture in `GameScene.init` and add a kind switch in
   `syncEnemySprites` (texture + scale).
5. Add to KIND_LABEL/KIND_ART in `TargetPanel.tsx`.
6. Add to the `ENEMY_OPTIONS` debug picker in `CombatDemo.tsx`.

### A new power

1. Add a `PowerDef` to `POWERS` in `src/game/powers.ts`.
2. Add state fields in `shipStore` (active flag, cooldown, optional
   duration).
3. Wire validation + activation in `combat.tryPlayPower` / `firePower` /
   `canPlayPower`.
4. Render via `<PowerCard powerId="…" slot={N} />` in `CombatDemo`.
