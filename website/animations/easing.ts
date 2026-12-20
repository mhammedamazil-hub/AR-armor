// Easing functions for assembly / detachment choreography.

export function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

export function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

export function easeInOutCubic(t: number): number {
  const u = clamp01(t);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

/** Slight overshoot then settle — mechanical "snap into place". */
export function easeOutBack(t: number): number {
  const u = clamp01(t);
  const c1 = 1.20158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
}

export function easeInCubic(t: number): number {
  const u = clamp01(t);
  return u * u * u;
}

/** Piecewise blend: travel with easeOutCubic, orientation with easeInOutCubic. */
export function flightProgress(t: number): {
  pos: number;
  rot: number;
} {
  return { pos: easeOutCubic(t), rot: easeInOutCubic(t) };
}
