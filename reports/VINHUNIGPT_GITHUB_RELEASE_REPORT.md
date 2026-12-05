# Chuẩn bị phát hành GitHub

Ngày 05/12/2026. Commit mã nguồn `0c4c3b31d` trên nhánh `vinhunigpt` nằm trong repository cục bộ. Remote `origin` trỏ đến repository nền tảng `arc53/DocsGPT`. Chưa cấu hình đích phát hành riêng của dự án.

## Hồ sơ phát hành

| Mục | Trạng thái | Kết quả |
|---|---|---|
| README và cấu hình mẫu | PASS | README tiếng Việt, `.env.example` và hướng dẫn Docker, xác thực, quản trị và API có trong repository |
| Trang tài liệu | PASS | Kiểm tra metadata 79 trang và build Next.js đã chạy thành công |
| Việt hóa | PARTIAL | Giao diện cốt lõi và luồng nội bộ đã có tiếng Việt. Các màn hình nền tảng mở rộng còn một số nội dung tiếng Anh |
| Giấy phép nền tảng | PASS | `LICENSE` MIT và bản sao dùng trong ứng dụng có cùng Git blob. `NOTICE` ghi nhận DocsGPT và Arc53 |
| Giấy phép thư viện, mô hình và dữ liệu | PARTIAL | Giữ các thông báo đã có. Chưa xong kiểm kê quyền tái phân phối mọi mô hình, dependency bắc cầu và tài liệu trường |
| Tệp môi trường thật | PASS | `.env` bị Git bỏ qua, không được theo dõi và truy vấn lịch sử theo đường dẫn `.env` không trả commit |
| Thay đổi đã stage | PASS | Gitleaks chạy với `--staged` báo 0 mục |
| Quét lịch sử Git | FAIL | Gitleaks v8.24.3 báo 69 mục với `--log-opts=--all` và `--redact=100`. Một mục phát hiện chưa đồng nghĩa với một khóa đang có hiệu lực |
| Công khai | FAIL | Cần hoàn thành phân loại Gitleaks, thay thông tin xác thực thật nếu có và xác minh quyền phân phối trước khi phát hành |

## Phạm vi chia sẻ

Quét phân loại ghi nhận 57 mục `generic-api-key`, 3 mục `gcp-api-key`, 3 mục `private-key`, 2 mục `curl-auth-header`, và mỗi quy tắc `openai-api-key`, `kubernetes-secret-yaml`, `stripe-access-token`, `jwt` có 1 mục. Kết quả trải qua fixture kiểm thử, ví dụ tài liệu, widget và cấu hình Kubernetes lịch sử. Giá trị đã được che cho toàn bộ quá trình đọc kết quả.

Giữ bản chuẩn bị ở phạm vi nội bộ. Rà soát từng mục lịch sử từ bản quét đã che giá trị, phân biệt fixture hoặc placeholder với thông tin xác thực, luân chuyển thông tin xác thực có thật trước khi xét phát hành. Lịch sử Git được giữ nguyên.

Bản cài mẫu và repo công khai không bao gồm dữ liệu tài liệu thật, database dump, khóa xác thực hoặc nhật ký người dùng. Giấy phép và thông tin ghi nhận nguồn hiện tại tiếp tục đi cùng bản phân phối.
