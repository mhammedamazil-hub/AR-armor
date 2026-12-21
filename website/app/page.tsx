"use client";

// Iron Man MK — real-time AR armour on the front camera.
// Controller: camera -> MediaPipe (pose/hands/segmenter) -> skeleton ->
// gestures/state machine -> Babylon armour attachment -> HUD.

import { useCallback, useEffect, useRef, useState } from "react";
import { Hud } from "../components/Hud";
import { DebugOverlay } from "../components/DebugOverlay";
import { createTrackers, createSegmenter } from "../tracking/mediapipe";
import type {
  PoseLandmarker,
  HandLandmarker,
  ImageSegmenter,
} from "@mediapipe/tasks-vision";
import {
  estimateDepth0,
  buildSkeleton,
  coverToCanvas,
  unproject,
  project,
  LM,
  type CameraParams,
  type SkeletonOut,
  type HandObs,
  type RawPoseFrame,
} from "../tracking/skeleton";
import { OneEuro3, Ema } from "../tracking/smoothing";
import { analyzeHand, GestureEngine, type HandAnalysis } from "../gestures";
import { SuitAnimator } from "../animations/assembly";
import { createARScene, FOV_V, type ARScene } from "../rendering/scene";
import { ArmourRig } from "../rendering/armour";
import { RepulsorEffects } from "../rendering/effects";
import { BodyMask } from "../rendering/bodyMask";
import type { SuitState, Vec3 } from "../tracking/types";

type Phase = "idle" | "starting" | "live" | "error";

const KEY_LM = [
  LM.NOSE,
  LM.LEFT_EAR,
  LM.RIGHT_EAR,
  LM.SHOULDER_L,
  LM.SHOULDER_R,
  LM.ELBOW_L,
  LM.ELBOW_R,
  LM.WRIST_L,
  LM.WRIST_R,
  LM.HIP_L,
  LM.HIP_R,
  LM.KNEE_L,
  LM.KNEE_R,
  LM.ANKLE_L,
  LM.ANKLE_R,
  LM.FOOT_L,
  LM.FOOT_R,
];

