#include "module1_pipeline.h"
#include "sensors/flex_adc_driver.h"
#include "sensors/mpu6500_i2c_driver.h"
#include "preprocessing/nvs_calibration.h"
#include "preprocessing/ema_filter.h"
#include "preprocessing/zvdc_drift_comp.h"
#include "preprocessing/onset_preroll_buffer.h"
#include "preprocessing/mpu_orientation.h"

#include <esp_log.h>
#include <esp_timer.h>
#include <math.h>
#include <string.h>

static const char *TAG = "MOD1_PIPELINE";

// Biến quản lý quá trình hiệu chuẩn 10 giây (500 khung mẫu @ 50 Hz)
static uint16_t s_calib_frame_idx = 0;
static float s_calib_flex_sum[NUM_FLEX_CHANNELS];
static float s_calib_gyro_sum[3];
static float s_calib_accel_sum[3];
static float s_calib_reference[2];
static CalibrationProfile_t s_calib_previous;

// Biến quản lý bài đo Jitter tự động 1000 mẫu (20 giây)
static bool s_jitter_bench_active = false;
static uint32_t s_jitter_bench_samples = 0;

void module1_start_jitter_benchmark(Module1Context_t *ctx) {
    if (!ctx) return;
    ctx->timing.sample_count = 0;
    ctx->timing.last_timestamp_us = 0;
    ctx->timing.avg_period_ms = 0.0f;
    ctx->timing.jitter_std_ms = 0.0f;
    ctx->timing.last_exec_time_us = 0.0f;
    ctx->timing.max_exec_time_us = 0.0f;
    ctx->timing.m2_variance_acc = 0.0f;
    s_jitter_bench_samples = 0;
    s_jitter_bench_active = true;
    ESP_LOGI(TAG, "Bắt đầu đo kiểm Timing Jitter 1000 khung mẫu liên tiếp (20 giây)...");
}

bool module1_is_jitter_benchmark_running(const Module1Context_t *ctx) {
    (void)ctx;
    return s_jitter_bench_active;
}

void module1_notify_early_exit(Module1Context_t *ctx) {
    if (!ctx) return;
    if (ctx->state == STATE_CAPTURING || ctx->state == STATE_EVALUATING) {
        ESP_LOGI(TAG, "Nhận tín hiệu ngắt sớm từ Module 2 (Early-exit DTW). Kết thúc cửa sổ ở độ dài %d",
                 ctx->current_window_len);
        if (ctx->on_gesture_event) {
            ctx->on_gesture_event(ctx->window_buf, ctx->current_window_len, false);
        }
        onset_preroll_init(ctx);
        ctx->state = STATE_STANDBY;
    }
}

esp_err_t module1_erase_calibration(Module1Context_t *ctx) {
    if (!ctx) return ESP_ERR_INVALID_ARG;
    esp_err_t err = nvs_calibration_erase();
    nvs_calibration_set_defaults(&ctx->calib);
    zvdc_init_baseline(ctx);
    onset_preroll_init(ctx);
    ctx->ema_initialized = false;
    ctx->mpu_reference_valid = false;
    ctx->state = STATE_STANDBY;
    return err;
}

const char *module1_state_to_str(Module1State_t state) {
    switch (state) {
        case STATE_INIT:        return "INIT";
        case STATE_CALIBRATION: return "CALIBRATION";
        case STATE_STANDBY:     return "STANDBY";
        case STATE_CAPTURING:   return "CAPTURING";
        case STATE_EVALUATING:  return "EVALUATING";
        default:                return "UNKNOWN";
    }
}

// Đọc đồng bộ 11 kênh cảm biến: 5 kênh ADC1 và 6 kênh IMU MPU6500
esp_err_t module1_read_raw_sensors(const CalibrationProfile_t *calib, float x_raw[TOTAL_CHANNELS]) {
    // 1. Đọc 5 kênh cảm biến uốn Flex từ khối ADC1 (12-bit: 0..4095)
    flex_adc_read_raw(&x_raw[0]);

    // 2. Đọc Burst 14 byte từ thanh ghi 0x3B..0x48 của MPU6500
    // Quy đổi sang đơn vị vật lý: Gia tốc (g) và Vận tốc góc (deg/s) đã trừ độ lệch tĩnh
    const float *gyro_bias_ptr = calib ? calib->gyro_bias : NULL;
    esp_err_t err = mpu6500_read_motion(gyro_bias_ptr, &x_raw[5]);
    if (err != ESP_OK) {
        // Dự phòng nếu lỗi giao tiếp I2C tạm thời: giữ giá trị gia tốc trọng trường chuẩn
        x_raw[5] = 0.0f; // ax
        x_raw[6] = 0.0f; // ay
        x_raw[7] = 1.0f; // az
        x_raw[8] = 0.0f; // gx
        x_raw[9] = 0.0f; // gy
        x_raw[10] = 0.0f;// gz
    }
    return err;
}

