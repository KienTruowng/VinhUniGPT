# Tiến độ VinhUniGPT

Cập nhật ngày 05/12/2026. Giai đoạn hiện tại là bàn giao bản phát triển đã kiểm thử.

| Chức năng | Đã triển khai | Đã kiểm thử | Cần hoàn thiện |
|---|---|---|---|
| Xác thực `simple_jwt`, `session_jwt`, OIDC | Có, OIDC đang có thay đổi chờ commit | PARTIAL, stack chạy ở `simple_jwt` | Đăng nhập nội bộ, phiên, tài khoản, kiểm thử hồi quy OIDC |
| RBAC và ACL tài liệu | Có vai trò trường, ACL, bộ lọc truy xuất và các migration 0072–0073 trong working tree | PARTIAL, PostgreSQL xác nhận revision 0073 | Kiểm tra quyền qua cả API tài liệu và RAG bằng ba tài khoản |
| OCR và chia đoạn pháp quy | Có tại `99d152c1f` | PARTIAL, chưa chạy bộ kiểm thử hiện tại | Kiểm tra PDF scan, Unicode, điều khoản và trích dẫn |
| Hybrid Search và reranking | Có BM25/FAISS tại `d388a1987` và BGE tại `b1f0a087f` | PARTIAL, chưa chạy bộ kiểm thử hiện tại | Kiểm tra đường dẫn truy xuất và câu trả lời thiếu căn cứ |
| Giao diện tiếng Việt | Có locale mặc định, thương hiệu trên HEAD là VinhGPT | PARTIAL, còn chuỗi tiếng Anh ở trang quản trị | Đồng bộ VinhUniGPT và các luồng nghiệp vụ |
| Docker và lưu trữ | Backend, frontend, worker, PostgreSQL, Redis đang chạy | PASS với `compose ps`, revision PostgreSQL và `redis-cli ping` | Build mới và kiểm thử ứng dụng, tài khoản và dữ liệu |
| Tài liệu và phát hành | Có README, MIGRATION, LICENSE, NOTICE | PARTIAL, `.env` được bỏ qua và không được theo dõi | Chuẩn hóa tài liệu, rà soát secrets và bản quyền |

## Mốc tiếp nhận

- Nhánh `vinhunigpt`, HEAD `b1f0a087f`, remote `origin`. Git index trống khi tiếp nhận.
- Working tree có 16 tệp được theo dõi đã sửa khi tiếp nhận, cùng các migration, API, module bảo mật, test và script chưa được theo dõi. Thay đổi tập trung vào OIDC, ACL, migration 0072–0073, truy xuất và một phần quản trị.
- `git diff --check` không báo lỗi khoảng trắng. Git báo chuyển LF sang CRLF khi chạm vào các tệp hiện hữu.
- Thư mục dự án là `D:\Enterprise-Knowledge-AI\DocsGPT`. Docker đang dùng project `vinhgpt`. Cổng frontend và backend hiện được công bố trên mọi giao diện, vì vậy tài khoản demo phải được kiểm thử trong cấu hình cách ly.

## Xác thực, tài liệu và giao diện

