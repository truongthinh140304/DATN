# Smart Parking IoT — Hệ thống Đặt chỗ Ô tô, Thanh toán SePay & Cổng ESP32-CAM Tự động

Hệ thống bãi đỗ ô tô thông minh tự động hoàn toàn theo mô hình IoT triển khai trên Server:

1. **Khách hàng đặt chỗ & Thanh toán SePay (`/app`)**:
   - Đăng ký / đăng nhập tài khoản khách hàng.
   - Chọn bãi xe, biển số **ô tô** và **khung giờ vào + số giờ đỗ** (hỗ trợ vào ngay hoặc đặt lịch trước, kiểm tra chỗ trống theo thuật toán sweep-line chống trùng khung giờ).
   - Hệ thống giữ chỗ tạm (**10 phút**) và tạo mã **VietQR SePay** động.
   - Ngay khi chuyển khoản xong, **SePay Webhook** xác nhận tự động và xuất **Biên lai điện tử** (có số biên lai, mã giao dịch, nút In/Lưu PDF). Chỉ những vé đã có biên lai thanh toán (`CONFIRMED + PAID`) mới được qua cổng.
2. **Xe ô tô tới cổng vào (1 cổng chung ESP32-CAM + Server AI)**:
   - Cảm biến IR trước thanh chắn phát hiện ô tô → **ESP32-CAM** chụp ảnh JPEG gửi thẳng qua WiFi lên `POST /api/gate/scan-image` trên Server.
   - Server chuyển ảnh sang **Vision HTTP Service** (Python YOLO + PaddleOCR) đọc biển số, lưu ảnh chụp cho Admin và đối chiếu vé đã thanh toán còn hiệu lực.
   - Khớp biển số & biên lai → Server tạo phiên gửi xe (`ACTIVE`) và trả lệnh `OPEN` → **ESP32** kéo Servo SG90 mở barie 5 giây rồi đóng lại.
3. **Xe rời bãi & Chặn barie đóng phạt quá giờ**:
   - Xe đi ra qua cùng 1 cổng (sau thời gian chống quét lặp `15s`).
   - **Ra đúng hạn (hoặc trong thời gian ân hạn 10 phút):** Tự động hoàn tất phiên và mở barie.
   - **Ra trễ giờ:** Barie **giữ đóng (`overstay_payment_required`)**, hệ thống tự tính phí phạt làm tròn theo giờ quá hạn và đẩy ngay mã **VietQR SePay đóng phạt** lên Web của khách (ESP32 tự dừng spam chụp ảnh và chờ lệnh mở).
   - Khách quét QR SePay đóng phạt thành công → SePay Webhook xuất **Biên lai phạt**, chốt phiên và **tự động đẩy lệnh `OPEN` cho ESP32 mở barie ngay lập tức**.
4. **Quản trị & Vận hành IoT (`/admin`)**:
   - Tách hoàn toàn khỏi giao diện đặt vé của khách hàng.
   - **Tổng quan**: Sức chứa trực tiếp, ô tô đang gửi, doanh thu vé & phạt quá giờ, cảnh báo quá giờ / lệch tiền.
   - **Cổng IoT & Barie**: Trạng thái ESP32 online/offline, **xem ảnh chụp từ ESP32-CAM**, nhật ký quét realtime và nút **Mở barie khẩn cấp**.
   - **Vé & Biên lai**: Tra cứu toàn bộ biên lai SePay, phiên gửi xe và lịch sử đặt chỗ.
   - **Bãi xe & Giá giờ**: Cấu hình sức chứa, giá/giờ, mức phạt quá giờ, ân hạn và quản lý tài khoản.

---

## Cấu trúc thư mục

- `apps/api`: Express + TypeScript + Prisma (PostgreSQL) + Socket.IO + SePay Webhook & ESP32 Image Upload.
- `apps/web`: React + Vite + TypeScript (tách 2 phân hệ `/app/*` cho Khách hàng và `/admin/*` cho Quản trị).
- `services/vision`: Python Vision HTTP Service (`vision/http_server.py` — YOLO + PaddleOCR nhận ảnh JPEG từ API).
- `firmware/esp32_cam_gate`: Firmware **ESP32-CAM** (hỗ trợ cả chế độ 1 bo All-in-One hoặc ghép đôi với ESP32 thường).
- `firmware/esp32_barrier_controller`: Firmware **ESP32 DevKit** chuyên điều khiển Servo SG90, cảm biến IR1/IR2, LED & còi.
- `infra/`: Docker Compose (`docker-compose.yml` dev DB và `docker-compose.prod.yml` + Nginx cho VPS).
- `docs/deploy-vps.md`: Hướng dẫn triển khai trọn bộ lên VPS Linux 4GB RAM + HTTPS + SePay Webhook.

---

## Chạy phát triển trên máy (Local)

```bash
npm install
npm run db:generate
npm run db:migrate
npm run db:seed
npm run dev
```

Chạy Vision HTTP Service (nhận diện biển số từ ESP32-CAM):

```bash
npm run vision:server
```

Tài khoản mẫu sau `npm run db:seed`:
- **Admin (`/admin/overview`):** `admin@example.com` / `Admin12345!`
- **Khách hàng (`/app/book`):** `user@example.com` / `User12345!` (có sẵn ô tô `30A-12345`)

---

## Kiểm thử & Deploy VPS

```bash
npm run build
npm run lint
npm run lint:e2e
npm test
services/vision/.venv/Scripts/python.exe -m unittest discover -s services/vision/tests -t services/vision -v
```

Xem hướng dẫn đẩy toàn bộ hệ thống lên Server VPS + cấu hình SePay Webhook tại [docs/deploy-vps.md](docs/deploy-vps.md).
