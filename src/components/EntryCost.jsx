// Trang "Spread & chi phí vào lệnh" (menu Phân tích): spread và trượt giá đang lấy của mình bao nhiêu, nên tránh mã nào, giờ nào.
// Số đo lấy từ MỌI lần bấm nút điền lệnh (sổ đo app_data "spreadLog", kể cả lần bị chặn / bấm rồi không vào) và các lệnh đặt trên
// điện thoại do EA đo. Mọi bảng dùng chung một danh sách `measures` nên một mã chỉ có một con số. Tính toán ở lib/spreadLog.js.
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, Coins, Columns3 } from "lucide-react";
import { DashboardFilters } from "./Dashboard.jsx";
import { TradeList, useDetailScroll } from "./GroupPerf.jsx";
import { Fold } from "./Overview.jsx";
import { StatCard } from "./ui.jsx";
import { accountTimeframes, dateKey, expandAccountFilter, failedLoads, fmtR, inRange, readLocalUi, safeGet, sessionFromTime, symbolStatKey, writeLocalUi } from "../lib/helpers.js";
import { assetGroupOfSymbol, useAssetFilter } from "../lib/assetGroups.js";
import { winterHours } from "../lib/candles.js";
import { closedR, edgeStats, pctOf } from "../lib/edge.js";
import { openNavTab, useNavTab } from "../lib/useBackNav.js";
import { COST_MIN_SAMPLE, entryCostBySymbol, entryCostStats, fmtSlip, fmtSpreadPct, HOUR_MIN_SAMPLE, hourOf, mt5SpreadRows, slipBySize, SPREAD_LOG_KEY, spreadGroups, spreadMeasures, spreadPctOf, spreadTone, spreadToneClass, worstHour } from "../lib/spreadLog.js";

const riskLevel = (t) => {
  const p = pctOf(t);
  if (p === null) return "Chưa ghi % rủi ro";
  return p <= 0.4 ? "≤ 0,4%" : p <= 0.7 ? "0,5 – 0,7%" : p <= 1 ? "0,8 – 1%" : "trên 1%";
};
const RISK_ORDER = ["≤ 0,4%", "0,5 – 0,7%", "0,8 – 1%", "trên 1%", "Chưa ghi % rủi ro"];
const TF_ORDER = ["M15", "M30", "H1", "H2", "H3", "H4", "H8", "D", "D1", "W"];
const NO_TF = "Chưa rõ khung";
const FIRST_ROWS = 10; // bảng mã hiện sẵn từng này dòng
const FEW = 3; // bảng giờ / khung: dưới từng này lần đo thì mờ
const TRADE_COLUMNS = ["code", "entryDate", "account", "direction", "entryType", "timeframe", "riskPercent", "spread", "slip", "rr", "status", "!asset", "!type"];

const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const isStock = (sym) => assetGroupOfSymbol(sym) === "us";
// Từ lúc New York đóng cửa tới lúc Tokyo mở là quãng chuyển phiên, sàn hay giãn spread. Còn lại chia phiên như cả web.
const sessionAt = (h, day) => (h >= (winterHours(day).newYork ? 5 : 4) && h < 7 ? "Chuyển phiên" : sessionFromTime(`${h}:00`, day));
const comma = (v, d = 1) => v.toFixed(d).replace(".", ",");
const px = (v) => (v === null ? "—" : String(+Number(v).toPrecision(3)));
const times = (v) => (v === null ? "—" : `×${v.toFixed(v < 10 ? 1 : 0)}`);
const ratioTone = (v) => (v === null ? "" : v >= 2 ? "text-loss" : v >= 1.5 ? "text-warn" : "");
const slipTone = (v) => (v > 0.05 ? "text-loss" : v < -0.05 ? "text-win" : "");
const costTone = (v, stock) => spreadToneClass(spreadTone(v, stock)).replace("text-win", ""); // dưới mốc cam thì để màu chữ thường
// Ba số lẻ: làm tròn hai số thì 0.037 với 0.032 thành 0.04 với 0.03, nhìn như chênh nhau nhiều.
const r3 = (v) => { const s = v.toFixed(3); return Number(s) === 0 ? "0.000R" : `${v > 0 ? "+" : ""}${s}R`; };
// Chi phí một lệnh, % R. Khớp được giá tốt hơn cả spread thì thành khoản lợi.
const costText = (v) => (v === null ? "—" : v < -0.05 ? `lợi ${fmtSpreadPct(-v)} R` : `${fmtSpreadPct(Math.max(0, v))} R`);

const Track = ({ share, tone = "" }) => <span className="cost-track"><i className={tone} style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }} /></span>;
const Bar = ({ share, tone, children }) => <span className="cost-bar"><Track share={share} tone={tone} /><b>{children}</b></span>;

// ── Ba thẻ kết luận ──────────────────────────────────────────────────────────────────────────────────────────────────
function Card({ label, tone = "", name, value, valueTone = "is-word", sub, note, onClick, children }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag type={onClick ? "button" : undefined} className={`streak-now-card ${onClick ? "perf-card" : ""} ${tone}`} onClick={onClick}>
      <span className="streak-now-label">{label}</span>
      {name ? <span className="perf-card-name">{name}</span> : null}
      <span className={`streak-now-value ${valueTone}`}>{value}</span>
      {sub ? <span className="streak-now-sub">{sub}</span> : null}
      {children}
      {note ? <span className="streak-now-note">{note}</span> : null}
    </Tag>
  );
}

