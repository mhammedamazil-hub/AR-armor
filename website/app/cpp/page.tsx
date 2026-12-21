// /cpp — showcase page for the native C++ tracker (repo: cpp/).
// Static server component: no client hooks, no 3D, zero impact on the
// main AR app. Lives at its own link, separate from the AR experience.

import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "arvision — Native C++ Tracker | IRON MAN AR",
  description:
    "Fully C++17/OpenCV real-time vision tracker: skin mask, convexity-defect hand analysis, HOG person tracking, website-identical gesture state machines.",
};

const mono = '"SF Mono", "Roboto Mono", Menlo, Consolas, monospace';

const card: React.CSSProperties = {
  background: "rgba(4, 10, 14, 0.85)",
  border: "1px solid rgba(79, 243, 255, 0.3)",
  borderRadius: 6,
  padding: "16px 18px",
};

const h2: React.CSSProperties = {
  fontSize: 13,
  letterSpacing: "0.3em",
  color: "#4ff3ff",
  marginBottom: 10,
  textTransform: "uppercase",
};

const pre: React.CSSProperties = {
  ...card,
  fontFamily: mono,
  fontSize: 12.5,
  lineHeight: 1.7,
  color: "#bfefff",
  overflowX: "auto",
  whiteSpace: "pre",
};

const th: React.CSSProperties = {
  textAlign: "left",
  padding: "7px 10px",
  borderBottom: "1px solid rgba(79, 243, 255, 0.25)",
  color: "#4ff3ff",
  fontSize: 12,
  letterSpacing: "0.1em",
};

const td: React.CSSProperties = {
  padding: "7px 10px",
  borderBottom: "1px solid rgba(79, 243, 255, 0.08)",
  fontSize: 13,
  color: "#cfeef7",
  verticalAlign: "top",
};