esp_err_t module1_pipeline_init(Module1Context_t *ctx) {
    if (!ctx) return ESP_ERR_INVALID_ARG;

    memset(ctx, 0, sizeof(Module1Context_t));
    ctx->state = STATE_INIT;

    // 1. Khởi tạo Flash NVS
    esp_err_t err = nvs_calibration_init();
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "Lỗi khởi tạo NVS: %s", esp_err_to_name(err));
    }

    // 2. Khởi tạo ngoại vi ADC1
    err = flex_adc_init();
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "Lỗi khởi tạo ADC1: %s", esp_err_to_name(err));
        return err;
    }

    // 3. Khởi tạo MPU6500 qua I2C Fast-mode 400kHz
    err = mpu6500_init();
    ctx->mpu_init_error = err;
    ctx->mpu_error = err;
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "Khởi tạo MPU6500 thất bại hoặc chưa cắm cảm biến: %s", esp_err_to_name(err));
    }

    // 4. Nạp hồ sơ hiệu chuẩn từ NVS
    err = nvs_calibration_load(&ctx->calib);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "Chưa có hồ sơ hiệu chuẩn hợp lệ trong NVS. Dùng cấu hình mặc định.");
        nvs_calibration_set_defaults(&ctx->calib);
    }

    // 5. Khởi tạo đường nền tham chiếu ZVDC và bộ đệm Onset Pre-roll
    zvdc_init_baseline(ctx);
    onset_preroll_init(ctx);

    ctx->ema_initialized = false;
    ctx->current_window_len = 0;
    ctx->state = STATE_STANDBY;

    ESP_LOGI(TAG, "Khởi tạo thành công Module 1 Pipeline. Trạng thái: STANDBY");
    return ESP_OK;
}

void module1_register_callback(Module1Context_t *ctx, module1_gesture_callback_t cb) {
    if (ctx) {
        ctx->on_gesture_event = cb;
    }
}

void module1_register_calib_callback(Module1Context_t *ctx, module1_calib_callback_t cb) {
    if (ctx) {
        ctx->on_calib_event = cb;
    }
}

esp_err_t module1_trigger_calibration(Module1Context_t *ctx) {
    if (!ctx) return ESP_ERR_INVALID_ARG;
    s_calib_previous = ctx->calib;
    ESP_LOGI(TAG, "--- BẮT ĐẦU CHU TRÌNH HIỆU CHUẨN CÁ NHÂN HÓA 10 GIÂY ---");
    ESP_LOGI(TAG, "Giai đoạn 1 (5s đầu): Vui lòng DUỖI THẲNG TAY TỰ NHIÊN và ĐẶT YÊN...");
    s_calib_frame_idx = 0;
    for (int i = 0; i < NUM_FLEX_CHANNELS; i++) s_calib_flex_sum[i] = 0.0f;
    for (int q = 0; q < 3; q++) s_calib_gyro_sum[q] = s_calib_accel_sum[q] = 0.0f;
    ctx->state = STATE_CALIBRATION;
    return ESP_OK;
}

