#include "palm_heading.h"
#include <math.h>
#include <stdbool.h>
#include <string.h>

#define DEG_TO_RAD 0.01745329252f
#define REFERENCE_SAMPLES 25

static float dot(const float a[3], const float b[3]) {
    return a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
}

static void cross(const float a[3], const float b[3], float out[3]) {
    out[0] = a[1]*b[2] - a[2]*b[1];
    out[1] = a[2]*b[0] - a[0]*b[2];
    out[2] = a[0]*b[1] - a[1]*b[0];
}

static void normalize(float v[3]) {
    const float n = sqrtf(dot(v, v));
    for (int i = 0; i < 3; ++i) v[i] /= n;
}

void palm_begin(PalmTracker *t) {
    memset(t, 0, sizeof(*t));
    t->direction = PALM_PENDING;
    /* On the trial glove the wearer's left turn gave a negative heading. */
    t->left_angle = -90.0f;
}

bool palm_mark_left(PalmTracker *t) {
    if (t->direction != PALM_LEFT && t->direction != PALM_OTHER) return false;
    if (t->still_samples < 8 || fabsf(t->up[2]) >= 0.75f ||
        fabsf(t->angle) < 35.0f || fabsf(t->angle) > 150.0f) return false;
    t->left_angle = t->angle;
    t->direction = PALM_LEFT;
    return true;
}

/* Derivative of a fixed world vector expressed in rotating sensor axes. */
static void advance(float v[3], const float rate[3], float dt) {
    float derivative[3], second[3];
    cross(v, rate, derivative);
    cross(derivative, rate, second);
    for (int i = 0; i < 3; ++i) v[i] += dt * (derivative[i] + 0.5f * dt * second[i]);
}

void palm_update(PalmTracker *t, const float imu[6], uint32_t ms) {
    if (t->direction == PALM_OFF || t->direction == PALM_LOST) return;
    const uint32_t elapsed = ms - t->last_ms;
    bool valid = imu != NULL;
    for (int i = 0; valid && i < 6; ++i) valid = isfinite(imu[i]);
    if (!valid || (t->samples && elapsed > 60)) {
        if (t->direction == PALM_PENDING) palm_begin(t);
        else t->direction = PALM_LOST;
        return;
    }
    t->last_ms = ms;
    const float magnitude = sqrtf(dot(imu, imu));
    const bool gravity_ok = magnitude > 0.85f && magnitude < 1.15f;
    if (t->direction == PALM_PENDING) {
        if (!gravity_ok || imu[0] < 0.85f * magnitude || dot(imu+3, imu+3) > 9.0f) {
            palm_begin(t);
            return;
        }
        for (int i = 0; i < 3; ++i) {
            t->up[i] += imu[i];
            t->bias[i] += imu[i+3];
        }
        if (++t->samples < REFERENCE_SAMPLES) return;
        normalize(t->up);
        for (int i = 0; i < 3; ++i) {
            t->bias[i] /= REFERENCE_SAMPLES;
            t->front[i] = (i == 2 ? 1.0f : 0.0f) - t->up[2]*t->up[i];
        }
        normalize(t->front);
        t->direction = PALM_FRONT;
        return;
    }
    float correction[3] = {0}, rate[3];
    if (gravity_ok) {
        cross(imu, t->up, correction);
        for (int i = 0; i < 3; ++i) correction[i] *= 2.0f / magnitude;
    }
    for (int i = 0; i < 3; ++i) rate[i] = (imu[i+3] - t->bias[i])*DEG_TO_RAD + correction[i];
    if (!gravity_ok || dot(imu+3, imu+3) > 16.0f) t->still_samples = 0;
    else if (t->still_samples < 8) ++t->still_samples;
    advance(t->up, rate, elapsed * 0.001f);
    advance(t->front, rate, elapsed * 0.001f);
    normalize(t->up);
    const float vertical = dot(t->front, t->up);
    for (int i = 0; i < 3; ++i) t->front[i] -= vertical*t->up[i];
    normalize(t->front);

    float left[3];
    cross(t->up, t->front, left);
    t->angle = atan2f(left[2], t->front[2]) / DEG_TO_RAD;
    t->direction = PALM_OTHER;
    /* The palm normal (+Z at reference) needs a usable horizontal projection. */
    if (fabsf(t->up[2]) < 0.75f) {
        const float band = fminf(30.0f, 0.4f * fabsf(t->left_angle));
        if (fabsf(t->angle) <= band) t->direction = PALM_FRONT;
        else if (fabsf(t->angle - t->left_angle) <= band) t->direction = PALM_LEFT;
    }
}
