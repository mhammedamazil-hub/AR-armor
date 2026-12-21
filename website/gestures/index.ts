// Gesture recognition: fist-hold toggle, open-palm repulsor charge.
// Pure logic — driven each frame by hand landmarks + skeleton joints.
//
// Fist detection uses THREE cues per finger and fuses them, because MediaPipe
// hand z is noisy and a single cue misreads front-on fists:
//   1. 2D tip→wrist vs mcp→wrist length ratio (front-view curl)
//   2. 3D PIP joint angle (side-view curl)
//   3. thumb-across-palm distance
// Scores are smoothed (EMA) and applied with enter/exit hysteresis.

import type { GestureStatus, Landmark, SuitState, Vec3 } from "../tracking/types";
import { Ema } from "../tracking/smoothing";

export interface HandAnalysis {
  present: boolean;
  /** raw fused fist confidence 0..1 this frame */
  fistScore: number;
  openScore: number;
  /** per-finger curl: 0 = straight, 1 = fully curled [index, middle, ring, pinky] */
  curls: [number, number, number, number];
  thumbCurl: number;
}

const FINGERS: { tip: number; pip: number; mcp: number }[] = [
  { tip: 8, pip: 6, mcp: 5 }, // index
  { tip: 12, pip: 10, mcp: 9 }, // middle
  { tip: 16, pip: 14, mcp: 13 }, // ring
  { tip: 20, pip: 18, mcp: 17 }, // pinky
];

function d2(a: Landmark, b: Landmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function d3(a: Landmark, b: Landmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}
function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Curl of one finger: 0 = straight, 1 = curled (fused 2D + 3D cues). */
function fingerCurl(
  lm: Landmark[],
  f: { tip: number; pip: number; mcp: number },
): number {
  const wrist = lm[0];
  const tip = lm[f.tip];
  const pip = lm[f.pip];
  const mcp = lm[f.mcp];

  // cue 1: front-view length ratio — straight finger reaches well past the mcp
  const r = d2(tip, wrist) / Math.max(1e-6, d2(mcp, wrist));
  const curl2d = clamp01((1.55 - r) / 0.85);

  // cue 2: PIP interior angle — folded finger folds the joint shut
  const a = { x: tip.x - pip.x, y: tip.y - pip.y, z: tip.z - pip.z };
  const b = { x: mcp.x - pip.x, y: mcp.y - pip.y, z: mcp.z - pip.z };
  const la = Math.hypot(a.x, a.y, a.z);
  const lb = Math.hypot(b.x, b.y, b.z);
  let curlAng = 0.5;
  if (la > 1e-6 && lb > 1e-6) {
    const cosA = (a.x * b.x + a.y * b.y + a.z * b.z) / (la * lb);
    curlAng = clamp01((1 + cosA) / 2); // cos 1 (folded) -> 1, cos -1 (straight) -> 0
  }

  return 0.55 * curl2d + 0.45 * curlAng;
}

export function analyzeHand(lm: Landmark[] | undefined): HandAnalysis {
  if (!lm || lm.length < 21) {
    return {
      present: false,
      fistScore: 0,
      openScore: 0,
      curls: [0, 0, 0, 0],
      thumbCurl: 0,
    };
  }
  const curls = FINGERS.map((f) => fingerCurl(lm, f)) as [
    number, number, number, number,
  ];
  const meanC = (curls[0] + curls[1] + curls[2] + curls[3]) / 4;

  // thumb: wrapped across the palm -> tip close to the index mcp
  const handScale = Math.max(1e-6, d2(lm[0], lm[9]));
  const thumbRatio = d2(lm[4], lm[5]) / handScale;
  const thumbCurl = clamp01((1.15 - thumbRatio) / 0.7);

  const fistScore = clamp01(0.85 * meanC + 0.15 * thumbCurl);
  const openScore = clamp01(0.78 * (1 - meanC) + 0.22 * (1 - thumbCurl));
  return { present: true, fistScore, openScore, curls, thumbCurl };
}

/** Elbow interior angle in degrees (180 = straight). */
export function elbowAngleDeg(sh: Vec3, el: Vec3, wr: Vec3): number {
  const sub = (p: Vec3, q: Vec3): Vec3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const a = sub(sh, el);
  const b = sub(wr, el);
  const la = Math.hypot(a[0], a[1], a[2]);
  const lb = Math.hypot(b[0], b[1], b[2]);
  if (la < 1e-6 || lb < 1e-6) return 180;
  const c = Math.min(
    1,
    Math.max(-1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb)),
  );
  return (Math.acos(c) * 180) / Math.PI;
}

export interface GestureEvents {
  toggle?: "assemble" | "detach";
  fire?: { palm: Vec3 };
}

const FIST_ENTER = 0.6; // smoothed score needed to START holding
const FIST_EXIT = 0.4; // below this the hold resets (hysteresis band between)
const FIST_HOLD_S = 0.55;
const TOGGLE_COOLDOWN_S = 2.4;
const CHARGE_SECONDS = 5.0;
const ARM_DEPTH_MARGIN = 0.09; // wrist this much closer (m) than shoulder
const MIN_ELBOW_DEG = 152;

