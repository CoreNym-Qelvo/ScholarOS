"use client";

import { useState, type ReactNode } from "react";
import { Image as ImageIcon } from "lucide-react";
import { formatDate } from "@/lib/dates";
import { Modal } from "@/components/ui";
import { useAdmin } from "./context";

export function ErrorNotice({ message }: { message: string }) {
  if (!message) return null;
  return <div className="admin-alert error" role="alert">{message}</div>;
}

export function AdminAvatar({ src, name, large }: { src: string; name: string; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  const size = large ? 48 : 32;
  if (src && !failed) {
    return <span className="avatar admin-avatar" style={{ width: size, height: size }}>
      <img src={src} alt="" onError={() => setFailed(true)} />
    </span>;
  }
  return <span className="avatar admin-avatar" style={{ width: size, height: size, fontSize: large ? 20 : 13 }}>
    {name.trim().slice(0, 1).toUpperCase() || "S"}
  </span>;
}

export function DateTime({ value, fallback = "—" }: { value: string | null | undefined; fallback?: string }) {
  const { timezone, locale } = useAdmin();
  if (!value) return <span className="admin-muted">{fallback}</span>;
  return <span className={locale === "zh" ? "admin-nowrap" : "admin-nowrap"}>{formatDate(value, timezone, locale, {
    dateStyle: "medium", timeStyle: "short",
  })}</span>;
}

export function DateOnly({ value, fallback = "—" }: { value: string | null | undefined; fallback?: string }) {
  const { timezone, locale } = useAdmin();
  if (!value) return <span className="admin-muted">{fallback}</span>;
  return <span>{formatDate(value, timezone, locale, { dateStyle: "medium" })}</span>;
}

export function formatNumber(value: number, locale: "en" | "zh" = "en") {
  return new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en-US").format(value);
}

export function formatDuration(ms: number | null, locale: "en" | "zh" = "en") {
  if (ms == null) return "—";
  if (ms < 1000) return locale === "zh" ? `${Math.round(ms)} 毫秒` : `${Math.round(ms)} ms`;
  return locale === "zh" ? `${(ms / 1000).toFixed(2)} 秒` : `${(ms / 1000).toFixed(2)} s`;
}

export function Percent({ value, locale = "en" }: { value: number | null; locale?: "en" | "zh" }) {
  if (value == null) return <>—</>;
  return <>{new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en-US", { maximumFractionDigits: 1 }).format(value)}%</>;
}

export function ConfirmDialog({ title, children, confirmLabel, cancelLabel, danger, busy, onConfirm, onClose }: {
  title: ReactNode;
  children: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useAdmin();
  return <Modal title={title} onClose={onClose}>
    <div className="stack">
      <div className="subtle">{children}</div>
      <div className="actions end">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>{cancelLabel ?? t("Cancel", "取消")}</button>
        <button type="button" className={`btn ${danger ? "danger" : "primary"}`} onClick={onConfirm} disabled={busy}>
          {confirmLabel ?? t("Confirm", "确认")}
        </button>
      </div>
    </div>
  </Modal>;
}

export function ProviderIcon() {
  return <span className="admin-service-icon"><ImageIcon size={16} /></span>;
}
