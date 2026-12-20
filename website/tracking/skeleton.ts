// Skeleton reconstruction: MediaPipe image+world landmarks -> camera-space 3D
// joints and per-bone frames built with EXACTLY the same convention as the
// model-space frames baked into armour.json (see python/prepare_armour.py).
//
// Camera model: origin at the lens, looking down +Z (Babylon left-handed).
// x,y come from the image (exact screen overlay after the cover mapping);
// depth = D0 + worldZ  (MediaPipe world z: positive = farther from camera).

import type { ArmourMeta, BoneFrame, Landmark, Vec3 } from "./types";

export interface CameraParams {
  /** vertical field of view, radians */
  fovV: number;
  /** canvas (display) aspect ratio w/h */
  aspect: number;
  /** camera video aspect ratio w/h */
  videoAspect: number;
}

// BlazePose indices
export const LM = {
  NOSE: 0,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  SHOULDER_L: 11,
  SHOULDER_R: 12,
  ELBOW_L: 13,
  ELBOW_R: 14,
  WRIST_L: 15,
  WRIST_R: 16,
  HIP_L: 23,
  HIP_R: 24,
  KNEE_L: 25,
  KNEE_R: 26,
  ANKLE_L: 27,
  ANKLE_R: 28,
  HEEL_L: 29,
  HEEL_R: 30,
  FOOT_L: 31,
  FOOT_R: 32,
};

/** Map video-normalised coords into canvas-normalised coords (object-fit: cover). */
export function coverToCanvas(
  xn: number,
  yn: number,
  cam: CameraParams,
): [number, number] {
  if (cam.videoAspect > cam.aspect) {
    // video wider than canvas -> crop left/right
    const vf = cam.aspect / cam.videoAspect;
    return [0.5 + (xn - 0.5) * vf, yn];
  }
  // video taller -> crop top/bottom
  const vf = cam.videoAspect / cam.aspect;
  return [xn, 0.5 + (yn - 0.5) * vf];
}

/** Unproject a canvas-normalised pixel at a metric depth to camera space. */
export function unproject(
  xnC: number,
  ynC: number,
  depth: number,
  cam: CameraParams,
): Vec3 {
  const tanHalf = Math.tan(cam.fovV / 2);
  const dx = (xnC * 2 - 1) * tanHalf * cam.aspect;
  const dy = (1 - ynC * 2) * tanHalf;
  return [dx * depth, dy * depth, depth];
}

