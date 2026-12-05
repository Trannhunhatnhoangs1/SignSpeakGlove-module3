#ifndef MPU6500_I2C_DRIVER_H
#define MPU6500_I2C_DRIVER_H

#include <stdint.h>
#include <esp_err.h>
#include "module1_types.h"

#ifdef __cplusplus
extern "C" {
#endif

#define MPU6500_I2C_ADDR            0x68
#define MPU6500_I2C_PORT            I2C_NUM_0
#define MPU6500_SDA_GPIO            GPIO_NUM_21
#define MPU6500_SCL_GPIO            GPIO_NUM_22
#define MPU6500_INT_GPIO            GPIO_NUM_19
#define MPU6500_I2C_FREQ_HZ         400000      // Fast-mode 400 kHz

// MPU6500 Register Map
#define MPU6500_REG_SMPLRT_DIV      0x19
#define MPU6500_REG_CONFIG          0x1A
#define MPU6500_REG_GYRO_CONFIG     0x1B
#define MPU6500_REG_ACCEL_CONFIG    0x1C
#define MPU6500_REG_ACCEL_CONFIG_2  0x1D
#define MPU6500_REG_INT_PIN_CFG     0x37
#define MPU6500_REG_INT_ENABLE      0x38
#define MPU6500_REG_INT_STATUS      0x3A
#define MPU6500_REG_ACCEL_XOUT_H    0x3B
#define MPU6500_REG_PWR_MGMT_1      0x6B
#define MPU6500_REG_PWR_MGMT_2      0x6C
#define MPU6500_REG_WHO_AM_I        0x75

#define MPU6500_SCALE_ACCEL         8192.0f     // Thang đo +/- 4g
#define MPU6500_SCALE_GYRO          65.5f       // Thang đo +/- 500 deg/s

// Khởi tạo ngoại vi I2C Master Fast-mode 400kHz và cấu hình cảm biến MPU6500
esp_err_t mpu6500_init(void);

// Đọc cụm (Burst Read) len byte từ thanh ghi reg_addr của MPU6500
esp_err_t mpu6500_i2c_read_bytes(uint8_t reg_addr, uint8_t *data, size_t len);

// Ghi 1 byte vào thanh ghi reg_addr
esp_err_t mpu6500_i2c_write_byte(uint8_t reg_addr, uint8_t data);

// Đọc đồng thời 6 trục chuyển động (3 trục gia tốc g, 3 trục con quay hồi chuyển deg/s)
// imu_motion[0..2] = a_x, a_y, a_z (g)
// imu_motion[3..5] = w_x, w_y, w_z (deg/s đã trừ gyro_bias)
esp_err_t mpu6500_read_motion(const float gyro_bias[3], float imu_motion[NUM_IMU_CHANNELS]);

// Kiểm tra sự hiện diện của chip MPU6500
bool mpu6500_is_connected(void);

#ifdef __cplusplus
}
#endif

#endif // MPU6500_I2C_DRIVER_H

