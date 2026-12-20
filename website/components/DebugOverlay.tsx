"use client";

// Debug landmark overlay canvas (pose skeleton, hands, palms).

export function DebugOverlay({
  canvasRef,
}: {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
}) {
  return <canvas ref={canvasRef} className="ar-debug-canvas" aria-hidden />;
}
