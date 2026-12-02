import { CheckCircle2, Printer, ShieldCheck } from "lucide-react";
import type { Payment } from "../types";
import {
  formatDateTime,
  formatVnd,
  paymentTypeLabel,
} from "../utils/format";

type Props = {
  payment: Payment;
  compact?: boolean;
};

export function ReceiptCard({ payment, compact = false }: Props) {
  const reservation = payment.reservation ?? payment.session?.reservation;
  const vehicle = payment.reservation?.vehicle ?? payment.session?.vehicle;
  const lot = payment.reservation?.lot ?? payment.session?.lot;
  const isPenalty = payment.type === "OVERSTAY_PENALTY";

  return (
    <article
      className={`receipt-card ${compact ? "compact" : ""}`}
      aria-label="Biên lai điện tử"
    >
      <div className="receipt-header">
        <div className="receipt-badge-row">
          <span className="receipt-verified-badge">
            <CheckCircle2 aria-hidden />
            ĐÃ THANH TOÁN THÀNH CÔNG
          </span>
          <span className="receipt-type-chip">
            {paymentTypeLabel(payment.type)}
          </span>
        </div>
        <h2>BIÊN LAI ĐIỆN TỬ</h2>
        <p className="receipt-number">
          Số biên lai: <strong>{payment.receiptNumber ?? payment.paymentCode}</strong>
        </p>
      </div>

      <div className="receipt-amount-banner">
        <span>Tổng tiền đã thanh toán</span>
        <strong>{formatVnd(payment.paidAmount ?? payment.amount)}</strong>
      </div>

      <dl className="receipt-grid">
        <div>
          <dt>Khách hàng</dt>
          <dd>
            {payment.user?.fullName ?? "Chủ phương tiện"}
            {payment.user?.email ? ` (${payment.user.email})` : ""}
          </dd>
        </div>
        <div>
          <dt>Biển số ô tô</dt>
          <dd>
            <span className="plate-chip">{vehicle?.plateNumber ?? "—"}</span>
          </dd>
        </div>
        <div>
          <dt>Bãi đỗ xe</dt>
          <dd>
            <strong>{lot?.name ?? "—"}</strong>
            {lot?.address && <small className="cell-subline">{lot.address}</small>}
          </dd>
        </div>
        <div>
          <dt>Thời điểm thanh toán</dt>
          <dd>{formatDateTime(payment.paidAt ?? payment.createdAt)}</dd>
        </div>
        {!isPenalty && reservation && (
          <>
            <div>
              <dt>Khung giờ hiệu lực</dt>
              <dd>
                {formatDateTime(reservation.startsAt)} →{" "}
                {formatDateTime(reservation.expiresAt)}
              </dd>
            </div>
            <div>
              <dt>Chi tiết cước</dt>
              <dd>
                {payment.reservation?.durationHours ?? 1} giờ ×{" "}
                {formatVnd(payment.reservation?.hourlyRateSnapshot ?? payment.amount)}
              </dd>
            </div>
          </>
        )}
        {isPenalty && payment.session && (
          <>
            <div>
              <dt>Thời gian quá giờ</dt>
              <dd>{payment.session.overstayMinutes} phút</dd>
            </div>
            <div>
              <dt>Giờ vào bãi</dt>
              <dd>{formatDateTime(payment.session.checkedInAt)}</dd>
            </div>
          </>
        )}
        <div>
          <dt>Mã thanh toán (Nội dung CK)</dt>
          <dd>
            <code>{payment.paymentCode}</code>
          </dd>
        </div>
        <div>
          <dt>Kênh xác nhận</dt>
          <dd>
            SePay{payment.bankGateway ? ` · ${payment.bankGateway}` : ""}
            {payment.referenceCode ? ` · Ref: ${payment.referenceCode}` : ""}
          </dd>
        </div>
      </dl>

      <div className="receipt-footer-note">
        <ShieldCheck aria-hidden />
        <span>
          {isPenalty
            ? "Biên lai xác nhận hoàn tất phí phạt quá giờ. Barie cổng ra được phép mở tự động."
            : "Biên lai hợp lệ để vào bãi tự động. Khi ô tô tới trước thanh chắn, ESP32-CAM sẽ quét biển số khớp với biên lai và mở barie."}
        </span>
      </div>

      {!compact && (
        <div className="receipt-actions no-print">
          <button
            className="secondary-button"
            type="button"
            onClick={() => window.print()}
          >
            <Printer aria-hidden /> In / Lưu PDF biên lai
          </button>
        </div>
      )}
    </article>
  );
}
