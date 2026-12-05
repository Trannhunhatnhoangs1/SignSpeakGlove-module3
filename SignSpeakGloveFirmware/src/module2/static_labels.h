#ifndef SIGNSPEAK_STATIC_LABELS_H
#define SIGNSPEAK_STATIC_LABELS_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define STATIC_LABEL_COUNT 23

extern const char *const static_label_names[STATIC_LABEL_COUNT];
const char *static_label_name(int32_t label_id);

#ifdef __cplusplus
}
#endif

#endif /* SIGNSPEAK_STATIC_LABELS_H */