function CostCard({ cost, profit }) {
  const label = "Mỗi lệnh mất vào chi phí";
  if (!cost.n) return <Card label={label} value="Chưa có số" sub="Ở đây chưa lệnh nào đo được spread. Lệnh vào bằng nút điền lệnh hoặc MT5 mới có." />;
  const c = cost.costAvg / 100, p = profit.expectancy, slip = cost.costAvg - cost.spreadAvg;
  const share = p > 0 ? c / p : null; // chi phí bằng mấy phần lời
  const max = Math.max(Math.abs(c), Math.abs(p || 0)) || 1;
  return (
    <Card label={label} value={r3(-c)} valueTone={c > 0 ? "text-loss" : "text-win"} tone={p === null ? "" : c <= 0 ? "win" : p <= 0 || share >= 0.5 ? "loss" : share >= 0.2 ? "warn" : "win"}
      sub={<>Đặt rủi ro 100$ thì {c < 0 ? "lợi" : "mất"} <b>{comma(Math.abs(cost.costAvg))}$</b>{Math.abs(slip) < 0.15 ? ", gần như toàn bộ là spread."
        : slip > 0 ? `: ${comma(cost.spreadAvg)}$ spread và ${comma(slip)}$ trượt giá.` : `: ${comma(cost.spreadAvg)}$ spread, bớt ${comma(-slip)}$ nhờ khớp giá tốt hơn.`}</>}
      note={<>
        {p === null ? "Chưa có lệnh nào đóng để so với lời." : c <= 0 ? "Khớp được giá tốt nên bù hết spread." : p <= 0 ? "Trung bình mỗi lệnh đang lỗ, bớt chi phí là bớt lỗ."
          : share >= 1.25 ? "Chi phí đang lớn hơn phần lời còn lại." : share >= 0.8 ? "Chi phí đang ngang phần lời còn lại." : `Chi phí bằng khoảng ${Math.round(share * 100)}% phần lời còn lại.`}
        {" "}Chi phí tính trên {cost.n} lệnh có số đo (tổng {fmtR(-cost.totalR)}){p === null ? "." : `, lời tính trên ${profit.n} lệnh đã đóng. Hai nhóm không trùng hẳn nên chỉ so áng chừng.`}
      </>}>
      {p === null ? null : (
        <span className="cost-vs">
          <span>{c > 0 ? "Mất vào chi phí" : "Lợi lúc vào lệnh"}</span><Track share={Math.abs(c) / max} tone={c > 0 ? "loss" : "win"} /><b>{r3(-c)}</b>
          <span>{p > 0 ? "Lời còn lại" : "Kết quả"} mỗi lệnh</span><Track share={Math.abs(p) / max} tone={p > 0 ? "win" : "loss"} /><b>{r3(p)}</b>
        </span>
      )}
    </Card>
  );
}

function SymbolCard({ rows, cost, onPick }) {
  const label = "Mã tốn nhất", top = rows[0];
  if (!top || !top.n || top.totalR <= 0) return <Card label={label} value="Chưa có" sub={cost.n ? "Các lệnh ở đây khớp giá tốt, bù hết spread." : "Có lệnh đo được spread thì mã tốn nhất hiện ở đây."} />;
  const tone = spreadTone(top.costAvg, isStock(top.key)).replace("win", "");
  const blocked = rows.filter((r) => r !== top && r.press && r.press.blocked).sort((a, b) => b.press.blocked - a.press.blocked).slice(0, 3);
  return (
    <Card label={label} tone={tone} name={top.key} value={fmtR(-top.totalR)} valueTone="text-loss" onClick={() => onPick(top.key)}
      sub={<><b>{top.n}</b> lệnh, mỗi lệnh mất <b>{costText(top.costAvg)}</b>.{cost.n > top.n ? <> Các mã khác <b>{costText(((cost.totalR - top.totalR) / (cost.n - top.n)) * 100)}</b>.</> : null}</>}
      note={<>
        {top.n < COST_MIN_SAMPLE ? "Còn ít lệnh nên chưa chắc. " : !tone ? "Từng lệnh vẫn rẻ, tổng lớn là do vào nhiều lệnh. " : ""}
        {blocked.length ? <>{tone ? "Cũng nên tránh" : "Nên tránh"} {blocked.map((r, i) => <span key={r.key}>{i ? ", " : ""}<b>{r.key}</b> ({i ? "" : "nút chặn "}{r.press.blocked} lần)</span>)}.</> : null}
      </>} />
  );
}

