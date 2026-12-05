#ifndef MODULE1_TYPES_H
#define MODULE1_TYPES_H

#include <stdint.h>
#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

#define NUM_FLEX_CHANNELS       5
#define NUM_IMU_CHANNELS        6
#define TOTAL_CHANNELS          11      // 5 kênh Flex + 3 kênh Acc + 3 kênh Gyro

#define SAMPLE_RATE_HZ          50
#define SAMPLE_PERIOD_MS        20      // Chu kỳ lấy mẫu cố định Ts = 20 ms
#define SAMPLE_PERIOD_US        (SAMPLE_PERIOD_MS * 1000)
#define PREROLL_LEN             8       // Bộ đệm vòng tiền kích hoạt: 8 khung = 160 ms
#define MIN_WINDOW_LEN          15      // Thời gian quan sát tối thiểu: 15 khung = 300 ms
#define MAX_WINDOW_LEN          75      // Chiều dài cửa sổ tối đa: 75 khung = 1500 ms

#define CALIB_MAGIC_CODE        0x53474C56  // Hằng số định danh "SGLV"
#define MIN_FLEX_SPAN_ADC       300.0f      // Ngưỡng tối thiểu giữa duỗi và gập (|F_max - F_min| > 300)

#define BETA_EFF_DEFAULT        0.80f   // Trọng số biến thiên góc gập trong E_motion
#define T_ONSET_DEFAULT         0.18f   // Ngưỡng năng lượng khởi phát cử chỉ
#define T_OFFSET_DEFAULT        0.10f   // Ngưỡng năng lượng kết thúc cử chỉ (pha nghỉ)
#define ALPHA_EMA_DEFAULT       0.30f   // Hệ số lọc thông thấp EMA
#define ETA_ZVDC_DEFAULT        0.005f  // Tốc độ học đường nền thích nghi ZVDC
#define ONSET_CONFIRM_TARGET    4       // Số khung liên tiếp vượt ngưỡng onset (80 ms)
#define OFFSET_CONFIRM_TARGET   5       // Số khung liên tiếp dưới ngưỡng offset (100 ms)

// Các trạng thái của máy trạng thái Module 1
typedef enum {
    STATE_INIT = 0,             // Khởi tạo phần cứng và kiểm tra NVS
    STATE_CALIBRATION,          // Đang thực hiện chu trình hiệu chuẩn 10s
    STATE_STANDBY,              // Chờ cử chỉ, ghi bộ đệm vòng Pre-roll
    STATE_CAPTURING,            // Đang ghi nhận các khung mẫu cử chỉ ban đầu (< MIN_WINDOW_LEN)
    STATE_EVALUATING            // Cửa sổ đạt >= 15 khung, đẩy cuốn chiếu sang Module 2
} Module1State_t;

// 1. Cấu trúc hồ sơ hiệu chuẩn cá nhân lưu trong NVS Flash (Tổng kích thước: 56 byte)
typedef struct __attribute__((packed)) {
    uint32_t calib_magic;                   // 4 byte: Mã kiểm tra tính hợp lệ (0x53474C56)
    float    flex_min[NUM_FLEX_CHANNELS];   // 20 byte: Giá trị ADC khi duỗi thẳng tự nhiên (F_i,min)
    float    flex_max[NUM_FLEX_CHANNELS];   // 20 byte: Giá trị ADC khi nắm chặt tối đa (F_i,max)
    float    gyro_bias[3];                  // 12 byte: Độ lệch điểm không tĩnh của Gyro (b_gyro,x/y/z)
} CalibrationProfile_t;

// Thống kê thời gian và jitter phục vụ kiểm thử
typedef struct {
    uint32_t sample_count;                  // Tổng số mẫu đã xử lý
    int64_t  last_timestamp_us;             // Mốc thời gian lần lấy mẫu trước
    float    avg_period_ms;                 // Chu kỳ trung bình (mục tiêu: 20.00 ms)
    float    jitter_std_ms;                 // Độ lệch chuẩn jitter chu kỳ (mục tiêu: < 0.15 ms)
    float    last_exec_time_us;             // Thời gian thực thi chu kỳ gần nhất
    float    max_exec_time_us;              // Thời gian thực thi lớn nhất ghi nhận được
    float    m2_variance_acc;               // Tích lũy phương sai phục vụ Welford algorithm
} Module1TimingStats_t;

