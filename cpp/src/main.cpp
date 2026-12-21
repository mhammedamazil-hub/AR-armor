// arvision — real-time AR-vision tracker (native, OpenCV).
//
// Modes:
//   ar_vision                     live webcam (camera 0)
//   ar_vision --camera 1          choose camera
//   ar_vision --video file.mp4    process a video file
//   ar_vision --selftest          synthetic end-to-end test (CI, no camera)
//   ar_vision --json              one JSON object per frame on stdout
//   ar_vision --headless          no GUI windows (CI / servers)
//   ar_vision --max-frames N      stop after N frames
//
// Pipeline per frame: skin mask -> hand (fingers/fist) -> HOG person ->
// ArControl state machine (identical constants to the website) -> HUD/JSON.

#include <opencv2/opencv.hpp>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>

#include "arvision/gesture.hpp"
#include "arvision/hand.hpp"
#include "arvision/person.hpp"
#include "arvision/skin.hpp"

using namespace arvision;

namespace {

struct Options {
  int camera = 0;
  std::string video;
  bool selftest = false;
  bool json = false;
  bool headless = false;
  int maxFrames = -1;
};

bool parseArgs(int argc, char** argv, Options& o) {
  for (int i = 1; i < argc; ++i) {
    const std::string a = argv[i];
    auto need = [&](int& dst) -> bool {
      if (i + 1 >= argc) return false;
      dst = std::atoi(argv[++i]);
      return true;
    };
    if (a == "--camera") {
      if (!need(o.camera)) return false;
    } else if (a == "--video") {
      if (i + 1 >= argc) return false;
      o.video = argv[++i];
    } else if (a == "--max-frames") {
      if (!need(o.maxFrames)) return false;
    } else if (a == "--selftest") {
      o.selftest = true;
    } else if (a == "--json") {
      o.json = true;
    } else if (a == "--headless") {
      o.headless = true;
    } else if (a == "--help" || a == "-h") {
      std::puts(
          "usage: ar_vision [--camera N] [--video FILE] [--selftest]\n"
          "                 [--json] [--headless] [--max-frames N]");
      std::exit(0);
    } else {
      std::fprintf(stderr, "unknown arg: %s\n", a.c_str());
      return false;
    }
  }
  return true;
}

// --- synthetic frames for --selftest -------------------------------------
// Phase A: open hand (palm + 5 long fingers) -> expect fingers >= 3
// Phase B: fist (single blob)               -> expect fist toggle event
cv::Mat synthFrame(int frame) {
  const bool open = frame < 25;
  cv::Mat img(480, 640, CV_8UC3, cv::Scalar(30, 30, 30));
  const cv::Scalar skin(95, 110, 150);  // BGR inside the YCrCb+HSV window
  const cv::Point c(320, 300);
  if (open) {
    cv::ellipse(img, c, cv::Size(58, 66), 0, 0, 360, skin, -1);
    // five long fingers, clear gaps -> deep convexity defects
    const int xs[5] = {-68, -34, 0, 34, 68};
    const int hs[5] = {80, 100, 110, 100, 80};
    for (int i = 0; i < 5; ++i) {
      const int top = c.y - 40 - hs[i];
      cv::rectangle(img,
                    cv::Rect(c.x + xs[i] - 10, top, 20, hs[i] + 45), skin,
                    -1);
    }
  } else {
    cv::ellipse(img, c, cv::Size(62, 60), 0, 0, 360, skin, -1);
  }
  // slight motion so optical paths stay exercised
  const int dx = (frame % 7) - 3;
  if (dx != 0) {
    cv::Mat shifted = cv::Mat::zeros(img.size(), img.type());
    img(cv::Rect(std::abs(dx), 0, img.cols - std::abs(dx), img.rows))
        .copyTo(shifted(cv::Rect(0, 0, img.cols - std::abs(dx), img.rows)));
    return shifted;
  }
  return img;
}

struct FrameStats {
  HandResult hand;
  PersonResult person;
  ControlResult ctl;
  cv::Mat mask;  // reused by the HUD inset (computed once per frame)
};

FrameStats processFrame(const cv::Mat& frame, ArControl& ctl,
                        PersonTracker& person, double dt) {
  FrameStats s;
  s.mask = skinMask(frame);
  s.hand = analyzeHand(frame, s.mask);
  s.person = person.update(frame);

  GestureInput in;
  in.dt = dt;
  if (s.hand.found) {
    in.fistScore = s.hand.fistScore;
    in.openScore = s.hand.openScore;
    // "arm extended" proxy: hand appears CLOSE (big apparent area) and open
    in.armExtended = s.hand.area > 6000.0 && s.hand.fingers >= 4;
  }
  s.ctl = ctl.update(in);
  return s;
}

void drawHud(cv::Mat& frame, const FrameStats& s, double fps,
             const cv::Mat& mask) {
  // skin mask inset (top-right)
  const int iw = 160, ih = 120;
  cv::Mat small, rgb;
  cv::resize(mask, small, cv::Size(iw, ih));
  cv::cvtColor(small, rgb, cv::COLOR_GRAY2BGR);
  cv::rectangle(frame, cv::Rect(frame.cols - iw - 4, 4, iw, ih),
                cv::Scalar(79, 243, 255), 1);
  rgb.copyTo(frame(cv::Rect(frame.cols - iw - 4, 4, iw, ih)));

  // hand skeleton
  if (s.hand.found) {
    cv::drawContours(frame, std::vector<std::vector<cv::Point>>{s.hand.contour},
                     -1, cv::Scalar(79, 243, 255), 2);
    if (!s.hand.hull.empty())
      cv::polylines(frame, s.hand.hull, true, cv::Scalar(120, 255, 120), 1);
    for (const auto& d : s.hand.defects) {
      cv::line(frame, s.hand.contour[d[0]], s.hand.contour[d[1]],
               cv::Scalar(80, 80, 255), 1);
      cv::circle(frame, s.hand.contour[d[2]], 3, cv::Scalar(80, 80, 255),
                 -1);
    }
    cv::circle(frame, s.hand.centroid, 5, cv::Scalar(255, 255, 255), -1);
  }

  // person box
  if (s.person.found) {
    cv::rectangle(frame, s.person.box, cv::Scalar(255, 180, 60), 2);
    cv::drawMarker(frame, s.person.center, cv::Scalar(255, 180, 60),
                   cv::MARKER_CROSS, 16, 1);
  }

  // text HUD (cinematic monospace-ish)
  int y = 24;
  auto line = [&](const std::string& t, cv::Scalar col) {
    cv::putText(frame, t, cv::Point(10, y), cv::FONT_HERSHEY_SIMPLEX, 0.55,
                cv::Scalar(0, 0, 0), 3, cv::LINE_AA);
    cv::putText(frame, t, cv::Point(10, y), cv::FONT_HERSHEY_SIMPLEX, 0.55,
                col, 1, cv::LINE_AA);
    y += 22;
  };
  line(std::string("STATE: ") + suitName(s.ctl.suit),
       s.ctl.suit == SuitState::Armoured ? cv::Scalar(120, 140, 255)
                                         : cv::Scalar(255, 243, 79));
  line("FIST: " + std::to_string((int)std::lround(s.ctl.fistScore * 100)) +
           "%  FINGERS: " + std::to_string(s.hand.found ? s.hand.fingers : -1),
       cv::Scalar(255, 255, 255));
  line(std::string("REPULSOR: ") + repulsorName(s.ctl.repulsor),
       cv::Scalar(79, 243, 255));
  line("PERSON: " + std::string(s.person.found ? "LOCKED" : "NONE") +
           "   FPS: " + std::to_string((int)std::lround(fps)),
       cv::Scalar(200, 200, 200));
  line(s.ctl.hint, cv::Scalar(190, 239, 255));

  // charge bar
  if (s.ctl.charge > 0.0) {
    const int bw = 300, bh = 14;
    const int bx = 10, by = frame.rows - 30;
    cv::rectangle(frame, cv::Rect(bx, by, bw, bh), cv::Scalar(40, 40, 40),
                  -1);
    cv::rectangle(frame, cv::Rect(bx, by, (int)(bw * s.ctl.charge), bh),
                  cv::Scalar(255, 200, 60), -1);
    cv::rectangle(frame, cv::Rect(bx, by, bw, bh), cv::Scalar(79, 243, 255),
                  1);
    cv::putText(frame, "REPULSOR", cv::Point(bx + 4, by - 6),
                cv::FONT_HERSHEY_SIMPLEX, 0.45, cv::Scalar(79, 243, 255), 1,
                cv::LINE_AA);
  }

  // assembling progress strip
  if (s.ctl.suit == SuitState::Assembling ||
      s.ctl.suit == SuitState::Detaching) {
    const int w = frame.cols - 20;
    cv::rectangle(frame, cv::Rect(10, 8, w, 6), cv::Scalar(50, 50, 50), -1);
    cv::rectangle(frame,
                  cv::Rect(10, 8, (int)(w * s.ctl.suitProgress), 6),
                  cv::Scalar(70, 180, 255), -1);
  }
}

void emitJson(const FrameStats& s, long long tMs, double fps) {
  std::printf(
      "{\"t\":%lld,\"fps\":%.1f,\"suit\":\"%s\",\"suitProgress\":%.2f,"
      "\"fist\":%.2f,\"fingers\":%d,\"repulsor\":\"%s\",\"charge\":%.2f,"
      "\"person\":",
      tMs, fps, suitName(s.ctl.suit), s.ctl.suitProgress, s.ctl.fistScore,
      s.hand.found ? s.hand.fingers : -1, repulsorName(s.ctl.repulsor),
      s.ctl.charge);
  if (s.person.found) {
    std::printf("[%d,%d,%d,%d]", s.person.box.x, s.person.box.y,
                s.person.box.width, s.person.box.height);
  } else {
    std::printf("null");
  }
  std::printf(",\"hand\":");
  if (s.hand.found) {
    std::printf("{\"x\":%.1f,\"y\":%.1f,\"area\":%.0f}", s.hand.centroid.x,
                s.hand.centroid.y, s.hand.area);
  } else {
    std::printf("null");
  }
  std::printf("}\n");
  std::fflush(stdout);
}

int runSelftest() {
  std::puts("== ar_vision selftest (synthetic end-to-end) ==");
  ArControl ctl;
  PersonTracker person;
  int openFrames = 0, openOk = 0, fistFrames = 0;
  bool toggled = false, fired = false, toggleDuringOpen = false;
  const double dt = 1.0 / 30.0;

  for (int f = 0; f < 90; ++f) {
    const cv::Mat frame = synthFrame(f);
    const FrameStats s = processFrame(frame, ctl, person, dt);
    if (f < 25) {
      ++openFrames;
      if (s.hand.found && s.hand.fingers >= 3) ++openOk;
      if (s.ctl.toggled) toggleDuringOpen = true;
    } else {
      ++fistFrames;
      if (s.ctl.toggled) toggled = true;
    }
    if (s.ctl.fired) fired = true;
    std::printf(
        "frame %02d  open=%d  fist=%.2f  state=%s  hold=%.2f\n", f,
        f < 25 ? 1 : 0, s.ctl.fistScore, suitName(s.ctl.suit), s.ctl.fistHold);
  }

  bool pass = true;
  auto check = [&](bool ok, const char* what) {
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what);
    if (!ok) pass = false;
  };
  check(openOk >= openFrames / 2,
        "open hand detected (>=3 fingers) on >=50% of open frames");
  check(!toggleDuringOpen, "no suit toggle while hand is open");
  check(toggled, "fist hold triggered a suit toggle");
  check(ctl.suit() == SuitState::Assembling,
        "suit state advanced to ASSEMBLING after toggle");
  (void)fired;   // charge needs armExtended (area) — geometry-dependent
  (void)fistFrames;
  std::puts(pass ? "== SELFTEST PASS ==" : "== SELFTEST FAIL ==");
  return pass ? 0 : 1;
}

}  // namespace

