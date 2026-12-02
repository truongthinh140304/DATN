import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CheckCircle2, LoaderCircle, ReceiptText, Search, X } from "lucide-react";
import { apiRequest, friendlyError } from "../../api";
import { ReceiptCard } from "../../components/ReceiptCard";
import { PageTitle } from "../../components/UiPrimitives";
import type { ParkingSession, Payment, Reservation } from "../../types";
import {
  formatDateTime,
  formatVnd,
  paymentTransactionStatusLabel,
  paymentTypeLabel,
  reservationStatusLabel,
} from "../../utils/format";

type Tab = "payments" | "sessions" | "reservations";

type Props = {
  payments: Payment[];
  reservations: Reservation[];
  sessions: ParkingSession[];
  section?: Tab;
  onChanged: () => Promise<void>;
};

const sectionHeadings: Record<Tab, { title: string; description: string }> = {
  payments: {
    title: "Biên lai điện tử & SePay",
    description:
      "Tra cứu toàn bộ biên lai thu tiền đặt chỗ, phí phạt quá giờ và đối soát hoàn tiền giao dịch SePay.",
  },
  sessions: {
    title: "Xe đang gửi & Phiên gửi xe",
    description:
      "Theo dõi danh sách ô tô đang đỗ trong bãi, thời gian vào/ra thực tế và cảnh báo xe quá giờ.",
  },
  reservations: {
    title: "Quản lý Đặt chỗ",
    description:
      "Danh sách toàn bộ lượt đặt chỗ theo khung giờ, trạng thái thanh toán và lịch sử sử dụng vé.",
  },
};

function readInitialTab(): Tab {
  const raw = new URLSearchParams(window.location.search).get("tab");
  if (raw === "sessions" || raw === "reservations" || raw === "payments") {
    return raw;
  }
  return "payments";
}

