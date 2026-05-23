import {
  Application,
  Assets,
  Sprite,
  Container,
  Ticker,
  Graphics,
  FederatedPointerEvent,
  Texture,
} from 'pixi.js';
import { useShipStore, syncEnergyToHand } from './shipStore';
import { useEnemiesStore } from './enemiesStore';
import { usePlayerDeckStore, STARTING_HAND_SIZE } from './playerDeckStore';
import { useWorldFx } from './worldFxStore';
import { useProjectilesStore } from './projectilesStore';
import { usePendingPlayStore } from './pendingPlayStore';
import { tryPlayPower, handleHandCardActivation, cycleTargetUnified } from './combat';
import { useUiStore } from './uiStore';
import { useFightersStore } from './fightersStore';
import { useStationsStore } from './stationsStore';
import { asset } from '../asset';

// Base movement — Afterburner power multiplies all three by 1.3.
const SHIP_ACCEL = 266; // px / second² (thrust)        — was 380, -30%
const SHIP_MAX_SPEED = 378; // px / second (terminal)  — was 540, -30%
const SHIP_DRAG = 0.05; // fraction of velocity lost per second (very slow decay)
const SHIP_ROT_SPEED = 3.2; // radians / second
const AFTERBURNER_MULT = 1.3; // applied to accel, max speed, turn speed while active
const SHIP_SCALE = 0.84; // 1.2 × 0.7 (30% smaller)

// Pixi rotation 0 = facing +X (right). If the sprite art naturally
// points UP, set this to -Math.PI / 2. If it points LEFT, Math.PI.
const SHIP_ART_ROTATION_OFFSET = 0;

const WORLD_SCALE = 2.5; // background zoom — makes the world larger than viewport
const CAMERA_EDGE_MARGIN = 0.25; // camera follows once ship crosses this fraction of the edge

// Bug rendered size: Outrider on-screen is ~134 × 0.84 = 112 px. We want
// Bug at roughly half that, and Bug.png source is 90 px wide → scale ≈ 0.62.
const BUG_SCALE = 0.62;
// BugQueen.png is 222 wide; 0.9× ≈ 200 px on-screen — clearly a boss.
const QUEEN_SCALE = 0.9;
const ENEMY_ART_ROTATION_OFFSET = 0; // both bug and queen art face +X

// Fighter ally uses the Outrider sprite at 2/5 the player ship size.
const FIGHTER_SCALE = SHIP_SCALE * (2 / 5);

type Keys = {
  w: boolean;
  a: boolean;
  s: boolean;
  d: boolean;
};

/**
 * Real-time space combat scene. Owns the Pixi Application, the background,
 * the player ship, enemies, the camera, and the input + tick loop.
 *
 * Coordinate spaces:
 *   • World coords: ship/enemy x/y live here. Origin = top-left of bg.
 *   • Screen coords: derived as worldX + world.x (world container offset).
 *   • Camera = -world.x / -world.y (top-left of viewport in world coords).
 */
export class GameScene {
  readonly app = new Application();
  private bg: Sprite | null = null;
  private ship: Sprite | null = null;
  private bugTex: Texture | null = null;
  private queenTex: Texture | null = null;
  private stationTex: Texture | null = null;
  private world = new Container();
  private targetRing: Graphics | null = null;
  private shipShield: Graphics | null = null;
  private shipHpBar: Graphics | null = null;
  private enemyShields: Graphics | null = null;
  private enemyHpBars: Graphics | null = null;
  private rangePreview: Graphics | null = null;
  private projectiles: Graphics | null = null;
  private afterburnerFx: Graphics | null = null;
  private fighterShields: Graphics | null = null;
  private fighterHpBars: Graphics | null = null;
  private shipTex: Texture | null = null; // reused for fighters
  private enemySprites = new Map<string, Sprite>();
  private fighterSprites = new Map<string, Sprite>();
  private stationSprites = new Map<string, Sprite>();

  // Render layers (z-ordering).
  private static readonly Z = {
    bg: 0,
    rangePreview: 2,
    targetRing: 5,
    station: 8,        // neutral structures, behind enemies
    enemyShield: 10,
    enemy: 15,
    enemyHpBar: 20,
    fighterShield: 22,
    fighter: 23,
    fighterHpBar: 24,
    shipShield: 25,
    afterburnerFx: 28,
    ship: 30,
    shipHpBar: 35,
    projectile: 40,
  } as const;
  private worldW = 0;
  private worldH = 0;
  private keys: Keys = { w: false, a: false, s: false, d: false };
  private vx = 0;
  private vy = 0;
  private disposed = false;
  private ready = false;
  private onKeyDown = (e: KeyboardEvent) => this.handleKeyDown(e);
  private onKeyUp = (e: KeyboardEvent) => this.handleKeyUp(e);
  private onResize = () => this.resize();
  private tickFn = (t: Ticker) => this.update(t);