function HourCard({ worst, loading }) {
  const label = "Giờ nên tránh";
  if (loading) return <Card label={label} value="Đang tải sổ đo…" />;
  if (!worst) return <Card label={label} value="Chưa đủ lần đo" sub={`Cần có giờ đo được từ ${HOUR_MIN_SAMPLE} lần trở lên, và giờ khác để so cùng.`} />;
  const { hour, n, avg, rest, bad, cause } = worst;
  const only = ` Chỉ xét giờ có từ ${HOUR_MIN_SAMPLE} lần đo.`; // giờ ít lần đo hơn có thể còn đắt hơn, xem ở bảng theo giờ
  const sub = <>{bad ? "Spread ăn" : `Đắt nhất là ${hour}h:`} <b>{fmtSpreadPct(avg)}</b> khoảng SL ({n} lần đo), các giờ khác <b>{fmtSpreadPct(rest)}</b>.</>;
  if (!bad) {
    const cheap = spreadTone(avg) === "win";
    return <Card label={label} tone={cheap ? "win" : ""} value="Không có giờ nào" sub={sub} note={`${cheap ? "" : "Giờ nào cũng đắt gần như nhau, đổi giờ không đỡ được."}${only}`} />;
  }
  if (!cause) return <Card label={label} tone="loss" value={`${hour}h`} valueTone="is-word text-loss" sub={sub} note={`Đắt ở nhiều mã chứ không riêng mã nào. Không gấp thì đợi qua giờ này.${only}`} />;
  const sym = symbolStatKey(cause.sym);
  return (
    <Card label={label} tone="warn" value={`${hour}h, riêng ${sym}`} valueTone="is-word text-warn" sub={sub}
      note={cause.avg === null ? <>Giờ này mới chỉ đo <b>{sym}</b>, nên đắt là do mã, chưa chắc do giờ.{only}</>
        : <>Do <b>{sym}</b> kéo lên. Bỏ mã này ra thì {hour}h còn <b>{fmtSpreadPct(cause.avg)}</b>, ngang các giờ khác, nên mã khác vẫn vào bình thường.{only}</>} />
  );
}

// ── Bảng mã ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const pressOf = (pick) => (r) => (r.press ? pick(r.press) : r.press); // undefined = sổ đo còn đang tải, null = chưa bấm lần nào
// extra: chỉ hiện khi bấm "Hiện đủ cột". small: trên điện thoại ghi thành chữ nhỏ dưới tên mã.
const COLUMNS = [
  { id: "lost", label: "R đã mất", val: (r) => (r.n ? r.totalR : null), show: (v, max) => <Bar share={Math.abs(v) / max} tone={v > 0 ? "loss" : "win"}>{fmtR(-v)}</Bar>, none: "chưa vào lệnh" },
  { id: "cost", label: "Chi phí mỗi lệnh", val: (r) => r.costAvg, show: (v) => <b>{costText(v)}</b>, tone: costTone },
  { id: "spread", label: "Spread TB", extra: true, val: (r) => r.spreadAvg, show: (v) => `${fmtSpreadPct(v)} R` },
  { id: "slip", label: "Trượt giá TB", extra: true, val: (r) => r.slipAvg, show: fmtSlip, tone: slipTone, title: (r) => (r.slipN ? `${r.slipN} lệnh có giá khớp${r.odd ? `, bỏ ${r.odd} lệnh lệch lạ` : ""}` : "chưa có giá khớp") },
  { id: "n", label: "Số lệnh", small: true, val: (r) => r.n || null },
  { id: "press", label: "Spread lúc bấm nút", val: pressOf((x) => x.pctAvg), show: fmtSpreadPct, tone: costTone },
  { id: "blocked", label: "Bị chặn", small: true, val: pressOf((x) => x.blocked || null), show: (v) => `${v} lần`, tone: () => "text-loss" },
  { id: "pressN", label: "Lần đo", extra: true, val: pressOf((x) => x.n) },
  { id: "max", label: "Cao nhất", extra: true, val: pressOf((x) => x.pctMax), show: fmtSpreadPct, tone: costTone },
  { id: "over", label: "Từ mốc cam", extra: true, val: pressOf((x) => x.over || null), show: (v) => `${v} lần`, tone: () => "text-warn" },
  { id: "med", label: "Spread thường", extra: true, val: pressOf((x) => x.spreadMed), show: px },
  { id: "ratioAvg", label: "Giãn TB", extra: true, val: pressOf((x) => x.ratioAvg), show: times, tone: ratioTone },
  { id: "ratioMax", label: "Giãn nhất", extra: true, val: pressOf((x) => x.ratioMax), show: times, tone: ratioTone },
];
const blank = (v) => v === null || v === undefined;

