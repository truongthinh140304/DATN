import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarCheck2,
  Camera,
  CarFront,
  Clock3,
  LoaderCircle,
  QrCode,
  ReceiptText,
  X,
} from "lucide-react";
import { apiRequest, friendlyError, resolveAssetUrl } from "../../api";
import {
  EmptyState,
  PageTitle,
  SectionHeader,
} from "../../components/UiPrimitives";
import type { GateEvent, ParkingSession, Payment, Reservation } from "../../types";
import {
  formatCountdown,
  formatDateTime,
  formatShortDateTime,
  formatVnd,
  gateDecisionLabels,
  gateDirectionLabels,
  gateReasonLabel,
  navigate,
  reservationStatusLabel,
} from "../../utils/format";

type Section = "sessions" | "tickets" | "gate-history";

type Props = {
  reservations: Reservation[];
  sessions: ParkingSession[];
  gateEvents: GateEvent[];
  section?: Section;
  onChanged: () => Promise<void>;
};

const sectionTitles: Record<Section, { title: string; description: string }> = {
  sessions: {
    title: "Xe đang gửi & Lịch sử phiên gửi xe",
    description:
      "Theo dõi trực tiếp các xe ô tô của bạn đang đỗ trong bãi, thời gian còn lại và tạo mã QR đóng phạt quá giờ trước khi ra cổng.",
  },
  tickets: {
    title: "Vé đặt chỗ ô tô của tôi",
    description:
      "Quản lý các đơn chờ thanh toán SePay, vé đã thanh toán sẵn sàng vào bãi và lịch sử đặt chỗ trước đây.",
  },
  "gate-history": {
    title: "Lịch sử qua cổng ESP32-CAM",
    description:
      "Xem lại toàn bộ lượt nhận diện biển số, trạng thái đóng/mở barie và ảnh chụp thực tế của các xe thuộc tài khoản của bạn.",
  },
};

