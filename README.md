# VinhUniGPT 2.0 · R80 Pilot

Trợ lý tri thức nội bộ của Trường Đại học Vinh. VinhUniGPT hỗ trợ sinh viên, giảng viên và quản trị viên tra cứu quy chế, mở trích dẫn, quản lý tài liệu theo quyền và làm việc với mô hình AI theo chính sách dữ liệu.

**Tình trạng phát hành** · R80 Clean Pilot, Web/backend đạt 16/18 tiêu chí. W06 về chất lượng Qwen và W17 về khóa lịch sử còn mở. Mốc R80 trước chuẩn hóa dùng commit `0b9a91ad3cd0ae127a45bf53105974fbd7ac002a`.

| Tài liệu | Nội dung |
| --- | --- |
| [Cài đặt](INSTALLATION.md) | Môi trường, Docker Compose, đăng nhập, model và OCR |
| [Vận hành](OPERATIONS.md) | Nạp trước Qwen, sao lưu, triển khai và quay về R74 |
| [Kiến trúc](ARCHITECTURE.md) | Web, API, worker, truy xuất, lưu trữ và biên Gemini |
| [Báo cáo kỹ thuật](reports/R80-TECHNICAL.md) | Nguồn phát hành, triển khai và giới hạn |
| [Kết quả nghiệm thu](reports/R80-ACCEPTANCE.md) | Ma trận 18 tiêu chí Web/backend và số đo hiện hành |

## Vận hành trong trường đại học

VinhUniGPT giải quyết việc tìm đúng quy chế, đối chiếu điều khoản và phân quyền tài liệu trong môi trường đại học. Mỗi câu trả lời có căn cứ liên kết tới đoạn trích để đối chiếu văn bản gốc.

| Vai trò | Công việc |
| --- | --- |
| Sinh viên | Tra cứu quy chế, mở trích dẫn và lịch sử hội thoại cá nhân. |
| Giảng viên | Tải PDF hoặc Word, theo dõi OCR và lập chỉ mục, đề nghị công bố nguồn. |
| Quản trị viên | Quản lý tài khoản, vai trò, chính sách Gemini, nguồn, thống kê và nhật ký. |

Qwen 2B chạy qua Ollama nội bộ. Gemini nhận ngữ cảnh đã qua phê duyệt. Tự động chọn nhà cung cấp theo quyền, độ nhạy dữ liệu và tình trạng dịch vụ. RAG giữ metadata điều khoản. GraphRAG hỗ trợ dàn ý, quan hệ và so sánh. ACL được kiểm trước truy xuất và khi mở trích dẫn. [Sơ đồ kiến trúc](ARCHITECTURE.md)

## Giao diện thực tế

Ảnh chụp trên Edge từ pilot R80, dùng màn hình đăng nhập trống và câu hỏi kiến thức công khai.

![Đăng nhập VinhUniGPT](docs/assets/vinhunigpt/edge-login-r80.png)

![Hội thoại thử bằng Qwen](docs/assets/vinhunigpt/edge-chat-r80.png)

## Mã nguồn và cài đặt

Web dùng React, TypeScript và Vite. Backend dùng Flask và Starlette ASGI, PostgreSQL, Redis, Celery, FAISS và Tesseract.

| Thư mục | Nội dung |
| --- | --- |
| `frontend/` | Giao diện tiếng Việt và kiểm thử Web. |
| `docsgpt/`, `vinhgpt/` | API, AI, OCR, truy xuất, lưu trữ và điểm vào lệnh. |
| `deployment/`, `scripts/` | Compose, sao lưu, triển khai và kiểm tra runtime. |
| `tests/` | Kiểm thử backend và dữ liệu giả lập. |
| `docs/`, `reports/` | Tài liệu, ảnh giao diện và số liệu nghiệm thu tổng hợp. |

Dùng Docker Desktop hoặc Docker Engine cùng Compose. Máy phát triển dùng Python 3.12, Node.js 22, PostgreSQL và Redis. Cấp đủ bộ nhớ cho model Ollama, embedding, worker OCR và ASR theo tải. [Yêu cầu và cấu hình Gemini, Qwen](INSTALLATION.md)

```powershell
git clone --branch vinhunigpt-v2 https://github.com/KienTruowng/VinhUniGPT.git
Set-Location VinhUniGPT
Copy-Item .env.example .env
# Cấu hình .env theo INSTALLATION.md trước khi khởi động
docker compose --env-file .env -f deployment/docker-compose.yaml up -d --build
```

Backend dùng `uv run ruff check .` và `uv run python -m pytest` trong môi trường thử. Trong `frontend/`, dùng `npm ci`, `npm run lint`, `npm test` và `npm run build`. [Đóng góp](CONTRIBUTING.md)

## Kết quả thực nghiệm

| Mốc và môi trường | Kết quả |
| --- | --- |
| R80, nạp PDF quy chế từ đầu cách ly | 23/24 đúng nội dung (95,83%), 26/26 trích dẫn đúng vị trí, 2/2 ca ngoài phạm vi từ chối đúng. |
| R80, pilot | 16/18 tiêu chí Web/backend. Phép đo ca nhạy cảm ghi 0 byte và 0 gói qua đường Gemini. |
| Qwen 4B, nghiên cứu | 94/100 câu đơn, 9/30 hội thoại đúng trọn cả ba lượt. Pilot dùng Qwen 2B. |
| ASR, FLEURS cố định | WER tiếng Việt 12,66% trên 30 mẫu. |
| R76, hồi quy | Backend 29.245 đạt, 432 bỏ qua. Frontend 7.757 đạt. |
| R80, kiểm tập trung | Backend 461 đạt, 3 bỏ qua. |

Qwen còn sai dữ kiện ở một số lượt. Bảy vị trí khóa lịch sử cần người quản lý tài nguyên xác minh. Lượt kiểm Web từ thiết bị LAN thứ hai còn thiếu. [Ma trận nghiệm thu](reports/R80-ACCEPTANCE.md)

VinhUniGPT phát triển trên [DocsGPT của Arc53](https://github.com/arc53/DocsGPT). Giấy phép MIT và ghi nhận nguồn đi kèm bản này. [LICENSE](LICENSE) · [NOTICE](NOTICE)