  async init(host: HTMLElement) {
    await this.app.init({
      resizeTo: host,
      background: '#05080f',
      antialias: true,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
    });

    if (this.disposed) {
      this.app.destroy(true, { children: true, texture: false });
      return;
    }

    host.appendChild(this.app.canvas);
    this.world.sortableChildren = true;
    this.app.stage.addChild(this.world);

    const [bgTex, shipTex, bugTex, queenTex, stationTex] = await Promise.all([
      Assets.load(asset('SpaceField01.png')),
      Assets.load(asset('Outrider.png')),
      Assets.load(asset('Bug.png')),
      Assets.load(asset('BugQueen.png')),
      Assets.load(asset('SpaceStation.png')),
    ]);

    if (this.disposed) return;

    // Fresh combat = fresh stats, deck, enemies, fighters, stations.
    useShipStore.getState().reset();
    useEnemiesStore.getState().clearAll();
    useFightersStore.getState().clearAll();
    useStationsStore.getState().clearAll();
    usePlayerDeckStore.getState().resetDeck();
    usePlayerDeckStore.getState().drawCards(STARTING_HAND_SIZE);
    usePendingPlayStore.getState().cancel();
    // Combat begins with energy = current hand size.
    syncEnergyToHand();

    this.bg = new Sprite(bgTex);
    this.bg.scale.set(WORLD_SCALE);
    this.bg.position.set(0, 0);
    this.bg.eventMode = 'static';
    this.bg.zIndex = GameScene.Z.bg;
    this.bg.on('pointerdown', () => {
      useEnemiesStore.getState().setTarget(null);
      useFightersStore.getState().selectFighter(null);
      useStationsStore.getState().selectStation(null);
    });
    this.world.addChild(this.bg);

    this.worldW = bgTex.width * WORLD_SCALE;
    this.worldH = bgTex.height * WORLD_SCALE;

    // Target ring (drawn under entities).
    this.targetRing = new Graphics();
    this.targetRing.visible = false;
    this.targetRing.zIndex = GameScene.Z.targetRing;
    this.world.addChild(this.targetRing);

    this.bugTex = bugTex;
    this.queenTex = queenTex;
    this.stationTex = stationTex;
    this.shipTex = shipTex; // reused for fighter sprites
    // Spawn one Bug some distance from center so it can patrol toward you.
    useEnemiesStore.getState().spawnBug(this.worldW / 2 + 480, this.worldH / 2 - 200);

    // Spawn one Space Station upper-left of the world centre — a fixed
    // landmark the player can fly to and tab-select for info.
    useStationsStore.getState().spawnSpaceStation(
      this.worldW / 2 - 700,
      this.worldH / 2 - 400,
    );

    // Range preview circle — drawn just above the background.
    this.rangePreview = new Graphics();
    this.rangePreview.zIndex = GameScene.Z.rangePreview;
    this.rangePreview.visible = false;
    this.world.addChild(this.rangePreview);

    // Enemy shield rings — below enemy sprites.
    this.enemyShields = new Graphics();
    this.enemyShields.zIndex = GameScene.Z.enemyShield;
    this.world.addChild(this.enemyShields);

    // Enemy HP bars — above enemy sprites, below ship.
    this.enemyHpBars = new Graphics();
    this.enemyHpBars.zIndex = GameScene.Z.enemyHpBar;
    this.world.addChild(this.enemyHpBars);

    // Fighter shield rings + HP bars.
    this.fighterShields = new Graphics();
    this.fighterShields.zIndex = GameScene.Z.fighterShield;
    this.world.addChild(this.fighterShields);
    this.fighterHpBars = new Graphics();
    this.fighterHpBars.zIndex = GameScene.Z.fighterHpBar;
    this.world.addChild(this.fighterHpBars);

    // Player shield rings — drawn below the ship, above enemies.
    this.shipShield = new Graphics();
    this.shipShield.zIndex = GameScene.Z.shipShield;
    this.world.addChild(this.shipShield);

    // Afterburner exhaust trails — sit just below the ship sprite.
    this.afterburnerFx = new Graphics();
    this.afterburnerFx.zIndex = GameScene.Z.afterburnerFx;
    this.afterburnerFx.visible = false;
    this.world.addChild(this.afterburnerFx);

    this.ship = new Sprite(shipTex);
    this.ship.anchor.set(0.5);
    this.ship.scale.set(SHIP_SCALE);
    this.ship.rotation = -Math.PI / 2 + SHIP_ART_ROTATION_OFFSET; // start facing up
    this.ship.position.set(this.worldW / 2, this.worldH / 2);
    this.ship.zIndex = GameScene.Z.ship;
    this.world.addChild(this.ship);

    // Player HP bar — top layer in the world.
    this.shipHpBar = new Graphics();
    this.shipHpBar.zIndex = GameScene.Z.shipHpBar;
    this.shipHpBar.visible = false;
    this.world.addChild(this.shipHpBar);

    // Projectile layer — drawn above everything.
    this.projectiles = new Graphics();
    this.projectiles.zIndex = GameScene.Z.projectile;
    this.world.addChild(this.projectiles);
    useProjectilesStore.getState().clear();

    this.resize();
    this.ready = true;

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('resize', this.onResize);

    this.app.ticker.add(this.tickFn);
  }

