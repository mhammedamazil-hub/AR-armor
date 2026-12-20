// Suit state machine + per-piece flight choreography.
//
// Every piece flies INDEPENDENTLY: own spawn point, own trajectory, own spin,
// staggered by wave. Detachment releases each piece on its own outward path.

import { flightProgress, clamp01 } from "./easing";
import type { SuitState, Vec3 } from "../tracking/types";

export interface PieceAnim {
  id: string;
  wave: number;
  /** 'in' = fly from spawn to body (assembly); 'out' = fly from body away (detaching) */
  mode: "in" | "out";
  /** local-space offset from the attachment frame at spawn (constant) */
  offset: Vec3;
  /** rotation axis (unit) + total angle (rad) about the piece origin */
  axis: Vec3;
  angle: number;
  start: number;
  duration: number;
}

export interface AssemblySnapshot {
  state: SuitState;
  /** pieceId -> local flight matrix params (null = fully attached, no offset) */
  flights: Map<string, PieceAnim>;
  /** 0..1 overall progress for HUD */
  progress: number;
}

interface WaveTiming {
  delay: number;
  duration: number;
}

/** Cinematic stagger: core lands first, helmet last. */
const WAVE_TIMING: WaveTiming[] = [
  { delay: 0.0, duration: 0.85 }, // 0 pelvis / waist / abdomen
  { delay: 0.3, duration: 0.9 }, // 1 chest / back / reactor
  { delay: 0.65, duration: 0.85 }, // 2 shoulders / upper arms
  { delay: 1.0, duration: 0.8 }, // 3 elbows / forearms
  { delay: 1.3, duration: 0.8 }, // 4 hands / thighs / knees
  { delay: 1.65, duration: 0.85 }, // 5 shins / boots / neck
  { delay: 2.05, duration: 1.0 }, // 6 helmet last
];

export const ASSEMBLY_TOTAL = 3.4; // seconds
export const DETACH_TOTAL = 2.4;

function randDir(seed: number): Vec3 {
  // deterministic-ish per piece: golden angle spiral + jitter
  const a = seed * 2.399963 + 0.7;
  const b = seed * 1.618034 + 1.3;
  const y = Math.sin(b) * 0.85;
  const r = Math.sqrt(Math.max(0.05, 1 - y * y));
  return [Math.cos(a) * r, y, Math.sin(a) * r];
}

export class SuitAnimator {
  state: SuitState = "UNARMOURED";
  private flights = new Map<string, PieceAnim>();
  private stateStart = 0;
  private pendingToggle: "assemble" | "detach" | null = null;
  private onStateChange: (s: SuitState) => void;

  constructor(onStateChange: (s: SuitState) => void) {
    this.onStateChange = onStateChange;
  }

  get progress(): number {
    const total = this.state === "DETACHING" ? DETACH_TOTAL : ASSEMBLY_TOTAL;
    return clamp01((this.now - this.stateStart) / total);
  }

  private now = 0;

  /** Ask for a transition; ignored while an animation is running. */
  requestToggle(kind: "assemble" | "detach") {
    if (this.state === "UNARMOURED" && kind === "assemble") {
      this.pendingToggle = "assemble";
    } else if (this.state === "ARMOURED" && kind === "detach") {
      this.pendingToggle = "detach";
    }
  }

  private setState(s: SuitState) {
    this.state = s;
    this.stateStart = this.now;
    this.onStateChange(s);
  }

