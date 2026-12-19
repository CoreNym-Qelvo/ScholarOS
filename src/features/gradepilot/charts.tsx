"use client";

import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { ChartColumn } from "lucide-react";
import { Empty } from "@/components/ui";
import { useHub } from "@/lib/store";

export const gpTooltipProps = {
  contentStyle: { backgroundColor: "var(--surface)", border: "1px solid var(--line)", borderRadius: 6, fontSize: 12 },
  labelStyle: { color: "var(--text)" }, itemStyle: { color: "var(--text)" },
};

export const gpAxisProps = {
  tick: { fill: "var(--muted)", fontSize: 11 }, tickLine: false, axisLine: false,
};

export function GpChart({ title, note, empty, emptyTitle, children, icon: Icon = ChartColumn }: {
  title: string; note?: ReactNode; empty: boolean; emptyTitle?: string; children: ReactNode; icon?: LucideIcon;
}) {
  const { t } = useHub();
  return <section className="panel gp-chart-card" aria-label={title}>
    <div className="gp-chart-head">
      <div><h3>{title}</h3>{note && <p className="muted">{note}</p>}</div>
    </div>
    {empty
      ? <div className="gp-chart-empty"><Empty icon={Icon} title={emptyTitle ?? t("No data yet", "暂无数据")} /></div>
      : <div className="gp-chart-body">{children}</div>}
  </section>;
}

export function GpLegend({ items }: { items: Array<{ label: string; color: string }> }) {
  return <div className="gp-legend">{items.map(item => <span key={item.label}><i style={{ background: item.color }} />{item.label}</span>)}</div>;
}
