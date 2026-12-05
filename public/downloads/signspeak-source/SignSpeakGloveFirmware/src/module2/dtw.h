#pragma once
#include <cmath>
#include <cstddef>
#include <limits>

namespace signspeak {
constexpr size_t Channels = 11;
constexpr size_t MaxFrames = 75;

// Input matches Module 1: flex [0,1], accel g, gyro deg/s.
// Group weights are engineering defaults, NOT fitted recognition probabilities.
inline float frameCost(const float *a, const float *b) {
  float flex = 0, accel = 0, gyro = 0;
  for (size_t ch = 0; ch < Channels; ch++) {
    if (!std::isfinite(a[ch]) || !std::isfinite(b[ch]))
      return std::numeric_limits<float>::infinity();
    float delta = a[ch] - b[ch];
    if (ch < 5) flex += delta * delta / 5.0f;
    else if (ch < 8) accel += delta * delta / (3.0f * 16.0f);
    else gyro += delta * delta / (3.0f * 250000.0f);
  }
  return std::sqrt(0.6f * flex + 0.2f * accel + 0.2f * gyro);
}

inline float dtwDistance(const float a[][Channels], size_t n,
                         const float b[][Channels], size_t m) {
  const float inf = std::numeric_limits<float>::infinity();
  if (!n || !m || n > MaxFrames || m > MaxFrames) return inf;
  float previous[MaxFrames + 1], current[MaxFrames + 1];
  for (size_t j = 0; j <= m; j++) previous[j] = inf;
  previous[0] = 0;
  for (size_t i = 1; i <= n; i++) {
    current[0] = inf;
    for (size_t j = 1; j <= m; j++) {
      float best = std::fmin(previous[j], std::fmin(current[j - 1], previous[j - 1]));
      current[j] = frameCost(a[i - 1], b[j - 1]) + best;
    }
    for (size_t j = 0; j <= m; j++) previous[j] = current[j];
  }
  return previous[m] / float(n + m);
}
} // namespace signspeak
