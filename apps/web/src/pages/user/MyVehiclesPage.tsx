import { useState, type FormEvent } from "react";
import {
  CarFront,
  Eye,
  EyeOff,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { apiRequest, friendlyError } from "../../api";
import { EmptyState, PageTitle } from "../../components/UiPrimitives";
import type { Vehicle } from "../../types";
import { plausibleVietnamesePlate } from "../../utils/format";

type Props = {
  vehicles: Vehicle[];
  onChanged: () => Promise<void>;
};

export function MyVehiclesPage({ vehicles, onChanged }: Props) {
  const [showForm, setShowForm] = useState(false);
  const [plateNumber, setPlateNumber] = useState("");
  const [brand, setBrand] = useState("");
  const [color, setColor] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyVehicleId, setBusyVehicleId] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  function startEdit(vehicle: Vehicle) {
    setEditingId(vehicle.id);
    setPlateNumber(vehicle.plateNumber);
    setBrand(vehicle.brand ?? "");
    setColor(vehicle.color ?? "");
    setMessage("");
    setError("");
    setShowForm(true);
  }

  function resetForm() {
    setEditingId(null);
    setPlateNumber("");
    setBrand("");
    setColor("");
  }

  async function saveCar(event: FormEvent) {
    event.preventDefault();
    if (!plausibleVietnamesePlate(plateNumber)) {
      setError(
        "Biển số ô tô chưa đúng chuẩn Việt Nam (ví dụ: 30A-12345 hoặc 51H-678.90).",
      );
      return;
    }
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await apiRequest(
        editingId ? `/api/vehicles/${editingId}` : "/api/vehicles",
        {
          method: editingId ? "PATCH" : "POST",
          body: JSON.stringify({
            plateNumber: plateNumber.trim().toUpperCase(),
            type: "CAR",
            brand: brand.trim() || undefined,
            color: color.trim() || undefined,
          }),
        },
      );
      setMessage(editingId ? "Đã cập nhật thông tin ô tô." : "Đã thêm ô tô mới.");
      resetForm();
      setShowForm(false);
      await onChanged();
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(vehicle: Vehicle) {
    setBusyVehicleId(vehicle.id);
    setMessage("");
    setError("");
    try {
      await apiRequest(`/api/vehicles/${vehicle.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !vehicle.isActive }),
      });
      setMessage(
        vehicle.isActive
          ? `Đã tạm ẩn ô tô ${vehicle.plateNumber}.`
          : `Đã kích hoạt lại ô tô ${vehicle.plateNumber}.`,
      );
      await onChanged();
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      setBusyVehicleId("");
    }
  }

  async function deleteCar(vehicle: Vehicle) {
    setBusyVehicleId(vehicle.id);
    setMessage("");
    setError("");
    try {
      await apiRequest(`/api/vehicles/${vehicle.id}`, { method: "DELETE" });
      setMessage(`Đã xóa ô tô ${vehicle.plateNumber}.`);
      await onChanged();
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      setBusyVehicleId("");
    }
  }

  return (
    <>
      <PageTitle
        title="Ô tô của tôi"
        description="Lưu trước biển số ô tô đúng chuẩn Việt Nam để đặt chỗ nhanh và khớp 100% với ESP32-CAM tại cổng."
      />

      <section className="content-section">
        <div className="section-header">
          <div>
            <h2>Danh sách ô tô đã lưu ({vehicles.length})</h2>
            <small className="muted-caption">
              Có thể xóa xe chưa từng đặt chỗ, hoặc tạm ẩn xe đã có lịch sử biên
              lai.
            </small>
          </div>
          <button
            className="primary-button"
            type="button"
            onClick={() => {
              if (showForm && editingId) resetForm();
              setShowForm((prev) => !prev);
              setMessage("");
              setError("");
            }}
          >
            {showForm ? <X aria-hidden /> : <Plus aria-hidden />}
            {showForm ? "Đóng form" : "Thêm ô tô"}
          </button>
        </div>

        {message && (
          <p className="admin-message" role="status">
            {message}
          </p>
        )}
        {error && !showForm && (
          <p className="form-alert" role="alert">
            {error}
          </p>
        )}

        {showForm && (
          <form
            className="inline-form vehicle-inline-form"
            onSubmit={(e) => void saveCar(e)}
          >
            <label>
              <span>Biển số ô tô (chuẩn VN: 30A-12345, 51H-678.90)</span>
              <input
                value={plateNumber}
                onChange={(e) => setPlateNumber(e.target.value.toUpperCase())}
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
            {error && <p className="form-alert">{error}</p>}
            <div className="form-actions">
              <button className="primary-button" type="submit" disabled={busy}>
                {busy ? (
                  <LoaderCircle className="spin" />
                ) : editingId ? (
                  <Pencil />
                ) : (
                  <Plus />
                )}
                {editingId ? "Lưu thay đổi" : "Lưu ô tô"}
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={() => {
                  resetForm();
                  setShowForm(false);
                }}
              >
                Hủy
              </button>
            </div>
          </form>
        )}

        {vehicles.length ? (
          <div className="vehicle-list">
            {vehicles.map((vehicle) => {
              const rowBusy = busyVehicleId === vehicle.id;
              return (
                <div className="vehicle-row vehicle-row-actions" key={vehicle.id}>
                  <span className="vehicle-icon">
                    <CarFront />
                  </span>
                  <span>
                    <strong>{vehicle.plateNumber}</strong>
                    <small>
                      Ô tô
                      {vehicle.brand ? ` · ${vehicle.brand}` : ""}
                      {vehicle.color ? ` · ${vehicle.color}` : ""}
                    </small>
                  </span>
                  <span
                    className={`status-badge ${vehicle.isActive ? "available" : "inactive"}`}
                  >
                    {vehicle.isActive ? "Hoạt động" : "Đang ẩn"}
                  </span>
                  <div className="vehicle-action-buttons">
                    <button
                      className="icon-button"
                      type="button"
                      disabled={rowBusy}
                      onClick={() => startEdit(vehicle)}
                      aria-label={`Chỉnh sửa ${vehicle.plateNumber}`}
                      title="Chỉnh sửa"
                    >
                      <Pencil />
                    </button>
                    <button
                      className="icon-button"
                      type="button"
                      disabled={rowBusy}
                      onClick={() => void toggleActive(vehicle)}
                      aria-label={
                        vehicle.isActive
                          ? `Tạm ẩn ${vehicle.plateNumber}`
                          : `Kích hoạt lại ${vehicle.plateNumber}`
                      }
                      title={vehicle.isActive ? "Tạm ẩn xe" : "Kích hoạt lại"}
                    >
                      {vehicle.isActive ? <EyeOff /> : <Eye />}
                    </button>
                    <button
                      className="icon-button danger-icon-btn"
                      type="button"
                      disabled={rowBusy}
                      onClick={() => void deleteCar(vehicle)}
                      aria-label={`Xóa ${vehicle.plateNumber}`}
                      title="Xóa xe (chỉ xóa được khi chưa có lịch sử đặt chỗ)"
                    >
                      <Trash2 />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon={CarFront}
            title="Chưa có ô tô nào được lưu"
            description="Bấm “Thêm ô tô” hoặc nhập trực tiếp biển số trong trang Đặt chỗ."
          />
        )}
      </section>
    </>
  );
}