export function MyTicketsPage({
  reservations,
  sessions,
  gateEvents,
  section,
  onChanged,
}: Props) {
  const [busyId, setBusyId] = useState("");
  const [preparingSessionId, setPreparingSessionId] = useState("");
  const [message, setMessage] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const showSessions = !section || section === "sessions";
  const showTickets = !section || section === "tickets";
  const showGateHistory = !section || section === "gate-history";

  const activeSessions = sessions.filter((item) => item.status === "ACTIVE");
  const completedSessions = sessions.filter(
    (item) => item.status !== "ACTIVE",
  );
  const overstaySessions = activeSessions.filter(
    (s) =>
      s.isOverstay ||
      s.payments?.some(
        (p) =>
          p.type === "OVERSTAY_PENALTY" &&
          ["PENDING", "UNDERPAID"].includes(p.status),
      ),
  );
  const pendingReservations = reservations.filter(
    (item) => item.status === "PENDING",
  );
  const confirmedReservations = reservations.filter(
    (item) => item.status === "CONFIRMED",
  );
  const historyReservations = reservations.filter(
    (item) => !["PENDING", "CONFIRMED"].includes(item.status),
  );

  async function cancelReservation(id: string) {
    setBusyId(id);
    setMessage("");
    try {
      await apiRequest(`/api/reservations/${id}/cancel`, { method: "POST" });
      await onChanged();
    } catch (cause) {
      setMessage(friendlyError(cause));
    } finally {
      setBusyId("");
    }
  }

  async function prepareOverstayPayment(sessionId: string) {
    setPreparingSessionId(sessionId);
    setMessage("");
    try {
      const result = await apiRequest<{ payment: Payment }>(
        `/api/sessions/${sessionId}/prepare-overstay-payment`,
        { method: "POST" },
      );
      await onChanged();
      navigate(`/app/payment/${result.payment.id}`);
    } catch (cause) {
      setMessage(friendlyError(cause));
    } finally {
      setPreparingSessionId("");
    }
  }

  const heading = section
    ? sectionTitles[section]
    : {
        title: "Vé, Biên lai & Xe đang gửi",
        description:
          "Quản lý vé đã thanh toán SePay, xem lại biên lai điện tử, theo dõi xe trong bãi và đóng phạt quá giờ trước hoặc ngay tại cổng.",
      };

  return (
    <>
      <PageTitle title={heading.title} description={heading.description} />

      {message && (
        <p className="form-alert" role="alert">
          {message}
        </p>
      )}

      {(showSessions || showTickets) &&
        overstaySessions.map((session) => {
        const penaltyPayment = session.payments?.find(
          (p) =>
            p.type === "OVERSTAY_PENALTY" &&
            ["PENDING", "UNDERPAID"].includes(p.status),
        );
        const displayFee =
          penaltyPayment?.amount ??
          session.estimatedRemainingPenalty ??
          session.overstayFee;
        return (
          <section
            className="urgent-penalty-banner"
            key={session.id}
            role="alert"
          >
            <AlertTriangle aria-hidden />
            <div className="urgent-penalty-body">
              <strong>
                Xe {session.vehicle.plateNumber} đã quá giờ gửi (
                {session.currentOverstayMinutes ?? session.overstayMinutes} phút)!
              </strong>
              <p>
                {penaltyPayment
                  ? `Phí phạt quá giờ: ${formatVnd(penaltyPayment.amount)}. Thanh toán SePay ngay để barie cổng ra tự động mở.`
                  : `Xe của bạn đã vượt quá giờ đặt và thời gian ân hạn (tạm tính ${formatVnd(displayFee)}). Bạn có thể tạo mã QR đóng phạt trước ngay tại đây để ra cổng không bị kẹt.`}
              </p>
            </div>
            {penaltyPayment ? (
              <button
                type="button"
                className="primary-button danger-cta"
                onClick={() => navigate(`/app/payment/${penaltyPayment.id}`)}
              >
                <QrCode aria-hidden /> Đóng phạt {formatVnd(penaltyPayment.amount)}
              </button>
            ) : (
              <button
                type="button"
                className="primary-button danger-cta"
                disabled={preparingSessionId === session.id}
                onClick={() => void prepareOverstayPayment(session.id)}
              >
                {preparingSessionId === session.id ? (
                  <LoaderCircle className="spin" aria-hidden />
                ) : (
                  <QrCode aria-hidden />
                )}
                {preparingSessionId === session.id
                  ? "Đang tạo mã QR…"
                  : "Tạo QR đóng phạt trước khi ra cổng"}
              </button>
            )}
          </section>
        );
      })}

      {showTickets && pendingReservations.length > 0 && (
        <section className="content-section">
          <SectionHeader
            title={`Chờ thanh toán SePay (${pendingReservations.length})`}
            subtitle="Vé chưa thanh toán sẽ không mở được barie và tự hủy khi hết thời gian giữ chỗ."
          />
          <div className="ticket-list">
            {pendingReservations.map((res) => {
              const bookingPayment = res.payments?.find(
                (p) => p.type === "BOOKING",
              );
              const countdown = formatCountdown(res.paymentExpiresAt, nowMs);
              const isUnderpaid = bookingPayment?.status === "UNDERPAID";
              return (
                <article className="ticket-card pending" key={res.id}>
                  <div className="ticket-main">
                    <div className="ticket-top-row">
                      <span className="plate-chip">{res.vehicle.plateNumber}</span>
                      <span className="status-badge reserved">
                        {isUnderpaid
                          ? `Thiếu ${formatVnd(res.totalAmount - (bookingPayment?.paidAmount ?? 0))}`
                          : `Chờ thanh toán · ${formatVnd(res.totalAmount)}`}
                      </span>
                      {countdown && (
                        <span className="countdown-chip">
                          <Clock3 aria-hidden /> Còn {countdown}
                        </span>
                      )}
                    </div>
                    <strong>{res.lot.name}</strong>
                    <small className="muted-caption">
                      Khung giờ: {formatDateTime(res.startsAt)} →{" "}
                      {formatDateTime(res.expiresAt)} ({res.durationHours} giờ)
                    </small>
                  </div>
                  <div className="ticket-actions">
                    {bookingPayment && (
                      <button
                        type="button"
                        className="primary-button"
                        onClick={() =>
                          navigate(`/app/payment/${bookingPayment.id}`)
                        }
                      >
                        <QrCode aria-hidden />{" "}
                        {isUnderpaid ? "Chuyển bù QR" : "Thanh toán QR"}
                      </button>
                    )}
                    {!isUnderpaid && (
                      <button
                        type="button"
                        className="text-button danger"
                        disabled={busyId === res.id}
                        onClick={() => void cancelReservation(res.id)}
                      >
                        Hủy
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {(showSessions || showTickets) && (
        <div className={showSessions && showTickets ? "two-column-content" : ""}>
          {showSessions && (
            <section className="content-section">
              <SectionHeader
                title={`Xe đang đỗ trong bãi (${activeSessions.length})`}
                subtitle="Tự động mở barie khi xe ra đúng hạn."
              />
              {activeSessions.length ? (
                <div className="ticket-list">
                  {activeSessions.map((session) => {
                    const penaltyPayment = session.payments?.find(
                      (p) =>
                        p.type === "OVERSTAY_PENALTY" &&
                        ["PENDING", "UNDERPAID"].includes(p.status),
                    );
                    const remaining = session.reservation?.expiresAt
                      ? formatCountdown(session.reservation.expiresAt, nowMs)
                      : null;
                    return (
                      <article className="ticket-card active-session" key={session.id}>
                        <div className="ticket-main">
                          <div className="ticket-top-row">
                            <span className="plate-chip">
                              {session.vehicle.plateNumber}
                            </span>
                            <span
                              className={`status-badge ${session.isOverstay ? "occupied" : "available"}`}
                            >
                              {session.isOverstay
                                ? `Quá giờ ${session.currentOverstayMinutes ?? session.overstayMinutes}p`
                                : session.overstayPaidAt
                                  ? "Đã đóng phạt · Sẵn sàng ra cổng"
                                  : "Đang gửi trong bãi"}
                            </span>
                          </div>
                          <strong>{session.lot.name}</strong>
                          <small className="muted-caption">
                            Vào lúc: {formatDateTime(session.checkedInAt)}
                            {session.reservation?.expiresAt && (
                              <>
                                {" "}
                                · Hết hạn:{" "}
                                {formatDateTime(session.reservation.expiresAt)}
                                {!session.isOverstay && remaining
                                  ? ` (còn ${remaining})`
                                  : ""}
                              </>
                            )}
                          </small>
                        </div>
                        {penaltyPayment ? (
                          <div className="ticket-actions">
                            <button
                              type="button"
                              className="primary-button danger-cta"
                              onClick={() =>
                                navigate(`/app/payment/${penaltyPayment.id}`)
                              }
                            >
                              <QrCode aria-hidden /> Đóng phạt{" "}
                              {formatVnd(penaltyPayment.amount)}
                            </button>
                          </div>
                        ) : session.isOverstay ? (
                          <div className="ticket-actions">
                            <button
                              type="button"
                              className="primary-button danger-cta"
                              disabled={preparingSessionId === session.id}
                              onClick={() => void prepareOverstayPayment(session.id)}
                            >
                              <QrCode aria-hidden /> Tạo QR đóng phạt
                            </button>
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              ) : (
                <EmptyState
                  icon={CarFront}
                  title="Hiện không có xe nào trong bãi"
                  description="Khi ô tô của bạn qua barie cổng vào, phiên gửi xe sẽ tự động hiển thị tại đây."
                />
              )}
            </section>
          )}

          {showTickets && (
            <section className="content-section">
              <SectionHeader
                title={`Vé đã thanh toán & sẵn sàng vào bãi (${confirmedReservations.length})`}
                action="Đặt thêm"
                onAction={() => navigate("/app/book")}
              />
              {confirmedReservations.length ? (
                <div className="ticket-list">
                  {confirmedReservations.map((res) => {
                    const paidPayment = res.payments?.find(
                      (p) => p.type === "BOOKING" && p.status === "PAID",
                    );
                    return (
                      <article className="ticket-card confirmed" key={res.id}>
                        <div className="ticket-main">
                          <div className="ticket-top-row">
                            <span className="plate-chip">
                              {res.vehicle.plateNumber}
                            </span>
                            <span className="status-badge available">
                              Đã thanh toán · Có biên lai
                            </span>
                          </div>
                          <strong>{res.lot.name}</strong>
                          <small className="muted-caption">
                            Hiệu lực: {formatShortDateTime(res.startsAt)} →{" "}
                            {formatShortDateTime(res.expiresAt)} ·{" "}
                            {formatVnd(res.totalAmount)}
                            {paidPayment?.receiptNumber
                              ? ` · Biên lai ${paidPayment.receiptNumber}`
                              : ""}
                          </small>
                        </div>
                        <div className="ticket-actions">
                          {paidPayment && (
                            <button
                              type="button"
                              className="secondary-button"
                              onClick={() =>
                                navigate(`/app/payment/${paidPayment.id}`)
                              }
                            >
                              <ReceiptText aria-hidden /> Xem biên lai
                            </button>
                          )}
                          {new Date(res.startsAt).getTime() > nowMs && (
                            <button
                              type="button"
                              className="text-button danger"
                              disabled={busyId === res.id}
                              onClick={() => void cancelReservation(res.id)}
                            >
                              Hủy vé
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <EmptyState
                  icon={CalendarCheck2}
                  title="Chưa có vé sẵn sàng"
                  description="Vào mục Đặt chỗ ô tô, thanh toán SePay để nhận biên lai hợp lệ trước khi đến cổng."
                />
              )}
            </section>
          )}
        </div>
      )}

      {section === "sessions" && (
        <section className="content-section reservation-history-section">
          <SectionHeader
            title={`Lịch sử phiên gửi xe đã hoàn tất (${completedSessions.length})`}
            subtitle="Tổng hợp các lượt xe của bạn đã vào và rời khỏi bãi."
          />
          {completedSessions.length ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Biển số &amp; Bãi</th>
                    <th>Thời gian vào / ra</th>
                    <th>Phí phạt quá giờ</th>
                    <th>Biên lai phạt</th>
                  </tr>
                </thead>
                <tbody>
                  {completedSessions.map((session) => {
                    const paidPenalty = session.payments?.find(
                      (p) => p.type === "OVERSTAY_PENALTY" && p.status === "PAID",
                    );
                    return (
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
                            Ra: {formatDateTime(session.checkedOutAt)}
                          </small>
                        </td>
                        <td>
                          {session.overstayFee > 0 ? (
                            <strong>
                              {session.overstayMinutes} phút ·{" "}
                              {formatVnd(session.overstayFee)}
                            </strong>
                          ) : (
                            <span className="muted-caption">Đúng hạn</span>
                          )}
                        </td>
                        <td>
                          {paidPenalty ? (
                            <button
                              type="button"
                              className="secondary-button small-btn"
                              onClick={() =>
                                navigate(`/app/payment/${paidPenalty.id}`)
                              }
                            >
                              <ReceiptText aria-hidden /> Xem biên lai
                            </button>
                          ) : (
                            <span className="muted-caption">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              icon={Clock3}
              title="Chưa có phiên gửi xe hoàn tất"
              description="Sau khi xe của bạn rời khỏi bãi, lịch sử vào/ra sẽ được lưu lại tại đây."
            />
          )}
        </section>
      )}

      {showGateHistory && (
        <section className="content-section reservation-history-section">
          <SectionHeader
            title="Nhật ký quét biển số tại cổng của xe bạn"
            subtitle="Hiển thị kết quả nhận diện và ảnh chụp từ ESP32-CAM mỗi khi ô tô của bạn tới trước thanh chắn."
          />
          {gateEvents.length ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Thời gian</th>
                    <th>Ảnh chụp</th>
                    <th>Biển số</th>
                    <th>Hướng &amp; Kết quả</th>
                    <th>Chi tiết</th>
                  </tr>
                </thead>
                <tbody>
                  {(section === "gate-history"
                    ? gateEvents
                    : gateEvents.slice(0, 15)
                  ).map((ev) => {
                    const thumbUrl = resolveAssetUrl(ev.imageUrl);
                    return (
                      <tr key={ev.id}>
                        <td>
                          <strong>{formatDateTime(ev.occurredAt)}</strong>
                          <small className="cell-subline">
                            {ev.lot?.name ?? ev.gateId}
                          </small>
                        </td>
                        <td>
                          {thumbUrl ? (
                            <button
                              type="button"
                              className="thumb-button"
                              onClick={() => setPreviewUrl(thumbUrl)}
                              title="Bấm để xem ảnh chụp ESP32-CAM"
                            >
                              <img
                                src={thumbUrl}
                                alt={`Ảnh qua cổng ${ev.plateNormalized ?? ""}`}
                              />
                            </button>
                          ) : (
                            <span className="muted-caption">—</span>
                          )}
                        </td>
                        <td>
                          <span className="plate-chip">
                            {ev.plateNormalized || ev.plateRaw || "—"}
                          </span>
                        </td>
                        <td>
                          <span
                            className={`status-badge ${
                              ev.decision === "ALLOW"
                                ? "available"
                                : ev.decision === "DENY"
                                  ? "occupied"
                                  : "neutral"
                            }`}
                          >
                            {gateDecisionLabels[ev.decision]}
                          </span>
                          <small className="cell-subline">
                            {gateDirectionLabels[ev.direction]} ·{" "}
                            {ev.barrierAction === "OPEN" ? "Mở barie" : "Đóng barie"}
                          </small>
                        </td>
                        <td>
                          <span>{gateReasonLabel(ev.reason)}</span>
                          {ev.paymentId &&
                            ev.reason === "overstay_payment_required" && (
                              <div>
                                <button
                                  type="button"
                                  className="text-button"
                                  onClick={() =>
                                    navigate(`/app/payment/${ev.paymentId}`)
                                  }
                                >
                                  Mở QR đóng phạt →
                                </button>
                              </div>
                            )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              icon={Camera}
              title="Chưa có lượt quét tại cổng"
              description="Lịch sử nhận diện biển số của xe bạn sẽ tự động hiện tại đây khi xe đi qua cổng."
            />
          )}
        </section>
      )}

      {showTickets && (
        <section className="content-section reservation-history-section">
          <SectionHeader title="Lịch sử đặt chỗ &amp; Biên lai trước đây" />
          {historyReservations.length ? (
            <div className="ticket-list">
              {historyReservations.map((res) => {
                const paidBooking = res.payments?.find(
                  (p) => p.type === "BOOKING" && p.status === "PAID",
                );
                const paidPenalty = res.session?.payments?.find(
                  (p) => p.type === "OVERSTAY_PENALTY" && p.status === "PAID",
                );
                return (
                  <article className="ticket-card history" key={res.id}>
                    <div className="ticket-main">
                      <div className="ticket-top-row">
                        <span className="plate-chip">
                          {res.vehicle.plateNumber}
                        </span>
                        <span className="status-badge neutral">
                          {reservationStatusLabel(res.status)}
                        </span>
                        <span className="muted-caption">
                          {formatVnd(res.totalAmount)}
                        </span>
                      </div>
                      <strong>{res.lot.name}</strong>
                      <small className="muted-caption">
                        {formatDateTime(res.startsAt)} →{" "}
                        {formatDateTime(res.expiresAt)}
                      </small>
                    </div>
                    <div className="ticket-actions">
                      {paidBooking && (
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() =>
                            navigate(`/app/payment/${paidBooking.id}`)
                          }
                        >
                          <ReceiptText aria-hidden /> Biên lai vé
                        </button>
                      )}
                      {paidPenalty && (
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() =>
                            navigate(`/app/payment/${paidPenalty.id}`)
                          }
                        >
                          <ReceiptText aria-hidden /> Biên lai phạt
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon={ReceiptText}
              title="Chưa có lịch sử cũ"
              description="Các vé đã hoàn tất, đã hủy hoặc hết hạn sẽ được lưu tại đây cùng biên lai điện tử."
            />
          )}
        </section>
      )}

      {previewUrl && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewUrl(null)}
        >
          <div
            className="modal-card image-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <strong>Ảnh chụp xe bạn tại cổng ESP32-CAM</strong>
              <button
                type="button"
                className="icon-button"
                onClick={() => setPreviewUrl(null)}
                aria-label="Đóng"
              >
                <X />
              </button>
            </div>
            <img src={previewUrl} alt="Ảnh chụp ESP32-CAM" />
          </div>
        </div>
      )}
    </>
  );
}
