#pragma once
// Nhận diện cử chỉ động bằng DTW v2 trên MỘT cửa sổ Module 1 đã hoàn chỉnh.
// Chỉ phụ thuộc gesture_recognition (C thuần) nên kiểm thử được trên máy tính.
#include <stddef.h>
#include <stdint.h>
#include "dtw_v2_types.h"

enum class DatnStatus : uint8_t { Invalid, NotRecognized, Recognized };

struct DatnCandidate {
  const char *name;   // chuỗi tĩnh trong bộ mẫu: "an", "cam_on", ... (không dấu)
  float distance;     // khoảng cách DTW chuẩn hóa, nhỏ hơn = giống hơn
};

struct DatnResult {
  DatnCandidate items[2];  // tốt nhất, rồi thứ nhì (nếu có)
  size_t count = 0;
};

// Đưa từng khung vào bộ so khớp (không dừng sớm) rồi lấy kết quả cuối.
// Qua cổng chuyển động của gesture_recognition (tay đứng yên thì không nhận).
DatnStatus recognizeDatnWindow(const float (*frames)[DTW_V2_CHANNELS], uint16_t length,
                               DatnResult *out);