export function BookingsRevenuePage({
  payments,
  reservations,
  sessions,
  section,
  onChanged,
}: Props) {
  const [internalTab, setInternalTab] = useState<Tab>(
    () => section ?? readInitialTab(),
  );
  const tab: Tab = section ?? internalTab;
  const [statusFilter, setStatusFilter] = useState("");
  const [search, setSearch] = useState("");
  const [selectedReceipt, setSelectedReceipt] = useState<Payment | null>(null);
  const [resolvingPayment, setResolvingPayment] = useState<Payment | null>(null);
  const [resolveAction, setResolveAction] = useState<"REFUNDED" | "RESOLVED">(
    "REFUNDED",
  );
  const [resolveNote, setResolveNote] = useState("");
  const [refundRef, setRefundRef] = useState("");
  const [busyResolve, setBusyResolve] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    setStatusFilter("");
    setSearch("");
  }, [section]);

  function switchTab(next: Tab) {
    setInternalTab(next);
    setStatusFilter("");
    const url =
      next === "payments" ? "/admin/bookings" : `/admin/bookings?tab=${next}`;
    window.history.replaceState({}, "", url);
  }

  async function submitResolve(event: FormEvent) {
    event.preventDefault();
    if (!resolvingPayment) return;
    setBusyResolve(true);
    setError("");
    setFeedback("");
    try {
      await apiRequest(`/api/payments/${resolvingPayment.id}/resolve-alert`, {
        method: "POST",
        body: JSON.stringify({
          action: resolveAction,
          note: resolveNote.trim() || undefined,
          refundReference: refundRef.trim() || undefined,
        }),
      });
      setFeedback(
        resolveAction === "REFUNDED"
          ? `Đã xác nhận hoàn tiền cho giao dịch ${resolvingPayment.paymentCode}.`
          : `Đã đánh dấu hoàn tất đối soát cho giao dịch ${resolvingPayment.paymentCode}.`,
      );
      setResolvingPayment(null);
      setResolveNote("");
      setRefundRef("");
      await onChanged();
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      setBusyResolve(false);
    }
  }

  const query = search.trim().toUpperCase();

  const filteredPayments = useMemo(
    () =>
      payments.filter((item) => {
        if (statusFilter && item.status !== statusFilter) return false;
        if (!query) return true;
        const plate =
          item.reservation?.vehicle.plateNumber ??
          item.session?.vehicle.plateNumber ??
          "";
        return (
          item.paymentCode.toUpperCase().includes(query) ||
          (item.receiptNumber ?? "").toUpperCase().includes(query) ||
          plate.toUpperCase().includes(query) ||
          (item.user?.fullName ?? "").toUpperCase().includes(query)
        );
      }),
    [payments, statusFilter, query],
  );

  const filteredReservations = useMemo(
    () =>
      reservations.filter((item) => {
        if (statusFilter && item.status !== statusFilter) return false;
        if (!query) return true;
        return (
          item.vehicle.plateNumber.toUpperCase().includes(query) ||
          item.lot.name.toUpperCase().includes(query)
        );
      }),
    [reservations, statusFilter, query],
  );

  const filteredSessions = useMemo(
    () =>
      sessions.filter((item) => {
        if (statusFilter && item.status !== statusFilter) return false;
        if (!query) return true;
        return (
          item.vehicle.plateNumber.toUpperCase().includes(query) ||
          item.lot.name.toUpperCase().includes(query)
        );
      }),
    [sessions, statusFilter, query],
  );

  const heading = section
    ? sectionHeadings[section]
    : {
        title: "Quản lý Vé, Xe trong bãi & Biên lai SePay",
        description:
          "Tra cứu toàn bộ biên lai thu tiền đặt chỗ, phí phạt quá giờ, đối soát hoàn tiền và lịch sử đặt chỗ.",
      };

  return (
    <>
      <PageTitle title={heading.title} description={heading.description} />

      {feedback && (
        <div className="admin-message" role="status">
          {feedback}
        </div>
      )}
      {error && (
        <p className="form-alert" role="alert">
          {error}
        </p>
      )}

      <div className="content-section">
        {!section && (
          <div className="admin-subtabs">
            <button
              type="button"
              className={tab === "payments" ? "active" : ""}
              onClick={() => switchTab("payments")}
            >
              Biên lai &amp; SePay ({payments.length})
            </button>
            <button
              type="button"
              className={tab === "sessions" ? "active" : ""}
              onClick={() => switchTab("sessions")}
            >
              Xe đang gửi &amp; Phiên ({sessions.length})
            </button>
            <button
              type="button"
              className={tab === "reservations" ? "active" : ""}
              onClick={() => switchTab("reservations")}
            >
              Tất cả đặt chỗ ({reservations.length})
            </button>
          </div>
        )}

        <div className="admin-filter-row">
          <div className="search-box">
            <Search aria-hidden />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm theo biển số, mã thanh toán, số biên lai…"
            />
          </div>
          {tab === "payments" && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">Tất cả trạng thái</option>
              <option value="PAID">Đã thanh toán</option>
              <option value="PENDING">Chờ thanh toán</option>
              <option value="UNDERPAID">Chuyển thiếu tiền</option>
              <option value="PAID_LATE_REFUND_REQUIRED">
                Chuyển muộn · Cần hoàn tiền
              </option>
              <option value="REFUNDED">Đã hoàn tiền</option>
              <option value="EXPIRED">Hết hạn</option>
            </select>
          )}
          {tab === "sessions" && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">Tất cả phiên</option>
              <option value="ACTIVE">Đang gửi trong bãi</option>
              <option value="COMPLETED">Đã ra khỏi bãi</option>
            </select>
          )}
          {tab === "reservations" && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">Tất cả trạng thái vé</option>
              <option value="PENDING">Chờ thanh toán</option>
              <option value="CONFIRMED">Đã thanh toán</option>
              <option value="CHECKED_IN">Đã vào bãi</option>
              <option value="COMPLETED">Hoàn tất</option>
              <option value="EXPIRED">Hết hạn</option>
              <option value="CANCELLED">Đã hủy</option>
            </select>
          )}
        </div>

        {tab === "payments" && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Biên lai / Mã CK</th>
                  <th>Loại &amp; Biển số</th>
                  <th>Số tiền</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filteredPayments.map((pay) => {
                  const plate =
                    pay.reservation?.vehicle.plateNumber ??
                    pay.session?.vehicle.plateNumber ??
                    "—";
                  const canResolve =
                    ["UNDERPAID", "PAID_LATE_REFUND_REQUIRED"].includes(
                      pay.status,
                    ) && !pay.resolvedAt;
                  return (
                    <tr key={pay.id}>
                      <td>
                        <strong>{pay.receiptNumber ?? "Chưa xuất biên lai"}</strong>
                        <small className="cell-subline">
                          Mã CK: <code>{pay.paymentCode}</code> ·{" "}
                          {formatDateTime(pay.paidAt ?? pay.createdAt)}
                        </small>
                      </td>
                      <td>
                        <span className="plate-chip">{plate}</span>
                        <small className="cell-subline">
                          {paymentTypeLabel(pay.type)}
                          {pay.user ? ` · ${pay.user.fullName}` : ""}
                        </small>
                      </td>
                      <td>
                        <strong>{formatVnd(pay.amount)}</strong>
                        {pay.paidAmount !== null &&
                          pay.paidAmount !== undefined && (
                            <small className="cell-subline">
                              Đã nhận: {formatVnd(pay.paidAmount)}
                            </small>
                          )}
                      </td>
                      <td>
                        <span
                          className={`status-badge ${
                            pay.status === "PAID" || pay.status === "REFUNDED"
                              ? "available"
                              : pay.status === "PENDING"
                                ? "reserved"
                                : canResolve
                                  ? "occupied"
                                  : "inactive"
                          }`}
                        >
                          {paymentTransactionStatusLabel(pay.status)}
                        </span>
                        {pay.resolvedAt && (
                          <small className="cell-subline">
                            Đã xử lý {formatDateTime(pay.resolvedAt)}
                            {pay.resolveNote ? ` · ${pay.resolveNote}` : ""}
                          </small>
                        )}
                      </td>
                      <td>
                        {pay.status === "PAID" ? (
                          <button
                            type="button"
                            className="secondary-button small-btn"
                            onClick={() => setSelectedReceipt(pay)}
                          >
                            <ReceiptText aria-hidden /> Xem biên lai
                          </button>
                        ) : canResolve ? (
                          <button
                            type="button"
                            className="primary-button small-btn"
                            onClick={() => {
                              setResolvingPayment(pay);
                              setResolveAction("REFUNDED");
                              setResolveNote("");
                              setRefundRef("");
                            }}
                          >
                            <CheckCircle2 aria-hidden /> Xử lý / Hoàn tiền
                          </button>
                        ) : (
                          <span className="muted-caption">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!filteredPayments.length && (
                  <tr>
                    <td colSpan={5} className="muted-caption">
                      Không có giao dịch phù hợp.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === "sessions" && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Biển số / Bãi</th>
                  <th>Vào / Ra</th>
                  <th>Quá giờ &amp; Phí phạt</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {filteredSessions.map((session) => (
                  <tr key={session.id}>
                    <td>
                      <span className="plate-chip">
                        {session.vehicle.plateNumber}
                      </span>
                      <small className="cell-subline">{session.lot.name}</small>
                    </td>
                    <td>
                      <strong>Vào: {formatDateTime(session.checkedInAt)}</strong>
                      <small className="cell-subline">
                        {session.checkedOutAt
                          ? `Ra: ${formatDateTime(session.checkedOutAt)}`
                          : `Hạn vé: ${formatDateTime(session.reservation?.expiresAt)}`}
                      </small>
                    </td>
                    <td>
                      {session.isOverstay || session.overstayFee > 0 ? (
                        <>
                          <strong>
                            {session.currentOverstayMinutes ??
                              session.overstayMinutes}{" "}
                            phút ·{" "}
                            {formatVnd(
                              session.overstayFee ||
                                session.estimatedRemainingPenalty,
                            )}
                          </strong>
                          <small className="cell-subline">
                            {session.overstayPaidAt
                              ? `Đã đóng phạt lúc ${formatDateTime(session.overstayPaidAt)}`
                              : "Chưa đóng phạt"}
                          </small>
                        </>
                      ) : (
                        <span className="muted-caption">Đúng hạn</span>
                      )}
                    </td>
                    <td>
                      <span
                        className={`status-badge ${
                          session.status === "ACTIVE"
                            ? session.isOverstay
                              ? "occupied"
                              : "available"
                            : "neutral"
                        }`}
                      >
                        {session.status === "ACTIVE"
                          ? session.isOverstay
                            ? "Quá giờ · Đang trong bãi"
                            : "Đang gửi"
                          : "Hoàn tất"}
                      </span>
                    </td>
                  </tr>
                ))}
                {!filteredSessions.length && (
                  <tr>
                    <td colSpan={4} className="muted-caption">
                      Chưa có phiên gửi xe.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === "reservations" && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Biển số / Bãi</th>
                  <th>Khung giờ đặt</th>
                  <th>Tiền vé</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {filteredReservations.map((res) => (
                  <tr key={res.id}>
                    <td>
                      <span className="plate-chip">
                        {res.vehicle.plateNumber}
                      </span>
                      <small className="cell-subline">{res.lot.name}</small>
                    </td>
                    <td>
                      <strong>{formatDateTime(res.startsAt)}</strong>
                      <small className="cell-subline">
                        Đến {formatDateTime(res.expiresAt)} ({res.durationHours}{" "}
                        giờ)
                      </small>
                    </td>
                    <td>
                      <strong>{formatVnd(res.totalAmount)}</strong>
                      <small className="cell-subline">
                        {res.paymentStatus === "PAID"
                          ? "Đã thanh toán"
                          : "Chưa thanh toán"}
                      </small>
                    </td>
                    <td>
                      <span
                        className={`status-badge ${
                          res.status === "CONFIRMED" ||
                          res.status === "CHECKED_IN"
                            ? "available"
                            : res.status === "PENDING"
                              ? "reserved"
                              : "neutral"
                        }`}
                      >
                        {reservationStatusLabel(res.status)}
                      </span>
                    </td>
                  </tr>
                ))}
                {!filteredReservations.length && (
                  <tr>
                    <td colSpan={4} className="muted-caption">
                      Chưa có lượt đặt chỗ.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedReceipt && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedReceipt(null)}
        >
          <div
            className="modal-card receipt-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head no-print">
              <strong>Chi tiết Biên lai điện tử</strong>
              <button
                type="button"
                className="icon-button"
                onClick={() => setSelectedReceipt(null)}
                aria-label="Đóng"
              >
                <X />
              </button>
            </div>
            <ReceiptCard payment={selectedReceipt} />
          </div>
        </div>
      )}

      {resolvingPayment && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setResolvingPayment(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <strong>
                Đối soát / Hoàn tiền giao dịch {resolvingPayment.paymentCode}
              </strong>
              <button
                type="button"
                className="icon-button"
                onClick={() => setResolvingPayment(null)}
                aria-label="Đóng"
              >
                <X />
              </button>
            </div>
            <p className="muted-caption">
              Khách hàng: <strong>{resolvingPayment.user?.fullName}</strong> ·
              Đã nhận{" "}
              <strong>{formatVnd(resolvingPayment.paidAmount)}</strong> / Yêu
              cầu {formatVnd(resolvingPayment.amount)}
            </p>
            <form
              className="inline-form"
              onSubmit={(e) => void submitResolve(e)}
            >
              <label className="select-field">
                <span>Kết quả xử lý</span>
                <select
                  value={resolveAction}
                  onChange={(e) =>
                    setResolveAction(e.target.value as "REFUNDED" | "RESOLVED")
                  }
                >
                  <option value="REFUNDED">
                    Đã chuyển khoản hoàn tiền cho khách (REFUNDED)
                  </option>
                  <option value="RESOLVED">
                    Đã đối soát xử lý xong (Tắt cảnh báo)
                  </option>
                </select>
              </label>
              <label>
                <span>Mã giao dịch hoàn tiền (tùy chọn)</span>
                <input
                  value={refundRef}
                  onChange={(e) => setRefundRef(e.target.value)}
                  placeholder="FT24012345678"
                />
              </label>
              <label>
                <span>Ghi chú đối soát</span>
                <input
                  value={resolveNote}
                  onChange={(e) => setResolveNote(e.target.value)}
                  placeholder="Đã hoàn đủ qua ngân hàng của khách"
                  required
                />
              </label>
              <div className="form-actions">
                <button
                  type="submit"
                  className="primary-button"
                  disabled={busyResolve}
                >
                  {busyResolve ? (
                    <LoaderCircle className="spin" aria-hidden />
                  ) : (
                    <CheckCircle2 aria-hidden />
                  )}
                  Xác nhận đã xử lý
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setResolvingPayment(null)}
                >
                  Hủy
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
