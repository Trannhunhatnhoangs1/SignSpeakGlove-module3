# SignSpeak — mô phỏng 3D bàn tay trái

Mở `index.html` bằng Chrome/Edge (hoặc nhấp đúp `Mo_mo_phong.cmd`). Không cần cài Python, npm hay tải thư viện mạng. Mặc định nhìn mu bàn tay trái, ngón cái ở bên phải khi bàn tay không xoay; hướng IMU có thể xoay mô hình. Bấm **Phát** để xem demo 75 mẫu tổng hợp. Kéo trong khung để xoay riêng bàn tay quanh tâm của nó và cuộn để thu phóng.

## Dùng dữ liệu mục 5

Bật **Di chuyển tay** rồi kéo trong khung 3D để đặt tay sang trái, phải, lên hoặc xuống. Bạn cũng có thể chọn khung 3D và dùng phím mũi tên. Bấm **Về giữa** để đặt lại vị trí, hoặc tắt **Di chuyển tay** để kéo xoay trở lại. Vị trí này chỉ phục vụ hiển thị, kể cả khi đang phát mẫu.

Bấm **Mở file CSV / JSON**, hoặc mở **Dán ma trận window_buf** rồi bấm **Nạp dữ liệu**.

Để đánh dấu một mẫu CSV đã có, bấm **Chọn thư mục dataset** và chọn thư mục gốc chứa các nhóm mẫu, ví dụ `DATN/datasets`. Bấm **Mở file CSV / JSON** và mở một mẫu trong thư mục nhãn, ví dụ `tu_the_tinh/A/sample_01.csv`. Sau khi xem lại, tích hoặc bỏ tích ô **Mẫu đại diện**. Web cập nhật `manifest.csv` ngay và giữ nguyên file mẫu. Tính năng này cần trình duyệt hỗ trợ chọn file và thư mục qua File System Access, như Chrome/Edge trên localhost.

Mỗi hàng có đúng 11 số:

```text
F_thumb,F_index,F_middle,F_ring,F_little,ax,ay,az,gx,gy,gz
```

- Flex đã được hiệu chuẩn và chuẩn hóa [0,1]: 0 duỗi, 1 gập; không đưa ADC thô vào.
- Gia tốc ax/ay/az: đơn vị g, giữ thành phần trọng lực.
- Gyro gx/gy/gz: độ/giây, đã trừ bias từ hiệu chuẩn Module 1.
- Mặc định 20 ms/mẫu = 50 Hz; cửa sổ tối đa 75 hàng. Dưới 15 hàng vẫn xem được nhưng có cảnh báo chưa đạt T_min của Module 2.

CSV không tiêu đề:

```csv
0.02,0.01,0.03,0.02,0.01,0.04,-0.02,0.99,0.5,-0.3,0.2
0.05,0.06,0.07,0.06,0.05,0.04,-0.02,0.99,0.5,-0.3,0.2
```

Hoặc JSON ma trận, hay đối tượng có trường `window_buf`:

```json
{"window_buf": [[0.02,0.01,0.03,0.02,0.01,0.04,-0.02,0.99,0.5,-0.3,0.2]]}
```

Có thể mở trực tiếp CSV 13 cột do `firmware/main.cpp` xuất bằng lệnh `d`:

```csv
frame,time_ms,flex1_thumb,flex2_index,flex3_mid,flex4_ring,flex5_pinky,acc_x,acc_y,acc_z,gyro_x,gyro_y,gyro_z
0,0,0.02,0.01,0.03,0.02,0.01,0.04,-0.02,0.99,0.5,-0.3,0.2
```

Hai dòng dấu mốc `--- CSV DUMP...` và `--- HET DU LIEU CSV ---` cũng được chấp nhận. Nếu có tiêu đề, dùng đúng tên cột trên. Timestamp phải tăng, frame phải liên tiếp; nhịp phát và tích phân IMU sử dụng khoảng cách timestamp thực tế. Mốc thời gian đầu được đưa về 0. Nhãn pre-roll giả sử dữ liệu bắt đầu ở hàng 0 của một cửa sổ mục 5.

`example_window.csv` là một cửa sổ demo tổng hợp hợp lệ; không phải bản đo phần cứng. Các hàng rời rạc ở mục 5 của tài liệu không chứa đủ 75 mẫu và không được coi là một bản ghi đầy đủ.

