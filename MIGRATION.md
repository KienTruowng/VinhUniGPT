# Chuyển triển khai hiện có sang VinhUniGPT

Docker Compose dùng tên dự án `vinhgpt`. Với bản triển khai đã có dữ liệu, xác định các volume và bind mount đang dùng trước khi khởi động dự án mới. Dùng cùng mã nguồn trên ổ D và giữ nguyên tệp cấu hình ứng dụng.

1. Xác định tên volume PostgreSQL tại `/var/lib/postgresql/data`, Redis tại `/data` và dữ liệu mô hình tại `/app/models/decision` bằng `docker inspect` trên các container hiện có. Xác định thư mục cha của các bind mount `indexes`, `inputs` và `vectors`.
2. Thêm `VINHGPT_REUSE_VOLUMES=true` cùng `VINHGPT_POSTGRES_VOLUME`, `VINHGPT_REDIS_VOLUME`, `VINHGPT_DECISION_VOLUME` và `VINHGPT_DATA_DIR` vào `.env` với các giá trị vừa đối chiếu. Compose yêu cầu các volume đã tồn tại khi bật chế độ này.
3. Hoàn thành các tác vụ đang chạy. Dừng dự án cũ trước khi khởi động dự án mới để mỗi volume PostgreSQL và Redis chỉ được một dịch vụ sử dụng tại một thời điểm.
4. Kiểm tra số bản ghi tài khoản, tài liệu và trò chuyện. Đăng nhập, kiểm tra dữ liệu đã có và thử một lượt hỏi đáp. Nếu cần quay lại, dừng các dịch vụ mới trước khi chạy lại dịch vụ cũ.

## Định danh tương thích

| Phạm vi | Cách xử lý |
| --- | --- |
| Package và lệnh Python | Package phân phối và lệnh mới là `vinhgpt`. Module `docsgpt`, các import và lệnh `docsgpt` vẫn tương thích với mã đang gọi. |
| Cấu hình | `VINHGPT_HOME`, `VINHGPT_ENV_FILE` và `VINHGPT_BIND` được ưu tiên. Các biến `DOCSGPT_*` tương ứng tiếp tục làm giá trị dự phòng. Tên mặc định thư mục dữ liệu của bản cài Python giữ tương thích với các bản cài trước. |
| Lưu trữ | Tên database, schema, bảng, phiên bản Alembic, đường dẫn nội bộ `/app/` và tên volume đã tồn tại được dùng lại. Việc chuyển dự án dùng các volume đó trực tiếp. |
| Tác vụ đang lưu | Tên tác vụ Celery, queue, payload và khóa Redis giữ nguyên để worker đọc được công việc đang lưu. |
| API và trình duyệt | Các endpoint, header `X-DocsGPT-*`, cookie đăng nhập và khóa LocalStorage vẫn phục vụ client hiện có. Nhãn mô hình cũ đã lưu được cập nhật khi giao diện đọc cấu hình, với cùng model ID. |
| Nhà cung cấp | ID `docsgpt-local`, nhà cung cấp `docsgpt` và các địa chỉ dịch vụ giữ ý nghĩa cũ. Tên xuất hiện trong bộ chọn là **VinhUniGPT Model**. |
| Mã nguồn gốc | Tên DocsGPT trong giấy phép, thông báo bản quyền, ghi nhận và tài liệu kỹ thuật gốc mô tả đúng xuất xứ. Các script phân phối của nền tảng gốc tiếp tục trỏ đến tài nguyên upstream tương ứng. |

## Nâng cấp xác thực

Revision `0074_vinhgpt_local_auth` thêm bảng tài khoản và phiên nội bộ bên cạnh các bảng ACL từ 0072–0073. Chạy migration trong cùng PostgreSQL hiện tại. Giữ chế độ xác thực và chủ sở hữu tài liệu cũ trong lúc kiểm tra tiến trình. Khi chuyển sang `AUTH_TYPE=local`, tạo tài khoản riêng và dùng quyền chia sẻ của không gian làm việc để cấp quyền tài liệu cho các tài khoản mới. [Cách khởi tạo tài khoản](README.md#xác-thực-nội-bộ-và-oidc)
