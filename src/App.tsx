import { useState } from 'react';
import { MainScreen } from './screens/MainScreen';
import { CombatDemo } from './screens/CombatDemo';

export type Screen = 'main' | 'combat';

export function App() {
  const [screen, setScreen] = useState<Screen>('main');

  if (screen === 'combat') {
    return <CombatDemo onExit={() => setScreen('main')} />;
  }
  return <MainScreen onStartDemo={() => setScreen('combat')} />;
}
