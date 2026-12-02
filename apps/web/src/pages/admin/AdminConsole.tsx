import { useCallback, useEffect, useState } from "react";
import {
  CalendarCheck2,
  Camera,
  CarFront,
  Clock3,
  LayoutDashboard,
  ReceiptText,
  ScrollText,
  Users,
  Warehouse,
} from "lucide-react";
import { ApiError, apiRequest, friendlyError } from "../../api";
import { useAuth } from "../../auth";
import { ErrorState, LoadingState } from "../../components/UiPrimitives";
import { AppShell, type ShellNavItem } from "../../layouts/AppShell";
import { useRealtimeRefresh } from "../../realtime";
import type {
  ListResponse,
  ParkingLot,
  ParkingSession,
  Payment,
  Reservation,
  RevenueSummary,
  User,
  Vehicle,
} from "../../types";
import { navigate } from "../../utils/format";
import { AdminOverviewPage } from "./AdminOverviewPage";
import { AdminVehiclesPage } from "./AdminVehiclesPage";
import { AuditLogsPage } from "./AuditLogsPage";
import { BookingsRevenuePage } from "./BookingsRevenuePage";
import { GateMonitorPage } from "./GateMonitorPage";
import { SettingsPage } from "./SettingsPage";

type Props = {
  path: string;
};