int main(int argc, char** argv) {
  Options opt;
  if (!parseArgs(argc, argv, opt)) return 2;

  if (opt.selftest) return runSelftest();

  cv::VideoCapture cap;
  if (!opt.video.empty()) {
    cap.open(opt.video);
  } else {
    cap.open(opt.camera);
  }
  if (!cap.isOpened()) {
    std::fprintf(stderr,
                 "error: cannot open %s\n",
                 opt.video.empty() ? "camera" : opt.video.c_str());
    return 2;
  }

  ArControl ctl;
  PersonTracker person;
  if (!opt.headless) cv::namedWindow("arvision", cv::WINDOW_NORMAL);

  using clock = std::chrono::steady_clock;
  auto last = clock::now();
  double fpsEma = 0.0;
  int frames = 0;
  long long t0 = 0;

  cv::Mat frame;
  while (cap.read(frame)) {
    if (frame.empty()) break;
    const auto now = clock::now();
    const double dtRaw =
        std::chrono::duration<double>(now - last).count();
    last = now;
    const double dt = std::clamp(dtRaw, 1e-3, 0.1);
    if (t0 == 0)
      t0 = std::chrono::duration_cast<std::chrono::milliseconds>(
               now.time_since_epoch())
               .count();
    const double fps = 1.0 / dt;
    fpsEma = fpsEma == 0.0 ? fps : 0.1 * fps + 0.9 * fpsEma;

    const FrameStats s = processFrame(frame, ctl, person, dt);

    if (opt.json) {
      const long long tMs =
          std::chrono::duration_cast<std::chrono::milliseconds>(
              now.time_since_epoch())
              .count() -
          t0;
      emitJson(s, tMs, fpsEma);
    }

    if (!opt.headless) {
      drawHud(frame, s, fpsEma, s.mask);
      cv::imshow("arvision", frame);
      const int k = cv::waitKey(1) & 0xFF;
      if (k == 27 || k == 'q') break;
    }

    ++frames;
    if (opt.maxFrames > 0 && frames >= opt.maxFrames) break;
  }

  if (!opt.headless) cv::destroyAllWindows();
  std::fprintf(stderr, "processed %d frames\n", frames);
  return 0;
}
