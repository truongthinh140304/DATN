import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarPlus,
  CheckCircle2,
  Ticket,
  XCircle,
} from "lucide-react";
import { apiRequest, friendlyError } from "../../api";
import { ReceiptCard } from "../../components/ReceiptCard";
import { SepayQrPanel } from "../../components/SepayQrPanel";
import {
  ErrorState,
  LoadingState,
  PageTitle,
} from "../../components/UiPrimitives";
import { useRealtimeRefresh } from "../../realtime";
import type { Payment, SepayBankInfo } from "../../types";
import {
  formatVnd,
  navigate,
  paymentTransactionStatusLabel,
} from "../../utils/format";

type Props = {
  paymentId: string;
  onChanged: () => Promise<void>;
};

export function PaymentReceiptPage({ paymentId, onChanged }: Props) {
  const [payment, setPayment] = useState<Payment | null>(null);
  const [bank, setBank] = useState<SepayBankInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [simulating, setSimulating] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(
    async (background = false) => {
      if (!background) setLoading(true);
      setError("");
      try {
        const data = await apiRequest<{
          payment: Payment;
          bank: SepayBankInfo;
        }>(`/api/payments/${paymentId}`);
        setPayment(data.payment);
        setBank(data.bank);
      } catch (cause) {
        setError(friendlyError(cause));
      } finally {
        setLoading(false);
      }
    },
    [paymentId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const refreshQuietly = useCallback(() => {
    void load(true);
  }, [load]);

  useRealtimeRefresh("parking", refreshQuietly);
  useRealtimeRefresh("gate", refreshQuietly);

  async function simulatePaid() {
    setSimulating(true);
    setError("");
    setNotice("");
    try {
      const result = await apiRequest<{
        payment: Payment;
        bank: SepayBankInfo;
        outcome?: { outcome?: string };
      }>(`/api/payments/${paymentId}/simulate-paid`, { method: "POST" });
      setPayment(result.payment);
      setBank(result.bank);
      if (result.payment.type === "OVERSTAY_PENALTY") {
        setNotice(
          result.outcome?.outcome === "penalty_paid_ready_to_exit"
            ? "Đã xác nhận đóng phạt SePay! Hãy lái xe ra cổng trong thời gian ân hạn — ESP32-CAM sẽ quét biển số và mở barie tự động."
            : "Đã xác nhận đóng phạt SePay! Lệnh mở barie cổng ra vừa được gửi xuống ESP32.",
        );
      } else {
        setNotice(
          "Đã xác nhận thanh toán SePay thành công và xuất biên lai điện tử!",
        );
      }
      await onChanged();
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      setSimulating(false);
    }
  }

  async function cancelPendingBooking() {
    if (!payment?.reservationId) return;
    setCancelling(true);
    setError("");
    try {
      await apiRequest(`/api/reservations/${payment.reservationId}/cancel`, {
        method: "POST",
      });
      await onChanged();
      await load(true);
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      setCancelling(false);
    }
  }

  if (loading && !payment) return <LoadingState />;
  if (error && !payment)
    return <ErrorState message={error} onRetry={() => void load()} />;
  if (!payment) return null;

  const isPaid = payment.status === "PAID";
  const isUnexpiredUnderpaid =
    payment.status === "UNDERPAID" &&
    !payment.resolvedAt &&
    (!payment.expiresAt ||
      new Date(payment.expiresAt).getTime() > Date.now());
  const canPayNow = payment.status === "PENDING" || isUnexpiredUnderpaid;
  const proactivePenaltyPaid =
    isPaid &&
    payment.type === "OVERSTAY_PENALTY" &&
    payment.session?.status === "ACTIVE";

  return (
    <>
      <div className="page-top-actions no-print">
        <button
          type="button"
          className="secondary-button"
          onClick={() => navigate("/app/tickets")}
        >
          <ArrowLeft aria-hidden /> Về mục Vé &amp; Biên lai
        </button>
      </div>

      <PageTitle
        title={
          isPaid
            ? "Biên lai thanh toán điện tử"
            : payment.type === "OVERSTAY_PENALTY"
              ? "Thanh toán phí phạt quá giờ"
              : "Thanh toán đặt chỗ qua SePay"
        }
        description={
          isPaid
            ? "Giao dịch đã được SePay xác nhận thành công. Biên lai là căn cứ hợp lệ để qua cổng tự động."
            : "Quét mã VietQR bằng ứng dụng ngân hàng. Trang sẽ tự động cập nhật sang biên lai ngay khi tiền vào."
        }
      />

      {error && (
        <p className="form-alert no-print" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <div className="admin-message no-print" role="status">
          <CheckCircle2 className="inline-icon" aria-hidden /> {notice}
        </div>
      )}

      {isPaid ? (
        <div className="receipt-page-stack">
          {payment.type === "OVERSTAY_PENALTY" && (
            <div className="success-banner no-print">
              <CheckCircle2 aria-hidden />
              <div>
                <strong>
                  {proactivePenaltyPaid
                    ? "Đã đóng phạt quá giờ trước — Mời bạn lái xe ra cổng!"
                    : "Đã hoàn tất phí quá giờ — Barie đang tự động mở!"}
                </strong>
                <p>
                  {proactivePenaltyPaid
                    ? "Bạn có cửa sổ ân hạn để lái xe tới barie cổng ra; ESP32-CAM sẽ quét biển số và mở cổng ngay lập tức."
                    : "Lệnh mở cổng đã được đẩy trực tiếp tới bộ điều khiển ESP32. Nếu barie kịp đóng trước khi xe lăn bánh qua, bạn vẫn có 5 phút ân hạn quét lại để mở cổng."}
                </p>
              </div>
            </div>
          )}
          <ReceiptCard payment={payment} />
          <div className="receipt-next-actions no-print">
            <button
              type="button"
              className="primary-button"
              onClick={() => navigate("/app/tickets")}
            >
              <Ticket aria-hidden /> Xem vé &amp; trạng thái cổng
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => navigate("/app/book")}
            >
              <CalendarPlus aria-hidden /> Đặt lượt mới
            </button>
          </div>
        </div>
      ) : canPayNow ? (
        <section className="content-section">
          <SepayQrPanel
            payment={payment}
            bank={bank}
            onSimulatePaid={simulatePaid}
            onExpired={refreshQuietly}
            simulating={simulating}
          />
          {payment.type === "BOOKING" &&
            payment.status === "PENDING" &&
            payment.reservationId && (
              <div className="pending-cancel-bar">
                <span className="muted-caption">
                  Muốn đổi giờ hoặc hủy yêu cầu đặt chỗ này?
                </span>
                <button
                  type="button"
                  className="text-button danger"
                  disabled={cancelling}
                  onClick={() => void cancelPendingBooking()}
                >
                  {cancelling ? "Đang hủy…" : "Hủy đơn chưa thanh toán"}
                </button>
              </div>
            )}
        </section>
      ) : (
        <section className="content-section payment-status-card">
          {payment.status === "PAID_LATE_REFUND_REQUIRED" ||
          payment.status === "UNDERPAID" ? (
            <AlertTriangle className="status-hero-icon warning" aria-hidden />
          ) : payment.status === "REFUNDED" ? (
            <CheckCircle2 className="status-hero-icon" aria-hidden />
          ) : (
            <XCircle className="status-hero-icon danger" aria-hidden />
          )}
          <h2>{paymentTransactionStatusLabel(payment.status)}</h2>
          <p className="muted-caption">
            {payment.status === "EXPIRED" &&
              "Đơn đặt chỗ đã quá thời gian giữ chỗ chờ thanh toán nên chỗ đã được nhả lại. Vui lòng tạo lượt đặt mới."}
            {payment.status === "CANCELLED" &&
              "Đơn thanh toán này đã được hủy."}
            {payment.status === "UNDERPAID" &&
              `Hệ thống nhận được ${formatVnd(payment.paidAmount)} / ${formatVnd(payment.amount)} nhưng đơn đã quá hạn giữ chỗ. Quản trị viên đã được thông báo để đối soát hoàn tiền.`}
            {payment.status === "PAID_LATE_REFUND_REQUIRED" &&
              `Hệ thống đã ghi nhận khoản chuyển ${formatVnd(payment.paidAmount)} sau khi vé hết hạn giữ chỗ và bãi đã kín khung giờ này. Quản trị viên đã được cảnh báo để hoàn tiền cho bạn.`}
            {payment.status === "REFUNDED" &&
              `Giao dịch đã được quản trị viên xác nhận hoàn tiền.${payment.resolveNote ? ` Ghi chú: ${payment.resolveNote}` : ""}`}
          </p>
          <button
            type="button"
            className="primary-button"
            onClick={() => navigate("/app/book")}
          >
            <CalendarPlus aria-hidden /> Đặt lại chỗ mới
          </button>
        </section>
      )}
    </>
  );
}
