import { useEffect, useRef, useState } from 'react';
import { GameScene } from '../game/GameScene';
import { useShipStore, ENERGY_MAX } from '../game/shipStore';
import { usePlayerDeckStore } from '../game/playerDeckStore';
import { useEnemiesStore } from '../game/enemiesStore';
import { useUiStore } from '../game/uiStore';
import { WEAPONS } from '../game/cards';
import { asset } from '../asset';
import { TargetPanel } from './TargetPanel';
import { Hand } from './Hand';
import { TrashPile } from './TrashPile';
import { FleetIndicator } from './FleetIndicator';
import { PowerCard } from './PowerCard';
import { PlayToaster } from './PlayToaster';
import './CombatDemo.css';

// Debug pickers' options.
const ENEMY_OPTIONS: { kind: 'bug' | 'queen'; label: string }[] = [
  { kind: 'bug', label: 'Bug' },
  { kind: 'queen', label: 'Bug Queen' },
];

type BarProps = {
  label: string;
  value: number;
  max: number;
  color: string;
  format?: (v: number, m: number) => string;
};

function StatBar({ label, value, max, color, format }: BarProps) {
  const pct = Math.max(0, Math.min(1, value / max));
  const text = format ? format(value, max) : `${value.toFixed(1)} / ${max}`;
  return (
    <div className="stat-bar">
      <div className="stat-bar__label">{label}</div>
      <div className="stat-bar__track">
        <div
          className="stat-bar__fill"
          style={{ width: `${pct * 100}%`, background: color }}
        />
      </div>
      <div className="stat-bar__value">{text}</div>
    </div>
  );
}

type Props = {
  onExit: () => void;
};

export function CombatDemo({ onExit }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [enemyKind, setEnemyKind] = useState<'bug' | 'queen'>('bug');
  const [cardDefId, setCardDefId] = useState<string>(() => Object.keys(WEAPONS)[0] ?? '');
  const tabIncludesAllies = useUiStore((s) => s.tabIncludesAllies);

  const energy = useShipStore((s) => s.energy);
  const shields = useShipStore((s) => s.shields);
  const shieldsMax = useShipStore((s) => s.shieldsMax);
  // shieldsMax === 0 means the shield system is OFFLINE (never powered).
  // Otherwise broken when current is zero.
  const shieldsOffline = shieldsMax === 0;
  const shieldsBroken = !shieldsOffline && shields <= 0;
  // HP = deck cards remaining (everything except trash). Energy max fixed.
  const drawPile = usePlayerDeckStore((s) => s.drawPile);
  const hand = usePlayerDeckStore((s) => s.hand);
  const playArea = usePlayerDeckStore((s) => s.playArea);
  const masterDeck = usePlayerDeckStore((s) => s.masterDeck);
  const hp = drawPile.length + hand.length + playArea.length;
  const hpMax = masterDeck.length;
  const energyMax = ENERGY_MAX;

  useEffect(() => {
    const host = hostRef.current!;
    const scene = new GameScene();

    scene.init(host).catch((err: unknown) => {
      const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
      console.error('GameScene init failed:', err);
      setError(msg);
    });

    return () => {
      scene.destroy();
    };
  }, []);

  return (
    <div className="combat">
      <div ref={hostRef} className="combat__stage" />
      <div className="combat__hud">
        <div className="combat__hud-left">
          <button className="combat__back" onClick={onExit}>
            BACK
          </button>

          {/* Enemy picker (debug) */}
          <div className="combat__picker">
            <select
              className="combat__select combat__select--enemy"
              value={enemyKind}
              onChange={(e) => setEnemyKind(e.target.value as 'bug' | 'queen')}
            >
              {ENEMY_OPTIONS.map((opt) => (
                <option key={opt.kind} value={opt.kind}>{opt.label}</option>
              ))}
            </select>
            <button
              className="combat__hud-btn"
              onClick={() => {
                const ship = useShipStore.getState();
                const angle = Math.random() * Math.PI * 2;
                const dist = enemyKind === 'queen' ? 700 + Math.random() * 200 : 500 + Math.random() * 200;
                const x = ship.x + Math.cos(angle) * dist;
                const y = ship.y + Math.sin(angle) * dist;
                if (enemyKind === 'queen') useEnemiesStore.getState().spawnQueen(x, y);
                else useEnemiesStore.getState().spawnBug(x, y);
              }}
            >
              SPAWN
            </button>
          </div>

          {/* Card picker (debug) */}
          <div className="combat__picker">
            <select
              className="combat__select combat__select--card"
              value={cardDefId}
              onChange={(e) => setCardDefId(e.target.value)}
            >
              {Object.values(WEAPONS).map((def) => (
                <option key={def.defId} value={def.defId}>{def.name}</option>
              ))}
            </select>
            <button
              className="combat__hud-btn combat__hud-btn--card"
              onClick={() => {
                if (cardDefId) usePlayerDeckStore.getState().addCardToHand(cardDefId);
              }}
            >
              + CARD
            </button>
          </div>
        </div>
        <div className="combat__hint">
          <span className={`combat__tab-badge ${tabIncludesAllies ? 'combat__tab-badge--all' : ''}`}>
            TAB: {tabIncludesAllies ? 'ALL' : 'ENEMIES'}
          </span>
          W thrust · A/D rotate · Tab cycle (` toggles) · Shift afterburner · Q shields · 1-9/0 cards
        </div>
      </div>

      <div className="ship-panel">
        <div className="ship-panel__label">OUTRIDER</div>
        <div className="ship-panel__art">
          <img src={asset('Outrider.png')} alt="Outrider" />
        </div>
        <div className="ship-panel__stats">
          <StatBar
            label="ENG"
            value={energy}
            max={energyMax}
            color="linear-gradient(90deg, #f7c948 0%, #ffd766 100%)"
          />
          <StatBar
            label="SHD"
            value={shields}
            // When OFFLINE the bar would divide by 0 — pin max to 1 just for
            // the visual track; the label below handles the readout.
            max={shieldsOffline ? 1 : shieldsMax}
            color="linear-gradient(90deg, #4a90e2 0%, #6cb4ff 100%)"
            format={
              shieldsOffline
                ? () => 'OFFLINE'
                : shieldsBroken
                  ? () => 'BREAK'
                  : undefined
            }
          />
          <StatBar
            label="HP"
            value={hp}
            max={hpMax}
            color="linear-gradient(90deg, #d23b3b 0%, #ff6363 100%)"
            format={(v, m) => `${Math.round(v)} / ${m}`}
          />
        </div>
        <FleetIndicator />
        <TrashPile />
      </div>

      <PowerCard powerId="shields_up" slot={0} />
      <PowerCard powerId="afterburner" slot={1} />
      <Hand />
      <PlayToaster />
      <TargetPanel />

      {hpMax > 0 && hp === 0 && (
        <div className="game-over">
          <div className="game-over__title">SHIP DESTROYED</div>
          <div className="game-over__subtitle">
            Your deck has been wiped — every card lost to the void.
          </div>
          <button className="game-over__button" onClick={onExit}>
            RETURN TO MAIN
          </button>
        </div>
      )}

      {error && <pre className="combat__error">{error}</pre>}
    </div>
  );
}
