import { useFightersStore } from '../game/fightersStore';
import './FleetIndicator.css';

/**
 * Small badge in the bottom-left of the ship panel showing the number of
 * active fighters in the player's fleet.
 */
export function FleetIndicator() {
  const count = useFightersStore((s) => s.fighters.length);

  return (
    <div
      className={`fleet ${count > 0 ? 'fleet--active' : 'fleet--empty'}`}
      title="Active fighters in your fleet"
    >
      <svg className="fleet__icon" viewBox="0 0 24 24" aria-hidden="true">
        {/* Simple fighter silhouette pointing right */}
        <path
          d="M3 12 L8 8 L18 11 L22 12 L18 13 L8 16 Z M9 6 L13 6 L11 12 Z M9 18 L13 18 L11 12 Z"
          fill="currentColor"
          opacity="0.95"
        />
      </svg>
      <div className="fleet__count">{count}</div>
    </div>
  );
}
