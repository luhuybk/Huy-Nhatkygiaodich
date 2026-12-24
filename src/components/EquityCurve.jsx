// Trang Đường cong vốn: bảng mọi tài khoản trước (đang lãi bao nhiêu, cách đỉnh bao nhiêu, tháng nào ăn tháng nào thua),
// chọn một dòng thì phần dưới vẽ riêng tài khoản đó. Mọi con số là % — tính toán ở lib/equityCurve.js.
import { useMemo, useState } from "react";
import { LineChart as LineChartIcon } from "lucide-react";
import { ResponsiveContainer, ComposedChart, LineChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceArea, ReferenceLine } from "recharts";
import { ChartLegend, Meter } from "./ui.jsx";
import { areaLabel, daysBetween, ddDate, ddRange, TipBox } from "./Streaks.jsx";
import { ACCENT, GRID, LOSS, MUTED } from "../lib/constants.js";
import { useNavTab } from "../lib/useBackNav.js";
import { accountColor, accountOptions, todayStr } from "../lib/helpers.js";
import { compareLines, equityOf } from "../lib/equityCurve.js";
import { monthTickLabel, monthTicks } from "../lib/groupPerf.js";

const MARGIN = { top: 8, right: 30, bottom: 0, left: 0 };
const pct = (v, digits = 2) => (v === null || v === undefined ? "—" : `${v > 0.004 ? "+" : ""}${v.toFixed(digits)}%`);
const tone = (v) => (v > 0.004 ? "text-win" : v < -0.004 ? "text-loss" : "");
const monthName = (key) => `T${Number(key.slice(5))}/${key.slice(2, 4)}`;
const isoOf = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

// Đường nhỏ trong bảng: mỗi tài khoản tự co cho vừa ô, vạch mờ là mốc 100.
function Spark({ days, color }) {
  const W = 128, H = 30;
  const from = days[0].ts, span = days[days.length - 1].ts - from || 1;
  const vals = days.map((d) => d.index);
  const lo = Math.min(100, ...vals), hi = Math.max(100, ...vals), room = hi - lo || 1;
  const x = (ts) => ((ts - from) / span) * (W - 4) + 2;
  const y = (v) => H - 3 - ((v - lo) / room) * (H - 6);
  return (
    <svg width={W} height={H} className="eq-spark" aria-hidden="true">
      <line x1={0} x2={W} y1={y(100)} y2={y(100)} stroke={GRID} />
      <polyline points={days.map((d) => `${x(d.ts).toFixed(1)},${y(d.index).toFixed(1)}`).join(" ")} fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" />
    </svg>
  );
}

function MonthCell({ value, max }) {
  if (value === null || value === undefined) return <td className="eq-month">·</td>;
  const a = 0.08 + 0.34 * Math.min(1, Math.abs(value) / max);
  return <td className="eq-month" style={{ background: `rgba(var(--${value >= 0 ? "win" : "loss"}-rgb), ${a.toFixed(2)})` }}>{pct(value, 1)}</td>;
}