// Con trỏ hàm callback bàn giao dữ liệu sang Module 2
// is_partial: true nếu là bước đẩy cuốn chiếu trong lúc cử chỉ đang diễn ra, false khi hoàn tất cử chỉ
typedef void (*module1_gesture_callback_t)(const float window_buf[MAX_WINDOW_LEN][TOTAL_CHANNELS],
                                           uint16_t current_len,
                                           bool is_partial);

// Con trỏ hàm callback thông báo tiến trình đếm ngược hiệu chuẩn
// phase: 1 (Duỗi tay) hoặc 2 (Nắm tay)
// seconds_left: Số giây đếm ngược còn lại (5, 4, 3, 2, 1, 0: hoàn tất)
// status: ESP_OK nếu ghi NVS thành công, mã lỗi nếu thất bại (ví dụ ESP_ERR_INVALID_ARG nếu span < 300)
// prof: Con trỏ hồ sơ hiệu chuẩn vừa tính toán xong (hoặc NULL trong các bước đếm ngược)
typedef void (*module1_calib_callback_t)(uint8_t phase, uint8_t seconds_left, int32_t status, const CalibrationProfile_t *prof);
typedef void (*module1_sample_callback_t)(const float values[TOTAL_CHANNELS], int32_t mpu_error, uint32_t time_ms);

// 2. Cấu trúc quản lý trạng thái vận hành của Module 1
typedef struct {
    // Trạng thái máy
    Module1State_t state;
    volatile int32_t mpu_error;
    int32_t mpu_init_error;
    bool mpu_reference_valid;
    float mpu_reference_tilt[2];

    // Tham số hiệu chuẩn và đường nền thích nghi ZVDC
    CalibrationProfile_t calib;
    float baseline[NUM_FLEX_CHANNELS];      // Đường nền tham chiếu B_i(t) cập nhật theo ZVDC
    uint16_t rest_counter;                  // Bộ đếm số khung mẫu bàn tay đứng yên liên tiếp

    // Trạng thái bộ lọc EMA bậc nhất
    bool  ema_initialized;
    float x_filt[TOTAL_CHANNELS];           // Giá trị sau lọc EMA của 11 kênh

    // Trạng thái phát hiện khởi phát (Motion Onset)
    float prev_flex_norm[NUM_FLEX_CHANNELS];// Độ gập chuẩn hóa ở chu kỳ trước F_tilde(t-1)
    uint8_t onset_confirm_cnt;              // Bộ đếm xác nhận vượt ngưỡng liên tiếp (mục tiêu: 4 khung)
    uint8_t offset_confirm_cnt;             // Bộ đếm xác nhận dừng tay (mục tiêu: 5 khung)

    // Bộ đệm vòng tiền kích hoạt (Pre-roll Ring Buffer: 8 x 11 float = 352 byte)
    float preroll_buf[PREROLL_LEN][TOTAL_CHANNELS];
    uint8_t w_ptr;                          // Con trỏ ghi xoay vòng (0..7)

    // Đầu ra của Module 1 bàn giao sang Module 2
    float x_raw[TOTAL_CHANNELS];            // Dữ liệu thô tức thời
    float x_tilde[TOTAL_CHANNELS];          // Vector 11 kênh chuẩn hóa ở chu kỳ hiện tại
    float window_buf[MAX_WINDOW_LEN][TOTAL_CHANNELS]; // Ma trận cửa sổ X_window (t x 11)
    uint16_t current_window_len;            // Số hàng hiện tại của ma trận cửa sổ (t)

    // Năng lượng chuyển động chu kỳ hiện tại
    float a_dyn;
    float e_motion;

    // Thống kê thời gian
    Module1TimingStats_t timing;

    // Callback bàn giao sang Module 2
    module1_gesture_callback_t on_gesture_event;

    // Callback phản hồi đếm ngược hiệu chuẩn
    module1_calib_callback_t on_calib_event;
    module1_sample_callback_t on_sample;
} Module1Context_t;

#ifdef __cplusplus
}
#endif

#endif // MODULE1_TYPES_H

