"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  Bar, BarChart, CartesianGrid, LineChart, Line, PieChart, Pie, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { CalendarDays, ChartColumn, ChartNoAxesCombined, Clock3, Flame, Grid2X2, Trophy } from "lucide-react";
import { z } from "zod";
import { Empty, Field, PageHeader } from "@/components/ui";
import { addDays, duration, formatDate, today } from "@/lib/dates";
import { useHub } from "@/lib/store";
import { Metric, percent } from "./academics/shared";
import { reportFor } from "./academics/report";
import "./academics/academics.css";

const calendarRange = z.object({ start:z.iso.date(), end:z.iso.date() }).refine(r => r.start <= r.end);
const tipProps = {
  contentStyle:{backgroundColor:"var(--surface)",border:"1px solid var(--line)",borderRadius:6,fontSize:12},
  labelStyle:{color:"var(--text)"}, itemStyle:{color:"var(--text)"},
};
const axis = { tick:{fill:"var(--muted)", fontSize:11}, tickLine:false, axisLine:false };

function Chart({ title, empty, children }: { title: string; empty:boolean; children:ReactNode }) {
  const { t } = useHub();
  return <section className="panel stack acad-report" aria-label={title}>
    <h2>{title}</h2>
    {empty ? <Empty icon={ChartColumn} title={t("No records in this period","这段时间内没有记录")}/> : children}
  </section>;
}

function Donut({ rows, total, format, ring }: {
  rows: { name:string; fill:string; amount:number }[]; total:string; format:(amount:number)=>string; ring?:boolean;
}) {
  return <div className="acad-pie">
    <div className="acad-pie-chart">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <PieChart>
          <Pie data={rows} dataKey="amount" nameKey="name" outerRadius="90%" innerRadius={ring ? "68%" : 0}
            startAngle={90} endAngle={-270} stroke="var(--surface)" strokeWidth={2} isAnimationActive={false}/>
          <Tooltip {...tipProps} formatter={value => format(Number(value))}/>
        </PieChart>
      </ResponsiveContainer>
      {ring && <strong>{total}</strong>}
    </div>
    <div className="acad-legend">
      {rows.map((item,i) => <div key={i} className="between">
        <span><i style={{backgroundColor:item.fill}}/>{item.name}</span>
        <strong>{format(item.amount)}</strong>
      </div>)}
    </div>
  </div>;
}