static void handle_calibration_step(Module1Context_t *ctx) {
    // Đọc ADC và Gyro thô trực tiếp
    float flex_raw[NUM_FLEX_CHANNELS];
    flex_adc_read_raw(flex_raw);
    // Keep live ADC diagnostics available during both calibration phases.
    memcpy(ctx->x_raw, flex_raw, sizeof(flex_raw));

    // Đọc raw IMU không trừ bias
    float dummy_bias[3] = {0.0f, 0.0f, 0.0f};
    float imu_raw[NUM_IMU_CHANNELS];
    esp_err_t imu_err = ctx->mpu_init_error ? ctx->mpu_init_error : mpu6500_read_motion(dummy_bias, imu_raw);
    ctx->mpu_error = imu_err;
    if (imu_err != ESP_OK) {
        ctx->calib = s_calib_previous;
        ctx->state = STATE_STANDBY;
        if (ctx->on_calib_event) ctx->on_calib_event(2, 0, imu_err, NULL);
        return;
    }

    // Giai đoạn 1: 250 khung mẫu đầu (5s) -> Duỗi thẳng tay tự nhiên
    if (s_calib_frame_idx < 250) {
        if (s_calib_frame_idx % 50 == 0) {
            uint8_t sec_left = 5 - (uint8_t)(s_calib_frame_idx / 50);
            ESP_LOGI(TAG, "[GIAI ĐOẠN 1: DUỖI THẲNG TAY] Đếm ngược: %d s...", sec_left);
            if (ctx->on_calib_event) {
                ctx->on_calib_event(1, sec_left, ESP_OK, NULL);
            }
        }

        // Bỏ 1 giây đầu (50 khung) để người dùng kịp đưa tay vào tư thế duỗi thẳng
        if (s_calib_frame_idx >= 50) {
            for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
                s_calib_flex_sum[i] += flex_raw[i];
            }
            for (int q = 0; q < 3; q++) {
                s_calib_gyro_sum[q] += imu_raw[3 + q];
                s_calib_accel_sum[q] += imu_raw[q];
            }
        }
        s_calib_frame_idx++;

        if (s_calib_frame_idx == 250) {
            float avg_accel[3];
            for (int q = 0; q < 3; q++) avg_accel[q] = s_calib_accel_sum[q] / 200.0f;
            if (!mpu_tilt(avg_accel, s_calib_reference)) {
                ctx->calib = s_calib_previous;
                ctx->state = STATE_STANDBY;
                if (ctx->on_calib_event) ctx->on_calib_event(2, 0, ESP_ERR_INVALID_STATE, NULL);
                return;
            }
            for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
                ctx->calib.flex_min[i] = s_calib_flex_sum[i] / 200.0f;
            }
            for (int q = 0; q < 3; q++) {
                ctx->calib.gyro_bias[q] = s_calib_gyro_sum[q] / 200.0f;
            }
            ESP_LOGI(TAG, "Đã hoàn thành Giai đoạn 1 (Duỗi tay).");
            ESP_LOGI(TAG, "Giai đoạn 2 (5s tiếp): Hãy NẮM CHẶT BÀN TAY TỐI ĐA...");
            if (ctx->on_calib_event) {
                ctx->on_calib_event(1, 0, ESP_OK, NULL); // Báo hoàn tất giai đoạn 1
            }
            for (int i = 0; i < NUM_FLEX_CHANNELS; i++) s_calib_flex_sum[i] = 0.0f;
        }
    }
    // Giai đoạn 2: 250 khung mẫu sau (5s) -> Nắm chặt bàn tay
    else if (s_calib_frame_idx < 500) {
        uint16_t phase2_frame = s_calib_frame_idx - 250;
        if (phase2_frame % 50 == 0) {
            uint8_t sec_left = 5 - (uint8_t)(phase2_frame / 50);
            ESP_LOGI(TAG, "[GIAI ĐOẠN 2: NẮM CHẶT TAY] Đếm ngược: %d s...", sec_left);
            if (ctx->on_calib_event) {
                ctx->on_calib_event(2, sec_left, ESP_OK, NULL);
            }
        }

        // Bỏ 1 giây đầu (50 khung) để người dùng kịp nắm chặt tay hoàn toàn
        if (phase2_frame >= 50) {
            for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
                s_calib_flex_sum[i] += flex_raw[i];
            }
        }
        s_calib_frame_idx++;

        if (s_calib_frame_idx == 500) {
            for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
                ctx->calib.flex_max[i] = s_calib_flex_sum[i] / 200.0f;
            }
            ctx->calib.calib_magic = CALIB_MAGIC_CODE;

            // Kiểm tra và lưu NVS
            esp_err_t err = nvs_calibration_save(&ctx->calib);
            if (err == ESP_OK) {
                memcpy(ctx->mpu_reference_tilt, s_calib_reference, sizeof(s_calib_reference));
                ctx->mpu_reference_valid = true;
                ESP_LOGI(TAG, "Hiệu chuẩn thành công và đã lưu vào NVS Flash!");
                for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
                    ESP_LOGI(TAG, "Ngón %d: F_min=%.1f, F_max=%.1f, delta=%.1f",
                             i + 1, ctx->calib.flex_min[i], ctx->calib.flex_max[i],
                             fabsf(ctx->calib.flex_max[i] - ctx->calib.flex_min[i]));
                }
                ESP_LOGI(TAG, "Gyro Bias: X=%.2f, Y=%.2f, Z=%.2f deg/s",
                         ctx->calib.gyro_bias[0], ctx->calib.gyro_bias[1], ctx->calib.gyro_bias[2]);
            } else {
                ESP_LOGE(TAG, "Lỗi lưu hiệu chuẩn vào NVS: %s", esp_err_to_name(err));
            }

            if (ctx->on_calib_event) {
                ctx->on_calib_event(2, 0, err, &ctx->calib); // Báo hoàn tất giai đoạn 2 kèm kết quả và mã lỗi
            }
            // Report the attempted profile before restoring the previous one.
            if (err != ESP_OK) ctx->calib = s_calib_previous;

            // Đồng bộ đường nền ZVDC và quay về STANDBY
            zvdc_init_baseline(ctx);
            onset_preroll_init(ctx);
            ctx->ema_initialized = false;
            ctx->state = STATE_STANDBY;
        }
    }
}