export default function Page() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const maskRef = useRef<HTMLCanvasElement>(null);
  const glRef = useRef<HTMLCanvasElement>(null);
  const debugRef = useRef<HTMLCanvasElement>(null);
  const flashRef = useRef<HTMLDivElement>(null);
  const chargeFillRef = useRef<HTMLDivElement>(null);

  const [phase, setPhase] = useState<Phase>("idle");
  const [loadLine, setLoadLine] = useState("");
  const [errMsg, setErrMsg] = useState("");
  const [suit, setSuit] = useState<SuitState>("UNARMOURED");
  const [hint, setHint] = useState("HOLD A FIST TO ASSEMBLE ARMOUR");
  const [gesture, setGesture] = useState("—");
  const [fps, setFps] = useState(0);
  const [tracking, setTracking] = useState(false);
  const [debug, setDebug] = useState(false);
  const [chargeVisible, setChargeVisible] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [armorScale, setArmorScale] = useState(1.5);
  const [hideBody, setHideBody] = useState(true);
  const [maskAvailable, setMaskAvailable] = useState(false);

  const debugOn = useRef(false);
  debugOn.current = debug;
  // loop-facing mirrors of the settings (the rAF closure must not go stale)
  const armorScaleRef = useRef(1.5);
  const hideBodyRef = useRef(true);
  const controlsRef = useRef<{
    callSuit: () => void;
    testFire: () => void;
  } | null>(null);

  const start = useCallback(async () => {
    if (phase === "starting") return;
    setErrMsg("");
    setPhase("starting");
    try {
      setLoadLine("requesting camera…");
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play();

      setLoadLine("loading pose + hand models…");
      const trackers = await createTrackers((l) => setLoadLine(l));

      let segmenter: ImageSegmenter | null = null;
      try {
        setLoadLine("loading body segmenter…");
        segmenter = await createSegmenter((l) => setLoadLine(l));
      } catch (e) {
        console.warn("[ar] segmenter unavailable, undersuit disabled", e);
      }
      setMaskAvailable(!!segmenter);

      setLoadLine("building scene + armour…");
      const glCanvas = glRef.current!;
      const arScene = createARScene(glCanvas);
      const rig = new ArmourRig();
      await rig.load(arScene.scene);
      if (rig.pieceIds.length === 0) {
        throw new Error(
          "armour.glb loaded but no pieces matched — check public/assets",
        );
      }

      await runLoop({
        video,
        arScene,
        rig,
        pose: trackers.pose,
        hands: trackers.hands,
        segmenter,
      });
      setPhase("live");
    } catch (e) {
      console.error("[ar] startup failed", e);
      const msg =
        e instanceof Error ? e.message : String(e);
      const denied =
        typeof DOMException !== "undefined" &&
        e instanceof DOMException &&
        (e.name === "NotAllowedError" || e.name === "SecurityError");
      setErrMsg(
        denied
          ? "Camera permission denied.\nAllow camera access for this page, then press Retry.\n(A browser without https or localhost blocks getUserMedia.)"
          : `AR startup failed: ${msg}`,
      );
      setPhase("error");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  /** Build and launch the rAF loop. Resolves immediately (loop runs on rAF). */
  function runLoop(ctx: {
    video: HTMLVideoElement;
    arScene: ARScene;
    rig: ArmourRig;
    pose: PoseLandmarker;
    hands: HandLandmarker;
    segmenter: ImageSegmenter | null;
  }): Promise<void> {
    return new Promise<void>((resolve) => {
      const { video, arScene, rig, pose, hands, segmenter } = ctx;
      const { scene } = arScene;

      const animator = new SuitAnimator((s) => setSuit(s));
      animator.setWaveLookup(rig.meta.pieces);
      const gestures = new GestureEngine();
      const effects = new RepulsorEffects(scene, arScene.glow);
      const maskCanvas = maskRef.current!;
      const mask = new BodyMask(maskCanvas);
      const cam: CameraParams = {
        fovV: FOV_V,
        aspect: 1,
        videoAspect: 16 / 9,
      };

      // per-landmark 3D filters
      const filters = new Map<number, OneEuro3>();
      const depth0Ema = new Ema(0.22);
      const fpsEma = new Ema(0.08);
      const pts3d = new Map<number, Vec3>();
      let lastPose: RawPoseFrame | null = null;
      let handsObs: HandObs[] = [];
      let sk: SkeletonOut | null = null;
      let lastSeen = -10;
      let lastMs = 0;
      let lastT = performance.now() / 1000;
      let raf = 0;
      let stopped = false;
      let hudTimer = 0;
      let prevSuit = "";
      let prevHint = "";
      let prevTrack = false;
      let prevCharging = false;
      let started = false;

      const frame = () => {
        if (stopped) return;
        raf = requestAnimationFrame(frame);
        const nowMs = performance.now();
        const t = nowMs / 1000;
        const dt = Math.min(0.1, Math.max(0.001, t - lastT));
        lastT = t;
        if (video.readyState < 2 || !video.videoWidth) return;

        // one-tap controls exposed to the HUD (created once, closures stay live)
      controlsRef.current = {
        callSuit: () => {
          if (animator.state === "UNARMOURED") animator.requestToggle("assemble");
          else if (animator.state === "ARMOURED") animator.requestToggle("detach");
        },
        testFire: () => {
          const palm: Vec3 =
            sk?.joints?.palm_r ?? sk?.joints?.palm_l ?? [0.18, -0.15, 1.1];
          effects.fire(palm);
          triggerFlash(palm, cam);
        },
      };

      const dbg = debugRef.current; // may mount later (debug toggle)

        // --- canvas sizing (device-pixel aware) ---
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const gw = Math.round(glRef.current!.clientWidth * dpr);
        const gh = Math.round(glRef.current!.clientHeight * dpr);
        if (glRef.current!.width !== gw || glRef.current!.height !== gh) {
          glRef.current!.width = gw;
          glRef.current!.height = gh;
          maskCanvas.width = gw;
          maskCanvas.height = gh;
          if (dbg) {
            dbg.width = gw;
            dbg.height = gh;
          }
          arScene.engine.resize();
        }
        cam.aspect = gw / Math.max(1, gh);
        cam.videoAspect = video.videoWidth / video.videoHeight;

        // --- MediaPipe ---
        lastMs = Math.max(nowMs, lastMs + 1);
        let poseRes;
        try {
          poseRes = pose.detectForVideo(video, lastMs);
        } catch {
          poseRes = undefined;
        }
        let handRes;
        try {
          handRes = hands.detectForVideo(video, lastMs);
        } catch {
          handRes = undefined;
        }

        const hasPose =
          !!poseRes &&
          !!poseRes.landmarks?.length &&
          !!poseRes.worldLandmarks?.length &&
          poseRes.landmarks[0].length >= 33;
        if (hasPose) {
          lastPose = {
            lm: poseRes!.landmarks[0],
            wm: poseRes!.worldLandmarks![0],
          };
          lastSeen = t;
        }

        handsObs = (handRes?.landmarks ?? []).map((lms, i) => ({
          landmarks: lms,
          score: handRes?.handednesses?.[i]?.[0]?.score ?? 0.7,
        }));

        const trackingOk = lastPose !== null && t - lastSeen < 0.6;

        // --- skeleton ---
        if (lastPose && trackingOk) {
          const rawD0 = estimateDepth0(lastPose, cam, 0.55);
          const d0 = depth0Ema.step(rawD0);
          for (const i of KEY_LM) {
            const lm = lastPose.lm[i];
            const wm = lastPose.wm[i];
            if (!lm || !wm) continue;
            const depth = d0 + wm.z;
            const [cxc, cyc] = coverToCanvas(lm.x, lm.y, cam);
            const raw: Vec3 = unproject(cxc, cyc, depth, cam);
            let f = filters.get(i);
            if (!f) {
              f = new OneEuro3();
              filters.set(i, f);
            }
            pts3d.set(i, f.filter(raw, t));
          }
          try {
            sk = buildSkeleton(
              { pose: lastPose, hands: handsObs, cam, meta: rig.meta },
              pts3d,
            );
          } catch (e) {
            console.warn("[ar] skeleton build failed", e);
          }
        }

        // --- gestures ---
        const analyses: HandAnalysis[] = handsObs.map((h) =>
          analyzeHand(h.landmarks),
        );
        const armInfo = sk ? pickArm(sk, lastPose, handsObs, analyses) : null;
        const { status, events } = gestures.update(
          dt,
          analyses,
          animator.state,
          armInfo,
          t,
        );

        // --- suit state machine ---
        if (events.toggle) animator.requestToggle(events.toggle);
        const center: Vec3 = sk ? sk.center : [0, 0.2, 2];
        const snap = animator.update(t, dt, rig.pieceIds, center, [1, 0, 0]);

        if (events.fire && armInfo?.palm) {
          effects.fire(armInfo.palm);
          triggerFlash(events.fire.palm, cam);
        }

        // --- armour ---
        const visible =
          snap.flights.size > 0 || snap.state !== "UNARMOURED";
        rig.setVisible(visible && !!sk);
        if (sk && visible) {
          const recoil = effects.update(dt);
          // pivot = midpoint(hips, shoulders): the 1.5x suit grows around the
          // torso so it fully covers the real body (seams stay intact)
          const hm = sk.joints.hip_mid;
          const sm = sk.joints.shoulder_mid;
          const gCenter: Vec3 = [
            (hm[0] + sm[0]) / 2,
            (hm[1] + sm[1]) / 2,
            (hm[2] + sm[2]) / 2,
          ];
          rig.update(sk, snap.flights, t, recoil, {
            globalScale: armorScaleRef.current,
            center: gCenter,
          });
        } else {
          effects.update(dt);
        }

        // --- repulsor charge fx ---
        if (
          status.repulsorState === "charging" &&
          gestures.chargePalm
        ) {
          effects.setCharging(gestures.chargePalm, status.repulsorCharge);
        } else {
          effects.setCharging(null, 0);
        }

        // --- body mask (undersuit) while armoured ---
        const wantMask =
          snap.state === "ARMOURED" && !!segmenter && hideBodyRef.current;
        maskCanvas.classList.toggle("visible", wantMask);
        if (wantMask && segmenter) {
          try {
            const segRes = segmenter.segmentForVideo(video, lastMs);
            const cm = segRes.confidenceMasks?.[0];
            if (cm) {
              const arr = cm.getAsFloat32Array();
              let mw = (cm as unknown as { width?: number }).width ?? 0;
              let mh = (cm as unknown as { height?: number }).height ?? 0;
              if (mw * mh !== arr.length) {
                const aspect = video.videoWidth / video.videoHeight;
                mh = Math.max(1, Math.round(Math.sqrt(arr.length / aspect)));
                mw = Math.max(1, Math.round(arr.length / mh));
              }
              mask.update(arr, mw, mh, video.videoWidth, video.videoHeight);
            }
          } catch (e) {
            console.warn("[ar] segment failed", e);
          }
        } else {
          mask.clear();
        }

        // --- render ---
        scene.render();

        // --- debug overlay ---
        if (debugOn.current && dbg) {
          drawDebug(dbg, sk, handsObs, cam, gestures.chargePalm, analyses);
        } else if (dbg) {
          const c = dbg.getContext("2d");
          c?.clearRect(0, 0, dbg.width, dbg.height);
        }

        // --- HUD (throttled state pushes; charge bar via direct DOM) ---
        const fill = chargeFillRef.current;
        if (fill) {
          fill.style.width = `${Math.round(status.repulsorCharge * 100)}%`;
          fill.classList.toggle("ready", status.repulsorCharge >= 1);
        }
        const charging =
          status.repulsorState === "charging" ||
          status.repulsorState === "firing";
        if (charging !== prevCharging) {
          prevCharging = charging;
          setChargeVisible(charging);
        }

        fpsEma.step(1 / dt);
        hudTimer += dt;
        if (hudTimer > 0.15) {
          hudTimer = 0;
          const f = fpsEma.value;
          setFps((prev) => (Math.abs(prev - f) > 0.5 ? f : prev));
          if (trackingOk !== prevTrack) {
            prevTrack = trackingOk;
            setTracking(trackingOk);
          }
          if (status.hint !== prevHint) {
            prevHint = status.hint;
            setHint(status.hint);
          }
          if (animator.state !== prevSuit) {
            prevSuit = animator.state;
          }
          const gLabel =
            status.repulsorState === "charging"
              ? `CHARGING ${Math.floor(status.repulsorCharge * 100)}%`
              : status.repulsorState === "firing"
                ? "FIRE!"
                : status.repulsorState === "cooldown"
                  ? "COOLDOWN"
                  : status.fistScore >= 0.15
                    ? `FIST ${Math.round(status.fistScore * 100)}%`
                    : animator.state === "ARMOURED"
                      ? "OPEN PALM / FIST"
                      : "FIST / CALL SUIT";
          setGesture((g) => (g === gLabel ? g : gLabel));
        }

        if (!started) {
          started = true;
          resolve();
        }
      };

      const triggerFlash = (palm: Vec3, c: CameraParams) => {
        const [xn, yn] = project(palm, c);
        const el = flashRef.current;
        if (el) {
          el.style.setProperty("--flash-x", `${(1 - xn) * 100}%`); // mirrored
          el.style.setProperty("--flash-y", `${yn * 100}%`);
          el.classList.add("on");
          window.setTimeout(() => el.classList.remove("on"), 130);
        }
        const v = videoRef.current;
        if (v) {
          v.classList.remove("ar-distort");
          void v.offsetWidth; // restart animation
          v.classList.add("ar-distort");
          window.setTimeout(() => v.classList.remove("ar-distort"), 380);
        }
      };

      const onResize = () => arScene.engine.resize();
      window.addEventListener("resize", onResize);

      const cleanup = () => {
        stopped = true;
        cancelAnimationFrame(raf);
        window.removeEventListener("resize", onResize);
      };
      // register cleanup for unmount via global registry
      activeCleanup = cleanup;

      raf = requestAnimationFrame(frame);
    });
  }

  // --- unmount cleanup ---
  useEffect(() => {
    return () => {
      activeCleanup?.();
      activeCleanup = null;
      const v = videoRef.current;
      const s = v?.srcObject as MediaStream | null;
      s?.getTracks().forEach((tr) => tr.stop());
    };
  }, []);

  const toggleDebug = () => setDebug((d) => !d);
  const callSuit = () => controlsRef.current?.callSuit();
  const testRepulsor = () => controlsRef.current?.testFire();
  const changeArmorScale = (v: number) => {
    armorScaleRef.current = v;
    setArmorScale(v);
  };
  const toggleHideBody = () => {
    setHideBody((h) => {
      const n = !h;
      hideBodyRef.current = n;
      return n;
    });
  };

  return (
    <main className="ar-root">
      <div className="ar-media">
        <video
          ref={videoRef}
          className="ar-video"
          muted
          playsInline
          autoPlay
        />
        <canvas ref={maskRef} className="ar-mask-canvas" />
        <canvas ref={glRef} className="ar-gl-canvas" />
        {debug && <DebugOverlay canvasRef={debugRef} />}
        <div ref={flashRef} className="ar-flash" />
      </div>

      <Hud
        phase={phase}
        loadLine={loadLine}
        errMsg={errMsg}
        suit={suit}
        hint={hint}
        gesture={gesture}
        fps={fps}
        tracking={tracking}
        debug={debug}
        onToggleDebug={toggleDebug}
        onStart={start}
        chargeFillRef={chargeFillRef}
        chargeVisible={chargeVisible}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((o) => !o)}
        onCallSuit={callSuit}
        onTestRepulsor={testRepulsor}
        armorScale={armorScale}
        onArmorScale={changeArmorScale}
        hideBody={hideBody}
        onHideBody={toggleHideBody}
        maskAvailable={maskAvailable}
      />
    </main>
  );
}

let activeCleanup: (() => void) | null = null;

/** Pick the arm to drive the repulsor (closer to camera + open palm preferred). */
function pickArm(
  sk: SkeletonOut,
  pose: RawPoseFrame | null,
  hands: HandObs[],
  analyses: HandAnalysis[],
): {
  wrist: Vec3;
  shoulder: Vec3;
  elbow: Vec3;
  palm: Vec3 | null;
  openScore: number;
} | null {
  let bestScore = -Infinity;
  let best: ReturnType<typeof pickArm> = null;
  for (const side of ["l", "r"] as const) {
    const wrist = sk.joints[`wrist_${side}`];
    const shoulder = sk.joints[`shoulder_${side}`];
    const elbow = sk.joints[`elbow_${side}`];
    const palm = sk.joints[`palm_${side}`] ?? null;
    if (!wrist || !shoulder || !elbow) continue;

    let openScore = 0;
    if (pose) {
      const pw =
        side === "l" ? pose.lm[LM.WRIST_L] : pose.lm[LM.WRIST_R];
      let bi = -1;
      let bd = 0.13;
      hands.forEach((h, i) => {
        const d = Math.hypot(
          h.landmarks[0].x - pw.x,
          h.landmarks[0].y - pw.y,
        );
        if (d < bd) {
          bd = d;
          bi = i;
        }
      });
      if (bi >= 0) openScore = analyses[bi]?.openScore ?? 0;
    }

    const extended = wrist[2] < shoulder[2] - 0.09;
    const closer = -wrist[2]; // smaller depth = closer to camera
    const score =
      (extended ? 10 : 0) + closer * 2 + openScore * 1.5;
    if (score > bestScore) {
      bestScore = score;
      best = { wrist, shoulder, elbow, palm, openScore };
    }
  }
  return best;
}

/** Draw pose skeleton + hands + palms on the debug canvas (mirrored by CSS). */
function drawDebug(
  canvas: HTMLCanvasElement,
  sk: SkeletonOut | null,
  hands: HandObs[],
  cam: CameraParams,
  chargePalm: Vec3 | null,
  analyses: HandAnalysis[],
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.lineWidth = Math.max(2, W / 480);

  // pose landmarks
  if (sk) {
    const ds = sk.debugScreen;
    const pt = (i: number): [number, number] | null => {
      const s = ds.get(i);
      return s ? [s[0] * W, s[1] * H] : null;
    };
    const bones: [number, number][] = [
      [LM.SHOULDER_L, LM.SHOULDER_R],
      [LM.SHOULDER_L, LM.HIP_L],
      [LM.SHOULDER_R, LM.HIP_R],
      [LM.HIP_L, LM.HIP_R],
      [LM.SHOULDER_L, LM.ELBOW_L],
      [LM.ELBOW_L, LM.WRIST_L],
      [LM.SHOULDER_R, LM.ELBOW_R],
      [LM.ELBOW_R, LM.WRIST_R],
      [LM.HIP_L, LM.KNEE_L],
      [LM.KNEE_L, LM.ANKLE_L],
      [LM.HIP_R, LM.KNEE_R],
      [LM.KNEE_R, LM.ANKLE_R],
      [LM.NOSE, LM.LEFT_EAR],
      [LM.NOSE, LM.RIGHT_EAR],
    ];
    ctx.strokeStyle = "rgba(79,243,255,0.85)";
    for (const [a, b] of bones) {
      const pa = pt(a);
      const pb = pt(b);
      if (!pa || !pb) continue;
      ctx.beginPath();
      ctx.moveTo(pa[0], pa[1]);
      ctx.lineTo(pb[0], pb[1]);
      ctx.stroke();
    }
    ctx.fillStyle = "#4ff3ff";
    for (let i = 0; i < 33; i++) {
      const p = pt(i);
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p[0], p[1], Math.max(2.5, W / 300), 0, Math.PI * 2);
      ctx.fill();
    }
    // palms
    ctx.fillStyle = "#ffffff";
    for (const side of ["l", "r"] as const) {
      const palm = sk.joints[`palm_${side}`];
      if (!palm) continue;
      const [xn, yn] = project(palm, cam);
      ctx.beginPath();
      ctx.arc(xn * W, yn * H, Math.max(4, W / 200), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // hands: connected skeleton, fingers coloured by curl
  // green = open, red = closed (fist), amber = in between
  const CHAINS: number[][] = [
    [1, 2, 3, 4], // thumb
    [5, 6, 7, 8], // index
    [9, 10, 11, 12], // middle
    [13, 14, 15, 16], // ring
    [17, 18, 19, 20], // pinky
  ];
  hands.forEach((h, hi) => {
    const a = analyses[hi];
    const curls = a
      ? [a.thumbCurl, a.curls[0], a.curls[1], a.curls[2], a.curls[3]]
      : [0.5, 0.5, 0.5, 0.5, 0.5];
    const toXY = (i: number): [number, number] => {
      const [xn, yn] = coverToCanvas(h.landmarks[i].x, h.landmarks[i].y, cam);
      return [xn * W, yn * H];
    };
    const curlColor = (c: number) =>
      c > 0.55 ? "#ff4d4d" : c < 0.4 ? "#4dff88" : "#ffb347";
    ctx.lineWidth = Math.max(3, W / 320);
    // palm back-bone (neutral)
    ctx.strokeStyle = "rgba(191,239,255,0.8)";
    ctx.beginPath();
    for (const [a2, b2] of [
      [0, 5],
      [5, 9],
      [9, 13],
      [13, 17],
    ]) {
      const p1 = toXY(a2);
      const p2 = toXY(b2);
      ctx.moveTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
    }
    ctx.stroke();
    // fingers, coloured by curl state
    CHAINS.forEach((chain, ci) => {
      ctx.strokeStyle = curlColor(curls[ci]);
      ctx.beginPath();
      let prev = toXY(0);
      for (const idx of chain) {
        const p = toXY(idx);
        ctx.moveTo(prev[0], prev[1]);
        ctx.lineTo(p[0], p[1]);
        prev = p;
      }
      ctx.stroke();
      // joints
      ctx.fillStyle = curlColor(curls[ci]);
      for (const idx of chain) {
        const p = toXY(idx);
        ctx.beginPath();
        ctx.arc(p[0], p[1], Math.max(2.5, W / 340), 0, Math.PI * 2);
        ctx.fill();
      }
    });
  });

  // charge palm ring
  if (chargePalm) {
    const [xn, yn] = project(chargePalm, cam);
    ctx.strokeStyle = "#7df9ff";
    ctx.lineWidth = Math.max(3, W / 240);
    ctx.beginPath();
    ctx.arc(xn * W, yn * H, Math.max(10, W / 60), 0, Math.PI * 2);
    ctx.stroke();
  }
}