function Report({ start, end }: { start:string; end:string }) {
  const { t, data } = useHub();
  const { stats, series, step, performance, distribution, average, due, done } =
    useMemo(() => reportFor(data,start,end),[data,start,end]);
  const dateLabel = (key:string) => formatDate(key,data.profile.timezone,data.profile.locale,{ month:"short",day:"numeric" });
  const timeLabel = (seconds:number) => duration(seconds,data.profile.locale);
  const target = performance.some(row => row.target !== null);
  const bars = series.map(bar => ({ ...bar, title:step === 1 ? dateLabel(bar.date) : `${dateLabel(bar.date)} – ${dateLabel(bar.until)}` }));
  return <>
    <div className="acad-metrics">
      <Metric icon={Clock3} label={t("Study time","学习时长")} tone="mint" value={timeLabel(stats.seconds)}/>
      <Metric icon={CalendarDays} label={t("Active days","活跃天数")} tone="blue" value={stats.activeDays}/>
      <Metric icon={Grid2X2} label={t("Contributions","贡献次数")} tone="lilac" value={stats.total}/>
      <Metric icon={ChartNoAxesCombined} label={t("Average grade","平均成绩")} tone="peach" value={percent(average)}/>
    </div>
    <div className="acad-wrap acad-streak">
      <span className="row"><Flame size={16}/>{t("Current streak","当前连续天数")} <strong>{stats.currentStreak}</strong></span>
      <span className="row"><Trophy size={16}/>{t("Longest streak","最长连续天数")} <strong>{stats.longestStreak}</strong></span>
    </div>
    <div className="grid2">
      <Chart title={step === 1 ? t("Daily study hours","每日学习时长") : step === 7 ? t("Weekly study hours","每周学习时长") :
        t(`Hours per ${step / 7} weeks`, `每 ${step / 7} 周学习时长`)} empty={!stats.seconds}>
        <ResponsiveContainer height={220} minWidth={0}>
          <BarChart data={bars} margin={{ top:8, right:14, bottom:4, left:0 }}>
            <CartesianGrid stroke="var(--line)" vertical={false}/>
            <XAxis {...axis} dataKey="date" tickFormatter={dateLabel} minTickGap={15}/>
            <YAxis {...axis} width={data.profile.locale === "zh" ? 62 : 40} tickFormatter={n => `${+Number(n).toFixed(2)}${t("h","小时")}`}/>
            <Tooltip {...tipProps} cursor={{ fill:"var(--hover)" }}
              labelFormatter={(_,items) => items[0]?.payload.title} formatter={n=>timeLabel(Math.round(Number(n)*3600))}/>
            <Bar dataKey="hours" name={t("Study time","学习时长")} maxBarSize={32} fill="var(--mint)" radius={[4,4,0,0]} isAnimationActive={false}/>
          </BarChart>
        </ResponsiveContainer>
      </Chart>
      <Chart title={t("Course performance","课程表现")} empty={!performance.length}>
        <ResponsiveContainer height={220} minWidth={0}>
          <LineChart data={performance} margin={{ top:8, right:20, bottom:4, left:0 }}>
            <CartesianGrid stroke="var(--line)" vertical={false}/>
            <XAxis {...axis} dataKey="code" tickFormatter={s => s.length > 9 ? `${s.slice(0,8)}…` : s} minTickGap={14}/>
            <YAxis {...axis} width={42} domain={[0,100]} tickFormatter={n => `${n}%`}/>
            <Tooltip {...tipProps} formatter={n => percent(Number(n))}/>
            <Line dataKey="grade" name={t("Grade","成绩")} stroke="var(--lilac)" strokeWidth={2.5} dot={{ r:4 }} isAnimationActive={false}/>
            {target && <Line dataKey="target" name={t("Target","目标")} stroke="var(--peach)" strokeDasharray="4 4" isAnimationActive={false}/>}
          </LineChart>
        </ResponsiveContainer>
        <div className="acad-wrap acad-legend">
          <span><i style={{backgroundColor:"var(--lilac)"}}/>{t("Grade","成绩")}</span>
          {target && <span><i style={{backgroundColor:"var(--peach)"}}/>{t("Target","目标")}</span>}
        </div>
      </Chart>
      <Chart title={t("Assignment completion","作业完成率")} empty={!due}>
        <Donut ring total={percent(due ? done*100/due : null)} format={String} rows={[
          {name:t("Completed","已完成"),amount:done,fill:"var(--mint)"},
          {name:t("Pending","待完成"),amount:due-done,fill:"var(--peach)"},
        ]}/>
      </Chart>
      <Chart title={t("Study distribution","学习时间分布")} empty={!stats.seconds}>
        <Donut total={timeLabel(stats.seconds)} format={timeLabel} rows={distribution.map(row => ({
          name: row.code || t("No course","未关联课程"), fill:row.color || "var(--muted)", amount:row.seconds,
        }))}/>
      </Chart>
    </div>
  </>;
}

export default function Analytics() {
  const { t, data } = useHub();
  const now = today(data.profile.timezone);
  const [period, setPeriod] = useState("30");
  const [start, setStart] = useState(addDays(now,-29));
  const [end, setEnd] = useState(now);
  const dates = calendarRange.safeParse(period === "custom" ? { start, end } : { start:addDays(now,1-Number(period)), end:now });
  return <div className="acad stack">
    <PageHeader title={t("Analytics","数据分析")}>
      <select value={period} onChange={e => setPeriod(e.target.value)} aria-label={t("Date range","日期范围")}>
        {[7,30,90,365].map(n => <option value={n} key={n}>{t(`Last ${n} days`,`最近 ${n} 天`)}</option>)}
        <option value="custom">{t("Custom range","自定义")}</option>
      </select>
    </PageHeader>
    {period === "custom" && <div className="acad-wrap">
      <Field label={t("From","开始日期")}><input type="date" value={start} onChange={e => setStart(e.target.value)} max={end}/></Field>
      <Field label={t("To","结束日期")}><input type="date" value={end} onChange={e => setEnd(e.target.value)} min={start}/></Field>
    </div>}
    {dates.success ? <Report {...dates.data}/> : <p className="acad-warn" role="alert">{t("Select a valid date range.","请选择有效的日期范围。")}</p>}
  </div>;
}
