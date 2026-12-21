// arvision — skin segmentation (OpenCV).
// Practices applied from the referenced skill library (see REFERENCES.md):
//   * combine HSV hue windows AND YCrCb chroma bounds for precision
//   * morphology structuring element: larger than noise, smaller than the
//     hand (aeren23 morphology skill)
//   * OPEN then CLOSE, in that order (speckle out, holes filled)

#pragma once

#include <opencv2/opencv.hpp>

namespace arvision {

inline cv::Mat skinMask(const cv::Mat& bgr) {
  cv::Mat hsv, ycrcb;
  cv::cvtColor(bgr, hsv, cv::COLOR_BGR2HSV);
  cv::cvtColor(bgr, ycrcb, cv::COLOR_BGR2YCrCb);

  cv::Mat hue1, hue2, hs;
  // wrapped hue window for skin (two ranges OR-ed)
  cv::inRange(hsv, cv::Scalar(0, 60, 40), cv::Scalar(25, 255, 255), hue1);
  cv::inRange(hsv, cv::Scalar(160, 60, 40), cv::Scalar(180, 255, 255), hue2);
  cv::bitwise_or(hue1, hue2, hs);

  // YCrCb chroma bounds (classic skin plane)
  cv::Mat yc;
  cv::inRange(ycrcb, cv::Scalar(0, 133, 77), cv::Scalar(255, 177, 127), yc);

  cv::Mat mask;
  cv::bitwise_and(hs, yc, mask);

  cv::morphologyEx(
      mask, mask, cv::MORPH_OPEN,
      cv::getStructuringElement(cv::MORPH_ELLIPSE, cv::Size(3, 3)));
  cv::morphologyEx(
      mask, mask, cv::MORPH_CLOSE,
      cv::getStructuringElement(cv::MORPH_ELLIPSE, cv::Size(5, 5)));
  return mask;
}

}  // namespace arvision
