import { usePendingPlayStore } from '../game/pendingPlayStore';
import { WEAPONS } from '../game/cards';
import { POWERS } from '../game/powers';
import { cancelPending } from '../game/combat';
import './PlayToaster.css';

export function PlayToaster() {
  const pending = usePendingPlayStore((s) => s.pending);
  if (!pending) return null;

  const remaining = Math.max(0, pending.needed - pending.picked.length);
  let name = '';
  let accent = '#ffd54a';
  if (pending.source.kind === 'card') {
    const def = WEAPONS[pending.source.defId];
    name = def?.name ?? 'Card';
    accent = def?.accent ?? accent;
  } else {
    const def = POWERS[pending.source.powerId];
    name = def?.name ?? 'Power';
    accent = def?.accent ?? accent;
  }

  const cardWord = remaining === 1 ? 'card' : 'cards';

  return (
    <div className="play-toaster" style={{ ['--toaster-accent' as string]: accent }}>
      <div className="play-toaster__title">
        Playing <span className="play-toaster__name">{name}</span>
      </div>
      <div className="play-toaster__instruction">
        Click {remaining} {cardWord} in hand to recharge
      </div>
      <button className="play-toaster__cancel" onClick={() => cancelPending()}>
        CANCEL
      </button>
    </div>
  );
}
