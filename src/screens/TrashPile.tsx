import { useState } from 'react';
import { usePlayerDeckStore } from '../game/playerDeckStore';
import { defOf } from '../game/cards';
import './TrashPile.css';

export function TrashPile() {
  const discardPile = usePlayerDeckStore((s) => s.discardPile);
  const [hover, setHover] = useState(false);
  const count = discardPile.length;
  const top = count > 0 ? discardPile[count - 1] : null;

  return (
    <div
      className={`trash ${count > 0 ? 'trash--has-cards' : 'trash--empty'}`}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <svg className="trash__icon" viewBox="0 0 24 24" aria-hidden="true">
        {/* Trash can: lid + body + slats */}
        <path
          d="M5 7 H19 L18 20 a1 1 0 0 1 -1 1 H7 a1 1 0 0 1 -1 -1 Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d="M3 6.5 H21 M9 4 H15 a1 1 0 0 1 1 1 V6.5 H8 V5 a1 1 0 0 1 1 -1 Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d="M10 10 V18 M14 10 V18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
          opacity="0.7"
        />
      </svg>
      <div className="trash__count">{count}</div>

      {hover && top && (
        <div className="trash__preview">
          <TrashedCardPreview defId={top.defId} />
        </div>
      )}
    </div>
  );
}

function TrashedCardPreview({ defId }: { defId: string }) {
  // Reuse the same look as the full-size hand preview, slimmed down to
  // the data we already have (cards.ts defOf returns the full def).
  const def = defOf({ uid: '', defId });

  return (
    <div
      className="card card--full"
      style={{
        width: 330,
        height: 462,
        ['--card-accent' as string]: def.accent,
      }}
    >
      <div className="card__header">
        <div className="card__name">{def.name}</div>
        <div className="card__cost">{def.cost}</div>
      </div>
      <div className="card__art">
        <img src={def.art} alt={def.name} draggable={false} />
      </div>
      <div className="card__body">
        {def.projectile && (
          <div className="card__body-row">
            <span className="card__body-key">Range</span>
            <span className="card__body-val">
              {def.range.toUpperCase()} · ±{Math.round((def.projectile.arcHalf * 180) / Math.PI)}°
            </span>
          </div>
        )}
        {def.damage > 0 && (
          <div className="card__body-row">
            <span className="card__body-key">Damage</span>
            <span className="card__body-val">{def.damage}</span>
          </div>
        )}
        {def.projectile?.kind === 'ballistic' && def.projectile.tracking !== undefined && (
          <div className="card__body-row">
            <span className="card__body-key">Tracking</span>
            <span className="card__body-val">
              {Math.round((def.projectile.tracking * 180) / Math.PI)}°/s
            </span>
          </div>
        )}
        {def.block && def.block > 0 && (
          <div className="card__body-row">
            <span className="card__body-key">Block</span>
            <span className="card__body-val">{def.block}</span>
          </div>
        )}
        {def.repairAmount && def.repairAmount > 0 && (
          <div className="card__body-row">
            <span className="card__body-key">Repair</span>
            <span className="card__body-val">{def.repairAmount} card{def.repairAmount > 1 ? 's' : ''}</span>
          </div>
        )}
        {def.trashOnPlay && (
          <div className="card__body-row">
            <span className="card__body-key">Cost</span>
            <span className="card__body-val">Trash</span>
          </div>
        )}
        {def.drawOnPlay > 0 && (
          <div className="card__body-row">
            <span className="card__body-key">Effect</span>
            <span className="card__body-val">Draw {def.drawOnPlay}</span>
          </div>
        )}
        <div className="card__desc">{def.description}</div>
      </div>
    </div>
  );
}