  destroy() {
    if (this.disposed) return;
    this.disposed = true;

    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('resize', this.onResize);

    if (this.ready) {
      this.app.ticker.remove(this.tickFn);
      if (this.app.canvas?.parentNode) {
        this.app.canvas.parentNode.removeChild(this.app.canvas);
      }
      this.app.destroy(true, { children: true, texture: false });
    }
  }

  private handleKeyDown(e: KeyboardEvent) {
    if (e.repeat) return;

    if (e.key === 'Tab') {
      e.preventDefault();
      cycleTargetUnified();
      return;
    }

    // Backtick toggles whether Tab also cycles fighters + stations.
    if (e.key === '`') {
      e.preventDefault();
      useUiStore.getState().toggleTabIncludesAllies();
      return;
    }

    // Power shortcuts.
    if (e.key === 'Shift') {
      e.preventDefault();
      tryPlayPower('afterburner');
      return;
    }
    const k = e.key.toLowerCase();
    if (k === 'q') {
      e.preventDefault();
      tryPlayPower('shields_up');
      return;
    }

    // Hand-card hotkeys: 1..9 = slots 1..9, 0 = slot 10.
    if (e.key >= '0' && e.key <= '9') {
      e.preventDefault();
      const slot = e.key === '0' ? 10 : parseInt(e.key, 10);
      const slotMap = usePlayerDeckStore.getState().slotMap;
      const uid = Object.keys(slotMap).find((u) => slotMap[u] === slot);
      if (uid) handleHandCardActivation(uid);
      return;
    }

    if (k === 'w' || k === 'a' || k === 's' || k === 'd') {
      this.keys[k] = true;
      e.preventDefault();
    }
  }

  private handleKeyUp(e: KeyboardEvent) {
    const k = e.key.toLowerCase();
    if (k === 'w' || k === 'a' || k === 's' || k === 'd') {
      this.keys[k] = false;
      e.preventDefault();
    }
  }

  private resize() {
    this.updateCamera();
  }

  private update(ticker: Ticker) {
    if (!this.ship) return;
    const dt = ticker.deltaMS / 1000;

    // Regen ship stats.
    useShipStore.getState().tick(dt);

    // Afterburner buffs all three movement stats while active.
    const mult = useShipStore.getState().afterburnerActive ? AFTERBURNER_MULT : 1;
    const accel = SHIP_ACCEL * mult;
    const maxSpeed = SHIP_MAX_SPEED * mult;
    const rotSpeed = SHIP_ROT_SPEED * mult;

    // A/D rotate (independent of momentum — ship can pivot while drifting).
    if (this.keys.a) this.ship.rotation -= rotSpeed * dt;
    if (this.keys.d) this.ship.rotation += rotSpeed * dt;

    // W applies thrust along the ship's current facing.
    if (this.keys.w) {
      const facing = this.ship.rotation - SHIP_ART_ROTATION_OFFSET;
      this.vx += Math.cos(facing) * accel * dt;
      this.vy += Math.sin(facing) * accel * dt;
    }

    // Very gentle drag so the ship eventually coasts to rest.
    const decay = Math.max(0, 1 - SHIP_DRAG * dt);
    this.vx *= decay;
    this.vy *= decay;

    // Cap speed.
    const speed = Math.hypot(this.vx, this.vy);
    if (speed > maxSpeed) {
      const k = maxSpeed / speed;
      this.vx *= k;
      this.vy *= k;
    }

    // Integrate position (world coords).
    this.ship.x += this.vx * dt;
    this.ship.y += this.vy * dt;

    // Wall collision against world bounds; zero velocity component into the wall.
    const halfW = (this.ship.texture.width * SHIP_SCALE) / 2;
    const halfH = (this.ship.texture.height * SHIP_SCALE) / 2;
    if (this.ship.x < halfW) { this.ship.x = halfW; if (this.vx < 0) this.vx = 0; }
    if (this.ship.x > this.worldW - halfW) { this.ship.x = this.worldW - halfW; if (this.vx > 0) this.vx = 0; }
    if (this.ship.y < halfH) { this.ship.y = halfH; if (this.vy < 0) this.vy = 0; }
    if (this.ship.y > this.worldH - halfH) { this.ship.y = this.worldH - halfH; if (this.vy > 0) this.vy = 0; }

    // Mirror ship pose to the store so React panels can read it.
    useShipStore.getState().setPose(this.ship.x, this.ship.y, this.ship.rotation);

    // Tick enemy AI, then sync sprites.
    useEnemiesStore.getState().tick(
      dt,
      { x: this.ship.x, y: this.ship.y },
      this.worldW,
      this.worldH,
    );

    // Tick fighters BEFORE projectiles so their movement is up-to-date for
    // collision checks against enemy projectiles.
    useFightersStore.getState().tick(
      dt,
      { x: this.ship.x, y: this.ship.y, rotation: this.ship.rotation },
      this.worldW,
      this.worldH,
    );

    // Tick projectiles AFTER enemies + fighters move so positions are fresh.
    useProjectilesStore.getState().tick(dt, this.worldW, this.worldH);

    this.syncStationSprites();
    this.syncEnemySprites();
    this.syncFighterSprites();
    this.updateTargetRing();
    this.drawShipShield();
    this.drawShipHpBar();
    this.drawEnemyShields();
    this.drawEnemyHpBars();
    this.drawFighterShields();
    this.drawFighterHpBars();
    this.drawRangePreview();
    this.drawProjectiles();
    this.drawAfterburnerFx();

    this.updateCamera();
  }

