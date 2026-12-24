// Tổng quan: mở web ra là trả lời ngay "tuần này sao, đang cách đỉnh bao xa, còn việc gì, được đi vốn bao nhiêu".
// Con số chi tiết gom vào một bảng ở cuối; muốn soi sâu thì bấm sang đúng trang riêng.
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, CornerDownRight, GraduationCap, LayoutDashboard, Map as MapIcon, Scale } from "lucide-react";
import { ResponsiveContainer, ComposedChart, Area, CartesianGrid, Line, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";
import { ACCENT, GRADE_OPTIONS, GRID, LOSS, MUTED, WIN, tooltipStyle } from "../lib/constants.js";
import { RiskAlertBanner } from "./ui.jsx";
import { DashboardFilters } from "./Dashboard.jsx";
import { dmy, SignedBar, VIEWS } from "./GroupPerf.jsx";
import { JournalTable } from "./JournalTable.jsx";
import { Meter } from "./Streaks.jsx";
import { useAssetFilter } from "../lib/assetGroups.js";
import { useKeptFilters } from "../lib/useBackNav.js";
import { hasR, monthTickLabel, monthTicks, perfRows, symbolNames, tsOf } from "../lib/groupPerf.js";
import { fmtPctVN, isWeekend, marketColor, marketDisplayOrder, marketDrawdown, marketRStats, marketsMissingNextPick, pickedTier, suggestNextTier, thisWeekKey, tierMoney } from "../lib/capital.js";
import { gradeOf, accountFamily, avgPillarScore, awaitingJournal, buildRiskCurve, closedOf, closedOfUSD, computeAdvancedMetrics, computeRiskAlerts, corePlanItems, dateKey, fmtHold, fmtMoney, fmtR, freshFromBroker,
  inRange, lessonLevel, monthKey, openTradeIssues, periodAccountReport, periodEnd, periodRTrend, periodStart, readLocalUi, shiftPeriod, todayStr, writeLocalUi } from "../lib/helpers.js";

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

function TodoCard({ trades, problemLogs, capitalPlan, onGo }) {
  const wait = useMemo(() => trades.filter(awaitingJournal).length, [trades]);
  const fresh = useMemo(() => trades.filter(freshFromBroker).length, [trades]);
  const issues = useMemo(() => trades.reduce((s, t) => s + openTradeIssues(t).length, 0) + (problemLogs || []).filter((p) => !p.resolved).length, [trades, problemLogs]);
  const today = todayStr();
  const picks = capitalPlan && isWeekend(today) ? marketsMissingNextPick(capitalPlan, today).length : 0;
  const list = [
    fresh ? { n: fresh, text: "lệnh mới vào, chưa điền", go: "journal", id: "fresh" } : null,
    wait ? { n: wait, text: "lệnh đã đóng, chờ ghi nốt", go: "journal" } : null,
    issues ? { n: issues, text: "vấn đề chưa xử lý", go: "issues" } : null,
    picks ? { n: picks, text: "mức vốn tuần sau chưa chọn", go: "capitalplan" } : null,
  ].filter(Boolean);
  return (
    <div className={`streak-now-card ${list.length ? "warn" : "win"}`}>
      <span className="streak-now-label">Việc cần làm</span>
      {list.length ? (
        <span className="ov-todo">
          {list.map((x) => (
            <button key={x.id || x.go} type="button" onClick={() => onGo(x.go)}><b>{x.n}</b><span>{x.text}</span><ChevronRight size={14} /></button>
          ))}
        </span>
      ) : <><span className="streak-now-value text-win is-word">Xong hết</span><span className="streak-now-sub">Không còn lệnh chờ ghi hay vấn đề nào.</span></>}
    </div>
  );
}

// Mỗi mảng vốn một dòng, cột thẳng hàng nên liếc dọc là so được.
function CapitalTable({ plan, trades, resources, onOpen }) {
  const today = todayStr();
  const week = thisWeekKey(today);
  const rows = useMemo(() => (plan ? marketDisplayOrder(plan, resources.accounts || []).map(({ m, parentId }) => {
    const p = pickedTier(plan, m.id, week);
    const dd = marketDrawdown(plan, m, trades, resources);
    const stats = marketRStats(m, trades, resources.accounts || [], today, plan);
    return { m, parentId, pct: p.pct, money: p.pct === null ? null : tierMoney(m, p.pct), dd, stats, sug: suggestNextTier(plan, m, stats, dd, today) };
  }) : []), [plan, trades, resources, week, today]);
  if (!plan || !rows.length) return null;
  const r = (x) => (x.stats.linked && x.stats.windows.w4 && x.stats.windows.w4.n ? x.stats.windows.w4.r : 0);
  const min = Math.min(0, ...rows.map(r)), max = Math.max(0, ...rows.map(r));
  const cut = plan.ddCutPct || 12;
  return (
    <>
      <div className="ov-head">
        <h3 className="block-title"><Scale size={15} /> Tuần này được đi vốn bao nhiêu</h3>
        <button type="button" className="cap-summary-open" onClick={onOpen}>Mở bảng phân bổ <ChevronRight size={13} /></button>
      </div>
      <div className="table-wrap perf-wrap">
        <table className="table perf-table ov-cap">
          <thead><tr><th>Mảng</th><th>Mức và 1R</th><th>Tuần này</th><th className="ov-wide">4 tuần</th><th title="Vốn đang thấp hơn đỉnh bao nhiêu %">Cách đỉnh</th><th className="ov-wide">Để ý</th></tr></thead>
          <tbody>
            {rows.map(({ m, parentId, pct, money, dd, stats, sug }) => {
              const w1 = stats.windows.w1, w4 = stats.windows.w4;
              const c = marketColor(m, resources.accounts);
              const move = sug && (sug.action === "up" || sug.action === "down") ? sug : null;
              const notes = [
                dd.level !== "ok" ? <span key="dd" className={`perf-tag ${dd.level === "cut" ? "bad" : "warn"}`}>{dd.level === "cut" ? "Nên giảm risk" : "Sụt nhiều"}</span> : null,
                move ? <span key="move" className={`perf-tag ${move.action === "up" ? "ok" : "bad"}`}>Tuần sau {move.action === "up" ? "▲" : "▼"} {fmtPctVN(move.pct)}</span> : null,
                dd.lossStreak >= 3 ? <span key="run" className="ov-none">thua {dd.lossStreak} lệnh liền</span> : null,
              ].filter(Boolean);
              return (
                <tr data-open key={m.id} onClick={onOpen}>
                  <td className="perf-name"><button type="button" onClick={(e) => { e.stopPropagation(); onOpen(); }}>
                    {parentId ? <CornerDownRight size={12} className="cap-child-mark" /> : <i className="acct-dot" style={{ background: c || MUTED }} />} {m.name}</button>{notes.length ? <div className="ov-note ov-narrow">{notes}</div> : null}</td>
                  <td className="mono"><b className="ov-pct">{fmtPctVN(pct)}</b> <span className="ov-1r">{money === null ? "—" : fmtMoney(money, m.currency)}</span></td>
                  <td className={`mono ${w1.n ? `text-${tone(w1.r) || "dim"}` : "ov-none"}`}>{w1.n ? fmtR(w1.r) : "—"}</td>
                  <td className="ov-wide">{w4.n ? <SignedBar value={w4.r} min={min} max={max} /> : <span className="ov-none">—</span>}</td>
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
  return (
    <>
      <div className="table-wrap perf-wrap">
        <table className="table perf-table ov-months">
          <thead><tr><th>Tháng</th><th>R</th><th>Tiền</th><th>Lệnh</th><th>Thắng</th></tr></thead>
          <tbody>
            {(all ? months : months.slice(0, MONTHS_SHOWN)).map((m) => (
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
      {months.length > MONTHS_SHOWN ? <button type="button" className="ov-more" onClick={() => setAll(!all)}>{all ? "Thu gọn" : `Xem đủ ${months.length} tháng`}</button> : null}
    </>
  );
}

const LENSES = [
  { id: "setupSide", label: "Kiểu lệnh", dim: "setup", view: "setupSide", v: () => VIEWS.setup[2] },
  { id: "symbol", label: "Mã", dim: "symbol", view: "symbol", v: () => VIEWS.symbol[0] },
  { id: "currency", label: "Đồng tiền", dim: "symbol", view: "currency", v: () => VIEWS.symbol[1] },
  { id: "weekday", label: "Thứ vào lệnh", dim: "weekday", view: "weekday", v: () => VIEWS.weekday[0] },
  { id: "hour", label: "Giờ vào lệnh", dim: "weekday", view: "hour", v: () => VIEWS.weekday[1] },
  { id: "session", label: "Phiên", dim: "weekday", view: "session", v: () => VIEWS.weekday[2] },
];

function Lenses({ closed, trades, onOpenGroup }) {
  const names = useMemo(() => symbolNames(trades), [trades]);
  const rows = useMemo(() => LENSES.map((l) => {
    const list = perfRows(closed, l.v().key).filter((r) => r.nR >= 3).sort((a, b) => b.totalR - a.totalR);
    return { ...l, best: list[0], worst: list[list.length - 1], n: list.length };
  }).filter((l) => l.n > 1), [closed]);
  if (!rows.length) return null;
  const label = (l, r) => (l.id === "symbol" && names.get(r.key) ? names.get(r.key).label : r.key);
  const m = Math.max(...rows.flatMap((l) => [Math.abs(l.best.totalR), Math.abs(l.worst.totalR)]));
  const cell = (l, r, side) => ((side === "pos" ? r.totalR < 0.005 : r.totalR > -0.005) ? (
    <td className="ov-lens ov-none">{side === "pos" ? "chưa nhóm nào lời" : "chưa nhóm nào lỗ"}</td>
  ) : (
    <td className="ov-lens">
      <button type="button" onClick={() => onOpenGroup(l.dim, r.key, l.view)}>
        <span className="ov-lens-name">{label(l, r)}<small>{r.n} lệnh</small></span>
        <span className="ov-lens-bar"><i className={side} style={{ width: `${(Math.abs(r.totalR) / m) * 100}%` }} /></span>
        <b className="mono">{fmtR(r.totalR)}</b>
      </button>
    </td>
  ));
  return (
    <>
      <h3 className="block-title">Lời nhờ đâu, mất vì đâu</h3>
      <div className="table-wrap perf-wrap">
        <table className="table perf-table ov-lens-table">
          <thead><tr><th>Nhìn theo</th><th>Mang về <span className="ov-wide-in">nhiều nhất</span></th><th>Làm mất <span className="ov-wide-in">nhiều nhất</span></th></tr></thead>
          <tbody>{rows.map((l) => <tr key={l.id}><td className="perf-name">{l.label}</td>{cell(l, l.best, "pos")}{cell(l, l.worst, "neg")}</tr>)}</tbody>
        </table>
      </div>
    </>
  );
}

// Mọi con số cũ nằm ở đây: ba cột Tất cả / Mua / Bán thay cho 34 ô rời.
function NumbersTable({ closed, currency }) {
  const cols = useMemo(() => {
    const of = (list) => {
      const stars = list.map((x) => avgPillarScore(x.t)).filter((v) => v !== null);
      const grade = Object.fromEntries(GRADE_OPTIONS.map((g) => { const l = list.filter((x) => gradeOf(x.t) === g.id); return [g.id, { n: l.length, r: l.reduce((s, x) => s + (hasR(x) ? x.r.rr : 0), 0) }]; }));
      return { n: list.length, m: list.length ? computeAdvancedMetrics(list) : null, grade, star: stars.length ? stars.reduce((a, b) => a + b, 0) / stars.length : null,
        rated: list.filter((x) => x.t.ratingRisk > 0).length, kept: list.filter((x) => x.t.ratingRisk >= 4).length };
    };
    return [["Tất cả", of(closed)], ["Lệnh mua", of(closed.filter((x) => x.t.direction === "buy"))], ["Lệnh bán", of(closed.filter((x) => x.t.direction === "sell"))]];
  }, [closed]);
  const $ = (v) => fmtMoney(v, currency);
  const good = (v) => (v > 0 ? "text-win" : v < 0 ? "text-loss" : "");
  const groups = [
    ["Kết quả", [
      ["Số lệnh đã đóng", (c) => c.n],
      ["Lãi / lỗ (R)", (c) => fmtR(c.m.netProfitR), (c) => good(c.m.netProfitR)],
      ["Lãi / lỗ (tiền)", (c) => $(c.m.netProfit), (c) => good(c.m.netProfit)],
      ["Tỷ lệ thắng", (c) => `${c.m.winRate.toFixed(1)}%`],
      ["Trung bình mỗi lệnh (kỳ vọng)", (c) => `${fmtR(c.m.expectancyR)} · ${$(c.m.expectancyMoney)}`, (c) => good(c.m.expectancyR)],
      ["Tổng lời ÷ tổng lỗ (profit factor)", (c) => (Number.isFinite(c.m.profitFactor) ? c.m.profitFactor.toFixed(2) : "∞")],
    ]],
    ["Ăn và thua", [
      ["Lệnh thắng ăn trung bình", (c) => `${fmtR(c.m.avgWinR)} · ${$(c.m.avgWin)}`],
      ["Lệnh thua mất trung bình", (c) => `${fmtR(c.m.avgLossR)} · ${$(c.m.avgLoss)}`],
      ["Lệnh thắng lớn nhất", (c) => `${fmtR(c.m.largestWinR)} · ${$(c.m.largestWin)}`],
      ["Lệnh thua lớn nhất", (c) => `${fmtR(c.m.largestLossR)} · ${$(c.m.largestLoss)}`],
      ["Tổng lời / tổng lỗ", (c) => `${$(c.m.grossWin)} · ${$(c.m.grossLoss)}`],
    ]],
    ["Chuỗi, sụt và thời gian giữ", [
      ["Sụt sâu nhất từ đỉnh (Max DD)", (c) => `${c.m.maxDDR ? `−${c.m.maxDDR.toFixed(2)}R` : "—"} · ${$(-c.m.maxDD)}`],
      ["Chuỗi thắng / thua dài nhất", (c) => `${c.m.maxWinStreak} / ${c.m.maxLossStreak} lệnh`],
      ["Giữ lệnh thắng trung bình", (c) => fmtHold(c.m.avgHoldWin)],
      ["Giữ lệnh thua trung bình", (c) => fmtHold(c.m.avgHoldLoss)],
    ]],
    ["Tự chấm", [
      ...GRADE_OPTIONS.map((g) => [g.label, (c) => (c.grade[g.id].n ? `${c.grade[g.id].n} lệnh · ${fmtR(c.grade[g.id].r)}` : "—")]),
      ["Quản trị vốn từ 4 sao trở lên", (c) => (c.rated ? `${c.kept} / ${c.rated} lệnh` : "—")],
      ["Điểm sao trung bình (4 trụ cột)", (c) => (c.star === null ? "—" : `${c.star.toFixed(1)} / 5`)],
    ]],
  ];
  return (
    <div className="table-wrap perf-wrap">
      <table className="table ov-num">
        <thead><tr><th />{cols.map(([n]) => <th key={n}>{n}</th>)}</tr></thead>
        {groups.map(([g, lines]) => (
          <tbody key={g}>
            <tr className="ov-num-group"><th colSpan={4}>{g}</th></tr>
            {lines.map(([label, val, cls]) => (
              <tr key={label}><td>{label}</td>{cols.map(([n, c]) => <td key={n} className={`mono ${c.m && cls ? cls(c) : ""}`}>{c.m ? String(val(c)).split(" · ").map((x, i) => <span key={i} className="ov-num-part">{i ? <i> · </i> : null}{x}</span>) : "—"}</td>)}</tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

export function Fold({ id, title, hint, children }) {
  const [open, setOpen] = useState(() => readLocalUi(`ovFold:${id}`, "0") === "1");
  const toggle = () => { const next = !open; setOpen(next); writeLocalUi(`ovFold:${id}`, next ? "1" : "0"); };
  return (
    <div className="ov-fold">
      <button type="button" className="ov-fold-btn" onClick={toggle} aria-expanded={open}>
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}<b>{title}</b><span>{hint}</span>
      </button>
      {open ? children : null}
    </div>
  );
}

export function OverviewPage({ onOld, trades, resources, ledger, account, onAccountChange, onViewTrade, lessons, problemLogs, tradingPlans, capitalPlan, onGo, onOpenGroup }) {
  const [was, keep] = useKeptFilters("ovScope");
  const [range, setRange] = useState(was[0] || "");
  const [rangeFrom, setRangeFrom] = useState(was[1] || "");
  const [rangeTo, setRangeTo] = useState(was[2] || "");
  const asset = useAssetFilter(trades, resources, was[3] || "");
  useEffect(() => keep([range, rangeFrom, rangeTo, asset.asset]), [keep, range, rangeFrom, rangeTo, asset.asset]);
  const single = account ? resources.accounts.find((a) => a.name === account) : null;
  const currency = single ? single.currency || "USD" : "USD";
  const scoped = useMemo(() => {
    const inScope = accountFamily(resources.accounts, account);
    const list = trades.filter((t) => asset.match(t) && (!account || inScope.has(t.account)));
    return single ? closedOf(list) : closedOfUSD(list, resources);
  }, [trades, asset.match, resources, account, single]);
  const closed = useMemo(() => scoped.filter((x) => inRange(dateKey(x.t), range, rangeFrom, rangeTo)), [scoped, range, rangeFrom, rangeTo]);
  const monthEnd = rangeFrom ? periodEnd("month", rangeFrom) : "";
  const pickedMonth = range === "custom" && rangeFrom.endsWith("-01") && rangeTo === monthEnd ? monthKey(rangeFrom) : "";
  const pickMonth = (k) => {
    const on = pickedMonth !== k;
    setRange(on ? "custom" : ""); setRangeFrom(on ? `${k}-01` : ""); setRangeTo(on ? periodEnd("month", `${k}-01`) : "");
  };
  const alerts = useMemo(() => computeRiskAlerts(resources, trades, ledger), [resources, trades, ledger]);
  const plans = useMemo(() => corePlanItems(tradingPlans).length, [tradingPlans]);
  const core = useMemo(() => (lessons || []).filter((n) => lessonLevel(n) === 1).length, [lessons]);

  const curve = useMemo(() => {
    const byDay = new Map();
    buildRiskCurve(closed).points.forEach((p) => { if (p.date) byDay.set(p.date, p); });
    return [...byDay.values()].map((p) => ({ ...p, ts: tsOf(p.date) }));
  }, [closed]);
  const low = useMemo(() => closed.filter((x) => { const s = avgPillarScore(x.t); return s !== null && s <= 2; }).map((x) => x.t), [closed]);

  const from = curve.length ? curve[0].ts : 0, to = curve.length ? curve[curve.length - 1].ts : 0;
  const last = curve[curve.length - 1];
  return (
    <div className="ov-page">
      <button type="button" className="ov-switch" onClick={onOld}>Đang xem bản mới. <b>Về bản cũ</b></button>
      <RiskAlertBanner alerts={alerts} />
      <div className="perf-now ov-now">
        <PeriodCard mode="week" trades={trades} resources={resources} onOpen={(m) => onGo("report", m)} />
        <PeriodCard mode="month" trades={trades} resources={resources} onOpen={(m) => onGo("report", m)} />
        <PeakCard trades={trades} resources={resources} onOpen={() => onGo("streaks")} />
        <TodoCard trades={trades} problemLogs={problemLogs} capitalPlan={capitalPlan} onGo={onGo} />
      </div>

      <CapitalTable plan={capitalPlan} trades={trades} resources={resources} onOpen={() => onGo("capitalplan")} />
      {plans || core ? (
        <p className="ov-read">
          Đọc trước khi vào lệnh:
          {plans ? <button type="button" onClick={() => onGo("plans")}><MapIcon size={14} /> Kế hoạch cấp 1 <b>{plans}</b></button> : null}
          {core ? <button type="button" onClick={() => onGo("lessons")}><GraduationCap size={14} /> Bài học cốt lõi <b>{core}</b></button> : null}
        </p>
      ) : null}

      <h3 className="block-title ov-gap">Kết quả từ trước tới giờ</h3>
      <DashboardFilters asset={asset} resources={resources} account={account} onAccount={onAccountChange} range={range} onRange={setRange}
        rangeFrom={rangeFrom} rangeTo={rangeTo} onRangeFrom={setRangeFrom} onRangeTo={setRangeTo} />
      {!closed.length ? (
        <div className="empty-state"><LayoutDashboard size={28} color="var(--text-dim)" /><p>Chưa có lệnh đã đóng trong phạm vi đang lọc.</p></div>
      ) : (
        <>
          <div className="chart-row ov-charts">
            <div className="chart-card">
              <div className="chart-head">
                <span className="chart-title">R cộng dồn: {fmtR(last ? last.cumR : 0)}</span>
                <span className="chart-sub">Phần tô đỏ là khoảng đang thấp hơn đỉnh cũ. Mỗi lệnh thua đủ là −1R.</span>
              </div>
              <div style={{ width: "100%", height: 250 }}>
                <ResponsiveContainer>
                  <ComposedChart data={curve.map((p) => ({ ...p, gap: [p.cumR, p.peak] }))} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="ts" type="number" scale="time" domain={[from, to]} ticks={monthTicks(from, to)} tickFormatter={monthTickLabel} tick={{ fontSize: 10.5, fill: MUTED }} />
                    <YAxis tick={{ fontSize: 10.5, fill: MUTED }} width={46} tickFormatter={(v) => `${v}R`} />
                    <ReferenceLine y={0} stroke={MUTED} />
                    <Tooltip content={<CurveTip />} cursor={{ stroke: MUTED, strokeWidth: 1 }} />
                    <Area type="linear" dataKey="gap" stroke="none" fill={LOSS} fillOpacity={0.16} isAnimationActive={false} activeDot={false} />
                    <Line type="linear" dataKey="cumR" stroke={ACCENT} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="chart-card ov-month-card">
              <div className="chart-head">
                <span className="chart-title">Từng tháng</span>
                <span className="chart-sub">Luôn đủ mọi tháng. Bấm một tháng để xem riêng tháng đó, bấm lại để bỏ.</span>
              </div>
              <MonthTable closed={scoped} currency={currency} picked={pickedMonth} onPick={pickMonth} />
            </div>
          </div>
          <Lenses closed={closed} trades={trades} onOpenGroup={(dim, key, viewId) => onOpenGroup(dim, key, viewId, [account, range, rangeFrom, rangeTo, asset.asset])} />
          <Fold id="numbers" title="Mọi con số chi tiết" hint="tỷ lệ thắng, kỳ vọng, sụt sâu nhất, chuỗi, thời gian giữ… tách mua và bán">
            <NumbersTable closed={closed} currency={currency} />
          </Fold>
          {low.length ? (
            <Fold id="low" title="Lệnh tự chấm thấp (từ 2 sao trở xuống)" hint={`${low.length} lệnh nên mở ra xem lại`}>
              <JournalTable trades={low} resources={resources} onEdit={onViewTrade} />
            </Fold>
          ) : null}
        </>
      )}
    </div>
  );
}
