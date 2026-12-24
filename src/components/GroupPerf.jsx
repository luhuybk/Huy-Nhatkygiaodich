// Năm trang Hiệu suất (mã, setup, ĐCT, gấp khúc, thứ): kết luận trước, bảng có thanh R sau, bấm vào một dòng thì mở riêng nhóm đó.
// Bảng PerfTable và thẻ kết luận còn dùng ở trang Phân tích (Top / Cuối bảng) và Phân tích lệnh. Tính toán ở lib/groupPerf.js.
import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, ChevronDown, ChevronLeft } from "lucide-react";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine } from "recharts";
import { AdvancedMetrics, DashboardFilters } from "./Dashboard.jsx";
import { JournalTable } from "./JournalTable.jsx";
import { useTradeTags } from "./TypeTags.jsx";
import { NowPanel, RiskCharts } from "./Streaks.jsx";
import { StatCard } from "./ui.jsx";
import { GRID, LOSS, MUTED, structureScoreNumber, WEEKDAY_LABEL, WEEKDAY_ORDER, WIN, tooltipStyle } from "../lib/constants.js";
import { useAssetFilter } from "../lib/assetGroups.js";
import { fxPairOf } from "../lib/fxStrength.js";
import { KINK_KINDS, kinkKindOf, KINK_SIDES, kinkSideOf } from "../lib/fxKink.js";
import { openNavTab, useNavTab } from "../lib/useBackNav.js";
import { buildRiskCurve, buildStreakCurve, byCloseOrder, closedOf, closedOfUSD, dateKey, expandAccountFilter, fmtMoney, fmtR, inRange, keyForDim, sortTrades, symbolStatKey, toFilterList, sessionOf } from "../lib/helpers.js";
import { addLuck, chanceText, currenciesOf, DAY_PARTS, dayPartOf, hasR, MIN_SURE, monthTickLabel, monthTicks, perfLines, perfRows, RECENT, SCORE_BANDS, scoreBandOf, scoreTrend, symbolNames, UNSCORED, verdictOf, VERDICTS } from "../lib/groupPerf.js";

export const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(2, 4)}` : "");
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "—");
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Mỗi vạch một lệnh, cũ bên trái: lên là thắng, xuống là thua, dài theo R. Nhìn là biết lãi đều hay nhờ một lệnh.
const BAR_PX = 4; // 1R cao mấy px — chiều lên và chiều xuống cùng một thước
const UP_MAX = 5;
const DOWN_MAX = 1.5;
export function RBars({ items }) {
  if (!items.length) return null;
  const base = UP_MAX * BAR_PX + 1;
  return (
    <svg className="rbars" width={RECENT * 6} height={base + DOWN_MAX * BAR_PX + 1} role="img"
      aria-label={`${items.length} lệnh gần nhất: ${items.map((x) => fmtR(x.r.rr)).join(", ")}`}>
      <line x1={0} x2={RECENT * 6} y1={base} y2={base} stroke={GRID} />
      {items.map((x, i) => {
        const v = x.r.rr;
        const h = Math.max(1.5, Math.min(Math.abs(v), v > 0 ? UP_MAX : DOWN_MAX) * BAR_PX);
        return (
          <rect key={x.t.id || i} x={i * 6} y={v > 0 ? base - h : base} width={4} height={h} rx={1} fill={v > 0 ? WIN : v < 0 ? LOSS : MUTED}>
            <title>{`${dmy(dateKey(x.t))} · ${x.t.symbol || ""} · ${fmtR(v)}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

export function Verdict({ row }) {
  const v = VERDICTS[row.verdict];
  return <span className={`perf-tag ${v.tone}`} title={row.nR ? chanceText(row) : "Lệnh chưa ghi Rủi ro (số tiền) nên không tính được R"}>{v.label}</span>;
}

// Thanh ngang tính từ vạch 0, mọi dòng chung một thước nên so độ dài là so được R.
export function SignedBar({ value, min, max }) {
  const span = max - min || 1;
  const zero = (-min / span) * 100;
  const w = (Math.abs(value) / span) * 100;
  const neg = value < 0;
  const at = { "--l": `${neg ? zero - w : zero}%`, "--w": `${w}%`, "--z": `${zero}%` };
  return (
    <span className="perf-bar" style={at}>
      <span className="perf-bar-in">
        <i className={neg ? "neg" : "pos"} />
        <b className={neg ? "neg" : "pos"}>{fmtR(value)}</b>
      </span>
    </span>
  );
}

