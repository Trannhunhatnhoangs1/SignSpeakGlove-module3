# SignSpeak — cấu trúc, triển khai, vận hành và thêm dữ liệu

## 1. Phạm vi bản giao

Giữ source phần cứng Module 1, DTW Module 2 và BLE đang có. Đổi Module 3 từ
SQLite/WASM sang **SQLite native của Android**. Không cần database server, cloud,
API key, plugin SQLite bên thứ ba hoặc Python trên điện thoại.

`public/models/vi_ngram.db` hiện là **SQLite schema-only, không có dữ liệu ngôn ngữ**.
Không nhận dạng ngôn ngữ khi chưa thêm DB thật; không âm thầm fallback demo.
Mẫu cử chỉ thật phải được người dùng ghi trên board bằng `/learn`.

Toàn bộ source nằm trong repository. `pnpm source:zip` tạo ZIP đầy đủ source app,
Android, firmware, tests, tools, docs và DB đang đóng gói; không chứa dependencies,
build, khóa ký APK, .env hay các mẫu sensor trong flash của board.
ZIP có DB gì phụ thuộc file đang ở public/models tại lúc export; bản giao là DB rỗng.

## 2. Cấu trúc source

```text
SignSpeakGloveFirmware/
  src/
    module1/
      sensors/                    # flex_adc_driver.c/.h, mpu6500_i2c_driver.c/.h
      preprocessing/              # EMA, orientation, NVS calibration, onset, ZVDC
      module1_pipeline.c/.h       # Lấy mẫu 50Hz, phát cửa sổ cử chỉ
      module1_types.h
    module2/
      dtw.h                       # Chi phí DTW 11 kênh
      recognizer.cpp/.h           # Enrollment, LittleFS, top3
    ble_transport.cpp/.h          # FIFO, Notify, ACK/retry
    main.cpp                      # Task acquisition + lệnh Serial + nhận dạng
  data/README.txt
  partitions.csv
  platformio.ini
  README.md
src/
  module3/
    model.ts                      # Bridge gọi plugin Android
    ngram.ts                      # N-gram async + cache tối đa 8192 số
    protocol.ts                   # UTF-8 frame, validate, ACK/dedup
    SentencePanel.tsx             # Câu nháp, hàng đợi xử lý tuần tự, xác nhận
  App.tsx                         # 4 tab, BLE, TTS, lịch sử
  main.tsx
  index.css
  vite-env.d.ts
android/
  app/src/main/java/com/signspeak/glove/
    MainActivity.java             # Đăng ký plugin nội bộ
    NgramDatabasePlugin.java      # Stream asset, SQLite read-only, background thread
  app/src/main/AndroidManifest.xml # Quyền Android hiện có
  app/src/main/res/                # Icon, splash, layout, strings
  app/src/test/                    # Test Android mẫu
  app/src/androidTest/
  gradle/                         # Gradle wrapper
  ...                             # build.gradle, settings, variables, gradlew
public/
  models/
    vi_ngram.db                   # ĐẶT DB Ở ĐÂY thông qua model:import
    model.json                    # SHA-256, total, vocab, bytes do tool sinh
    README.md
  downloads/signspeak-source.zip  # Gói source được export
scripts/
  prepare-model.mjs               # pnpm model:import → Python stdlib
  python.mjs                      # Chọn python/python3 theo OS
  export-source.py                # Xuất source ZIP
tools/ngram_db.py                 # Chuẩn bị DB lớn / bổ sung corpus
tests/
  module3.test.ts
  test_ngram_db.py
  dtw_test.cpp
requirements.txt
package.json / pnpm-lock.yaml
capacitor.config.ts / vite.config.ts / tsconfig.json / index.html
README.md / MODULE2_MODULE3.md
.figma/make/site.json             # Metadata được Vite import
```

`.pio`, `node_modules`, `.gradle`, build sinh tự động, không phải source cần copy.
Firmware là project riêng, không import vào React.

## 3. Luồng thực thi

```text
5 Flex + MPU6500
 → Module 1: hiệu chuẩn/lọc/chuẩn hóa/tách cửa sổ
 → Module 2: DTW so mẫu thật → top-K ứng viên
 → BLE Notify (session,seq,items)
 → App ghép frame/validate/dedup
 → native SQLite SELECT theo ngữ cảnh
 → chọn từ, cập nhật câu nháp → ACK
 → xác nhận câu → lịch sử localStorage + Android TTS
```

