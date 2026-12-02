import {
  AlertTriangle,
  ArrowRight,
  CalendarCheck2,
  Camera,
  CarFront,
  CheckCircle2,
  QrCode,
  ReceiptText,
  Ticket,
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
  Reservation,
  Vehicle,
} from "../../types";
import { formatDateTime, formatVnd, navigate } from "../../utils/format";

type Props = {
  lots: ParkingLot[];
  vehicles: Vehicle[];
  reservations: Reservation[];
  sessions: ParkingSession[];
  payments: Payment[];
};

export function UserOverviewPage({
  lots,
  vehicles,
  reservations,
  sessions,
  payments,
}: Props) {
  const activeLots = lots.filter((l) => l.isActive);
  const totalAvailable = activeLots.reduce(
    (sum, l) => sum + l.availableSlots,
    0,
  );
  const totalCapacity = activeLots.reduce((sum, l) => sum + l.capacity, 0);
  const activeSessions = sessions.filter((s) => s.status === "ACTIVE");
  const overstaySessions = activeSessions.filter((s) => s.isOverstay);
  const confirmedTickets = reservations.filter((r) => r.status === "CONFIRMED");
  const pendingTickets = reservations.filter((r) => r.status === "PENDING");
  const paidReceipts = payments.filter((p) => p.status === "PAID");

  return (
    <>
      <PageTitle
        title="Tổng quan gửi xe thông minh"
        description="Xem nhanh chỗ trống hiện tại, giá gửi theo giờ, tình trạng xe đang đỗ và các vé sẵn sàng qua cổng ESP32-CAM."
      />

      {overstaySessions.length > 0 && (
        <section className="urgent-penalty-banner" role="alert">
          <AlertTriangle aria-hidden />
          <div className="urgent-penalty-body">
            <strong>
              Bạn có {overstaySessions.length} xe đang quá giờ gửi trong bãi!
            </strong>
            <p>
              Hãy mở mục Xe đang gửi để tạo mã QR SePay đóng phạt trước khi ra
              cổng hoặc thanh toán ngay khi barie báo chặn.
            </p>
          </div>
          <button
            type="button"
            className="primary-button danger-cta"
            onClick={() => navigate("/app/sessions")}
          >
            <QrCode aria-hidden /> Xử lý đóng phạt ngay
          </button>
        </section>
      )}

      {pendingTickets.length > 0 && (
        <section className="content-section alert-overview-section">
          <SectionHeader
            title={`Bạn có ${pendingTickets.length} đơn đặt chỗ đang chờ chuyển khoản SePay`}
            action="Mở danh sách vé"
            onAction={() => navigate("/app/tickets")}
          />
          <div className="ticket-list">
            {pendingTickets.slice(0, 3).map((res) => {
              const pay = res.payments?.find((p) => p.type === "BOOKING");
              return (
                <div className="ticket-card pending" key={res.id}>
                  <div className="ticket-main">
                    <div className="ticket-top-row">
                      <span className="plate-chip">
                        {res.vehicle.plateNumber}
                      </span>
                      <span className="status-badge reserved">
                        Chờ thanh toán · {formatVnd(res.totalAmount)}
                      </span>
                    </div>
                    <small className="muted-caption">
                      {res.lot.name} · {formatDateTime(res.startsAt)} →{" "}
                      {formatDateTime(res.expiresAt)}
                    </small>
                  </div>
                  {pay && (
                    <button
                      type="button"
                      className="primary-button small-btn"
                      onClick={() => navigate(`/app/payment/${pay.id}`)}
                    >
                      <QrCode aria-hidden /> Thanh toán QR
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="stats-grid" aria-label="Tóm tắt tài khoản">
        <StatCard
          label="Chỗ trống ngay lúc này"
          value={`${totalAvailable}/${totalCapacity}`}
          sublabel={`${activeLots.length} bãi xe đang mở`}
          icon={CheckCircle2}
          tone="available"
        />
        <StatCard
          label="Xe của bạn đang gửi"
          value={activeSessions.length}
          sublabel={
            overstaySessions.length > 0
              ? `${overstaySessions.length} xe đang quá giờ`
              : `${vehicles.filter((v) => v.isActive).length} ô tô đã lưu`
          }
          icon={CarFront}
          tone={overstaySessions.length > 0 ? "occupied" : "neutral"}
        />
        <StatCard
          label="Vé sẵn sàng vào cổng"
          value={confirmedTickets.length}
          sublabel={
            pendingTickets.length > 0
              ? `${pendingTickets.length} vé chờ chuyển khoản`
              : "Đã có biên lai hợp lệ"
          }
          icon={Ticket}
          tone="reserved"
        />
        <StatCard
          label="Biên lai SePay đã lưu"
          value={paidReceipts.length}
          sublabel="Có thể xem & in PDF bất kỳ lúc nào"
          icon={ReceiptText}
          tone="available"
        />
      </section>

      <div className="overview-grid">
        <section className="content-section">
          <SectionHeader
            title="Tình trạng bãi đỗ &amp; Bảng giá ô tô"
            action="Đặt chỗ ngay"
            onAction={() => navigate("/app/book")}
          />
          {activeLots.length ? (
            <div className="lot-capacity-grid">
              {activeLots.map((lot) => {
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
                        className={`status-badge ${full ? "occupied" : "available"}`}
                      >
                        {full
                          ? "Hết chỗ lúc này"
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
                        Giá gửi: <strong>{formatVnd(lot.hourlyRate)}/giờ</strong>{" "}
                        · Phạt quá giờ:{" "}
                        <strong>{formatVnd(lot.overstayRatePerHour)}/giờ</strong>
                      </small>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => navigate("/app/book")}
                      >
                        Đặt chỗ <ArrowRight className="inline-icon" aria-hidden />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon={Warehouse}
              title="Hiện chưa có bãi xe mở cửa"
              description="Vui lòng quay lại sau hoặc liên hệ ban quản lý bãi xe."
            />
          )}
        </section>

        <section className="content-section">
          <SectionHeader
            title="Quy trình qua cổng tự động IoT"
            subtitle="Hoàn toàn không dùng vé giấy, tự động nhận diện biển số qua ESP32-CAM."
          />
          <ol className="user-guide-steps">
            <li>
              <CalendarCheck2 aria-hidden />
              <div>
                <strong>1. Đặt chỗ &amp; chọn khung giờ</strong>
                <p>
                  Chọn bãi xe, biển số ô tô và số giờ gửi. Hệ thống giữ chỗ tự
                  động trong thời gian chờ thanh toán.
                </p>
              </div>
            </li>
            <li>
              <QrCode aria-hidden />
              <div>
                <strong>2. Thanh toán VietQR SePay &amp; nhận biên lai</strong>
                <p>
                  Quét mã QR chuyển khoản đúng số tiền &amp; nội dung. Biên lai
                  điện tử được cấp tức thì khi ngân hàng báo về.
                </p>
              </div>
            </li>
            <li>
              <Camera aria-hidden />
              <div>
                <strong>3. Đến trước cổng ESP32-CAM tự mở barie</strong>
                <p>
                  Camera chụp biển số và đối chiếu với vé đã thanh toán. Biển số
                  hợp lệ sẽ tự động nâng thanh chắn cho xe vào.
                </p>
              </div>
            </li>
            <li>
              <ReceiptText aria-hidden />
              <div>
                <strong>4. Ra bãi đúng hạn hoặc đóng phạt QR</strong>
                <p>
                  Xe ra trong hạn (kèm phút ân hạn) được mở cổng miễn phí. Nếu
                  trễ giờ, thanh toán QR phạt để barie tự động mở ngay.
                </p>
              </div>
            </li>
          </ol>
        </section>
      </div>
    </>
  );
}
