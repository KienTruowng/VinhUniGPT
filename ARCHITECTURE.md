# Kiến trúc VinhUniGPT R80

```mermaid
flowchart LR
    B["Edge / Web"] --> G["Campus gateway"]
    G --> A["API Flask + Starlette ASGI"]
    A --> P["PostgreSQL"]
    A --> R["Redis / Celery"]
    R --> W["Worker OCR, ingest và embedding"]
    W --> F["Tài liệu và chỉ mục"]
    A --> F
    A --> O["Ollama · Qwen 2B"]
    A --> C["Egress Gemini theo chính sách"]
```

- **Web và API.** React, TypeScript và Vite phục vụ giao diện. Gunicorn với ASGI phục vụ REST và SSE, kiểm tài khoản và quyền truy cập trước khi lấy nội dung.
- **Dữ liệu và tác vụ.** PostgreSQL giữ danh tính, phân quyền và hội thoại. Redis quản lý phiên dịch vụ, nhiệm vụ Celery và lượt chờ suy luận. Worker đọc PDF/DOCX, thực hiện OCR và embedding, ghi chỉ mục trên kho riêng. FAISS, truy xuất văn bản và GraphRAG phục vụ tìm đoạn đã cấp quyền.
- **Quy chế.** PDF có cấu trúc rõ có thể đi qua bộ chia đoạn pháp quy từ cấu hình upload mặc định. Metadata chương, điều, khoản và điểm được giữ trước khi lập chỉ mục. Câu quy chế có đủ căn cứ có thể lấy đoạn trích trực tiếp từ backend. Provenance phân biệt đầu ra cấu trúc và câu trả lời sinh từ mô hình.
- **Điều phối AI.** Qwen xử lý cục bộ. Redis giới hạn một lượt Qwen hoạt động và tối đa bốn lượt chờ. Gemini chỉ nhận câu hỏi, nguồn và lịch sử đã qua kiểm chính sách. Thu hồi phê duyệt chặn nguồn khỏi cloud. Tự động có thể chuyển về Qwen theo chính sách và trả nhãn provider thực.
- **Biên truy cập.** TLS, mạng campus, ACL nguồn và phê duyệt egress là các lớp độc lập. PostgreSQL, Redis và Ollama không được quảng bá cho trình duyệt. [Cấu hình campus](deployment/docker-compose.campus.yaml) · [Cổng Gemini](deployment/docker-compose.campus.gemini.yaml)
