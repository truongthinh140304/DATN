import { useState, type ReactNode } from "react";
import {
  CircleParking,
  LogOut,
  Menu,
  RefreshCw,
  X,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "../auth";
import { RealtimeStatus } from "../realtime";
import { formatTime, navigate } from "../utils/format";

export type ShellNavItem = {
  id: string;
  path: string;
  label: string;
  icon: LucideIcon;
  badge?: number;
  group?: string;
};

type Props = {
  portalLabel: string;
  navItems: ShellNavItem[];
  activeId: string;
  updatedAt: Date | null;
  loading?: boolean;
  onRefresh?: () => void;
  children: ReactNode;
};

function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(-2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

export function AppShell({
  portalLabel,
  navItems,
  activeId,
  updatedAt,
  loading = false,
  onRefresh,
  children,
}: Props) {
  const { user, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);

  if (!user) return null;

  function handleLogout() {
    logout();
    navigate("/login", true);
  }

  let lastGroup: string | undefined;

  return (
    <div className="app-shell">
      <aside className={`sidebar no-print ${menuOpen ? "open" : ""}`}>
        <div className="sidebar-brand">
          <span className="brand-mark">
            <CircleParking aria-hidden />
          </span>
          <span className="sidebar-brand-text">
            <span>Smart Parking</span>
            <small>{portalLabel}</small>
          </span>
          <button
            className="icon-button mobile-close"
            type="button"
            onClick={() => setMenuOpen(false)}
            aria-label="Đóng menu"
          >
            <X />
          </button>
        </div>

        <nav className="main-nav" aria-label="Điều hướng chính">
          {navItems.map((item) => {
            const Icon = item.icon;
            const showGroupHeader = item.group && item.group !== lastGroup;
            if (item.group) lastGroup = item.group;
            return (
              <div key={item.id} className="nav-item-wrap">
                {showGroupHeader && (
                  <p className="nav-group-label">{item.group}</p>
                )}
                <button
                  type="button"
                  className={activeId === item.id ? "active" : ""}
                  onClick={() => {
                    setMenuOpen(false);
                    navigate(item.path);
                  }}
                >
                  <Icon aria-hidden />
                  <span>{item.label}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="nav-badge">{item.badge}</span>
                  )}
                </button>
              </div>
            );
          })}
        </nav>

        <div className="sidebar-user">
          <span className="avatar">{initials(user.fullName)}</span>
          <span>
            <strong>{user.fullName}</strong>
            <small>
              {user.role === "ADMIN" ? "Quản trị viên" : "Khách hàng ô tô"}
            </small>
          </span>
        </div>
      </aside>

      {menuOpen && (
        <button
          className="sidebar-scrim no-print"
          type="button"
          onClick={() => setMenuOpen(false)}
          aria-label="Đóng menu"
        />
      )}

      <main className="dashboard-main">
        <header className="dashboard-header no-print">
          <button
            className="icon-button menu-button"
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Mở menu"
          >
            <Menu />
          </button>
          <div>
            <p className="header-greeting">Xin chào, {user.fullName}</p>
            <p className="header-meta">
              {portalLabel}
              {updatedAt && <> · Cập nhật lúc {formatTime(updatedAt)}</>}
              <RealtimeStatus />
            </p>
          </div>
          <div className="header-actions">
            {onRefresh && (
              <button
                className="icon-button refresh-button"
                type="button"
                onClick={onRefresh}
                disabled={loading}
                aria-label="Tải lại dữ liệu"
                title="Tải lại dữ liệu"
              >
                <RefreshCw className={loading ? "spin" : ""} />
              </button>
            )}
            <button
              className="secondary-button logout-button"
              type="button"
              onClick={handleLogout}
            >
              <LogOut aria-hidden /> <span>Đăng xuất</span>
            </button>
          </div>
        </header>

        <div className="dashboard-content">{children}</div>
      </main>
    </div>
  );
}
