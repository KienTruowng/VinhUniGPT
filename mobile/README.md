# VinhUniGPT cho iPhone

Ứng dụng React Native dùng Expo SDK 58, TypeScript và Expo Router. Ứng dụng kết nối chung với Web VinhUniGPT qua API, dùng chung tài khoản, kho tri thức và hội thoại. Hồ sơ ký iOS chỉ cấu hình cho iOS.

## Bản 2.0

Giao diện iOS hiện dùng bundle `a325d989c`. Ảnh iPhone thật ghi nhận đúng mã này ở **Menu → Cài đặt → Giới thiệu**. Metro dùng `exp://192.168.2.108:8081` và gọi API qua `https://192.168.2.108:8443`. Backend, worker và Web cổng 7091 đã chuyển sang r13. Mã QR mở Expo Go với `__expo_disable_fab=1` để ẩn nút Tools của Expo trong phiên đó. [Mã QR Expo Go](../reports/evidence/v2-final/ios/Expo-Go-2.0.png) · [Ảnh iPhone](../reports/evidence/v2-final/ios/I01.png) · [Cờ mở Expo Go](https://docs.expo.dev/develop/development-builds/development-workflows/#deep-linking-to-an-updates-url)

Tab **Kế hoạch học tập** dùng hồ sơ riêng của sinh viên trên backend. Mở cùng tài khoản trên Web để đọc kế hoạch. Lưu với `revision` giúp phát hiện thay đổi giữa hai phiên. Trong **Kho tri thức**, chọn văn bản và mở **Phân tích quy chế** để xem điều khoản, so sánh và quan hệ do hệ thống đề xuất. Với Gemini bị giới hạn theo nguồn, **Thử lại · Qwen** dùng câu hỏi và nguồn của lượt lỗi.

Artifact Simulator riêng tư đã được Expo build trong hạn mức Free. SHA-256 của gói tải về là `f947a59398c45aa916ef4c5187e1309f1ab0b13d695324d853620c197f3ca311`. Windows đã kiểm tra Expo Go/Dev Client Metro và bundle Hermes. Expo Go 58.0.8 trên iPhone iOS 18.6 đọc và ghi hồ sơ đồng bộ với Web, tải PDF, dùng Qwen, Gemini, Auto và gửi mẫu WAV đến Whisper nội bộ. Ca kiểm dùng runtime của ứng dụng qua HTTPS LAN. Bộ thao tác giao diện tự động và signed development build còn mở. [Build 2.0](https://expo.dev/accounts/kientruowng/projects/vinhunigpt-ios/builds/f95ca72d-1b73-4c31-b361-117a54a6e3cd) · [Gói Simulator 2.0](../temp/VinhUniGPT-2.0-iOS-Simulator.tar.gz) · [Ma trận QA](../reports/VINHUNIGPT_2.0_QA.md)

Gói Free đã build được artifact. Theo bảng giá hiện tại, chạy Expo Simulators trên trình duyệt cần gói từ Starter 19 USD/tháng, gồm 60 phút/tháng đến năm 2027 và áp dụng 0,10 USD/phút theo mức công bố. Đợt này dùng iPhone thật qua Expo Go và không phát sinh phí. [Bảng giá Expo](https://expo.dev/pricing) · [Đơn giá theo phút](https://expo.dev/blog/introducing-expo-simulators-cloud-simulators-built-for-agents)

## Chạy từ Windows

Mở PowerShell 7 tại thư mục gốc. Dùng Node.js 22.13 trở lên và để npm cache trên ổ D. Backend pilot phải đang chạy ở `127.0.0.1:7091`. Giữ Compose campus và cấu hình Gemini hiện hành.

```powershell
$env:npm_config_cache = Join-Path (Get-Location) 'temp/mobile-npm-cache'
Set-Location mobile
npm ci
npm run typecheck
npm run lint
npm test
npm run doctor
Set-Location ..
.\scripts\vinhunigpt_mobile.ps1 -Action Addresses
```

### Kết nối iPhone qua HTTPS LAN

1. Kết nối Windows và iPhone vào cùng Wi‑Fi thử nghiệm. Lấy IPv4 Windows bằng lệnh `Addresses` hoặc `ipconfig`. Trên iPhone mở **Cài đặt → Wi‑Fi → ⓘ** của mạng hiện tại để lấy IPv4. Dùng tài khoản và tài liệu thử. IP iPhone có thể đổi khi ngắt Wi‑Fi.
2. Chuẩn bị chứng chỉ và khóa TLS cho gateway thử nghiệm ngoài Git. SAN của chứng chỉ phải khớp IP LAN Windows khi dùng URL theo IP, hoặc tên DNS nội bộ nếu dùng tên. iPhone phải tin cậy CA ký chứng chỉ bằng quy trình cấp chứng chỉ của đơn vị. Giữ xác minh TLS của iOS.
3. Kiểm tra cặp chứng chỉ và khóa, SAN, thời hạn và HTTP loopback bằng lệnh dưới đây. IPv4 Windows tại lần đo 2.0 là `192.168.2.108`. Đã cấp chứng chỉ máy chủ theo IP này bằng CA thử nghiệm hiện có và giữ các tệp đã phát hành trước đó. Nếu IP thay đổi, cần dùng chứng chỉ có SAN mới. Tệp CA công khai để cài trên iPhone là `D:\Enterprise-Knowledge-AI\mobile-tls\VinhUniGPT-CA.cer`. Khóa nằm trên Windows.

```powershell
Set-Location D:\Enterprise-Knowledge-AI\DocsGPT
$lan = @{
    Bind        = '192.168.2.108'
    Phone       = Read-Host 'IPv4 hiển thị trên iPhone'
    Certificate = 'D:\Enterprise-Knowledge-AI\mobile-tls\pilot-192.168.2.108-cert.pem'
    Key         = 'D:\Enterprise-Knowledge-AI\mobile-tls\pilot-192.168.2.108-key.pem'
}
.\scripts\vinhunigpt_mobile.ps1 -Action CheckLan @lan
```

4. Sau khi nhận `BackendHTTP = 200`, cài chứng chỉ CA thử nghiệm đã được duyệt trên iPhone. Mở **Cài đặt → Cài đặt chung → Giới thiệu → Cài đặt tin cậy chứng chỉ** và bật tin cậy cho CA này nếu hồ sơ thử yêu cầu. Chạy gateway trong cửa sổ PowerShell vừa kiểm tra. Kiểm tra trên Windows ngày 08/12/2026 xác nhận HTTP 200, SAN và cặp khóa của chứng chỉ hết hạn ngày 08/03/2027. Kiểm tra lại nếu Wi‑Fi hoặc IP thay đổi. [Log chứng chỉ LAN](../temp/v2-lan-tls-preflight.log)

```powershell
.\scripts\vinhunigpt_mobile.ps1 -Action Gateway @lan
```

Gateway nghe đúng IP Windows ở cổng `8443`, chỉ nhận peer IPv4 đã chỉ định và chỉ chuyển tiếp các API mobile cần vào `127.0.0.1:7091`. PostgreSQL, Redis, Ollama và worker vẫn dùng mạng hiện tại. Script giữ nguyên Windows Firewall. Nếu firewall chặn, người vận hành giới hạn quy tắc thử trên hồ sơ Private theo đúng IP iPhone và cổng 8443. Metro dùng cổng 8081 trong lúc phát triển, cần quy tắc tương tự nếu bị chặn. Dừng gateway và Metro bằng Ctrl+C cuối buổi thử. Không dùng tunnel công khai.

Mở `https://<IPv4-Windows>:8443/api/user/me` trên Safari của iPhone để kiểm tra đường TLS trước khi mở ứng dụng. Phản hồi yêu cầu đăng nhập chứng tỏ iPhone đã tới API. Gateway trả 403 nếu IP nguồn không trùng peer đã cấu hình. Nếu Safari báo lỗi chứng chỉ, đối chiếu IP với SAN và trạng thái tin cậy CA. Nếu kết nối hết thời gian chờ, kiểm tra Wi‑Fi cùng mạng và quy tắc firewall cho đúng IP. Nếu API trả 502 hoặc preflight không trả 200, kiểm tra Website pilot trên Windows trước.

### Expo Go

Chạy lệnh sau ở cửa sổ PowerShell khác. Dùng Expo Go tương thích SDK 58, quét QR trong cùng LAN và cho phép truy cập mạng nội bộ. Trên màn hình đăng nhập nhập `https://<tên-hoặc-IP-khớp-chứng-chỉ>:8443`. Web vẫn mở qua địa chỉ loopback cũ.

```powershell
.\scripts\vinhunigpt_mobile.ps1 -Action Start
```

Expo Go hỗ trợ thử giao diện, API, chat, thư viện và tính năng hệ điều hành khi thiết bị có module tương ứng. Dùng development build để nghiệm thu PDF hạn chế và nhận diện trực tiếp qua module native. Khi thiết bị thiếu nhận diện tại chỗ, bản 2.0 có thể ghi âm bằng Expo Audio và nhận bản chép từ Whisper nội bộ qua HTTPS. Trong Voice Chat, bấm microphone, dừng ghi, sửa lời nhận diện rồi bấm gửi. Câu trả lời hoàn tất được đọc bằng giọng trên thiết bị. Microphone chỉ mở khi người dùng bấm cho lượt tiếp theo.

Trong **Hồ sơ → Mô hình trò chuyện**, lựa chọn đồng ý sử dụng Gemini và mô hình chat mặc định được lưu ở backend. Trên pilot, tài khoản nghiệm thu `admin` đã được cấp quyền và đã bật đồng ý trên Web. Đăng nhập cùng tài khoản trên iPhone, mở chat mới và chọn **Gemini**, **Qwen** hoặc **Tự động**. Nếu thay đổi chính sách trên Web, mở lại màn hình hoặc đưa ứng dụng về trước để tải trạng thái mới. Các tùy chọn tự đọc, ngôn ngữ và tốc độ lưu trên iPhone.

Thử Gemini với “Thủ đô Nhật Bản là gì?” rồi hỏi nối tiếp trong cùng hội thoại. Hỏi “Sinh viên bị cảnh báo học tập khi nào?” để tra bản công bố 3596. Backend xác thực phiên bản 3299 và 3596 theo PDF, chỉ mục và ACL. Khi Google trả lỗi trước phần nội dung, Auto có thể chuyển Qwen và hiển thị mô hình thực tế. Nếu lượt Gemini bị ngắt giữa chừng, chọn **Thử lại · Qwen**.

### Development build, Simulator và bản độc lập

- Trên macOS có Xcode tương thích Expo SDK 58, cài dependency bằng `npm ci`. Từ `mobile`, chạy `npx expo run:ios` cho Simulator hoặc `npx expo run:ios --device` cho iPhone và chọn signing phù hợp. Từ Windows chạy `-Action DevClient` để phục vụ JS cho development build đã có trên iPhone.
- `eas.json` có các profile `development`, `simulator`, `preview` và `production`. `simulator` dùng dự án Expo liên kết sẵn và artifact nội bộ `PRIVATE`. Archive gửi đi chỉ chứa tệp mobile đã kiểm tra. `preview` cần đăng ký thiết bị theo cách phân phối nội bộ iOS. [Bản build Simulator 2.0](https://expo.dev/accounts/kientruowng/projects/vinhunigpt-ios/builds/f95ca72d-1b73-4c31-b361-117a54a6e3cd) · [Bản build lịch sử 1.0](https://expo.dev/accounts/kientruowng/projects/vinhunigpt-ios/builds/59e6ae4f-8f29-4a79-ac1c-0c47bfb40adf)
- Trên Mac có Simulator chạy sẵn, giải nén gói và cài `VinhUniGPT.app` bằng `xcrun simctl install booted VinhUniGPT.app`. Mở app bằng `xcrun simctl launch booted vn.vinhuni.vinhunigpt.dev`, kết nối Metro chế độ development client và dùng origin HTTPS của gateway. Trên Windows, Expo Simulators có thể phát màn hình thật qua trình duyệt khi dự án có quyền chạy Simulator. `eas simulator:availability` trả `available: false` cho tài khoản Free ở lần kiểm tra này. Cấu hình hiện tại dùng phương án LAN trên iPhone hoặc Xcode trên Mac nội bộ để nghiệm thu cùng backend. [Expo Simulators](https://docs.expo.dev/eas/simulators/introduction/) · [Giá Expo](https://expo.dev/pricing)
- Cấu hình `EXPO_PUBLIC_VINHUNIGPT_API_URL` là origin HTTPS thật của deployment trước khi ký preview hoặc production. Đặt `VINHUNIGPT_BUNDLE_ID` theo định danh được trường cấp. Biến `EXPO_PUBLIC_*` nằm trong bundle, chỉ dùng cho thông tin công khai như origin. App production yêu cầu origin cố định và không cho tải HTTP toàn cục.
- `npm run export:ios` tạo bundle JavaScript Hermes để kiểm tra trên Windows. Đây là phép kiểm tra Metro, không tạo native app hoặc IPA. Nếu Hermes gặp lỗi đường dẫn sandbox Windows, chạy lệnh với `TEMP` và `TMP` đặt tới thư mục tạm trên ổ D.

Tài liệu kỹ thuật [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/) · [Fetch streaming Expo](https://docs.expo.dev/versions/v58.0.0/sdk/expo/) · [Yêu cầu build cục bộ](https://docs.expo.dev/build-reference/local-builds/)

## Checklist nghiệm thu trên iPhone

| Ca | Kết quả cần thấy |
| --- | --- |
| LAN và TLS | IPv4 đã cho phép kết nối được. Thử từ thiết bị khác nhận 403 khi firewall cho tới gateway. Chứng chỉ sai tên hoặc chưa được tin cậy bị chặn. |
| Phiên | Đăng nhập ba vai trò. Đưa app nền và mở lại. Thu hồi token thử từ Web rồi làm mới. App trở về đăng nhập. Đổi mật khẩu tài khoản thử, xác nhận các phiên cũ hết hiệu lực. Đổi tài khoản và xác nhận chat, nguồn đã chọn và dữ liệu cũ biến mất. |
| Chat | Hỏi phép tính và một câu quy chế. Nhận từng phần SSE, nhãn Qwen và frame kết thúc. Thử Markdown, bảng, code block và trích dẫn. Dừng và xác minh không tự gửi lại. Tắt Wi‑Fi giữa lượt, mở lại lịch sử để kiểm tra trước khi gửi lại. |
| Lịch sử | Mở một hội thoại đồng bộ với Web, đổi tên/xóa một hội thoại thử. Thu hồi quyền một tài liệu thử trên Web và tải lại hội thoại. Nội dung bị backend che không xuất hiện. |
| Tài liệu | Lọc và chọn nhiều nguồn. Mở PDF được phép, thử PDF hạn chế trên development build. Kiểm tra bản xem trước văn bản Word trong app cho người có quyền, đưa app xuống nền và kiểm tra bản xem trước đã đóng. Thử xuất tệp công bố, tải PDF/DOCX, chụp ảnh, chọn JPEG và từ chối quyền camera. |
| Giảng viên | Sửa nháp trên iPhone, gửi duyệt, kiểm tra Web nhận đúng thông tin, quản trị xác minh và lưu metadata công bố. Thử rút đề nghị, sửa lại, lập chỉ mục lại và thu hồi công bố trên tài liệu thử. |
| OCR và quản trị | Theo dõi tác vụ và thử lại tài liệu lỗi. Tạo và đổi tên tài khoản thử, đổi vai trò, đặt lại mật khẩu, thu hồi phiên, đối chiếu nhật ký và thống kê AI. Sinh viên không thấy thao tác quản trị và API từ chối khi dùng sai vai trò. |
| Voice và UI | Trên development build thử tiếng Việt và tiếng Anh trên thiết bị. Kiểm tra thiếu gói ngôn ngữ, từ chối microphone, Voice Chat hai lượt, thoát khi đang nghe và đọc/tạm dừng/tiếp tục. Thử sáng/tối, chữ lớn, VoiceOver, bàn phím và cuộn trên iPhone nhỏ. |
| Gemini | Kiểm tra đồng bộ bật/tắt và mô hình mặc định giữa hai phiên bằng cấu hình thử. Auto khi khóa tiếp tục dùng Qwen. Chỉ gọi Flash-Lite thật và kiểm tra provenance bằng nội dung đã duyệt trong cửa sổ QA riêng. |
| Kế hoạch học tập | Lưu môn và điểm thử từ iPhone, mở lại trên Web. Dùng một lượt lưu từ phiên cũ để thấy xung đột và nạp lại. Thử bằng giảng viên hoặc quản trị viên để xác nhận quyền đọc. |
| Quy chế | So sánh hai nguồn được cấp quyền và mở đoạn dẫn ở cả hai phía. Thử một nguồn bị giới hạn bằng tài khoản khác để kiểm tra quyền trên ứng dụng. |

iOS Admin dùng cùng API với Web cho cấp vai trò, tạo hoặc khóa tài khoản nội bộ, đặt lại mật khẩu và thu hồi phiên. Ứng dụng xem văn bản Word trong app với quyền đọc hiện hành. Duyệt định dạng và ảnh trong bản Word gốc, duyệt hash nội dung cloud trên Web. Các chức năng metadata, xem trước Word và thống kê AI cần backend sau RC1 r2. Để quay lui ứng dụng, dừng gateway và Metro rồi chạy mốc mobile đã được xác minh hoặc dùng Web pilot. [Báo cáo nghiệm thu 1.0](../VinhUniGPT_Ban_giao_1.0_FINAL.md)
