#ifndef MODULE1_PIPELINE_H
#define MODULE1_PIPELINE_H

#include "module1_types.h"
#include <esp_err.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

#ifdef __cplusplus
extern "C" {
#endif

// Đọc đồng bộ 11 kênh cảm biến: 5 kênh ADC1 và 6 kênh IMU MPU6500
esp_err_t module1_read_raw_sensors(const CalibrationProfile_t *calib, float x_raw[TOTAL_CHANNELS]);

// Khởi tạo toàn bộ phần cứng, tải hiệu chuẩn NVS và chuẩn bị ngữ cảnh Module 1
esp_err_t module1_pipeline_init(Module1Context_t *ctx);

// Thực thi 1 bước xử lý của pipeline Module 1 trong chu kỳ Ts = 20 ms
void module1_pipeline_step(Module1Context_t *ctx);

// Khởi tạo tác vụ FreeRTOS chạy chu kỳ cố định 20 ms (50 Hz) gắn cứng trên Core 0
esp_err_t module1_pipeline_start_task(Module1Context_t *ctx, UBaseType_t priority, BaseType_t core_id);

// Bắt đầu chu trình hiệu chuẩn cá nhân hóa 10s (5s duỗi mở + 5s nắm chặt)
esp_err_t module1_trigger_calibration(Module1Context_t *ctx);

// Thông báo ngắt sớm từ Module 2 (Early-exit DTW Margin >= 0.25)
void module1_notify_early_exit(Module1Context_t *ctx);

// Xóa hồ sơ hiệu chuẩn trong Flash NVS để quay lại cấu hình xuất xưởng
esp_err_t module1_erase_calibration(Module1Context_t *ctx);

// Bắt đầu bài đo kiểm tự động 1000 mẫu (20s) kiểm tra Jitter (Checklist 1)
void module1_start_jitter_benchmark(Module1Context_t *ctx);

// Kiểm tra trạng thái bài đo Jitter benchmark
bool module1_is_jitter_benchmark_running(const Module1Context_t *ctx);

// Đăng ký callback bàn giao dữ liệu sang Module 2
void module1_register_callback(Module1Context_t *ctx, module1_gesture_callback_t cb);

// Đăng ký callback nhận thông báo đếm ngược hiệu chuẩn
void module1_register_calib_callback(Module1Context_t *ctx, module1_calib_callback_t cb);

// Lấy tên trạng thái dạng chuỗi
const char *module1_state_to_str(Module1State_t state);

#ifdef __cplusplus
}
#endif

#endif // MODULE1_PIPELINE_H