/** Project a camera-space point back to canvas-normalised coords (for debug). */
export function project(p: Vec3, cam: CameraParams): [number, number] {
  const tanHalf = Math.tan(cam.fovV / 2);
  const depth = Math.max(p[2], 1e-3);
  const xn = 0.5 + p[0] / depth / (tanHalf * cam.aspect) / 2;
  const yn = 0.5 - p[1] / depth / tanHalf / 2;
  return [xn, yn];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
function scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}
function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function len(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}
function norm(a: Vec3): Vec3 {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

const UP: Vec3 = [0, 1, 0];

/**
 * Build an orthonormal bone frame exactly like the Python side:
 *   Y = normalize(D - P)
 *   X = normalize(cross(Y, ref))   (fallback ref = world up)
 *   Z = normalize(cross(X, Y))
 *   origin = P
 */
export function boneFrame(P: Vec3, D: Vec3, ref: Vec3): BoneFrame {
  const Y = norm(sub(D, P));
  let X = cross(Y, ref);
  if (len(X) < 1e-3) X = cross(Y, UP);
  X = norm(X);
  const Z = norm(cross(X, Y));
  return { origin: P, x: X, y: Y, z: Z };
}

export interface RawPoseFrame {
  /** normalised image landmarks (33) */
  lm: Landmark[];
  /** world landmarks in metres (33) */
  wm: Landmark[];
}

export interface HandObs {
  /** normalised image landmarks (21) */
  landmarks: Landmark[];
  score: number;
}

export interface SkeletonBuildInput {
  pose: RawPoseFrame | null;
  hands: HandObs[];
  cam: CameraParams;
  meta: ArmourMeta;
  /** smoothed base points (3D camera space) keyed by LM index — filled by caller */
  smoothed?: Map<number, Vec3>;
}

export interface SkeletonOut {
  bones: Record<string, BoneFrame>;
  joints: Record<string, Vec3>;
  scale: number;
  forward: Vec3;
  center: Vec3;
  facingCamera: boolean;
  quality: number;
  depth0: number;
  /** screen-space position of each pose landmark (canvas-normalised) for debug */
  debugScreen: Map<number, [number, number]>;
}

const KEY_VIS = [
  LM.NOSE,
  LM.SHOULDER_L,
  LM.SHOULDER_R,
  LM.HIP_L,
  LM.HIP_R,
  LM.KNEE_L,
  LM.KNEE_R,
  LM.ANKLE_L,
  LM.ANKLE_R,
];

/**
 * Convert a raw pose frame to camera-space joints + bone frames.
 * `pts3d` must contain camera-space points for all needed LM indices
 * (the controller smooths them before calling).
 */
export function buildSkeleton(
  input: SkeletonBuildInput,
  pts3d: Map<number, Vec3>,
): SkeletonOut {
  const { cam, meta, pose } = input;
  const g = (i: number): Vec3 => {
    const p = pts3d.get(i);
    if (!p) throw new Error(`missing landmark ${i}`);
    return p;
  };

  const shL = g(LM.SHOULDER_L);
  const shR = g(LM.SHOULDER_R);
  const hipL = g(LM.HIP_L);
  const hipR = g(LM.HIP_R);
  const shoulderMid = scale(add(shL, shR), 0.5);
  const hipMid = scale(add(hipL, hipR), 0.5);

  // --- body axes -------------------------------------------------------
  let right = sub(shR, shL); // left shoulder -> right shoulder = person's right
  let up = sub(shoulderMid, hipMid);
  if (len(right) < 1e-4) right = [1, 0, 0];
  if (len(up) < 1e-4) up = [0, 1, 0];
  let fwd = cross(right, up);
  if (len(fwd) < 1e-4) fwd = [0, 0, -1];

  // Safety net: confirm front/back against nose depth (world z, + = farther).
  const noseWz = pose!.wm[LM.NOSE]?.z ?? 0;
  const facing = noseWz < -0.035 ? "front" : noseWz > 0.035 ? "back" : "unknown";
  if (facing === "front" && fwd[2] > 0.15) {
    fwd = scale(fwd, -1);
    right = scale(right, -1);
  } else if (facing === "back" && fwd[2] < -0.15) {
    fwd = scale(fwd, -1);
    right = scale(right, -1);
  }
  fwd = norm(fwd);
  up = norm(up);
  right = norm(right);

  // --- joints ----------------------------------------------------------
  const joints: Record<string, Vec3> = {
    shoulder_l: shL,
    shoulder_r: shR,
    shoulder_mid: shoulderMid,
    hip_l: hipL,
    hip_r: hipR,
    hip_mid: hipMid,
    elbow_l: g(LM.ELBOW_L),
    elbow_r: g(LM.ELBOW_R),
    wrist_l: g(LM.WRIST_L),
    wrist_r: g(LM.WRIST_R),
    knee_l: g(LM.KNEE_L),
    knee_r: g(LM.KNEE_R),
    ankle_l: g(LM.ANKLE_L),
    ankle_r: g(LM.ANKLE_R),
    foot_l: g(LM.FOOT_L),
    foot_r: g(LM.FOOT_R),
    nose: g(LM.NOSE),
    ear_l: g(LM.LEFT_EAR),
    ear_r: g(LM.RIGHT_EAR),
  };
  joints.ear_mid = scale(add(joints.ear_l, joints.ear_r), 0.5);

  // head points — same structure as the model side
  const earMid = joints.ear_mid;
  const headTop = add(
    earMid,
    scale(sub(earMid, shoulderMid), meta.headBone.earShoulderFrac),
  );
  const headP = add(
    shoulderMid,
    scale(sub(headTop, shoulderMid), meta.headBone.shoulderHeadFrac),
  );
  joints.head_center = earMid;
  joints.head_top = headTop;
  joints.head_p = headP;

  // palms from hand landmarker (nearest hand to each pose wrist)
  const palms: Record<string, Vec3> = {};
  for (const side of ["l", "r"] as const) {
    const wrist = joints[`wrist_${side}`];
    const wristC = pts3d.get(side === "l" ? LM.WRIST_L : LM.WRIST_R)!;
    let best: HandObs | null = null;
    let bestD = 0.09;
    for (const h of input.hands) {
      // hand wrist (0) vs pose wrist in image space
      const pw =
        side === "l" ? pose!.lm[LM.WRIST_L] : pose!.lm[LM.WRIST_R];
      const d = Math.hypot(h.landmarks[0].x - pw.x, h.landmarks[0].y - pw.y);
      if (d < bestD) {
        bestD = d;
        best = h;
      }
    }
    if (best) {
      const ids = [5, 9, 13, 17];
      let sx = 0,
        sy = 0,
        sz = 0;
      for (const i of ids) {
        sx += best.landmarks[i].x;
        sy += best.landmarks[i].y;
        sz += best.landmarks[i].z;
      }
      const px = sx / 4,
        py = sy / 4,
        pz = sz / 4;
      // hand z is relative to the wrist, scaled like image x
      const widthM =
        2 * wristC[2] * Math.tan(cam.fovV / 2) * cam.aspect;
      const depth = wristC[2] + pz * widthM;
      const [cx, cy] = coverToCanvas(px, py, cam);
      palms[`palm_${side}`] = unproject(cx, cy, depth, cam);
      joints[`palm_${side}`] = palms[`palm_${side}`];
    } else {
      // fallback: extend the forearm a little
      const el = joints[`elbow_${side}`];
      const dir = norm(sub(wrist, el));
      joints[`palm_${side}`] = add(wrist, scale(dir, len(sub(wrist, el)) * 0.22));
    }
    void wrist;
  }

  // --- scale (model units -> camera metres) ----------------------------
  const modelTorso = len(
    sub(meta.joints.shoulder_mid, meta.joints.hip_mid),
  );
  const camTorso = len(sub(shoulderMid, hipMid));
  const scaleVal = camTorso / Math.max(modelTorso, 1e-6);

  // --- bone frames (same set & construction as the model) --------------
  const R = fwd; // ref vector — identical role to FR on the model side
  const bones: Record<string, BoneFrame> = {
    head: boneFrame(headP, headTop, R),
    torso: boneFrame(shoulderMid, hipMid, R),
    upperarm_l: boneFrame(joints.shoulder_l, joints.elbow_l, R),
    upperarm_r: boneFrame(joints.shoulder_r, joints.elbow_r, R),
    forearm_l: boneFrame(joints.elbow_l, joints.wrist_l, R),
    forearm_r: boneFrame(joints.elbow_r, joints.wrist_r, R),
    hand_l: boneFrame(joints.wrist_l, joints.palm_l, R),
    hand_r: boneFrame(joints.wrist_r, joints.palm_r, R),
    thigh_l: boneFrame(joints.hip_l, joints.knee_l, R),
    thigh_r: boneFrame(joints.hip_r, joints.knee_r, R),
    shin_l: boneFrame(joints.knee_l, joints.ankle_l, R),
    shin_r: boneFrame(joints.knee_r, joints.ankle_r, R),
    foot_l: boneFrame(joints.ankle_l, joints.foot_l, R),
    foot_r: boneFrame(joints.ankle_r, joints.foot_r, R),
  };

  // debug screen positions
  const debugScreen = new Map<number, [number, number]>();
  for (let i = 0; i < pose!.lm.length; i++) {
    debugScreen.set(i, coverToCanvas(pose!.lm[i].x, pose!.lm[i].y, cam));
  }

  let q = 0;
  for (const i of KEY_VIS) q += pose!.lm[i]?.visibility ?? 0;
  q /= KEY_VIS.length;

  return {
    bones,
    joints,
    scale: scaleVal,
    forward: fwd,
    center: hipMid,
    facingCamera: facing === "front",
    quality: q,
    depth0: hipMid[2],
    debugScreen,
  };
}

/** Estimate nominal camera distance D0 from apparent torso size (metres). */
export function estimateDepth0(
  pose: RawPoseFrame,
  cam: CameraParams,
  modelTorsoLen: number,
): number {
  const a = pose.lm[LM.SHOULDER_L];
  const b = pose.lm[LM.SHOULDER_R];
  const c = pose.lm[LM.HIP_L];
  const d = pose.lm[LM.HIP_R];
  const mid = (p: Landmark, q: Landmark) => ({
    x: (p.x + q.x) / 2,
    y: (p.y + q.y) / 2,
  });
  const sm = mid(a, b);
  const hm = mid(c, d);
  // measure in height-normalised units (x_norm -> height units via aspect)
  const screen = Math.hypot(
    (sm.x - hm.x) * cam.videoAspect,
    sm.y - hm.y,
  );
  if (screen < 1e-4) return 2.5;
  // world torso from world landmarks (metric, hip origin)
  const wa = pose.wm[LM.SHOULDER_L];
  const wb = pose.wm[LM.SHOULDER_R];
  const wc = pose.wm[LM.HIP_L];
  const wd = pose.wm[LM.HIP_R];
  const wsm = { x: (wa.x + wb.x) / 2, y: (wa.y + wb.y) / 2 };
  const whm = { x: (wc.x + wd.x) / 2, y: (wc.y + wd.y) / 2 };
  const worldTorso = Math.hypot(wsm.x - whm.x, wsm.y - whm.y);
  void modelTorsoLen; // kept for API symmetry; depth0 only needs world/screen ratio
  const tanHalf = Math.tan(cam.fovV / 2);
  const fNormY = 0.5 / tanHalf;
  const depth = (fNormY * worldTorso) / screen;
  return Math.min(Math.max(depth, 0.7), 8);
}
