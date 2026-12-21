# Iron Man MK — Real-Time AR Armour

A browser-based augmented-reality experience: the **front camera** shows you
live, and genuine 3D Iron Man armour — split into **31 attachable pieces** from
the author's own GLB — assembles onto your body, tracks you in real time, and
fires a 5-second palm repulsor when you hold an open palm toward the camera.

No APK, no native shell, no backend — one website.

---

## Run it

```bash
cd website
npm install
npm run dev        # dev server at http://localhost:3000  (binds 0.0.0.0)
# production (static export):
npm run build      # emits out/
npm run start      # serves out/ at http://localhost:3000
```

Open it on a phone (or desktop) over **HTTPS or localhost** — browsers only
allow `getUserMedia()` in a secure context. Press **INITIALIZE AR** and grant
camera permission.

## Deploy to GitHub Pages

`.github/workflows/deploy-pages.yml` builds the static export and publishes it
to GitHub Pages **on every push to `main`** — so it runs automatically right
after you merge the PR (or manually via *Actions → Deploy to GitHub Pages →
Run workflow*).

One-time setup after the first merge: **Settings → Pages → Build and
deployment → Source: GitHub Actions**. The site then appears at
`https://mhammedamazil-hub.github.io/AR-armor/` (the workflow injects that
sub-path as `NEXT_PUBLIC_BASE_PATH` at build time).

### Controls (gestures)

| Gesture | Effect |
| --- | --- |
| **Close one fist and hold ~0.6 s** | Toggle assembly: 31 pieces fly in on a wave-staggered choreography (pelvis → torso → arms → legs → helmet last) |
| **Fist again while armoured** | Detach — pieces release and scatter |
| **Extend an arm, open palm toward camera, hold 5 s** | Charge the repulsor (HUD charge bar) → fire a beam from your tracked 3D palm with screen flash + recoil |
| **Debug button (bottom-right)** | Overlay the pose skeleton, hands and palm markers |

---

## Structure

```
AR-armor/
├── website/                 Next.js app (the deliverable)
│   ├── app/                 layout, global CSS, page (controller)
│   ├── components/          HUD + debug overlay
│   ├── tracking/            MediaPipe loaders, One-Euro smoothing,
│   │                        skeleton reconstruction (camera-space 3D)
│   ├── gestures/            fist-hold / open-palm repulsor recognition
│   ├── rendering/           Babylon scene, armour rig (per-piece attach),
│   │                        repulsor effects, segmentation body-mask
│   ├── animations/          suit state machine + per-piece flight paths
│   └── public/assets/       armour.glb (31 pieces) + armour.json (rig meta)
├── python/                  Stage-1 utilities (GLB analysis + piece splitter)
├── cpp/                     arvision: fully C++17/OpenCV real-time tracker
│                            (gesture FSM mirrors the website constants;
│                            built + tested by .github/workflows/cpp-ci.yml)
└── _things/                 cloned source repo (not tracked; see below)
```

### How the armour is attached

1. **Stage 1 (Python)** — `python/prepare_armour.py` reads the source GLB
   (`low_poly_iron_man.glb` from
   [github.com/mhammedamazil-hub/Things](https://github.com/mhammedamazil-hub/Things)),
   finds welded connected components, cuts straddling triangles at anatomical
   planes (neck, elbows, knees, face), and writes **one node per piece** into
   `website/public/assets/armour.glb` plus `armour.json` (bone frames, joint
   anchors, cut planes, per-piece wave/overscale). Surface-area coverage is
   asserted at ~1e-16 relative error before the file is written.
2. **Runtime (TypeScript)** — MediaPipe Pose + Hand Landmarkers produce 2-D
   image landmarks + metric world landmarks; they are unprojected to
   camera-space 3-D (depth = D0 + world-z, D0 estimated from apparent torso
   size), smoothed with One-Euro filters, and assembled into **the same bone
   frames** used on the model side. Every piece's world matrix is
   `T(Pu)·Ru·S(scale·k)·Rm⁻¹·T(−Pm)` each frame, so the suit follows your body
   with correct front/side/rear orientation.
3. **Babylon.js** renders into a transparent canvas layered over the live video
   (mirrored, object-fit cover — the same mapping used for unprojection, so
   overlays land exactly on your body).

### Gestures → state machine

`UNARMOURED → ASSEMBLING → ARMOURED → DETACHING → UNARMOURED`

Each piece owns its spawn point, trajectory, spin and wave delay — pieces fly
independently, not as a rigid group. The repulsor charges only while armoured;
releasing the palm cancels the charge.

---

## Asset & licence

- Source model: `low_poly_iron_man.glb` — **CC-BY 4.0**, author *aneeqayounas*
  (Sketchfab), from the `mhammedamazil-hub/Things` repository. The split
  `armour.glb` preserves the original geometry, materials and textures
  verbatim; only node structure and plane cuts were added.
- MediaPipe models + WASM are loaded at runtime from Google's public buckets
  and the jsdelivr CDN (pinned version).
- The Babylon environment map is loaded from `assets.babylonjs.com`
  (optional — lighting still works without it).

---

## Verification status (honest)

| Item | Status |
| --- | --- |
| Stage 1 split into 31 pieces, area coverage | **Working** — verified in Python (rel. err ≤ 2.1e-16 per mesh) and by per-piece renders |
| Attachment math (frame layout, chain, rotation, origin, decompose) | **Working** — 7 numeric tests pass in Node (≤ 3.4e-6 error) |
| TypeScript compile + Next.js production build | **Working** — `tsc --noEmit` and `npm run build` both clean |
| Dev server serves page + `armour.glb` + `armour.json` | **Working** — verified with HTTP requests |
| Live camera + MediaPipe tracking on a real device | **Not verified here** — no camera/GPU browser exists in this sandbox; test on your phone |
| Suit assembly / repulsor gestures | **Implemented**, device-test pending (same reason) |
| Body segmentation undersuit | **Implemented** (loaded optionally; silently disabled if the model fails) |

Known limitations: MediaPipe pose is 2-D-driven depth (metric world-z on top of
an estimated base distance), so extreme distance changes can lag ~0.3 s; rapid
full-body turns may briefly hold the last pose.
