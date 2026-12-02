import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowRight,
  CalendarClock,
  CarFront,
  CheckCircle2,
  LoaderCircle,
  MapPin,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { apiRequest, friendlyError } from "../../api";
import { PageTitle, Select } from "../../components/UiPrimitives";
import type {
  LotAvailability,
  ParkingLot,
  Payment,
  Reservation,
  Vehicle,
} from "../../types";
import {
  formatDateTime,
  formatVnd,
  navigate,
  normalizePlateInput,
  plausibleVietnamesePlate,
} from "../../utils/format";

type Props = {
  lots: ParkingLot[];
  vehicles: Vehicle[];
  onChanged: () => Promise<void>;
};

function toLocalDateTimeInput(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function BookingPage({ lots, vehicles, onChanged }: Props) {
  const activeLots = useMemo(() => lots.filter((lot) => lot.isActive), [lots]);
  const activeCars = useMemo(
    () => vehicles.filter((v) => v.isActive && v.type === "CAR"),
    [vehicles],
  );

  const [lotId, setLotId] = useState(activeLots[0]?.id ?? "");
  const [plateMode, setPlateMode] = useState<"saved" | "new">(
    activeCars.length > 0 ? "saved" : "new",
  );
  const [vehicleId, setVehicleId] = useState(activeCars[0]?.id ?? "");
  const [newPlate, setNewPlate] = useState("");
  const [brand, setBrand] = useState("");
  const [color, setColor] = useState("");
  const [timeMode, setTimeMode] = useState<"now" | "scheduled">("now");
  const [scheduledStart, setScheduledStart] = useState(() =>
    toLocalDateTimeInput(new Date(Date.now() + 60 * 60 * 1000)),
  );
  const [durationHours, setDurationHours] = useState("2");
  const [availability, setAvailability] = useState<LotAvailability | null>(null);
  const [checkingSlot, setCheckingSlot] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const effectiveLotId = activeLots.some((l) => l.id === lotId)
    ? lotId
    : (activeLots[0]?.id ?? "");
  const selectedLot = activeLots.find((l) => l.id === effectiveLotId) ?? null;
  const effectivePlateMode = activeCars.length === 0 ? "new" : plateMode;
  const effectiveVehicleId = activeCars.some((v) => v.id === vehicleId)
    ? vehicleId
    : (activeCars[0]?.id ?? "");

  useEffect(() => {
    if (!effectiveLotId) {
      setAvailability(null);
      return;
    }
    let cancelled = false;
    async function checkAvailability() {
      setCheckingSlot(true);
      try {
        const params = new URLSearchParams({
          durationHours,
        });
        if (timeMode === "scheduled" && scheduledStart) {
          const parsed = new Date(scheduledStart);
          if (!Number.isNaN(parsed.getTime())) {
            params.set("startsAt", parsed.toISOString());
          }
        }
        const data = await apiRequest<LotAvailability>(
          `/api/parking/lots/${effectiveLotId}/availability?${params.toString()}`,
        );
        if (!cancelled) {
          setAvailability(data);
        }
      } catch {
        if (!cancelled) setAvailability(null);
      } finally {
        if (!cancelled) setCheckingSlot(false);
      }
    }
    void checkAvailability();
    return () => {
      cancelled = true;
    };
  }, [effectiveLotId, durationHours, timeMode, scheduledStart]);

  async function resolveCarId(): Promise<{ id: string; created: boolean }> {
    if (effectivePlateMode === "saved") {
      if (!effectiveVehicleId) {
        throw new Error("Vui lòng chọn biển số ô tô hoặc nhập biển số mới.");
      }
      return { id: effectiveVehicleId, created: false };
    }

    const cleanedPlate = newPlate.trim().toUpperCase();
    const normalized = normalizePlateInput(cleanedPlate);
    if (!plausibleVietnamesePlate(normalized)) {
      throw new Error(
        "Biển số ô tô chưa đúng chuẩn Việt Nam (ví dụ: 30A-12345 hoặc 51H-678.90).",
      );
    }

    const existing = vehicles.find(
      (item) => normalizePlateInput(item.plateNumber) === normalized,
    );
    if (existing) {
      if (!existing.isActive || existing.type !== "CAR") {
        await apiRequest(`/api/vehicles/${existing.id}`, {
          method: "PATCH",
          body: JSON.stringify({ isActive: true, type: "CAR" }),
        });
        return { id: existing.id, created: true };
      }
      return { id: existing.id, created: false };
    }

    const created = await apiRequest<{ vehicle: Vehicle }>("/api/vehicles", {
      method: "POST",
      body: JSON.stringify({
        plateNumber: cleanedPlate,
        type: "CAR",
        brand: brand.trim() || undefined,
        color: color.trim() || undefined,
      }),
    });
    return { id: created.vehicle.id, created: true };
  }

  async function submitBooking(event: FormEvent) {
    event.preventDefault();
    if (!effectiveLotId) {
      setError("Hiện chưa có bãi xe đang hoạt động.");
      return;
    }

    let startsAtIso: string | undefined;
    if (timeMode === "scheduled") {
      const parsed = new Date(scheduledStart);
      if (Number.isNaN(parsed.getTime())) {
        setError("Vui lòng chọn ngày và giờ bắt đầu hợp lệ.");
        return;
      }
      startsAtIso = parsed.toISOString();
    }

    setBusy(true);
    setError("");
    let createdCar = false;
    try {
      const car = await resolveCarId();
      createdCar = car.created;
      const result = await apiRequest<{
        reservation: Reservation;
        payment: Payment;
      }>("/api/reservations", {
        method: "POST",
        body: JSON.stringify({
          vehicleId: car.id,
          lotId: effectiveLotId,
          startsAt: startsAtIso,
          durationHours: Number(durationHours),
          isImmediate: timeMode === "now",
        }),
      });
      await onChanged();
      navigate(`/app/payment/${result.payment.id}`);
    } catch (cause) {
      if (createdCar) await onChanged();
      setError(
        cause instanceof Error && !("status" in cause)
          ? cause.message
          : friendlyError(cause),
      );
    } finally {
      setBusy(false);
    }
  }

  const estimatedTotal =
    availability?.totalAmount ??
    (selectedLot ? selectedLot.hourlyRate * Number(durationHours) : 0);

  return (
    <>
      <PageTitle
        title="Đặt chỗ đỗ ô tô"
        description="Chọn bãi xe, biển số ô tô và khung giờ đỗ. Sau khi thanh toán SePay thành công và nhận biên lai điện tử, ESP32-CAM tại cổng sẽ tự động quét biển số mở barie."
      />

      <div className="booking-steps-strip" aria-label="Quy trình 3 bước">
        <div className="step-pill active">
          <span>1</span> Chọn bãi, biển số &amp; giờ
        </div>
        <div className="step-pill">
          <span>2</span> Thanh toán VietQR SePay
        </div>
        <div className="step-pill">
          <span>3</span> Nhận biên lai &amp; qua barie
        </div>
      </div>

      <div className="booking-layout">
        <section className="content-section">
          <h2>Thông tin đăng ký giữ chỗ</h2>
          <form className="inline-form" onSubmit={(e) => void submitBooking(e)}>
            <Select
              label="1. Chọn bãi đỗ ô tô"
              value={effectiveLotId}
              onChange={setLotId}
              options={activeLots.map((lot) => ({
                value: lot.id,
                label: `${lot.name} · ${formatVnd(lot.hourlyRate)}/giờ (trống ngay: ${lot.availableSlots}/${lot.capacity})`,
              }))}
              allLabel="Chọn bãi xe"
            />

            <div className="booking-group">
              <span className="booking-group-label">
                2. Biển số ô tô (chỉ nhận xe ô tô)
              </span>
              {activeCars.length > 0 && (
                <div
                  className="segmented-control"
                  role="tablist"
                  aria-label="Cách chọn biển số ô tô"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectivePlateMode === "saved"}
                    className={effectivePlateMode === "saved" ? "active" : ""}
                    onClick={() => setPlateMode("saved")}
                  >
                    Chọn ô tô đã lưu ({activeCars.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectivePlateMode === "new"}
                    className={effectivePlateMode === "new" ? "active" : ""}
                    onClick={() => setPlateMode("new")}
                  >
                    Nhập biển số mới
                  </button>
                </div>
              )}

              {effectivePlateMode === "saved" ? (
                <Select
                  label="Ô tô đã lưu"
                  value={effectiveVehicleId}
                  onChange={setVehicleId}
                  options={activeCars.map((car) => ({
                    value: car.id,
                    label: `${car.plateNumber}${car.brand ? ` · ${car.brand}` : ""}${car.color ? ` (${car.color})` : ""}`,
                  }))}
                  allLabel="Chọn ô tô"
                />
              ) : (
                <>
                  <label>
                    <span>Biển số ô tô</span>
                    <input
                      value={newPlate}
                      onChange={(e) =>
                        setNewPlate(e.target.value.toUpperCase())
                      }
                      placeholder="30A-12345"
                      required
                    />
                  </label>
                  <div className="form-split">
                    <label>
                      <span>Hãng xe (tùy chọn)</span>
                      <input
                        value={brand}
                        onChange={(e) => setBrand(e.target.value)}
                        placeholder="Toyota, VinFast…"
                      />
                    </label>
                    <label>
                      <span>Màu sắc (tùy chọn)</span>
                      <input
                        value={color}
                        onChange={(e) => setColor(e.target.value)}
                        placeholder="Trắng, Đen…"
                      />
                    </label>
                  </div>
                </>
              )}
            </div>

            <div className="booking-group">
              <span className="booking-group-label">
                3. Thời gian vào bãi &amp; thời lượng thuê
              </span>
              <div
                className="segmented-control"
                role="tablist"
                aria-label="Thời điểm bắt đầu"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={timeMode === "now"}
                  className={timeMode === "now" ? "active" : ""}
                  onClick={() => setTimeMode("now")}
                >
                  Vào ngay bây giờ
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={timeMode === "scheduled"}
                  className={timeMode === "scheduled" ? "active" : ""}
                  onClick={() => setTimeMode("scheduled")}
                >
                  Đặt lịch giờ tới
                </button>
              </div>

              <div className="form-split">
                {timeMode === "scheduled" && (
                  <label>
                    <span>Ngày &amp; giờ bắt đầu</span>
                    <input
                      type="datetime-local"
                      value={scheduledStart}
                      min={toLocalDateTimeInput(new Date())}
                      onChange={(e) => setScheduledStart(e.target.value)}
                      required
                    />
                  </label>
                )}
                <Select
                  label="Số giờ gửi xe"
                  value={durationHours}
                  onChange={setDurationHours}
                  hideEmpty
                  allLabel=""
                  options={[
                    { value: "1", label: "1 giờ" },
                    { value: "2", label: "2 giờ" },
                    { value: "3", label: "3 giờ" },
                    { value: "4", label: "4 giờ" },
                    { value: "6", label: "6 giờ" },
                    { value: "8", label: "8 giờ" },
                    { value: "12", label: "12 giờ" },
                    { value: "24", label: "24 giờ (1 ngày)" },
                  ]}
                />
              </div>
            </div>

            {error && (
              <p className="form-alert" role="alert">
                {error}
              </p>
            )}

            <button
              className="primary-button"
              type="submit"
              disabled={
                busy ||
                !effectiveLotId ||
                (availability !== null && !availability.isAvailable)
              }
            >
              {busy ? (
                <LoaderCircle className="spin" aria-hidden />
              ) : (
                <Wallet aria-hidden />
              )}
              {busy
                ? "Đang tạo đơn thanh toán…"
                : `Đặt chỗ & Thanh toán ${formatVnd(estimatedTotal)}`}
              {!busy && <ArrowRight aria-hidden />}
            </button>
          </form>
        </section>

        <aside className="content-section summary-panel">
          <h2>Tóm tắt &amp; Kiểm tra chỗ trống</h2>
          {selectedLot ? (
            <div className="summary-stack">
              <div className="summary-lot-head">
                <MapPin aria-hidden />
                <div>
                  <strong>{selectedLot.name}</strong>
                  <small className="muted-caption">{selectedLot.address}</small>
                </div>
              </div>

              <div
                className={`availability-box ${
                  checkingSlot
                    ? "loading"
                    : availability?.isAvailable
                      ? "available"
                      : "full"
                }`}
              >
                {checkingSlot ? (
                  <>
                    <LoaderCircle className="spin" aria-hidden />
                    <span>Đang kiểm tra chỗ trống theo khung giờ…</span>
                  </>
                ) : availability ? (
                  <>
                    <CheckCircle2 aria-hidden />
                    <div>
                      <strong>
                        {availability.isAvailable
                          ? `Còn ${availability.availableSlots}/${availability.capacity} chỗ trống`
                          : "Hết chỗ trong khung giờ này"}
                      </strong>
                      <small>
                        {formatDateTime(availability.startsAt)} →{" "}
                        {formatDateTime(availability.expiresAt)}
                      </small>
                    </div>
                  </>
                ) : (
                  <span>Chọn khung giờ để xem sức chứa khả dụng.</span>
                )}
              </div>

              <div className="price-breakdown">
                <div>
                  <span>Loại xe áp dụng</span>
                  <strong>
                    <CarFront className="inline-icon" aria-hidden /> Ô tô
                  </strong>
                </div>
                <div>
                  <span>Đơn giá theo giờ</span>
                  <strong>{formatVnd(selectedLot.hourlyRate)} / giờ</strong>
                </div>
                <div>
                  <span>Thời lượng</span>
                  <strong>{durationHours} giờ</strong>
                </div>
                <div className="price-total-row">
                  <span>Tổng tiền thanh toán</span>
                  <strong>{formatVnd(estimatedTotal)}</strong>
                </div>
              </div>

              <div className="policy-list">
                <div>
                  <CalendarClock aria-hidden />
                  <span>
                    Giữ chỗ tạm <strong>{selectedLot.paymentHoldMinutes} phút</strong>{" "}
                    để thanh toán SePay. Với chế độ <strong>Vào ngay</strong>,
                    giờ đỗ sẽ tự động tính từ thời điểm SePay xác nhận tiền vào
                    để bạn không bị thiệt thời gian quét QR.
                  </span>
                </div>
                <div>
                  <ShieldCheck aria-hidden />
                  <span>
                    Cho vào sớm tối đa{" "}
                    <strong>{selectedLot.earlyCheckInMinutes} phút</strong>. Lúc
                    ra được ân hạn{" "}
                    <strong>{selectedLot.gracePeriodMinutes} phút</strong>; trễ
                    hơn barie sẽ chặn để thanh toán phụ phí{" "}
                    <strong>
                      {formatVnd(selectedLot.overstayRatePerHour)}/giờ
                    </strong>{" "}
                    qua SePay trước khi mở cổng.
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <p className="muted-caption">
              Hiện chưa có bãi xe nào hoạt động. Vui lòng liên hệ quản trị viên.
            </p>
          )}
        </aside>
      </div>
    </>
  );
}