  private syncEnemySprites() {
    if (!this.bugTex) return;
    const enemies = useEnemiesStore.getState().enemies;
    const seen = new Set<string>();

    for (const e of enemies) {
      seen.add(e.id);
      let sprite = this.enemySprites.get(e.id);
      if (!sprite) {
        const tex = e.kind === 'queen' ? this.queenTex! : this.bugTex;
        const scale = e.kind === 'queen' ? QUEEN_SCALE : BUG_SCALE;
        sprite = new Sprite(tex);
        sprite.anchor.set(0.5);
        sprite.scale.set(scale);
        sprite.eventMode = 'static';
        sprite.cursor = 'crosshair';
        sprite.zIndex = GameScene.Z.enemy;
        const id = e.id;
        sprite.on('pointerdown', (ev: FederatedPointerEvent) => {
          ev.stopPropagation();
          useEnemiesStore.getState().setTarget(id);
        });
        this.world.addChild(sprite);
        this.enemySprites.set(e.id, sprite);
      }
      sprite.x = e.x;
      sprite.y = e.y;
      sprite.rotation = e.rotation - ENEMY_ART_ROTATION_OFFSET;

      // Wind-up flash: bug = spray, queen = summon. Same red ramp.
      const windup = e.kind === 'queen' ? e.summonWindup : e.sprayWindup;
      const total = e.kind === 'queen' ? 1.5 : 1.0; // matches BUG_SPRAY_WINDUP / QUEEN_SUMMON_WINDUP
      if (windup > 0) {
        const t = 1 - windup / total; // 0 → 1 over the wind-up
        const r = 1;
        const g = 1 - 0.55 * t;
        const b = 1 - 0.55 * t;
        sprite.tint = (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255);
      } else {
        sprite.tint = 0xffffff;
      }
    }

    // Remove sprites for dead/missing enemies.
    for (const [id, sprite] of this.enemySprites) {
      if (!seen.has(id)) {
        sprite.destroy();
        this.enemySprites.delete(id);
      }
    }
  }

  private updateTargetRing() {
    if (!this.targetRing) return;

    // Enemy target takes precedence; fall back to fighter / station selection.
    const { targetId, enemies } = useEnemiesStore.getState();
    const { selectedFighterId, fighters } = useFightersStore.getState();
    const { selectedStationId, stations } = useStationsStore.getState();

    let cx = 0;
    let cy = 0;
    let radius = 0;
    let color = 0xffd54a; // gold for enemies
    let found = false;

    if (targetId) {
      const t = enemies.find((e) => e.id === targetId);
      if (t && this.bugTex && this.queenTex) {
        const tex = t.kind === 'queen' ? this.queenTex : this.bugTex;
        const scale = t.kind === 'queen' ? QUEEN_SCALE : BUG_SCALE;
        radius = Math.max(tex.width, tex.height) * scale * 0.6;
        cx = t.x; cy = t.y;
        color = 0xffd54a;
        found = true;
      }
    } else if (selectedFighterId) {
      const f = fighters.find((x) => x.id === selectedFighterId);
      if (f && this.shipTex) {
        radius = Math.max(this.shipTex.width, this.shipTex.height) * FIGHTER_SCALE * 0.75;
        cx = f.x; cy = f.y;
        color = 0x9bff5a; // green for allies
        found = true;
      }
    } else if (selectedStationId) {
      const st = stations.find((x) => x.id === selectedStationId);
      if (st && this.stationTex) {
        radius = Math.max(this.stationTex.width, this.stationTex.height) * 1.4 * 0.65;
        cx = st.x; cy = st.y;
        color = 0xb8d8ff; // pale blue for neutral structures
        found = true;
      }
    }

    if (!found) {
      this.targetRing.visible = false;
      return;
    }

    this.targetRing.clear();
    this.targetRing
      .circle(0, 0, radius)
      .stroke({ color, width: 2, alpha: 0.95 });
    const r = radius;
    const tickLen = 6;
    this.targetRing
      .moveTo(-r, -r + tickLen).lineTo(-r, -r).lineTo(-r + tickLen, -r)
      .moveTo(r - tickLen, -r).lineTo(r, -r).lineTo(r, -r + tickLen)
      .moveTo(-r, r - tickLen).lineTo(-r, r).lineTo(-r + tickLen, r)
      .moveTo(r - tickLen, r).lineTo(r, r).lineTo(r, r - tickLen)
      .stroke({ color, width: 2, alpha: 0.95 });
    this.targetRing.position.set(cx, cy);
    this.targetRing.visible = true;
  }

