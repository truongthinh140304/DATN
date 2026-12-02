import { useMemo, useState } from "react";
import { QrCode, ReceiptText, Search } from "lucide-react";
import { EmptyState, PageTitle } from "../../components/UiPrimitives";
import type { Payment } from "../../types";
import {
  formatDateTime,
  formatVnd,
  navigate,
  paymentTransactionStatusLabel,
  paymentTypeLabel,
} from "../../utils/format";

type Props = {
  payments: Payment[];
};

export function MyReceiptsPage({ payments }: Props) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const query = search.trim().toUpperCase();
  const filtered = useMemo(
    () =>
      payments.filter((item) => {
        if (statusFilter && item.status !== statusFilter) return false;
        if (!query) return true;
        const plate =
          item.reservation?.vehicle.plateNumber ??
          item.session?.vehicle.plateNumber ??
          "";
        return (
          item.paymentCode.toUpperCase().includes(query) ||
          (item.receiptNumber ?? "").toUpperCase().includes(query) ||
          plate.toUpperCase().includes(query)
        );
      }),
    [payments, statusFilter, query],
  );

  return (
    <>
      <PageTitle
        title="Biên lai điện tử &amp; Thanh toán SePay"
        description="Tra cứu, in hoặc lưu PDF toàn bộ biên lai đặt chỗ và biên lai phạt quá giờ của bạn."
      />

      <section className="content-section">
        <div className="admin-filter-row">
          <div className="search-box">
            <Search aria-hidden />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm theo biển số, mã CK, số biên lai…"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">Tất cả giao dịch ({payments.length})</option>
            <option value="PAID">Đã thanh toán (Có biên lai)</option>
            <option value="PENDING">Chờ thanh toán</option>
            <option value="UNDERPAID">Chuyển thiếu tiền</option>
            <option value="EXPIRED">Quá hạn</option>
            <option value="REFUNDED">Đã hoàn tiền</option>
          </select>
        </div>

        {filtered.length ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Biên lai / Mã CK</th>
                  <th>Loại &amp; Biển số</th>
                  <th>Số tiền</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((pay) => {
                  const plate =
                    pay.reservation?.vehicle.plateNumber ??
                    pay.session?.vehicle.plateNumber ??
                    "—";
                  return (
                    <tr key={pay.id}>
                      <td>
                        <strong>
                          {pay.receiptNumber ?? "Chưa xuất biên lai"}
                        </strong>
                        <small className="cell-subline">
                          Mã CK: <code>{pay.paymentCode}</code> ·{" "}
                          {formatDateTime(pay.paidAt ?? pay.createdAt)}
                        </small>
                      </td>
                      <td>
                        <span className="plate-chip">{plate}</span>
                        <small className="cell-subline">
                          {paymentTypeLabel(pay.type)}
                        </small>
                      </td>
                      <td>
                        <strong>{formatVnd(pay.amount)}</strong>
                        {pay.paidAmount !== null &&
                          pay.paidAmount !== undefined && (
                            <small className="cell-subline">
                              Đã chuyển: {formatVnd(pay.paidAmount)}
                            </small>
                          )}
                      </td>
                      <td>
                        <span
                          className={`status-badge ${
                            pay.status === "PAID" || pay.status === "REFUNDED"
                              ? "available"
                              : pay.status === "PENDING"
                                ? "reserved"
                                : "occupied"
                          }`}
                        >
                          {paymentTransactionStatusLabel(pay.status)}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className={
                            pay.status === "PAID"
                              ? "secondary-button small-btn"
                              : "primary-button small-btn"
                          }
                          onClick={() => navigate(`/app/payment/${pay.id}`)}
                        >
                          {pay.status === "PAID" ? (
                            <>
                              <ReceiptText aria-hidden /> Xem / In biên lai
                            </>
                          ) : (
                            <>
                              <QrCode aria-hidden /> Mở trang thanh toán
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={ReceiptText}
            title="Chưa có giao dịch thanh toán"
            description="Sau khi đặt chỗ và thanh toán qua SePay, biên lai điện tử của bạn sẽ được lưu tại đây."
          />
        )}
      </section>
    </>
  );
}