App xử lý SQLite bất đồng bộ, cùng một queue cho packet, retry và thao tác xác nhận.
Commit dedup sau khi xử lý thành công; packet retry chỉ gửi lại ACK.
Không đọc TTS từng mảnh BLE hoặc từng danh sách ứng viên.
Score DTW chưa trộn với score n-gram; giữ cách chấm Python: âm tiết NFC lowercase,
trung bình log-probability, nội suy unigram/bigram/trigram .1/.3/.6,
renormalize khi thiếu ngữ cảnh, add-one unigram, giữ thứ tự khi bằng điểm.

## 4. Phần cứng hiện được cấu hình

Một ESP32 classic DevKit 4MB chứa cả Module 1 và Module 2:

| Cảm biến | Chân |
|---|---|
| Flex cái | GPIO36 / ADC1_CH0 |
| Flex trỏ | GPIO39 / ADC1_CH3 |
| Flex giữa | GPIO34 / ADC1_CH6 |
| Flex áp út | GPIO35 / ADC1_CH7 |
| Flex út | GPIO32 / ADC1_CH4 |
| MPU6500 SDA/SCL | GPIO21/GPIO22, I²C 0x68 |
| MPU INT | GPIO19 khai báo; pipeline hiện polling |

AD0=0; GND chung, đúng nguồn/module, logic ESP32 3.3V, không đưa 5V vào ADC/GPIO.
Flex cần mạch chia áp đúng, giá trị điện trở phải phù hợp cảm biến thật.
MPU6500 WHO_AM_I phải 0x70; không tự xem MPU6050/9250 là cùng chip.
Nếu thực tế hai ESP32 hoặc board khác, phải đổi kiến trúc/chân tương ứng.

## 5. Cài công cụ

### Máy tính

1. Node/pnpm tương thích Capacitor 8 và dự án (Node 22+ phù hợp), Python 3.10+.
2. Android Studio, JDK 21, Android SDK 36 và platform-tools; kiểm tra thêm yêu cầu
   Gradle/Capacitor theo phiên bản cài. Bật USB debugging trên điện thoại.
3. VS Code + PlatformIO IDE, hoặc PlatformIO CLI từ requirements.
4. Driver USB đúng loại chip USB/UART trên board.

```sh
python -m venv .venv
# Windows PowerShell:
.venv\\Scripts\\Activate.ps1
# Linux/macOS:
# source .venv/bin/activate

python -m pip install -r requirements.txt
pnpm install
```

`requirements.txt` cài PlatformIO, không cài React/Gradle/Android SDK.
Tool SQLite dùng `sqlite3` thuộc Python stdlib, không cần pip sqlite3/datasets.
Nếu tự chạy script build_db.py cũ tải HuggingFace, dùng requirements riêng của
project Python đó; tool hiện tại làm việc với DB/corpus đã có, không tải corpus mạng.

### Điện thoại

Cài/bật voice tiếng Việt offline nếu cần TTS hoàn toàn offline.
Voice do engine cung cấp có thể dùng mạng; không mặc định mọi voice đều local.
Không cần Python, pip, SQLite app hoặc server trên điện thoại.

## 6. Đặt database lớn

### Đã kiểm tra vi_bigram.db trong ZIP người dùng

- File 27.041.792 byte.
- `unigrams`: 128.256 dòng.
- `bigrams`: 1.249.722 dòng.
- Không có bảng trigrams.
- Schema thật:

```sql
CREATE TABLE unigrams (
  word TEXT PRIMARY KEY, count INTEGER
) WITHOUT ROWID;
CREATE TABLE bigrams (
  w1 TEXT, w2 TEXT, count INTEGER,
  PRIMARY KEY(w1,w2)
) WITHOUT ROWID;
```

Đây là thống kê âm tiết và cặp âm tiết, KHÔNG chứa vector flex/IMU cho chữ A/B.
Ảnh vi_ngram.db khoảng 93MiB chưa cung cấp nội dung; tool hỗ trợ thêm bảng
`trigrams(w1,w2,w3,count)` nếu schema đúng, không tuyên bố đã kiểm tra file trong ảnh.

