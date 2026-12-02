import { CircleParking, LoaderCircle, RefreshCw } from "lucide-react";

export function StatCard({
  label,
  value,
  sublabel,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  icon: typeof CircleParking;
  tone: string;
}) {
  return (
    <article className="stat-card">
      <span className={`stat-icon ${tone}`}>
        <Icon />
      </span>
      <span>
        <small>{label}</small>
        <strong>{value}</strong>
        {sublabel && <small className="stat-sublabel">{sublabel}</small>}
      </span>
    </article>
  );
}

export function PageTitle({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="page-title">
      <h1>{title}</h1>
      <p>{description}</p>
    </div>
  );
}

export function SectionHeader({
  title,
  subtitle,
  action,
  onAction,
}: {
  title: string;
  subtitle?: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="section-header">
      <div>
        <h2>{title}</h2>
        {subtitle && <small className="muted-caption">{subtitle}</small>}
      </div>
      {action && onAction && (
        <button className="text-button" type="button" onClick={onAction}>
          {action}
        </button>
      )}
    </div>
  );
}

export function Select({
  label,
  value,
  onChange,
  options,
  allLabel,
  hideEmpty = false,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  allLabel: string;
  hideEmpty?: boolean;
  disabled?: boolean;
}) {
  return (
    <label className="select-field">
      <span>{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {!hideEmpty && <option value="">{allLabel}</option>}
        {options.map((option) => (
          <option value={option.value} key={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
}: {
  icon: typeof CircleParking;
  title: string;
  description: string;
}) {
  return (
    <div className="empty-state">
      <Icon aria-hidden />
      <strong>{title}</strong>
      <p>{description}</p>
    </div>
  );
}

export function LoadingState() {
  return (
    <div className="loading-state">
      <LoaderCircle className="spin" />
      <strong>Đang tải dữ liệu</strong>
      <span>Vui lòng chờ trong giây lát.</span>
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="error-state">
      <RefreshCw />
      <strong>Không thể tải dữ liệu</strong>
      <p>{message}</p>
      <button className="primary-button" type="button" onClick={onRetry}>
        <RefreshCw /> Thử lại
      </button>
    </div>
  );
}
