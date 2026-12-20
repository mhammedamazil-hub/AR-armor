"use client";

// Cinematic dark HUD overlay: state banner, telemetry, hints, start screen.

import { forwardRef } from "react";
import type { SuitState } from "../tracking/types";

export interface HudProps {
  phase: "idle" | "starting" | "live" | "error";
  loadLine: string;
  errMsg: string;
  suit: SuitState;
  hint: string;
  gesture: string;
  fps: number;
  tracking: boolean;
  debug: boolean;
  onToggleDebug: () => void;
  onStart: () => void;
  /** parent writes charge % here directly (avoids 60fps React renders) */
  chargeFillRef: React.RefObject<HTMLDivElement | null>;
  chargeVisible: boolean;
}

const SUIT_LABEL: Record<SuitState, string> = {
  UNARMOURED: "MK // STANDBY",
  ASSEMBLING: "ASSEMBLING",
  ARMOURED: "MK // ONLINE",
  DETACHING: "DETACHING",
};

export const Hud = forwardRef<HTMLDivElement, HudProps>(function Hud(
  {
    phase,
    loadLine,
    errMsg,
    suit,
    hint,
    gesture,
    fps,
    tracking,
    debug,
    onToggleDebug,
    onStart,
    chargeFillRef,
    chargeVisible,
  },
  _ref,
) {
  if (phase === "idle" || phase === "starting" || phase === "error") {
    return (
      <div className="start-overlay">
        <svg
          width="72"
          height="72"
          viewBox="0 0 72 72"
          aria-hidden
          style={{ filter: "drop-shadow(0 0 14px rgba(79,243,255,.7))" }}
        >
          <circle cx="36" cy="36" r="30" fill="none" stroke="#1d6d78" strokeWidth="2" />
          <circle cx="36" cy="36" r="22" fill="none" stroke="#4ff3ff" strokeWidth="1.5" strokeDasharray="6 5" />
          <circle cx="36" cy="36" r="10" fill="#4ff3ff" opacity="0.85" />
          <circle cx="36" cy="36" r="5" fill="#eaffff" />
        </svg>
        <h1>IRON MAN MK</h1>
        <p className="sub">
          REAL-TIME AR ARMOUR · FRONT CAMERA · MEDIAPIPE POSE + HANDS ·
          BABYLON.JS GLTF
          <br />
          HOLD A FIST TO ASSEMBLE · RELEASE · EXTEND OPEN PALM 5s TO FIRE
          REPULSOR
        </p>
        {phase === "starting" && (
          <div className="loader" role="status" aria-label="loading" />
        )}
        {phase === "starting" && <div className="load-line">{loadLine}</div>}
        {phase === "idle" && (
          <button className="start-btn" onClick={onStart}>
            Initialize AR
          </button>
        )}
        {phase === "error" && <div className="err">{errMsg}</div>}
        {phase === "error" && (
          <button className="start-btn" onClick={onStart}>
            Retry
          </button>
        )}
      </div>
    );
  }

  const bannerClass =
    suit === "ASSEMBLING"
      ? "state-banner assembling"
      : suit === "ARMOURED"
        ? "state-banner armoured"
        : suit === "DETACHING"
          ? "state-banner detaching"
          : "state-banner";

  return (
    <div className="hud">
      <div className="hud-top">
        <div className="hud-panel">
          <div className="label">SYSTEM</div>
          <div className="value">{SUIT_LABEL[suit]}</div>
          <div className="label" style={{ marginTop: 6 }}>
            GESTURE
          </div>
          <div className="value" style={{ fontSize: "0.92em" }}>
            {gesture}
          </div>
        </div>
        <div className="hud-panel" style={{ textAlign: "right" }}>
          <div className="label">TRACK</div>
          <div className={`value ${tracking ? "" : "red"}`}>
            {tracking ? "LOCKED" : "SEARCHING…"}
          </div>
          <div className="label" style={{ marginTop: 6 }}>
            FPS
          </div>
          <div className={`value ${fps >= 24 ? "" : "amber"}`}>
            {fps.toFixed(0)}
          </div>
        </div>
      </div>

      <div className={bannerClass}>{SUIT_LABEL[suit]}</div>

      <div className="hud-bottom">
        <div
          className={`charge-wrap ${chargeVisible ? "visible" : ""}`}
          aria-hidden={!chargeVisible}
        >
          <div className="charge-label">
            <span>REPULSOR</span>
            <span>CHARGE</span>
          </div>
          <div className="charge-track">
            <div className="charge-fill" ref={chargeFillRef} />
          </div>
        </div>
        <div className="hint-bar">{hint}</div>
      </div>

      <div className="hud-controls">
        <button onClick={onToggleDebug} className="interactive">
          {debug ? "Hide Debug" : "Debug"}
        </button>
      </div>
    </div>
  );
});
