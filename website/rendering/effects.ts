// Repulsor effects: charging orb, fired beam, muzzle flash, recoil impulse.
// Everything lives in camera space (camera at origin) like the skeleton.

import {
  Scene,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  Color3,
  Vector3,
  Quaternion,
  GlowLayer,
} from "@babylonjs/core";
import type { Vec3 } from "../tracking/types";

export class RepulsorEffects {
  private orb: Mesh;
  private beam: Mesh;
  private muzzle: Mesh;
  private beamMat: StandardMaterial;
  private orbMat: StandardMaterial;

  private fireTimer = 0;
  private recoilMag = 0;
  private recoilDir: Vec3 = [0, 0, 1];
  private beamEnd = new Vector3(0, 0, 1);

  constructor(scene: Scene, glow: GlowLayer) {
    this.orb = MeshBuilder.CreateSphere("orb", { diameter: 1, segments: 12 }, scene);
    this.orbMat = new StandardMaterial("orbMat", scene);
    this.orbMat.emissiveColor = new Color3(0.35, 0.95, 1.0);
    this.orbMat.diffuseColor = Color3.Black();
    this.orbMat.alpha = 0.9;
    this.orb.material = this.orbMat;
    this.orb.setEnabled(false);
    this.orb.isPickable = false;

    this.beam = MeshBuilder.CreateCylinder(
      "beam",
      { diameter: 1, height: 1, tessellation: 16 },
      scene,
    );
    this.beamMat = new StandardMaterial("beamMat", scene);
    this.beamMat.emissiveColor = new Color3(0.6, 0.97, 1.0);
    this.beamMat.diffuseColor = Color3.Black();
    this.beamMat.alpha = 0.85;
    this.beamMat.backFaceCulling = false;
    this.beam.material = this.beamMat;
    this.beam.setEnabled(false);
    this.beam.isPickable = false;

    this.muzzle = MeshBuilder.CreateDisc("muzzle", { radius: 1, tessellation: 24 }, scene);
    const mm = new StandardMaterial("muzzleMat", scene);
    mm.emissiveColor = new Color3(0.8, 1.0, 1.0);
    mm.diffuseColor = Color3.Black();
    mm.alpha = 0.9;
    mm.backFaceCulling = false;
    this.muzzle.material = mm;
    this.muzzle.setEnabled(false);
    this.muzzle.isPickable = false;

    void glow;
  }

  /** Show/refresh the charging orb at the palm (null = hide). */
  setCharging(pos: Vec3 | null, frac: number) {
    if (!pos) {
      this.orb.setEnabled(false);
      return;
    }
    this.orb.setEnabled(true);
    this.orb.position.set(pos[0], pos[1], pos[2]);
    const s = 0.03 + 0.055 * Math.min(1, frac);
    this.orb.scaling.set(s, s, s);
    const pulse = 0.75 + 0.25 * Math.sin(performance.now() / 90);
    this.orbMat.emissiveColor = new Color3(0.3 * pulse, 0.95 * pulse, 1.0 * pulse);
  }

  /** Fire! Beam from palm toward the camera + recoil impulse. */
  fire(pos: Vec3) {
    this.fireTimer = 0.32;
    const l = Math.hypot(pos[0], pos[1], pos[2]) || 1;
    // beam direction: from palm toward camera (origin)
    const dir: Vec3 = [-pos[0] / l, -pos[1] / l, -pos[2] / l];
    // recoil pushes the arm away from the target (camera)
    this.recoilDir = [pos[0] / l, pos[1] / l, pos[2] / l];
    this.recoilMag = 0.085;

    const end = new Vector3(
      pos[0] * 0.12,
      pos[1] * 0.12,
      Math.max(0.12, pos[2] * 0.12),
    );
    this.beamEnd.copyFrom(end);
    const from = new Vector3(pos[0], pos[1], pos[2]);
    const len = Vector3.Distance(from, end);
    const mid = from.add(end.scale(0.5));
    this.beam.position.copyFrom(mid);
    const d = end.subtract(from).normalize();
    Quaternion.FromUnitVectorsToRef(Vector3.Up(), d, this._q);
    this.beam.rotationQuaternion = this._q;
    this.beam.scaling.set(0.05, len, 0.05);
    this.beam.setEnabled(true);

    this.muzzle.position.copyFrom(from);
    const camDir = from.normalize(); // faces the camera
    Quaternion.FromUnitVectorsToRef(Vector3.Forward(), camDir, this._q2);
    this.muzzle.rotationQuaternion = this._q2;
    this.muzzle.scaling.set(0.16, 0.16, 0.16);
    this.muzzle.setEnabled(true);
  }

  private _q = new Quaternion();
  private _q2 = new Quaternion();

  /** Advance timers; returns the current camera-space recoil offset. */
  update(dt: number): Vec3 {
    if (this.fireTimer > 0) {
      this.fireTimer -= dt;
      const u = Math.max(0, this.fireTimer / 0.32);
      // beam fades + widens slightly
      this.beamMat.alpha = 0.85 * u;
      const w = 0.05 * (1 + (1 - u) * 1.6);
      this.beam.scaling.x = w;
      this.beam.scaling.z = w;
      this.muzzle.scaling.set(0.16 * (0.4 + u), 0.16 * (0.4 + u), 0.16);
      (this.muzzle.material as StandardMaterial).alpha = 0.9 * u;
      if (this.fireTimer <= 0) {
        this.beam.setEnabled(false);
        this.muzzle.setEnabled(false);
      }
    }
    // recoil impulse decay
    if (this.recoilMag > 1e-4) {
      this.recoilMag *= Math.exp(-7.5 * dt);
    } else {
      this.recoilMag = 0;
    }
    return [
      this.recoilDir[0] * this.recoilMag,
      this.recoilDir[1] * this.recoilMag,
      this.recoilDir[2] * this.recoilMag,
    ];
  }

  /** Screen-flash handled by the DOM (page.tsx); this is only the 3D part. */
  get firing(): boolean {
    return this.fireTimer > 0;
  }

  get beamTip(): Vec3 {
    return [this.beamEnd.x, this.beamEnd.y, this.beamEnd.z];
  }
}
