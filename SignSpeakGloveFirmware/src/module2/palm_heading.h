#ifndef SIGNSPEAK_PALM_HEADING_H
#define SIGNSPEAK_PALM_HEADING_H

#include <stdint.h>
#include <stdbool.h>
#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    PALM_OFF, PALM_PENDING, PALM_FRONT, PALM_LEFT, PALM_OTHER, PALM_LOST
} PalmDirection;

typedef struct {
    PalmDirection direction;
    float up[3], front[3], bias[3], angle, left_angle;
    unsigned samples, still_samples;
    uint32_t last_ms;
} PalmTracker;

void palm_begin(PalmTracker *tracker);
bool palm_mark_left(PalmTracker *tracker);
/* Sensor axes: +X towards fingertips, +Y left. Input: g then degrees/s. */
void palm_update(PalmTracker *tracker, const float imu[6], uint32_t time_ms);

#ifdef __cplusplus
}
#endif
#endif