function Overview({ list, current, onPick }) {
  const months = [...new Set(list.flatMap((e) => e.months.map((m) => m.key)))].sort().slice(-12);
  const max = Math.max(1, ...list.flatMap((e) => e.months.map((m) => Math.abs(m.ret || 0))));
  return (
    <div className="table-wrap perf-wrap">
      <table className="table perf-table eq-table">
        <thead>
          <tr>
            <th>Tài khoản</th><th>Đường đi</th><th>Từ đầu</th><th>Cách đỉnh</th><th>Sụt sâu nhất</th>
            {months.map((m) => <th key={m} className="eq-month">{monthName(m)}</th>)}
          </tr>
        </thead>
        <tbody>
          {list.map((e) => (
            <tr data-open key={e.account.id} onClick={() => onPick(e.account.id)} className={e === current ? "eq-on" : ""}>
              <td className="perf-name" style={{ paddingLeft: 12 + e.depth * 16 }}>
                <button type="button" aria-pressed={e === current} onClick={(ev) => { ev.stopPropagation(); onPick(e.account.id); }}>
                  <span className="acct-dot" style={{ background: e.color }} />{e.account.name}
                </button>
                {e.closed ? <small>đã đóng {ddDate(e.last)}</small> : e.isGroup ? <small>gộp {e.members.length - 1} tài khoản</small> : null}
              </td>
              <td><Spark days={e.days} color={e.color} /></td>
              <td className={`mono ${tone(e.total)}`}><b>{pct(e.total)}</b></td>
              <td className="mono">{e.dd < -0.004 ? pct(e.dd) : "ở đỉnh"}</td>
              <td className="mono">{e.deepest ? pct(e.deepest.depth) : "—"}</td>
              {months.map((m) => <MonthCell key={m} max={max} value={(e.months.find((x) => x.key === m) || {}).ret} />)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NowCards({ e }) {
  const down = e.dd < -0.004;
  const deepest = e.deepest;
  const ratio = down && deepest ? e.dd / deepest.depth : 0;
  const ddTone = !down ? "win" : ratio >= 0.5 ? "loss" : "warn";
  const today = todayStr();
  const span = daysBetween(e.from, e.closed ? e.last : today);
  return (
    <div className="perf-now eq-now">
      <div className={`streak-now-card ${e.total >= 0 ? "win" : "loss"}`}>
        <span className="streak-now-label">Từ đầu tới {e.closed ? "lúc đóng" : "giờ"}</span>
        <span className={`streak-now-value ${tone(e.total)}`}>{pct(e.total)}</span>
        <span className="streak-now-sub">Cứ 100 đồng vốn hôm {ddDate(e.from)} thì {e.closed ? "lúc đóng còn" : "giờ thành"} <b>{e.now.toFixed(2)}</b>, sau {span} ngày.</span>
        <span className="streak-now-note">Chỉ tính lệnh đã chốt. Nạp hay rút tiền không làm con số này đổi.</span>
      </div>
      <div className={`streak-now-card ${ddTone}`}>
        <span className="streak-now-label">{e.closed ? "Lúc đóng cách đỉnh" : "Đang cách đỉnh"}</span>
        {down ? (
          <>
            <span className={`streak-now-value ${ddTone === "loss" ? "text-loss" : "text-warn"}`}>{pct(e.dd)}</span>
            <span className="streak-now-sub">
              Đỉnh <b>{e.peak.toFixed(2)}</b>{e.peakDate ? ` ngày ${ddDate(e.peakDate)}` : " là lúc mới bắt đầu"} · cần lãi <b>{pct((e.peak / e.now - 1) * 100)}</b> để lên lại đỉnh
            </span>
            <Meter ratio={ratio} tone={ddTone} />
            <div className="streak-meter-cap"><span>{ratio >= 0.995 ? "Đang là đợt sụt sâu nhất" : `${Math.round(ratio * 100)}% của đợt sâu nhất`}</span></div>
          </>
        ) : (
          <>
            <span className="streak-now-value is-word text-win">Đang ở đỉnh</span>
            <span className="streak-now-sub">Chỉ số <b>{e.now.toFixed(2)}</b> là mức cao nhất từ trước tới nay.</span>
          </>
        )}
      </div>
      <div className="streak-now-card">
        <span className="streak-now-label">Đợt sụt sâu nhất</span>
        {deepest ? (
          <>
            <span className="streak-now-value">{pct(deepest.depth)}</span>
            <span className="streak-now-sub">
              {deepest.peakDate ? ddRange(deepest.peakDate, deepest.low) : `Từ đầu → ${ddDate(deepest.low)}`} · từ <b>{deepest.peak.toFixed(2)}</b> xuống <b>{deepest.lowIndex.toFixed(2)}</b>
            </span>
            <span className="streak-now-note">
              {deepest.back
                ? `Gỡ lại đỉnh ngày ${ddDate(deepest.back)}, tức ${daysBetween(deepest.low, deepest.back)} ngày sau đáy.`
                : `Chưa gỡ xong${e.closed ? " thì đóng tài khoản" : `, tính tới nay đã ${daysBetween(deepest.peakDate || e.from, today)} ngày`}.`}
            </span>
          </>
        ) : <><span className="streak-now-value">—</span><span className="streak-now-sub">Chưa có đợt sụt nào.</span></>}
      </div>
    </div>
  );
}

function DayTooltip({ active, payload }) {
  if (!active || !payload || !payload.length) return null;
  const p = payload[0].payload;
  if (!p.date) return null;
  return (
    <TipBox>
      <div style={{ color: MUTED }}>{ddDate(p.date)}{p.idle ? " (hôm nay)" : ""}</div>
      <div>Chỉ số: <b>{p.index.toFixed(2)}</b> ({pct(p.index - 100)} từ đầu)</div>
      <div>{p.dd < -0.004 ? <>Cách đỉnh <b>{pct(p.dd)}</b> (đỉnh {p.peak.toFixed(2)})</> : "Đang ở đỉnh"}</div>
    </TipBox>
  );
}

function AccountCharts({ e }) {
  const data = e.days;
  const from = data[0].ts, to = data[data.length - 1].ts;
  const ratio = (ts) => (ts - from) / (to - from || 1);
  const deepest = e.deepest;
  const open = e.dd < -0.004 ? e.open : null;
  const x = { dataKey: "ts", type: "number", scale: "time", domain: [from, to], ticks: monthTicks(from, to), tickFormatter: monthTickLabel };
  const y = { tick: { fontSize: 10, fill: MUTED }, width: 50 };
  const cursor = { stroke: MUTED, strokeWidth: 1, strokeDasharray: "3 3" };
  return (
    <div className="chart-card">
      <div className="chart-head">
        <span className="chart-title">Đường cong vốn — {e.account.name}</span>
        <span className="chart-sub">Mốc 100 là lúc bắt đầu. Khoảng hở giữa đường vốn và đường đỉnh cũ chính là khoản đang sụt.</span>
      </div>
      <div style={{ width: "100%", height: 290 }}>
        <ResponsiveContainer>
          <ComposedChart data={data} margin={MARGIN} syncId="equity">
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis {...x} tick={false} axisLine={false} tickLine={false} height={4} />
            <YAxis {...y} domain={["auto", "auto"]} />
            <ReferenceLine y={100} stroke={MUTED} strokeDasharray="4 4" />
            {deepest ? (
              <ReferenceArea x1={deepest.peakTs} x2={deepest.lowTs} fill={LOSS} fillOpacity={0.13} stroke={LOSS} strokeOpacity={0.35}
                label={areaLabel(`Sụt sâu nhất ${pct(deepest.depth)}`, LOSS, (ratio(deepest.peakTs) + ratio(deepest.lowTs)) / 2)} />
            ) : null}
            {open && open !== deepest ? (
              <ReferenceArea x1={open.peakTs} x2={to} fill={ACCENT} fillOpacity={0.1} stroke={ACCENT} strokeOpacity={0.3}
                label={areaLabel(`Đang sụt ${pct(e.dd)}`, ACCENT, 1, true)} />
            ) : null}
            <Tooltip content={<DayTooltip />} cursor={cursor} />
            <Line type="stepAfter" dataKey="peak" stroke={MUTED} strokeWidth={1} strokeDasharray="4 3" dot={false} activeDot={false} isAnimationActive={false} />
            <Line type="linear" dataKey="index" stroke={e.color} strokeWidth={2} dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="streak-chart-block">
        <span className="streak-chart-title">Cách đỉnh bao nhiêu % — chạm vạch 0 là đã gỡ xong</span>
        <div style={{ width: "100%", height: 140 }}>
          <ResponsiveContainer>
            <ComposedChart data={data} margin={MARGIN} syncId="equity">
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis {...x} tick={{ fontSize: 10, fill: MUTED }} />
              <YAxis {...y} tickFormatter={(v) => `${v}%`} domain={[(min) => Math.floor(min), 0]} />
              <Tooltip content={() => null} cursor={cursor} />
              <Area type="linear" dataKey="dd" stroke={LOSS} strokeWidth={1.5} fill={LOSS} fillOpacity={0.22} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
      <ChartLegend items={[
        { color: e.color, label: "Chỉ số vốn" }, { color: "var(--text-dim)", label: "Đỉnh cũ (nét đứt)" },
        ...(deepest ? [{ color: "var(--loss)", label: "Vùng đỏ: đợt sụt sâu nhất" }] : []),
        ...(open && open !== deepest ? [{ color: "var(--accent)", label: "Vùng vàng: đợt đang sụt" }] : []),
      ]} />
    </div>
  );
}

function Episodes({ e }) {
  const rows = [...e.episodes].filter((x) => x.depth < -0.004).sort((a, b) => a.depth - b.depth).slice(0, 5);
  if (!rows.length) return null;
  const today = todayStr();
  return (
    <>
      <h4 className="perf-h">Các đợt sụt của {e.account.name}, sâu nhất ở trên</h4>
      <div className="table-wrap perf-wrap">
        <table className="table">
          <thead><tr><th>Sâu</th><th>Từ đỉnh</th><th>Tới đáy</th><th>Gỡ lại đỉnh</th><th>Cả đợt</th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.low} className={x.back || e.closed ? "" : "streak-row-open"}>
                <td className="mono text-loss"><b>{pct(x.depth)}</b></td>
                <td>{x.peakDate ? ddDate(x.peakDate) : "lúc bắt đầu"} <span className="err-note">({x.peak.toFixed(2)})</span></td>
                <td>{ddDate(x.low)} <span className="err-note">({x.lowIndex.toFixed(2)})</span></td>
                <td>{x.back ? ddDate(x.back) : <span className="text-loss">{e.closed ? "Đóng tài khoản khi chưa gỡ" : `Chưa gỡ — còn ${pct(e.dd)}`}</span>}</td>
                <td>{daysBetween(x.peakDate || e.from, x.back || (e.closed ? e.last : today))} ngày</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function CompareTooltip({ active, payload, list }) {
  if (!active || !payload || !payload.length) return null;
  const p = payload[0].payload;
  const rows = list.filter((e) => p[e.account.id] !== undefined).sort((a, b) => p[b.account.id] - p[a.account.id]);
  return (
    <TipBox>
      <div style={{ color: MUTED }}>{ddDate(isoOf(p.ts))}</div>
      {rows.map((e) => (
        <div key={e.account.id} className="perf-tip"><i style={{ background: e.color }} /><b>{p[e.account.id].toFixed(2)}</b><span>{e.account.name}</span></div>
      ))}
    </TipBox>
  );
}

function Compare({ list, current }) {
  const [hidden, setHidden] = useState(() => new Set());
  const shown = list.filter((e) => !hidden.has(e.account.id));
  const data = useMemo(() => compareLines(shown), [list, hidden]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id) => setHidden((h) => { const n = new Set(h); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const from = data.length ? data[0].ts : 0, to = data.length ? data[data.length - 1].ts : 0;
  return (
    <div className="chart-card">
      <div className="chart-head">
        <span className="chart-title">Các tài khoản trên cùng một thước</span>
        <span className="chart-sub">Tài khoản nào cũng bắt đầu ở 100 nên so được với nhau dù vốn to nhỏ khác nhau. Bấm tên để ẩn / hiện, đường đậm là tài khoản đang chọn.</span>
      </div>
      <div className="eq-keys">
        {list.map((e) => (
          <button key={e.account.id} type="button" aria-pressed={!hidden.has(e.account.id)} className={hidden.has(e.account.id) ? "is-off" : ""} onClick={() => toggle(e.account.id)}>
            <i style={{ background: e.color }} />{e.account.name}
          </button>
        ))}
      </div>
      <div style={{ width: "100%", height: 300 }}>
        <ResponsiveContainer>
          <LineChart data={data} margin={MARGIN}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="ts" type="number" scale="time" domain={[from, to]} ticks={monthTicks(from, to)} tickFormatter={monthTickLabel} tick={{ fontSize: 10, fill: MUTED }} />
            <YAxis tick={{ fontSize: 10, fill: MUTED }} width={50} domain={["auto", "auto"]} />
            <ReferenceLine y={100} stroke={MUTED} />
            <Tooltip content={<CompareTooltip list={shown} />} cursor={{ stroke: MUTED, strokeWidth: 1 }} />
            {shown.map((e) => (
              <Line key={e.account.id} type="linear" dataKey={e.account.id} stroke={e.color} strokeWidth={e === current ? 3 : 1.6} dot={false} isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function EquityIndexPage({ resources, ledger, trades }) {
  const [picked, setPicked] = useNavTab("equityAccount", "");
  const all = useMemo(() => accountOptions(resources.accounts).map((o) => {
    const account = resources.accounts.find((a) => a.name === o.value);
    const e = account ? equityOf(account, resources, ledger, trades) : null;
    return { name: o.value, depth: o.depth, color: accountColor(o.value, resources.accounts), ...e };
  }), [resources, ledger, trades]);
  const list = all.filter((e) => e.days);
  const none = all.filter((e) => !e.account).map((e) => e.name);
  const noCapital = all.filter((e) => e.noCapital).map((e) => e.name);
  const current = list.find((e) => e.account.id === picked) || list[0];

  if (!list.length) {
    return (
      <div className="empty-state">
        <LineChartIcon size={28} color="var(--text-dim)" />
        <p>{noCapital.length ? `Điền Vốn ban đầu cho ${noCapital.join(", ")} ở trang Tài khoản thì mới vẽ được đường cong vốn.` : "Chưa có lệnh nào đã chốt để vẽ đường cong vốn."}</p>
      </div>
    );
  }
  return (
    <div>
      <Overview list={list} current={current} onPick={setPicked} />
      <p className="field-hint perf-foot">
        Bấm một dòng để xem riêng tài khoản đó ở dưới. Tính theo % vốn, trên các lệnh đã chốt.
        {none.length ? ` Chưa có lệnh chốt: ${none.join(", ")}.` : ""}{noCapital.length ? ` Chưa ghi Vốn ban đầu nên không tính được: ${noCapital.join(", ")}.` : ""}
      </p>
      <NowCards e={current} />
      <AccountCharts key={current.account.id} e={current} />
      <Episodes e={current} />
      {list.length > 1 ? <div style={{ marginTop: 18 }}><Compare list={list} current={current} /></div> : null}
    </div>
  );
}
