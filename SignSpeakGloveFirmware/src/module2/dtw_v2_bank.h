#ifndef SIGNSPEAK_DTW_V2_BANK_H
#define SIGNSPEAK_DTW_V2_BANK_H

#include "dtw_v2_types.h"

#ifdef __cplusplus
extern "C" {
#endif

extern const DtwV2Template dtw_v2_dynamic_templates[];
extern const uint16_t dtw_v2_dynamic_template_count;
extern const char *const dtw_v2_dynamic_label_names[];
extern const uint16_t dtw_v2_dynamic_label_count;
const char *dtw_v2_dynamic_label_name(int32_t label_id);

#ifdef __cplusplus
}
#endif

#endif /* SIGNSPEAK_DTW_V2_BANK_H */