const COLUMNS = [
  { id: "name", label: "", sort: null },
  { id: "totalR", label: "Tổng R", sort: (r) => r.totalR },
  { id: "n", label: "Số lệnh", sort: (r) => r.n },
  { id: "win", label: "Thắng", sort: (r) => (r.n ? r.wins / r.n : -1) },
  { id: "avgR", label: "R mỗi lệnh", sort: (r) => (r.avgR === null ? -99 : r.avgR) },
  { id: "recent", label: `${RECENT} lệnh gần nhất`, sort: null },
  { id: "rest", label: "Bỏ lệnh lớn nhất", sort: (r) => r.rest },
  { id: "pnl", label: "Lãi/lỗ", sort: (r) => r.pnl },
  { id: "verdict", label: "Đáng tin chưa?", sort: null },
];

// natural: giữ thứ tự của chính chiều đó (Thứ 2 → Thứ 6, điểm 0 → 12) thay vì xếp theo R.
// limit: bảng dài thì chỉ hiện từng này dòng ở hai đầu, phần giữa gom một dòng.
export function PerfTable({ rows, noun, currency, onPick, natural, limit, hide = [] }) {
  const [sort, setSort] = useState(null);
  const [full, setFull] = useState(false);
  const cols = COLUMNS.filter((c) => !hide.includes(c.id));
  const list = useMemo(() => {
    if (!sort) return natural ? rows : [...rows].sort((a, b) => b.totalR - a.totalR);
    const by = COLUMNS.find((c) => c.id === sort.id).sort;
    return [...rows].sort((a, b) => (sort.dir === "desc" ? by(b) - by(a) : by(a) - by(b)));
  }, [rows, sort, natural]);
  const min = Math.min(0, ...rows.map((r) => r.totalR));
  const max = Math.max(0, ...rows.map((r) => r.totalR));
  const cut = limit && !full && list.length > limit * 2 + 2;
  const mid = cut ? list.slice(limit, -limit) : [];
  const press = (c) => { if (c.sort) setSort((s) => (s && s.id === c.id ? (s.dir === "desc" ? { id: c.id, dir: "asc" } : null) : { id: c.id, dir: "desc" })); };

  const line = (r) => (
    <tr data-open key={r.key} onClick={() => onPick(r.key)} className={r.verdict === "few" || r.verdict === "noR" ? "perf-dim" : ""}>
      <td className="perf-name">
        <button type="button" onClick={(e) => { e.stopPropagation(); onPick(r.key); }}>{r.label || r.key}</button>
        {r.note ? <small>{r.note}</small> : null}
      </td>
      <td><SignedBar value={r.totalR} min={min} max={max} /></td>
      <td className="mono">{r.n}</td>
      <td className="mono">{pct(r.wins, r.n)}</td>
      <td className="mono">{fmtR(r.avgR)}</td>
      {hide.includes("recent") ? null : <td><RBars items={r.recent} /></td>}
      {hide.includes("rest") ? null : <td className="mono">{r.nR > 1 ? fmtR(r.rest) : "—"}</td>}
      {hide.includes("pnl") ? null : <td className="mono">{fmtMoney(r.pnl, currency)}</td>}
      {hide.includes("verdict") ? null : <td><Verdict row={r} /></td>}
    </tr>
  );

  return (
    <div className="table-wrap perf-wrap">
      <table className="table perf-table">
        <thead>
          <tr>
            {cols.map((c) => {
              const on = sort && sort.id === c.id;
              return (
                <th key={c.id} className={on ? "th-sorted" : ""} aria-sort={on ? (sort.dir === "desc" ? "descending" : "ascending") : undefined}>
                  {c.sort
                    ? <button type="button" className="perf-sort" onClick={() => press(c)}>{c.label}<ChevronDown size={12} className={on ? (sort.dir === "asc" ? "is-up" : "") : "is-off"} /></button>
                    : c.id === "name" ? cap(noun) : c.label}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {cut ? list.slice(0, limit).map(line) : list.map(line)}
          {cut ? (
            <tr data-open className="perf-mid" onClick={() => setFull(true)}>
              <td colSpan={cols.length}>
                <button type="button">Ở giữa còn {mid.length} {noun}, cộng lại {fmtR(mid.reduce((s, r) => s + r.totalR, 0))} — bấm để xem đủ</button>
              </td>
            </tr>
          ) : null}
          {cut ? list.slice(-limit).map(line) : null}
        </tbody>
      </table>
    </div>
  );
}

function GroupCard({ row, tone, label, total, noun, onPick }) {
  return (
    <button type="button" className={`streak-now-card perf-card ${tone}`} onClick={() => onPick(row.key)}>
      <span className="streak-now-label">{label}</span>
      <span className="perf-card-name">{row.label || row.key}</span>
      <span className={`streak-now-value ${tone === "win" ? "text-win" : "text-loss"}`}>{fmtR(row.totalR)}</span>
      <span className="streak-now-sub"><b>{row.n}</b> lệnh · thắng <b>{pct(row.wins, row.n)}</b> · mỗi lệnh <b>{fmtR(row.avgR)}</b></span>
      <RBars items={row.recent} />
      <span className="streak-now-note">
        Không có {noun} này thì tổng là <b>{fmtR(total - row.totalR)}</b> thay vì {fmtR(total)}.
        {tone === "win" && row.rest <= 0 ? " Phần lãi nằm gọn trong 1 lệnh lớn." : ""}
      </span>
    </button>
  );
}

const names = (rows, max = 3) => rows.slice(0, max).map((r) => r.label || r.key).join(", ") + (rows.length > max ? ` và ${rows.length - max} ${rows[0].noun || "nhóm"} nữa` : "");

function TrustCard({ rows, noun, children }) {
  const days = rows.flatMap((r) => r.items).map((x) => dateKey(x.t)).filter(Boolean).sort();
  const pick = (id) => rows.filter((r) => r.verdict === id);
  const sure = [...pick("sureGood"), ...pick("sureBad")];
  const good = [...pick("sureGood"), ...pick("leanGood")];
  const bad = [...pick("sureBad"), ...pick("leanBad")];
  const small = rows.filter((r) => r.nR < MIN_SURE).length;
  return (
    <div className={`streak-now-card ${sure.length ? "warn" : ""}`}>
      <span className="streak-now-label">Chênh nhau thật hay do may?</span>
      <span className="streak-now-value is-word">{sure.length ? `Thật, ở ${sure.length} ${noun}` : good.length || bad.length ? "Chưa chắc" : "Chưa thấy gì rõ"}</span>
      <span className="streak-now-sub">
        {good.length ? <>{sure.some((r) => r.good) ? "Tốt" : "Có vẻ tốt"}: <b>{names(good)}</b>. </> : null}
        {bad.length ? <>{sure.some((r) => !r.good) ? "Tệ" : "Có vẻ tệ"}: <b>{names(bad)}</b>. </> : null}
        {good.length || bad.length
          ? (good.length + bad.length < rows.length ? "Những chỗ còn lại chênh nhau cỡ này thì bốc đại cũng hay ra." : "")
          : `Các ${noun} chênh nhau cỡ này thì bốc đại cũng hay ra — đừng bỏ hay dồn vốn vào ${noun} nào chỉ vì bảng này.`}
      </span>
      {small ? <span className="streak-now-note">{small === rows.length ? `Chưa ${noun} nào đủ ${MIN_SURE} lệnh.` : `${small}/${rows.length} ${noun} chưa đủ ${MIN_SURE} lệnh.`}</span> : null}
      {sure.length && days.length ? <span className="streak-now-note">Khó mà do may, nhưng mới tính trên {dmy(days[0])} → {dmy(days[days.length - 1])}. Thị trường đổi chiều thì kết quả có thể đổi theo.</span> : null}
      {children}
    </div>
  );
}

// Điểm cấu trúc: câu cần trả lời là "chấm cao hơn có ăn nhiều hơn không", không phải "mức điểm nào thắng".
function ScoreCard({ closed, bands }) {
  const { n, z } = useMemo(() => scoreTrend(closed), [closed]);
  const total = closed.filter(hasR).length;
  const at = (name) => bands.find((r) => r.key === name);
  const say = z === null ? "Chưa đủ lệnh" : z >= 2 ? "Có" : z <= -2 ? "Ngược lại" : z >= 1.3 ? "Có vẻ có" : z <= -1.3 ? "Có vẻ ngược" : "Chưa thấy";
  return (
    <div className={`streak-now-card ${z >= 2 ? "win" : z !== null && z <= -2 ? "loss" : ""}`}>
      <span className="streak-now-label">Chấm điểm cao hơn có ăn nhiều hơn không?</span>
      <span className="streak-now-value is-word">{say}</span>
      <span className="streak-now-sub">
        {SCORE_BANDS.map(at).filter(Boolean).map((r, i) => <span key={r.key}>{i ? " · " : ""}{r.key}: <b>{fmtR(r.avgR)}</b>/lệnh</span>)}
      </span>
      <span className="streak-now-note">
        Mới chấm {n}/{total} lệnh ({pct(n, total)}).{" "}
        {z !== null && Math.abs(z) < 1.3 ? "Nếu chấm tiếp mà vẫn thế này thì cách cho điểm cần xem lại." : "Chấm đủ mọi lệnh thì câu trả lời mới chắc."}
      </span>
    </div>
  );
}

function LinesTooltip({ active, payload, label, rows, color }) {
  if (!active || !payload || !payload.length || !payload[0].payload.date) return null;
  const p = payload[0].payload;
  return (
    <div style={{ ...tooltipStyle, padding: "8px 10px", lineHeight: 1.6 }}>
      <div style={{ color: MUTED }}>{dmy(p.date)}</div>
      {[...rows].sort((a, b) => p[b.key] - p[a.key]).map((r) => (
        <div key={r.key} className="perf-tip"><i style={{ background: color(r) }} /><b>{fmtR(p[r.key])}</b><span>{r.label || r.key}</span></div>
      ))}
    </div>
  );
}

// Đường R cộng dồn theo ngày: nhóm tốt nhất xanh, tệ nhất đỏ, còn lại xám làm nền — để thấy nhóm đó lãi từ từ hay nhảy một phát.
function PerfLines({ rows, noun }) {
  const ranked = useMemo(() => [...rows].filter((r) => r.nR >= 2).sort((a, b) => b.totalR - a.totalR), [rows]);
  const shown = useMemo(() => (ranked.length > 8 ? [...ranked.slice(0, 3), ...ranked.slice(-3)] : ranked), [ranked]);
  const data = useMemo(() => perfLines(shown), [shown]);
  if (shown.length < 2 || data.length < 4) return null;
  const best = shown[0];
  const worst = shown[shown.length - 1];
  const color = (r) => (r === best ? WIN : r === worst ? LOSS : MUTED);
  const last = data.length - 1;
  const from = data[0].ts, to = data[last].ts;
  // Chừa bên phải vừa đủ cho hai cái tên ở cuối đường, để trên điện thoại biểu đồ không bị bóp lại.
  const room = 16 + 6.6 * Math.max(...[best, worst].map((r) => String(r.short || r.label || r.key).length));
  const endLabel = (r) => ({ index, x, y }) => (index === last
    ? <text x={x + 7} y={y} dy={4} fontSize={11} fontWeight={600} fill="var(--text)">{(r.short || r.label || r.key)}</text> : null);
  return (
    <div className="chart-card">
      <div className="chart-head">
        <span className="chart-title">R cộng dồn theo thời gian</span>
        <span className="chart-sub">
          Đường đi lên đều là ăn đều, nhảy một phát là nhờ một lệnh. {ranked.length > 8 ? `Chỉ vẽ 3 ${noun} tốt nhất và 3 ${noun} tệ nhất. ` : ""}Rê chuột để đọc từng đường.
        </span>
      </div>
      <div style={{ width: "100%", height: 270 }}>
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: Math.max(30, room), bottom: 0, left: 0 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="ts" type="number" scale="time" domain={[from, to]} ticks={monthTicks(from, to)} tickFormatter={monthTickLabel} tick={{ fontSize: 10, fill: MUTED }} />
            <YAxis tick={{ fontSize: 10, fill: MUTED }} width={50} tickFormatter={(v) => `${v}R`} />
            <ReferenceLine y={0} stroke={MUTED} />
            <Tooltip content={<LinesTooltip rows={shown} color={color} />} cursor={{ stroke: MUTED, strokeWidth: 1 }} />
            {[...shown].sort((a, b) => (color(a) === MUTED ? 0 : 1) - (color(b) === MUTED ? 0 : 1)).map((r) => (
              <Line key={r.key} type="linear" dataKey={r.key} stroke={color(r)} strokeWidth={color(r) === MUTED ? 1.3 : 2.2} strokeOpacity={color(r) === MUTED ? 0.55 : 1}
                dot={false} activeDot={color(r) === MUTED ? false : { r: 4 }} isAnimationActive={false} label={color(r) === MUTED ? undefined : endLabel(r)} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

// Bảng lệnh của một nhóm: cuộn trong khung riêng để trang không dài cả trăm dòng, bấm tiêu đề cột để sắp xếp.
export function TradeList({ trades, resources, onOpen, columns }) {
  const tagsOf = useTradeTags();
  const [sort, setSort] = useState([]);
  const rows = useMemo(() => sortTrades(trades, sort, resources, tagsOf), [trades, sort, resources, tagsOf]);
  return <div className="perf-trades"><JournalTable trades={rows} resources={resources} onEdit={onOpen} sort={sort} onSortChange={setSort} columns={columns} /></div>;
}

// Bấm một dòng: mọi thứ của riêng nhóm đó, vẽ giống trang Chuỗi thắng / thua.
function PerfDetail({ row, title, noun, items, currency, resources, onViewTrade, cross }) {
  const curve = useMemo(() => buildStreakCurve(items), [items]);
  const risk = useMemo(() => buildRiskCurve(items), [items]);
  const [more, setMore] = useState(false);
  // Bấm một dòng ở bảng tách thì danh sách lệnh bên dưới chỉ còn đúng phần đó.
  const [sub, setSub] = useState(null);
  const listRef = useRef(null);
  const part = sub && cross.flatMap((c) => c.rows.map((r) => ({ ...r, title: c.title }))).find((r) => r.title === sub.title && r.key === sub.key);
  const shown = part ? part.items : items;
  const trades = useMemo(() => [...shown].sort((a, b) => byCloseOrder(b.t, a.t)).map((x) => x.t), [shown]);
  const pickSub = (t, key) => { setSub({ title: t, key }); if (listRef.current) listRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); };
  return (
    <>
      <h3 className="block-title" style={{ margin: "0 0 12px" }}>{title} <Verdict row={row} /></h3>
      <div className="stat-grid stat-grid-5" style={{ marginBottom: 8 }}>
        <StatCard label="Tổng R" value={fmtR(row.totalR)} tone={row.totalR >= 0 ? "win" : "loss"} sub={`${row.n} lệnh`} />
        <StatCard label="Tỷ lệ thắng" value={pct(row.wins, row.n)} sub={`${row.wins} thắng · ${row.losses} thua`} />
        <StatCard label="R mỗi lệnh" value={fmtR(row.avgR)} tone={row.avgR >= 0 ? "win" : "loss"} sub={`cả nhật ký đang xem: ${fmtR(row.base)}`} />
        <StatCard label="Bỏ lệnh lớn nhất" value={row.nR > 1 ? fmtR(row.rest) : "—"} tone={row.rest >= 0 ? "win" : "loss"}
          sub={row.top ? `${row.top.t.symbol || ""} ${fmtR(row.top.r.rr)} · ${dmy(dateKey(row.top.t))}` : ""} />
        <StatCard label="Lãi/lỗ" value={fmtMoney(row.pnl, currency)} tone={row.pnl >= 0 ? "win" : "loss"} />
      </div>
      {row.nR ? <p className="field-hint" style={{ marginBottom: 14 }}>{chanceText(row)}</p> : null}
      {curve.total ? <NowPanel curve={curve} risk={risk} /> : null}
      {risk.total > 1 ? <RiskCharts risk={risk} minLen={3} /> : null}
      <div className="perf-cross">
        {cross.map((c) => (
          <div key={c.title}>
            <h4 className="perf-h">{c.title}</h4>
            <PerfTable rows={c.rows} noun={c.noun} currency={currency} onPick={(k) => pickSub(c.title, k)} limit={8} hide={["recent", "rest", "pnl", "verdict"]} />
          </div>
        ))}
      </div>
      <button type="button" className="btn btn-ghost" style={{ marginTop: 16 }} aria-expanded={more} onClick={() => setMore((v) => !v)}>
        <ChevronDown size={14} className={more ? "is-up" : ""} /> Chỉ số chi tiết (profit factor, thời gian giữ lệnh, Long / Short…)
      </button>
      {more ? <div style={{ marginTop: 14 }}><AdvancedMetrics closed={items} currency={currency} /></div> : null}
      <h4 className="perf-h" ref={listRef}>
        Các lệnh của {noun} này ({trades.length})
        {part ? <button type="button" className="chip-btn chip-active perf-sub" onClick={() => setSub(null)}>{part.label} · bỏ lọc</button> : null}
      </h4>
      <TradeList key={part ? `${sub.title}|${sub.key}` : ""} trades={trades} resources={resources} onOpen={onViewTrade} />
    </>
  );
}

// Chỗ cuộn của trang là .body: mở một nhóm thì lên đầu, quay lại bảng thì về đúng dòng đang xem.
export function useDetailScroll(ref, picked) {
  const at = useRef(0);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const box = ref.current && ref.current.closest(".body");
    if (box) box.scrollTop = picked ? 0 : at.current;
  }, [picked]); // eslint-disable-line react-hooks/exhaustive-deps
  return () => { const box = ref.current && ref.current.closest(".body"); if (box) at.current = box.scrollTop; };
}

const sideOf = (t) => (t.direction === "sell" ? "Sell" : "Buy");
const shortSetup = (s) => { const m = String(s).match(/-\s*([A-Z]{2,5})$/); return m ? m[1] : s; };
const shortKink = (s) => s.replace("Gấp ngược, ", "").replace("Tiếp xu hướng, ", "").replace(" mỗi đồng một kiểu", "");
// Chiều có thứ tự sẵn (Thứ 2 → Thứ 6, điểm thấp → cao) thì giữ thứ tự đó thay vì xếp theo R.
const inList = (list) => (k) => { const i = list.indexOf(k); return i < 0 ? list.length : i; };
export const VIEWS = {
  symbol: [
    { id: "symbol", label: "Từng mã", noun: "mã", limit: 10, key: (t) => symbolStatKey(t.symbol) || "Chưa ghi mã" },
    { id: "currency", label: "Đồng tiền (chỉ Forex)", noun: "đồng tiền", key: currenciesOf, overlap: true },
  ],
  setup: [
    { id: "setup", label: "Từng setup", noun: "setup", key: (t) => keyForDim(t, "setup"), short: shortSetup },
    { id: "side", label: "Mua hay bán", noun: "hướng", key: sideOf },
    { id: "setupSide", label: "Setup kèm hướng", noun: "kiểu", key: (t) => `${shortSetup(keyForDim(t, "setup"))} · ${sideOf(t)}` },
  ],
  structure: [
    { id: "band", label: "Gộp 3 bậc", noun: "bậc điểm", key: scoreBandOf, order: inList([...SCORE_BANDS, UNSCORED]) },
    { id: "score", label: "Từng mức điểm", noun: "mức điểm", key: (t) => keyForDim(t, "structure"), order: (k) => structureScoreNumber(k.replace("ĐCT ", "")) ?? 999, noLines: true },
  ],
  kink: [
    { id: "kink", label: "Theo nhãn", noun: "nhóm", key: kinkKindOf, order: inList(KINK_KINDS), short: shortKink, kink: true },
    { id: "kinkSide", label: "Theo chiều lệnh", noun: "nhóm", key: kinkSideOf, order: inList(KINK_SIDES), kink: true },
  ],
  weekday: [
    { id: "weekday", label: "Thứ trong tuần", noun: "thứ", key: (t) => keyForDim(t, "weekday"), order: inList(WEEKDAY_ORDER.map((wd) => WEEKDAY_LABEL[wd])) },
    { id: "hour", label: "Giờ vào lệnh", noun: "buổi", key: dayPartOf, order: inList(DAY_PARTS) },
    { id: "session", label: "Phiên giao dịch", noun: "phiên", key: sessionOf },
  ],
};
const BACK = { symbol: "Tất cả mã", currency: "Tất cả đồng tiền", setup: "Tất cả setup", side: "Mua hay bán", setupSide: "Setup kèm hướng", band: "Tất cả bậc điểm", score: "Tất cả mức điểm", kink: "Tất cả nhóm", kinkSide: "Tất cả nhóm", weekday: "Tất cả các thứ", hour: "Tất cả các buổi", session: "Tất cả các phiên" };
const EMPTY_LIST = [];

// R âm mà tiền dương (hoặc ngược lại) nhìn như tính sai. Lý do luôn là một: vốn mỗi lệnh to nhỏ khác nhau.
export function signFlips(rows) {
  // Chỉ kết luận trên các lệnh có R: nếu trái dấu chỉ vì vài lệnh chưa ghi rủi ro thì lý do không phải vốn to nhỏ.
  const money = (r) => r.items.reduce((t, x) => t + (hasR(x) ? x.r.profit || 0 : 0), 0);
  const odd = rows.filter((r) => r.nR >= 5 && Math.abs(r.totalR) >= 0.5 && r.totalR * r.pnl < 0 && r.totalR * money(r) < 0);
  const names = (list) => list.slice(0, 3).map((r) => r.label || r.key).join(", ") + (list.length > 3 ? ` và ${list.length - 3} dòng nữa` : "");
  const neg = odd.filter((r) => r.totalR < 0);
  const pos = odd.filter((r) => r.totalR > 0);
  return [
    neg.length ? { head: "Âm R mà vẫn lãi tiền", names: names(neg), why: "các lệnh đi vốn lớn ăn tốt hơn các lệnh đi vốn nhỏ." } : null,
    pos.length ? { head: "Dương R mà vẫn lỗ tiền", names: names(pos), why: "các lệnh đi vốn lớn ăn kém hơn các lệnh đi vốn nhỏ." } : null,
  ].filter(Boolean);
}

export function GroupPerfPage({ trades, resources, dimension, onViewTrade }) {
  const views = VIEWS[dimension];
  const [viewId, setViewId] = useNavTab(`perfView-${dimension}`, views[0].id, { allowed: views.map((v) => v.id) });
  const [picked, setPicked] = useNavTab(`perfPick-${dimension}`, "");
  const [sent] = useNavTab(`perfScope-${dimension}`, ""); // ô lọc của trang vừa gửi sang
  // Rời trang rồi vào lại từ menu thì về bảng tổng, không mở lại nhóm xem dở (nút Back của trình duyệt vẫn mở lại đúng chỗ).
  useEffect(() => () => { openNavTab(`perfPick-${dimension}`, ""); openNavTab(`perfScope-${dimension}`, ""); }, [dimension]);
  const [scope0, range0, from0, to0, asset0] = sent ? JSON.parse(sent) : ["", "", "", "", ""];
  const [scope, setScope] = useState(scope0);
  const [range, setRange] = useState(range0);
  const [rangeFrom, setRangeFrom] = useState(from0);
  const [rangeTo, setRangeTo] = useState(to0);
  const asset = useAssetFilter(trades, resources, asset0);
  const root = useRef(null);
  const saveScroll = useDetailScroll(root, picked);
  const view = views.find((v) => v.id === viewId) || views[0];

  const inScope = useMemo(() => expandAccountFilter(scope, resources.accounts), [resources.accounts, scope]);
  const one = toFilterList(scope);
  const account = one.length === 1 ? resources.accounts.find((a) => a.name === one[0]) : null;
  const currency = account ? account.currency || "USD" : "USD";
  const closed = useMemo(() => {
    const list = trades.filter((t) => asset.match(t) && (!inScope || inScope.has(t.account)) && inRange(dateKey(t) || t.entryDate, range, rangeFrom, rangeTo));
    return account ? closedOf(list) : closedOfUSD(list, resources);
  }, [trades, asset.match, inScope, range, rangeFrom, rangeTo, account, resources]);

  const symbols = useMemo(() => symbolNames(trades), [trades]);
  // Dòng của một chiều, có sẵn nhãn và nhận xét hên xui, xếp đúng thứ tự tự nhiên nếu chiều đó có thứ tự.
  const build = useMemo(() => (list, v) => {
    const rows = addLuck(perfRows(list, v.key)).map((r) => {
      const s = v.id === "symbol" ? symbols.get(r.key) : null;
      return { ...r, noun: v.noun, verdict: verdictOf(r), label: s ? s.label : r.key, short: v.short ? v.short(r.key) : undefined,
        note: s && s.aka.length ? `gồm cả ${s.aka.join(", ")}` : "" };
    });
    return v.order ? rows.sort((a, b) => v.order(a.key) - v.order(b.key)) : rows;
  }, [symbols]);

  const rows = useMemo(() => build(closed, view), [build, closed, view]);
  const bands = useMemo(() => (dimension === "structure" ? (view.id === "band" ? rows : build(closed, VIEWS.structure[0])) : EMPTY_LIST), [dimension, view, rows, build, closed]);
  const total = useMemo(() => [...new Set(rows.flatMap((r) => r.items))].reduce((s, x) => s + (hasR(x) ? x.r.rr : 0), 0), [rows]);
  const row = picked ? rows.find((r) => r.key === picked) : null;
  const pick = (key) => { saveScroll(); setPicked(key); };

  const cross = useMemo(() => {
    if (!row) return EMPTY_LIST;
    const list = [
      view.id !== "setup" && view.id !== "setupSide" ? { title: "Theo setup", v: VIEWS.setup[0] } : null,
      view.id !== "symbol" ? { title: "Theo mã", v: VIEWS.symbol[0] } : null,
      { title: "Theo tài khoản", v: { id: "account", noun: "tài khoản", key: (t) => t.account || "—" } },
      view.id !== "side" && view.id !== "setupSide" ? { title: "Mua hay bán", v: VIEWS.setup[1] } : null,
    ].filter(Boolean);
    return list.map((c) => ({ title: c.title, noun: c.v.noun, rows: build(row.items, c.v) })).filter((c) => c.rows.length > 1);
  }, [row, build, dimension, view]);

  const scopeBar = (
    <DashboardFilters asset={asset} multi resources={resources} account={scope} onAccount={setScope} range={range} onRange={setRange}
      rangeFrom={rangeFrom} rangeTo={rangeTo} onRangeFrom={setRangeFrom} onRangeTo={setRangeTo} />
  );
  const back = <button type="button" className="btn btn-ghost" style={{ marginBottom: 14 }} onClick={() => setPicked("")}><ChevronLeft size={14} /> {BACK[view.id]}</button>;

  if (picked) {
    return (
      <div ref={root}>
        {scopeBar}
        {back}
        {row
          ? <PerfDetail row={row} title={row.label} noun={view.noun} items={row.items} currency={currency} resources={resources} onViewTrade={onViewTrade} cross={cross} />
          : <p className="empty-note">Trong phạm vi đang lọc không có lệnh nào của {picked}.</p>}
      </div>
    );
  }

  const ranked = rows.filter((r) => r.nR && r.key !== UNSCORED).sort((a, b) => b.totalR - a.totalR);
  const best = ranked[0];
  const worst = ranked[ranked.length - 1];
  const noHour = view.id === "hour" ? closed.filter((x) => !dayPartOf(x.t)).length : 0;
  const noSession = view.id === "session" ? closed.filter((x) => !sessionOf(x.t)).length : 0;
  const noKink = view.kink ? closed.filter((x) => fxPairOf(x.t.symbol) && !view.key(x.t)).length : 0;
  const flips = signFlips(rows);
  const unused = view.id === "setup" ? (resources.setups || []).filter((s) => !rows.some((r) => r.key === s)) : EMPTY_LIST;

  return (
    <div ref={root}>
      {scopeBar}
      {views.length > 1 ? (
        <div className="scope-bar" style={{ marginTop: -4 }}>
          <span className="field-label">Xem theo</span>
          {views.map((v) => <button key={v.id} type="button" className={`chip-btn ${v.id === view.id ? "chip-active" : ""}`} aria-pressed={v.id === view.id} onClick={() => setViewId(v.id)}>{v.label}</button>)}
        </div>
      ) : null}
      {!rows.length ? (
        <div className="empty-state">
          <BarChart3 size={28} color="var(--text-dim)" />
          <p>
            {view.kink && closed.length ? "Trong phạm vi đang lọc chưa có lệnh nào mang số gấp khúc. Máy chỉ tự ghi cho lệnh FX vào bằng MT5."
              : view.overlap && closed.length ? "Trong phạm vi đang lọc không có lệnh Forex nào." : "Chưa có lệnh đã đóng trong phạm vi đang lọc."}
          </p>
        </div>
      ) : (
        <>
          <div className="perf-now">
            {best && best.totalR > 0 ? <GroupCard row={best} tone="win" label="Mang về nhiều nhất" total={total} noun={view.noun} onPick={pick} /> : null}
            {worst && worst.totalR < 0 ? <GroupCard row={worst} tone="loss" label="Làm mất nhiều nhất" total={total} noun={view.noun} onPick={pick} /> : null}
            {dimension === "structure" ? <ScoreCard closed={closed} bands={bands} /> : (
              <TrustCard rows={rows} noun={view.noun}>
                {view.id === "symbol" && rows.some((r) => currenciesOf({ symbol: r.key }).length)
                  ? <button type="button" className="btn btn-ghost perf-card-btn" onClick={() => setViewId("currency")}>Gộp theo đồng tiền cho đủ lệnh</button> : null}
              </TrustCard>
            )}
          </div>
          <PerfTable key={view.id} rows={rows} noun={view.noun} currency={currency} onPick={pick} natural={!!view.order} limit={view.limit} />
          <p className="field-hint perf-foot">
            <b>Bỏ lệnh lớn nhất</b>: tổng R nếu không có lệnh ăn đậm nhất — tụt về âm nghĩa là cả nhóm sống nhờ một lệnh.{" "}
            <b>Đáng tin chưa?</b>: web bốc đại cùng số lệnh từ phần đang xem vài nghìn lần rồi đếm xem có hay ra kết quả cỡ đó không. "Có vẻ" là nghiêng về phía đó
            nhưng vẫn có thể do may; "rõ" là rất khó do may và đã đủ {MIN_SURE} lệnh; "Chưa nói lên gì" là bốc đại cũng hay ra.
            {flips.map((f) => <span key={f.head}> <b>{f.head}</b> ({f.names}): {f.why}</span>)}
            {flips.length ? ` So các ${view.noun} với nhau thì nhìn R, vì tiền còn tùy lệnh đó đi vốn to hay nhỏ.` : ""}
            {noHour ? ` ${noHour} lệnh chưa ghi giờ vào nên không có ở đây.` : ""}
            {noSession ? ` ${noSession} lệnh chưa ghi giờ vào hoặc không phải Forex nên không có ở đây.` : ""}
            {view.overlap ? " Mỗi lệnh Forex tính cho cả hai đồng của cặp, nên cộng các dòng lại sẽ lớn hơn tổng thật." : ""}
            {noKink ? ` ${noKink} lệnh FX không có số gấp khúc (không vào bằng MT5 hoặc chưa ghi giờ vào) nên không có ở đây.` : ""}
            {unused.length ? ` Chưa đánh lần nào: ${unused.join(", ")}.` : ""}
          </p>
          {view.noLines ? null : <PerfLines rows={rows.filter((r) => r.key !== UNSCORED)} noun={view.noun} />}
        </>
      )}
    </div>
  );
}
