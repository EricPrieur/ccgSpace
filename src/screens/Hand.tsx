import { useState, useEffect } from 'react';
import { defOf, RANGE_PX } from '../game/cards';
import type { Card as CardData } from '../game/cards';
import { usePlayerDeckStore } from '../game/playerDeckStore';
import { useShipStore } from '../game/shipStore';
import { useEnemiesStore } from '../game/enemiesStore';
import { handleHandCardActivation } from '../game/combat';
import { usePendingPlayStore } from '../game/pendingPlayStore';
import { useWorldFx } from '../game/worldFxStore';
import './Hand.css';

// Sizes — small for hand, full for hover preview. Bumped 1.5× from the
// initial pass. 5:7 aspect ratio, mirroring ccgQuest's 157×214 convention.
const SMALL_W = 165;
const SMALL_H = 231;
const FULL_W = 330;
const FULL_H = 462;

// Hand-spacing knobs (mirrors ccgQuest's shrink-when-crowded logic).
const IDEAL_GAP = 8;
const MIN_VISIBLE = 80;

type CardViewProps = {
  card: CardData;
  size: 'small' | 'full';
};

function CardView({ card, size }: CardViewProps) {
  const def = defOf(card);
  const dims = size === 'small'
    ? { width: SMALL_W, height: SMALL_H }
    : { width: FULL_W, height: FULL_H };

  return (
    <div
      className={`card card--${size}`}
      style={{
        ...dims,
        // CSS custom prop drives the accent color across the frame.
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

      <div className="card__footer">
        <div className="card__range">
          {def.projectile
            ? def.range.toUpperCase()
            : def.summonsFighter
              ? 'SQUADRON'
              : def.block
                ? 'DEFENSE'
                : 'UTILITY'}
        </div>
        <div className="card__damage">
          {def.damage > 0 ? (
            <>{def.damage} DMG{def.drawOnPlay > 0 ? ', Draw' : ''}</>
          ) : def.block ? (
            <>BLOCK {def.block}</>
          ) : def.repairAmount ? (
            <>REPAIR {def.repairAmount}</>
          ) : def.summonsFighter ? (
            <>LAUNCH</>
          ) : def.drawOnPlay > 0 ? (
            <>DRAW {def.drawOnPlay}</>
          ) : null}
        </div>
      </div>

      {size === 'full' && (
        <div className="card__body">
          {def.projectile && (
            <div className="card__body-row">
              <span className="card__body-key">Range</span>
              <span className="card__body-val">
                {def.range.toUpperCase()} · {RANGE_PX[def.range]}u · ±{Math.round((def.projectile.arcHalf * 180) / Math.PI)}°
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
      )}
    </div>
  );
}

export function Hand() {
  const hand = usePlayerDeckStore((s) => s.hand);
  const slotMap = usePlayerDeckStore((s) => s.slotMap);
  const energy = useShipStore((s) => s.energy);
  const shipX = useShipStore((s) => s.x);
  const shipY = useShipStore((s) => s.y);
  const targetId = useEnemiesStore((s) => s.targetId);
  const enemies = useEnemiesStore((s) => s.enemies);
  const setRangePreview = useWorldFx((s) => s.setRangePreview);
  const pending = usePendingPlayStore((s) => s.pending);

  const [hoveredUid, setHoveredUid] = useState<string | null>(null);
  const hovered = hoveredUid ? hand.find((c) => c.uid === hoveredUid) ?? null : null;

  // Publish range preview to the world while hovering a card; clear on unmount.
  // Utility cards (no projectile) have no range — skip the overlay.
  useEffect(() => {
    if (!hovered) {
      setRangePreview(null);
      return;
    }
    const def = defOf(hovered);
    if (!def.projectile) {
      setRangePreview(null);
      return;
    }
    setRangePreview({
      radius: RANGE_PX[def.range],
      color: parseInt(def.accent.replace('#', ''), 16),
      arcHalf: def.projectile.arcHalf,
    });
    return () => setRangePreview(null);
  }, [hovered, setRangePreview]);

  // Resolve play-state per card. Hard blocks: NO ENG / LOW HAND.
  // OUT OF RANGE is a non-blocking *warning* now.
  const target = targetId ? enemies.find((e) => e.id === targetId) : undefined;
  const distToTarget = target ? Math.hypot(target.x - shipX, target.y - shipY) : Infinity;

  function playabilityFor(card: CardData): {
    blocked: boolean;
    block?: string;
    warn?: string;
  } {
    const def = defOf(card);
    if (energy < def.cost) return { blocked: true, block: 'NO ENG' };
    if (hand.length < def.cost) return { blocked: true, block: 'LOW HAND' };
    // Only weapons (with a projectile) care about target range.
    if (def.projectile && target && distToTarget > RANGE_PX[def.range]) {
      return { blocked: false, warn: 'OUT OF RANGE' };
    }
    return { blocked: false };
  }

  // Identify pending state per card.
  function pendingStateFor(uid: string): 'source' | 'picked' | 'pickable' | null {
    if (!pending) return null;
    if (pending.source.kind === 'card' && pending.source.uid === uid) return 'source';
    if (pending.picked.includes(uid)) return 'picked';
    return 'pickable';
  }

  function onCardClick(card: CardData) {
    handleHandCardActivation(card.uid);
  }

  return (
    <div className="hand">
      <div className="hand__cards">
        {hand.map((card) => {
          const p = playabilityFor(card);
          const ps = pendingStateFor(card.uid);
          const isHovered = hoveredUid === card.uid;
          const slot = slotMap[card.uid] ?? 0;
          const hotkey = slot >= 1 && slot <= 9 ? String(slot) : slot === 10 ? '0' : '';
          const classes = [
            'hand__slot',
            isHovered ? 'hand__slot--hovered' : '',
            p.blocked && !ps ? 'hand__slot--unplayable' : 'hand__slot--playable',
            ps === 'source' ? 'hand__slot--source' : '',
            ps === 'picked' ? 'hand__slot--picked' : '',
            ps === 'pickable' ? 'hand__slot--pickable' : '',
          ].join(' ');

          return (
            <div
              key={card.uid}
              className={classes}
              onMouseEnter={() => setHoveredUid(card.uid)}
              onMouseLeave={() => setHoveredUid((u) => (u === card.uid ? null : u))}
              onClick={() => onCardClick(card)}
              style={{
                flex: `0 1 ${SMALL_W}px`,
                minWidth: MIN_VISIBLE,
                marginRight: IDEAL_GAP,
              }}
            >
              <CardView card={card} size="small" />
              {hotkey && <div className="hand__slot-num">{hotkey}</div>}
              {/* Show one indicator: pending-state takes precedence, then block, then warn. */}
              {ps === 'source' && <div className="hand__slot-badge hand__slot-badge--source">PLAYING</div>}
              {ps === 'picked' && <div className="hand__slot-badge hand__slot-badge--picked">RECHARGE</div>}
              {!ps && p.block && <div className="hand__slot-reason">{p.block}</div>}
              {!ps && !p.block && p.warn && <div className="hand__slot-warn">{p.warn}</div>}
            </div>
          );
        })}
      </div>

      {/* Suppress the full-size preview while a target is locked OR while
          we're mid-pending — the target panel / range circle / toaster carry
          the info, and the preview would cover the action area. */}
      {hovered && !targetId && !pending && (
        <div className="hand__preview-wrap">
          <CardView card={hovered} size="full" />
        </div>
      )}
    </div>
  );
}
