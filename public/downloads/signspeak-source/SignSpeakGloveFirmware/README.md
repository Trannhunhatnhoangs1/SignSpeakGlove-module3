# SignSpeak hardware firmware

Module 1 (source supplied by user) + Module 2 DTW run on one ESP32 DevKit.
Read `../MODULE2_MODULE3.md` before flashing, changing partitions or recording.

No simulated gesture input. Run `c` to calibrate and `/learn SLOT LABEL` to
enroll real sensor windows. No recognition until templates and a measured
`/threshold` are configured. This is template DTW, not a pretrained neural model.

`pio run -t uploadfs` erases learned templates; only use for first setup/reset.
Verify board/pin/flash layout. MPU6500 WHO_AM_I must be 0x70.
