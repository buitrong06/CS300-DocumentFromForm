# Preset mẫu (sample presets)

Các file YAML ở đây là preset **kế thừa** `nd30-2020` (`meta.extends`): chỉ ghi phần khác, phần còn lại
lấy từ preset gốc. Dùng để thử tạo Mẫu biểu, dựng thử, so sánh định dạng và kiểm thử import.

| File | Nguồn giá trị | Khác preset gốc |
| :--- | :--- | :--- |
| `nd30-co-nho.yaml` | Quy định (`profiles.small` trong `preset_example.yaml`) | Cỡ chữ 12/13 pt |
| `nd30-le-rong.yaml` | Quy định (biên của các khoảng `*_allowed`) | Lề 25/25/35/20, giãn dòng 1,5, thụt đầu dòng 10 mm |
| `noi-bo-khoa.yaml` | **Quy ước kiểm thử**, không phải quy định | Phông Arial 12 pt, lề 20/20/25/15, cột 38/62, số trang bên phải |
| `kiem-thu-kho-ngang.yaml` | **Quy ước kiểm thử**, không phải quy định | Khổ ngang, lề 15/15/20/15 |

Không có preset nào ở đây là thể thức Đoàn hay thể thức của một tổ chức cụ thể: repo chưa có văn bản
nguồn cho các thể thức đó. Khi có văn bản, tạo preset bằng **Import preset từ DOCX mẫu** rồi bổ sung
`evidence` trích dẫn nguồn.

## Nạp vào ứng dụng

```bash
cd apps/api
python -m app.core.sample_presets                       # thêm các preset vào thư viện (có sẵn cho mọi người)
python -m app.core.sample_presets --docx-dir ../../docs/test/sample_preset_docx   # kèm file DOCX mẫu
```

Lệnh chạy lại được (bỏ qua preset đã có). `--docx-dir` ghi mỗi preset một Quyết định đã điền để dùng
thử chức năng import (xem `docs/test/sample_preset_docx/`).
