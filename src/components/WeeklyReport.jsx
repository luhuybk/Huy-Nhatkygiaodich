import { useMemo, useState } from "react";
import { CalendarRange, ChevronLeft, ChevronRight, Printer } from "lucide-react";
import { PrintTrades } from "./PrintTrades.jsx";
import { AssetFilter } from "./Dashboard.jsx";
import { PeriodMistakes } from "./MistakeCost.jsx";
import { ResponsiveContainer, BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";
import { AccountTag, ChartCard, StatCard, FxWarning } from "./ui.jsx";
import { GRID, LOSS, MUTED, WIN, tooltipCursor, tooltipItemStyle, tooltipLabelStyle, tooltipStyle } from "../lib/constants.js";
import { accountRTotals, fmt, fmtR, periodAccountReport, periodEnd, periodLabel, periodOf, periodRTrend, periodStart, PERIODS, readLocalUi, shiftDate, shiftPeriod, todayStr, weekLabel, weeksOfMonth, weekStart, writeLocalUi } from "../lib/helpers.js";
import { useAssetFilter } from "../lib/assetGroups.js";

const MODES = [PERIODS.week, PERIODS.month];

function rTone(v) {
  return v > 0 ? "text-win" : v < 0 ? "text-loss" : "";
}

// Tháng dương nhờ đánh đều hay nhờ đúng một tuần gánh? Chỉ nhìn con số tháng thì không biết,
// nên tháng nào cũng xẻ ra từng tuần — và các tuần đã cắt gọn trong tháng nên cộng lại khớp tổng.
// Bấm một tuần là mở thẳng tuần đó: thấy tuần nào bất thường thì soi được ngay, không phải
// tự đổi chế độ rồi bấm lùi đếm tuần.
function MonthWeeks({ trades, resources, monthStart, onPickWeek }) {
  const weeks = useMemo(() => {
    return weeksOfMonth(monthStart).map((w) => {
      const rep = periodAccountReport(trades, resources, w.from, w.to);
      // Tuần đầu/cuối tháng bị cắt: ô này chỉ tính phần trong tháng, còn bấm sang chế độ tuần
      // thì xem trọn tuần — nói rõ trong tooltip để hai con số lệch nhau không thành khó hiểu.
      const wk = weekStart(w.from);
      const full = weekLabel(wk, shiftDate(wk, 6));
      return { ...w, rNet: rep.total.rNet, rCount: rep.total.rCount, count: rep.total.count, full, clipped: full !== `${w.label}/${w.to.slice(0, 4)}` };
    });
  }, [trades, resources, monthStart]);

  const peak = Math.max(1, ...weeks.map((w) => Math.abs(w.rNet)));

  return (
    <>
      <h4 className="rec-title" style={{ marginTop: 18 }}>Từng tuần trong tháng</h4>
      <div className="week-lines">
        {weeks.map((w) => (
          <button key={w.from} type="button" className="week-line week-line-btn"
            title={w.clipped ? `Mở tuần ${w.full} — tuần này thò sang tháng bên cạnh` : `Mở tuần ${w.label}`}
            onClick={() => onPickWeek(w.from)}>
            <span className="week-line-name">{w.label}</span>
            <span className="mini-bar">
              <span className={`mini-bar-fill ${w.rNet >= 0 ? "is-win" : "is-loss"}`}
                style={{ width: `${(Math.abs(w.rNet) / peak) * 100}%` }} />
            </span>
            <b className={rTone(w.rNet)}>{w.rCount ? fmtR(w.rNet) : "—"}</b>
            <span className="err-note">({w.count} lệnh đóng)</span>
            <ChevronRight size={13} className="week-line-go" />
          </button>
        ))}
      </div>
    </>
  );
}

export function WeeklyReportPage({ trades: allTrades, resources, ledger, journeyLog, setupErrors, skills, onOpenBinder, onOpenTrade }) {
  // Hàng hóa đánh chung tài khoản với FX: lọc theo nhóm tài sản thì cả bảng, xu hướng, từng tuần
  // trong tháng lẫn bản in đều chỉ còn nhóm đó.
  const asset = useAssetFilter(allTrades, resources);
  const trades = useMemo(() => allTrades.filter(asset.match), [allTrades, asset.match]);
  const [mode, setMode] = useState(() => (readLocalUi("reportMode", "week") === "month" ? "month" : "week"));
  const [anchor, setAnchor] = useState(() => periodStart(mode, todayStr()));
  const [printing, setPrinting] = useState(false);
  const meta = periodOf(mode);
  const to = periodEnd(mode, anchor);
  const thisPeriod = periodStart(mode, todayStr());

  // Đổi tuần ↔ tháng thì giữ nguyên khoảng thời gian đang xem chứ không nhảy về hôm nay:
  // đang soi tuần giữa tháng 3 mà bấm "Tháng" thì phải ra tháng 3, không phải tháng này.
  function switchMode(next) {
    if (next === mode) return;
    setAnchor(periodStart(next, anchor));
    setMode(next);
    writeLocalUi("reportMode", next);
  }

  // Từ một tuần trong tháng nhảy thẳng sang xem tuần đó. Neo về đầu tuần chứ không giữ nguyên
  // ngày bấm: tuần đầu tháng bắt đầu giữa tuần, giữ nguyên sẽ ra một tuần cụt.
  function openWeek(dayInWeek) {
    setAnchor(periodStart("week", dayInWeek));
    setMode("week");
    writeLocalUi("reportMode", "week");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const report = useMemo(() => periodAccountReport(trades, resources, anchor, to), [trades, resources, anchor, to]);
  const prev = useMemo(() => {
    const from = shiftPeriod(mode, anchor, -1);
    return periodAccountReport(trades, resources, from, periodEnd(mode, from));
  }, [trades, resources, mode, anchor]);
  const trend = useMemo(() => periodRTrend(trades, resources, mode, anchor, meta.trendCount), [trades, resources, mode, anchor, meta.trendCount]);

  const delta = report.total.rNet - prev.total.rNet;
  const prevByAccount = useMemo(() => {
    const m = {};
    prev.rows.forEach((r) => { if (r.rCount) m[r.account] = r.rNet; });
    return m;
  }, [prev]);
  // Kỳ trước có lệnh mà kỳ này không có thì vẫn cho một dòng "0 lệnh", không thì cột so với kỳ trước cộng lại không ra dòng Tổng.
  const rows = useMemo(() => {
    const now = new Set(report.rows.map((r) => r.account));
    return [...report.rows, ...prev.rows.filter((r) => !now.has(r.account)).map((r) => ({ account: r.account, currency: r.currency, ...accountRTotals([]) }))];
  }, [report, prev]);

  return (
    <div>
      <div className="seg" style={{ marginBottom: 12, maxWidth: 260 }}>
        {MODES.map((m) => (
          <button key={m.key} type="button" className={`seg-btn ${mode === m.key ? "seg-active" : ""}`}
            onClick={() => switchMode(m.key)}>
            {m.label}
          </button>
        ))}
      </div>

      <div className="scope-bar">
        <button type="button" className="btn btn-ghost" onClick={() => setAnchor(shiftPeriod(mode, anchor, -1))}>
          <ChevronLeft size={14} /> {meta.prev}
        </button>
        <span className="week-title">{periodLabel(mode, anchor, to)}</span>
        <button type="button" className="btn btn-ghost" disabled={anchor >= thisPeriod}
          onClick={() => setAnchor(shiftPeriod(mode, anchor, 1))}>
          {meta.next} <ChevronRight size={14} />
        </button>
        {anchor !== thisPeriod ? (
          <button type="button" className="btn btn-ghost" onClick={() => setAnchor(thisPeriod)}>{meta.back}</button>
        ) : <span className="field-hint" style={{ margin: 0 }}>{meta.current}</span>}
        <button type="button" className="btn btn-ghost" title="In mỗi lệnh đóng: tờ chi tiết lệnh + ảnh vào lệnh + ảnh thoát lệnh (A4 ngang)"
          onClick={() => setPrinting(true)}>
          <Printer size={14} /> In lệnh {meta.noun} này
        </button>
        {onOpenBinder ? (
          <button type="button" className="btn btn-ghost" title="Mỗi lệnh một bộ 3 trang để cất vào bìa còng, web nhớ trang nào đã in" onClick={onOpenBinder}>Bìa còng</button>
        ) : null}
        <AssetFilter asset={asset} style={{ marginLeft: 10 }} />
      </div>
      {printing ? (
        <PrintTrades trades={trades} assetLabel={(asset.options.find((o) => o.key === asset.asset) || {}).label || ""} resources={resources} ledger={ledger} journeyLog={journeyLog} setupErrors={setupErrors} skills={skills} mode={mode} from={anchor} to={to}
          label={`${meta.noun} ${periodLabel(mode, anchor, to)}`} onClose={() => setPrinting(false)} />
      ) : null}

      <p className="field-hint" style={{ marginBottom: 12 }}>
        Lệnh được xếp vào kỳ theo <b>ngày đóng</b> — đó là lúc kết quả thành hình. {meta.note}
        {" "}R tách thành phần thắng và phần lỗ vì +2R do "thắng 3R lỗ 1R" khác hẳn +2R do "thắng 12R lỗ 10R".
      </p>

      <FxWarning resources={resources} what="Ô Lãi/lỗ quy đổi USD" />

      <div className="stat-grid">
        <StatCard label={`R ròng cả ${meta.noun}`} value={report.total.rCount ? fmtR(report.total.rNet) : "—"}
          tone={report.total.rNet > 0 ? "win" : report.total.rNet < 0 ? "loss" : ""}
          sub={report.total.rCount ? `${fmtR(delta)} ${meta.vsPrev}` : "chưa lệnh nào ghi rủi ro"} />
        <StatCard label="R thắng" value={fmtR(report.total.rWin)} tone="win"
          sub={`${report.total.wins} lệnh thắng`} />
        <StatCard label="R lỗ" value={fmtR(report.total.rLoss)} tone="loss"
          sub={`${report.total.losses} lệnh thua`} />
        <StatCard label={`Lệnh đóng trong ${meta.noun}`} value={report.total.count}
          sub={`${report.opened} lệnh mới mở · ${report.total.rCount}/${report.total.count} lệnh có ghi rủi ro`} />
      </div>

      {report.rows.length === 0 ? (
        <div className="empty-state" style={{ marginTop: 16 }}>
          <CalendarRange size={28} color="var(--text-dim)" />
          <p>{meta.empty}</p>
        </div>
      ) : (
        <>
          <h4 className="rec-title" style={{ marginTop: 18 }}>Từng tài khoản</h4>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Tài khoản</th><th>R ròng</th><th>Lãi/lỗ</th><th>Lệnh</th><th>Winrate</th>
                  <th>R thắng</th><th>R lỗ</th><th>So {meta.noun} trước</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const before = prevByAccount[r.account];
                  const d = r.rCount || before !== undefined ? r.rNet - (before || 0) : null;
                  return (
                    <tr key={r.account}>
                      <td><AccountTag name={r.account} accounts={resources.accounts} /></td>
                      <td className={rTone(r.rNet)}><b>{r.rCount ? fmtR(r.rNet) : "—"}</b></td>
                      <td className={rTone(r.profit)}>{r.count ? `${fmt(r.profit)} ${r.currency}` : "—"}</td>
                      <td>{r.count ? <>{r.count} <span className="err-note">({r.wins} thắng / {r.losses} thua{r.be ? ` / ${r.be} hòa` : ""})</span></> : <span className="err-note">0 lệnh</span>}</td>
                      <td>{r.winRate === null ? "—" : `${r.winRate.toFixed(0)}%`}</td>
                      <td className={r.rCount ? "text-win" : ""}>{r.rCount ? fmtR(r.rWin) : "—"}</td>
                      <td className={r.rCount ? "text-loss" : ""}>{r.rCount ? fmtR(r.rLoss) : "—"}</td>
                      <td className={rTone(d)}>{fmtR(d)}</td>
                    </tr>
                  );
                })}
                <tr className="week-total-row">
                  <td><b>Tổng</b></td>
                  <td className={rTone(report.total.rNet)}><b>{fmtR(report.total.rNet)}</b></td>
                  <td className={rTone(report.total.profit)}>{fmt(report.total.profit)} USD</td>
                  <td>{report.total.count}</td>
                  <td>{report.total.winRate === null ? "—" : `${report.total.winRate.toFixed(0)}%`}</td>
                  <td className="text-win">{fmtR(report.total.rWin)}</td>
                  <td className="text-loss">{fmtR(report.total.rLoss)}</td>
                  <td className={rTone(delta)}>{fmtR(delta)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <PeriodMistakes key={`${mode}${anchor}${asset.asset}`} trades={trades} resources={resources} mode={mode} from={anchor} onOpenTrade={onOpenTrade} />
        </>
      )}

      {mode === "month" && report.rows.length > 0
        ? <MonthWeeks trades={trades} resources={resources} monthStart={anchor} onPickWeek={openWeek} /> : null}

      <ChartCard title={`R ròng ${meta.trendTitle}`} subtitle={`Cột sáng là ${meta.noun} đang xem`} height={220}>
        <ResponsiveContainer>
          <BarChart data={trend} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
            <XAxis dataKey="label" tick={{ fontSize: 10, fill: MUTED }} />
            <YAxis tick={{ fontSize: 10, fill: MUTED }} width={44} />
            <Tooltip contentStyle={tooltipStyle} itemStyle={tooltipItemStyle} labelStyle={tooltipLabelStyle} cursor={tooltipCursor}
              formatter={(v, _n, p) => [`${fmtR(v)} · ${p.payload.count} lệnh`, "R ròng"]} />
            <Bar dataKey="rNet" radius={[3, 3, 0, 0]}>
              {trend.map((w) => (
                <Cell key={w.from} fill={w.rNet >= 0 ? WIN : LOSS} fillOpacity={w.from === anchor ? 1 : 0.42} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>
    </div>
  );
}