export function AdminConsole({ path }: Props) {
  const { user, logout } = useAuth();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [lots, setLots] = useState<ParkingLot[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [sessions, setSessions] = useState<ParkingSession[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [revenue, setRevenue] = useState<RevenueSummary | null>(null);

  const handleExpiredSession = useCallback(() => {
    logout();
    navigate("/login", true);
  }, [logout]);

  const loadData = useCallback(
    async (options?: { background?: boolean }) => {
      if (!user) return;
      if (!options?.background) setLoading(true);
      setError("");
      try {
        const [
          lotRes,
          reservationRes,
          sessionRes,
          paymentRes,
          vehicleRes,
          userRes,
          revenueRes,
        ] = await Promise.all([
          apiRequest<ListResponse<ParkingLot>>(
            "/api/parking/lots?pageSize=100",
          ),
          apiRequest<ListResponse<Reservation>>(
            "/api/reservations?pageSize=100",
          ),
          apiRequest<ListResponse<ParkingSession>>(
            "/api/sessions?pageSize=100",
          ),
          apiRequest<ListResponse<Payment>>("/api/payments?pageSize=100"),
          apiRequest<ListResponse<Vehicle>>("/api/vehicles?pageSize=100"),
          apiRequest<ListResponse<User>>("/api/users?pageSize=100"),
          apiRequest<RevenueSummary>("/api/payments/revenue/summary"),
        ]);
        setLots(lotRes.items);
        setReservations(reservationRes.items);
        setSessions(sessionRes.items);
        setPayments(paymentRes.items);
        setVehicles(vehicleRes.items);
        setUsers(userRes.items);
        setRevenue(revenueRes);
        setUpdatedAt(new Date());
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) {
          handleExpiredSession();
          return;
        }
        setError(friendlyError(cause));
      } finally {
        setLoading(false);
      }
    },
    [handleExpiredSession, user],
  );

  const refreshInBackground = useCallback(
    () => loadData({ background: true }),
    [loadData],
  );
  const refreshTrigger = useCallback(() => {
    void refreshInBackground();
  }, [refreshInBackground]);

  useRealtimeRefresh("parking", refreshTrigger);
  useRealtimeRefresh("gate", refreshTrigger);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeTab = path.startsWith("/admin/gate")
    ? "gate"
    : path.startsWith("/admin/sessions")
      ? "sessions"
      : path.startsWith("/admin/reservations")
        ? "reservations"
        : path.startsWith("/admin/payments")
          ? "payments"
          : path.startsWith("/admin/bookings")
            ? "bookings"
            : path.startsWith("/admin/lots")
              ? "lots"
              : path.startsWith("/admin/vehicles")
                ? "vehicles"
                : path.startsWith("/admin/users")
                  ? "users"
                  : path.startsWith("/admin/settings")
                    ? "settings"
                    : path.startsWith("/admin/audit")
                      ? "audit"
                      : "overview";

  const overstayCount = sessions.filter(
    (s) => s.status === "ACTIVE" && s.isOverstay,
  ).length;
  const paymentAlertCount = revenue?.alertCount ?? 0;

  const navItems: ShellNavItem[] = [
    {
      id: "overview",
      path: "/admin/overview",
      label: "Tổng quan",
      icon: LayoutDashboard,
      group: "Vận hành IoT",
    },
    {
      id: "gate",
      path: "/admin/gate",
      label: "Cổng IoT & Barie",
      icon: Camera,
      group: "Vận hành IoT",
    },
    {
      id: "sessions",
      path: "/admin/sessions",
      label: "Xe đang gửi",
      icon: Clock3,
      badge: overstayCount,
      group: "Vận hành IoT",
    },
    {
      id: "reservations",
      path: "/admin/reservations",
      label: "Đặt chỗ",
      icon: CalendarCheck2,
      group: "Kinh doanh & Thanh toán",
    },
    {
      id: "payments",
      path: "/admin/payments",
      label: "Biên lai & SePay",
      icon: ReceiptText,
      badge: paymentAlertCount,
      group: "Kinh doanh & Thanh toán",
    },
    {
      id: "lots",
      path: "/admin/lots",
      label: "Bãi xe & Giá giờ",
      icon: Warehouse,
      group: "Quản lý hệ thống",
    },
    {
      id: "vehicles",
      path: "/admin/vehicles",
      label: "Phương tiện (Ô tô)",
      icon: CarFront,
      group: "Quản lý hệ thống",
    },
    {
      id: "users",
      path: "/admin/users",
      label: "Người dùng",
      icon: Users,
      group: "Quản lý hệ thống",
    },
    {
      id: "audit",
      path: "/admin/audit",
      label: "Nhật ký hệ thống",
      icon: ScrollText,
      group: "Quản lý hệ thống",
    },
  ];

  const activeNavId =
    activeTab === "bookings"
      ? "payments"
      : activeTab === "settings"
        ? "lots"
        : activeTab;

  if (!user) return null;

  return (
    <AppShell
      portalLabel="Quản trị · Vận hành IoT"
      navItems={navItems}
      activeId={activeNavId}
      updatedAt={updatedAt}
      loading={loading}
      onRefresh={() => void loadData()}
    >
      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadData()} />
      ) : activeTab === "gate" ? (
        <GateMonitorPage lots={lots} onDataChanged={refreshInBackground} />
      ) : activeTab === "sessions" ? (
        <BookingsRevenuePage
          payments={payments}
          reservations={reservations}
          sessions={sessions}
          section="sessions"
          onChanged={refreshInBackground}
        />
      ) : activeTab === "reservations" ? (
        <BookingsRevenuePage
          payments={payments}
          reservations={reservations}
          sessions={sessions}
          section="reservations"
          onChanged={refreshInBackground}
        />
      ) : activeTab === "payments" ? (
        <BookingsRevenuePage
          payments={payments}
          reservations={reservations}
          sessions={sessions}
          section="payments"
          onChanged={refreshInBackground}
        />
      ) : activeTab === "bookings" ? (
        <BookingsRevenuePage
          payments={payments}
          reservations={reservations}
          sessions={sessions}
          onChanged={refreshInBackground}
        />
      ) : activeTab === "lots" ? (
        <SettingsPage
          currentUserId={user.id}
          users={users}
          lots={lots}
          section="lots"
          onChanged={refreshInBackground}
        />
      ) : activeTab === "users" ? (
        <SettingsPage
          currentUserId={user.id}
          users={users}
          lots={lots}
          section="users"
          onChanged={refreshInBackground}
        />
      ) : activeTab === "settings" ? (
        <SettingsPage
          currentUserId={user.id}
          users={users}
          lots={lots}
          onChanged={refreshInBackground}
        />
      ) : activeTab === "vehicles" ? (
        <AdminVehiclesPage
          vehicles={vehicles}
          onChanged={refreshInBackground}
        />
      ) : activeTab === "audit" ? (
        <AuditLogsPage />
      ) : (
        <AdminOverviewPage
          lots={lots}
          sessions={sessions}
          payments={payments}
          revenue={revenue}
        />
      )}
    </AppShell>
  );
}
