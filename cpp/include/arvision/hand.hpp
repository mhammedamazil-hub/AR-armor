// arvision — hand analysis (OpenCV).
// Contour -> convex hull -> convexity defects -> extended-finger count.
// Practices from the referenced skill library (see REFERENCES.md):
//   * findContours input must be binary, white object on black background
//     (the skin mask already is; clone defensively — findContours may
//     modify its input)
//   * candidate selection prefers the most "finger-like" contour (most
//     deep defects) so a face/neck blob doesn't hijack the hand
//   * defect gating: depth in pixels (OpenCV stores depth*256) + interior
//     angle < 90° so shallow noise valleys don't count as fingers

#pragma once

#include <opencv2/opencv.hpp>

#include <algorithm>
#include <cmath>
#include <vector>

namespace arvision {

struct HandResult {
  bool found = false;
  int fingers = 0;        // 0..5 extended fingers
  double fistScore = 0;   // 1 - fingers/5  (1 = closed fist)
  double openScore = 0;   // fingers/5      (1 = all fingers extended)
  double area = 0;        // contour area (px^2) — apparent size / depth proxy
  cv::Point2f centroid{};
  std::vector<cv::Point> contour;  // full-res, for debug drawing
  std::vector<cv::Point> hull;     // full-res, for debug drawing
  std::vector<cv::Vec4i> defects;  // filtered defects, for debug drawing
};

inline HandResult analyzeHand(const cv::Mat& /*frameBgr*/, const cv::Mat& mask) {
  HandResult r;
  if (mask.empty()) return r;

  // findContours: binary white-on-black (guaranteed by skinMask); clone
  // because the API may modify its input.
  cv::Mat input = mask.clone();
  std::vector<std::vector<cv::Point>> contours;
  cv::findContours(input, contours, cv::RETR_EXTERNAL, cv::CHAIN_APPROX_SIMPLE);

  const double frameArea = (double)mask.cols * (double)mask.rows;
  const double minArea = 800.0;
  const double maxArea = 0.25 * frameArea;

  // Pass 1: score candidates by defect count (hand-like) then area.
  size_t bestIdx = 0;
  double bestArea = 0.0;
  int bestDefects = -1;
  bool have = false;
  for (size_t i = 0; i < contours.size(); ++i) {
    const double a = cv::contourArea(contours[i]);
    if (a < minArea || a > maxArea || contours[i].size() < 5) continue;
    std::vector<int> hullIdx;
    cv::convexHull(contours[i], hullIdx, false /*clockwise*/, false);
    int dcount = 0;
    if (hullIdx.size() >= 4) {
      std::vector<cv::Vec4i> d;
      cv::convexityDefects(contours[i], hullIdx, d);
      dcount = (int)d.size();
    }
    if (!have || dcount > bestDefects ||
        (dcount == bestDefects && a > bestArea)) {
      have = true;
      bestIdx = i;
      bestArea = a;
      bestDefects = dcount;
    }
  }
  if (!have) return r;

  const auto& c = contours[bestIdx];

  // Pass 2: filtered defects -> finger count
  std::vector<int> hullIdx;
  cv::convexHull(c, hullIdx, false, false);
  std::vector<cv::Vec4i> raw;
  if (hullIdx.size() >= 4) cv::convexityDefects(c, hullIdx, raw);

  const double kMinDepthPx = 10.0;    // valleys deeper than this = finger gaps
  const double kMaxAngleDeg = 90.0;   // interior angle at the valley
  int good = 0;
  for (const auto& d : raw) {
    const double depth = d[3] / 256.0;  // OpenCV fixed-point depth
    if (depth < kMinDepthPx) continue;
    const cv::Point& s = c[d[0]];
    const cv::Point& e = c[d[1]];
    const cv::Point& f = c[d[2]];
    const double ax = s.x - f.x, ay = s.y - f.y;
    const double bx = e.x - f.x, by = e.y - f.y;
    const double na = std::hypot(ax, ay), nb = std::hypot(bx, by);
    if (na < 1e-6 || nb < 1e-6) continue;
    const double cosang =
        std::clamp((ax * bx + ay * by) / (na * nb), -1.0, 1.0);
    const double ang = std::acos(cosang) * 180.0 / CV_PI;
    if (ang < kMaxAngleDeg) {
      ++good;
      r.defects.push_back(d);
    }
  }
  // n defects between n+1 fingers
  r.fingers = good == 0 ? 0 : std::min(5, good + 1);

  const cv::Moments m = cv::moments(c);
  if (m.m00 > 1e-6) {
    r.centroid = cv::Point2f((float)(m.m10 / m.m00), (float)(m.m01 / m.m00));
  }

  cv::convexHull(c, r.hull);
  r.contour = c;
  r.area = bestArea;
  r.found = true;
  r.fistScore = 1.0 - (double)r.fingers / 5.0;
  r.openScore = (double)r.fingers / 5.0;
  return r;
}

}  // namespace arvision
