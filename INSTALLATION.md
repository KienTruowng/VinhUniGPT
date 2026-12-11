# Cài đặt VinhUniGPT R80

## Điều kiện

Dùng Docker Desktop với WSL2 hoặc Docker Engine và Docker Compose. PowerShell 7.4 trở lên chạy các script pilot cho Windows. Môi trường phát triển trực tiếp dùng Python 3.12, Node.js 22, PostgreSQL 16, Redis và `uv`. [Quy trình phát triển](docs/content/Deploying/Development-Environment.mdx)

## Máy thử độc lập

1. Sao chép `.env.example` thành `.env`. Dùng `AUTH_TYPE=local` và `VINHGPT_BIND=127.0.0.1`, tạo ba bí mật ngẫu nhiên độc lập cho `INTERNAL_KEY`, `JWT_SECRET_KEY`, `ENCRYPTION_SECRET_KEY`. Dùng `.env-template` để xem tùy chọn. `.env` chỉ lưu cục bộ.
2. Cấu hình provider nội bộ và chuẩn bị model embedding được yêu cầu trước khi dùng chế độ offline. Build OCR với `INSTALL_TESSERACT=true` và cấu hình parser `OCR_ENABLED=true`, `OCR_ENGINE=tesseract`, `OCR_LANGS=vie+eng`. Cài gói ngôn ngữ và cache tại máy đích. [Bản build](docsgpt/Dockerfile) · [Tùy chọn môi trường](.env-template)
3. Khởi động các dịch vụ trong checkout mới và tạo tài khoản quản trị. Lệnh tạo tài khoản yêu cầu nhập mật khẩu cục bộ.

```powershell
Copy-Item .env.example .env
# Điền .env trước khi khởi động
docker compose --env-file .env -f deployment/docker-compose.yaml up -d --build
docker compose --env-file .env -f deployment/docker-compose.yaml exec backend python -m docsgpt.scripts.vinhgpt_accounts --admin quantri
```

API và Web đóng gói ở `http://127.0.0.1:7091`. Giao diện phát triển Vite ở `http://127.0.0.1:5173`. Docker Compose thông thường dành cho cài đặt mới và phát triển. Môi trường nghiệp vụ áp dụng cấu hình campus và biên mạng tương ứng. [Vận hành pilot](OPERATIONS.md)

## Model và dữ liệu

Đặt `POSTGRES_PASSWORD` trong `.env` trước khi chạy Compose. Dùng chuỗi ngẫu nhiên an toàn trong URL kết nối, chẳng hạn chuỗi hex. Nếu dùng volume PostgreSQL đã tạo, cung cấp mật khẩu riêng của volume đó hoặc thực hiện quy trình xoay mật khẩu trước khi đổi cấu hình.

Gói nguồn yêu cầu `ENCRYPTION_SECRET_KEY` riêng để mã hóa thông tin kết nối. Khi chuyển dữ liệu từ một bản cũ, người vận hành có thể cấp khóa cũ qua `ENCRYPTION_SECRET_KEY_PREVIOUS`, chạy `docsgpt connectors reencrypt` và gỡ biến này sau khi kiểm tra toàn bộ bản ghi đã đọc được.

Pilot giữ Qwen 2B với context 8.192 trong Ollama. Tag nội bộ `qwen3.5:2b-vinhunigpt-8k` cần được chuẩn bị trên máy đích theo cấu hình của đơn vị. Kho model, gói OCR bổ sung, dữ liệu và bí mật triển khai được cấp qua kênh quản trị riêng. Cấu hình Gemini dùng tệp riêng của backend và được cấp quyền theo chính sách. Mặc định lớp campus khóa egress Gemini. [Cấu hình campus](deployment/docker-compose.campus.yaml) · [Tùy chọn model](deployment/docker-compose.campus.qwen8k.yaml)

Tổ chức môi trường LAN bằng cổng HTTPS nội bộ và firewall giới hạn theo ip hoặc subnet được cấp phép. Giữ xác thực ứng dụng, PostgreSQL, Redis và Ollama trong ranh giới dịch vụ. [Kiến trúc](ARCHITECTURE.md)

## Build image pilot từ nhánh chính thức

Trên máy có image R80 dự phòng, đối chiếu ID `sha256:789c696df4dd944987e7abaa02f30d77af5cf7020f21dd1ae088dd0071f3858f` trước khi build. Dockerfile dùng native dependency và model đã có từ image nền, thay toàn bộ mã ứng dụng và build lại frontend bằng Node.js 22 từ checkout. Checkout ít nhất cần đủ tệp của tag `v2.0-r80-clean-pilot`.

```powershell
$revision = git rev-parse HEAD
docker build -f deployment/Dockerfile.r80-clean --build-arg RUNTIME_BASE=vinhgpt-backend:2.0-hardening-20261211-r80-qa --build-arg SOURCE_REV=$revision -t vinhgpt-backend:2.0-r80-clean-pilot .
```