  /**
   * Concentric shield rings around the ship. One ring per shield point;
   * fractional shields fade the outermost ring's alpha so regen reads visually.
   */
  private drawShipShield() {
    if (!this.shipShield || !this.ship) return;
    const { shields, shieldsMax } = useShipStore.getState();
    this.shipShield.clear();
    if (shields <= 0) {
      this.shipShield.visible = false;
      return;
    }
    this.shipShield.visible = true;
    this.shipShield.position.set(this.ship.x, this.ship.y);

    const baseRadius = 38; // just outside the ship sprite
    const ringGap = 6;
    for (let i = 1; i <= shieldsMax; i++) {
      const fill = Math.max(0, Math.min(1, shields - (i - 1)));
      if (fill <= 0) break;
      const r = baseRadius + (i - 1) * ringGap;
      this.shipShield
        .circle(0, 0, r)
        .stroke({ color: 0x6cb4ff, width: 1.5, alpha: 0.6 * fill });
    }
  }

  /**
   * Small world-space HP bar above the ship, hidden when HP is full.
   * HP = deck cards remaining (drawPile + hand).
   */
  private drawShipHpBar() {
    if (!this.shipHpBar || !this.ship) return;
    const deck = usePlayerDeckStore.getState();
    const hp = deck.totalRemaining();
    const hpMax = deck.masterDeck.length;
    this.shipHpBar.clear();
    if (hpMax === 0 || hp >= hpMax) {
      this.shipHpBar.visible = false;
      return;
    }
    this.shipHpBar.visible = true;

    const barW = 80;
    const barH = 5;
    const offsetY = -50; // above the ship sprite
    const x = this.ship.x - barW / 2;
    const y = this.ship.y + offsetY;
    const pct = Math.max(0, Math.min(1, hp / hpMax));

    this.shipHpBar
      .rect(x - 1, y - 1, barW + 2, barH + 2)
      .fill({ color: 0x000000, alpha: 0.55 })
      .stroke({ color: 0x000000, alpha: 0.8, width: 1 })
      .rect(x, y, barW * pct, barH)
      .fill({ color: 0xff5e5e });
  }

  /**
   * Thrust trails — drawn for every actively-thrusting entity, scaled by
   * kind. Player gets a subtle blue trail when thrusting, an orange
   * afterburner flame when boosting. Enemies get a small orange flame.
   */
  private drawAfterburnerFx() {
    if (!this.afterburnerFx) return;
    this.afterburnerFx.clear();
    this.afterburnerFx.visible = true;

    // Player ship.
    if (this.ship) {
      const ab = useShipStore.getState().afterburnerActive;
      const thrusting = this.keys.w;
      const facing = this.ship.rotation - SHIP_ART_ROTATION_OFFSET;
      if (ab) {
        // Big twin orange flame.
        this.drawFlame(this.ship.x, this.ship.y, facing, {
          engineOffset: 16,
          engineBack: 20,
          flameLen: 70,
          width: 12,
          twin: true,
          outerColor: 0xff7a3a,
          innerColor: 0xffd66a,
          coreSize: 4,
        });
      } else if (thrusting) {
        // Subtle blue twin trail when normal-thrusting.
        this.drawFlame(this.ship.x, this.ship.y, facing, {
          engineOffset: 14,
          engineBack: 18,
          flameLen: 28,
          width: 7,
          twin: true,
          outerColor: 0x4a90e2,
          innerColor: 0xbfe1ff,
          coreSize: 2.5,
          alphaScale: 0.7,
        });
      }
    }

    // Allied fighters — small blue trail (same as normal player thrust).
    const fighters = useFightersStore.getState().fighters;
    for (const f of fighters) {
      if (!f.thrusting) continue;
      this.drawFlame(f.x, f.y, f.rotation, {
        engineOffset: 4,
        engineBack: 8,
        flameLen: 14,
        width: 4,
        twin: true,
        outerColor: 0x4a90e2,
        innerColor: 0xbfe1ff,
        coreSize: 1.5,
        alphaScale: 0.7,
      });
    }

    // Enemies.
    const enemies = useEnemiesStore.getState().enemies;
    for (const e of enemies) {
      if (!e.thrusting) continue;
      const facing = e.rotation; // enemy art faces +X (offset 0)
      if (e.kind === 'queen') {
        this.drawFlame(e.x, e.y, facing, {
          engineOffset: 22,
          engineBack: 28,
          flameLen: 42,
          width: 9,
          twin: true,
          outerColor: 0xff7a3a,
          innerColor: 0xffd66a,
          coreSize: 3,
          alphaScale: 0.9,
        });
      } else {
        // bug — single small flame
        this.drawFlame(e.x, e.y, facing, {
          engineOffset: 0,
          engineBack: 12,
          flameLen: 16,
          width: 5,
          twin: false,
          outerColor: 0xff7a3a,
          innerColor: 0xffd66a,
          coreSize: 1.8,
          alphaScale: 0.8,
        });
      }
    }
  }

