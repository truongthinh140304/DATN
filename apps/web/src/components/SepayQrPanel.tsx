import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarPlus,
  Check,
  Clock3,
  Copy,
  FlaskConical,
  LoaderCircle,
  Lock,
  QrCode,
  ShieldAlert,
} from "lucide-react";
import type { Payment, SepayBankInfo } from "../types";
import { formatCountdown, formatVnd, navigate } from "../utils/format";

type Props = {
  payment: Payment;
  bank: SepayBankInfo | null;
  onSimulatePaid?: () => Promise<void>;
  onExpired?: () => void;
  simulating?: boolean;
};

export function SepayQrPanel({
  payment,
  bank,
  onSimulatePaid,
  onExpired,
  simulating = false,
}: Props) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedField, setCopiedField] = useState("");
  const expiryNotifiedRef = useRef(false);

  useEffect(() => {
    expiryNotifiedRef.current = false;
  }, [payment.id, payment.expiresAt]);

  useEffect(() => {
    if (!payment.expiresAt) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [payment.expiresAt]);

  const countdown = formatCountdown(payment.expiresAt, nowMs);
  const expired =
    Boolean(payment.expiresAt) &&
    new Date(payment.expiresAt!).getTime() <= nowMs;

  useEffect(() => {
    if (!expired || !onExpired || expiryNotifiedRef.current) return;
    expiryNotifiedRef.current = true;
    const timer = window.setTimeout(() => {
      onExpired();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [expired, onExpired]);

  const isUnderpaid = payment.status === "UNDERPAID";
  const paidSoFar = payment.paidAmount ?? 0;
  const amountDue = isUnderpaid
    ? Math.max(0, payment.amount - paidSoFar)
    : payment.amount;

  async function copyValue(key: string, value: string) {
    try {
      await window.navigator.clipboard.writeText(value);
      setCopiedField(key);
      window.setTimeout(() => setCopiedField(""), 1800);
    } catch {
      // Clipboard may be unavailable in non-HTTPS test contexts
    }
  }

  return (
    <div className="sepay-panel">
      <div className="sepay-qr-column">
        <div className={`sepay-qr-frame ${expired ? "locked" : ""}`}>
          {expired ? (
            <div className="sepay-qr-expired-overlay" role="alert">
              <Lock aria-hidden />
              <strong>Hết thời gian giữ chỗ</strong>
              <small>
                Mã QR đã bị khóa để tránh chuyển nhầm vào đơn quá hạn.
              </small>
              <button
                type="button"
                className="primary-button small-btn"
                onClick={() => navigate("/app/book")}
              >
                <CalendarPlus aria-hidden /> Đặt lại chỗ mới
              </button>
            </div>
          ) : payment.qrUrl ? (
            <img
              src={payment.qrUrl}
              alt={`Mã VietQR SePay cho ${payment.paymentCode}`}
              className="sepay-qr-image"
            />
          ) : (
            <div className="sepay-qr-fallback">
              <QrCode aria-hidden />
              <span>Không có ảnh QR</span>
            </div>
          )}
        </div>
        {!expired && (
          <div className="sepay-waiting-pill" role="status">
            <LoaderCircle className="spin" aria-hidden />
            <span>Đang chờ SePay xác nhận tự động…</span>
          </div>
        )}
        {countdown && (
          <div className={`sepay-countdown ${expired ? "expired" : ""}`}>
            <Clock3 aria-hidden />
            <span>
              {expired
                ? "Hết thời gian giữ chỗ — đang đồng bộ lại trạng thái…"
                : `Giữ chỗ còn lại: ${countdown}`}
            </span>
          </div>
        )}
      </div>

      <div className="sepay-info-column">
        <h3>
          {isUnderpaid
            ? "Chuyển bù phần tiền còn thiếu qua SePay"
            : payment.type === "OVERSTAY_PENALTY"
              ? "Quét VietQR SePay để đóng phí quá giờ & mở barie"
              : "Quét VietQR SePay để hoàn tất đặt chỗ"}
        </h3>

        {isUnderpaid && (
          <div className="underpaid-callout" role="alert">
            <AlertTriangle aria-hidden />
            <span>
              Hệ thống đã nhận <strong>{formatVnd(paidSoFar)}</strong> /{" "}
              {formatVnd(payment.amount)}, còn thiếu{" "}
              <strong>{formatVnd(amountDue)}</strong> — Quét mã QR bên cạnh để
              chuyển bù đúng phần còn thiếu.
            </span>
          </div>
        )}

        <p className="muted-caption">
          Mở ứng dụng ngân hàng bất kỳ, quét mã QR bên cạnh. Hệ thống sẽ tự động
          xác nhận thanh toán và xuất <strong>Biên lai điện tử</strong> sau vài
          giây mà không cần tải lại trang.
        </p>

        <div className="sepay-bank-box">
          <div className="sepay-row">
            <span>Ngân hàng</span>
            <strong>{bank?.bankCode ?? "SePay VietQR"}</strong>
          </div>
          <div className="sepay-row">
            <span>Chủ tài khoản</span>
            <strong>{bank?.accountName ?? "SMART PARKING IOT"}</strong>
          </div>
          <div className="sepay-row">
            <span>Số tài khoản</span>
            <div className="copy-inline">
              <strong>{bank?.accountNumber ?? "—"}</strong>
              {bank?.accountNumber && (
                <button
                  type="button"
                  className="icon-button small-copy"
                  onClick={() => void copyValue("acc", bank.accountNumber)}
                  title="Sao chép số tài khoản"
                >
                  {copiedField === "acc" ? <Check /> : <Copy />}
                </button>
              )}
            </div>
          </div>
          <div className="sepay-row highlight-amount">
            <span>
              {isUnderpaid ? "Số tiền cần chuyển bù" : "Số tiền chính xác"}
            </span>
            <div className="copy-inline">
              <strong>{formatVnd(amountDue)}</strong>
              <button
                type="button"
                className="icon-button small-copy"
                onClick={() => void copyValue("amount", String(amountDue))}
                title="Sao chép số tiền"
              >
                {copiedField === "amount" ? <Check /> : <Copy />}
              </button>
            </div>
          </div>
          <div className="sepay-row highlight-code">
            <span>Nội dung chuyển khoản</span>
            <div className="copy-inline">
              <code className="transfer-code-chip">{payment.paymentCode}</code>
              <button
                type="button"
                className="icon-button small-copy"
                onClick={() => void copyValue("code", payment.paymentCode)}
                title="Sao chép nội dung chuyển khoản"
              >
                {copiedField === "code" ? <Check /> : <Copy />}
              </button>
            </div>
          </div>
        </div>

        <div className="sepay-warning">
          <ShieldAlert aria-hidden />
          <span>
            Vui lòng giữ nguyên <strong>số tiền</strong> và{" "}
            <strong>nội dung chuyển khoản {payment.paymentCode}</strong> để
            SePay đối soát tự động. Vé chỉ hợp lệ qua barie khi biên lai được
            xuất.
          </span>
        </div>

        {!expired && bank?.devSimulationEnabled && onSimulatePaid && (
          <div className="sepay-dev-box">
            <div>
              <strong>Chế độ phát triển (Dev/Test Local)</strong>
              <small>
                Mô phỏng webhook SePay chuyển khoản đúng{" "}
                {formatVnd(amountDue)} để kiểm thử biên lai và mở cổng. Tự động
                ẩn khi deploy production.
              </small>
            </div>
            <button
              type="button"
              className="primary-button"
              disabled={simulating}
              onClick={() => void onSimulatePaid()}
            >
              {simulating ? (
                <LoaderCircle className="spin" aria-hidden />
              ) : (
                <FlaskConical aria-hidden />
              )}
              {simulating
                ? "Đang xử lý webhook…"
                : isUnderpaid
                  ? `Giả lập chuyển bù ${formatVnd(amountDue)}`
                  : "Giả lập SePay đã nhận tiền"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