## Đọc ESP32 qua USB

1. Dùng Chrome hoặc Edge, đóng PlatformIO Serial Monitor và mọi chương trình đang giữ COM.
2. Bấm **Kết nối cổng COM**, chọn ESP32; tốc độ 115200 baud.
3. Nạp firmware trong dự án vào ESP32. Bấm **Kết nối cổng COM**: trình duyệt gửi lệnh `1`, nhận các mẫu 11 kênh sau tiền xử lý và cập nhật bàn tay trực tiếp. Lệnh `0` dừng luồng.
4. Muốn phát lại cử chỉ đã ghi, bấm **Đọc cửa sổ gần nhất (d)**. Tính năng này dừng luồng trực tiếp; ngắt rồi kết nối lại để xem trực tiếp. Không có cử chỉ đã ghi thì không có cửa sổ phát lại.

### Hiệu chỉnh găng trên ứng dụng

Sau khi kết nối COM, bấm **Hiệu chỉnh găng tay (c)**. Trong 5 giây đầu, giơ bàn tay, duỗi các ngón và giữ yên; trong 5 giây tiếp theo nắm chặt bàn tay. Giao diện hiển thị đếm ngược do firmware gửi và biên độ ADC của cả năm ngón. Chỉ coi là thành công khi firmware báo đã lưu và cả năm biên độ đạt ít nhất 300 ADC. Khi MPU lỗi, tư thế không ổn định hoặc không lưu được NVS, hãy kiểm tra thông báo và thử lại. Luồng trực tiếp tạm dừng trong lúc hiệu chỉnh và được yêu cầu chạy lại khi kết thúc.

Nếu mất kết nối hoặc không nhận đủ kết quả, ứng dụng không thể xác nhận hiệu chỉnh thành công. Mốc hướng tay được giữ trong RAM của firmware và cần hiệu chỉnh lại sau khi bo khởi động lại.

### Thu mẫu có nhãn

Tạo thư mục dataset, chọn thư mục và kết nối ESP32. Nhập nhãn, bấm **Chuẩn bị thu mẫu** và chờ 3 giây. Với cử chỉ động, thực hiện cử chỉ; web tự chốt sau 75 mẫu (khoảng 1,5 giây ở 50 Hz), hoặc bấm **Hoàn tất và xem mẫu** sớm. Web thu trực tiếp các mẫu sau đếm ngược; lượt thu bị hủy nếu luồng dữ liệu gián đoạn. Kiểm tra bản xem lại rồi chọn **Lưu mẫu** hoặc **Hủy mẫu**.

Để thu chữ hoặc số, chọn **Tư thế tĩnh (chữ / số)**, tạo dáng trong 3 giây đếm ngược rồi giữ yên. Web tự thu khoảng 1 giây từ luồng trực tiếp, phát lại và cho chọn lưu hoặc hủy. Mẫu được lưu riêng tại `dataset/tu_the_tinh/<nhãn>/sample_01.csv` và vẫn chứa đủ 11 kênh; nút áp dụng IMU chỉ ảnh hưởng hiển thị. Nếu luồng thiếu dữ liệu hoặc MPU báo lỗi, lượt thu bị hủy. Cảnh báo chuyển động chỉ là kiểm tra sơ bộ; xem lại mẫu trước khi lưu.

Khi xem lại mẫu tĩnh hoặc động vừa thu, tích **Đánh dấu làm mẫu đại diện** rồi bấm **Lưu mẫu**. Web ghi đường dẫn tương đối, nhãn và `role=reference` vào `manifest.csv` ở thư mục dataset đã chọn. `session_id` và `quality` để trống. Nếu file mẫu đã lưu nhưng manifest ghi lỗi, bấm **Lưu mẫu** để thử lại phần đánh dấu. Firmware dùng bộ mẫu đã biên dịch, còn `dtw/evaluate_dataset.py` hiện vẫn tự chọn mẫu đại diện bằng DTW.

