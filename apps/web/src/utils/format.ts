import type {
  GateEvent,
  PaymentTransactionStatus,
  PaymentType,
  ReservationStatus,
} from "../types";

export function navigate(path: string, replace = false) {
  if (replace) {
    window.history.replaceState({}, "", path);
  } else {
    window.history.pushState({}, "", path);
  }
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function normalizePlateInput(value: string) {
  return value.replace(/[^A-Z0-9]/gi, "").toUpperCase();
}

export function plausibleVietnamesePlate(value: string) {
  return /^[0-9]{2}[A-Z]{1,2}[0-9]{4,6}$/.test(normalizePlateInput(value));
}

export function formatVnd(amount?: number | null) {
  if (amount === null || amount === undefined) return "0 đ";
  return `${new Intl.NumberFormat("vi-VN").format(Math.round(amount))} đ`;
}

export function formatTime(value: Date | string) {
  return new Intl.DateTimeFormat("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(typeof value === "string" ? new Date(value) : value);
}

export function formatDateTime(value?: string | Date | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(typeof value === "string" ? new Date(value) : value);
}

export function formatShortDateTime(value?: string | Date | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(typeof value === "string" ? new Date(value) : value);
}

export function formatCountdown(targetIso?: string | null, nowMs = Date.now()) {
  if (!targetIso) return null;
  const diffSec = Math.floor((new Date(targetIso).getTime() - nowMs) / 1000);
  if (diffSec <= 0) return "00:00";
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (hours > 0) {
    return `${hours}g ${String(mins).padStart(2, "0")}p`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function reservationStatusLabel(status: ReservationStatus) {
  return {
    PENDING: "Chờ thanh toán",
    CONFIRMED: "Đã xác nhận",
    CANCELLED: "Đã hủy",
    EXPIRED: "Hết hạn",
    CHECKED_IN: "Đã vào bãi",
    COMPLETED: "Hoàn tất",
  }[status];
}

export function paymentTransactionStatusLabel(
  status: PaymentTransactionStatus,
) {
  return {
    PENDING: "Chờ thanh toán",
    PAID: "Đã thanh toán",
    EXPIRED: "Quá hạn thanh toán",
    CANCELLED: "Đã hủy",
    UNDERPAID: "Chuyển thiếu tiền",
    PAID_LATE_REFUND_REQUIRED: "Chuyển muộn · Cần hoàn tiền",
    REFUNDED: "Đã hoàn tiền",
  }[status];
}

export function paymentTypeLabel(type: PaymentType) {
  return type === "BOOKING" ? "Đặt chỗ đỗ ô tô" : "Phí phạt quá giờ";
}

export const gateDirectionLabels: Record<GateEvent["direction"], string> = {
  ENTRY: "Xe vào",
  EXIT: "Xe ra",
  UNKNOWN: "Thủ công / Khác",
};

export const gateDecisionLabels: Record<GateEvent["decision"], string> = {
  ALLOW: "Cho qua",
  DENY: "Chặn barie",
  COOLDOWN: "Chống quét lặp",
};

export const gateReasonLabels: Record<string, string> = {
  valid_reservation_entry: "Khớp biển số & biên lai đã thanh toán — mở barie vào",
  active_session_exit: "Xe ra đúng hạn — tự động check-out & mở barie",
  overstay_paid_exit: "Đã thanh toán phí quá giờ — mở barie cho xe ra",
  overstay_paid_auto_open:
    "Khách vừa đóng phạt SePay thành công — tự động mở barie cho ra",
  overstay_paid_exit_grace:
    "Xe vừa đóng phạt quá giờ (ân hạn thoát cổng 5p) — mở lại barie cho ra",
  overstay_payment_required:
    "Xe ra trễ giờ đã đặt — chặn barie, yêu cầu đóng phạt SePay",
  no_valid_reservation: "Xe chưa có vé đặt chỗ hợp lệ trong khung giờ này",
  reservation_not_started: "Vé đặt chỗ chưa tới giờ vào bãi",
  reservation_not_confirmed: "Vé đặt chỗ chưa được xác nhận",
  reservation_expired: "Vé đặt chỗ đã hết hạn",
  vehicle_not_registered: "Biển số chưa đăng ký trên hệ thống",
  vehicle_inactive: "Phương tiện hoặc tài khoản đang bị khóa",
  payment_required: "Chưa thanh toán online — chưa có biên lai hợp lệ",
  lot_inactive: "Bãi xe đang tạm ngừng hoạt động",
  lot_physically_full: "Bãi xe hiện đã kín xe vật lý",
  wrong_lot: "Xe đặt hoặc đang gửi ở bãi xe khác",
  reentry_cooldown: "Xe vừa qua cổng (trong thời gian chống lặp)",
  invalid_plate_format: "Ảnh không đọc được biển số hợp lệ",
  weak_ocr_evidence: "Độ tin cậy OCR chưa đạt ngưỡng",
  reservation_state_conflict: "Trạng thái vé vừa thay đổi, vui lòng thử lại",
  session_state_conflict: "Phiên gửi xe vừa thay đổi, vui lòng thử lại",
  manual_override: "Mở barie khẩn cấp bởi quản trị viên",
};

export function gateReasonLabel(reason: string) {
  return gateReasonLabels[reason] ?? reason;
}
