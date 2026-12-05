#ifndef SIGNSPEAK_DTW_V2_SEQUENCE_H
#define SIGNSPEAK_DTW_V2_SEQUENCE_H

#include "dtw_v2_types.h"

#ifdef __cplusplus
extern "C" {
#endif

bool dtw_v2_sequence_init(DtwV2Sequence *state, const DtwV2Template *reference,
                          const DtwV2Config *config);
void dtw_v2_sequence_reset(DtwV2Sequence *state);
bool dtw_v2_sequence_push(DtwV2Sequence *state, const DtwV2Frame frame,
                          DtwV2SequenceScore *score);
bool dtw_v2_sequence_open_end_score(const DtwV2Sequence *state,
                                    DtwV2SequenceScore *score);

/* DTW đầu-cuối toàn cửa sổ (chế độ học mẫu). Trả INFINITY nếu lỗi. */
float dtw_v2_window_distance(const DtwV2Frame *query, uint16_t query_length,
                             const DtwV2Frame *reference, uint16_t reference_length,
                             const DtwV2Config *config);

#ifdef __cplusplus
}
#endif

#endif /* SIGNSPEAK_DTW_V2_SEQUENCE_H */
