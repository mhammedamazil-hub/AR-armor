// Armour rig: loads armour.glb (one mesh per piece) + armour.json metadata and
// attaches every piece to a tracked bone frame each frame.
//
// Attachment math (column form):  q = T(Pu) · Ru · S(s·k) · Rm⁻¹ · T(-Pm) · p
// Babylon applies `A.multiply(B)` as A first, so the chain is written in
// application order (first applied leftmost).

import {
  SceneLoader,
  Matrix,
  Vector3,
  Quaternion,
  AbstractMesh,
  Scene,
  Color3,
} from "@babylonjs/core";
import type { ArmourMeta, BoneFrame, PieceMeta, Vec3 } from "../tracking/types";
import type { SkeletonOut } from "../tracking/skeleton";
import { flightLocal, type PieceAnim } from "../animations/assembly";

interface PieceEntry {
  mesh: AbstractMesh;
  meta: PieceMeta;
  /** model bone rotation (basis columns) + origin */
  rm: Matrix;
  pInv: Matrix;
}

function basisToMatrix(X: Vec3, Y: Vec3, Z: Vec3): Matrix {
  // TransformCoordinates reads: q_x = x*m0 + y*m4 + z*m8 + m12 ...
  // For q = R·v with R's columns = X, Y, Z this requires m = row-major
  // dump of [X; Y; Z] (i.e. X occupies m0..m2, Y m4..m6, Z m8..m10).
  return Matrix.FromValues(
    X[0], X[1], X[2], 0,
    Y[0], Y[1], Y[2], 0,
    Z[0], Z[1], Z[2], 0,
    0, 0, 0, 1,
  );
}

function frameToMatrix(f: BoneFrame): Matrix {
  return basisToMatrix(f.x, f.y, f.z);
}

export class ArmourRig {
  meta!: ArmourMeta;
  pieces = new Map<string, PieceEntry>();
  pieceIds: string[] = [];
  ready = false;

  async load(
    scene: Scene,
    // respects GitHub Pages project sub-path (empty for local builds)
    baseUrl = `${process.env.NEXT_PUBLIC_BASE_PATH || ""}/assets/`,
    file = "armour.glb",
  ) {
    const metaRes = await fetch(`${baseUrl}armour.json`);
    if (!metaRes.ok) throw new Error(`armour.json: HTTP ${metaRes.status}`);
    this.meta = (await metaRes.json()) as ArmourMeta;

    const res = await SceneLoader.ImportMeshAsync("", baseUrl, file, scene);
    const byName = new Map<string, AbstractMesh>();
    for (const m of res.meshes) {
      if (!m.name && m.name !== "__root__") continue;
      if (m.name && m.name !== "__root__") byName.set(m.name, m);
      const parentName = m.parent?.name;
      if (parentName && parentName !== "__root__" && !byName.has(parentName)) {
        byName.set(parentName, m);
      }
    }

    for (const pm of this.meta.pieces) {
      const mesh = byName.get(pm.id);
      if (!mesh) {
        console.warn("[armour] missing mesh for piece", pm.id);
        continue;
      }
      mesh.setEnabled(false);
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.doNotSyncBoundingInfo = true;
      const bone = this.meta.bones[pm.bone];
      const bm = this.meta.bonesModel[pm.bone];
      if (!bone || !bm) {
        console.warn("[armour] missing bone data for", pm.bone);
        continue;
      }
      // bonesModel rows: row_i = (X_i, Y_i, Z_i, P_i) in column-math layout
      const X: Vec3 = [bm[0][0], bm[1][0], bm[2][0]];
      const Y: Vec3 = [bm[0][1], bm[1][1], bm[2][1]];
      const Z: Vec3 = [bm[0][2], bm[1][2], bm[2][2]];
      const P: Vec3 = [bm[0][3], bm[1][3], bm[2][3]];
      const rm = basisToMatrix(X, Y, Z);
      const pInv = Matrix.Translation(-P[0], -P[1], -P[2]);
      this.pieces.set(pm.id, { mesh, meta: pm, rm, pInv });
      this.pieceIds.push(pm.id);
    }

    this.tuneMaterials(res.meshes);
    this.ready = true;
    return this;
  }

