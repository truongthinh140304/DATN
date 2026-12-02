import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Image as ImageIcon, ShieldAlert, X } from "lucide-react";
import { apiRequest, friendlyError, resolveAssetUrl } from "../../api";
import { PageTitle } from "../../components/UiPrimitives";
import { RealtimeStatus, useRealtimeRefresh } from "../../realtime";
import type {
  GateEvent,
  GateStatusResponse,
  ListResponse,
  ParkingLot,
} from "../../types";
import {
  formatDateTime,
  gateDecisionLabels,
  gateDirectionLabels,
  gateReasonLabel,
} from "../../utils/format";

type Props = {
  lots: ParkingLot[];
  onDataChanged: () => Promise<void>;
};

function formatConfidence(value?: number | null) {
  if (value === null || value === undefined) return "—";
  return `${Math.round(value * 100)}%`;
}

export function GateMonitorPage({ lots, onDataChanged }: Props) {
  const [status, setStatus] = useState<GateStatusResponse | null>(null);
  const [events, setEvents] = useState<GateEvent[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [decisionFilter, setDecisionFilter] = useState<"" | "ALLOW" | "DENY">(
    "",
  );
  const [gateId, setGateId] = useState("main-gate-01");
  const [lotId, setLotId] = useState(lots[0]?.id ?? "");
  const [reason, setReason] = useState("Mở barie khẩn cấp / kiểm tra");
  const [loading, setLoading] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!lotId && lots.length > 0) setLotId(lots[0].id);
  }, [lotId, lots]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const decisionQuery = decisionFilter
        ? `&decision=${encodeURIComponent(decisionFilter)}`
        : "";
      const [statusData, eventsData] = await Promise.all([
        apiRequest<GateStatusResponse>("/api/gate/status"),
        apiRequest<ListResponse<GateEvent>>(
          `/api/gate/events?page=${page}&pageSize=15${decisionQuery}`,
        ),
      ]);
      setStatus(statusData);
      setEvents(eventsData.items);
      setTotal(eventsData.total);
      if (
        statusData.gates.length > 0 &&
        !statusData.gates.some((g) => g.gateId === gateId)
      ) {
        setGateId(statusData.gates[0].gateId);
      }
      setError("");
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      setLoading(false);
    }
  }, [page, decisionFilter, gateId]);

  useEffect(() => {
    void load();
  }, [load]);

  const refreshQuietly = useCallback(() => {
    void load();
  }, [load]);

  useRealtimeRefresh("gate", refreshQuietly);

  async function manualOpen(event: FormEvent) {
    event.preventDefault();
    setOpening(true);
    setError("");
    setFeedback("");
    try {
      await apiRequest("/api/gate/manual-open", {
        method: "POST",
        body: JSON.stringify({
          gateId: gateId.trim() || "main-gate-01",
          lotId: lotId || undefined,
          durationMs: 5000,
          reason: reason.trim() || "manual_override",
        }),
      });
      setFeedback(
        "Đã đưa lệnh mở barie (5 giây) vào hàng đợi. ESP32 tại cổng sẽ thực thi ngay.",
      );
      await load();
      await onDataChanged();
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      setOpening(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / 15));
  const latestSnapshotUrl = resolveAssetUrl(status?.latestEvent?.imageUrl);

  return (
    <section className="gate-stack" aria-label="Giám sát cổng IoT ESP32-CAM">
      <PageTitle
        title="Giám sát Cổng IoT &amp; Barie ESP32-CAM"
        description="Theo dõi trạng thái ESP32-CAM / barie (1 cổng chung vào & ra), ảnh chụp biển số realtime và lệnh mở cổng khẩn cấp."
      />

      <div className="two-column-content">
        <div className="content-section">
          <div className="section-header">
            <div>
              <h2>Thiết bị cổng ESP32 &amp; Mở khẩn cấp</h2>
              {status && (
                <small className="muted-caption">
                  Lệnh barie đang chờ ESP32 lấy: {status.pendingCommands}
                </small>
              )}
            </div>
            <RealtimeStatus />
          </div>

          {error && (
            <p className="form-alert gate-alert" role="alert">
              {error}
            </p>
          )}
          {feedback && (
            <p className="admin-message gate-alert" role="status">
              {feedback}
            </p>
          )}

          <div className="gate-hardware-grid">
            {status?.gates.length ? (
              status.gates.map((gate) => {
                const online = !gate.stale;
                const camOnline =
                  gate.cameraConnected && gate.cameraStale !== true;
                const barOnline =
                  (gate.barrierConnected ??
                    gate.esp32Connected ??
                    gate.arduinoConnected) &&
                  gate.barrierStale !== true;
                return (
                  <div className="gate-hardware-card" key={gate.gateId}>
                    <div className="gate-card-head">
                      <strong>
                        {gate.gateId} ({gate.deviceType ?? "ESP32-CAM"})
                      </strong>
                      <span
                        className={`status-badge ${online ? "available" : "inactive"}`}
                      >
                        {gate.barrierMode === "PAIRED"
                          ? "Chế độ 2 bo"
                          : "1 bo All-in-One"}
                      </span>
                      <span
                        className={`status-badge ${camOnline ? "available" : "inactive"}`}
                      >
                        Camera: {camOnline ? "Trực tuyến" : "Mất tín hiệu"}
                        {gate.cameraIp ? ` (${gate.cameraIp})` : ""}
                      </span>
                      <span
                        className={`status-badge ${barOnline ? "available" : "occupied"}`}
                      >
                        Barie ESP32: {barOnline ? "Sẵn sàng" : "Mất tín hiệu"}
                        {gate.barrierIp && gate.barrierIp !== gate.cameraIp
                          ? ` (${gate.barrierIp})`
                          : ""}
                      </span>
                    </div>
                    <small className="muted-caption">
                      Nhịp cuối: {formatDateTime(gate.lastHeartbeatAt)} · Quét
                      gần nhất: {formatDateTime(gate.lastScanAt)}
                      {gate.lastPlate ? ` · Biển số: ${gate.lastPlate}` : ""}
                    </small>
                  </div>
                );
              })
            ) : (
              <div className="gate-hardware-card">
                <strong>Chưa nhận tín hiệu từ ESP32-CAM</strong>
                <small className="muted-caption">
                  Nạp firmware ESP32 cấu hình địa chỉ Server và{" "}
                  <code>VISION_API_KEY</code> để kết nối cổng tự động (endpoint{" "}
                  <code>POST /api/gate/scan-image</code> và{" "}
                  <code>POST /api/gate/heartbeat</code>).
                </small>
              </div>
            )}
          </div>

          <form
            className="gate-manual-form"
            onSubmit={(e) => void manualOpen(e)}
          >
            <label>
              <span>Mã cổng (gateId)</span>
              <input
                value={gateId}
                onChange={(e) => setGateId(e.target.value)}
                placeholder="main-gate-01"
              />
            </label>
            <label>
              <span>Bãi xe</span>
              <select value={lotId} onChange={(e) => setLotId(e.target.value)}>
                <option value="">Mặc định</option>
                {lots.map((lot) => (
                  <option key={lot.id} value={lot.id}>
                    {lot.name} ({lot.availableSlots}/{lot.capacity} trống)
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Lý do mở khẩn cấp</span>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Sự cố cảm biến / kiểm tra"
              />
            </label>
            <button className="primary-button" type="submit" disabled={opening}>
              <ShieldAlert aria-hidden />
              {opening ? "Đang gửi lệnh…" : "Mở barie khẩn cấp (5s)"}
            </button>
          </form>
        </div>

        <div className="content-section">
          <div className="section-header">
            <h2>Ảnh chụp ESP32-CAM gần nhất</h2>
            {status?.latestEvent && (
              <span
                className={`status-badge ${
                  status.latestEvent.decision === "ALLOW"
                    ? "available"
                    : "occupied"
                }`}
              >
                {gateDecisionLabels[status.latestEvent.decision]}
              </span>
            )}
          </div>
          {latestSnapshotUrl ? (
            <div className="latest-snapshot-card">
              <button
                type="button"
                className="snapshot-button"
                onClick={() => setPreviewUrl(latestSnapshotUrl)}
              >
                <img
                  src={latestSnapshotUrl}
                  alt="Ảnh chụp mới nhất từ ESP32-CAM"
                  className="latest-snapshot-img"
                />
              </button>
              <div className="latest-snapshot-meta">
                <span className="plate-chip">
                  {status?.latestEvent?.plateNormalized ||
                    status?.latestEvent?.plateRaw ||
                    "—"}
                </span>
                <span>
                  {status?.latestEvent
                    ? gateReasonLabel(status.latestEvent.reason)
                    : ""}
                </span>
                <small className="muted-caption">
                  {formatDateTime(status?.latestEvent?.occurredAt)}
                </small>
              </div>
            </div>
          ) : (
            <div className="snapshot-placeholder">
              <ImageIcon aria-hidden />
              <strong>Chưa có ảnh chụp từ ESP32-CAM</strong>
              <p className="muted-caption">
                Khi ESP32-CAM gửi ảnh JPEG lên <code>/api/gate/scan-image</code>
                , ảnh chụp biển số mới nhất sẽ hiện trực tiếp tại đây.
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="content-section">
        <div className="section-header gate-events-header">
          <div>
            <h2>Nhật ký quét biển số tại cổng</h2>
            <small className="muted-caption">{total} sự kiện đã ghi nhận</small>
          </div>
          <div className="gate-toolbar">
            <select
              aria-label="Lọc kết quả quét cổng"
              value={decisionFilter}
              onChange={(e) => {
                setDecisionFilter(e.target.value as "" | "ALLOW" | "DENY");
                setPage(1);
              }}
            >
              <option value="">Tất cả lượt quét</option>
              <option value="ALLOW">Chỉ lượt cho qua</option>
              <option value="DENY">Chỉ lượt bị chặn</option>
            </select>
            <button
              className="secondary-button"
              type="button"
              onClick={() => void load()}
              disabled={loading}
            >
              {loading ? "Đang tải…" : "Làm mới"}
            </button>
          </div>
        </div>

        {!events.length ? (
          <p className="muted-caption">Chưa có sự kiện nào tại cổng.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Thời gian / Cổng</th>
                  <th>Ảnh ESP32</th>
                  <th>Biển số &amp; OCR</th>
                  <th>Hướng &amp; Quyết định</th>
                  <th>Chi tiết xử lý</th>
                </tr>
              </thead>
              <tbody>
                {events.map((item) => {
                  const thumbUrl = resolveAssetUrl(item.imageUrl);
                  return (
                    <tr key={item.id}>
                      <td>
                        <strong>{formatDateTime(item.occurredAt)}</strong>
                        <small className="cell-subline">
                          {item.gateId}
                          {item.lot ? ` · ${item.lot.name}` : ""}
                        </small>
                      </td>
                      <td>
                        {thumbUrl ? (
                          <button
                            type="button"
                            className="thumb-button"
                            onClick={() => setPreviewUrl(thumbUrl)}
                            title="Bấm để phóng to ảnh chụp"
                          >
                            <img
                              src={thumbUrl}
                              alt={`Ảnh biển số ${item.plateNormalized ?? ""}`}
                            />
                          </button>
                        ) : (
                          <span className="muted-caption">—</span>
                        )}
                      </td>
                      <td>
                        <span className="plate-chip">
                          {item.plateNormalized || item.plateRaw || "—"}
                        </span>
                        <small className="cell-subline">
                          OCR: {formatConfidence(item.ocrConfidence)} · Mẫu:{" "}
                          {item.plateSamples ?? "—"}
                        </small>
                      </td>
                      <td>
                        <span
                          className={`status-badge ${
                            item.decision === "ALLOW"
                              ? "available"
                              : item.decision === "DENY"
                                ? "occupied"
                                : "neutral"
                          }`}
                        >
                          {gateDecisionLabels[item.decision]}
                        </span>
                        <small className="cell-subline">
                          {gateDirectionLabels[item.direction]} ·{" "}
                          {item.barrierAction === "OPEN"
                            ? "Mở barie"
                            : "Giữ đóng"}
                        </small>
                      </td>
                      <td>
                        <span>{gateReasonLabel(item.reason)}</span>
                        <small className="cell-subline">
                          Nguồn:{" "}
                          {item.source === "MANUAL"
                            ? "Mở khẩn cấp"
                            : "ESP32-CAM"}
                        </small>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="gate-pagination">
            <button
              className="secondary-button"
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Trang trước
            </button>
            <span className="muted-caption">
              Trang {page} / {totalPages} ({total} sự kiện)
            </span>
            <button
              className="secondary-button"
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Trang sau
            </button>
          </div>
        )}
      </div>

      {previewUrl && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewUrl(null)}
        >
          <div className="modal-card image-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <strong>Ảnh chụp từ ESP32-CAM</strong>
              <button
                type="button"
                className="icon-button"
                onClick={() => setPreviewUrl(null)}
                aria-label="Đóng"
              >
                <X />
              </button>
            </div>
            <img src={previewUrl} alt="Ảnh ESP32-CAM phóng to" />
          </div>
        </div>
      )}
    </section>
  );
}
