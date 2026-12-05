#include "mpu6500_i2c_driver.h"
#include <driver/i2c.h>
#include <driver/gpio.h>
#include <esp_log.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

static const char *TAG = "MPU6500";
static bool s_i2c_initialized = false;

esp_err_t mpu6500_i2c_read_bytes(uint8_t reg_addr, uint8_t *data, size_t len) {
    if (!data || len == 0) return ESP_ERR_INVALID_ARG;
    return i2c_master_write_read_device(MPU6500_I2C_PORT, MPU6500_I2C_ADDR,
                                        &reg_addr, 1, data, len, pdMS_TO_TICKS(50));
}

esp_err_t mpu6500_i2c_write_byte(uint8_t reg_addr, uint8_t data) {
    uint8_t write_buf[2] = {reg_addr, data};
    return i2c_master_write_to_device(MPU6500_I2C_PORT, MPU6500_I2C_ADDR,
                                      write_buf, sizeof(write_buf), pdMS_TO_TICKS(50));
}

bool mpu6500_is_connected(void) {
    uint8_t who_am_i = 0;
    esp_err_t err = mpu6500_i2c_read_bytes(MPU6500_REG_WHO_AM_I, &who_am_i, 1);
    if (err != ESP_OK) return false;
    // MPU6500: 0x70, MPU9250: 0x71, MPU6050: 0x68
    return (who_am_i == 0x70 || who_am_i == 0x71 || who_am_i == 0x68);
}

esp_err_t mpu6500_init(void) {
    esp_err_t ret;

    // 1. Khởi tạo bus I2C Master Fast-mode 400kHz nếu chưa khởi tạo
    if (!s_i2c_initialized) {
        i2c_config_t conf = {
            .mode = I2C_MODE_MASTER,
            .sda_io_num = MPU6500_SDA_GPIO,
            .sda_pullup_en = GPIO_PULLUP_ENABLE,
            .scl_io_num = MPU6500_SCL_GPIO,
            .scl_pullup_en = GPIO_PULLUP_ENABLE,
            .master = {
                .clk_speed = MPU6500_I2C_FREQ_HZ
            },
            .clk_flags = 0
        };

        ret = i2c_param_config(MPU6500_I2C_PORT, &conf);
        if (ret != ESP_OK) {
            ESP_LOGE(TAG, "Lỗi cấu hình thông số I2C: %s", esp_err_to_name(ret));
            return ret;
        }

        ret = i2c_driver_install(MPU6500_I2C_PORT, conf.mode, 0, 0, 0);
        if (ret != ESP_OK) {
            ESP_LOGE(TAG, "Lỗi cài đặt driver I2C: %s", esp_err_to_name(ret));
            return ret;
        }
        s_i2c_initialized = true;
    }

    // Cấu hình chân ngắt INT (GPIO 19)
    gpio_config_t int_conf = {
        .pin_bit_mask = (1ULL << MPU6500_INT_GPIO),
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_DISABLE,
        .pull_down_en = GPIO_PULLDOWN_ENABLE,
        .intr_type = GPIO_INTR_POSEDGE
    };
    ret = gpio_config(&int_conf);
    if (ret != ESP_OK) return ret;

    // 2. Reset thiết bị MPU6500
    ret = mpu6500_i2c_write_byte(MPU6500_REG_PWR_MGMT_1, 0x80);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "Không thể giao tiếp với MPU6500 tại địa chỉ 0x%02X", MPU6500_I2C_ADDR);
        return ret;
    }
    vTaskDelay(pdMS_TO_TICKS(100));

    // 3. Đánh thức MPU6500 và tự động chọn nguồn xung nhịp tốt nhất (PLL Gyro)
    ret = mpu6500_i2c_write_byte(MPU6500_REG_PWR_MGMT_1, 0x01);
    if (ret != ESP_OK) return ret;

    // Kích hoạt tất cả 3 trục gia tốc và 3 trục con quay hồi chuyển
    ret = mpu6500_i2c_write_byte(MPU6500_REG_PWR_MGMT_2, 0x00);
    if (ret != ESP_OK) return ret;

    // 4. Cấu hình bộ lọc số thông thấp nội tại DLPF: DLPF_CFG = 4 (băng thông 20 Hz < fs/2 = 25 Hz)
    ret = mpu6500_i2c_write_byte(MPU6500_REG_CONFIG, 0x04);
    if (ret != ESP_OK) return ret;

    // Cấu hình bộ chia tần số lấy mẫu nội bộ: Sample Rate = 1000 / (1 + 19) = 50 Hz
    ret = mpu6500_i2c_write_byte(MPU6500_REG_SMPLRT_DIV, 19);
    if (ret != ESP_OK) return ret;

    // 5. Cấu hình thang đo Gyro: FS_SEL = 1 (+/- 500 deg/s, S_gyro = 65.5 LSB/(deg/s))
    // Bit 4:3 = 01 -> 0x08
    ret = mpu6500_i2c_write_byte(MPU6500_REG_GYRO_CONFIG, 0x08);
    if (ret != ESP_OK) return ret;

    // 6. Cấu hình thang đo Accel: ACCEL_FS_SEL = 1 (+/- 4g, S_acc = 8192 LSB/g)
    // Bit 4:3 = 01 -> 0x08
    ret = mpu6500_i2c_write_byte(MPU6500_REG_ACCEL_CONFIG, 0x08);
    if (ret != ESP_OK) return ret;

    // Cấu hình lọc số Accel nội tại DLPF: A_DLPFCFG = 4 (21.2 Hz)
    ret = mpu6500_i2c_write_byte(MPU6500_REG_ACCEL_CONFIG_2, 0x04);
    if (ret != ESP_OK) return ret;

    // 7. Cấu hình chân ngắt INT: Active high, push-pull, latch cho đến khi đọc
    ret = mpu6500_i2c_write_byte(MPU6500_REG_INT_PIN_CFG, 0x22);
    if (ret != ESP_OK) return ret;

    // Kích hoạt ngắt dữ liệu sẵn sàng (Data Ready Interrupt)
    // Pipeline polls at 50 Hz; no unused Data Ready interrupt.
    ret = mpu6500_i2c_write_byte(MPU6500_REG_INT_ENABLE, 0x00);
    if (ret != ESP_OK) return ret;

    // Kiểm tra định danh chip
    uint8_t who = 0;
    ret = mpu6500_i2c_read_bytes(MPU6500_REG_WHO_AM_I, &who, 1);
    if (ret != ESP_OK) return ret;
    if (who != 0x70) {
        ESP_LOGE(TAG, "Expected MPU6500 (0x70), got 0x%02X; refusing incompatible register map", who);
        return ESP_ERR_NOT_SUPPORTED;
    }
    ESP_LOGI(TAG, "Khởi tạo thành công MPU6500 qua I2C (400kHz, SDA=21, SCL=22, INT=19), WHO_AM_I = 0x%02X", who);

    return ESP_OK;
}

