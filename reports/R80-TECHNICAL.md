# Báo cáo kỹ thuật R80 Pilot

Ngày kiểm triển khai 11/12/2026. Bản phát hành nguồn lấy từ runtime commit `0b9a91ad3cd0ae127a45bf53105974fbd7ac002a`. Image API và worker cùng ID `sha256:789c696df4dd944987e7abaa02f30d77af5cf7020f21dd1ae088dd0071f3858f`. Web phục vụ `index-JrfGMdma.js`. Schema PostgreSQL `0080_vinhgpt_regulation_graph`. Redis trả PONG và Web trả HTTP 200.

Bản R80 Clean Pilot được quản lý bằng tag `v2.0-r80-clean-pilot`. Phần mã sản phẩm được thay toàn bộ từ checkout chính thức trong lúc build, còn dependency và bộ model offline lấy từ image R80 dự phòng đã đối chiếu. Báo cáo này giữ số liệu có ghi phiên bản để người đọc phân biệt mốc gốc và lần chuẩn hóa. [Hướng dẫn build](../INSTALLATION.md)

## Thay đổi của R80

- Upload PDF quy chế có cấu trúc rõ tự dùng chiến lược pháp quy và giữ metadata điều, khoản, điểm.
- Kiểm dữ kiện định lượng trên đoạn được phép. Khi nội dung sinh chưa có đủ căn cứ, Gemini thử trích lại trong phạm vi nguồn đã duyệt. Thử nghiệm thực tế xác nhận câu có nguồn và lượt nối tiếp.
- Qwen 2B dùng hàng đợi Redis hữu hạn, phản hồi bận và hỗ trợ giải phóng lượt chờ khi hủy. Khi người dùng chất vấn một dữ kiện chưa xác minh, backend yêu cầu nguồn đối chiếu.
- Worker thoát sạch trước bảo trì. Snapshot trước cập nhật khớp checksum và phục hồi cách ly được database, cấu hình mã hóa, 86 chỉ mục FAISS và 101 tệp đầu vào. Tag R74 được kiểm lại để quay lui.

## Số đo và hạn chế

Trong phép tải cách ly có OCR và ASR chạy cùng tám lượt Qwen, ba lượt Qwen hoàn tất, năm lượt báo bận, ASR hoàn tất sau 22,03 giây và lượt mới sau tải phục hồi. Cấu hình đó có worker embedding riêng. Phép FLEURS 30 mẫu đã chấm trước đó đạt WER 12,66% và giữ phạm vi đo lịch sử.

Qwen 2B vẫn có lỗi tự thêm dữ kiện và đầu ra không phù hợp. Qwen 4B thử nghiệm đạt 94/100 câu đơn, 64/90 lượt và 9/30 hội thoại trọn ba lượt, nên pilot duy trì 2B. W17 còn bảy vị trí lịch sử cần người giữ quyền tài nguyên xác nhận. Phép kiểm Web từ thiết bị LAN thứ hai chưa có thiết bị được cấp phép.

## Trình bày trực tiếp

1. Mở phiên sinh viên và hỏi quy chế với một nguồn công khai. Mở đoạn trích và PDF gốc để đối chiếu điều khoản.
2. Mở phiên giảng viên, tải một PDF giả lập và theo dõi OCR, trạng thái lập chỉ mục và GraphRAG. Dùng Word giả lập để minh họa luồng tài liệu có lớp văn bản.
3. Mở phiên quản trị viên và trình bày trang tài khoản, vai trò, chính sách Gemini, thống kê và nhật ký. Mở lại bằng sinh viên để minh họa giới hạn quyền.
4. Trình bày số liệu RAG, ASR và phạm vi W06, W17. Giữ model 2B cho pilot, nạp trước bằng script vận hành.

Gói mã nguồn dùng lịch sử phát hành riêng để giới hạn phạm vi xuất bản. Bản GitHub yêu cầu mật khẩu PostgreSQL và khóa mã hóa cấu hình riêng. Khóa cũ được cấp qua `ENCRYPTION_SECRET_KEY_PREVIOUS` khi cần chuyển dữ liệu. Gói nguồn cũng thay ví dụ xác thực bằng giá trị mẫu và bỏ workflow xuất bản của upstream. Image R80 trên pilot được xác minh riêng. Dữ liệu vận hành, tệp cấu hình thật, kho model và hồ sơ nghiệm thu gốc lưu tại môi trường nội bộ. Các số liệu công bố là tổng hợp. [Nghiệm thu](R80-ACCEPTANCE.md) · [Vận hành](../OPERATIONS.md)
