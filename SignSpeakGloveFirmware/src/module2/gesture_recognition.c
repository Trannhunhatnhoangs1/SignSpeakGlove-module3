#include "gesture_recognition.h"
#include "dtw_v2_bank.h"
#include "dtw_v2_config.h"
#include "dtw_v2_matcher.h"

#include <math.h>

#define DYN_MIN_PEAK_GYRO_DPS 50.0f
#define DYN_MIN_MEAN_GYRO_DPS 22.0f

static DtwV2Matcher matcher;
static bool initialized;
static float peak_gyro;
static float sum_gyro;
static uint16_t frame_count;

static bool motion_gate_ok(void) {
    if (!frame_count) return false;
    return (peak_gyro >= DYN_MIN_PEAK_GYRO_DPS) &&
           ((sum_gyro / (float)frame_count) >= DYN_MIN_MEAN_GYRO_DPS);
}

bool gesture_recognition_init(void) {
    const DtwV2Config config = dtw_v2_default_config();
    initialized = dtw_v2_matcher_init(
        &matcher,
        dtw_v2_dynamic_templates,
        dtw_v2_dynamic_template_count,
        &config
    );
    return initialized;
}

void gesture_recognition_begin(void) {
    if (!initialized) return;
    dtw_v2_matcher_reset(&matcher);
    peak_gyro = 0.0f;
    sum_gyro = 0.0f;
    frame_count = 0;
}

bool gesture_recognition_push_frame(const DtwV2Frame frame, DtwV2Result *result) {
    if (!initialized || !frame || !result) return false;

    float gmax = fabsf(frame[8]);
    if (fabsf(frame[9]) > gmax) gmax = fabsf(frame[9]);
    if (fabsf(frame[10]) > gmax) gmax = fabsf(frame[10]);
    if (isfinite(gmax)) {
        if (gmax > peak_gyro) peak_gyro = gmax;
        sum_gyro += gmax;
        ++frame_count;
    }

    if (!dtw_v2_matcher_push(&matcher, frame, result)) return false;
    if (!motion_gate_ok()) {
        result->accepted = false;
        result->early_exit = false;
    }
    return true;
}

bool gesture_recognition_finish(DtwV2Result *result) {
    if (!initialized || !result) return false;
    if (!dtw_v2_matcher_get_result(&matcher, result)) return false;
    if (!motion_gate_ok()) {
        result->accepted = false;
        result->early_exit = false;
    }
    return true;
}

const char *gesture_recognition_label_name(int32_t label_id) {
    return dtw_v2_dynamic_label_name(label_id);
}