- Bổ sung migration `0074_vinhgpt_local_auth`, kho tài khoản và phiên PostgreSQL, giới hạn đăng nhập bằng Redis và lệnh tạo tài khoản. Tài khoản demo chỉ hoạt động khi profile cho phép.
- Tích hợp API và giao diện đăng nhập, đổi mật khẩu, đăng xuất, khóa tài khoản, phân loại quyền tài liệu và thống kê từ PostgreSQL. Cổng quyền tài liệu kiểm tra trước khi hiển thị tên và trước khi truy xuất ngữ cảnh.
- Đồng bộ tên **VinhUniGPT** trong giao diện, favicon, manifest, danh mục mô hình và prompt tiếng Việt. Bổ sung tiếng Việt cho luồng nội bộ và quản trị mới.
- **PASS** 198 ca pytest với PostgreSQL tạm, gồm vòng đời phiên của ba vai trò, chặn sinh viên tải tài liệu, chặn giảng viên sửa quyền, OIDC, ACL, prompt và xử lý văn bản tiếng Việt. Ruff toàn repository đạt.
- **PASS** Hai lượt hồi quy bổ sung lần lượt đạt 229 và 75 ca. Các ca bao gồm upload, phạm vi quyền nguồn, Hybrid Search, trợ lý chạy nền, wiki và workflow. Các nhóm có ca kiểm thử trùng nhau.
- Sửa lỗi ACL chặn toàn bộ trợ lý chạy nền. Lượt chạy được kiểm tra theo từng nguồn. Luồng chia sẻ kế thừa chỉ tiếp tục với nguồn chưa phân loại vốn đã được cấp quyền của nền tảng. Nguồn đã phân loại vẫn cần quyền người đọc, kể cả khi chạy qua trợ lý.
- **PASS** TypeScript và build Vite. ESLint còn 297 cảnh báo, hết lỗi sau khi chạy Prettier trên ba tệp cài đặt truy xuất. Kiểm tra locale đã sắp xếp và tám ca `untranslated.test.ts` đạt.
- **PASS** Vitest lần chạy cuối đạt 7.721 ca trong 605 tệp. Lần chạy đầu phát hiện 7 lỗi bản dịch đã được sửa.
- **PASS** Playwright với Chromium đã xác minh đăng nhập, gọi API đúng vai trò và đăng xuất ba tài khoản trên backend chạy thật. Sinh viên chạy ở viewport 390 px, cán bộ và quản trị viên chạy ở viewport 1.440 px. Đã kiểm tra thông báo sai mật khẩu bằng tiếng Việt, đổi mật khẩu và đăng nhập lại, thu hồi token cũ và trang thống kê quản trị lấy dữ liệu từ PostgreSQL.

## Docker và chuẩn bị phát hành

- Trước cập nhật, PostgreSQL ở revision 0073 với 5 hàng người dùng, 4 nguồn, 12 hội thoại và 13 lượt tin nhắn. Kiểm tra này chỉ đọc số đếm.
- **PASS** Build ba image và cập nhật backend, frontend, worker. Sau cập nhật, revision là `0074_vinhgpt_local_auth` với cùng các số đếm. ID container PostgreSQL và Redis giống trước cập nhật. Redis và Celery phản hồi `pong`, Tesseract trong worker có `eng` và `vie`.
- **PASS** Model API trả nhãn `VinhUniGPT Model` cho ID `docsgpt-local`. Upload và ingest qua Celery thành công cho PDF ảnh scan và DOCX tổng hợp. API hỏi đáp trả đúng mã xác minh, với hai đoạn nguồn từ PDF và một đoạn nguồn từ DOCX. Một câu hỏi không đính kèm nguồn nhận phản hồi thiếu căn cứ bằng tiếng Việt.
- **PASS** Truy xuất Hybrid Search câu hỏi không dấu trả đúng đoạn PDF. Nhật ký xác nhận BGE chấm hai ứng viên và giữ một. API đo 6.111 ms trong lần chạy này với tài liệu nhỏ.
- Hai nguồn kiểm thử được lưu với tiền tố `VINHUNIGPT-QA-` và hậu tố `20261205004517`. Các lượt hỏi kiểm thử được lưu vào lịch sử của tài khoản chạy smoke test.
- **PASS** Sau lần triển khai cuối, cả năm container đang chạy. API và trang chủ VinhUniGPT trả HTTP 200. PostgreSQL báo revision 0074 với 5 hàng người dùng, 6 nguồn, 15 hội thoại và 16 lượt tin nhắn. Chênh lệch so với mốc trước migration là 2 nguồn và 3 lượt hỏi kiểm thử.
- Đã xác định các bind mount dữ liệu hiện có ở ổ C và bind mount nguồn frontend ở ổ D. Các đường dẫn dữ liệu hiện có được dùng lại để giữ dữ liệu.
- **FAIL** ở cổng phát hành công khai. Gitleaks báo 69 mục trong lịch sử Git. Không công bố giá trị trong báo cáo.
- **PASS** Gitleaks trên thay đổi đã stage không báo mục nào. Ngày frontmatter của 79 trang tài liệu hợp lệ, build tài liệu Next.js tạo đủ 453 trang tĩnh.

## Git và lệnh kiểm tra

Commit mã nguồn `0c4c3b31d` trên `vinhunigpt` gồm 89 tệp, thêm 4.200 dòng và bỏ 585 dòng. Git không có thay đổi theo dõi chưa commit sau commit mã nguồn và build tài liệu. Script PowerShell áp dụng OIDC và 11 script chẩn đoán thủ công có sẵn vẫn là tệp cục bộ chưa theo dõi.

```powershell
git status --short --branch
git diff --stat
docker compose --env-file .env -f deployment/docker-compose.yaml ps
```
