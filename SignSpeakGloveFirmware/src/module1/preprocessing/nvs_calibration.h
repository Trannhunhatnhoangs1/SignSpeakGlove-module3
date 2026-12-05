#ifndef NVS_CALIBRATION_H
#define NVS_CALIBRATION_H

#include <esp_err.h>
#include "module1_types.h"

#ifdef __cplusplus
extern "C" {
#endif

#define NVS_GLOVE_NAMESPACE     "glove_cfg"
#define NVS_CALIB_BLOB_KEY      "calib_prof"

// Khởi tạo phân vùng NVS Flash
esp_err_t nvs_calibration_init(void);

// Nạp hồ sơ hiệu chuẩn từ NVS Flash. Trả về ESP_OK nếu hồ sơ hợp lệ
esp_err_t nvs_calibration_load(CalibrationProfile_t *calib);

// Lưu hồ sơ hiệu chuẩn 56 byte vào NVS Flash
esp_err_t nvs_calibration_save(const CalibrationProfile_t *calib);

// Xóa hồ sơ hiệu chuẩn trong Flash NVS
esp_err_t nvs_calibration_erase(void);

// Kiểm tra tính hợp lệ của hồ sơ hiệu chuẩn
bool nvs_calibration_is_valid(const CalibrationProfile_t *calib);

// Thiết lập hồ sơ mặc định trong trường hợp chưa hiệu chuẩn
void nvs_calibration_set_defaults(CalibrationProfile_t *calib);

#ifdef __cplusplus
}
#endif

#endif // NVS_CALIBRATION_H

