# VinhUniGPT 2.0 · R80 Pilot

Trợ lý tri thức nội bộ của Trường Đại học Vinh. VinhUniGPT hỗ trợ sinh viên, giảng viên và quản trị viên tra cứu quy chế, mở trích dẫn, quản lý tài liệu theo quyền và làm việc với mô hình AI theo chính sách dữ liệu.

**Tình trạng phát hành** · Pilot R80, Web/backend đạt 16/18 tiêu chí. W06 về chất lượng Qwen và W17 về khóa lịch sử còn mở. Commit của hệ thống đã kiểm là `0b9a91ad3cd0ae127a45bf53105974fbd7ac002a`.

| Tài liệu | Nội dung |
| --- | --- |
| [Cài đặt](INSTALLATION.md) | Môi trường, Docker Compose, đăng nhập, model và OCR |
| [Vận hành](OPERATIONS.md) | Nạp trước Qwen, sao lưu, triển khai và quay về R74 |
| [Kiến trúc](ARCHITECTURE.md) | Web, API, worker, truy xuất, lưu trữ và biên Gemini |
| [Báo cáo kỹ thuật](reports/R80-TECHNICAL.md) | Nguồn phát hành, triển khai và giới hạn |
| [Kết quả nghiệm thu](reports/R80-ACCEPTANCE.md) | Ma trận 18 tiêu chí Web/backend và số đo hiện hành |

Mã Web nằm trong `frontend/`, backend trong `docsgpt/` và cấu hình triển khai trong `deployment/`. VinhUniGPT phát triển trên [DocsGPT của Arc53](https://github.com/arc53/DocsGPT). Giấy phép MIT và ghi nhận nguồn đi kèm bản này. [LICENSE](LICENSE) · [NOTICE](NOTICE)
