# Firmware Phần Cứng — Smart Parking IoT (ESP32-CAM + Barie ESP32)

Thư mục này cung cấp mã nguồn cho mô hình cổng tự động dùng **ESP32-CAM** kết nối WiFi trực tiếp lên Server (không cần laptop cắm dây USB tại cổng):

- [esp32_cam_gate/esp32_cam_gate.ino](esp32_cam_gate/esp32_cam_gate.ino): Firmware chính cho **AI-Thinker ESP32-CAM** (chụp ảnh JPEG gửi `POST /api/gate/scan-image`, nhận lệnh mở barie trực tiếp hoặc qua polling khi khách đóng phạt SePay).
- [esp32_barrier_controller/esp32_barrier_controller.ino](esp32_barrier_controller/esp32_barrier_controller.ino): Firmware cho **ESP32 DevKit** riêng (nếu bạn tách 1 ESP32-CAM chuyên chụp ảnh + 1 ESP32 thường điều khiển Servo SG90, IR1/IR2, LED xanh/đỏ, còi Buzzer — khuyên dùng để tránh sụt nguồn).
- [gate_controller/gate_controller.ino](gate_controller/gate_controller.ino): Firmware Arduino Uno R3 cũ (giữ lại làm tài liệu tham khảo).

---

## 1. Sơ đồ đấu nối

### Phương án A — Dùng duy nhất 1 mạch ESP32-CAM (`ENABLE_LOCAL_SERVO = true`)
| Chân ESP32-CAM | Thiết bị | Ghi chú |
| :--- | :--- | :--- |
| `5V` & `GND` | Nguồn **5V ≥ 2A** | **Bắt buộc** dùng adapter 5V 2A+, nối **chung GND** với Servo |
| `GPIO 14` | Dây tín hiệu (cam) Servo **SG90** | VCC Servo lấy thẳng từ nguồn 5V ngoài, KHÔNG ăn qua chân 3.3V |
| `GPIO 13` | Cảm biến hồng ngoại **IR1** (trước barie) | Xuất `LOW` khi có ô tô dừng trước barie |
| `GPIO 15` *(tùy chọn)* | Cảm biến **IR2** (sau barie) | Đặt `USE_IR2_CLOSE_SENSOR = true` nếu gắn |

### Phương án B — 1 ESP32-CAM + 1 ESP32 DevKit (Ổn định nhất)
1. Trên `esp32_cam_gate.ino`, đặt `#define ENABLE_LOCAL_SERVO false`.
2. Trên **ESP32 DevKit** (`esp32_barrier_controller.ino`):
   - `GPIO 18` → Tín hiệu **Servo SG90** (nguồn ngoài 5V 2A chung GND)
   - `GPIO 19` → **IR1** (phát hiện xe trước barie)
   - `GPIO 21` → **IR2** (phát hiện xe đã qua barie)
   - `GPIO 22` → Nối sang `GPIO 13` của **ESP32-CAM** (kích chụp ảnh khi xe tới)
   - `GPIO 25` → LED Xanh · `GPIO 26` → LED Đỏ · `GPIO 27` → Còi Buzzer

---

## 2. Nạp code bằng Arduino IDE

1. Cài Board package **esp32 by Espressif Systems** trong Boards Manager.
2. Cài 2 thư viện trong Library Manager:
   - **ArduinoJson** (v7+)
   - **ESP32Servo**
3. Mở file `.ino`, sửa 4 thông số đầu file:
   - `WIFI_SSID`, `WIFI_PASS`
   - `API_BASE_URL` (VD: `https://parking.tenmien.vn` khi đã đẩy lên VPS, hoặc `http://192.168.1.x:4000` khi test LAN)
   - `VISION_API_KEY` (khớp với `VISION_API_KEY` trong `.env` trên Server)
4. Chọn board **AI Thinker ESP32-CAM** (hoặc **ESP32 Dev Module**) rồi nhấn Upload.
