export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ?? "http://localhost:4000";
const TOKEN_KEY = "smart-parking.access-token";

type ApiErrorBody = {
  error?: {
    message?: string;
    details?: unknown;
  };
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function getAccessToken() {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setAccessToken(token: string) {
  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearAccessToken() {
  sessionStorage.removeItem(TOKEN_KEY);
}

export function resolveAssetUrl(assetPath?: string | null): string | null {
  if (!assetPath) return null;
  const full = /^https?:\/\//i.test(assetPath)
    ? assetPath
    : `${API_BASE_URL.replace(/\/+$/, "")}/${assetPath.replace(/^\/+/, "")}`;
  const token = getAccessToken();
  if (token && assetPath.includes("/api/gate/events/")) {
    const separator = full.includes("?") ? "&" : "?";
    return `${full}${separator}token=${encodeURIComponent(token)}`;
  }
  return full;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getAccessToken();
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  if (options.body) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  } catch {
    throw new ApiError(
      0,
      "Không thể kết nối máy chủ. Hãy kiểm tra API và thử lại.",
    );
  }

  const body = (await response.json().catch(() => ({}))) as T & ApiErrorBody;
  if (!response.ok) {
    if (response.status === 401 && path !== "/api/auth/login") {
      window.dispatchEvent(new Event("auth:expired"));
    }
    throw new ApiError(
      response.status,
      body.error?.message ?? "Yêu cầu không thể hoàn tất.",
      body.error?.details,
    );
  }
  return body;
}

export function friendlyError(error: unknown) {
  if (!(error instanceof ApiError))
    return "Đã có lỗi xảy ra. Vui lòng thử lại.";
  if (error.status === 401) return "Email hoặc mật khẩu không chính xác.";
  const businessMessages: Record<string, string> = {
    "Start time cannot be in the past":
      "Thời gian bắt đầu không được nằm trong quá khứ.",
    "Cannot book more than 30 days in advance":
      "Chỉ hỗ trợ đặt chỗ trước tối đa 30 ngày.",
    "Maximum reservation duration is 24 hours":
      "Thời lượng mỗi lượt đặt tối đa là 24 giờ.",
    "Cannot create an already expired reservation":
      "Thời gian kết thúc đặt chỗ phải còn hiệu lực.",
    "Reservation expiry must be after start time":
      "Thời gian kết thúc phải sau thời gian bắt đầu.",
    "Reservation is not valid for check-in":
      "Đặt chỗ chưa tới giờ, đã hết hạn hoặc không còn hiệu lực.",
    "Reservation payment is pending":
      "Lượt đặt chỗ này chưa hoàn tất thanh toán online.",
    "Parking lot only accepts cars": "Bãi xe hiện chỉ nhận phương tiện là Ô tô.",
    "Vehicle is inactive": "Phương tiện đã ngừng hoạt động.",
    "Parking location is inactive": "Bãi xe đã ngừng hoạt động.",
    "Parking lot is full": "Bãi xe đã hết chỗ trống.",
    "Reservation lot is full":
      "Bãi xe đã hết chỗ trống trong khung giờ bạn chọn.",
    "Vehicle has an unpaid pending reservation. Complete or cancel it first":
      "Xe này đang có đơn đặt chỗ chưa thanh toán. Hãy thanh toán hoặc hủy đơn cũ trước.",
    "Vehicle already has an active reservation or parking session":
      "Xe này đã có vé trùng khung giờ hoặc đang gửi trong bãi.",
    "Cannot cancel a paid reservation after its start time":
      "Không thể hủy vé đã thanh toán sau khi đã tới giờ hiệu lực.",
    "Invalid license plate format":
      "Biển số xe chưa đúng định dạng hợp lệ.",
    "Invalid Vietnamese license plate format":
      "Biển số ô tô chưa đúng chuẩn Việt Nam (ví dụ: 30A-12345 hoặc 51H-678.90).",
    "License plate is already registered by another account":
      "Biển số ô tô này đã được đăng ký bởi một tài khoản khác.",
    "Vehicle with this license plate already exists":
      "Biển số xe này đã tồn tại trong tài khoản của bạn.",
    "Vehicle has booking history and cannot be deleted; deactivate it instead":
      "Xe đã có lịch sử đặt chỗ/biên lai nên không thể xóa; hãy chọn Tạm ẩn để giữ nguyên biên lai cũ.",
    "Session is not overstaying or penalty is already paid":
      "Phiên gửi xe chưa quá giờ hoặc phí phạt đã được thanh toán.",
    "Only underpaid or late-refund payments can be resolved":
      "Chỉ hỗ trợ đối soát các giao dịch chuyển thiếu tiền hoặc chuyển muộn cần hoàn tiền.",
    "Parking lot capacity cannot be smaller than active vehicles and reservations":
      "Sức chứa không thể nhỏ hơn số xe đang gửi và đang đặt hiện tại.",
    "Session is already completed": "Phiên gửi xe đã hoàn tất.",
    "Session has already changed":
      "Phiên gửi xe vừa thay đổi. Vui lòng tải lại.",
    "Reservation has already changed":
      "Đặt chỗ vừa thay đổi. Vui lòng tải lại.",
    "Payment simulation is disabled in production mode":
      "Chế độ giả lập thanh toán đã bị tắt trên server thật.",
  };
  if (businessMessages[error.message]) return businessMessages[error.message];
  if (error.status === 409)
    return "Thông tin đã tồn tại hoặc vị trí không còn trống.";
  if (error.status === 400)
    return "Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.";
  return error.message;
}
