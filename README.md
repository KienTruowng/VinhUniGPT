# VinhUniGPT

<img src="frontend/public/favicon.svg" alt="VinhUniGPT" width="64" height="64">

**Trợ lý tri thức thông minh Đại học Vinh**

VinhUniGPT hỗ trợ sinh viên, giảng viên và quản trị viên tra cứu quy chế, quy định và văn bản của Trường Đại học Vinh. Giao diện mặc định dùng tiếng Việt, có chế độ sáng và tối, hỗ trợ máy tính và điện thoại.

## Chức năng và vai trò

| Vai trò | Chức năng chính |
|---|---|
| Sinh viên | Trò chuyện, tìm tài liệu được cấp quyền và mở lịch sử hội thoại của mình |
| Cán bộ | Thực hiện các chức năng tra cứu, tải tài liệu và quản lý nguồn theo quyền của không gian làm việc |
| Quản trị viên | Xem thống kê, tạo và khóa tài khoản nội bộ, cấp vai trò, phân loại quyền truy cập và xem nhật ký |

Quyền đọc tài liệu cần thỏa mãn cả quyền sở hữu hoặc chia sẻ trong không gian làm việc và phân loại của trường. Mức `public` cho phép cả ba vai trò trong phạm vi đã chia sẻ. Mức `staff_only` cho phép cán bộ và quản trị viên. Mức `admin_only` dành cho quản trị viên. Tài liệu chưa phân loại trong chế độ đăng nhập theo danh tính được giữ trong không gian cá nhân của cán bộ hoặc quản trị viên sở hữu tài liệu.

## Kiến trúc và công nghệ

- React, TypeScript, Vite và i18next tạo giao diện.
- Python 3.12, Flask và Starlette phục vụ REST API và phản hồi theo luồng.
- PostgreSQL lưu tài khoản, phân quyền, tài liệu, lịch sử và trạng thái các phiên nội bộ. Alembic quản lý lược đồ. Redis và Celery phục vụ hàng đợi, tác vụ xử lý và giới hạn thử đăng nhập.
- Worker phân tích PDF, DOCX và TXT. Tesseract hỗ trợ OCR `vie+eng` khi được cấu hình và cài trong image. Chia đoạn pháp quy giữ chương, điều và khoản phát hiện được.
- Hybrid Search kết hợp FAISS với BM25 tiếng Việt, hợp nhất thứ hạng bằng RRF và có thể chạy BGE reranking theo cấu hình. Quyền truy cập được kiểm tra trước khi lấy ngữ cảnh.
- **VinhUniGPT Model** là nhãn hiển thị cho mục tích hợp `docsgpt-local`. Mô hình suy luận do cấu hình triển khai quyết định.

## Yêu cầu và cài đặt

Cần Docker Desktop với WSL2 trên Windows, hoặc Docker Engine có Compose trên Linux. Phát triển ngoài Docker cần Python 3.12, Node.js 22, PostgreSQL 16, Redis và `uv`. Để dùng OCR, chọn image có Tesseract và các gói ngôn ngữ phù hợp.

Với bản cài mới, sao chép `.env.example` thành `.env`, điền các khóa riêng và chọn nhà cung cấp mô hình. Xem `.env-template` cho danh sách cấu hình chi tiết. Với bản chạy sẵn, dùng tệp `.env` hiện tại và theo dõi hướng dẫn chuyển đổi nếu cấu hình dùng lại volume cũ. [Hướng dẫn chuyển đổi dữ liệu](MIGRATION.md)

```powershell
docker compose --env-file .env -f deployment/docker-compose.yaml up -d --build
docker compose --env-file .env -f deployment/docker-compose.yaml ps
```

