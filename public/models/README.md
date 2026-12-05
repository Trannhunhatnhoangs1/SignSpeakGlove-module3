# Vị trí database ngôn ngữ

`vi_ngram.db` đi kèm chỉ có schema rỗng, không có từ hoặc cử chỉ giả.
`model.json` chứa SHA-256 và thống kê tương ứng; không chỉnh tay.

Từ root dự án:

```sh
pnpm model:import "D:/du-lieu/vi_ngram.db"
# Hoặc nguồn chỉ có bigram:
pnpm model:import "D:/du-lieu/vi_bigram.db"
pnpm android:open
```

Script đọc DB nguồn trên đĩa, tạo bản đã chuẩn bị tại đây (tên chung vi_ngram.db),
thêm bảng tổng ngữ cảnh/thống kê, không thay đổi DB nguồn.
Không chỉ kéo thả DB vào đây mà bỏ qua import: manifest/cache sẽ không đồng bộ.
Android sẽ stream asset sang storage riêng theo SHA, rồi query SQLite native.
Không cần đặt DB lên ESP32.
