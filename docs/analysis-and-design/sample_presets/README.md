# Preset mẫu (sample presets)

Các file YAML ở đây là preset **kế thừa** `nd30-2020` (`meta.extends`): chỉ ghi phần khác, phần còn lại
lấy từ preset gốc. Dùng để thử tạo Mẫu biểu, dựng thử, so sánh định dạng và kiểm thử import.

| File | Nguồn giá trị | Khác preset gốc |
| :--- | :--- | :--- |
| `nd30-co-nho.yaml` | Quy định (`profiles.small` trong `preset_example.yaml`) | Cỡ chữ 12/13 pt |
| `nd30-le-rong.yaml` | Quy định (biên của các khoảng `*_allowed`) | Lề 25/25/35/20, giãn dòng 1,5, thụt đầu dòng 10 mm |
| `noi-bo-khoa.yaml` | **Quy ước kiểm thử**, không phải quy định | Phông Arial 12 pt, lề 20/20/25/15, cột 38/62, số trang bên phải |
| `kiem-thu-kho-ngang.yaml` | **Quy ước kiểm thử**, không phải quy định | Khổ ngang, lề 15/15/20/15 |
| `doan-tncs-hcm.yaml` | Hướng dẫn 29-HD/TWĐTN-VP (29/10/2013) | Tiêu đề Đoàn, không tiêu ngữ, dấu `***`, số kiểu Đoàn, lề phải 20 mm |

`doan-tncs-hcm.yaml` là thể thức Đoàn TNCS Hồ Chí Minh theo Hướng dẫn 29-HD/TWĐTN-VP ngày 29/10/2013:
kế thừa `nd30-2020`, chỉ ghi phần khác, mỗi đường dẫn ghi đè có `evidence` trích dẫn điều khoản.

Chưa thêm preset Hội Sinh viên Việt Nam. Chưa thấy văn bản thể thức chính thức của Trung ương Hội
Sinh viên có điều khoản đánh số để trích nguyên văn; các trang tìm được là bài tập huấn, photocopy
của trường, hoặc công văn mẫu.

## Nạp vào ứng dụng

```bash
cd apps/api
python -m app.core.sample_presets                       # thêm các preset vào thư viện (có sẵn cho mọi người)
python -m app.core.sample_presets --docx-dir ../../docs/test/sample_preset_docx   # kèm file DOCX mẫu
```

Lệnh chạy lại được (bỏ qua preset đã có). `--docx-dir` ghi mỗi preset một Quyết định đã điền để dùng
thử chức năng import (xem `docs/test/sample_preset_docx/`).
