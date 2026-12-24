// Ba khối ở trang Tổng quan: thẻ tuần này / tháng này / cách đỉnh, bảng vốn tuần này, và R cộng dồn + từng tháng.
// Hai khối đầu tính trên mọi lệnh (đang lọc thì Dashboard ghi rõ một dòng phía trên); khối cuối theo ô lọc của trang.
import { useMemo, useState } from "react";
import { CalendarClock, ChevronRight, CornerDownRight, Scale } from "lucide-react";
import { ResponsiveContainer, ComposedChart, Area, CartesianGrid, Line, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";
import { ACCENT, GRID, LOSS, MUTED, WIN, tooltipStyle } from "../lib/constants.js";
import { dmy, Meter, SignedBar } from "./ui.jsx";
import { hasR, monthTickLabel, monthTicks, tsOf } from "../lib/groupPerf.js";
import { fmtPctVN, isWeekend, marketColor, marketDisplayOrder, marketDrawdown, marketRStats, marketsMissingNextPick, nextWeekKey, pickedTier, suggestNextTier, thisWeekKey, tierMoney } from "../lib/capital.js";
import { buildRiskCurve, closedOfUSD, dateKey, fmtMoney, fmtR, monthKey, periodAccountReport, periodEnd, periodRTrend, periodStart, shiftPeriod, todayStr } from "../lib/helpers.js";

const dm = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const tone = (v) => (v > 0 ? "win" : v < 0 ? "loss" : "");

// Vài kỳ gần nhất, mỗi vạch một kỳ; vạch cuối là kỳ đang chạy.
function PeriodBars({ items, noun }) {
  const max = Math.max(1, ...items.map((x) => Math.abs(x.rNet)));
  const up = Math.max(0, ...items.map((x) => x.rNet)), down = Math.max(0, ...items.map((x) => -x.rNet));
  const H = 40, k = H / (up + down || max), zero = up * k;
  return (
    <span className="ov-bars">
      <svg width={items.length * 22} viewBox={`0 0 ${items.length * 22} ${H + 14}`} role="img" aria-label={items.map((x) => `${x.label}: ${fmtR(x.rNet)}`).join(", ")}>
        <line x1={0} x2={items.length * 22} y1={zero + 0.5} y2={zero + 0.5} stroke={GRID} />
        {items.map((x, i) => {
          const h = Math.max(x.count ? 1.5 : 0, Math.abs(x.rNet) * k);
          const last = i === items.length - 1;
          return (
            <g key={x.from}>
              <rect x={i * 22 + 3} y={x.rNet >= 0 ? zero - h : zero} width={14} height={h} rx={2} fill={x.rNet >= 0 ? WIN : LOSS} opacity={last ? 1 : 0.45} />
              <rect x={i * 22} y={0} width={22} height={H + 14} fill="transparent"><title>{`${noun} ${x.label}: ${fmtR(x.rNet)} · ${x.count} lệnh`}</title></rect>
              {i === 0 || last ? <text x={last ? i * 22 + 10 : 0} y={H + 12} fontSize={10} textAnchor={last ? "middle" : "start"} fill={MUTED}>{last ? "nay" : x.label}</text> : null}
            </g>
          );
        })}
      </svg>
    </span>
  );
}

function PeriodCard({ mode, trades, resources, onOpen }) {
  const start = periodStart(mode, todayStr());
  const { total, prev, trend } = useMemo(() => {
    const before = shiftPeriod(mode, start, -1);
    return {
      total: periodAccountReport(trades, resources, start, periodEnd(mode, start)).total,
      prev: periodAccountReport(trades, resources, before, periodEnd(mode, before)).total,
      trend: periodRTrend(trades, resources, mode, start, mode === "week" ? 8 : 6),
    };
  }, [trades, resources, mode, start]);
  const noun = mode === "week" ? "Tuần" : "Tháng";
  return (
    <button type="button" className={`streak-now-card perf-card ${tone(total.rNet)}`} onClick={() => onOpen(mode)}>
      <span className="streak-now-label">{noun} này{mode === "week" ? ` · ${dm(start)} – ${dm(periodEnd(mode, start))}` : ` · T${Number(start.slice(5, 7))}`}</span>
      <span className={`streak-now-value ${total.count ? `text-${tone(total.rNet) || "dim"}` : "is-word"}`}>{total.count ? fmtR(total.rNet) : "Chưa đóng lệnh"}</span>
      <span className="streak-now-sub">
        {total.count ? <><b>{total.count}</b> lệnh: <b>{total.wins}</b> thắng, <b>{total.losses}</b> thua · <b>{fmtMoney(total.profit, "USD")}</b></> : "Lệnh đang giữ chưa tính vào đây."}
      </span>
      <PeriodBars items={trend} noun={noun} />
      <span className="streak-now-note">{noun} trước <b>{prev.count ? fmtR(prev.rNet) : "không có lệnh"}</b></span>
    </button>
  );
}

function PeakCard({ trades, resources, onOpen }) {
  const risk = useMemo(() => buildRiskCurve(closedOfUSD(trades, resources)), [trades, resources]);
  const { open, currentDD: dd, deepest } = risk;
  if (!risk.total) {
    return (
      <div className="streak-now-card perf-card">
        <span className="streak-now-label">Đang cách đỉnh</span>
        <span className="streak-now-value is-word">Chưa có lệnh</span>
        <span className="streak-now-sub">Đóng lệnh đầu tiên là có số ở đây.</span>
      </div>
    );
  }
  const down = open && dd >= 0.005;
  const ratio = deepest && deepest.depth > 0 ? dd / deepest.depth : 0;
  const t = !down ? "win" : ratio >= 0.5 ? "loss" : "warn";
  return (
    <button type="button" className={`streak-now-card perf-card ${t}`} onClick={onOpen}>
      <span className="streak-now-label">Đang cách đỉnh</span>
      <span className={`streak-now-value ${down ? (t === "loss" ? "text-loss" : "text-warn") : "text-win is-word"}`}>{down ? fmtR(-dd) : "Đang ở đỉnh"}</span>
      <span className="streak-now-sub">
        {down && open.peakDate ? <>Đỉnh <b>{fmtR(open.peak)}</b> ngày {dm(open.peakDate)}, đã {risk.total - open.peakI} lệnh chưa lên đỉnh mới</> : down ? <>Tính từ lúc bắt đầu, đã {risk.total} lệnh chưa lên trên 0R</> : <>R cộng dồn <b>{fmtR(risk.cumR)}</b></>}
      </span>
      {down ? <Meter ratio={ratio} tone={t} /> : null}
      {deepest ? (
        <span className="streak-meter-cap">
          {down ? <span>{Math.round(ratio * 100)}% của đợt sâu nhất</span> : null}
          <span>Sâu nhất từng có: <b>{fmtR(-deepest.depth)}</b></span>
        </span>
      ) : null}
    </button>
  );
}

export function NowCards({ trades, resources, onOpenReport, onOpenStreaks }) {
  return (
    <div className="perf-now ov-now">
      <PeriodCard mode="week" trades={trades} resources={resources} onOpen={onOpenReport} />
      <PeriodCard mode="month" trades={trades} resources={resources} onOpen={onOpenReport} />
      <PeakCard trades={trades} resources={resources} onOpen={onOpenStreaks} />
    </div>
  );
}

// Mỗi mảng vốn một dòng, cột thẳng hàng nên liếc dọc là so được.
export function CapitalTable({ plan, trades, resources, onOpen }) {
  const today = todayStr();
  const week = thisWeekKey(today), nextWeek = nextWeekKey(today);
  const rows = useMemo(() => (plan ? marketDisplayOrder(plan, resources.accounts || []).map(({ m, parentId }) => {
    const p = pickedTier(plan, m.id, week), next = pickedTier(plan, m.id, nextWeek);
    const dd = marketDrawdown(plan, m, trades, resources);
    const stats = marketRStats(m, trades, resources.accounts || [], today, plan);
    return { m, parentId, pct: p.pct, money: p.pct === null ? null : tierMoney(m, p.pct), dd, stats, next: next.explicit ? next.pct : null, sug: suggestNextTier(plan, m, stats, dd, today) };
  }) : []), [plan, trades, resources, week, nextWeek, today]);
  if (!plan || !rows.length) return null;
  const r = (x) => (x.stats.linked && x.stats.windows.w4 && x.stats.windows.w4.n ? x.stats.windows.w4.r : 0);
  const min = Math.min(0, ...rows.map(r)), max = Math.max(0, ...rows.map(r));
  const cut = plan.ddCutPct || 12;
  const missing = isWeekend(today) ? marketsMissingNextPick(plan, today) : [];
  return (
    <>
      <div className="ov-head">
        <h3 className="block-title"><Scale size={15} /> Tuần này được đi vốn bao nhiêu <small className="mono">{dm(week)} – {dm(periodEnd("week", week))}</small></h3>
        {missing.length ? <span className="cap-summary-due"><CalendarClock size={12} /> Chưa chọn mức tuần sau: {missing.map((m) => m.name).join(", ")}</span> : null}
        <button type="button" className="cap-summary-open" onClick={onOpen}>Mở bảng phân bổ <ChevronRight size={13} /></button>
      </div>
      <div className="table-wrap perf-wrap">
        <table className="table perf-table ov-cap">
          <thead><tr><th>Mảng</th><th>Mức và 1R</th><th>Tuần này</th><th className="ov-wide">4 tuần</th><th title="Vốn đang thấp hơn đỉnh bao nhiêu %">Cách đỉnh</th><th className="ov-wide">Để ý</th></tr></thead>
          <tbody>
            {rows.map(({ m, parentId, pct, money, dd, stats, next, sug }) => {
              const { w1, w2, w4 } = stats.windows;
              const c = marketColor(m, resources.accounts);
              const move = sug && (sug.action === "up" || sug.action === "down") ? sug : null;
              const notes = [
                dd.level !== "ok" ? <span key="dd" className={`perf-tag ${dd.level === "cut" ? "bad" : "warn"}`}>{dd.level === "cut" ? "Nên giảm risk" : "Sụt nhiều"}</span> : null,
                next !== null ? <span key="next" className="perf-tag" title="Bạn đã chọn mức này cho tuần sau">Tuần sau: {fmtPctVN(next)} ✓</span>
                  : move ? <span key="move" className={`perf-tag ${move.action === "up" ? "ok" : "bad"}`} title="Gợi ý theo kết quả gần đây, bạn chọn ở bảng phân bổ">Tuần sau nên {move.action === "up" ? "▲" : "▼"} {fmtPctVN(move.pct)}</span> : null,
                pct !== null && pct === m.holdTier ? <span key="hold" className="perf-tag warn">Cầm chừng</span> : null,
                dd.lossStreak >= 2 ? <span key="run" className="ov-none">thua {dd.lossStreak} lệnh liền</span> : null,
              ].filter(Boolean);
              return (
                <tr data-open key={m.id} onClick={onOpen}>
                  <td className="perf-name"><button type="button" onClick={(e) => { e.stopPropagation(); onOpen(); }}>
                    {parentId ? <CornerDownRight size={12} className="cap-child-mark" /> : <i className="acct-dot" style={{ background: c || MUTED }} />} {m.name}</button>{m.side ? <small className="cap-side-tag">phụ</small> : null}{notes.length ? <div className="ov-note ov-narrow">{notes}</div> : null}</td>
                  <td className="mono"><b className="ov-pct">{fmtPctVN(pct)}</b> <span className="ov-1r">{money === null ? "—" : fmtMoney(money, m.currency)}</span></td>
                  <td className={`mono ${w1.n ? `text-${tone(w1.r) || "dim"}` : "ov-none"}`}>{w1.n ? fmtR(w1.r) : "—"}</td>
                  <td className="ov-wide" title={w2.n ? `2 tuần: ${fmtR(w2.r)}` : undefined}>{w4.n ? <SignedBar value={w4.r} min={min} max={max} /> : <span className="ov-none">—</span>}</td>
                  <td><span className={`ov-dd ov-dd-${dd.level}`}><i><b style={{ width: `${Math.min(100, (dd.pct / cut) * 100)}%` }} /></i><span className="mono">{fmtPctVN(dd.pct, 1)}</span></span></td>
                  <td className="ov-note ov-wide">{notes}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function CurveTip({ active, payload }) {
  if (!active || !payload || !payload.length) return null;
  const p = payload[0].payload;
  if (!p.date) return null;
  return (
    <div style={{ ...tooltipStyle, padding: "8px 10px", lineHeight: 1.6 }}>
      <div style={{ color: MUTED }}>{dmy(p.date)}</div>
      <div><b>{fmtR(p.cumR)}</b> cộng dồn</div>
      {p.dd < -0.005 ? <div>cách đỉnh <b>{fmtR(p.dd)}</b></div> : <div>đang ở đỉnh</div>}
    </div>
  );
}

// Bảng chứ không phải biểu đồ cột: có tháng lỗ R mà vẫn lời tiền, và số lệnh mỗi tháng chênh nhau gấp đôi.
const MONTHS_SHOWN = 6;
function MonthTable({ closed, currency, picked, onPick }) {
  const [all, setAll] = useState(false);
  const months = useMemo(() => {
    const m = new Map();
    closed.forEach((x) => {
      const k = monthKey(dateKey(x.t));
      const o = m.get(k) || { k, r: 0, pnl: 0, n: 0, w: 0 };
      o.n += 1; o.pnl += x.r.profit;
      if (hasR(x)) o.r += x.r.rr;
      if (x.r.outcome === "win") o.w += 1;
      m.set(k, o);
    });
    return [...m.values()].sort((a, b) => b.k.localeCompare(a.k));
  }, [closed]);
  const min = Math.min(0, ...months.map((m) => m.r)), max = Math.max(0, ...months.map((m) => m.r));
  const deep = months.findIndex((m) => m.k === picked) >= MONTHS_SHOWN; // đang chọn một tháng cũ thì phải thấy dòng đó để bấm bỏ
  return (
    <>
      <div className="table-wrap perf-wrap">
        <table className="table perf-table ov-months">
          <thead><tr><th>Tháng</th><th>R</th><th>Tiền</th><th>Lệnh</th><th>Thắng</th></tr></thead>
          <tbody>
            {(all || deep ? months : months.slice(0, MONTHS_SHOWN)).map((m) => (
              <tr data-open key={m.k} className={picked === m.k ? "is-on" : ""} onClick={() => onPick(m.k)}>
                <td className="perf-name"><button type="button" aria-pressed={picked === m.k} onClick={(e) => { e.stopPropagation(); onPick(m.k); }}>T{Number(m.k.slice(5))}/{m.k.slice(2, 4)}</button></td>
                <td><SignedBar value={m.r} min={min} max={max} /></td>
                <td className={`mono ${m.pnl ? `text-${tone(m.pnl)}` : ""}`}>{fmtMoney(m.pnl, currency)}</td>
                <td className="mono">{m.n}</td>
                <td className="mono">{Math.round((m.w / m.n) * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {months.length > MONTHS_SHOWN && (all || !deep) ? <button type="button" className="ov-more" onClick={() => setAll(!all)}>{all ? "Thu gọn" : `Xem đủ ${months.length} tháng`}</button> : null}
    </>
  );
}

// closed = lệnh đang lọc; all = cùng tài khoản, nhóm tài sản nhưng đủ mọi tháng (bảng bên phải luôn hiện đủ để bấm qua lại).
export function RiskCurveRow({ closed, all, currency, month, onMonth }) {
  const curve = useMemo(() => {
    const byDay = new Map();
    buildRiskCurve(closed).points.forEach((p) => { if (p.date) byDay.set(p.date, p); });
    return [...byDay.values()].map((p) => ({ ...p, ts: tsOf(p.date), gap: [p.cumR, p.peak] }));
  }, [closed]);
  const from = curve.length ? curve[0].ts : 0, to = curve.length ? curve[curve.length - 1].ts : 0;
  const last = curve[curve.length - 1];
  return (
    <div className="chart-row ov-charts" style={{ marginTop: 14 }}>
      <div className="chart-card">
        <div className="chart-head">
          <span className="chart-title">R cộng dồn{last ? `: ${fmtR(last.cumR)}` : ""}</span>
          <span className="chart-sub">{last ? "Phần tô đỏ là khoảng đang thấp hơn đỉnh cũ. Mỗi lệnh thua đủ là −1R." : "Không có lệnh nào đóng trong khoảng thời gian đang chọn."}</span>
        </div>
        {last ? <div style={{ width: "100%", height: 250 }}>
          <ResponsiveContainer>
            <ComposedChart data={curve} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="ts" type="number" scale="time" domain={[from, to]} ticks={monthTicks(from, to)} tickFormatter={monthTickLabel} tick={{ fontSize: 10.5, fill: MUTED }} />
              <YAxis tick={{ fontSize: 10.5, fill: MUTED }} width={46} tickFormatter={(v) => `${v}R`} />
              <ReferenceLine y={0} stroke={MUTED} />
              <Tooltip content={<CurveTip />} cursor={{ stroke: MUTED, strokeWidth: 1 }} />
              <Area type="linear" dataKey="gap" stroke="none" fill={LOSS} fillOpacity={0.16} isAnimationActive={false} activeDot={false} />
              <Line type="linear" dataKey="cumR" stroke={ACCENT} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div> : null}
      </div>
      <div className="chart-card ov-month-card">
        <div className="chart-head">
          <span className="chart-title">Từng tháng</span>
          <span className="chart-sub">Luôn đủ mọi tháng. Bấm một tháng để xem riêng tháng đó, bấm lại để bỏ.</span>
        </div>
        <MonthTable closed={all} currency={currency} picked={month} onPick={onMonth} />
      </div>
    </div>
  );
}
