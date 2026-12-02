import { useMemo, useState } from "react";
import { CarFront, Lock, Search, Unlock } from "lucide-react";
import { apiRequest, friendlyError } from "../../api";
import { EmptyState, PageTitle } from "../../components/UiPrimitives";
import type { Vehicle } from "../../types";

type Props = {
  vehicles: Vehicle[];
  onChanged: () => Promise<void>;
};

export function AdminVehiclesPage({ vehicles, onChanged }: Props) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | "active" | "inactive">(
    "",
  );
  const [busyId, setBusyId] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const query = search.trim().toUpperCase();
  const filtered = useMemo(
    () =>
      vehicles.filter((item) => {
        if (statusFilter === "active" && !item.isActive) return false;
        if (statusFilter === "inactive" && item.isActive) return false;
        if (!query) return true;
        return (
          item.plateNumber.toUpperCase().includes(query) ||
          (item.plateNormalized ?? "").includes(query) ||
          (item.owner?.fullName ?? "").toUpperCase().includes(query) ||
          (item.owner?.email ?? "").toUpperCase().includes(query) ||
          (item.brand ?? "").toUpperCase().includes(query)
        );
      }),
    [vehicles, statusFilter, query],
  );

  async function toggleVehicle(vehicle: Vehicle) {
    setBusyId(vehicle.id);
    setMessage("");
    setError("");
    try {
      await apiRequest(`/api/vehicles/${vehicle.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !vehicle.isActive }),
      });
      setMessage(
        vehicle.isActive
          ? `Đã khóa phương tiện ${vehicle.plateNumber}.`
          : `Đã mở khóa phương tiện ${vehicle.plateNumber}.`,
      );
      await onChanged();
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      setBusyId("");
    }
  }

  return (
    <>
      <PageTitle
        title="Quản lý Phương tiện (Ô tô)"
        description="Tra cứu toàn bộ biển số ô tô đã đăng ký theo chủ xe, hỗ trợ khóa hoặc mở khóa quyền qua cổng tự động."
      />

      {message && (
        <div className="admin-message" role="status">
          {message}
        </div>
      )}
      {error && (
        <p className="form-alert" role="alert">
          {error}
        </p>
      )}

      <section className="content-section">
        <div className="admin-filter-row">
          <div className="search-box">
            <Search aria-hidden />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm theo biển số, tên chủ xe, email, hãng xe…"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as "" | "active" | "inactive")
            }
          >
            <option value="">Tất cả trạng thái ({vehicles.length})</option>
            <option value="active">Đang hoạt động</option>
            <option value="inactive">Đã khóa</option>
          </select>
        </div>

        {filtered.length ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Biển số ô tô</th>
                  <th>Thông tin xe</th>
                  <th>Chủ phương tiện</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((vehicle) => (
                  <tr key={vehicle.id}>
                    <td>
                      <span className="plate-chip">{vehicle.plateNumber}</span>
                      {vehicle.plateNormalized && (
                        <small className="cell-subline">
                          Chuẩn OCR: {vehicle.plateNormalized}
                        </small>
                      )}
                    </td>
                    <td>
                      <strong>Ô tô</strong>
                      <small className="cell-subline">
                        {[vehicle.brand, vehicle.color]
                          .filter(Boolean)
                          .join(" · ") || "Chưa cập nhật hãng/màu"}
                      </small>
                    </td>
                    <td>
                      <strong>{vehicle.owner?.fullName ?? "—"}</strong>
                      <small className="cell-subline">
                        {vehicle.owner?.email ?? vehicle.ownerId}
                      </small>
                    </td>
                    <td>
                      <span
                        className={`status-badge ${vehicle.isActive ? "available" : "inactive"}`}
                      >
                        {vehicle.isActive ? "Hoạt động" : "Đã khóa"}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="secondary-button small-btn"
                        disabled={busyId === vehicle.id}
                        onClick={() => void toggleVehicle(vehicle)}
                      >
                        {vehicle.isActive ? (
                          <>
                            <Lock aria-hidden /> Khóa xe
                          </>
                        ) : (
                          <>
                            <Unlock aria-hidden /> Mở khóa
                          </>
                        )}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={CarFront}
            title="Không tìm thấy phương tiện"
            description="Chưa có biển số ô tô nào khớp với bộ lọc hiện tại."
          />
        )}
      </section>
    </>
  );
}