  /** Helper — draws one (or twin) tapered flame behind a point facing `angle`. */
  private drawFlame(
    x: number,
    y: number,
    facing: number,
    opts: {
      engineOffset: number;
      engineBack: number;
      flameLen: number;
      width: number;
      twin: boolean;
      outerColor: number;
      innerColor: number;
      coreSize: number;
      alphaScale?: number;
    },
  ) {
    const g = this.afterburnerFx!;
    const backX = -Math.cos(facing);
    const backY = -Math.sin(facing);
    const perpX = -Math.sin(facing);
    const perpY = Math.cos(facing);
    const flicker = 0.75 + Math.random() * 0.25;
    const flameLen = opts.flameLen * flicker;
    const alphaScale = opts.alphaScale ?? 1;
    const sides = opts.twin ? [-1, 1] : [0];

    for (const side of sides) {
      const ex = x + backX * opts.engineBack + perpX * side * opts.engineOffset;
      const ey = y + backY * opts.engineBack + perpY * side * opts.engineOffset;
      const tx = ex + backX * flameLen;
      const ty = ey + backY * flameLen;

      // Outer flame.
      const w = opts.width;
      g.moveTo(ex + perpX * w * 0.5, ey + perpY * w * 0.5)
        .lineTo(tx, ty)
        .lineTo(ex - perpX * w * 0.5, ey - perpY * w * 0.5)
        .closePath()
        .fill({ color: opts.outerColor, alpha: 0.45 * alphaScale });

      // Inner brighter flame.
      const innerLen = flameLen * 0.65;
      const itx = ex + backX * innerLen;
      const ity = ey + backY * innerLen;
      const iw = w * 0.5;
      g.moveTo(ex + perpX * iw * 0.5, ey + perpY * iw * 0.5)
        .lineTo(itx, ity)
        .lineTo(ex - perpX * iw * 0.5, ey - perpY * iw * 0.5)
        .closePath()
        .fill({ color: opts.innerColor, alpha: 0.85 * alphaScale });

      // Hot core spark.
      g.circle(ex, ey, opts.coreSize)
        .fill({ color: 0xffffff, alpha: 0.95 * alphaScale });
    }
  }

  /**
   * Per-frame projectile drawing. Reads the entire projectile list and
   * dispatches by visual kind: laser beam, pulse energy ball, magma slug,
   * acid cone.
   */
  private drawProjectiles() {
    if (!this.projectiles) return;
    const g = this.projectiles;
    g.clear();
    const list = useProjectilesStore.getState().list;
    for (const p of list) {
      const tNorm = Math.max(0, Math.min(1, p.age / p.lifetime));
      if (p.visual === 'laser') {
        // Beam from origin to end. Fades quickly.
        const alpha = 1 - tNorm;
        if (p.endX === undefined || p.endY === undefined) continue;
        // Outer halo
        g.moveTo(p.x, p.y)
          .lineTo(p.endX, p.endY)
          .stroke({ color: 0x9fd5ff, width: 8, alpha: 0.18 * alpha });
        // Mid glow
        g.moveTo(p.x, p.y)
          .lineTo(p.endX, p.endY)
          .stroke({ color: 0x6cb4ff, width: 4, alpha: 0.55 * alpha });
        // Core
        g.moveTo(p.x, p.y)
          .lineTo(p.endX, p.endY)
          .stroke({ color: 0xeaf6ff, width: 1.6, alpha });
        // End sparkle
        g.circle(p.endX, p.endY, 5)
          .fill({ color: 0xeaf6ff, alpha: 0.85 * alpha });
      } else if (p.visual === 'pulse') {
        // Energy ball + faint trail.
        const r = p.radius;
        // Trail
        const tx = p.x - p.vx * 0.05;
        const ty = p.y - p.vy * 0.05;
        g.circle(tx, ty, r * 0.7).fill({ color: 0xb56cff, alpha: 0.2 });
        // Halo
        g.circle(p.x, p.y, r + 4).fill({ color: 0xb56cff, alpha: 0.25 });
        // Core
        g.circle(p.x, p.y, r).fill({ color: 0xe6cfff, alpha: 0.95 });
        g.circle(p.x, p.y, r * 0.5).fill({ color: 0xffffff, alpha: 0.9 });
      } else if (p.visual === 'magma') {
        // Slow molten slug — flickering size.
        const flicker = 0.85 + Math.sin(p.age * 22) * 0.15;
        const r = p.radius * flicker;
        g.circle(p.x, p.y, r + 5).fill({ color: 0xff7a3a, alpha: 0.25 });
        g.circle(p.x, p.y, r).fill({ color: 0xff7a3a, alpha: 0.9 });
        g.circle(p.x, p.y, r * 0.55).fill({ color: 0xffd66a, alpha: 0.95 });
        g.circle(p.x, p.y, r * 0.25).fill({ color: 0xffffff, alpha: 0.8 });
      } else if (p.visual === 'acid') {
        // Triangle cone fanning out from origin.
        const halfAngle = p.coneHalfAngle ?? Math.PI / 6;
        const len = p.radius;
        const a1 = p.rotation - halfAngle;
        const a2 = p.rotation + halfAngle;
        const ax = p.x + Math.cos(a1) * len;
        const ay = p.y + Math.sin(a1) * len;
        const bx = p.x + Math.cos(a2) * len;
        const by = p.y + Math.sin(a2) * len;
        const alpha = 1 - tNorm;
        // Filled cone
        g.moveTo(p.x, p.y)
          .lineTo(ax, ay)
          .lineTo(bx, by)
          .closePath()
          .fill({ color: 0x9bff5a, alpha: 0.28 * alpha });
        // Edge outline
        g.moveTo(p.x, p.y)
          .lineTo(ax, ay)
          .lineTo(bx, by)
          .closePath()
          .stroke({ color: 0xc8ff7a, width: 1.5, alpha: 0.7 * alpha });
        // Bright source
        g.circle(p.x, p.y, 5).fill({ color: 0xeaff9b, alpha: 0.9 * alpha });
      }
    }
  }

