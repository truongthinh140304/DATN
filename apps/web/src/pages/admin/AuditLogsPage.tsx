import { useCallback, useEffect, useState } from "react";
import { ScrollText } from "lucide-react";
import { apiRequest, friendlyError } from "../../api";
import { EmptyState, PageTitle } from "../../components/UiPrimitives";
import { useRealtimeRefresh } from "../../realtime";
import type { AuditLogItem, ListResponse } from "../../types";
import { formatDateTime } from "../../utils/format";

const actionLabels: Record<string, string> = {
  AUTH_REGISTER: "Đăng ký tài khoản mới",
  RESERVATION_CREATED_PENDING_PAYMENT: "Tạo đơn đặt chỗ chờ thanh toán SePay",
  UNPAID_RESERVATION_CANCELLED: "Hủy đơn đặt chỗ chưa thanh toán",
  PAID_RESERVATION_CANCELLED: "Hủy vé đã thanh toán",
  BOOKING_PAYMENT_CONFIRMED: "SePay xác nhận thanh toán đặt chỗ & xuất biên lai",
  BOOKING_PAYMENT_RECOVERED_LATE: "Khôi phục vé chuyển khoản muộn còn chỗ",
  PAYMENT_UNDERPAID: "Cảnh báo chuyển khoản thiếu tiền",
  PAYMENT_LATE_REFUND_REQUIRED: "Cảnh báo chuyển muộn hết chỗ cần hoàn tiền",
  PAYMENT_ALERT_REFUNDED: "Admin xác nhận đã hoàn tiền",
  PAYMENT_ALERT_RESOLVED: "Admin xác nhận đã đối soát cảnh báo",
  PROACTIVE_OVERSTAY_PAYMENT_PREPARED: "Khách tạo QR đóng phạt trước khi ra cổng",
  OVERSTAY_PENALTY_PAID_AUTO_OPEN: "SePay xác nhận đóng phạt & tự động mở barie",
  OVERSTAY_PENALTY_PREPAID: "SePay xác nhận đóng phạt trước khi ra cổng",
  GATE_AUTO_CHECK_IN: "ESP32-CAM mở barie cho xe vào bãi",
  GATE_AUTO_CHECK_OUT: "ESP32-CAM mở barie cho xe ra bãi",
  GATE_EXIT_BLOCKED_OVERSTAY: "Chặn barie cổng ra do quá giờ",
  GATE_MANUAL_OPEN: "Admin mở barie khẩn cấp",
  SEPAY_WEBHOOK_UNMATCHED: "Webhook SePay không khớp mã đơn",
};

export function AuditLogsPage() {
  const [items, setItems] = useState<AuditLogItem[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [entityType, setEntityType] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const entityQuery = entityType
        ? `&entityType=${encodeURIComponent(entityType)}`
        : "";
      const data = await apiRequest<ListResponse<AuditLogItem>>(
        `/api/audit-logs?page=${page}&pageSize=20${entityQuery}`,
      );
      setItems(data.items);
      setTotal(data.total);
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      setLoading(false);
    }
  }, [page, entityType]);

  useEffect(() => {
    void load();
  }, [load]);

  const refreshQuietly = useCallback(() => {
    void load();
  }, [load]);

  useRealtimeRefresh("parking", refreshQuietly);
  useRealtimeRefresh("gate", refreshQuietly);

  const totalPages = Math.max(1, Math.ceil(total / 20));

  return (
    <>
      <PageTitle
        title="Nhật ký hệ thống (Audit Log)"
        description="Ghi vết toàn bộ thao tác quan trọng: đặt chỗ, SePay Webhook, tự động mở barie, mở khẩn cấp và đối soát hoàn tiền."
      />

      {error && (
        <p className="form-alert" role="alert">
          {error}
        </p>
      )}

      <section className="content-section">
        <div className="section-header gate-events-header">
          <div>
            <h2>Lịch sử hoạt động</h2>
            <small className="muted-caption">{total} bản ghi được lưu</small>
          </div>
          <div className="gate-toolbar">
            <select
              value={entityType}
              onChange={(e) => {
                setEntityType(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Tất cả đối tượng</option>
              <option value="Payment">Thanh toán / SePay</option>
              <option value="Reservation">Đặt chỗ</option>
              <option value="ParkingSession">Phiên gửi xe</option>
              <option value="GateCommand">Lệnh barie</option>
              <option value="User">Tài khoản</option>
            </select>
            <button
              type="button"
              className="secondary-button"
              disabled={loading}
              onClick={() => void load()}
            >
              {loading ? "Đang tải…" : "Làm mới"}
            </button>
          </div>
        </div>

        {items.length ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Thời gian</th>
                  <th>Hành động</th>
                  <th>Người thực hiện</th>
                  <th>Chi tiết kỹ thuật</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{formatDateTime(item.createdAt)}</strong>
                      <small className="cell-subline">{item.entityType}</small>
                    </td>
                    <td>
                      <strong>{actionLabels[item.action] ?? item.action}</strong>
                      <small className="cell-subline">
                        <code>{item.action}</code>
                      </small>
                    </td>
                    <td>
                      <strong>{item.actor?.fullName ?? "Hệ thống / SePay"}</strong>
                      {item.actor?.email && (
                        <small className="cell-subline">
                          {item.actor.email}
                        </small>
                      )}
                    </td>
                    <td>
                      {item.metadata ? (
                        <code className="audit-meta">
                          {JSON.stringify(item.metadata)}
                        </code>
                      ) : (
                        <span className="muted-caption">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={ScrollText}
            title="Chưa có nhật ký hệ thống"
            description="Các sự kiện đặt chỗ, thanh toán SePay và điều khiển barie sẽ được ghi lại tự động."
          />
        )}

        {totalPages > 1 && (
          <div className="gate-pagination">
            <button
              type="button"
              className="secondary-button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Trang trước
            </button>
            <span className="muted-caption">
              Trang {page} / {totalPages}
            </span>
            <button
              type="button"
              className="secondary-button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Trang sau
            </button>
          </div>
        )}
      </section>
    </>
  );
}