void module1_pipeline_step(Module1Context_t *ctx) {
    if (!ctx) return;

    int64_t t_start = esp_timer_get_time();

    // 1. Cập nhật thống kê chu kỳ lấy mẫu và jitter
    if (ctx->timing.last_timestamp_us > 0) {
        float period_ms = (float)(t_start - ctx->timing.last_timestamp_us) / 1000.0f;
        ctx->timing.sample_count++;
        if (ctx->timing.sample_count == 1) {
            ctx->timing.avg_period_ms = period_ms;
            ctx->timing.m2_variance_acc = 0.0f;
            ctx->timing.jitter_std_ms = 0.0f;
        } else {
            // Giải thuật Welford tính trung bình và phương sai trực tuyến chống tràn số
            float delta = period_ms - ctx->timing.avg_period_ms;
            ctx->timing.avg_period_ms += delta / (float)ctx->timing.sample_count;
            float delta2 = period_ms - ctx->timing.avg_period_ms;
            ctx->timing.m2_variance_acc += delta * delta2;
            if (ctx->timing.sample_count > 1) {
                ctx->timing.jitter_std_ms = sqrtf(ctx->timing.m2_variance_acc / (float)(ctx->timing.sample_count - 1));
            }
        }

        // Kiểm tra bài đo benchmark tự động 1000 mẫu
        if (s_jitter_bench_active) {
            s_jitter_bench_samples++;
            if (s_jitter_bench_samples >= 1000) {
                s_jitter_bench_active = false;
                ESP_LOGI(TAG, "=== HOÀN TẤT BÀI ĐO TIMING JITTER (1000 MẪU = 20 GIÂY) ===");
                ESP_LOGI(TAG, "Avg Ts: %.3f ms | Jitter sigma: %.4f ms (%s) | Max exec: %.2f us (%s)",
                         ctx->timing.avg_period_ms,
                         ctx->timing.jitter_std_ms,
                         (ctx->timing.jitter_std_ms < 0.15f) ? "ĐẠT" : "KHÔNG ĐẠT",
                         ctx->timing.max_exec_time_us,
                         (ctx->timing.max_exec_time_us < 1200.0f) ? "ĐẠT" : "KHÔNG ĐẠT");
            }
        }
    }
    ctx->timing.last_timestamp_us = t_start;

    // 2. Phân nhánh xử lý theo máy trạng thái
    if (ctx->state == STATE_CALIBRATION) {
        handle_calibration_step(ctx);
    } else {
        // Đọc 11 kênh thô đồng bộ
        esp_err_t imu_err = module1_read_raw_sensors(&ctx->calib, ctx->x_raw);
        ctx->mpu_error = ctx->mpu_init_error ? ctx->mpu_init_error : imu_err;

        // Lọc EMA 11 kênh, chuẩn hóa 5 kênh Flex về [0, 1] và tự bù trôi đường nền ZVDC
        module1_preprocess_and_zvdc(ctx, ctx->x_raw, &ctx->a_dyn);
        if (ctx->on_sample) ctx->on_sample(ctx->x_tilde, ctx->mpu_error, (uint32_t)(t_start / 1000));

        if (ctx->state == STATE_STANDBY) {
            // Kiểm tra năng lượng chuyển động đa kênh và phát hiện khởi phát
            bool onset_detected = module1_check_onset_and_unroll(ctx, ctx->a_dyn);
            if (onset_detected) {
                // Đã mở vòng 8 khung quá khứ vào window_buf[0..7], khung t0 vào window_buf[8]
                ctx->state = STATE_CAPTURING;
                ESP_LOGD(TAG, "Phát hiện Onset cử chỉ! Chuyển sang STATE_CAPTURING (len=%d)",
                         ctx->current_window_len);
            }
        } else if (ctx->state == STATE_CAPTURING || ctx->state == STATE_EVALUATING) {
            // Đẩy khung mới vào đáy ma trận window_buf
            if (ctx->current_window_len < MAX_WINDOW_LEN) {
                for (int ch = 0; ch < TOTAL_CHANNELS; ch++) {
                    ctx->window_buf[ctx->current_window_len][ch] = ctx->x_tilde[ch];
                }
                ctx->current_window_len++;
            }

            // Kiểm tra chuyển tiếp từ CAPTURING sang EVALUATING khi đạt T_min = 15 khung (300 ms)
            if (ctx->current_window_len >= MIN_WINDOW_LEN) {
                ctx->state = STATE_EVALUATING;
                // Bàn giao từng hàng cuốn chiếu sang Module 2 để giải thuật DTW ngắt sớm xử lý
                if (ctx->on_gesture_event) {
                    ctx->on_gesture_event(ctx->window_buf, ctx->current_window_len, true);
                }
            }

            // Kiểm tra điều kiện dừng tay (Offset) hoặc chạm trần thời gian (75 khung = 1500 ms)
            bool offset_detected = module1_check_offset(ctx);
            bool max_len_reached = (ctx->current_window_len >= MAX_WINDOW_LEN);

            if ((offset_detected && ctx->current_window_len >= MIN_WINDOW_LEN) || max_len_reached) {
                ESP_LOGI(TAG, "Kết thúc cử chỉ (%s): Chiều dài cửa sổ = %d khung (%d ms)",
                         max_len_reached ? "Chạm trần 75 khung" : "Dừng tay Offset",
                         ctx->current_window_len, ctx->current_window_len * SAMPLE_PERIOD_MS);

                // Bàn giao toàn bộ cửa sổ sang Module 2
                if (ctx->on_gesture_event) {
                    ctx->on_gesture_event(ctx->window_buf, ctx->current_window_len, false);
                }

                // Đặt lại bộ đệm vòng và quay về trạng thái chờ
                onset_preroll_init(ctx);
                ctx->state = STATE_STANDBY;
            }
        }
    }

    // 3. Đo đạc thời gian thực thi hàm xử lý
    int64_t t_end = esp_timer_get_time();
    float exec_time_us = (float)(t_end - t_start);
    ctx->timing.last_exec_time_us = exec_time_us;
    if (exec_time_us > ctx->timing.max_exec_time_us) {
        ctx->timing.max_exec_time_us = exec_time_us;
    }
}