  /**
   * Translucent range circle around the player ship, fed by useWorldFx.
   * Shown while the player hovers a card in hand.
   */
  private drawRangePreview() {
    if (!this.rangePreview || !this.ship) return;
    const rp = useWorldFx.getState().rangePreview;
    if (!rp) {
      this.rangePreview.visible = false;
      return;
    }
    this.rangePreview.visible = true;
    this.rangePreview.clear();

    // Dim range circle (reference).
    this.rangePreview
      .circle(this.ship.x, this.ship.y, rp.radius)
      .fill({ color: rp.color, alpha: 0.05 })
      .stroke({ color: rp.color, width: 1.5, alpha: 0.45 });

    // Firing arc — bright wedge fill + two edge lines from ship through the
    // range circle. arcHalf is in radians; π would be 'no constraint'.
    if (rp.arcHalf > 0 && rp.arcHalf < Math.PI) {
      const facing = this.ship.rotation;
      const a1 = facing - rp.arcHalf;
      const a2 = facing + rp.arcHalf;
      const ex1 = this.ship.x + Math.cos(a1) * rp.radius;
      const ey1 = this.ship.y + Math.sin(a1) * rp.radius;
      const ex2 = this.ship.x + Math.cos(a2) * rp.radius;
      const ey2 = this.ship.y + Math.sin(a2) * rp.radius;
      // Edges
      this.rangePreview
        .moveTo(this.ship.x, this.ship.y)
        .lineTo(ex1, ey1)
        .moveTo(this.ship.x, this.ship.y)
        .lineTo(ex2, ey2)
        .stroke({ color: rp.color, width: 1.5, alpha: 0.85 });
    }
  }

  /**
   * Shared shield rings for all enemies — one ring per shield point;
   * fractional shields fade the outermost ring.
   */
  private drawEnemyShields() {
    if (!this.enemyShields) return;
    this.enemyShields.clear();
    const enemies = useEnemiesStore.getState().enemies;
    const baseRadius = 22;
    const ringGap = 5;
    for (const e of enemies) {
      if (e.shields <= 0) continue;
      for (let i = 1; i <= e.shieldsMax; i++) {
        const fill = Math.max(0, Math.min(1, e.shields - (i - 1)));
        if (fill <= 0) break;
        const r = baseRadius + (i - 1) * ringGap;
        this.enemyShields
          .circle(e.x, e.y, r)
          .stroke({ color: 0x6cb4ff, width: 1.25, alpha: 0.6 * fill });
      }
    }
  }

  /**
   * Sync station sprites. Stations are stationary, clickable for info.
   */
  private syncStationSprites() {
    if (!this.stationTex) return;
    const stations = useStationsStore.getState().stations;
    const seen = new Set<string>();
    for (const st of stations) {
      seen.add(st.id);
      let sprite = this.stationSprites.get(st.id);
      if (!sprite) {
        sprite = new Sprite(this.stationTex);
        sprite.anchor.set(0.5);
        sprite.scale.set(1.4); // 139×1.4 ≈ 195 px — sizeable landmark
        sprite.eventMode = 'static';
        sprite.cursor = 'pointer';
        sprite.zIndex = GameScene.Z.station;
        const id = st.id;
        sprite.on('pointerdown', (ev: FederatedPointerEvent) => {
          ev.stopPropagation();
          useStationsStore.getState().selectStation(id);
        });
        this.world.addChild(sprite);
        this.stationSprites.set(st.id, sprite);
      }
      sprite.x = st.x;
      sprite.y = st.y;
    }
    for (const [id, sprite] of this.stationSprites) {
      if (!seen.has(id)) {
        sprite.destroy();
        this.stationSprites.delete(id);
      }
    }
  }

