// Trang Bản đồ nhiệt: lịch từng ngày (ngày chốt lệnh) tô theo R hoặc tiền, và bảng thứ × tháng để biết một thứ trong tuần
// tốt đều hay chỉ nhờ một tháng. Bấm một ngày để xem các lệnh chốt hôm đó.
import { useMemo, useRef, useState } from "react";
import { Layers } from "lucide-react";
import { DashboardFilters } from "./Dashboard.jsx";
import { TradeList } from "./GroupPerf.jsx";
import { dmy } from "./ui.jsx";
import { useAssetFilter } from "../lib/assetGroups.js";
import { useNavTab } from "../lib/useBackNav.js";
import { closedOf, closedOfUSD, dateKey, expandAccountFilter, fmtMoney, fmtR, inRange, toFilterList } from "../lib/helpers.js";
import { hasR } from "../lib/groupPerf.js";

const DOW = ["Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "CN"];
const dowOf = (date) => (new Date(`${date}T00:00:00`).getDay() + 6) % 7;
const sum = (a) => a.reduce((x, y) => x + y, 0);
const MONTHS_SHOWN = 6;

// Tô theo mức "thường gặp ở ngày lớn" chứ không theo ngày kỷ lục: một ngày +16R mà làm thước thì mọi ngày khác nhạt hết.
function capOf(values) {
  const v = values.map(Math.abs).filter(Boolean).sort((a, b) => a - b);
  return v.length ? v[Math.min(v.length - 1, Math.floor(v.length * 0.85))] : 1;
}
const tint = (v, cap) => (Math.abs(v) < 1e-9 ? undefined : `rgba(var(--${v > 0 ? "win" : "loss"}-rgb), ${(0.12 + 0.38 * Math.min(1, Math.abs(v) / cap)).toFixed(2)})`);

function bucket(list, keyOf) {
  const m = new Map();
  list.forEach((x) => {
    const k = keyOf(x.t);
    if (!k) return;
    if (!m.has(k)) m.set(k, { key: k, items: [], r: 0, pnl: 0, wins: 0 });
    const b = m.get(k);
    b.items.push(x); b.r += hasR(x) ? x.r.rr : 0; b.pnl += x.r.profit || 0; b.wins += x.r.outcome === "win" ? 1 : 0;
  });
  return m;
}

export function HeatmapPage({ trades, resources, onViewTrade }) {
  const [unit, setUnit] = useNavTab("heatUnit", "r", { allowed: ["r", "pnl"] });
  const [scope, setScope] = useState("");
  const [range, setRange] = useState("");
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const [day, setDay] = useState("");
  const [older, setOlder] = useState(false);
  const listRef = useRef(null);
  const asset = useAssetFilter(trades, resources);
  const inScope = useMemo(() => expandAccountFilter(scope, resources.accounts), [resources.accounts, scope]);
  // Chọn đúng một tài khoản thì giữ đơn vị tiền của nó; nhiều tài khoản thì quy USD trước khi cộng.
  const one = toFilterList(scope);
  const account = one.length === 1 ? resources.accounts.find((a) => a.name === one[0]) : null;
  const currency = account ? account.currency || "USD" : "USD";
  const closed = useMemo(() => {
    const list = trades.filter((t) => asset.match(t) && (!inScope || inScope.has(t.account)) && inRange(dateKey(t) || t.entryDate, range, rangeFrom, rangeTo));
    return account ? closedOf(list) : closedOfUSD(list, resources);
  }, [trades, asset.match, inScope, range, rangeFrom, rangeTo, account, resources]);
  const days = useMemo(() => bucket(closed, dateKey), [closed]);

  const val = (b) => (unit === "r" ? b.r : b.pnl);
  const show = (v) => (unit === "r" ? fmtR(v) : fmtMoney(v, currency));
  // Trong ô lịch chỗ hẹp: R một số lẻ, tiền bỏ phần xu.
  const brief = (v) => (unit === "r" ? (Math.abs(v) < 0.05 ? "0.0" : `${v > 0 ? "+" : ""}${v.toFixed(1)}`) : `${v > 0 ? "+" : ""}${Math.round(v).toLocaleString("en-US", { notation: Math.abs(v) >= 1e5 ? "compact" : "standard" })}`);
  const scopeBar = (
    <DashboardFilters asset={asset} multi resources={resources} account={scope} onAccount={setScope} range={range} onRange={setRange}
      rangeFrom={rangeFrom} rangeTo={rangeTo} onRangeFrom={setRangeFrom} onRangeTo={setRangeTo} />
  );
  if (!days.size) {
    return (
      <div>
        {scopeBar}
        <div className="empty-state">
          <Layers size={28} color="var(--text-dim)" />
          <p>Chưa có lệnh đã đóng trong phạm vi đang lọc.</p>
        </div>
      </div>
    );
  }

  const list = [...days.values()].sort((a, b) => val(b) - val(a));
  const total = sum(list.map(val));
  const green = list.filter((b) => val(b) > 1e-9);
  const red = list.filter((b) => val(b) < -1e-9);
  const avg = (bs) => (bs.length ? sum(bs.map(val)) / bs.length : 0);
  const best = green.slice(0, 3);
  const worst = red.slice(-3).reverse();
  const cap = capOf(list.map(val));
  const cols = [0, 1, 2, 3, 4, 5, 6].filter((d) => d < 5 || list.some((b) => dowOf(b.key) === d)); // Thứ 7 / CN chỉ hiện khi có lệnh chốt
  const months = [...new Set(list.map((b) => b.key.slice(0, 7)))].sort().reverse();
  const shown = older ? months : months.slice(0, MONTHS_SHOWN);
  const noR = closed.filter((x) => !hasR(x)).length;
  const picked = day ? days.get(day) : null;
  const openDay = (d) => {
    setDay(d === day ? "" : d);
    if (d !== day) setTimeout(() => { if (listRef.current) listRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, 60);
  };

  const byWeek = bucket(closed, (t) => (t.entryDate ? `${dowOf(t.entryDate)}|${t.entryDate.slice(0, 7)}` : null));
  const wdMonths = [...new Set([...byWeek.keys()].map((k) => k.slice(2)))].sort();
  const wdRows = [0, 1, 2, 3, 4, 5, 6].filter((d) => wdMonths.some((m) => byWeek.has(`${d}|${m}`)));
  const add = (bs) => ({ r: sum(bs.map((b) => b.r)), pnl: sum(bs.map((b) => b.pnl)), n: sum(bs.map((b) => b.items.length)) });
  const cell = (d, m) => byWeek.get(`${d}|${m}`);
  const wdCap = capOf([...byWeek.values()].map(val));

  const month = (key) => {
    const [y, m] = key.split("-").map(Number);
    const last = new Date(y, m, 0).getDate();
    const cells = [];
    const lead = cols.filter((c) => c < dowOf(`${key}-01`)).length;
    // Tháng bắt đầu vào Thứ 7 / CN mà hai cột đó đang ẩn thì tuần đầu trống hẳn, khỏi chừa ô.
    for (let i = 0; i < lead && lead < cols.length; i += 1) cells.push(<span key={`x${i}`} />);
    for (let d = 1; d <= last; d += 1) {
      const date = `${key}-${String(d).padStart(2, "0")}`;
      if (!cols.includes(dowOf(date))) continue;
      const b = days.get(date);
      cells.push(b ? (
        <button key={date} type="button" className={`cal-day ${date === day ? "is-on" : ""}`} aria-pressed={date === day} style={{ background: tint(val(b), cap) }} onClick={() => openDay(date)}
          title={`${DOW[dowOf(date)]} ${dmy(date)} · ${b.items.length} lệnh, ${b.wins} thắng · ${fmtR(b.r)} · ${fmtMoney(b.pnl, currency)}`}>
          <small>{d}</small><b>{brief(val(b))}</b>
        </button>
      ) : <span key={date} className="cal-day is-empty"><small>{d}</small></span>);
    }
    const all = list.filter((b) => b.key.startsWith(key));
    return (
      <div key={key} className="cal-month">
        <div className="cal-head">
          <b>Tháng {m}/{y}</b>
          <span className={val(add(all)) >= 0 ? "text-win" : "text-loss"}>{show(val(add(all)))}</span>
          <small>{all.filter((b) => val(b) > 1e-9).length} ngày xanh · {all.filter((b) => val(b) < -1e-9).length} đỏ</small>
        </div>
        <div className="cal-grid" style={{ gridTemplateColumns: `repeat(${cols.length}, 1fr)` }}>
          {cols.map((c) => <i key={c}>{DOW[c].replace("Thứ ", "T")}</i>)}
          {cells}
        </div>
      </div>
    );
  };

  return (
    <div>
      {scopeBar}
      <div className="scope-bar" style={{ marginTop: -4 }}>
        <span className="field-label">Tô màu theo</span>
        {[["r", "R"], ["pnl", "Tiền"]].map(([id, label]) => <button key={id} type="button" className={`chip-btn ${unit === id ? "chip-active" : ""}`} aria-pressed={unit === id} onClick={() => setUnit(id)}>{label}</button>)}
      </div>
      <div className="perf-now">
        <div className="streak-now-card">
          <span className="streak-now-label">Ngày xanh và ngày đỏ</span>
          <span className="streak-now-value is-word"><span className="text-win">{green.length} xanh</span> · <span className="text-loss">{red.length} đỏ</span></span>
          <div className="cal-ratio"><i style={{ flexGrow: green.length }} /><i style={{ flexGrow: red.length }} /></div>
          <span className="streak-now-sub">Ngày xanh trung bình <b>{show(avg(green))}</b>, ngày đỏ trung bình <b>{show(avg(red))}</b>.</span>
          {green.length && red.length ? <span className="streak-now-note">Một ngày xanh bằng {(avg(green) / Math.abs(avg(red))).toFixed(1)} ngày đỏ.</span> : null}
        </div>
        {[["Ba ngày tốt nhất", best, "win"], ["Ba ngày tệ nhất", worst, "loss"]].map(([label, bs, tone]) => (
          <div key={label} className={`streak-now-card ${bs.length ? tone : ""}`}>
            <span className="streak-now-label">{label}</span>
            <span className={`streak-now-value ${bs.length ? `text-${tone}` : ""}`}>{bs.length ? show(sum(bs.map(val))) : "—"}</span>
            <span className="cal-top">
              {bs.map((b) => <button key={b.key} type="button" onClick={() => openDay(b.key)}>{dmy(b.key)} <b>{show(val(b))}</b> <small>{b.items.length} lệnh</small></button>)}
            </span>
            {bs.length ? <span className="streak-now-note">Không có mấy ngày này thì tổng là <b>{show(total - sum(bs.map(val)))}</b> thay vì {show(total)}.</span> : null}
          </div>
        ))}
      </div>

      <h4 className="perf-h">Từng ngày, theo ngày chốt lệnh</h4>
      <div className="cal-months">{shown.map(month)}</div>
      {months.length > MONTHS_SHOWN ? <button type="button" className="btn btn-ghost" onClick={() => setOlder((v) => !v)}>{older ? "Thu gọn" : `Xem thêm ${months.length - MONTHS_SHOWN} tháng cũ`}</button> : null}
      <p className="field-hint perf-foot">
        Màu càng đậm là ngày lãi / lỗ càng lớn. Bấm một ngày để xem các lệnh chốt hôm đó.{unit === "r" && noR ? ` ${noR} lệnh chưa ghi rủi ro nên không có R.` : ""}
      </p>
      <div ref={listRef}>
        {picked ? (
          <>
            <h4 className="perf-h">
              {DOW[dowOf(day)]} {dmy(day)}: {picked.items.length} lệnh, {fmtR(picked.r)}, {fmtMoney(picked.pnl, currency)}
              <button type="button" className="chip-btn perf-sub" onClick={() => setDay("")}>Đóng danh sách</button>
            </h4>
            <TradeList key={day} trades={picked.items.map((x) => x.t)} resources={resources} onOpen={onViewTrade} />
          </>
        ) : null}
      </div>

      <h4 className="perf-h">Thứ vào lệnh qua từng tháng</h4>
      <div className="table-wrap perf-wrap">
        <table className="table perf-table eq-table wd-table">
          <thead><tr><th>Vào lệnh</th>{wdMonths.map((m) => <th key={m} className="eq-month">T{Number(m.slice(5))}/{m.slice(2, 4)}</th>)}<th className="eq-month">Cả thời gian</th></tr></thead>
          <tbody>
            {wdRows.map((d) => {
              const t = add(wdMonths.map((m) => cell(d, m)).filter(Boolean));
              return (
                <tr key={d}>
                  <td><b>{DOW[d]}</b></td>
                  {wdMonths.map((m) => { const b = cell(d, m); return b
                    ? <td key={m} className="eq-month" style={{ background: tint(val(b), wdCap) }} title={`${b.items.length} lệnh, ${b.wins} thắng`}>{show(val(b))}<small>{b.items.length} lệnh</small></td>
                    : <td key={m} className="eq-month">·</td>; })}
                  <td className={`eq-month ${val(t) >= 0 ? "text-win" : "text-loss"}`}><b>{show(val(t))}</b><small>{t.n} lệnh</small></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="field-hint perf-foot">Một thứ trong tuần chỉ đáng để ý khi nó xanh (hoặc đỏ) ở hầu hết các tháng, không phải nhờ một tháng.</p>
    </div>
  );
}