### Lệnh đóng gói

Giữ DB gốc ở thư mục dữ liệu của bạn, rồi chạy tại root:

```sh
pnpm model:import "D:/du-lieu/vi_bigram.db"
# hoặc:
pnpm model:import "D:/du-lieu/vi_ngram.db"
pnpm android:open
```

Tool tạo bản chuẩn bị tại `public/models/vi_ngram.db`, không sửa DB nguồn.
Không bắt buộc có cả 2 DB; loader dùng tên đích chung, tự nhận biết có trigram.
Không chỉ copy DB bằng tay rồi giữ model.json cũ.

Chuẩn bị trên máy tính bằng SQLite disk-backed, copy theo trang, cache khoảng8MiB,
temp trên đĩa; thêm index còn thiếu, bảng context_bigrams/context_trigrams và
model_stats. Tổng ngữ cảnh tính từ n-gram còn giữ trong DB, đúng cách pruning của
Python cũ. Tính SHA-256 streaming, ghi model.json để cập nhật phiên bản.
Nguồn không cần có bảng derived này trước import.

### Vì sao phù hợp DB lớn hơn

Android lần đầu stream asset bằng buffer64KiB vào private storage; không đi qua
JavaScript ArrayBuffer/base64. Kiểm SHA, validate, promote file rồi mở read-only.
Lần sau dùng bản đã cài theo SHA. APK có DB mới → SHA mới → cài bản mới; chỉ xóa
bản cũ sau khi mở bản mới thành công. Không phụ thuộc versionCode để nhận đổi DB.
SQLite chạy ở worker Java, cache trang cấu hình khoảng8MiB, query trả tối đa32 dòng.
N-gram chỉ query khóa cần dùng và cache8192 số, không SUM toàn bảng lúc nhận từ.

Cần đủ đĩa cho APK, bản SQLite riêng và bản tạm khi cập nhật, thực tế nên dự phòng
nhiều lần kích thước DB. Import có thể lâu vì validate/index/aggregate; benchmark
trên điện thoại đích. Native không đồng nghĩa RAM hoặc latency bằng0.
DB rỗng đi kèm chỉ đánh dấu chỗ đặt file; app báo chưa sẵn sàng, không nhận ACK
ngôn ngữ cho đến khi đóng gói/cài DB thật.

Preview trình duyệt không có SQLite Android: vẫn xem giao diện/TTS web, nhưng
không chạy n-gram thật. Không fallback WASM toàn DB. `sql.js` chỉ là dev dependency
cho unit test in-memory, không nằm trong bundle runtime.

## 7. Build và chạy app

```sh
pnpm install
pnpm model:import "D:/du-lieu/vi_ngram.db"
pnpm android:open
```

`android:open` đã build web + cap sync android rồi mở Android Studio.
Chọn thiết bị và Run; build APK qua Android Studio. Khi chỉ đổi DB vẫn phải sync/
build/cài lại APK. Giữ package/app data khi cập nhật để giữ lịch sử/settings;
uninstall/clear data sẽ xóa dữ liệu cục bộ.
Plugin `NgramDatabasePlugin.java` tự đăng ký trong MainActivity, không cần
`pnpm add @capacitor-community/sqlite`. Không hỗ trợ iOS ở bản này.

## 8. Build/nạp firmware thật

Mở folder firmware riêng:

```sh
cd SignSpeakGloveFirmware
pio run
pio run -t upload
# CHỈ LẦN ĐẦU hoặc khi chủ ý reset mẫu:
pio run -t uploadfs
pio device monitor -b 115200
```

`uploadfs` ghi đè LittleFS, XÓA TẤT CẢ mẫu đã học. Không chạy mỗi lần thêm chữ B!
Board/flash/partition phải đúng trước nạp; sao lưu board trước đổi phân vùng.
platformio.ini ghim espressif32@6.10.0, ArduinoJson tự cài, BLE có trong core.
Nguồn firmware không đổi trong bản chuyển native DB này.

### Hiệu chuẩn

Serial UTF-8, LF/CRLF:

```text
c
```

