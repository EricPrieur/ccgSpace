import { asset } from '../asset';
import './MainScreen.css';

type Props = {
  onStartDemo: () => void;
};

export function MainScreen({ onStartDemo }: Props) {
  return (
    <div className="main-screen">
      <div
        className="main-screen__bg"
        style={{ backgroundImage: `url(${asset('MainScreenBG.png')})` }}
      />
      <div className="main-screen__vignette" />

      <div className="main-screen__content">
        <h1 className="main-screen__title">CCG SPACE</h1>
        <p className="main-screen__subtitle">A real-time card battler in deep space</p>

        <button className="main-screen__cta" onClick={onStartDemo}>
          <span className="main-screen__cta-label">Start Demo</span>
        </button>

        <p className="main-screen__footnote">v0.1 — single-combat prototype</p>
      </div>
    </div>
  );
}