Chỉ cửa sổ có đủ dấu mốc, đúng số khung firmware thông báo và 15–75 hàng hợp lệ mới được lưu. Lệnh `d` luôn trả cửa sổ gần nhất: nếu chuyển động mới không kích hoạt onset, nó có thể trả mẫu cũ. Xem lại cửa sổ vừa phát và loại mẫu sai hoặc trùng. Cử chỉ tĩnh có thể không kích hoạt phát hiện; cần kiểm tra bằng găng thật. Không chạy đồng thời nhiều trang thu vào cùng thư mục. Mẫu chứa timestamp danh định của firmware, không phải thời điểm đo từng khung.

Luồng được lấy từ pipeline 50 Hz; hàng đợi chỉ giữ mẫu mới nhất để tránh làm nghẽn tác vụ cảm biến nên có thể bỏ mẫu nếu USB chậm. Khi MPU lỗi, luồng dừng và hiển thị cảnh báo. Kết nối COM có thể khiến bo mạch khởi động lại tùy driver; trang tự thử yêu cầu luồng lại khi chưa có dữ liệu.

Nếu trình duyệt không cho USB từ file, chạy từ thư mục này:

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

Rồi mở [localhost:8765](http://localhost:8765). Kết nối/ngắt USB là thao tác chủ động của người dùng. Không gửi dữ liệu ra mạng.

## Mô hình và giới hạn

Động học thuận, tỷ lệ xương, vị trí MCP và hướng trục CMC được chuyển thể từ [ErnestWang31/hand-kinematics](https://github.com/ErnestWang31/hand-kinematics), cố định tại commit `c4ce375c81d805c6cf880743f530dadae752658b` (MIT, xem `LICENSE.upstream`). Phần hiển thị dùng Canvas 2D chiếu tọa độ 3D, không phải ảnh dựng sẵn. Kích thước mặc định upstream M50: dài 194.1 mm, rộng 90.4 mm, chưa khớp kích thước tay riêng của người đeo.

- Hệ tọa độ mô hình: Y hướng tới đầu ngón, Z hướng về mu tay; ngón cái tay trái nằm phía X dương. Khi nhìn mu tay, ngón cái hiển thị bên phải màn hình; nhìn lòng tay thì ở bên trái. Hướng IMU được áp dụng sau khi tạo hình học bàn tay.
- Một cảm biến/ngón không xác định được từng khớp: bốn ngón dùng MCP = 85F, PIP = 105F, DIP = 0.67 PIP (độ). Ngón cái dùng CMC flex = 25F, CMC abd = 10F, MCP = 50F, IP = 60F. Đây là phép ước lượng kiểu nắm tay dựa trên pose và coupling upstream, cần đo góc thực để chỉnh tỷ lệ theo từng người.
- Không suy ra độ xòe, xoay/đối ngón cái độc lập hoặc vòm lòng tay từ 5 Flex. Không ép các ngón lân cận gập theo nhau để giữ nguyên thông tin từng kênh. Có thể xuất hiện xuyên mô hình khi ước lượng các tư thế phức tạp; không dùng để kiểm tra va chạm hay thiết kế kích thước găng chính xác.
- Gyro được tích phân bằng quaternion, hiệu chỉnh roll/pitch theo trọng lực khi độ lớn gia tốc trong [0.85,1.15]g. Đây là bộ ước lượng minh họa; chuyển động tịnh tiến vẫn có thể làm sai tilt dù gia tốc gần 1g. Không có từ kế nên yaw chỉ tương đối và có thể trôi; đầu mỗi cửa sổ đặt yaw = 0.
- Mục **Chiều gắn MPU** mặc định dùng **+X về đầu ngón tay, +Y sang trái** cho cả USB và CSV.
- Ở góc **Mu tay**, thử lần lượt hạ một mép bàn tay để nghiêng, nâng hoặc hạ đầu ngón để gập cổ tay, rồi xoay bàn tay trên mặt phẳng ngang. Khi nhìn từ trên xuống, xoay theo chiều kim đồng hồ cho gyro Z âm.
- Không bao gồm DTW/nhận diện ngôn ngữ ký hiệu, CAD/STEP hay thay đổi Module 1.

## Kiểm thử

Từ thư mục gốc DATN (Node 18+):

```powershell
node --test tools/hand_simulator/model.test.js
```

Các kiểm thử kiểm tra dữ liệu, thứ tự kênh, tay trái, chiều gập, độ dài xương, hướng IMU, timestamps và phân mảnh gói Serial. Chúng không thay thế đối chiếu với găng tay thật.
