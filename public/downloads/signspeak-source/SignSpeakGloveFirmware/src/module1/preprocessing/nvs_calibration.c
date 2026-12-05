#include "nvs_calibration.h"
#include <nvs_flash.h>
#include <nvs.h>
#include <esp_log.h>
#include <math.h>
#include <string.h>

static const char *TAG = "NVS_CALIB";

esp_err_t nvs_calibration_init(void) {
    esp_err_t ret = nvs_flash_init();
    if (ret == ESP_ERR_NVS_NO_FREE_PAGES || ret == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_LOGW(TAG, "Phân vùng NVS cần xóa và khởi tạo lại");
        ESP_ERROR_CHECK(nvs_flash_erase());
        ret = nvs_flash_init();
    }
    return ret;
}

bool nvs_calibration_is_valid(const CalibrationProfile_t *calib) {
    if (!calib) return false;

    // 1. Kiểm tra Magic Code 0x53474C56 ("SGLV")
    if (calib->calib_magic != CALIB_MAGIC_CODE) {
        ESP_LOGW(TAG, "Magic code không khớp: 0x%08X (kỳ vọng 0x%08X)",
                 calib->calib_magic, CALIB_MAGIC_CODE);
        return false;
    }

    // 2. Kiểm tra điều kiện biên độ vật lý của cả 5 ngón: |F_max - F_min| > 300 mức ADC
    for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
        float span = fabsf(calib->flex_max[i] - calib->flex_min[i]);
        if (!isfinite(calib->flex_min[i]) || !isfinite(calib->flex_max[i]) ||
            span < MIN_FLEX_SPAN_ADC) {
            ESP_LOGW(TAG, "Kênh Flex [%d] không đạt điều kiện biên độ: span = %.1f < %.1f",
                     i, span, MIN_FLEX_SPAN_ADC);
            return false;
        }
    }

    for (int i = 0; i < 3; i++) {
        if (!isfinite(calib->gyro_bias[i])) return false;
    }
    return true;
}

void nvs_calibration_set_defaults(CalibrationProfile_t *calib) {
    if (!calib) return;
    calib->calib_magic = CALIB_MAGIC_CODE;
    for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
        // Giá trị danh định mạch chia áp: duỗi thẳng ~ 2048, gập chặt ~ 906
        calib->flex_min[i] = 2048.0f;
        calib->flex_max[i] = 906.0f;
    }
    calib->gyro_bias[0] = 0.0f;
    calib->gyro_bias[1] = 0.0f;
    calib->gyro_bias[2] = 0.0f;
    ESP_LOGI(TAG, "Đã nạp hồ sơ hiệu chuẩn mặc định (F_min=2048, F_max=906, Gyro_bias=0)");
}

esp_err_t nvs_calibration_load(CalibrationProfile_t *calib) {
    if (!calib) return ESP_ERR_INVALID_ARG;

    nvs_handle_t my_handle;
    esp_err_t err = nvs_open(NVS_GLOVE_NAMESPACE, NVS_READONLY, &my_handle);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "Không tìm thấy namespace '%s' trong NVS: %s",
                 NVS_GLOVE_NAMESPACE, esp_err_to_name(err));
        return err;
    }

    size_t required_size = sizeof(CalibrationProfile_t);
    err = nvs_get_blob(my_handle, NVS_CALIB_BLOB_KEY, calib, &required_size);
    nvs_close(my_handle);

    if (err != ESP_OK) {
        ESP_LOGW(TAG, "Không đọc được blob '%s': %s",
                 NVS_CALIB_BLOB_KEY, esp_err_to_name(err));
        return err;
    }

    if (required_size != sizeof(CalibrationProfile_t)) {
        ESP_LOGW(TAG, "Kích thước blob không khớp: %d byte (kỳ vọng %d byte)",
                 (int)required_size, (int)sizeof(CalibrationProfile_t));
        return ESP_ERR_INVALID_SIZE;
    }

    if (!nvs_calibration_is_valid(calib)) {
        return ESP_ERR_INVALID_STATE;
    }

    ESP_LOGI(TAG, "Đã nạp thành công hồ sơ hiệu chuẩn từ Flash NVS (56 byte hợp lệ)");
    return ESP_OK;
}

esp_err_t nvs_calibration_save(const CalibrationProfile_t *calib) {
    if (!calib) return ESP_ERR_INVALID_ARG;

    if (!nvs_calibration_is_valid(calib)) {
        ESP_LOGE(TAG, "Hồ sơ hiệu chuẩn không hợp lệ, từ chối ghi vào Flash NVS");
        return ESP_ERR_INVALID_ARG;
    }

    nvs_handle_t my_handle;
    esp_err_t err = nvs_open(NVS_GLOVE_NAMESPACE, NVS_READWRITE, &my_handle);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "Lỗi mở NVS ghi '%s': %s", NVS_GLOVE_NAMESPACE, esp_err_to_name(err));
        return err;
    }

    err = nvs_set_blob(my_handle, NVS_CALIB_BLOB_KEY, calib, sizeof(CalibrationProfile_t));
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "Lỗi nvs_set_blob: %s", esp_err_to_name(err));
        nvs_close(my_handle);
        return err;
    }

    err = nvs_commit(my_handle);
    nvs_close(my_handle);

    if (err == ESP_OK) {
        ESP_LOGI(TAG, "Đã ghi thành công 56 byte hồ sơ hiệu chuẩn vào Flash NVS");
    } else {
        ESP_LOGE(TAG, "Lỗi nvs_commit: %s", esp_err_to_name(err));
    }

    return err;
}

esp_err_t nvs_calibration_erase(void) {
    nvs_handle_t my_handle;
    esp_err_t err = nvs_open(NVS_GLOVE_NAMESPACE, NVS_READWRITE, &my_handle);
    if (err != ESP_OK) return err;

    err = nvs_erase_key(my_handle, NVS_CALIB_BLOB_KEY);
    if (err == ESP_OK) {
        err = nvs_commit(my_handle);
        ESP_LOGI(TAG, "Đã xóa hồ sơ hiệu chuẩn khỏi Flash NVS");
    }
    nvs_close(my_handle);
    return err;
}
