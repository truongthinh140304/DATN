import { useCallback, useEffect, useState } from "react";
import {
  CalendarCheck2,
  Camera,
  CarFront,
  Clock3,
  LayoutDashboard,
  ReceiptText,
  Ticket,
} from "lucide-react";
import { ApiError, apiRequest, friendlyError } from "../../api";
import { useAuth } from "../../auth";
import { ErrorState, LoadingState } from "../../components/UiPrimitives";
import { AppShell, type ShellNavItem } from "../../layouts/AppShell";
import { useRealtimeRefresh } from "../../realtime";
import type {
  GateEvent,
  ListResponse,
  ParkingLot,
  ParkingSession,
  Payment,
  Reservation,
  Vehicle,
} from "../../types";
import { navigate } from "../../utils/format";
import { BookingPage } from "./BookingPage";
import { MyReceiptsPage } from "./MyReceiptsPage";
import { MyTicketsPage } from "./MyTicketsPage";
import { MyVehiclesPage } from "./MyVehiclesPage";
import { PaymentReceiptPage } from "./PaymentReceiptPage";
import { UserOverviewPage } from "./UserOverviewPage";

type Props = {
  path: string;
};

export function UserPortal({ path }: Props) {
  const { user, logout } = useAuth();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [lots, setLots] = useState<ParkingLot[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [sessions, setSessions] = useState<ParkingSession[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [gateEvents, setGateEvents] = useState<GateEvent[]>([]);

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
          vehicleRes,
          reservationRes,
          sessionRes,
          paymentRes,
          gateRes,
        ] = await Promise.all([
          apiRequest<ListResponse<ParkingLot>>(
            "/api/parking/lots?pageSize=100",
          ),
          apiRequest<ListResponse<Vehicle>>("/api/vehicles?pageSize=100"),
          apiRequest<ListResponse<Reservation>>(
            "/api/reservations?pageSize=100",
          ),
          apiRequest<ListResponse<ParkingSession>>(
            "/api/sessions?pageSize=100",
          ),
          apiRequest<ListResponse<Payment>>("/api/payments?pageSize=100"),
          apiRequest<ListResponse<GateEvent>>("/api/gate/events?pageSize=50"),
        ]);
        setLots(lotRes.items);
        setVehicles(vehicleRes.items);
        setReservations(reservationRes.items);
        setSessions(sessionRes.items);
        setPayments(paymentRes.items);
        setGateEvents(gateRes.items);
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

  const paymentMatch = /^\/app\/payment\/([0-9a-f-]+)$/i.exec(path);
  const activeTab = paymentMatch
    ? "receipts"
    : path.startsWith("/app/overview")
      ? "overview"
      : path.startsWith("/app/sessions")
        ? "sessions"
        : path.startsWith("/app/tickets")
          ? "tickets"
          : path.startsWith("/app/gate-history")
            ? "gate-history"
            : path.startsWith("/app/receipts")
              ? "receipts"
              : path.startsWith("/app/vehicles")
                ? "vehicles"
                : "book";

  const overstaySessionsCount = sessions.filter(
    (s) =>
      s.status === "ACTIVE" &&
      (s.isOverstay ||
        s.payments?.some(
          (p) =>
            p.type === "OVERSTAY_PENALTY" &&
            ["PENDING", "UNDERPAID"].includes(p.status),
        )),
  ).length;
  const pendingTicketsCount = reservations.filter(
    (r) => r.status === "PENDING",
  ).length;
  const pendingPaymentsCount = payments.filter((p) =>
    ["PENDING", "UNDERPAID"].includes(p.status),
  ).length;

  const navItems: ShellNavItem[] = [
    {
      id: "overview",
      path: "/app/overview",
      label: "Tổng quan",
      icon: LayoutDashboard,
      group: "Đặt chỗ & Bãi xe",
    },
    {
      id: "book",
      path: "/app/book",
      label: "Đặt chỗ ô tô",
      icon: CalendarCheck2,
      group: "Đặt chỗ & Bãi xe",
    },
    {
      id: "sessions",
      path: "/app/sessions",
      label: "Xe đang gửi",
      icon: Clock3,
      badge: overstaySessionsCount,
      group: "Theo dõi gửi xe",
    },
    {
      id: "tickets",
      path: "/app/tickets",
      label: "Vé đặt chỗ",
      icon: Ticket,
      badge: pendingTicketsCount,
      group: "Theo dõi gửi xe",
    },
    {
      id: "gate-history",
      path: "/app/gate-history",
      label: "Lịch sử qua cổng",
      icon: Camera,
      group: "Theo dõi gửi xe",
    },
    {
      id: "receipts",
      path: "/app/receipts",
      label: "Biên lai & SePay",
      icon: ReceiptText,
      badge: pendingPaymentsCount,
      group: "Thanh toán & Cá nhân",
    },
    {
      id: "vehicles",
      path: "/app/vehicles",
      label: "Ô tô của tôi",
      icon: CarFront,
      group: "Thanh toán & Cá nhân",
    },
  ];

  return (
    <AppShell
      portalLabel="Khách hàng · Đặt chỗ ô tô"
      navItems={navItems}
      activeId={activeTab}
      updatedAt={updatedAt}
      loading={loading}
      onRefresh={() => void loadData()}
    >
      {paymentMatch ? (
        <PaymentReceiptPage
          paymentId={paymentMatch[1]}
          onChanged={refreshInBackground}
        />
      ) : loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadData()} />
      ) : activeTab === "overview" ? (
        <UserOverviewPage
          lots={lots}
          vehicles={vehicles}
          reservations={reservations}
          sessions={sessions}
          payments={payments}
        />
      ) : activeTab === "sessions" ? (
        <MyTicketsPage
          reservations={reservations}
          sessions={sessions}
          gateEvents={gateEvents}
          section="sessions"
          onChanged={refreshInBackground}
        />
      ) : activeTab === "tickets" ? (
        <MyTicketsPage
          reservations={reservations}
          sessions={sessions}
          gateEvents={gateEvents}
          section="tickets"
          onChanged={refreshInBackground}
        />
      ) : activeTab === "gate-history" ? (
        <MyTicketsPage
          reservations={reservations}
          sessions={sessions}
          gateEvents={gateEvents}
          section="gate-history"
          onChanged={refreshInBackground}
        />
      ) : activeTab === "receipts" ? (
        <MyReceiptsPage payments={payments} />
      ) : activeTab === "vehicles" ? (
        <MyVehiclesPage vehicles={vehicles} onChanged={refreshInBackground} />
      ) : (
        <BookingPage
          lots={lots}
          vehicles={vehicles}
          onChanged={refreshInBackground}
        />
      )}
    </AppShell>
  );
}