Giao diện mặc định ở cổng 5173, API ở cổng 7091. Compose mặc định chỉ công bố trên loopback. Đặt `VINHGPT_BIND` theo cấu hình mạng của nơi triển khai. [Giao diện](http://localhost:5173/) · [Swagger](http://localhost:7091/api/docs) · [Kiểm tra tình trạng API](http://localhost:7091/api/health)

## Xác thực nội bộ và OIDC

- `AUTH_TYPE=local` bật đăng nhập theo tài khoản nội bộ. Sau khi backend áp dụng migration, tạo quản trị viên đầu tiên bằng lệnh bên dưới. Mật khẩu được nhập qua terminal, cần từ 12 đến 128 ký tự và được lưu dưới dạng hash scrypt.
- `VINHGPT_LOCAL_SESSION_SECONDS` cấu hình thời lượng phiên, mặc định 8 giờ. Đăng xuất thu hồi phiên hiện tại. Đổi mật khẩu thu hồi toàn bộ phiên của tài khoản. Khóa tài khoản thu hồi các phiên đang hoạt động.
- `AUTH_TYPE=oidc` dùng nhà cung cấp SSO. Vai trò trường từ nhóm OIDC và vai trò quản trị của nền tảng có cấu hình riêng. Giữ `OIDC_ISSUER`, `OIDC_CLIENT_ID` và URL callback nhất quán với IdP. [Cấu hình OIDC](docs/content/Deploying/OIDC-SSO.mdx)
- Các chế độ `simple_jwt` và `session_jwt` vẫn dùng cấu hình cũ. Tài khoản nội bộ tạo danh tính riêng, vì vậy lịch sử thuộc tài khoản cũ vẫn nằm ở tài khoản đã tạo nó.

```powershell
docker compose --env-file .env -f deployment/docker-compose.yaml exec backend python -m docsgpt.scripts.vinhgpt_accounts --admin quantri
```

Chỉ với bản phát triển hoặc demo trên loopback, đặt `VINHGPT_RUNTIME_PROFILE=development` hoặc `demo` rồi chạy lệnh tạo ba tài khoản mẫu. Khi về profile `production`, tài khoản mẫu và token đã cấp cho chúng không thể xác thực.

```powershell
docker compose --env-file .env -f deployment/docker-compose.yaml exec backend python -m docsgpt.scripts.vinhgpt_accounts --demo
```

## Sử dụng và quản trị

1. Cán bộ hoặc quản trị viên mở **Kho tài liệu**, tải tài liệu và chờ nguồn sẵn sàng. Quản trị viên phân loại mức truy cập tại **Quản trị → Tổng quan**. Dùng chức năng chia sẻ của không gian làm việc để cấp quyền cho đối tượng cần tra cứu.
2. Mở trò chuyện mới và chọn nguồn được cấp quyền. Nêu tên văn bản, điều khoản hoặc nội dung cần tra cứu. Ví dụ “Quy chế đào tạo quy định thế nào về đăng ký học phần?”
3. Mở trích dẫn để đối chiếu tên văn bản, trang và điều khoản. Đối chiếu trực tiếp bản gốc khi bản scan có số quyết định hoặc ngày khó đọc.
4. Quản trị viên vào **Tổng quan** để xem thống kê theo tài khoản, vai trò, tài liệu và câu hỏi. Vào **Nhật ký** để xem hoạt động. Người dùng nội bộ đổi mật khẩu từ menu tài khoản.

### API nghiệp vụ

| Phương thức và đường dẫn | Công dụng |
|---|---|
| `POST /api/auth/local/login` | Nhận `username` và `password`, trả JWT |
| `GET /api/user/me` | Trả định danh và vai trò của người gọi |
| `POST /api/auth/local/password` | Nhận `current_password` và `new_password` |
| `POST /api/auth/local/logout` | Thu hồi phiên hiện tại |
| `GET /api/vinhgpt/admin/overview` | Đếm tài khoản, tài liệu và câu hỏi từ PostgreSQL |
| `GET`, `POST /api/vinhgpt/admin/users` | Liệt kê người có vai trò và tạo tài khoản nội bộ |
| `PUT /api/vinhgpt/admin/users/{user_id}/role` | Lưu vai trò trường |
| `PUT /api/vinhgpt/admin/users/{user_id}/active` | Khóa hoặc mở khóa tài khoản nội bộ |
| `GET /api/vinhgpt/admin/sources` | Liệt kê tài liệu để phân loại |
| `PUT /api/vinhgpt/admin/sources/{source_id}/access` | Lưu mức truy cập tài liệu |

Các endpoint cần xác thực nhận header `Authorization: Bearer <token>`. Với đối tượng gọi API bên ngoài, kiểm tra tài liệu Swagger và chính sách truy cập theo từng endpoint.

## Phát triển và kiểm thử

Mã backend nằm trong `docsgpt/`, giao diện trong `frontend/`, Docker trong `deployment/` và kiểm thử trong `tests/`. Giữ tên gói và các định danh lưu trữ tương thích với dữ liệu đã triển khai. [Quy trình phát triển](CONTRIBUTING.md)

```powershell
uv sync
uv run ruff check .
uv run python -m pytest
Set-Location frontend
npm install --include=dev
npm run locale:check
npm run lint
npm test
npm run build
```

Các test PostgreSQL dùng database tạm và cần `pg_ctl` có trên PATH. Kiểm thử tích hợp dùng một cơ sở dữ liệu riêng. Khi upload không tiến triển, kiểm tra trạng thái worker, Redis và quyền kết nối PostgreSQL. Nếu OCR tiếng Việt không hoạt động, xác nhận `tesseract --list-langs` có `vie` trong worker. Nếu trích dẫn trống, kiểm tra nguồn đang chọn, quyền chia sẻ và trạng thái lập chỉ mục trước khi tra lỗi mô hình.

## Bàn giao và giấy phép

Theo dõi phần Việt hóa, kiểm thử RAG và các điều kiện trước khi phát hành trong báo cáo bàn giao. [Tiến độ](reports/VINHUNIGPT_PROGRESS.md) · [Nghiệm thu](reports/VINHUNIGPT_COMPLETION_REPORT.md) · [Chuẩn bị GitHub](reports/VINHUNIGPT_GITHUB_RELEASE_REPORT.md)

VinhUniGPT phát triển trên nền tảng DocsGPT của Arc53. Các thư viện và mô hình đi kèm áp dụng giấy phép tương ứng. [NOTICE](NOTICE) · [Giấy phép MIT](LICENSE) · [Mã nguồn nền tảng](https://github.com/arc53/DocsGPT)
