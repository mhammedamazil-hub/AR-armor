# arvision — fully C++ real-time vision tracker

A **native C++17 / OpenCV** real-time tracking program — the second,
independent implementation of this repo's vision layer (the Python
utilities in `python/` and the browser app in `website/` are untouched).

It runs the same gesture/suit state machines as the website with
**byte-identical constants** (`include/arvision/gesture.hpp` vs
`website/gestures/index.ts`), so behaviour learned here matches the web app.

## What it does (real time)

```
camera / video frame
  → skin mask (HSV ∩ YCrCb + morphology)          [skin.hpp]
  → hand contour → convex hull → defects          [hand.hpp]
      → extended-finger count → fist/open score
  → HOG person detector + EMA-smoothed box        [person.hpp]
  → ArControl FSM: fist-hold toggle, 5 s repulsor [gesture.hpp]
  → HUD overlay / JSONL stream                    [src/main.cpp]
```

| Feature | Detail |
| --- | --- |
| Hand tracking | convexity defects: depth > 10 px, valley angle < 90°, best (most finger-like) contour wins over face/neck blobs |
| Fist detection | fingers → score → EMA(0.45) + hysteresis 0.60/0.40 — same numbers as the website |
| Suit FSM | UNARMOURED → ASSEMBLING (3.4 s) → ARMOURED → DETACHING (2.4 s) → … |
| Repulsor | arm extended + open palm held 0.3 s → 5 s charge → fire; break = cancel |
| Person anchor | OpenCV HOG people detector (ships with OpenCV, no model files) + EMA smoothing |
| Output | HUD window, or `--json` (one JSON object per frame), or both |

## Build

```bash
# deps (Debian/Ubuntu): cmake g++ libopencv-dev
cmake -S cpp -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
ctest --test-dir build --output-on-failure   # core tests + selftest
```

Without OpenCV installed, the core state-machine tests still build and run;
only the camera app is skipped.

## Run

```bash
./build/ar_vision                     # webcam 0, GUI
./build/ar_vision --camera 1          # choose camera
./build/ar_vision --video clip.mp4    # file input
./build/ar_vision --json --headless   # JSONL on stdout, no windows
./build/ar_vision --selftest          # synthetic end-to-end test
```

Keys in the GUI: `q` / `ESC` quit.

### JSON line format

```json
{"t":1234,"fps":29.5,"suit":"ARMOURED","suitProgress":1.0,"fist":0.00,
 "fingers":5,"repulsor":"charging","charge":0.42,
 "person":[240,80,180,320],"hand":{"x":318.4,"y":297.1,"area":9214}}
```

## Tests & CI

- `tests/test_core.cpp` — 19 assertions over the FSM (hysteresis band, hold
  timing, cooldown, charge/cancel/fire, suit transitions). Runs anywhere,
  no OpenCV required.
- `--selftest` — synthetic open-hand → fist video run through the **full**
  OpenCV pipeline (mask → defects → FSM); asserts fingers detected while
  open, no premature toggle, toggle + ASSEMBLING after the fist.
- `.github/workflows/cpp-ci.yml` — on every PR/push: apt-installs OpenCV,
  CMake build, runs both test suites.

### Status (honest)

| Item | Status |
| --- | --- |
| Core FSM tests (19 assertions) | **Working** — compiled & passed locally (g++ 12, no OpenCV needed) |
| CMake build + full OpenCV app | **Verified in CI** (this sandbox has no root/apt for libopencv-dev) |
| Synthetic end-to-end selftest | **Verified in CI** |
| Live webcam on this sandbox | **Not possible** — no camera device here; use `--camera N` on your machine |
| Website / 3D armour | **Untouched** by this project |

## Layout

```
cpp/
├── CMakeLists.txt
├── include/arvision/
│   ├── gesture.hpp    # FSM (pure C++, mirrors website constants)
│   ├── skin.hpp       # HSV∩YCrCb skin mask + morphology
│   ├── hand.hpp       # contour → defects → finger count
│   └── person.hpp     # HOG people detector + EMA box
├── src/main.cpp       # camera/video/selftest loop, HUD, JSONL
├── tests/test_core.cpp
├── REFERENCES.md      # skill sources used (the links you provided)
└── README.md
```

See `REFERENCES.md` for the computer-vision skill sources this project
applies, and which of them were reachable from this environment.