// Tác vụ FreeRTOS chạy chu kỳ cố định 20 ms gắn trên Core 0
static void module1_rtos_task(void *param) {
    Module1Context_t *ctx = (Module1Context_t *)param;
    TickType_t xLastWakeTime = xTaskGetTickCount();
    const TickType_t xFrequency = pdMS_TO_TICKS(SAMPLE_PERIOD_MS);

    ESP_LOGI(TAG, "Tác vụ Module 1 đang chạy trên Core %d, chu kỳ %d ms",
             xPortGetCoreID(), SAMPLE_PERIOD_MS);

    while (1) {
        // Thực thi bước xử lý chu kỳ 20 ms
        module1_pipeline_step(ctx);

        // Duy trì chu kỳ lấy mẫu chính xác không bị trôi thời gian
        vTaskDelayUntil(&xLastWakeTime, xFrequency);
    }
}

esp_err_t module1_pipeline_start_task(Module1Context_t *ctx, UBaseType_t priority, BaseType_t core_id) {
    if (!ctx) return ESP_ERR_INVALID_ARG;

    BaseType_t res = xTaskCreatePinnedToCore(
        module1_rtos_task,
        "mod1_pipeline",
        8192,
        (void *)ctx,
        priority,
        NULL,
        core_id
    );

    if (res != pdPASS) {
        ESP_LOGE(TAG, "Lỗi tạo tác vụ FreeRTOS module1_rtos_task");
        return ESP_FAIL;
    }

    ESP_LOGI(TAG, "Đã khởi chạy tác vụ FreeRTOS Module 1 (Priority=%d, Core=%d)",
             (int)priority, (int)core_id);
    return ESP_OK;
}

