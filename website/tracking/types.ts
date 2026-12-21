// Shared types for tracking / rendering.

export type Vec3 = [number, number, number];

export interface Landmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
  presence?: number;
}

export interface PieceMeta {
  id: string;
  group: string;
  side: string;
  bone: string;
  wave: number;
  k: number;
  tris: number;
  center: Vec3;
  bbox: { min: Vec3; max: Vec3 };
}

export interface ArmourMeta {
  source: {
    repo: string;
    file: string;
    title: string;
    author: string;
    license: string;
    originalMeshes: string[];
    materials: string[];
    triangles: number;
    islands: number;
    skins: number;
    animations: number;
  };
  frame: {
    up: Vec3;
    right: Vec3;
    forward: Vec3;
    height: number;
    bounds: { min: Vec3; max: Vec3 };
  };
  joints: Record<string, Vec3>;
  bones: Record<string, { P: Vec3; D: Vec3 }>;
  bonesModel: Record<string, number[][]>;
  pieces: PieceMeta[];
  cutPlanes: Record<string, number>;
  headBone: { earShoulderFrac: number; shoulderHeadFrac: number };
}

/** A rigid frame: origin + orthonormal axes (columns X, Y, Z). */
export interface BoneFrame {
  origin: Vec3;
  x: Vec3;
  y: Vec3;
  z: Vec3;
}

/** Result of skeleton reconstruction for one frame. */
export interface TrackedSkeleton {
  /** 3D joints in camera space (camera at origin, looking +Z, metres). */
  joints: Record<string, Vec3>;
  /** Per-bone frames in camera space, built with the same convention as the model. */
  bones: Record<string, BoneFrame>;
  /** Global similarity scale: model metres -> camera metres. */
  scale: number;
  /** Body facing direction (unit, camera space). */
  forward: Vec3;
  /** Estimated body centre (hip midpoint) in camera space. */
  center: Vec3;
  /** true when the nose is closer to camera than hips (facing camera). */
  facingCamera: boolean;
  /** Mean visibility of key pose landmarks (0..1). */
  quality: number;
  /** palm centre positions from hand landmarker (camera space), if any. */
  palms: { pos: Vec3; score: number; index: number }[];
  /** Normalised hand landmarks for gesture analysis (raw image space). */
  handLandmarks: { landmarks: Landmark[]; score: number }[];
}

export type ArmState =
  | "idle"
  | "charging"
  | "firing"
  | "cooldown"
  | "blocked";

export type SuitState =
  | "UNARMOURED"
  | "ASSEMBLING"
  | "ARMOURED"
  | "DETACHING";

export interface GestureStatus {
  fistHold: number; // 0..1 progress toward trigger
  fistArmed: boolean;
  /** smoothed fist confidence 0..1 (drives HUD readout + hysteresis) */
  fistScore: number;
  repulsorCharge: number; // 0..1
  repulsorState: ArmState;
  hint: string;
}
