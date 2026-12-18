import { useEffect, useRef } from 'react';
import type { GameController } from '../game/controller';

/**
 * Hosts the WebGL canvas. Remounted (via key) on quality change or context-restore so every GPU
 * resource is rebuilt from scratch and the previous renderer is fully disposed.
 */
export function GameCanvas({ controller }: { controller: GameController }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    return controller.attachCanvas(canvas, container);
  }, [controller]);
  return (
    <div ref={containerRef} className="absolute inset-0">
      <canvas ref={canvasRef} className="h-full w-full" tabIndex={0} aria-label="PULSE // RELAY 3D playfield" />
    </div>
  );
}
