# Hướng dẫn Deploy Smart Parking IoT lên VPS Linux (Ubuntu 22.04 / 24.04)

## 1. Cấu hình VPS khuyến nghị
- **CPU / RAM:** Tối thiểu **2 vCPU / 4 GB RAM / 40 GB SSD** (vì chạy chung PostgreSQL + API + Web + YOLO/PaddleOCR).
- **Domain + HTTPS:** Cần 1 tên miền trỏ về IP VPS (ví dụ `parking.tenmien.vn`) để cấu hình SSL miễn phí cho **SePay Webhook** và kết nối ESP32-CAM.

## 2. Cài Docker trên VPS
```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```

## 3. Tạo file `.env` trên VPS
Tại thư mục gốc dự án trên VPS, tạo file `infra/.env`:
```env
POSTGRES_DB=smart_parking
POSTGRES_USER=smart_parking
POSTGRES_PASSWORD=mat_khau_db_manh_tai_day

WEB_ORIGIN=https://parking.tenmien.vn
JWT_ACCESS_SECRET=chuoi_bi_mat_it_nhat_32_ky_tu_ngau_nhien
VISION_API_KEY=khoa_api_esp32_it_nhat_24_ky_tu

SEPAY_BANK_CODE=MBBank
SEPAY_ACCOUNT_NUMBER=0123456789
SEPAY_ACCOUNT_NAME=NGUYEN VAN A
SEPAY_WEBHOOK_API_KEY=khoa_webhook_cua_ban_tu_sepay
HTTP_PORT=8080
```

## 4. Khởi chạy toàn bộ hệ thống bằng Docker Compose
```bash
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env up -d --build
```
Seed dữ liệu tài khoản Admin & bãi xe mẫu lần đầu:
```bash
docker compose -f infra/docker-compose.prod.yml exec api npx tsx prisma/seed.ts
```

## 5. Bật HTTPS miễn phí với Caddy hoặc Nginx + Certbot
Nếu dùng **Caddy** trên host (tự động cấp & gia hạn SSL Let's Encrypt):
```caddy
parking.tenmien.vn {
    reverse_proxy 127.0.0.1:8080
}
```

## 6. Cấu hình SePay Webhook (`my.sepay.vn`)
1. Vào **Webhooks → Thêm Webhook**.
2. Chọn sự kiện **Có tiền vào**.
3. URL Webhook: `https://parking.tenmien.vn/api/payments/sepay/webhook`.
4. Kiểu chứng thực: **API Key**, điền đúng giá trị `SEPAY_WEBHOOK_API_KEY` (SePay sẽ tự gửi header `Authorization: Apikey <key>`).
5. Bấm **Kiểm tra (Test Webhook)** để xác nhận API trả `200 OK { "success": true }`.

## 7. Cấu hình ESP32-CAM kết nối Server
Trong `firmware/esp32_cam_gate/esp32_cam_gate.ino`:
- `API_BASE_URL = "https://parking.tenmien.vn"`
- `VISION_API_KEY = "<đúng VISION_API_KEY trên VPS>"`
- `GATE_ID = "main-gate-01"`
