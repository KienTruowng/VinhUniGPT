# VinhGPT

<img src="frontend/public/favicon.svg" alt="VinhGPT" width="64" height="64">

**Trợ lý tri thức thông minh Đại học Vinh**

VinhGPT hỗ trợ tra cứu quy chế, quy định và các văn bản của Trường Đại học Vinh. Giao diện mặc định dùng tiếng Việt, có chế độ sáng và tối, và hỗ trợ máy tính, máy tính bảng và điện thoại.

## Tra cứu văn bản

1. Trong **Kho tài liệu**, tải văn bản lên hoặc mở nguồn đã có. Chờ nguồn được lập chỉ mục trước khi tra cứu.
2. Mở cuộc trò chuyện mới, chọn nguồn tài liệu và đặt câu hỏi. Ghi rõ tên văn bản hoặc điều khoản nếu bạn biết. Ví dụ “Quy chế đào tạo quy định thế nào về đăng ký học phần?”
3. Mở các nguồn trích dẫn và đối chiếu với văn bản gốc. Với bản scan, kiểm tra trực tiếp số quyết định, ngày ban hành và các chi tiết có thể bị nhận dạng sai.

**VinhGPT Model** là tên hiển thị cho mục mô hình tích hợp có ID `docsgpt-local`. Việc suy luận sử dụng nhà cung cấp và mô hình đã cấu hình trong hệ thống.

## Chạy từ mã nguồn

Sử dụng Docker Desktop có WSL2 hoặc một máy có Docker Compose. Với bản cài mới, tạo `.env` từ `.env-template` rồi điền cấu hình xác thực và nhà cung cấp mô hình cho môi trường của bạn. Cấu hình hiện có của một bản triển khai đang chạy tiếp tục nằm trong `.env`.

Chạy từ thư mục gốc của repository:

```powershell
docker compose --env-file .env -f deployment/docker-compose.yaml up -d --build
docker compose --env-file .env -f deployment/docker-compose.yaml ps
```

Mở [giao diện VinhGPT](http://localhost:5173/) hoặc [tài liệu API của bản đang chạy](http://localhost:7091/api/docs). Khi nâng cấp một bản triển khai cũ, xem [hướng dẫn chuyển đổi và bảo toàn dữ liệu](MIGRATION.md) trước khi chạy Compose từ thư mục mới.

## Phát triển

- `frontend/` chứa giao diện React và Vite, các bản dịch i18next và bộ kiểm thử Vitest.
- `docsgpt/` chứa API Python, worker Celery, danh mục mô hình, prompt và quy trình truy xuất tài liệu.
- `deployment/` chứa cấu hình Docker Compose. `tests/` chứa kiểm thử backend và Playwright.

Chạy `uv sync` để cài package `vinhgpt` từ mã nguồn. Dùng `vinhgpt --help` để xem các lệnh hiện có. Xem [quy trình phát triển](CONTRIBUTING.md) để kiểm thử từng thành phần. Thư mục [docs](docs/) giữ tài liệu kỹ thuật của nền tảng gốc cho các chủ đề như trình kết nối và API tương thích OpenAI.

## Ghi nhận mã nguồn mở

VinhGPT được phát triển trên nền tảng [DocsGPT của Arc53](https://github.com/arc53/DocsGPT). Xem [thông báo ghi nhận](NOTICE) và [giấy phép MIT](LICENSE). Các thành phần bên thứ ba tiếp tục áp dụng giấy phép và thông báo bản quyền tương ứng.
