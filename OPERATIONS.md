# Vận hành pilot R80

Pilot Windows phục vụ tại `http://127.0.0.1:7091`. Image R80 Clean Pilot dùng tag `vinhgpt-backend:2.0-r80-clean-pilot` và schema `0080_vinhgpt_regulation_graph`. Đối chiếu `org.opencontainers.image.revision` với commit phát hành. R80 trước chuẩn hóa dùng commit `0b9a91ad3cd0ae127a45bf53105974fbd7ac002a` và image `vinhgpt-backend:2.0-hardening-20261211-r80-qa`.

## Trước khi trình bày

```powershell
.\scripts\vinhunigpt_prepare_pilot.ps1 -Candidate 'vinhgpt-backend:2.0-r80-clean-pilot' -KeepAliveMinutes 20
```

Script đối chiếu hai image đang chạy, kiểm HTTP rồi xác nhận tag Qwen nằm trong bộ nhớ Ollama. Thử một câu ngắn trên Web ngay sau khi nạp trước. Khi kiểm Gemini, dùng câu công khai, một lượt mỗi chế độ cần đối chiếu và kiểm tên provider thực dưới câu trả lời.

## Bảo trì có kiểm tra worker

1. Thực hiện trong cửa sổ bảo trì được phép. Tạo snapshot riêng trên ổ dữ liệu Windows bằng `scripts/vinhunigpt_backup.ps1`, cung cấp `-BackupRoot` và `-VerifyRestore`. Đối chiếu checksum, kết quả phục hồi database và archive, kiểm giải mã DPAPI bằng tài khoản Windows tạo backup.
2. Dùng `scripts/vinhunigpt_v2_pilot.ps1 -Action Deploy` với tag đã xác minh, `-Qwen8k` và đường dẫn model ASR của máy đích qua `-SpeechModel`. Script chặn khi thiếu số liệu worker, chờ active, reserved và scheduled về 0 rồi kiểm worker thoát sạch.
3. Sau khi đổi image, đối chiếu nhãn commit trên API và worker, HTTP và static asset, schema, Redis, trạng thái Celery và ba vai trò. Dùng dữ liệu công khai hoặc giả lập khi kiểm OCR, trích dẫn và thu hồi quyền nguồn.

## Quay lại R80

Với cùng cấu hình hiện hành, dùng `-Action Deploy -Candidate vinhgpt-backend:2.0-hardening-20261211-r80-qa -Qwen8k` và cùng tham số `-SpeechModel`. Đối chiếu image dự phòng trước khi chạy. R74 là mốc dự phòng trước đó. Các phiên bản dùng cùng schema và các mount dữ liệu. Khi cần khôi phục snapshot, kiểm cách ly trước và bảo toàn dữ liệu phát sinh sau thời điểm sao lưu. [Triển khai pilot](scripts/vinhunigpt_v2_pilot.ps1) · [Sao lưu](scripts/vinhunigpt_backup.ps1)
