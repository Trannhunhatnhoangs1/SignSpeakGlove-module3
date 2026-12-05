#include "static_labels.h"

/* Thứ tự phải khớp label_id trong static_references.inc (0 = A ... 22 = Y). DD = chữ Đ. */
const char *const static_label_names[STATIC_LABEL_COUNT] = {
    "A", "B", "C", "D", "DD", "E", "G", "H", "I", "K", "L", "M",
    "N", "O", "P", "Q", "R", "S", "T", "U", "V", "X", "Y",
};

const char *static_label_name(int32_t label_id) {
    return (label_id >= 0 && label_id < STATIC_LABEL_COUNT) ? static_label_names[label_id] : "NONE";
}
