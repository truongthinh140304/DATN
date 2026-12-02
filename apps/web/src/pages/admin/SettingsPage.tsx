import { useState, type FormEvent } from "react";
import {
  LoaderCircle,
  Pencil,
  Plus,
  Save,
  Users,
  Warehouse,
  X,
} from "lucide-react";
import { apiRequest, friendlyError } from "../../api";
import { PageTitle } from "../../components/UiPrimitives";
import type { ParkingLot, User, UserRole } from "../../types";
import { formatVnd } from "../../utils/format";

type Props = {
  currentUserId: string;
  users: User[];
  lots: ParkingLot[];
  section?: "lots" | "users";
  onChanged: () => Promise<void>;
};

export function SettingsPage({
  currentUserId,
  users,
  lots,
  section: fixedSection,
  onChanged,
}: Props) {
  const [internalSection, setInternalSection] = useState<"lots" | "users">(
    () => fixedSection ?? "lots",
  );
  const section = fixedSection ?? internalSection;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function runAction(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setMessage("");
    try {
      await action();
      await onChanged();
      setMessage(success);
      return true;
    } catch (cause) {
      setMessage(friendlyError(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const pageHeading =
    fixedSection === "lots"
      ? {
          title: "Bãi xe & Bảng giá theo giờ",
          description:
            "Thiết lập sức chứa ô tô, giá gửi theo giờ, mức phạt quá giờ, thời gian ân hạn và thời gian giữ chỗ chờ thanh toán.",
        }
      : fixedSection === "users"
        ? {
            title: "Quản lý Người dùng & Phân quyền",
            description:
              "Quản trị tài khoản khách hàng và quản trị viên, phân quyền truy cập hoặc khóa/mở khóa tài khoản.",
          }
        : {
            title: "Cấu hình Bãi xe, Bảng giá & Tài khoản",
            description:
              "Thiết lập sức chứa, giá gửi ô tô theo giờ, phí phạt quá giờ, thời gian ân hạn và quản trị người dùng.",
          };

  return (
    <>
      <PageTitle
        title={pageHeading.title}
        description={pageHeading.description}
      />

      {!fixedSection && (
        <section className="admin-grid" aria-label="Nhóm cấu hình">
          <button
            type="button"
            className={`admin-card ${section === "lots" ? "selected" : ""}`}
            onClick={() => {
              setInternalSection("lots");
              setMessage("");
            }}
          >
            <Warehouse aria-hidden />
            <span>
              <small>Bãi xe &amp; Bảng giá</small>
              <strong>{lots.length}</strong>
              <span>Sức chứa, giá giờ &amp; mức phạt</span>
            </span>
          </button>
          <button
            type="button"
            className={`admin-card ${section === "users" ? "selected" : ""}`}
            onClick={() => {
              setInternalSection("users");
              setMessage("");
            }}
          >
            <Users aria-hidden />
            <span>
              <small>Tài khoản</small>
              <strong>{users.length}</strong>
              <span>Phân quyền &amp; trạng thái</span>
            </span>
          </button>
        </section>
      )}

      {message && (
        <div className="admin-message" role="status">
          {message}
        </div>
      )}

      {section === "lots" ? (
        <LotsPricingManager lots={lots} busy={busy} runAction={runAction} />
      ) : (
        <UsersManager
          users={users}
          currentUserId={currentUserId}
          busy={busy}
          runAction={runAction}
        />
      )}
    </>
  );
}

type RunAction = (
  action: () => Promise<unknown>,
  success: string,
) => Promise<boolean>;

function LotsPricingManager({
  lots,
  busy,
  runAction,
}: {
  lots: ParkingLot[];
  busy: boolean;
  runAction: RunAction;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    address: "",
    description: "",
    capacity: "20",
    hourlyRate: "20000",
    overstayRatePerHour: "30000",
    gracePeriodMinutes: "10",
    earlyCheckInMinutes: "10",
    paymentHoldMinutes: "10",
    isActive: true,
  });

  function edit(lot: ParkingLot) {
    setEditingId(lot.id);
    setForm({
      name: lot.name,
      address: lot.address,
      description: lot.description ?? "",
      capacity: String(lot.capacity),
      hourlyRate: String(lot.hourlyRate),
      overstayRatePerHour: String(lot.overstayRatePerHour),
      gracePeriodMinutes: String(lot.gracePeriodMinutes),
      earlyCheckInMinutes: String(lot.earlyCheckInMinutes),
      paymentHoldMinutes: String(lot.paymentHoldMinutes),
      isActive: lot.isActive,
    });
  }

  function reset() {
    setEditingId(null);
    setForm({
      name: "",
      address: "",
      description: "",
      capacity: "20",
      hourlyRate: "20000",
      overstayRatePerHour: "30000",
      gracePeriodMinutes: "10",
      earlyCheckInMinutes: "10",
      paymentHoldMinutes: "10",
      isActive: true,
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const ok = await runAction(
      () =>
        apiRequest(
          editingId ? `/api/parking/lots/${editingId}` : "/api/parking/lots",
          {
            method: editingId ? "PATCH" : "POST",
            body: JSON.stringify({
              name: form.name.trim(),
              address: form.address.trim(),
              description: form.description.trim() || undefined,
              capacity: Number.parseInt(form.capacity, 10),
              hourlyRate: Number.parseInt(form.hourlyRate, 10),
              overstayRatePerHour: Number.parseInt(
                form.overstayRatePerHour,
                10,
              ),
              gracePeriodMinutes: Number.parseInt(form.gracePeriodMinutes, 10),
              earlyCheckInMinutes: Number.parseInt(
                form.earlyCheckInMinutes,
                10,
              ),
              paymentHoldMinutes: Number.parseInt(form.paymentHoldMinutes, 10),
              isActive: form.isActive,
            }),
          },
        ),
      editingId
        ? "Đã cập nhật bãi xe & bảng giá."
        : "Đã thêm bãi xe mới thành công.",
    );
    if (ok) reset();
  }

  return (
    <div className="admin-manager-grid">
      <section className="content-section compact-section">
        <h2>{editingId ? "Sửa bãi xe & bảng giá" : "Thêm bãi xe ô tô"}</h2>
        <form className="inline-form" onSubmit={(e) => void submit(e)}>
          <label>
            <span>Tên bãi xe</span>
            <input
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="Bãi xe ô tô trung tâm"
              required
            />
          </label>
          <label>
            <span>Địa chỉ</span>
            <input
              value={form.address}
              onChange={(e) =>
                setForm((f) => ({ ...f, address: e.target.value }))
              }
              placeholder="Cổng chính khuôn viên"
              required
            />
          </label>
          <div className="form-split">
            <label>
              <span>Sức chứa (chỗ ô tô)</span>
              <input
                type="number"
                min={1}
                value={form.capacity}
                onChange={(e) =>
                  setForm((f) => ({ ...f, capacity: e.target.value }))
                }
                required
              />
            </label>
            <label>
              <span>Giữ chỗ chờ CK (phút)</span>
              <input
                type="number"
                min={1}
                max={60}
                value={form.paymentHoldMinutes}
                onChange={(e) =>
                  setForm((f) => ({ ...f, paymentHoldMinutes: e.target.value }))
                }
                required
              />
            </label>
          </div>
          <div className="form-split">
            <label>
              <span>Giá gửi / giờ (VNĐ)</span>
              <input
                type="number"
                min={1000}
                step={1000}
                value={form.hourlyRate}
                onChange={(e) =>
                  setForm((f) => ({ ...f, hourlyRate: e.target.value }))
                }
                required
              />
            </label>
            <label>
              <span>Phạt quá giờ / giờ (VNĐ)</span>
              <input
                type="number"
                min={1000}
                step={1000}
                value={form.overstayRatePerHour}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    overstayRatePerHour: e.target.value,
                  }))
                }
                required
              />
            </label>
          </div>
          <div className="form-split">
            <label>
              <span>Ân hạn lúc ra (phút)</span>
              <input
                type="number"
                min={0}
                max={120}
                value={form.gracePeriodMinutes}
                onChange={(e) =>
                  setForm((f) => ({ ...f, gracePeriodMinutes: e.target.value }))
                }
                required
              />
            </label>
            <label>
              <span>Cho vào sớm (phút)</span>
              <input
                type="number"
                min={0}
                max={120}
                value={form.earlyCheckInMinutes}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    earlyCheckInMinutes: e.target.value,
                  }))
                }
                required
              />
            </label>
          </div>
          <label className="status-toggle form-toggle">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) =>
                setForm((f) => ({ ...f, isActive: e.target.checked }))
              }
            />
            <span>Bãi xe đang hoạt động</span>
          </label>
          <div className="form-actions">
            <button className="primary-button" type="submit" disabled={busy}>
              {busy ? (
                <LoaderCircle className="spin" aria-hidden />
              ) : editingId ? (
                <Save aria-hidden />
              ) : (
                <Plus aria-hidden />
              )}
              {editingId ? "Lưu thay đổi" : "Thêm bãi xe"}
            </button>
            {editingId && (
              <button
                className="secondary-button"
                type="button"
                onClick={reset}
              >
                <X aria-hidden /> Hủy sửa
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="content-section">
        <div className="section-header">
          <h2>Danh sách bãi xe ({lots.length})</h2>
        </div>
        <div className="management-list">
          {lots.map((lot) => (
            <div className="management-row" key={lot.id}>
              <span className="admin-primary-cell">
                <strong>{lot.name}</strong>
                <small>
                  {lot.address} · Giá {formatVnd(lot.hourlyRate)}/h · Phạt{" "}
                  {formatVnd(lot.overstayRatePerHour)}/h · Ân hạn{" "}
                  {lot.gracePeriodMinutes}p
                </small>
              </span>
              <span className="status-badge neutral">
                {lot.availableSlots}/{lot.capacity} chỗ
              </span>
              <span
                className={`status-badge ${lot.isActive ? "available" : "inactive"}`}
              >
                {lot.isActive ? "Hoạt động" : "Ngừng"}
              </span>
              <button
                className="icon-button"
                type="button"
                onClick={() => edit(lot)}
                title="Chỉnh sửa"
                aria-label={`Chỉnh sửa ${lot.name}`}
              >
                <Pencil aria-hidden />
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function UsersManager({
  users,
  currentUserId,
  busy,
  runAction,
}: {
  users: User[];
  currentUserId: string;
  busy: boolean;
  runAction: RunAction;
}) {
  async function updateUser(
    user: User,
    patch: { role?: UserRole; isActive?: boolean },
  ) {
    await runAction(
      () =>
        apiRequest(`/api/users/${user.id}`, {
          method: "PATCH",
          body: JSON.stringify(patch),
        }),
      `Đã cập nhật tài khoản ${user.fullName}.`,
    );
  }

  return (
    <section className="content-section admin-manager">
      <div className="section-header">
        <h2>Danh sách tài khoản</h2>
        <span className="result-count">{users.length} tài khoản</span>
      </div>
      <div className="admin-table">
        <div className="admin-table-head user-columns">
          <span>Tài khoản</span>
          <span>Vai trò</span>
          <span>Trạng thái</span>
        </div>
        {users.map((account) => {
          const isCurrent = account.id === currentUserId;
          return (
            <div className="admin-table-row user-columns" key={account.id}>
              <span className="admin-primary-cell">
                <strong>{account.fullName}</strong>
                <small>{account.email}</small>
              </span>
              <select
                value={account.role}
                disabled={busy || isCurrent}
                onChange={(e) =>
                  void updateUser(account, {
                    role: e.target.value as UserRole,
                  })
                }
              >
                <option value="USER">Khách hàng</option>
                <option value="ADMIN">Quản trị viên</option>
              </select>
              <label className="status-toggle">
                <input
                  type="checkbox"
                  checked={account.isActive}
                  disabled={busy || isCurrent}
                  onChange={(e) =>
                    void updateUser(account, { isActive: e.target.checked })
                  }
                />
                <span>{account.isActive ? "Hoạt động" : "Đã khóa"}</span>
              </label>
              {isCurrent && (
                <small className="self-note">Tài khoản hiện tại</small>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
