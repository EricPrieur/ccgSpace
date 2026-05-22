import { useState } from 'react';
import { POWERS, type PowerDef } from '../game/powers';
import { useShipStore } from '../game/shipStore';
import { usePlayerDeckStore } from '../game/playerDeckStore';
import { tryPlayPower, cancelPending } from '../game/combat';
import { usePendingPlayStore } from '../game/pendingPlayStore';
import './PowerCard.css';

type Props = {
  powerId: string;
  /** Vertical slot — 0 = bottom-most, 1 = above it, etc. */
  slot: number;
};

export function PowerCard({ powerId, slot }: Props) {
  const def = POWERS[powerId];
  const energy = useShipStore((s) => s.energy);
  const shields = useShipStore((s) => s.shields);
  const shieldsUpCd = useShipStore((s) => s.shieldsUpCooldown);
  const afterburnerActive = useShipStore((s) => s.afterburnerActive);
  const afterburnerDuration = useShipStore((s) => s.afterburnerDuration);
  const afterburnerCooldown = useShipStore((s) => s.afterburnerCooldown);
  const handSize = usePlayerDeckStore((s) => s.hand.length);
  const pending = usePendingPlayStore((s) => s.pending);
  const [hover, setHover] = useState(false);

  const isPendingSource =
    !!pending && pending.source.kind === 'power' && pending.source.powerId === powerId;

  // Dispatch state per power.
  let cooldown = 0;
  let isActive = false; // for time-limited buffs
  let activeDurationRemaining = 0;
  let reason: string | null = null;

  if (powerId === 'shields_up') {
    cooldown = shieldsUpCd;
    if (shields > 0) reason = 'SHIELDS OK';
    else if (cooldown > 0) reason = null; // cooldown overlay communicates this
    else if (energy < def.cost) reason = 'NO ENG';
    else if (handSize < def.cost) reason = 'NO HAND';
  } else if (powerId === 'afterburner') {
    cooldown = afterburnerCooldown;
    isActive = afterburnerActive;
    activeDurationRemaining = afterburnerDuration;
    if (isActive) reason = null; // active overlay communicates this
    else if (cooldown > 0) reason = null; // cooldown overlay
    else if (energy < def.cost) reason = 'NO ENG';
    else if (handSize < def.cost) reason = 'NO HAND';
  }

  const onCooldown = cooldown > 0;
  // Active state takes precedence over cooldown for the visual overlay.
  const showActive = isActive;
  const showCooldown = onCooldown && !showActive;
  const playable = reason === null && !onCooldown && !isActive && !isPendingSource;

  const cooldownPct = onCooldown ? Math.min(1, cooldown / def.cooldown) : 0;
  const activePct =
    isActive && def.duration ? Math.max(0, Math.min(1, activeDurationRemaining / def.duration)) : 0;

  return (
    <div
      className="power-slot"
      style={{ bottom: `calc(1rem + ${slot * (161 + 8)}px)` }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div
        className={[
          'power-card',
          playable ? 'power-card--playable' : 'power-card--unplayable',
          isPendingSource ? 'power-card--source' : '',
        ].join(' ')}
        style={{ ['--card-accent' as string]: def.accent }}
        onClick={() => {
          if (isPendingSource) {
            cancelPending();
            return;
          }
          if (!playable) return;
          tryPlayPower(powerId);
        }}
      >
        <div className="power-card__header">
          <div className="power-card__name">{def.name}</div>
          <div className="power-card__cost">{def.cost}</div>
        </div>

        <div className="power-card__art">
          <img src={def.art} alt={def.name} draggable={false} />
        </div>

        <div className="power-card__footer">
          <span className="power-card__cd">CD {def.cooldown}s</span>
        </div>

        {/* Active overlay (afterburner-style buffs): green-tinted veil, top-down fill. */}
        {showActive && def.duration && (
          <div className="power-card__active">
            <div
              className="power-card__active-fill"
              style={{ height: `${activePct * 100}%` }}
            />
            <div className="power-card__active-text">
              {activeDurationRemaining.toFixed(1)}s
            </div>
          </div>
        )}

        {/* Cooldown overlay — drains as cd → 0. */}
        {showCooldown && (
          <div className="power-card__cooldown">
            <div
              className="power-card__cooldown-fill"
              style={{ height: `${cooldownPct * 100}%` }}
            />
            <div className="power-card__cooldown-text">
              {cooldown.toFixed(1)}s
            </div>
          </div>
        )}

        {reason && !onCooldown && !isActive && (
          <div className="power-card__reason">{reason}</div>
        )}
      </div>

      {hover && (
        <div className="power-slot__preview">
          <PowerFullView def={def} />
        </div>
      )}
    </div>
  );
}

function PowerFullView({ def }: { def: PowerDef }) {
  return (
    <div
      className="card card--full"
      style={{ width: 330, height: 462, ['--card-accent' as string]: def.accent }}
    >
      <div className="card__header">
        <div className="card__name">{def.name}</div>
        <div className="card__cost">{def.cost}</div>
      </div>
      <div className="card__art">
        <img src={def.art} alt={def.name} draggable={false} />
      </div>
      <div className="card__body">
        <div className="card__body-row">
          <span className="card__body-key">Cooldown</span>
          <span className="card__body-val">{def.cooldown}s</span>
        </div>
        {def.duration !== undefined && (
          <div className="card__body-row">
            <span className="card__body-key">Duration</span>
            <span className="card__body-val">{def.duration}s</span>
          </div>
        )}
        <div className="card__desc">{def.description}</div>
      </div>
    </div>
  );
}
