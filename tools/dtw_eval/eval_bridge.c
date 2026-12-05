/* Host-only bridge for evaluate_dataset.py. Do not include in ESP32 build. */
#include "open_end_dtw.h"
#include <math.h>
#include <stdlib.h>

#ifdef _WIN32
#define API __declspec(dllexport)
#else
#define API
#endif

API void eval_default_config(DtwConfig *config) { *config = dtw_default_config(); }
API size_t eval_matcher_size(void) { return sizeof(DtwMatcher); }
API DtwMatcher *eval_create(const DtwTemplate *bank, uint16_t count, const DtwConfig *config) {
    DtwMatcher *matcher = malloc(sizeof(*matcher));
    if (matcher && !dtw_matcher_init(matcher, bank, count, config)) {
        free(matcher);
        return NULL;
    }
    return matcher;
}
API void eval_destroy(DtwMatcher *matcher) { free(matcher); }
API void eval_reset(DtwMatcher *matcher) { dtw_matcher_reset(matcher); }
API int eval_push(DtwMatcher *matcher, const float *frame, DtwResult *result) {
    return dtw_matcher_push(matcher, frame, result);
}
API float eval_pair_distance(const DtwFrame *query, uint16_t count,
                              const DtwFrame *reference, uint16_t length,
                              const DtwConfig *config) {
    DtwSequence state;
    DtwSequenceScore score;
    const DtwTemplate ref = {0, length, reference};
    if (!count || !dtw_sequence_init(&state, &ref, config)) return INFINITY;
    for (uint16_t i = 0; i < count; ++i)
        if (!dtw_sequence_push(&state, query[i], &score)) return INFINITY;
    return score.distance; /* Full-reference score for medoid selection. */
}