  /**
   * Advance the machine.
   * @param pieceIds all armour piece ids
   * @param bodyCenter camera-space body centre (spawn directions radiate from it)
   * @param camRight/camUp camera basis for spawn offsets
   */
  update(
    t: number,
    dt: number,
    pieceIds: string[],
    bodyCenter: Vec3,
    camRight: Vec3,
  ): AssemblySnapshot {
    this.now = t;

    if (this.pendingToggle && this.state === "UNARMOURED") {
      this.pendingToggle = null;
      this.flights.clear();
      const t0 = t;
      for (let i = 0; i < pieceIds.length; i++) {
        const id = pieceIds[i];
        const wave = this.waveOf(id);
        const dir = randDir(i + 1);
        // push the spawn out along the piece's body-relative direction
        const off: Vec3 = [
          dir[0] * (2.6 + (i % 5) * 0.35) + camRight[0] * ((i % 3) - 1) * 0.5,
          dir[1] * (1.6 + (i % 4) * 0.3) + 0.6,
          dir[2] * (2.2 + (i % 6) * 0.3) - 1.4,
        ];
        const axis = randDir(i + 31);
        const wt = WAVE_TIMING[wave] ?? WAVE_TIMING[0];
        this.flights.set(id, {
          id,
          wave,
          mode: "in",
          offset: off,
          axis,
          angle: (i % 2 === 0 ? 1 : -1) * (2.4 + (i % 7) * 0.55),
          start: t0 + wt.delay,
          duration: wt.duration,
        });
      }
      void bodyCenter;
      this.setState("ASSEMBLING");
    } else if (this.pendingToggle && this.state === "ARMOURED") {
      this.pendingToggle = null;
      this.flights.clear();
      const t0 = t;
      for (let i = 0; i < pieceIds.length; i++) {
        const id = pieceIds[i];
        const dir = randDir(i + 7);
        const off: Vec3 = [
          dir[0] * (3.4 + (i % 5) * 0.5),
          dir[1] * (2.4 + (i % 4) * 0.4) + 0.8,
          dir[2] * (3.0 + (i % 6) * 0.4) - 1.6,
        ];
        const wave = 6 - (this.waveOf(id) % 7); // reverse order
        const wt = WAVE_TIMING[wave] ?? WAVE_TIMING[0];
        this.flights.set(id, {
          id,
          wave,
          mode: "out",
          offset: off,
          axis: randDir(i + 77),
          angle: (i % 2 === 0 ? -1 : 1) * (3.0 + (i % 6) * 0.6),
          start: t0 + wt.delay * 0.55,
          duration: wt.duration * 0.8,
        });
      }
      this.setState("DETACHING");
    }

    if (this.state === "ASSEMBLING") {
      let allDone = true;
      for (const f of this.flights.values()) {
        if (t < f.start + f.duration) {
          allDone = false;
          break;
        }
      }
      if (allDone || t - this.stateStart > ASSEMBLY_TOTAL + 0.6) {
        this.flights.clear();
        this.setState("ARMOURED");
      }
    } else if (this.state === "DETACHING") {
      let allDone = true;
      for (const f of this.flights.values()) {
        if (t < f.start + f.duration) {
          allDone = false;
          break;
        }
      }
      if (allDone || t - this.stateStart > DETACH_TOTAL + 0.6) {
        this.flights.clear();
        this.setState("UNARMOURED");
      }
    }

    return { state: this.state, flights: this.flights, progress: this.progress };
  }

  private waveCache = new Map<string, number>();
  setWaveLookup(pieces: { id: string; wave: number }[]) {
    for (const p of pieces) this.waveCache.set(p.id, p.wave);
  }

  private waveOf(id: string): number {
    return this.waveCache.get(id) ?? 0;
  }
}

/**
 * Local flight transform for a piece at time t.
 * Returns null when the piece should render fully attached.
 */
export function flightLocal(
  f: PieceAnim,
  t: number,
): { offset: Vec3; axis: Vec3; angle: number } | null {
  if (f.mode === "out") {
    // detached: attached until start, then flies away
    if (t <= f.start) return null;
    const u = clamp01((t - f.start) / f.duration);
    const { pos, rot } = flightProgress(u);
    return {
      offset: [f.offset[0] * pos, f.offset[1] * pos, f.offset[2] * pos],
      axis: f.axis,
      angle: f.angle * rot,
    };
  }
  // mode 'in': waits at spawn until start, then flies to the body
  if (t <= f.start) {
    return { offset: f.offset, axis: f.axis, angle: f.angle };
  }
  const u = clamp01((t - f.start) / f.duration);
  const { pos, rot } = flightProgress(u);
  const inv = 1 - pos;
  const invRot = 1 - rot;
  if (inv < 1e-4 && invRot < 1e-4) return null;
  return {
    offset: [f.offset[0] * inv, f.offset[1] * inv, f.offset[2] * inv],
    axis: f.axis,
    angle: f.angle * invRot,
  };
}
