# Nghiệm thu Web và backend R80 Pilot

**16 PASS và 2 PARTIAL** vào ngày 11/12/2026. Kết quả kết hợp phép kiểm tại pilot R80, môi trường cách ly và bằng chứng lịch sử còn hiệu lực. W06 và W17 vẫn mở.

| ID | Tiêu chí | Kết quả | Phạm vi đã kiểm |
| --- | --- | --- | --- |
| W01 | Phiên bản triển khai | PASS | API, worker và static asset đúng R80. |
| W02 | Gemini thật và hạn mức | PASS | Gemini và Tự động gọi model đã cấu hình trên Edge, hai lượt kiểm nhanh không gặp 429. |
| W03 | Tự động và dự phòng | PASS | Khi thu hồi phê duyệt cloud, Tự động chuyển Qwen. Web báo provider thực. |
| W04 | Qwen xử lý chất vấn | PASS | Lượt chất vấn chưa có căn cứ yêu cầu nguồn đối chiếu. |
| W05 | Ví dụ bộ chứa Python | PASS | Hồi quy ba vai trò đã kiểm trước đó. |
| W06 | Chất lượng Qwen | PARTIAL | 2B có lỗi dữ kiện và đầu ra. 4B đạt 9/30 hội thoại đúng cả ba lượt. |
| W07 | Chất lượng RAG | PASS | 23/24 nội dung khi nạp hai PDF từ đầu cách ly. Bốn ca pilot khớp R74. |
| W08 | Mở trích dẫn | PASS | 26/26 đoạn mở đúng vị trí trong bộ cách ly, 6/6 ở các ca pilot kiểm lại. |
| W09 | GraphRAG | PASS | Dàn ý, quan hệ và so sánh có kiểm quyền nguồn. |
| W10 | OCR bố cục và cache | PASS | Kết quả bố cục và cách ly cache còn hiệu lực. |
| W11 | OCR mã trên trang nghiêng | PASS | 4/4 trường đúng trên R80, OCR mơ hồ có luồng cảnh báo đã kiểm. |
| W12 | Bảo vệ dữ liệu và egress | PASS | 0 gói và 0 byte qua đường Gemini trong phép kiểm dữ liệu nhạy cảm. |
| W13 | Xác thực và phân quyền | PASS | Ba vai trò trên Edge, quyền quản trị và thu hồi trích dẫn đúng. |
| W14 | Hồi quy và ổn định | PASS | Hồi quy phạm vi thay đổi cùng kiểm sức khỏe sau triển khai. |
| W15 | WER tiếng Việt | PASS | 12,66% trên 30 mẫu FLEURS theo benchmark hiện có. |
| W16 | Sao lưu và phục hồi | PASS | Snapshot trước R80 phục hồi cách ly được, tag quay lại R74 còn đúng. |
| W17 | Bí mật lịch sử | PARTIAL | Bảy vị trí cần người giữ quyền xác minh hiệu lực. |
| W18 | Tính liên tục worker | PASS | Trạng thái tách khỏi log, drain trước cập nhật và worker thoát sạch. |

Bộ quy chế phân biệt chất lượng nội dung và vị trí nguồn. Một đoạn OCR còn nhiễu đã hiệu đính trên bản thử. Mã trích dẫn cũ đổi theo nội dung, nên giữ dữ liệu trích dẫn của kho đang phục vụ. Pilot dùng mạng localhost có kiểm quyền. Phép kiểm Web từ thiết bị LAN thứ hai còn thiếu.