Theo CAL countdown: duỗi tự nhiên/đứng yên5s, nắm tay5s. Chờ lưu NVS thành công.
Mỗi flex cần span tối thiểu300 ADC. `s` xem lỗi IMU/raw/timing50Hz.
Profile hiệu chuẩn thay đổi thì mẫu có fingerprint cũ không được so; phải ghi lại
các mẫu. Không hiệu chuẩn lại chỉ vì thêm nhãn mới nếu điều kiện đeo không đổi.

## 9. Đang có chữ A, thêm chữ B mà giữ A như thế nào?

### 9.1 Dữ liệu NHẬN DẠNG CỬ CHỈ — nằm trong flash ESP32

```text
/list
```

Ví dụ A đã nằm slot0,1,2. Chọn slot trống3,4,5 để thêm B:

```text
/learn 3 B
```

Chờ `[ARMED]`, nghỉ tay rồi làm ký hiệu B thật một lần, chờ `[LEARN SAVED]`.
Lặp lại từng lệnh, mỗi lần làm lại B:

```text
/learn 4 B
/learn 5 B
/list
```

A vẫn ở0,1,2; B mới ở3,4,5. Không cần sửa C++ để thêm nhãn.
Có12 slot0..11 cho TẤT CẢ mẫu; mỗi `/learn` chiếm1 slot, không phải12 nhãn xN mẫu.
Ghi vào slot có sẵn sẽ thay mẫu slot đó. `/erase 3` chỉ xóa slot3.
Nhãn UTF-8 tối đa47byte, 15..75 khung x11 kênh.
Chỉ gõ `/learn 3 B` chưa tạo mẫu; PHẢI làm cử chỉ thật sau đó.
Nếu quá30s hoặc không vượt điều kiện onset/offset thì không ghi được.
Không `uploadfs`, không đổi calibration nếu muốn giữ mẫu A có hiệu lực.
Đổi người đeo/vị trí sensor hoặc recalibrate thì ghi lại cả A và B.

### 9.2 Ngưỡng nhận dạng

Ban đầu threshold=0, nhận dạng khóa. Có thể đặt `/threshold 1` để đo trên cử chỉ
held-out, chưa nối app, xem DTW distance cho đúng/sai. Chọn cutoff từ phân bố đo
thật, không lấy1 làm ngưỡng sản phẩm mặc định. Sau đo, reboot xóa FIFO thử rồi đặt:

```text
/threshold <giá-trị-đã-đo>
```

Thay placeholder bằng số thật; threshold chỉ giữ RAM, phải đặt lại sau reboot.
Với chữ A/B tĩnh: pipeline hiện dựa chuyển động onset/offset, phải tạo cửa sổ
cử chỉ thật (chuyển sang tư thế rồi giữ/nghỉ). Chưa có bộ static-pose sampling
riêng; chỉ giữ tay tĩnh từ đầu có thể không tạo cửa sổ.
DTW cá nhân hóa không bảo đảm phân biệt A/B: đo confusion/false-positive thực tế.

### 9.3 Dữ liệu NGÔN NGỮ — nằm trong vi_bigram/vi_ngram.db trên app

Thêm cử chỉ B trên board KHÔNG tự thêm thống kê B vào SQLite.
Ngược lại thêm dòng 'b' trong SQLite KHÔNG dạy ESP32 nhận dạng hình tay B.
Nếu app nhận chỉ một ứng viên B, vẫn chọn được B dù chưa có trong DB nhờ unigram
smoothing; nếu nhiều ứng viên thì thống kê ngữ cảnh sẽ ảnh hưởng lựa chọn.

Không thêm ký hiệu bằng SQL ngẫu nhiên count=100 rồi coi là đã huấn luyện.
Thêm văn bản thực, ví dụ tạo file UTF-8 corpus cá nhân ở ngoài source:

```text
tôi muốn uống nước.
tôi cần giúp đỡ.
```

Nếu thật sự xử lý chữ cái, corpus cần phản ánh cách đọc chữ cái trong miền dùng.
N-gram hiện dựa âm tiết, không phải mô hình sửa chính tả/ghép chuỗi chữ cái.
Nó không tự biến chuỗi A,B thành từ hay chuyển ngữ pháp ký hiệu sang tiếng Việt.

