#include "dtw_v2_matcher.h"
#include "dtw_v2_config.h"
#include "dtw_v2_sequence.h"

#include <math.h>
#include <string.h>

static DtwV2Result empty_result(void) {
    DtwV2Result r = {0};
    r.label_id = DTW_V2_LABEL_NONE;
    r.second_label_id = DTW_V2_LABEL_NONE;
    r.distance = INFINITY;
    r.second_distance = INFINITY;
    return r;
}

static bool better_label(float dist, int32_t label, float best_dist, int32_t best_label) {
    return dist < best_dist || (dist == best_dist && label < best_label);
}

bool dtw_v2_matcher_init(DtwV2Matcher *matcher, const DtwV2Template *templates,
                         uint16_t count, const DtwV2Config *config) {
    if (!matcher || !templates || !dtw_v2_config_is_valid(config) ||
        !count || count > DTW_V2_MAX_TEMPLATES) {
        return false;
    }

    DtwV2Sequence probe;
    for (uint16_t t = 0; t < count; ++t) {
        if (!dtw_v2_sequence_init(&probe, &templates[t], config)) return false;
    }

    memset(matcher, 0, sizeof(*matcher));
    for (uint16_t t = 0; t < count; ++t) {
        if (!dtw_v2_sequence_init(&matcher->sequences[t], &templates[t], config)) {
            return false;
        }
    }
    matcher->template_count = count;
    matcher->initialized = true;
    matcher->stable_label = DTW_V2_LABEL_NONE;
    matcher->latest = empty_result();
    return true;
}

void dtw_v2_matcher_reset(DtwV2Matcher *matcher) {
    if (!matcher || !matcher->initialized) return;
    for (uint16_t t = 0; t < matcher->template_count; ++t) {
        dtw_v2_sequence_reset(&matcher->sequences[t]);
    }
    matcher->frames_seen = 0;
    matcher->failed = false;
    matcher->stable_label = DTW_V2_LABEL_NONE;
    matcher->stable_count = 0;
    matcher->latest = empty_result();
}

bool dtw_v2_matcher_push(DtwV2Matcher *matcher, const DtwV2Frame frame,
                         DtwV2Result *result) {
    if (!matcher || !matcher->initialized || matcher->failed || !frame || !result ||
        matcher->frames_seen >= DTW_V2_MAX_FRAMES) {
        return false;
    }
    for (int k = 0; k < DTW_V2_CHANNELS; ++k) {
        if (!isfinite(frame[k])) return false;
    }

    DtwV2SequenceScore scores[DTW_V2_MAX_TEMPLATES];
    bool has_score[DTW_V2_MAX_TEMPLATES];
    for (uint16_t t = 0; t < matcher->template_count; ++t) {
        DtwV2SequenceScore full;
        if (!dtw_v2_sequence_push(&matcher->sequences[t], frame, &full)) {
            matcher->failed = true;
            return false;
        }
        has_score[t] = dtw_v2_sequence_open_end_score(&matcher->sequences[t], &scores[t]);
    }

    DtwV2Result next = empty_result();
    for (uint16_t t = 0; t < matcher->template_count; ++t) {
        if (!has_score[t]) continue;
        const int32_t label = matcher->sequences[t].reference.label_id;
        if (better_label(scores[t].distance, label, next.distance, next.label_id)) {
            next.label_id = label;
            next.distance = scores[t].distance;
            next.reference_end = scores[t].reference_end;
            next.progress = scores[t].progress;
        }
    }

    for (uint16_t t = 0; t < matcher->template_count; ++t) {
        if (!has_score[t]) continue;
        const int32_t label = matcher->sequences[t].reference.label_id;
        if (label != next.label_id &&
            better_label(scores[t].distance, label,
                         next.second_distance, next.second_label_id)) {
            next.second_label_id = label;
            next.second_distance = scores[t].distance;
        }
    }

    if (next.second_label_id != DTW_V2_LABEL_NONE &&
        isfinite(next.second_distance) && next.second_distance > 0.0f) {
        next.margin = (next.second_distance - next.distance) / next.second_distance;
    }

    next.frames_seen = ++matcher->frames_seen;
    const DtwV2Config *cfg = &matcher->sequences[0].config;
    const bool margin_ok = (cfg->min_margin == 0.0f) ||
                           (next.second_label_id != DTW_V2_LABEL_NONE &&
                            next.margin >= cfg->min_margin);

    next.accepted = (next.label_id != DTW_V2_LABEL_NONE) &&
                    (next.frames_seen >= cfg->min_frames) &&
                    (next.distance <= cfg->max_distance) &&
                    margin_ok;

    const bool exit_candidate = next.accepted && (next.progress >= cfg->exit_progress);
    if (exit_candidate) {
        if (next.label_id == matcher->stable_label) {
            matcher->stable_count++;
        } else {
            matcher->stable_label = next.label_id;
            matcher->stable_count = 1;
        }
        next.early_exit = (matcher->stable_count >= cfg->stable_frames);
    } else {
        matcher->stable_label = DTW_V2_LABEL_NONE;
        matcher->stable_count = 0;
    }

    matcher->latest = next;
    *result = next;
    return true;
}

bool dtw_v2_matcher_get_result(const DtwV2Matcher *matcher, DtwV2Result *result) {
    if (!matcher || !matcher->initialized || matcher->failed ||
        !matcher->frames_seen || !result) {
        return false;
    }
    *result = matcher->latest;
    return true;
}
