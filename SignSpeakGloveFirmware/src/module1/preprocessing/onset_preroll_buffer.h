#ifndef ONSET_PREROLL_BUFFER_H
#define ONSET_PREROLL_BUFFER_H

#include <stdbool.h>
#include "module1_types.h"

#ifdef __cplusplus
extern "C" {
#endif

// Khởi tạo bộ đệm vòng tiền kích hoạt và trạng thái Onset
void onset_preroll_init(Module1Context_t *ctx);

// Kiểm tra năng lượng chuyển động đa kênh E_motion, phát hiện khởi phát và mở vòng 8 khung
// Trả về true nếu phát hiện khởi phát cử chỉ hợp lệ (chuyển sang STATE_CAPTURING)
bool module1_check_onset_and_unroll(Module1Context_t *ctx, float a_dyn);

// Kiểm tra điều kiện kết thúc cử chỉ (Offset detection / Hand stop)
// Trả về true nếu cử chỉ đã dừng ổn định liên tiếp 5 khung mẫu (100 ms)
bool module1_check_offset(Module1Context_t *ctx);

#ifdef __cplusplus
}
#endif

#endif // ONSET_PREROLL_BUFFER_H