  private tuneMaterials(meshes: AbstractMesh[]) {
    const seen = new Set<string>();
    for (const m of meshes) {
      const mat = m.material;
      if (!mat || seen.has(mat.name)) continue;
      seen.add(mat.name);
      if (mat.name.includes("001")) {
        // emissive parts: arc reactor, eyes, palm repulsors -> icy cyan-white
        (mat as unknown as { emissiveColor: Color3 }).emissiveColor = new Color3(
          0.45,
          0.9,
          1.0,
        );
      }
      const anyMat = mat as unknown as { metallic?: number };
      if (typeof anyMat.metallic === "number") {
        anyMat.metallic = Math.min(1, anyMat.metallic * 1.15);
      }
    }
  }

  setVisible(v: boolean) {
    for (const p of this.pieces.values()) p.mesh.setEnabled(v);
  }

  /**
   * Recompute world matrices for every piece.
   * @param sk current skeleton (bone frames in camera space)
   * @param flights current flight animations (empty map = all attached)
   * @param t seconds
   * @param recoil extra camera-space nudge applied to hands/forearms
   * @param opts.globalScale uniform scale of the whole assembled suit about
   *        opts.center (default 1) — used to make the armour cover the real
   *        body (e.g. 1.5 => suit renders 1.5x the tracked body)
   * @param opts.center pivot for the global scale (defaults to body centre)
   */
  update(
    sk: SkeletonOut,
    flights: Map<string, PieceAnim>,
    t: number,
    recoil: Vec3 = [0, 0, 0],
    opts: { globalScale?: number; center?: Vec3 } = {},
  ) {
    if (!this.ready) return;
    const s = sk.scale;
    const g = opts.globalScale && opts.globalScale > 0 ? opts.globalScale : 1;
    const C: Vec3 = opts.center ?? sk.center;
    const hasRecoil = recoil[0] || recoil[1] || recoil[2];
    const recoilM = hasRecoil
      ? Matrix.Translation(recoil[0], recoil[1], recoil[2])
      : null;
    const toC = Matrix.Translation(-C[0], -C[1], -C[2]);
    const backC = Matrix.Translation(C[0], C[1], C[2]);
    const gScale = Matrix.Scaling(g, g, g);

    for (const [id, entry] of this.pieces) {
      const rt = sk.bones[entry.meta.bone];
      if (!rt) continue;

      // attach chain, application order left -> right
      const ru = frameToMatrix(rt);
      const k = entry.meta.k;
      const sc = Matrix.Scaling(s * k, s * k, s * k);
      const pu = Matrix.Translation(
        rt.origin[0],
        rt.origin[1],
        rt.origin[2],
      );
      const rmInv = entry.rm.invert(); // rotation inverse (transpose for rigid)
      const attach = entry.pInv
        .multiply(rmInv)
        .multiply(sc)
        .multiply(ru)
        .multiply(pu);

      // flight local (rotate then translate)
      const fl = flights.get(id);
      let local: Matrix | null = null;
      if (fl) {
        const f = flightLocal(fl, t);
        if (f) {
          const rot = Matrix.RotationAxis(
            new Vector3(f.axis[0], f.axis[1], f.axis[2] || 0),
            f.angle,
          );
          const trans = Matrix.Translation(f.offset[0], f.offset[1], f.offset[2]);
          local = rot.multiply(trans); // rotation first, then offset
        }
      }

      let world = local ? local.multiply(attach) : attach;
      if (g !== 1) {
        // uniform scale of the whole suit about the body centre keeps every
        // piece-to-piece seam intact while growing the silhouette (1.5x cover)
        world = world.multiply(toC).multiply(gScale).multiply(backC);
      }
      if (recoilM && (id.startsWith("hand_") || id.startsWith("forearm_") || id.startsWith("elbow_"))) {
        world = world.multiply(recoilM); // nudge last, in camera space
      }
      // Babylon has no public setWorldMatrix: decompose to TRS (exact for our
      // rigid + uniform-scale form) and let Babylon rebuild the world matrix.
      if (world.decompose(this._s, this._q, this._t)) {
        const m = entry.mesh;
        m.position.copyFrom(this._t);
        if (!m.rotationQuaternion) m.rotationQuaternion = this._q.clone();
        else m.rotationQuaternion.copyFrom(this._q);
        m.scaling.copyFrom(this._s);
      }
    }
  }

  private _s = new Vector3();
  private _q = new Quaternion();
  private _t = new Vector3();
}