  /**
   * Sync per-fighter sprites. Fighters reuse the Outrider art at 1/3 size
   * and are slightly tinted so they read as allied.
   */
  private syncFighterSprites() {
    if (!this.shipTex) return;
    const fighters = useFightersStore.getState().fighters;
    const seen = new Set<string>();
    for (const f of fighters) {
      seen.add(f.id);
      let sprite = this.fighterSprites.get(f.id);
      if (!sprite) {
        sprite = new Sprite(this.shipTex);
        sprite.anchor.set(0.5);
        sprite.scale.set(FIGHTER_SCALE);
        sprite.tint = 0xc8ffe0;
        sprite.zIndex = GameScene.Z.fighter;
        sprite.eventMode = 'static';
        sprite.cursor = 'pointer';
        const id = f.id;
        sprite.on('pointerdown', (ev: FederatedPointerEvent) => {
          ev.stopPropagation();
          useFightersStore.getState().selectFighter(id);
        });
        this.world.addChild(sprite);
        this.fighterSprites.set(f.id, sprite);
      }
      sprite.x = f.x;
      sprite.y = f.y;
      sprite.rotation = f.rotation - SHIP_ART_ROTATION_OFFSET;
    }
    for (const [id, sprite] of this.fighterSprites) {
      if (!seen.has(id)) {
        sprite.destroy();
        this.fighterSprites.delete(id);
      }
    }
  }

  private drawFighterShields() {
    if (!this.fighterShields) return;
    this.fighterShields.clear();
    const fighters = useFightersStore.getState().fighters;
    for (const f of fighters) {
      if (f.shields <= 0) continue;
      const baseRadius = 18;
      const ringGap = 4;
      for (let i = 1; i <= f.shieldsMax; i++) {
        const fill = Math.max(0, Math.min(1, f.shields - (i - 1)));
        if (fill <= 0) break;
        const r = baseRadius + (i - 1) * ringGap;
        this.fighterShields
          .circle(f.x, f.y, r)
          .stroke({ color: 0x9bff5a, width: 1, alpha: 0.55 * fill });
      }
    }
  }

  private drawFighterHpBars() {
    if (!this.fighterHpBars) return;
    this.fighterHpBars.clear();
    const fighters = useFightersStore.getState().fighters;
    const barW = 30;
    const barH = 3;
    const offsetY = -22;
    for (const f of fighters) {
      if (f.hp >= f.hpMax) continue;
      const x = f.x - barW / 2;
      const y = f.y + offsetY;
      const pct = Math.max(0, Math.min(1, f.hp / f.hpMax));
      this.fighterHpBars
        .rect(x - 1, y - 1, barW + 2, barH + 2)
        .fill({ color: 0x000000, alpha: 0.55 })
        .stroke({ color: 0x000000, alpha: 0.8, width: 1 })
        .rect(x, y, barW * pct, barH)
        .fill({ color: 0xff5e5e });
    }
  }

  /**
   * Shared HP bars for all enemies, hidden when full.
   */
  private drawEnemyHpBars() {
    if (!this.enemyHpBars) return;
    this.enemyHpBars.clear();
    const enemies = useEnemiesStore.getState().enemies;
    for (const e of enemies) {
      if (e.hp >= e.hpMax) continue;
      const isQueen = e.kind === 'queen';
      const barW = isQueen ? 110 : 44;
      const barH = isQueen ? 7 : 4;
      const offsetY = isQueen ? -70 : -28;
      const x = e.x - barW / 2;
      const y = e.y + offsetY;
      const pct = Math.max(0, Math.min(1, e.hp / e.hpMax));
      this.enemyHpBars
        .rect(x - 1, y - 1, barW + 2, barH + 2)
        .fill({ color: 0x000000, alpha: 0.55 })
        .stroke({ color: 0x000000, alpha: 0.8, width: 1 })
        .rect(x, y, barW * pct, barH)
        .fill({ color: 0xff5e5e });
    }
  }

  /**
   * Edge-margin camera: ship can move freely within the central deadzone
   * (the inner 50% of the screen). Once it crosses into the outer 25%
   * margin, the camera scrolls to keep it on the deadzone boundary.
   */
  private updateCamera() {
    if (!this.ship) return;
    const vpW = this.app.screen.width;
    const vpH = this.app.screen.height;
    const marginX = vpW * CAMERA_EDGE_MARGIN;
    const marginY = vpH * CAMERA_EDGE_MARGIN;

    if (this.worldW <= vpW) {
      this.world.x = (vpW - this.worldW) / 2;
    } else {
      let camX = -this.world.x;
      const shipScreenX = this.ship.x - camX;
      if (shipScreenX < marginX) camX = this.ship.x - marginX;
      else if (shipScreenX > vpW - marginX) camX = this.ship.x - (vpW - marginX);
      const maxCamX = this.worldW - vpW;
      if (camX < 0) camX = 0;
      else if (camX > maxCamX) camX = maxCamX;
      this.world.x = -camX;
    }

    if (this.worldH <= vpH) {
      this.world.y = (vpH - this.worldH) / 2;
    } else {
      let camY = -this.world.y;
      const shipScreenY = this.ship.y - camY;
      if (shipScreenY < marginY) camY = this.ship.y - marginY;
      else if (shipScreenY > vpH - marginY) camY = this.ship.y - (vpH - marginY);
      const maxCamY = this.worldH - vpH;
      if (camY < 0) camY = 0;
      else if (camY > maxCamY) camY = maxCamY;
      this.world.y = -camY;
    }
  }
}
