export type UserRole = "USER" | "ADMIN";

export type User = {
  id: string;
  email: string;
  fullName: string;
  phone?: string | null;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
};

export type ParkingLot = {
  id: string;
  name: string;
  address: string;
  description?: string | null;
  capacity: number;
  hourlyRate: number;
  overstayRatePerHour: number;
  gracePeriodMinutes: number;
  earlyCheckInMinutes: number;
  paymentHoldMinutes: number;
  isActive: boolean;
  activeReservations: number;
  totalUpcomingReservations?: number;
  activeSessions: number;
  usedSlots: number;
  availableSlots: number;
};

export type LotAvailability = {
  lotId: string;
  lotName: string;
  isActive: boolean;
  capacity: number;
  hourlyRate: number;
  overstayRatePerHour: number;
  gracePeriodMinutes: number;
  paymentHoldMinutes: number;
  startsAt: string;
  expiresAt: string;
  durationHours: number;
  totalAmount: number;
  peakUsedSlots: number;
  availableSlots: number;
  isAvailable: boolean;
};

export type Vehicle = {
  id: string;
  ownerId: string;
  plateNumber: string;
  plateNormalized?: string;
  type: "MOTORBIKE" | "CAR" | "OTHER";
  brand?: string | null;
  color?: string | null;
  isActive: boolean;
  owner?: {
    id: string;
    fullName: string;
    email: string;
  };
};

export type AuditLogItem = {
  id: string;
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  actor?: {
    id: string;
    fullName: string;
    email: string;
    role: UserRole;
  } | null;
};

export type PaymentStatus = "NOT_REQUIRED" | "UNPAID" | "PAID";
export type PaymentType = "BOOKING" | "OVERSTAY_PENALTY";
export type PaymentTransactionStatus =
  | "PENDING"
  | "PAID"
  | "EXPIRED"
  | "CANCELLED"
  | "UNDERPAID"
  | "PAID_LATE_REFUND_REQUIRED"
  | "REFUNDED";

export type ReservationStatus =
  | "PENDING"
  | "CONFIRMED"
  | "CANCELLED"
  | "EXPIRED"
  | "CHECKED_IN"
  | "COMPLETED";

export type SepayBankInfo = {
  bankCode: string;
  accountNumber: string;
  accountName: string;
  devSimulationEnabled: boolean;
};

export type Payment = {
  id: string;
  paymentCode: string;
  receiptNumber?: string | null;
  type: PaymentType;
  status: PaymentTransactionStatus;
  userId: string;
  reservationId?: string | null;
  sessionId?: string | null;
  amount: number;
  paidAmount?: number | null;
  currency: string;
  provider: string;
  sepayTransactionId?: string | null;
  bankGateway?: string | null;
  bankAccountNumber?: string | null;
  referenceCode?: string | null;
  transferContent?: string | null;
  qrUrl?: string | null;
  expiresAt?: string | null;
  paidAt?: string | null;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  resolveNote?: string | null;
  createdAt: string;
  user?: {
    id: string;
    fullName: string;
    email: string;
    phone?: string | null;
  };
  reservation?: Reservation | null;
  session?: ParkingSession | null;
};

export type RevenueSummary = {
  bookingRevenue: number;
  penaltyRevenue: number;
  totalRevenue: number;
  todayRevenue: number;
  paidCount: number;
  pendingCount: number;
  alertCount: number;
};

export type Reservation = {
  id: string;
  userId?: string;
  vehicleId?: string;
  lotId?: string;
  status: ReservationStatus;
  paymentStatus: PaymentStatus;
  durationHours: number;
  hourlyRateSnapshot: number;
  totalAmount: number;
  isImmediate?: boolean;
  startsAt: string;
  expiresAt: string;
  paymentExpiresAt?: string | null;
  cancelledAt?: string | null;
  checkedInAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
  vehicle: Vehicle;
  lot: {
    id: string;
    name: string;
    address: string;
    capacity?: number;
    hourlyRate?: number;
    overstayRatePerHour?: number;
    gracePeriodMinutes?: number;
  };
  payments?: Payment[];
  session?: ParkingSession | null;
};

export type ParkingSession = {
  id: string;
  userId?: string;
  vehicleId?: string;
  lotId?: string;
  reservationId?: string | null;
  status: "ACTIVE" | "COMPLETED";
  checkedInAt: string;
  checkedOutAt?: string | null;
  overstayMinutes: number;
  overstayFee: number;
  overstayPaidAt?: string | null;
  lastGateId?: string | null;
  isOverstay?: boolean;
  currentOverstayMinutes?: number;
  estimatedRemainingPenalty?: number;
  notes?: string | null;
  vehicle: Vehicle;
  lot: {
    id: string;
    name: string;
    address: string;
    capacity?: number;
    overstayRatePerHour?: number;
    gracePeriodMinutes?: number;
  };
  reservation?: {
    id: string;
    status: ReservationStatus;
    paymentStatus: PaymentStatus;
    startsAt?: string;
    expiresAt?: string;
    totalAmount?: number;
  } | null;
  payments?: Payment[];
};

export type GateEvent = {
  id: string;
  gateId: string;
  lotId?: string | null;
  direction: "ENTRY" | "EXIT" | "UNKNOWN";
  source: "CAMERA" | "MANUAL";
  decision: "ALLOW" | "DENY" | "COOLDOWN";
  barrierAction: "OPEN" | "STAY_CLOSED";
  reason: string;
  plateRaw?: string | null;
  plateNormalized?: string | null;
  ocrConfidence?: number | null;
  plateSamples?: number | null;
  imageUrl?: string | null;
  reservationId?: string | null;
  sessionId?: string | null;
  paymentId?: string | null;
  actorId?: string | null;
  occurredAt: string;
  lot?: {
    id: string;
    name: string;
  } | null;
};

export type GateHardwareStatus = {
  gateId: string;
  lotId: string | null;
  deviceType?: string;
  barrierMode?: "ALL_IN_ONE" | "PAIRED";
  cameraConnected: boolean;
  cameraLastSeenAt?: string | null;
  cameraIp?: string | null;
  barrierConnected?: boolean;
  barrierLastSeenAt?: string | null;
  barrierIp?: string | null;
  arduinoConnected: boolean;
  esp32Connected?: boolean;
  arduinoPort: string | null;
  lastHeartbeatAt: string;
  lastScanAt: string | null;
  lastPlate: string | null;
  lastImageUrl?: string | null;
  stale?: boolean;
  cameraStale?: boolean;
  barrierStale?: boolean;
};

export type GateStatusResponse = {
  gates: GateHardwareStatus[];
  latestEvent: GateEvent | null;
  pendingCommands: number;
};

export type ListResponse<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
};
