# SignSpeak — mã nguồn đầy đủ

Đọc **[MODULE2_MODULE3.md](MODULE2_MODULE3.md)** để xem cấu trúc, phần cứng,
cài đặt, cách chạy và cách thêm ký hiệu A → B mà không xóa A.

- ESP32: `SignSpeakGloveFirmware/` (Module 1 + Module 2, PlatformIO).
- Android: `src/` + `android/` (Module 3, React/Capacitor).
- Database lớn: `public/models/vi_ngram.db` — hiện **schema rỗng**.
- Python tools: `tools/ngram_db.py`; cài `python -m pip install -r requirements.txt`.
- Thư viện app: `pnpm install`. Không cài npm/Android SDK bằng pip.
- Chuẩn bị DB thật: `pnpm model:import "/path/to/vi_bigram.db"`.
- Android: `pnpm android:open`, chọn điện thoại và Run trong Android Studio.
- Xuất toàn bộ source: `pnpm source:zip` → `public/downloads/signspeak-source.zip`.

Không có model cử chỉ giả hoặc corpus mẫu trong đường chạy sản phẩm.
Preview web không chạy native SQLite; kiểm thử ngôn ngữ thật trên APK Android.
