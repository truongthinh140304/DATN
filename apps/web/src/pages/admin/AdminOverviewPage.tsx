import {
  AlertTriangle,
  Camera,
  CarFront,
  CheckCircle2,
  Coins,
  ReceiptText,
  Warehouse,
} from "lucide-react";
import {
  EmptyState,
  PageTitle,
  SectionHeader,
  StatCard,
} from "../../components/UiPrimitives";
import type {
  ParkingLot,
  ParkingSession,
  Payment,
  RevenueSummary,
} from "../../types";
import {
  formatDateTime,
  formatVnd,
  navigate,
  paymentTransactionStatusLabel,
} from "../../utils/format";

type Props = {
  lots: ParkingLot[];
  sessions: ParkingSession[];
  payments: Payment[];
  revenue: RevenueSummary | null;
};

export function AdminOverviewPage({
  lots,
  sessions,
  payments,
  revenue,
}: Props) {
  const activeLots = lots.filter((l) => l.isActive);
  const totalCapacity = activeLots.reduce((sum, l) => sum + l.capacity, 0);
  const totalAvailable = activeLots.reduce((sum, l) => sum + l.availableSlots, 0);
  const activeSessions = sessions.filter((s) => s.status === "ACTIVE");
  const overstaySessions = activeSessions.filter((s) => s.isOverstay);
  const alertPayments = payments.filter(
    (p) =>
      ["UNDERPAID", "PAID_LATE_REFUND_REQUIRED"].includes(p.status) &&
      !p.resolvedAt,
  );

  return (
    <>
      <PageTitle
        title="Tổng quan vận hành bãi đỗ"
        description="Theo dõi sức chứa thời gian thực, xe đang gửi, doanh thu SePay (vé & phạt quá giờ) và các cảnh báo cần xử lý."
      />

      <section className="stats-grid" aria-label="Thống kê vận hành">
        <StatCard
          label="Chỗ trống ngay lúc này"
          value={`${totalAvailable}/${totalCapacity}`}
          icon={CheckCircle2}
          tone="available"
        />
        <StatCard
          label="Ô tô đang gửi trong bãi"
          value={activeSessions.length}
          sublabel={
            overstaySessions.length > 0
              ? `${overstaySessions.length} xe đang quá giờ`
              : "Tất cả đúng hạn"
          }
          icon={CarFront}
          tone={overstaySessions.length > 0 ? "occupied" : "neutral"}
        />
        <StatCard
          label="Doanh thu hôm nay"
          value={formatVnd(revenue?.todayRevenue ?? 0)}
          sublabel={`${revenue?.paidCount ?? 0} biên lai đã thu`}
          icon={Coins}
          tone="available"
        />
        <StatCard
          label="Tổng doanh thu SePay"
          value={formatVnd(revenue?.totalRevenue ?? 0)}
          sublabel={`Vé: ${formatVnd(revenue?.bookingRevenue ?? 0)} · Phạt: ${formatVnd(revenue?.penaltyRevenue ?? 0)}`}
          icon={ReceiptText}
          tone="reserved"
        />
      </section>

      {(overstaySessions.length > 0 || alertPayments.length > 0) && (
        <section className="content-section alert-overview-section">
          <SectionHeader
            title="Cảnh báo cần chú ý"
            action="Xem biên lai & xử lý"
            onAction={() => navigate("/admin/payments")}
          />
          <div className="ticket-list">
            {overstaySessions.map((session) => (
              <div className="ticket-card pending" key={session.id}>
                <div className="ticket-main">
                  <div className="ticket-top-row">
                    <AlertTriangle className="inline-icon danger-icon" aria-hidden />
                    <span className="plate-chip">
                      {session.vehicle.plateNumber}
                    </span>
                    <span className="status-badge occupied">
                      Quá giờ {session.currentOverstayMinutes ?? session.overstayMinutes} phút
                    </span>
                  </div>
                  <small className="muted-caption">
                    {session.lot.name} · Hết hạn:{" "}
                    {formatDateTime(session.reservation?.expiresAt)} · Phí phạt
                    hiện tại: {formatVnd(session.overstayFee)}
                  </small>
                </div>
              </div>
            ))}
            {alertPayments.map((pay) => (
              <div className="ticket-card pending" key={pay.id}>
                <div className="ticket-main">
                  <div className="ticket-top-row">
                    <AlertTriangle className="inline-icon danger-icon" aria-hidden />
                    <code>{pay.paymentCode}</code>
                    <span className="status-badge occupied">
                      {paymentTransactionStatusLabel(pay.status)}
                    </span>
                  </div>
                  <small className="muted-caption">
                    Nhận {formatVnd(pay.paidAmount)} / Yêu cầu{" "}
                    {formatVnd(pay.amount)} · {pay.user?.fullName} (
                    {pay.user?.email})
                  </small>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="overview-grid">
        <section className="content-section">
          <SectionHeader
            title="Bãi xe &amp; Bảng giá theo giờ"
            action="Cấu hình giá & sức chứa"
            onAction={() => navigate("/admin/lots")}
          />
          {lots.length ? (
            <div className="lot-capacity-grid">
              {lots.map((lot) => {
                const ratio =
                  lot.capacity > 0
                    ? Math.min(
                        100,
                        Math.round((lot.usedSlots / lot.capacity) * 100),
                      )
                    : 0;
                const full = lot.availableSlots <= 0;
                return (
                  <article className="lot-capacity-card" key={lot.id}>
                    <div className="gate-card-head">
                      <strong>{lot.name}</strong>
                      <span
                        className={`status-badge ${
                          !lot.isActive
                            ? "inactive"
                            : full
                              ? "occupied"
                              : "available"
                        }`}
                      >
                        {!lot.isActive
                          ? "Ngừng hoạt động"
                          : full
                            ? "Đầy chỗ hiện tại"
                            : `Còn ${lot.availableSlots}/${lot.capacity} chỗ`}
                      </span>
                    </div>
                    <small className="muted-caption">{lot.address}</small>
                    <div className="lot-progress-track">
                      <div
                        className="lot-progress-fill"
                        style={{ width: `${ratio}%` }}
                      />
                    </div>
                    <div className="lot-card-footer">
                      <small>
                        Đang gửi: {lot.activeSessions} · Sắp tới:{" "}
                        {lot.totalUpcomingReservations ?? lot.activeReservations}
                      </small>
                      <small>
                        Giá: <strong>{formatVnd(lot.hourlyRate)}/h</strong> ·
                        Phạt: <strong>{formatVnd(lot.overstayRatePerHour)}/h</strong>
                      </small>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon={Warehouse}
              title="Chưa có bãi xe"
              description="Vào mục Cấu hình để tạo bãi xe và thiết lập đơn giá theo giờ."
            />
          )}
        </section>

        <section className="content-section">
          <SectionHeader
            title="Biên lai SePay gần nhất"
            action="Mở Giám sát cổng"
            onAction={() => navigate("/admin/gate")}
          />
          {payments.filter((p) => p.status === "PAID").length ? (
            <div className="ticket-list">
              {payments
                .filter((p) => p.status === "PAID")
                .slice(0, 6)
                .map((pay) => (
                  <div className="ticket-card compact-row" key={pay.id}>
                    <div className="ticket-main">
                      <div className="ticket-top-row">
                        <span className="plate-chip">
                          {pay.reservation?.vehicle.plateNumber ??
                            pay.session?.vehicle.plateNumber ??
                            "—"}
                        </span>
                        <span className="status-badge available">
                          {formatVnd(pay.paidAmount ?? pay.amount)}
                        </span>
                      </div>
                      <small className="muted-caption">
                        {pay.receiptNumber ?? pay.paymentCode} ·{" "}
                        {pay.type === "OVERSTAY_PENALTY"
                          ? "Phạt quá giờ"
                          : "Đặt chỗ"}{" "}
                        · {formatDateTime(pay.paidAt)}
                      </small>
                    </div>
                  </div>
                ))}
            </div>
          ) : (
            <EmptyState
              icon={Camera}
              title="Chưa có giao dịch đã thanh toán"
              description="Khi khách hoàn tất chuyển khoản SePay, biên lai sẽ tự động hiển thị tại đây."
            />
          )}
        </section>
      </div>
    </>
  );
}