export class GestureEngine {
  private fistHold = 0;
  private fistEma = new Ema(0.45);
  private fistSmoothed = 0;
  private cooldown = 0;
  private armHold = 0; // entry delay for repulsor
  private charge = 0;
  private state: GestureStatus["repulsorState"] = "idle";
  private fireTimer = 0;
  private hint = "CLOSE YOUR FIST AND HOLD — OR TAP CALL SUIT";

  /** palm position while charging (camera space) */
  chargePalm: Vec3 | null = null;

  reset() {
    this.fistHold = 0;
    this.fistEma.reset();
    this.fistSmoothed = 0;
    this.charge = 0;
    this.state = "idle";
    this.armHold = 0;
    this.chargePalm = null;
  }

  update(
    dt: number,
    hands: HandAnalysis[],
    suit: SuitState,
    armInfo: {
      wrist: Vec3 | null;
      shoulder: Vec3 | null;
      elbow: Vec3 | null;
      palm: Vec3 | null;
      openScore: number;
    } | null,
    now: number,
  ): { status: GestureStatus; events: GestureEvents } {
    const events: GestureEvents = {};
    if (this.cooldown > 0) this.cooldown -= dt;
    if (this.fireTimer > 0) this.fireTimer -= dt;

    // ---- fist detection (EMA + hysteresis) ----
    let bestRaw = 0;
    for (const h of hands) bestRaw = Math.max(bestRaw, h.fistScore);
    this.fistSmoothed = this.fistEma.step(bestRaw);
    const fs = this.fistSmoothed;
    const canToggle =
      (suit === "UNARMOURED" || suit === "ARMOURED") && this.cooldown <= 0;

    if (fs >= FIST_ENTER && canToggle) {
      this.fistHold += dt;
    } else if (fs < FIST_EXIT) {
      this.fistHold = Math.max(0, this.fistHold - dt * 3);
    }
    // inside the hysteresis band: hold steady (neither grows nor resets)

    if (this.fistHold >= FIST_HOLD_S) {
      events.toggle = suit === "UNARMOURED" ? "assemble" : "detach";
      this.fistHold = 0;
      this.cooldown = TOGGLE_COOLDOWN_S;
      this.charge = 0;
      this.state = "idle";
    }

    // ---- repulsor ----
    const armoured = suit === "ARMOURED";
    const extended =
      !!armInfo &&
      !!armInfo.wrist &&
      !!armInfo.shoulder &&
      armInfo.wrist[2] < armInfo.shoulder[2] - ARM_DEPTH_MARGIN &&
      !!armInfo.elbow &&
      elbowAngleDeg(armInfo.shoulder, armInfo.elbow, armInfo.wrist) > MIN_ELBOW_DEG;
    const openEnough = !!armInfo && armInfo.openScore > 0.7;

    switch (this.state) {
      case "idle":
      case "blocked": {
        if (!armoured) {
          this.state = "blocked";
          if (suit === "ASSEMBLING") this.hint = "ASSEMBLING — STAND BY";
          else if (suit === "DETACHING") this.hint = "DETACHING…";
          else if (fs >= 0.3)
            this.hint = `FIST ${Math.round(fs * 100)}% — KEEP HOLDING…`;
          else if (extended && openEnough)
            this.hint = "ASSEMBLE ARMOUR FIRST — THEN CHARGE REPULSOR";
          else this.hint = "CLOSE FIST + HOLD, OR TAP CALL SUIT";
        } else if (extended && openEnough) {
          this.armHold += dt;
          this.hint = "HOLD OPEN PALM STEADY…";
          if (this.armHold >= 0.3) {
            this.state = "charging";
            this.charge = 0;
          }
        } else {
          this.armHold = 0;
          if (fs >= 0.3) this.hint = `FIST ${Math.round(fs * 100)}% — KEEP HOLDING…`;
          else this.hint = "EXTEND ARM + OPEN PALM TO CHARGE REPULSOR";
        }
        break;
      }
      case "charging": {
        if (armoured && extended && openEnough && armInfo?.palm) {
          this.charge += dt / CHARGE_SECONDS;
          this.chargePalm = armInfo.palm;
          this.hint =
            this.charge >= 1 ? "FIRING!" : `REPULSOR CHARGING ${Math.floor(this.charge * 100)}%`;
          if (this.charge >= 1) {
            events.fire = { palm: armInfo.palm };
            this.state = "firing";
            this.fireTimer = 0.45;
            this.charge = 1;
            this.chargePalm = armInfo.palm;
          }
        } else {
          this.charge = 0;
          this.state = "idle";
          this.armHold = 0;
          this.chargePalm = null;
          this.hint = "CHARGE CANCELLED";
        }
        break;
      }
      case "firing": {
        if (this.fireTimer <= 0) {
          this.state = "cooldown";
          this.fireTimer = 1.1;
          this.charge = 0;
          this.chargePalm = null;
        }
        this.hint = "REPULSOR FIRED";
        break;
      }
      case "cooldown": {
        if (this.fireTimer <= 0) this.state = "idle";
        this.hint = "REPULSOR COOLDOWN…";
        break;
      }
    }

    const status: GestureStatus = {
      fistHold: Math.min(1, this.fistHold / FIST_HOLD_S),
      fistArmed: fs >= FIST_ENTER,
      fistScore: fs,
      repulsorCharge: this.charge,
      repulsorState: this.state,
      hint: this.hint,
    };
    void now;
    return { status, events };
  }
}

export const CHARGE_DURATION = CHARGE_SECONDS;
