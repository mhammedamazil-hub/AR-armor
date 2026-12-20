// Gesture recognition: fist-hold toggle, open-palm repulsor charge.
// Pure logic — driven each frame by hand landmarks + skeleton joints.

import type { GestureStatus, Landmark, SuitState, Vec3 } from "../tracking/types";

export interface HandAnalysis {
  present: boolean;
  fistScore: number;
  openScore: number;
  /** [index, middle, ring, pinky] extension 0..1 */
  fingers: [number, number, number, number];
  thumb: number;
}

const FINGERS: { tip: number; pip: number; mcp: number }[] = [
  { tip: 8, pip: 6, mcp: 5 }, // index
  { tip: 12, pip: 10, mcp: 9 }, // middle
  { tip: 16, pip: 14, mcp: 13 }, // ring
  { tip: 20, pip: 18, mcp: 17 }, // pinky
];

function v3(l: Landmark): Vec3 {
  return [l.x, l.y, l.z];
}
function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function len(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

/** Extension score of one finger: 1 = straight, 0 = fully curled. */
function fingerExtension(
  lm: Landmark[],
  f: { tip: number; pip: number; mcp: number },
): number {
  const tip = sub(v3(lm[f.tip]), v3(lm[f.pip]));
  const mcp = sub(v3(lm[f.mcp]), v3(lm[f.pip]));
  const t = len(tip);
  const m = len(mcp);
  if (t < 1e-6 || m < 1e-6) return 0;
  const cosA = dot(tip, mcp) / (t * m);
  // 180 deg (straight) -> cos -1 -> score 1 ; 0 deg (folded) -> cos 1 -> score 0
  return Math.min(1, Math.max(0, (1 - cosA) / 2));
}

export function analyzeHand(lm: Landmark[] | undefined): HandAnalysis {
  if (!lm || lm.length < 21) {
    return { present: false, fistScore: 0, openScore: 0, fingers: [0, 0, 0, 0], thumb: 0 };
  }
  const fingers = FINGERS.map((f) => fingerExtension(lm, f)) as [
    number, number, number, number,
  ];
  const thumb = fingerExtension(lm, { tip: 4, pip: 3, mcp: 2 });
  const meanF = (fingers[0] + fingers[1] + fingers[2] + fingers[3]) / 4;
  const fistScore = Math.max(0, 1 - meanF) * (0.8 + 0.2 * (1 - thumb));
  const openScore = 0.78 * meanF + 0.22 * thumb;
  return { present: true, fistScore, openScore, fingers, thumb };
}

/** Elbow interior angle in degrees (180 = straight). */
export function elbowAngleDeg(sh: Vec3, el: Vec3, wr: Vec3): number {
  const a = sub(sh, el);
  const b = sub(wr, el);
  const la = len(a);
  const lb = len(b);
  if (la < 1e-6 || lb < 1e-6) return 180;
  const c = Math.min(1, Math.max(-1, dot(a, b) / (la * lb)));
  return (Math.acos(c) * 180) / Math.PI;
}

export interface GestureEvents {
  toggle?: "assemble" | "detach";
  fire?: { palm: Vec3 };
}

const FIST_HOLD_S = 0.55;
const TOGGLE_COOLDOWN_S = 2.4;
const CHARGE_SECONDS = 5.0;
const ARM_DEPTH_MARGIN = 0.09; // wrist this much closer (m) than shoulder
const MIN_ELBOW_DEG = 152;

export class GestureEngine {
  private fistHold = 0;
  private cooldown = 0;
  private armHold = 0; // entry delay for repulsor
  private charge = 0;
  private state: GestureStatus["repulsorState"] = "idle";
  private fireTimer = 0;
  private hint = "RAISE ONE HAND AND CLOSE FIST TO ASSEMBLE";

  /** palm position while charging (camera space) */
  chargePalm: Vec3 | null = null;

  reset() {
    this.fistHold = 0;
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

    // ---- fist toggle ----
    let bestFist = 0;
    for (const h of hands) bestFist = Math.max(bestFist, h.fistScore);
    const canToggle =
      (suit === "UNARMOURED" || suit === "ARMOURED") && this.cooldown <= 0;

    if (bestFist > 0.72 && canToggle) {
      this.fistHold += dt;
    } else {
      this.fistHold = Math.max(0, this.fistHold - dt * 2.5);
    }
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
          this.hint =
            bestFist > 0.4
              ? "HOLD THE FIST…"
              : suit === "ASSEMBLING"
                ? "ASSEMBLING — STAND BY"
                : suit === "DETACHING"
                  ? "DETACHING…"
                  : "RAISE ONE HAND AND CLOSE FIST TO ASSEMBLE";
          if (suit === "UNARMOURED" && extended && openEnough) {
            this.hint = "ASSEMBLE ARMOUR FIRST — THEN CHARGE REPULSOR";
          }
        } else if (extended && openEnough) {
          this.armHold += dt;
          this.hint = "HOLD OPEN PALM STEADY…";
          if (this.armHold >= 0.3) {
            this.state = "charging";
            this.charge = 0;
          }
        } else {
          this.armHold = 0;
          this.hint =
            bestFist > 0.5
              ? "HOLD THE FIST…"
              : "EXTEND ARM + OPEN PALM TO CHARGE REPULSOR";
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
          // cancelled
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

    // generic hints when nothing else is happening
    if (
      this.state === "idle" &&
      this.hint.startsWith("EXTEND ARM") === false &&
      suit === "ARMOURED" &&
      bestFist <= 0.5
    ) {
      // keep current
    }

    const status: GestureStatus = {
      fistHold: Math.min(1, this.fistHold / FIST_HOLD_S),
      fistArmed: this.fistHold > 0.05,
      repulsorCharge: this.charge,
      repulsorState: this.state,
      hint: this.hint,
    };
    void now;
    return { status, events };
  }
}

export const CHARGE_DURATION = CHARGE_SECONDS;
