// arvision — person tracking (OpenCV HOG + EMA smoothing).
// HOG people detector ships with OpenCV (no external model files), then the
// chosen box is smoothed with an EMA so the armour anchor never jitters
// (mirrors the website's One-Euro smoothing intent).

#pragma once

#include <opencv2/opencv.hpp>

#include <cmath>
#include <vector>

namespace arvision {

struct PersonResult {
  bool found = false;
  cv::Rect box{};
  cv::Point2f center{};
  double apparentHeight = 0;  // px — scale proxy (like camTorso on the web)
};

class PersonTracker {
 public:
  PersonTracker() {
    hog_.setSVMDetector(cv::HOGDescriptor::getDefaultPeopleDetector());
  }

  PersonResult update(const cv::Mat& frame) {
    PersonResult out;
    std::vector<cv::Rect> found;
    hog_.detectMultiScale(frame, found, 0.0 /*hitThreshold*/,
                          cv::Size(8, 8) /*winStride*/,
                          cv::Size(16, 16) /*padding*/, 1.05 /*scale*/,
                          2.0 /*finalThreshold*/, false /*useMeanshift*/);

    const cv::Rect* best = nullptr;
    double bestArea = 0.0;
    for (const auto& r : found) {
      const double a = (double)r.width * (double)r.height;
      if (a > bestArea) {
        bestArea = a;
        best = &r;
      }
    }

    if (best) {
      // EMA-smooth centre + size (alpha 0.3) — no jitter on the anchor
      const double a = 0.3;
      const cv::Point2f c(best->x + best->width * 0.5f,
                          best->y + best->height * 0.5f);
      if (!has_) {
        emaCenter_ = c;
        emaSize_ = cv::Size2f((float)best->width, (float)best->height);
        has_ = true;
      } else {
        emaCenter_.x = (float)(a * c.x + (1 - a) * emaCenter_.x);
        emaCenter_.y = (float)(a * c.y + (1 - a) * emaCenter_.y);
        emaSize_.width =
            (float)(a * best->width + (1 - a) * emaSize_.width);
        emaSize_.height =
            (float)(a * best->height + (1 - a) * emaSize_.height);
      }
      misses_ = 0;
      out.found = true;
    } else if (has_ && ++misses_ <= 8) {
      // brief occlusion: keep last smoothed box (no flicker)
      out.found = true;
    } else {
      has_ = false;
      misses_ = 0;
      out.found = false;
    }

    if (out.found) {
      out.box = cv::Rect(
          (int)std::lround(emaCenter_.x - emaSize_.width * 0.5),
          (int)std::lround(emaCenter_.y - emaSize_.height * 0.5),
          (int)std::lround(emaSize_.width),
          (int)std::lround(emaSize_.height));
      out.center = emaCenter_;
      out.apparentHeight = emaSize_.height;
    }
    return out;
  }

 private:
  cv::HOGDescriptor hog_;
  cv::Point2f emaCenter_{};
  cv::Size2f emaSize_{};
  bool has_ = false;
  int misses_ = 0;
};

}  // namespace arvision
