import { useEnemiesStore } from '../game/enemiesStore';
import { useShipStore } from '../game/shipStore';
import { useFightersStore } from '../game/fightersStore';
import { useStationsStore } from '../game/stationsStore';
import { asset } from '../asset';

type StatBarProps = {
  label: string;
  value: number;
  max: number;
  color: string;
  format?: (v: number, m: number) => string;
  /** When true, shrinks the bar track so a long value label (e.g.
   *  "INVULNERABLE") has room without overflowing. */
  wideValue?: boolean;
};

function StatBar({ label, value, max, color, format, wideValue }: StatBarProps) {
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const text = format ? format(value, max) : `${value.toFixed(1)} / ${max}`;
  return (
    <div className={`stat-bar ${wideValue ? 'stat-bar--wide-value' : ''}`}>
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

const KIND_LABEL: Record<string, string> = {
  bug: 'BUG',
  queen: 'BUG QUEEN',
  fighter: 'FIGHTER',
  space_station: 'SPACE STATION',
};

const KIND_ART: Record<string, string> = {
  bug: asset('Bug.png'),
  queen: asset('BugQueen.png'),
  fighter: asset('Outrider.png'),
  space_station: asset('SpaceStation.png'),
};

type DisplayTarget = {
  side: 'enemy' | 'ally' | 'neutral';
  kind: string;
  x: number;
  y: number;
  hp: number;
  hpMax: number;
  shields: number;
  shieldsMax: number;
  energy: number;
  energyMax: number;
  sprayWindup?: number;
  summonWindup?: number;
  invulnerable?: boolean;
};

export function TargetPanel() {
  const targetId = useEnemiesStore((s) => s.targetId);
  const enemies = useEnemiesStore((s) => s.enemies);
  const selectedFighterId = useFightersStore((s) => s.selectedFighterId);
  const fighters = useFightersStore((s) => s.fighters);
  const selectedStationId = useStationsStore((s) => s.selectedStationId);
  const stations = useStationsStore((s) => s.stations);
  const shipX = useShipStore((s) => s.x);
  const shipY = useShipStore((s) => s.y);

  // Resolve the displayed target. Priority: enemy → fighter → station.
  let target: DisplayTarget | undefined;
  if (targetId) {
    const e = enemies.find((x) => x.id === targetId);
    if (e) target = { side: 'enemy', ...e };
  } else if (selectedFighterId) {
    const f = fighters.find((x) => x.id === selectedFighterId);
    if (f) target = { side: 'ally', kind: 'fighter', ...f };
  } else if (selectedStationId) {
    const st = stations.find((x) => x.id === selectedStationId);
    if (st) {
      target = {
        side: 'neutral',
        kind: st.kind,
        x: st.x,
        y: st.y,
        hp: st.hp,
        hpMax: st.hpMax,
        shields: 0,
        shieldsMax: 0,
        energy: 0,
        energyMax: 0,
        invulnerable: true,
      };
    }
  }

  let bearingDeg = 0;
  let distance = 0;
  if (target) {
    const dx = target.x - shipX;
    const dy = target.y - shipY;
    distance = Math.hypot(dx, dy);
    bearingDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  }

  const activeCls = target
    ? target.side === 'ally'
      ? 'target-panel--ally'
      : target.side === 'neutral'
        ? 'target-panel--neutral'
        : 'target-panel--active'
    : 'target-panel--empty';

  return (
    <div className={`target-panel ${activeCls}`}>
      <div className="target-panel__label">{target ? KIND_LABEL[target.kind] : 'NO TARGET'}</div>

      <div className="target-panel__art">
        {target ? (
          <>
            <img src={KIND_ART[target.kind]} alt={KIND_LABEL[target.kind]} />

            {/* Targeting reticle overlay — mirrors the in-world ring. */}
            <svg
              className={[
                'target-panel__reticle',
                target.side === 'ally' ? 'target-panel__reticle--ally' : '',
                target.side === 'neutral' ? 'target-panel__reticle--neutral' : '',
              ].join(' ')}
              viewBox="0 0 100 100"
              preserveAspectRatio="xMidYMid meet"
            >
              <circle className="target-panel__reticle-ring" cx="50" cy="50" r="42" />
              <path
                className="target-panel__reticle-brackets"
                d="M8 18 L8 8 L18 8 M82 8 L92 8 L92 18 M8 82 L8 92 L18 92 M82 92 L92 92 L92 82"
              />
              <g
                className="target-panel__reticle-notch"
                transform={`rotate(${bearingDeg} 50 50)`}
              >
                <polygon points="96,50 84,44 84,56" />
              </g>
            </svg>

            <div className="target-panel__dist">
              <span className="target-panel__dist-value">{Math.round(distance)}</span>
            </div>
          </>
        ) : (
          <div className="target-panel__placeholder">CLICK · TAB</div>
        )}
      </div>

      {target ? (
        <div className="target-panel__stats">
          {target.energyMax > 0 && (
            <StatBar
              label="ENG"
              value={target.energy}
              max={target.energyMax}
              color="linear-gradient(90deg, #f7c948 0%, #ffd766 100%)"
            />
          )}
          {target.shieldsMax > 0 && (
            <StatBar
              label="SHD"
              value={target.shields}
              max={target.shieldsMax}
              color="linear-gradient(90deg, #4a90e2 0%, #6cb4ff 100%)"
            />
          )}
          {target.invulnerable ? (
            <div className="target-panel__invulnerable">INVULNERABLE</div>
          ) : (
            <StatBar
              label="HP"
              value={target.hp}
              max={target.hpMax}
              color="linear-gradient(90deg, #d23b3b 0%, #ff6363 100%)"
              format={(v, m) => `${Math.round(v)} / ${m}`}
            />
          )}
          {target.sprayWindup !== undefined && target.sprayWindup > 0 && (
            <div className="target-panel__intent">
              <div className="target-panel__intent-label">SPRAY</div>
              <div className="target-panel__intent-bar">
                <div
                  className="target-panel__intent-fill"
                  style={{ width: `${(1 - target.sprayWindup) * 100}%` }}
                />
              </div>
            </div>
          )}
          {target.summonWindup !== undefined && target.summonWindup > 0 && (
            <div className="target-panel__intent">
              <div className="target-panel__intent-label">SUMMON</div>
              <div className="target-panel__intent-bar">
                <div
                  className="target-panel__intent-fill"
                  style={{ width: `${(1 - target.summonWindup / 1.5) * 100}%` }}
                />
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="target-panel__hint">Click an enemy or press Tab</div>
      )}
    </div>
  );
}