Chạy trên BẢN LÀM VIỆC của DB gốc:

```sh
python tools/ngram_db.py append --db "D:/du-lieu/vi_ngram.db" --text "D:/du-lieu/corpus-moi.txt" --weight 1
pnpm model:import "D:/du-lieu/vi_ngram.db"
pnpm android:open
```

Tool backup thành `vi_ngram.before-update.db` trước khi sửa, upsert cộng count
vào các khóa đang có, thêm khóa mới, giữ dữ liệu cũ. Backup đã tồn tại thì dừng,
bạn chuyển backup sang nơi an toàn trước lần sửa kế tiếp. Lỗi transaction rollback.
Chạy append hai lần cùng corpus sẽ đếm hai lần; lưu nhật ký corpus đã thêm.
Không hỗ trợ tự trừ corpus đã thêm; phục hồi backup nếu nhập nhầm.
Không vượt ranh giới dấu câu/dòng; NFC lowercase và đếm âm tiết.
DB bigram chỉ cập nhật unigram/bigram, không tự suy trigram từ dữ liệu cặp cũ.
Muốn trigram đầy đủ phải build lại từ corpus gốc với pipeline riêng.

## 10. Chạy hệ thống hàng ngày

1. Bật board có calibration và templates.
2. Đặt cutoff đã đo sau reboot.
3. Mở APK có DB thật, chờ SQLite native sẵn sàng.
4. Kết nối SignSpeakGlove, cấp Bluetooth/Nearby Devices.
5. Thực hiện ký hiệu đã ghi mẫu; xem DTW/QUEUED/ACK.
6. Nghỉ tay, đợi giao hết packet, bấm Xác nhận câu trên app.
7. App lưu lịch sử localStorage và đọc nếu bật tự động.

`/end` xác nhận từ board, `/reset` bỏ câu, `/retry` thử lại FIFO sau timeout.
Không trộn xác nhận trên app khi board còn dữ liệu chưa giao.

## 11. Kiểm thử / giới hạn còn lại

```sh
pnpm test:modules
pnpm test:db
pnpm exec tsc --noEmit
pnpm build
g++ -std=c++11 tests/dtw_test.cpp -o /tmp/signspeak-dtw-test
/tmp/signspeak-dtw-test
```

Unit tests dùng fixture tổng hợp CHỈ TRONG TEST, không có dữ liệu giả chạy sản phẩm.
Test DB không phụ thuộc database người dùng; kiểm tra thêm B không mất A,
backup, metadata/hash, DB sai không ghi đè output. Test JS kiểm tra async scoring,
UTF-8 split/DataView offset, ACK/dedup và DB rỗng bị chặn.

Native Java cần build Gradle/Android Studio trên máy có JDK/SDK; web build
không chứng minh native compile hoặc BLE/TTS hoạt động. Thử first install,
relaunch, cập nhật DB mới, DB rỗng/hỏng, mất Bluetooth, 3 retry, chuyển tab, airplane
mode/TTS local, giữ tư thế lâu và hai sự kiện cùng nhãn. Đo RAM/latency với DB93MiB.

Giới hạn không đổi: FIFO BLE8 + queue cửa sổ2 + một kết quả chờ; full có thể mất
cửa sổ, phải giảm nhịp. ACK sau xử lý RAM không phải durable inbox; restart app
có thể xử lý lặp pending packet. Chưa exactly-once qua crash, chưa auto reconnect/
backoff, chưa bonding/mã hóa BLE chủ động. Chunk20byte/25ms, timeout2.5s sau mảnh
cuối, tối đa3retry, giữ head khi hết retry. Native query chậm → board có thể retry;
queue app tuần tự + dedup sẽ ACK lại sau khi xong. Câu nháp tối đa100 mục.
TTS latency cũ không đại diện latency sensor→ngôn ngữ→giọng.

## 12. Xuất toàn bộ source

```sh
pnpm source:zip
```

Lấy `public/downloads/signspeak-source.zip`, hoặc nút tải source trong app.
Các file cũ không cần sửa vẫn được giữ trong ZIP. ZIP không kèm node_modules/
.pio/build nên máy nhận phải chạy install/build theo hướng dẫn trên.
