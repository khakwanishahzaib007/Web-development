import { useEffect, useState } from 'react';
import { GameController, type HudState } from '../game/controller';
import { DraftScreen } from './DraftScreen';
import { EndScreen } from './EndScreen';
import { GameCanvas } from './GameCanvas';
import { Hud } from './Hud';
import { ContextLostOverlay, WebglErrorOverlay } from './Overlays';
import { PauseMenu } from './PauseMenu';
import { TitleScreen } from './TitleScreen';

export default function App() {
  const [controller] = useState(() => new GameController());
  const [hud, setHud] = useState<HudState>(() => controller.hudState());

  useEffect(() => controller.subscribe(setHud), [controller]);
  useEffect(() => {
    // Dev-only handle for automated smoke checks; stripped from production builds.
    if (import.meta.env.DEV) (window as unknown as { __pulse?: GameController }).__pulse = controller;
  }, [controller]);
  useEffect(() => {
    const off = controller.installGlobalListeners();
    controller.start();
    return () => {
      off();
      controller.stop();
    };
  }, [controller]);
  useEffect(() => () => controller.audio.dispose(), [controller]);

  const phase = hud.phase;
  const underlying = phase === 'PAUSED' ? hud.pausedFrom : phase;
  return (
    <div className="relative h-full w-full overflow-hidden bg-void">
      <GameCanvas key={`${hud.quality}:${hud.canvasNonce}`} controller={controller} />
      <div className="scanlines pointer-events-none absolute inset-0 opacity-40 mix-blend-overlay" />
      {(underlying === 'PLAYING' || underlying === 'DRAFT') && <Hud hud={hud} controller={controller} />}
      {phase === 'TITLE' && <TitleScreen hud={hud} controller={controller} />}
      {phase === 'DRAFT' && <DraftScreen hud={hud} controller={controller} />}
      {phase === 'PAUSED' && <PauseMenu hud={hud} controller={controller} />}
      {(phase === 'VICTORY' || phase === 'GAME_OVER') && <EndScreen hud={hud} controller={controller} />}
      {hud.contextLost && <ContextLostOverlay controller={controller} />}
      {hud.webglError && <WebglErrorOverlay message={hud.webglError} />}
      {hud.settings.showFps && (
        <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 text-[10px] tabular-nums text-signal/70">
          {hud.fps} FPS · {hud.quality.toUpperCase()}
        </div>
      )}
    </div>
  );
}
