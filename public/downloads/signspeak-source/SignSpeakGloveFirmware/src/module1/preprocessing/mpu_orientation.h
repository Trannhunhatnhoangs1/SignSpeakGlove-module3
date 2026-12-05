#ifndef MPU_ORIENTATION_H
#define MPU_ORIENTATION_H
#include <math.h>
#include <stdbool.h>

static inline bool mpu_tilt(const float accel[3], float tilt[2]) {
    float magnitude = sqrtf(accel[0]*accel[0] + accel[1]*accel[1] + accel[2]*accel[2]);
    if (!isfinite(magnitude) || magnitude < 0.5f || magnitude > 1.5f) return false;
    tilt[0] = atan2f(accel[1], accel[2]) * 57.2957795f;
    tilt[1] = atan2f(-accel[0], hypotf(accel[1], accel[2])) * 57.2957795f;
    return true;
}

static inline float mpu_angle_difference(float current, float reference) {
    float delta = current - reference;
    if (delta > 180.0f) delta -= 360.0f;
    if (delta < -180.0f) delta += 360.0f;
    return delta;
}
#endif
