# Bàn giao kỹ thuật VinhUniGPT

Ngày kiểm tra 05/12/2026. Repository làm việc là `D:\Enterprise-Knowledge-AI\DocsGPT`, nhánh `vinhunigpt`, commit mã nguồn `0c4c3b31d`.

| Hạng mục | Trạng thái | Phạm vi xác minh |
|---|---|---|
| Đăng nhập nội bộ | PASS | API đăng nhập ba vai trò, mật khẩu sai, hết hạn JWT, đăng xuất, đổi mật khẩu, khóa và mở khóa trên PostgreSQL tạm |
| OIDC | PARTIAL | Các ca hồi quy backend và ánh xạ nhóm đạt. Cần thêm IdP thực cho luồng callback và refresh qua trình duyệt |
| RBAC và ACL | PARTIAL | Đã kiểm thử sinh viên bị chặn upload, giảng viên bị chặn cấp vai trò quản trị, phân loại chặn hoặc cho phép tài liệu. Chưa đo độ bao phủ của toàn bộ extension, connector và chia sẻ công khai |
| Quản lý tài liệu | PARTIAL | Hai tài liệu tổng hợp PDF và DOCX đã qua upload và Celery ingest. Có phân loại quyền và trạng thái xử lý. Chưa có quy trình phiên bản pháp lý và hiệu lực riêng |
| RAG và OCR | PARTIAL | OCR PDF scan, chia đoạn, Hybrid Search không dấu, BGE và trích dẫn PDF/DOCX đã qua smoke test. Chưa có đánh giá chất lượng trích dẫn pháp lý trên bộ câu hỏi có đáp án |
| Giao diện và Việt hóa | PARTIAL | Giao diện cốt lõi và quản trị nội bộ có nhãn tiếng Việt. Một số màn hình quản trị nền tảng, connector và lỗi kế thừa còn tiếng Anh |
| Docker và migration | PASS | Build và cập nhật frontend, backend, worker. Revision 0074 trên PostgreSQL đang chạy. Số người dùng, nguồn, hội thoại và lượt tin nhắn trước và sau cập nhật khớp |
| Chất lượng mã | PASS | Các lượt pytest chọn lọc đạt 198, 229 và 75 ca, với một số ca trùng nhau. Vitest đạt 7.721 ca. Ruff, ESLint và TypeScript đạt. ESLint còn cảnh báo và Vite cảnh báo kích thước bundle |
| Trang tài liệu | PASS | Kiểm tra ngày frontmatter của 79 trang và build Next.js với 453 trang tĩnh |
| Phát hành GitHub | FAIL | Gitleaks phát hiện mục cần phân loại trong lịch sử. Báo cáo phát hành ghi điều kiện xử lý |

## Thành phần bàn giao

- `docsgpt/security/vinhgpt_local_auth.py`, `docsgpt/storage/db/repositories/vinhgpt_local_auth.py` và `0074_vinhgpt_local_auth.py` triển khai danh tính nội bộ, hash mật khẩu bằng scrypt, JWT theo mục đích và thu hồi phiên theo bản ghi PostgreSQL.
- `docsgpt/security/vinhgpt_authorization.py`, `docsgpt/api/user/resource_access.py` và `docsgpt/api/user/sources/` kiểm tra quyền nguồn dựa trên quyền không gian làm việc và phân loại trường. Tài liệu chưa phân loại của các cài đặt token cũ tiếp tục theo quyền nguồn hiện hữu.
- `docsgpt/api/user/vinhgpt.py` quản lý vai trò, tài khoản, phân loại và số liệu thật. `docsgpt/scripts/vinhgpt_accounts.py` khởi tạo quản trị viên hoặc tài khoản demo.
- `frontend/src/components/LocalSignIn.tsx`, `LocalPasswordDialog.tsx`, `frontend/src/admin/UniversityOverview.tsx` và các locale tích hợp luồng người dùng. Prompt áp dụng tiếng Việt mặc định và yêu cầu căn cứ khi trả lời quy định.
- `README.md`, `.env.example`, `NOTICE` và ba báo cáo phục vụ cài đặt, vận hành và bàn giao.

## Giới hạn nghiệm thu

Các vai trò mới có danh tính riêng trong PostgreSQL. Hội thoại và tài liệu cũ vẫn gắn với chủ sở hữu cũ. Việc cấp quyền cho tài khoản mới dùng chức năng chia sẻ và phân loại.

Stack làm việc vẫn ở `simple_jwt` để giữ đường đăng nhập hiện tại. Ba tài khoản mẫu được kiểm thử trên backend demo cách ly có PostgreSQL và Redis riêng trên loopback.

Phạm vi nghiệm thu vẫn cần thêm triển khai OIDC/Entra ID với IdP thật, kiểm tra upload mỗi loại định dạng theo vai trò, đánh giá trích dẫn và từ chối trên bộ câu hỏi đại diện, cùng rà soát giao diện của các màn hình mở rộng. Chưa có kết quả đo độ chính xác tổng hợp hoặc kiểm thử bảo mật toàn diện.