esp_err_t mpu6500_read_motion(const float gyro_bias[3], float imu_motion[NUM_IMU_CHANNELS]) {
    // Burst Read 14 byte từ địa chỉ 0x3B (ACCEL_XOUT_H)
    // [0..5]: Accel X, Y, Z (6 byte)
    // [6..7]: Temp (2 byte)
    // [8..13]: Gyro X, Y, Z (6 byte)
    uint8_t raw_buf[14];
    esp_err_t ret = mpu6500_i2c_read_bytes(MPU6500_REG_ACCEL_XOUT_H, raw_buf, 14);
    if (ret != ESP_OK) {
        return ret;
    }

    int16_t ax_raw = (int16_t)((raw_buf[0] << 8) | raw_buf[1]);
    int16_t ay_raw = (int16_t)((raw_buf[2] << 8) | raw_buf[3]);
    int16_t az_raw = (int16_t)((raw_buf[4] << 8) | raw_buf[5]);

    int16_t gx_raw = (int16_t)((raw_buf[8] << 8)  | raw_buf[9]);
    int16_t gy_raw = (int16_t)((raw_buf[10] << 8) | raw_buf[11]);
    int16_t gz_raw = (int16_t)((raw_buf[12] << 8) | raw_buf[13]);

    // 3 trục gia tốc quy đổi sang đơn vị g (Thang đo +/- 4g, S_acc = 8192 LSB/g)
    imu_motion[0] = ((float)ax_raw) / MPU6500_SCALE_ACCEL;
    imu_motion[1] = ((float)ay_raw) / MPU6500_SCALE_ACCEL;
    imu_motion[2] = ((float)az_raw) / MPU6500_SCALE_ACCEL;

    // 3 trục vận tốc góc quy đổi sang deg/s (Thang đo +/- 500 deg/s, S_gyro = 65.5 LSB/(deg/s)) và trừ độ lệch tĩnh
    float b_x = gyro_bias ? gyro_bias[0] : 0.0f;
    float b_y = gyro_bias ? gyro_bias[1] : 0.0f;
    float b_z = gyro_bias ? gyro_bias[2] : 0.0f;

    imu_motion[3] = (((float)gx_raw) / MPU6500_SCALE_GYRO) - b_x;
    imu_motion[4] = (((float)gy_raw) / MPU6500_SCALE_GYRO) - b_y;
    imu_motion[5] = (((float)gz_raw) / MPU6500_SCALE_GYRO) - b_z;

    return ESP_OK;
}