export default function CppPage() {
  return (
    <main
      style={{
        minHeight: "100vh",
        background:
          "radial-gradient(ellipse at 50% 0%, #0a1622 0%, #04070b 70%)",
        color: "#d7faff",
        fontFamily: mono,
        padding: "clamp(16px, 4vw, 48px)",
        boxSizing: "border-box",
      }}
    >
      <div style={{ maxWidth: 880, margin: "0 auto" }}>
        <header style={{ marginBottom: 26 }}>
          <div style={{ fontSize: 12, letterSpacing: "0.35em", color: "#1d6d78" }}>
            IRON MAN AR · REPOSITORY
          </div>
          <h1
            style={{
              fontSize: "clamp(22px, 5vw, 36px)",
              letterSpacing: "0.22em",
              margin: "8px 0 6px",
              color: "#4ff3ff",
              textShadow: "0 0 18px rgba(79,243,255,.45)",
            }}
          >
            ARVISION // NATIVE C++
          </h1>
          <div style={{ fontSize: 13, letterSpacing: "0.14em", color: "#7fa8b5" }}>
            C++17 · OPENCV · CMAKE — REAL-TIME TRACKER, SEPARATE FROM THE
            BROWSER APP
          </div>
        </header>

        <nav style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 24 }}>
          <a href="../" style={linkBtn}>
            ← BACK TO AR APP
          </a>
          <a
            href="https://github.com/mhammedamazil-hub/AR-armor/tree/main/cpp"
            style={linkBtn}
          >
            SOURCE ON GITHUB
          </a>
          <a
            href="https://github.com/mhammedamazil-hub/AR-armor/actions/workflows/cpp-ci.yml"
            style={linkBtn}
          >
            CI WORKFLOW
          </a>
        </nav>

        <section style={{ ...card, marginBottom: 18 }}>
          <div style={h2}>What it is</div>
          <p style={{ fontSize: 14, lineHeight: 1.8, margin: 0 }}>
            A second, independent implementation of this repo&apos;s vision
            layer — <strong>fully C++</strong>, running natively on your
            webcam with OpenCV. The gesture and suit state machines are a
            direct port of the website&apos;s logic with{" "}
            <strong>identical constants</strong> (fist hysteresis 0.60/0.40,
            0.55 s hold, 2.4 s cooldown, 5 s repulsor charge), so behaviour
            learned here matches the AR app. The Python utilities and the
            browser 3D app are untouched.
          </p>
        </section>

        <section style={{ ...card, marginBottom: 18 }}>
          <div style={h2}>Pipeline (per frame)</div>
          <pre style={pre}>
{`frame
 ├─ skin mask ......... HSV ∩ YCrCb + morphology open→close   [skin.hpp]
 ├─ hand .............. contour → hull → defects → fingers     [hand.hpp]
 │                      depth>10px, valley angle<90° → fist/open score
 ├─ person ............ HOG people detector + EMA box          [person.hpp]
 ├─ control ........... ArControl FSM (website-identical)      [gesture.hpp]
 └─ output ............ HUD window  |  --json JSONL stream     [main.cpp]`}
          </pre>
        </section>

        <section style={{ ...card, marginBottom: 18 }}>
          <div style={h2}>Build & run</div>
          <pre style={pre}>
{`# deps: cmake g++ libopencv-dev
cmake -S cpp -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
ctest --test-dir build --output-on-failure

./build/ar_vision                  # webcam 0, GUI
./build/ar_vision --camera 1       # choose camera
./build/ar_vision --video clip.mp4 # file input
./build/ar_vision --json --headless # JSONL on stdout
./build/ar_vision --selftest       # synthetic end-to-end test`}
          </pre>
        </section>

        <section style={{ ...card, marginBottom: 18 }}>
          <div style={h2}>Status (honest)</div>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={th}>Item</th>
                <th style={th}>Status</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={td}>Core FSM tests (19 assertions)</td>
                <td style={{ ...td, color: "#7dff9b" }}>
                  PASS — ran locally (g++ 12, no OpenCV needed)
                </td>
              </tr>
              <tr>
                <td style={td}>CMake build of the OpenCV app</td>
                <td style={{ ...td, color: "#7dff9b" }}>
                  PASS — GitHub Actions (cpp-ci.yml), every PR/push
                </td>
              </tr>
              <tr>
                <td style={td}>Synthetic end-to-end selftest</td>
                <td style={{ ...td, color: "#7dff9b" }}>
                  PASS — open hand → fist through the real pipeline in CI
                </td>
              </tr>
              <tr>
                <td style={td}>Live webcam on the sandbox</td>
                <td style={{ ...td, color: "#ffb347" }}>
                  NOT POSSIBLE here (no camera device) — run on your machine
                </td>
              </tr>
              <tr>
                <td style={td}>Website / 3D armour</td>
                <td style={{ ...td, color: "#7dff9b" }}>
                  Untouched by this project — main AR app unaffected
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        <section style={{ ...card, marginBottom: 18 }}>
          <div style={h2}>JSONL output (--json)</div>
          <pre style={pre}>
{`{"t":1234,"fps":29.5,"suit":"ARMOURED","suitProgress":1.0,"fist":0.00,
 "fingers":5,"repulsor":"charging","charge":0.42,
 "person":[240,80,180,320],"hand":{"x":318.4,"y":297.1,"area":9214}}`}
          </pre>
        </section>

        <footer
          style={{
            marginTop: 26,
            fontSize: 11.5,
            letterSpacing: "0.1em",
            color: "#54757f",
            lineHeight: 1.9,
          }}
        >
          C++ sources: repository <code>cpp/</code> — references from the
          computer-vision skill library listed in{" "}
          <code>cpp/REFERENCES.md</code>.
          <br />
          The browser AR experience lives at the{" "}
          <a href="../" style={{ color: "#4ff3ff" }}>
            main link
          </a>{" "}
          — this page is intentionally a separate URL.
        </footer>
      </div>
    </main>
  );
}

const linkBtn: React.CSSProperties = {
  display: "inline-block",
  fontFamily: mono,
  fontSize: 12,
  letterSpacing: "0.16em",
  padding: "10px 16px",
  color: "#4ff3ff",
  background: "rgba(10, 24, 32, 0.9)",
  border: "1px solid rgba(79, 243, 255, 0.35)",
  borderRadius: 4,
  textDecoration: "none",
  textTransform: "uppercase",
};
