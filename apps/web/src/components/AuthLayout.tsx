import type { ReactNode } from "react";
import {
  CarFront,
  CheckCircle2,
  CircleParking,
  ShieldCheck,
} from "lucide-react";

export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="auth-page">
      <section className="auth-form-side">
        <div className="auth-form-wrap">
          <a className="brand" href="/login" aria-label="Smart Parking">
            <span className="brand-mark">
              <CircleParking aria-hidden />
            </span>
            <span>Smart Parking</span>
          </a>
          {children}
          <p className="auth-footer">
            Hệ thống kiểm soát cổng &amp; bãi đỗ xe thông minh
          </p>
        </div>
      </section>

      <aside className="auth-visual" aria-label="Minh họa kiểm soát cổng barie IoT">
        <div className="visual-content">
          <p className="visual-kicker">ESP32-CAM · SEPAY · BARIE TỰ ĐỘNG</p>
          <h2>Đặt chỗ ô tô trực tuyến, thanh toán SePay, qua cổng tự động.</h2>
          <p>
            Đặt trước khung giờ, quét VietQR SePay nhận biên lai điện tử. Khi xe
            tới trước thanh chắn, ESP32-CAM nhận diện biển số và tự động mở barie.
          </p>

          <div className="parking-preview">
            <div className="parking-preview-head">
              <span>Cổng chính · Bãi đỗ ô tô IoT</span>
              <span>Sẵn sàng</span>
            </div>
            <div className="preview-grid">
              <PreviewTile
                code="ESP32-CAM"
                state="available"
                label="Chụp biển số"
              />
              <PreviewTile
                code="SePay QR"
                state="reserved"
                label="Biên lai điện tử"
              />
              <PreviewTile code="Barie" state="available" label="Tự động mở 5s" />
              <PreviewTile
                code="30A-12345"
                state="occupied"
                label="Khớp vé ô tô"
              />
            </div>
          </div>

          <div className="preview-legend">
            <span>
              <CheckCircle2 aria-hidden /> Thanh toán &amp; biên lai SePay
            </span>
            <span>
              <ShieldCheck aria-hidden /> Chặn &amp; thu phạt quá giờ
            </span>
            <span>
              <CarFront aria-hidden /> Barie ESP32 tự động
            </span>
          </div>
        </div>
      </aside>
    </main>
  );
}

function PreviewTile({
  code,
  state,
  label,
}: {
  code: string;
  state: string;
  label: string;
}) {
  return (
    <div className={`preview-spot ${state}`}>
      <span>{code}</span>
      {state === "occupied" ? (
        <CarFront aria-hidden />
      ) : (
        <CircleParking aria-hidden />
      )}
      <small>{label}</small>
    </div>
  );
}