function SymbolTable({ rows, look, onLook, onPick }) {
  const { wide, full } = look;
  const cols = COLUMNS.filter((c) => wide || !c.extra);
  const by = look.sort && cols.find((c) => c.id === look.sort.id); // đang xếp theo cột vừa ẩn thì về thứ tự gốc
  const down = !!by && look.sort.dir === "desc";
  const list = useMemo(() => (!by ? rows : [...rows].sort((a, b) => { // rows xếp sẵn: mã lấy nhiều R nhất lên đầu
    const x = by.val(a), y = by.val(b);
    return blank(x) - blank(y) || (blank(x) ? 0 : down ? y - x : x - y); // ô trống luôn nằm cuối
  })), [rows, by, down]);
  const max = Math.max(0, ...rows.map((r) => Math.abs(r.totalR))) || 1;
  const long = list.length > FIRST_ROWS + 2;
  const rest = long && !full ? list.slice(FIRST_ROWS) : [];
  const toggle = (e) => { e.stopPropagation(); onLook({ full: !full }); };
  return (
    <div className="table-wrap perf-wrap">
      <table className={`table perf-table cost-table ${wide ? "is-wide" : ""}`}>
        <thead>
          <tr>
            <th>Mã</th>
            {cols.map((c) => (
              <th key={c.id} className={`${c.small ? "ov-wide" : ""} ${c === by ? "th-sorted" : ""}`} aria-sort={c !== by ? undefined : down ? "descending" : "ascending"}>
                <button type="button" className="perf-sort" onClick={() => onLook({ sort: c !== by ? { id: c.id, dir: "desc" } : down ? { id: c.id, dir: "asc" } : null })}>
                  {c.label}<ChevronDown size={12} className={c !== by ? "is-off" : down ? "" : "is-up"} />
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(rest.length ? list.slice(0, FIRST_ROWS) : list).map((r) => (
            <tr data-open key={r.key} className={r.n < COST_MIN_SAMPLE ? "perf-dim" : ""} onClick={() => onPick(r.key)}>
              <td className="perf-name">
                <button type="button" onClick={(e) => { e.stopPropagation(); onPick(r.key); }}>{r.key}</button>
                <div className="ov-narrow cost-under">{[r.n ? `${r.n} lệnh` : "", r.press && r.press.blocked ? `chặn ${r.press.blocked}` : ""].filter(Boolean).join(", ")}</div>
              </td>
              {cols.map((c) => {
                const v = c.val(r);
                return (
                  <td key={c.id} className={`${c.none ? "" : "mono"} ${c.small ? "ov-wide" : ""} ${!blank(v) && c.tone ? c.tone(v, isStock(r.key)) : ""}`} title={c.title ? c.title(r) : undefined}>
                    {v === undefined ? "…" : v === null ? <span className="ov-none">{c.none || "—"}</span> : c.show ? c.show(v, max) : v}
                  </td>
                );
              })}
            </tr>
          ))}
          {long ? (
            <tr data-open className="perf-mid" onClick={toggle}>
              <td colSpan={cols.length + 1}>
                <button type="button" onClick={toggle}>{full ? `Thu lại còn ${FIRST_ROWS} mã` : `Còn ${rest.length} mã, cộng lại ${fmtR(-rest.reduce((s, r) => s + r.totalR, 0))}. Bấm để xem đủ`}</button>
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

// ── Theo giờ, theo khung nến (cả trang hoặc riêng một mã) ────────────────────────────────────────────────────────────
const byKey = (order) => (a, b) => order(a.key) - order(b.key);
const hourGroups = (list) => spreadGroups(list, hourOf, isStock).sort(byKey((k) => k));
const tfGroups = (list) => spreadGroups(list, (m) => m.tf || NO_TF, isStock).sort(byKey((k) => (TF_ORDER.indexOf(k) + 99) % 100));

function SpreadTable({ first, rows, keyLabel, extra }) {
  const max = Math.max(0, ...rows.map((x) => x.pctAvg)) || 1;
  return (
    <div className="table-wrap perf-wrap">
      <table className="table perf-table">
        <thead><tr><th>{first}</th><th>Spread / SL TB</th><th>Lần đo</th><th>Cao nhất</th><th>Từ mốc cam</th><th>Bị chặn</th><th>Giãn TB</th><th>Giãn nhất</th>{extra ? <th>{extra.label}</th> : null}</tr></thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.key} className={x.n < FEW ? "perf-dim" : ""}>
              <td><b>{keyLabel ? keyLabel(x.key) : x.key}</b></td>
              <td><Bar share={x.pctAvg / max} tone={spreadTone(x.pctAvg, x.stock).replace("win", "")}>{fmtSpreadPct(x.pctAvg)}</Bar></td>
              <td className="mono">{x.n}</td>
              <td className={`mono ${costTone(x.pctMax, x.stock)}`}>{fmtSpreadPct(x.pctMax)}</td>
              <td className={`mono ${x.over ? "text-warn" : ""}`}>{x.over ? `${x.over} lần` : "—"}</td>
              <td className={`mono ${x.blocked ? "text-loss" : ""}`}>{x.blocked ? `${x.blocked} lần` : "—"}</td>
              <td className={`mono ${ratioTone(x.ratioAvg)}`}>{times(x.ratioAvg)}</td>
              <td className={`mono ${ratioTone(x.ratioMax)}`}>{times(x.ratioMax)}</td>
              {extra ? <td className="cell-soft">{extra.value(x.key)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function HourTable({ measures }) {
  const rows = hourGroups(measures);
  const day = dayOf(Math.max(...measures.map((m) => m.at))); // giờ mở cửa đổi theo mùa: gọi tên phiên theo lần đo mới nhất
  const hh = (k) => `${String(k % 24).padStart(2, "0")}:00`;
  const widest = rows.filter((x) => x.n >= FEW && x.ratioAvg !== null).sort((a, b) => b.ratioAvg - a.ratioAvg)[0];
  return (
    <>
      <SpreadTable first="Giờ (VN)" rows={rows} keyLabel={(k) => `${hh(k)} – ${hh(k + 1)}`} extra={{ label: "Phiên", value: (k) => sessionAt(k, day) }} />
      <p className="field-hint cost-gap">
        Cột <b>Giãn TB</b> so mỗi lần đo với spread thường của chính mã đó, nên không bị lệch vì giờ đó hay bấm mã nào.
        {widest && widest.ratioAvg >= 1.3 ? <> Giãn nhất là <b>{widest.key}h</b>, gấp {comma(widest.ratioAvg)} lần mức thường ({widest.n} lần đo).</> : null}
        {" "}Dòng mờ là dưới {FEW} lần đo.
      </p>
    </>
  );
}

const TfTable = ({ measures }) => (
  <>
    <SpreadTable first="Khung" rows={tfGroups(measures)} />
    <p className="field-hint cost-gap">Khung lấy theo tài khoản đặt lệnh (ô Khung ở trang Tài khoản). SL càng xa thì cùng một spread càng nhẹ, nên mã spread cao chỉ hợp đánh ở khung lớn. Dòng mờ là dưới {FEW} lần đo.</p>
  </>
);

// ── Khớp giá ─────────────────────────────────────────────────────────────────────────────────────────────────────────
function FillCards({ cost }) {
  const slow = cost.marketN - cost.marketClickN;
  return (
    <div className="stat-grid stat-grid-5">
      <StatCard label="Trượt giá, vào thị trường" value={cost.marketN ? fmtSlip(cost.marketAvg) : "—"} tone={cost.marketAvg > 0.05 ? "loss" : undefined}
        sub={cost.marketN ? `${cost.marketN} lệnh, ${slow ? `${cost.marketClickN} đo đúng lúc bấm xác nhận, ${slow} gồm cả lúc chần chừ` : "đo đúng lúc bấm xác nhận"}` : "chưa có giá khớp"} />
      <StatCard label="Trượt giá, đặt lệnh chờ" value={cost.pendN ? fmtSlip(cost.pendAvg) : "—"} tone={cost.pendAvg > 0.05 ? "loss" : undefined} sub={cost.pendN ? `${cost.pendN} lệnh, so với giá chờ` : "chưa có giá khớp"} />
      <StatCard label="Đuổi giá so với entry Fib" value={cost.chaseN ? fmtSlip(cost.chaseAvg) : "—"} tone={cost.chaseAvg > 0 ? "loss" : cost.chaseAvg < 0 ? "win" : undefined}
        sub={cost.chaseN ? `${cost.chaseN} lệnh thị trường: ${cost.chaseLate} đuổi giá, ${cost.chaseBetter} vào tốt hơn kế hoạch` : "lệnh thị trường vào từ Fib mới có"} />
      <StatCard label="Spread trung bình" value={`${fmtSpreadPct(cost.spreadAvg)} R`} sub={`${cost.n} lệnh có số đo`} />
      <StatCard label="Tổng đã mất" value={fmtR(-cost.totalR)} tone={cost.totalR > 0 ? "loss" : undefined}
        sub={`spread ${cost.n} lệnh, trượt ${cost.slipN} lệnh${cost.slipMoney === null ? "" : ` (trượt ${cost.slipMoney > 0 ? "mất" : "lợi"} ${Math.abs(cost.slipMoney).toFixed(2)} tiền tài khoản)`}${cost.odd ? `, bỏ ${cost.odd} lệnh lệch lạ` : ""}`} />
    </div>
  );
}

function SizeTable({ rows }) {
  return (
    <>
      <div className="table-wrap perf-wrap">
        <table className="table perf-table">
          <thead><tr><th>Mức vốn của lệnh</th><th>Trượt giá TB</th><th>Lệnh có giá khớp</th><th>Tệ nhất</th><th>Bằng mấy lần spread</th><th>Lot TB</th><th>Quy ra tiền</th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.key} className={x.n < COST_MIN_SAMPLE ? "perf-dim" : ""}>
                <td><b>{x.key}</b></td>
                <td className={`mono ${slipTone(x.slipAvg)}`}><b>{fmtSlip(x.slipAvg)}</b></td>
                <td className="mono">{x.n}</td>
                <td className="mono">{fmtSlip(x.worst)}</td>
                <td className="mono">{x.spreadsAvg === null ? "—" : Math.abs(x.spreadsAvg) < 0.05 ? "0.0" : `${x.spreadsAvg > 0 ? "+" : ""}${x.spreadsAvg.toFixed(1)}`}</td>
                <td className="mono">{x.lotAvg === null ? "—" : x.lotAvg.toFixed(2)}</td>
                <td className={`mono ${x.money > 0 ? "text-loss" : ""}`}>{x.money === null ? "—" : `${x.money > 0 ? "-" : "+"}${Math.abs(x.money).toFixed(2)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="field-hint cost-gap">Sàn khớp lệnh lớn tệ hơn thì cột Trượt giá TB phải tăng dần theo mức vốn (tính bằng % R nên đã chia theo cỡ lệnh). Các mức bằng nhau là cỡ lệnh hiện tại chưa làm sàn khớp tệ đi. Dòng mờ là dưới {COST_MIN_SAMPLE} lệnh.</p>
    </>
  );
}

function Terms({ measures, cost }) {
  const from = measures.length ? `, từ ${dayOf(Math.min(...measures.map((m) => m.at))).split("-").reverse().join("/")}` : "";
  const list = [
    ["% R", "10% R nghĩa là đặt rủi ro 100$ thì mất 10$."],
    ["Chi phí mỗi lệnh", "R đã mất chia cho số lệnh, gồm spread và trượt giá. Lệnh chưa có giá khớp thì mới tính được phần spread."],
    ["Spread / SL", "Spread chiếm bao nhiêu % khoảng từ giá vào tới SL. Con số này gần bằng % R mất mỗi lệnh."],
    ["Trượt giá", "Giá khớp thật so với giá sàn đúng lúc bấm xác nhận, lệnh chờ thì so với giá chờ. Số dương là khớp tệ hơn: mua cao hơn hoặc bán thấp hơn. Giá khớp Exness có sau khi EA báo SL lần đầu."],
    ["Đuổi giá", "Giá lúc vào so với entry kế hoạch trên Fib. Số âm là vào được giá tốt hơn kế hoạch. Không cộng vào chi phí."],
    ["Lệnh lệch lạ", `Lệch quá 50% R thì gần như chắc đã sửa giá hoặc SL sau khi bấm, nên không tính trượt giá của lệnh đó. ${cost.odd ? `Đang bỏ ${cost.odd} lệnh.` : "Hiện không có lệnh nào như vậy."}`],
    ["Giãn", "Spread lần đó gấp mấy lần spread thường (mức nằm giữa) của chính mã đó. Mã có từ 3 lần đo mới tính được."],
    ["Từ mốc cam", "Số lần spread từ 5% khoảng SL trở lên. Cổ phiếu Mỹ là từ 7%."],
    ["Bị chặn", "Spread vượt 7% khoảng SL (cổ phiếu Mỹ 12%) nên nút dừng lại. Bị chặn mà ngay sau đó vẫn bấm xác nhận trên sàn thì tính theo spread lúc xác nhận, không đếm là bị chặn. Mã hay bị chặn thì nên đặt lệnh chờ, hoặc tránh lúc spread giãn."],
    ["Lần đo", `Mọi lần bấm nút điền lệnh, kể cả bấm rồi không vào, và lệnh đặt trên điện thoại do EA đo lúc khớp. Bấm liền nhau trong 10 phút ở cùng một mã thì tính là một lần, lấy lần cuối. Đang có ${measures.length} lần${from}. Sổ giữ 900 lần gần nhất.`],
  ];
  return <dl className="cost-terms">{list.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

// Bấm một mã: đúng các lệnh đã tính ở dòng đó, rồi mã này theo giờ và theo khung nến.
function SymbolDetail({ row, unmeasured, resources, onViewTrade }) {
  const list = useMemo(() => [...row.trades].sort((a, b) => `${b.entryDate} ${b.entryTime}`.localeCompare(`${a.entryDate} ${a.entryTime}`)), [row.trades]);
  const x = row.press;
  return (
    <>
      <h3 className="block-title" style={{ margin: "0 0 12px" }}>{row.key}</h3>
      <div className="stat-grid stat-grid-5" style={{ marginBottom: 8 }}>
        <StatCard label="R đã mất" value={row.n ? fmtR(-row.totalR) : "—"} tone={row.totalR > 0 ? "loss" : undefined} sub={row.n ? `${row.n} lệnh có số đo` : "chưa vào lệnh nào"} />
        <StatCard label="Chi phí mỗi lệnh" value={costText(row.costAvg)} tone={spreadTone(row.costAvg, isStock(row.key)).replace("win", "")}
          sub={row.n ? `spread ${fmtSpreadPct(row.spreadAvg)}, ${row.slipN ? `trượt ${fmtSlip(row.slipAvg).replace(" R", "")}` : "chưa có giá khớp"}` : ""} />
        <StatCard label="Spread lúc bấm nút" value={x ? fmtSpreadPct(x.pctAvg) : "—"} tone={x ? spreadTone(x.pctAvg, x.stock).replace("win", "") : undefined} sub={x ? `${x.n} lần đo, cao nhất ${fmtSpreadPct(x.pctMax)}` : "chưa có lần đo nào"} />
        <StatCard label="Bị chặn" value={x && x.blocked ? `${x.blocked} lần` : "—"} tone={x && x.blocked ? "loss" : undefined} sub={x ? `${x.over} lần từ mốc cam trở lên` : ""} />
        <StatCard label="Spread thường" value={x ? px(x.spreadMed) : "—"} sub={!x ? "" : x.ratioMax === null ? "chưa đủ 3 lần đo để biết có giãn không" : `lúc giãn nhất gấp ${comma(x.ratioMax)} lần`} />
      </div>
      <h4 className="perf-h">Các lệnh của mã này ({row.n})</h4>
      {row.n ? <TradeList trades={list} resources={resources} onOpen={onViewTrade} columns={TRADE_COLUMNS} /> : <p className="empty-note">Mới bấm nút, chưa vào lệnh nào.</p>}
      {unmeasured ? <p className="field-hint cost-gap">Còn {unmeasured} lệnh khác của mã này chưa có số đo spread nên không tính ở đây.</p> : null}
      {row.measures.length ? <><h4 className="perf-h">Mã này theo giờ</h4><HourTable measures={row.measures} /><h4 className="perf-h">Mã này theo khung nến</h4><TfTable measures={row.measures} /></> : null}
    </>
  );
}

export function EntryCostPage({ trades, resources, onViewTrade }) {
  const [scope, setScope] = useState("");
  const [range, setRange] = useState("");
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const [picked, setPicked] = useNavTab("costPick", "");
  useEffect(() => () => openNavTab("costPick", ""), []); // rời trang rồi vào lại từ menu thì về bảng tổng
  // Cách xem bảng mã để ở đây chứ không trong bảng: mở một mã rồi quay lại thì bảng vẫn y như lúc nãy
  const [look, setLook] = useState(() => ({ wide: readLocalUi("costCols", "0") === "1", full: false, sort: null }));
  const changeLook = (x) => { setLook((v) => ({ ...v, ...x })); if ("wide" in x) writeLocalUi("costCols", x.wide ? "1" : "0"); };
  const root = useRef(null);
  const saveScroll = useDetailScroll(root, picked);
  const asset = useAssetFilter(trades, resources);
  const inScope = useMemo(() => expandAccountFilter(scope, resources.accounts), [resources.accounts, scope]);
  const costTrades = useMemo(() => trades.filter((t) => asset.match(t) && (!inScope || inScope.has(t.account))
    && inRange(dateKey(t) || t.entryDate, range, rangeFrom, rangeTo)), [trades, asset.match, inScope, range, rangeFrom, rangeTo]);
  const cost = useMemo(() => entryCostStats(costTrades), [costTrades]);
  const profit = useMemo(() => edgeStats(closedR(costTrades)), [costTrades]);
  const sizeRows = useMemo(() => slipBySize(costTrades, riskLevel).sort(byKey((k) => RISK_ORDER.indexOf(k))), [costTrades]);

  // Sổ đo lúc bấm nút: mọi lần bấm, kể cả bị chặn / không vào
  const [spreadLog, setSpreadLog] = useState(null);
  useEffect(() => { let alive = true; safeGet(SPREAD_LOG_KEY, []).then((v) => { if (alive) setSpreadLog(Array.isArray(v) ? v : []); }); return () => { alive = false; }; }, []);
  const loading = spreadLog === null;
  // Số MT5 → tài khoản; lần đo → khung nến (khung của tài khoản, không có thì khung của lệnh đã gắn số đo đó)
  const accByLogin = useMemo(() => new Map((resources.accounts || []).filter((a) => a && a.mt5Login).map((a) => [String(a.mt5Login).replace(/\D/g, ""), a])), [resources.accounts]);
  const tfById = useMemo(() => new Map(trades.filter((t) => t && t.spreadInfo && t.spreadInfo.id && t.timeframe).map((t) => [t.spreadInfo.id, t.timeframe])), [trades]);
  // Sổ đo từ nút + các lần EA đo cho lệnh đặt trên điện thoại (lệnh đã có số đo từ nút thì không tính hai lần)
  const logInRange = useMemo(() => [...(spreadLog || []), ...mt5SpreadRows(trades)].filter((x) => x && Number(x.at) > 0 && inRange(dayOf(Number(x.at)), range, rangeFrom, rangeTo)), [spreadLog, trades, range, rangeFrom, rangeTo]);
  const measures = useMemo(() => spreadMeasures(logInRange).map((m) => {
    const acc = accByLogin.get(m.tk) || null;
    const tf = (acc ? accountTimeframes(acc, trades).list[0] : "") || tfById.get(m.id) || "";
    return { ...m, account: acc ? acc.name : "", tf: String(tf || "").toUpperCase() };
  }).filter((m) => (!inScope || (m.account && inScope.has(m.account))) && asset.match({ symbol: m.sym, account: m.account })),
  [logInRange, accByLogin, tfById, trades, inScope, asset.match]);

  const rows = useMemo(() => entryCostBySymbol(costTrades, measures, isStock).map((r) => (loading ? { ...r, press: undefined } : r)), [costTrades, measures, loading]);
  const worst = useMemo(() => worstHour(measures, isStock), [measures]);

  const scopeBar = <DashboardFilters asset={asset} multi resources={resources} account={scope} onAccount={setScope} range={range} onRange={setRange} rangeFrom={rangeFrom} rangeTo={rangeTo} onRangeFrom={setRangeFrom} onRangeTo={setRangeTo} />;
  if (picked) {
    const row = rows.find((r) => r.key === picked);
    return (
      <div ref={root} className="cost-page">
        {scopeBar}
        <button type="button" className="btn btn-ghost" style={{ marginBottom: 14 }} onClick={() => setPicked("")}><ChevronLeft size={14} /> Tất cả mã</button>
        {row ? <SymbolDetail row={row} unmeasured={costTrades.filter((t) => spreadPctOf(t) === null && symbolStatKey(t.symbol) === row.key).length} resources={resources} onViewTrade={onViewTrade} />
          : <p className="empty-note">{loading ? "Đang tải sổ đo…" : `Trong phạm vi đang lọc không có số đo nào của ${picked}.`}</p>}
      </div>
    );
  }
  const failed = !loading && failedLoads.has(SPREAD_LOG_KEY);
  if (!loading && !rows.length) {
    return (
      <div ref={root} className="cost-page">
        {scopeBar}
        <div className="empty-state"><Coins size={28} color="var(--text-dim)" /><p>{failed ? "Chưa tải được sổ đo spread. Tải lại trang để thử lại." : "Chưa có số đo spread nào trong phạm vi này. Số đo tự có mỗi lần bấm nút điền lệnh (Exness / ThinkTrader)."}</p></div>
      </div>
    );
  }
  const pick = (key) => { saveScroll(); setPicked(key); };
  const tfs = tfGroups(measures).filter((x) => x.key !== NO_TF && x.n >= FEW).sort((a, b) => b.pctAvg - a.pctAvg);
  const tfHint = loading ? "đang tải sổ đo…" : tfs.length ? tfs.map((x) => `${x.key} ${fmtSpreadPct(x.pctAvg)}`).join(", ") : "chưa đủ lần đo để so";
  const sizes = sizeRows.filter((x) => x.n >= COST_MIN_SAMPLE && x.key !== RISK_ORDER[4]);
  const small = sizes[0], big = sizes[sizes.length - 1];
  // Khối gập phải nói được ý chính ngay ở tiêu đề, khỏi mở ra mới biết
  const hourHint = loading ? "đang tải sổ đo…" : !worst ? "chưa đủ lần đo để so"
    : `giờ có từ ${HOUR_MIN_SAMPLE} lần đo: đắt nhất ${worst.hour}h ${fmtSpreadPct(worst.avg)}${worst.cause ? ` (do ${symbolStatKey(worst.cause.sym)})` : ""}, các giờ khác ${fmtSpreadPct(worst.rest)}`;
  const sizeHint = sizes.length < 2 ? "chưa đủ lệnh để so"
    : `${big.slipAvg - small.slipAvg >= 1 ? "có vẻ có" : "chưa thấy"}: lệnh ${big.key} trượt ${fmtSlip(big.slipAvg)}, lệnh ${small.key} trượt ${fmtSlip(small.slipAvg)}`;
  const fillHint = Math.min(cost.marketN, cost.pendN) < COST_MIN_SAMPLE ? `chưa đủ lệnh để so: ${cost.marketN} lệnh thị trường, ${cost.pendN} lệnh chờ có giá khớp`
    : `${Math.abs(cost.marketAvg - cost.pendAvg) < 1 ? "hai kiểu khớp giá gần như nhau" : cost.marketAvg < cost.pendAvg ? "vào thị trường được khớp tốt hơn" : "lệnh chờ được khớp tốt hơn"}: thị trường ${fmtSlip(cost.marketAvg)}, lệnh chờ ${fmtSlip(cost.pendAvg)}`;
  return (
    <div ref={root} className="cost-page">
      {scopeBar}
      {failed ? <p className="field-hint cost-gap">Chưa tải được sổ đo lúc bấm nút nên trang này đang thiếu số. Tải lại trang để thử lại.</p> : null}
      <div className="perf-now">
        <CostCard cost={cost} profit={profit} />
        <SymbolCard rows={rows} cost={cost} onPick={pick} />
        <HourCard worst={worst} loading={loading} />
      </div>

      <div className="ov-head">
        <h3 className="block-title">Từng mã</h3>
        <button type="button" className="cap-summary-open" aria-pressed={look.wide} onClick={() => changeLook({ wide: !look.wide })}><Columns3 size={13} /> {look.wide ? "Thu bớt cột" : "Hiện đủ cột"}</button>
      </div>
      <SymbolTable rows={rows} look={look} onLook={changeLook} onPick={pick} />
      <p className="field-hint perf-foot">Bấm một mã để mở đúng các lệnh của mã đó. Dòng mờ là mã dưới {COST_MIN_SAMPLE} lệnh, chưa đủ để kết luận. Số màu cam là từ 5% khoảng SL, màu đỏ là trên 7% (cổ phiếu Mỹ 7% và 12%).</p>

      {measures.length ? (
        <>
          <Fold id="cost-hour" title="Theo giờ trong ngày" hint={hourHint}><HourTable measures={measures} /></Fold>
          <Fold id="cost-tf" title="Theo khung nến" hint={tfHint}><TfTable measures={measures} /></Fold>
        </>
      ) : null}
      {sizeRows.length ? <Fold id="cost-size" title="Lệnh lớn có bị sàn khớp tệ hơn không" hint={sizeHint}><SizeTable rows={sizeRows} /></Fold> : null}
      {cost.n ? <Fold id="cost-fill" title="Vào thị trường hay đặt lệnh chờ" hint={fillHint}><FillCards cost={cost} /></Fold> : null}
      <Fold id="cost-terms" title="Các con số này tính thế nào" hint="spread / SL, trượt giá, đuổi giá, giãn, mốc cam, bị chặn">
        <Terms measures={measures} cost={cost} />
      </Fold>
    </div>
  );
}
