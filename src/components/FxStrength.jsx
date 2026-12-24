import { Fragment, useMemo, useState } from "react";
import { Bot, Globe2, Megaphone } from "lucide-react";
import { dateKey, fmtR } from "../lib/helpers.js";
import { REGIME_MIN_CELL, REGIME_MIN_SAMPLE } from "../lib/marketRegime.js";
import { fxAutoComing, fxAutoNote, fxAutoWaiting, fxAutoWhen, fxFollowScore } from "../lib/fxAuto.js";
import { fxKink, fxKinkText, KINK_MARKS, kinkName, kinkSum, kinkWhy } from "../lib/fxKink.js";
import { DetailRow } from "./ui.jsx";
import {
  coinScore, FX_TRENDS, fxBaseQuoteStats, fxCondOf, fxPairOf, fxPhase, fxRecentCoin, fxScore, fxStats, signed, trendLabel,
} from "../lib/fxStrength.js";

export const fmtPct = (v) => (v === null || v === undefined ? "—" : `${Math.round(v)}%`);
const toneN = (v) => (v > 0 ? "text-win" : v < 0 ? "text-loss" : "");

function TrendSeg({ value, onChange, label }) {
  return (
    <div className="seg seg-sm fx-seg" data-label={label}>
      {FX_TRENDS.map((x) => (
        <button key={x.v} type="button"
          className={`seg-btn ${value === x.v ? (x.v > 0 ? "seg-active-win" : x.v < 0 ? "seg-active-loss" : "seg-active") : ""}`}
          onClick={() => onChange(value === x.v ? undefined : x.v)}>{x.label}</button>
      ))}
    </div>
  );
}

// Hai hàng gấp khúc Base / Quote: máy đọc được thì sáng sẵn, bấm để đánh dấu tay hoặc sửa. Điểm và luật ở lib/fxKink.js.
function KinkPicker({ t, pair, write }) {
  const k = fxKink(t);
  const rows = k || [["b", pair.base], ["q", pair.quote]].map(([key, code]) => ({ key, code, kind: null, auto: null }));
  const sum = kinkSum(t);
  // Bấm lại ô mình đã chọn, hoặc chọn đúng số của máy, thì thôi ghi tay: ô về theo máy (không có số máy thì về trống)
  const mark = (c, v) => {
    const undo = (c.hand && c.kind === v) || c.auto === v;
    if (undo && !c.hand) return;
    write((fc) => { if (undo) delete fc[c.key].gk; else fc[c.key].gk = v; return fc; });
  };
  const edited = rows.filter((c) => c.hand && c.auto !== null && c.auto !== c.kind);
  const note = edited.length ? `Bạn đã sửa khác máy. Máy đọc ${edited.map((c) => `${c.code} ${kinkName({ ...c, kind: c.auto, tag: "" }).trim()}`).join(", ")}. Bấm lại ô đang sáng thì về theo máy.`
    : rows.some((c) => c.auto !== null) ? (fxAutoNote(t) ? "" : `Gấp khúc máy đọc theo chỉ báo ${fxAutoWhen(t)}. Thấy sai thì bấm chọn lại.`)
    : fxAutoWaiting(t) ? ""
    : fxAutoComing(t) ? "Để trống cũng được: máy tự đọc gấp khúc sau vài phút, khi TradingView trên máy Mac đang mở."
    : k ? "" : "Lệnh này máy không có số. Nhìn bảng 📣 Cảnh báo gấp khúc trên chart rồi bấm.";
  return (
    <div className="fx-kink">
      <div className="fx-kink-head">
        <span className="fx-col-head"><Megaphone size={12} /> Gấp khúc lúc vào lệnh</span>
        <span className="fx-col-head">Điểm theo lệnh</span>
      </div>
      <div className="fx-kink-grid">
        {rows.map((c, i) => (
          <Fragment key={c.key}>
            <span className="fx-coin"><b>{c.code}</b> <small>{i ? "◇ Quote" : "◆ Base"}</small></span>
            <span className={`mono fx-col-score ${toneN(c.points) || "text-dim"}`}>{c.kind === null || (c.kind && !c.dir) ? "—" : signed(c.points)}</span>
            <div className="seg seg-sm fx-seg" role="group" aria-label={`Gấp khúc ${c.code}`}>
              {KINK_MARKS.map((x) => (
                <button key={x.v} type="button" aria-pressed={c.kind === x.v} className={`seg-btn ${c.kind === x.v ? "seg-active" : ""}`} onClick={() => mark(c, x.v)}>{x.label}</button>
              ))}
            </div>
            <span className="fx-kink-why">{kinkWhy(c, t)}</span>
          </Fragment>
        ))}
      </div>
      {sum ? (
        <div className="fx-summary">
          <span>Gấp khúc <b className={`mono ${toneN(sum.points)}`}>{signed(sum.points)}</b></span>
          <span className={toneN(sum.points)}>{sum.text.charAt(0).toUpperCase() + sum.text.slice(1)}</span>
          {sum.total === null ? null : <span>Điểm cấu trúc {sum.dct}, tính cả gấp khúc là <b className="mono">{sum.total}</b></span>}
        </div>
      ) : null}
      {note ? <p className="field-hint fx-auto"><Bot size={13} /> {note}</p> : null}
    </div>
  );
}

// Bảng điền Cấu trúc / Ngắn hạn cho hai đồng của cặp — chỉ hiện khi symbol là cặp FX.
export function FxCondPicker({ t, setT, trades }) {
  const pair = fxPairOf(t.symbol);
  const fc = fxCondOf(t);
  const recent = useMemo(() => (pair ? {
    b: fxRecentCoin(trades, t, pair.base),
    q: fxRecentCoin(trades, t, pair.quote),
  } : null), [pair && pair.base, pair && pair.quote, trades, t.entryDate, t.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!pair) return null;

  const side = (k) => (fc && fc[k]) || {};
  const write = (patchFn) => setT((prev) => {
    const p = fxPairOf(prev.symbol);
    if (!p) return prev;
    const cur = fxCondOf(prev) || { base: p.base, quote: p.quote, b: {}, q: {} };
    return fxFollowScore({ ...prev, fxCond: patchFn({ ...cur, b: { ...(cur.b || {}) }, q: { ...(cur.q || {}) } }) });
  });
  const setVal = (k, field) => (v) => write((c) => {
    if (v === undefined) delete c[k][field]; else c[k][field] = v;
    return c;
  });
  const fillRecent = () => write((c) => {
    if (recent.b) c.b = { ...c.b, ct: recent.b.ct, nh: recent.b.nh };
    if (recent.q) c.q = { ...c.q, ct: recent.q.ct, nh: recent.q.nh };
    return c;
  });
  const sc = fxScore(t);
  const empty = !fc || (coinScore(fc.b) === null && coinScore(fc.q) === null);
  const canFill = recent && (recent.b || recent.q) && empty;
  const rows = [["b", pair.base, "◆ Base"], ["q", pair.quote, "◇ Quote"]];
  const ph = sc ? fxPhase(sc.aligned.ct, sc.aligned.nh) : null;
  const auto = fxAutoNote(t) || (fxAutoWaiting(t) ? "Để trống cũng được: máy tự điền sau vài phút, khi TradingView trên máy Mac đang mở." : "");

  return (
    <div className="regime-picker fx-picker">
      <div className="regime-picker-head">
        <span className="field-label">Sức mạnh đồng tiền · {pair.base}/{pair.quote}</span>
        {canFill ? (
          <button type="button" className="btn btn-ghost btn-xs" onClick={fillRecent}
            title={[recent.b && `${pair.base}: ${recent.b.symbol} ngày ${recent.b.date}`, recent.q && `${pair.quote}: ${recent.q.symbol} ngày ${recent.q.date}`].filter(Boolean).join("\n")}>
            Điền theo nhận định gần nhất{recent.b && recent.q ? "" : ` (chỉ ${recent.b ? pair.base : pair.quote})`}
          </button>
        ) : null}
      </div>
      <div className="fx-grid">
        <span />
        <span className="fx-col-head">Cấu trúc</span>
        <span className="fx-col-head">Ngắn hạn</span>
        <span className="fx-col-head fx-col-score">Điểm</span>
        {rows.map(([k, coin, tag]) => {
          const s = coinScore(side(k));
          return (
            <Fragment key={k}>
              <span className="fx-coin"><b>{coin}</b> <small>{tag}</small></span>
              <TrendSeg label="CT" value={side(k).ct} onChange={setVal(k, "ct")} />
              <TrendSeg label="NH" value={side(k).nh} onChange={setVal(k, "nh")} />
              <span className={`mono fx-col-score ${toneN(s)}`}>{s === null ? "—" : signed(s)}</span>
            </Fragment>
          );
        })}
      </div>
      {sc ? (
        <div className="fx-summary">
          <span>Cặp <b className={`mono ${toneN(sc.pair)}`}>{signed(sc.pair)}</b></span>
          <span className="mono">CT {signed(sc.ct)} · NH {signed(sc.nh)}</span>
          <span className={sc.aligned.pair > 0 ? "text-win" : sc.aligned.pair < 0 ? "text-loss" : ""}>
            Theo lệnh {t.direction === "sell" ? "Sell" : "Buy"}: {ph.icon} {ph.label}
          </span>
        </div>
      ) : (
        <p className="field-hint" style={{ marginTop: 8 }}>Điểm đồng = Cấu trúc × 2 + Ngắn hạn · điểm cặp = Base − Quote (giống chỉ báo Xu Hướng Tuần).</p>
      )}
      <KinkPicker t={t} pair={pair} write={write} />
      {auto ? <p className="field-hint fx-auto"><Bot size={13} /> {auto}</p> : null}
    </div>
  );
}

// Dòng "Gấp khúc" trong hộp chi tiết lệnh: mỗi đồng một dòng kèm điểm, dòng cuối cộng lại
export function KinkDetailRow({ t }) {
  const k = fxKink(t);
  if (!k) return null;
  const on = k.filter((c) => c.kind);
  if (!on.length) return <DetailRow label="Gấp khúc lúc vào lệnh" value="Không đồng nào" />;
  const sum = kinkSum(t);
  return <DetailRow prose label="Gấp khúc lúc vào lệnh" value={(
    <span className="fx-kink-lines">
      {on.map((c) => (
        <span key={c.key}>
          <span><b>{c.code}</b> {kinkName(c)}</span>
          <small>{kinkWhy(c, t)}</small>
          <b className={`mono ${toneN(c.points)}`}>{c.dir ? signed(c.points) : "—"}</b>
        </span>
      ))}
      {sum && (on.length > 1 || sum.total !== null) ? (
        <small>
          {on.length > 1 ? <>Cộng lại <b className={`mono ${toneN(sum.points)}`}>{signed(sum.points)}</b>, {sum.text}. </> : null}
          {sum.total === null ? null : <>Điểm cấu trúc {sum.dct}, tính cả gấp khúc là <b className="mono">{sum.total}</b>.</>}
        </small>
      ) : null}
    </span>
  )} />;
}

// Chữ cho hộp chi tiết và tờ in; hộp chi tiết đã có dòng gấp khúc riêng nên bỏ phần đó ra (kink = false)
export function fxDetailText(t, { kink: withKink = true } = {}) {
  const fc = fxCondOf(t);
  const kink = withKink ? fxKinkText(t) : "";
  const last = kink ? `Gấp khúc lúc vào: ${kink}` : "";
  if (!fc) return last;
  const coin = (code, c) => `${code}: CT ${trendLabel(c && c.ct)} · NH ${trendLabel(c && c.nh)}${coinScore(c) === null ? "" : ` (${signed(coinScore(c))})`}`;
  const sc = fxScore(t);
  const tail = sc ? `\nCặp ${signed(sc.pair)} · CT ${signed(sc.ct)} · NH ${signed(sc.nh)} — ${fxPhase(sc.aligned.ct, sc.aligned.nh).icon} ${fxPhase(sc.aligned.ct, sc.aligned.nh).label}` : "";
  return `${coin(fc.base, fc.b)}\n${coin(fc.quote, fc.q)}${tail}${last ? `\n${last}` : ""}`;
}

// Màu ở trang Thị trường chung theo R mỗi lệnh, không theo tỷ lệ thắng: thắng 30% mà lệnh thắng to gấp mấy lần lệnh thua thì
// vẫn là đang lãi. Chưa đủ REGIME_MIN_CELL lệnh thì để xám, vì thêm một lệnh là có thể đổi dấu.
const isFew = (s) => s.rCount < REGIME_MIN_CELL;
// Tô theo số đã làm tròn như trên màn hình, không thì có lúc thấy "0.00R" màu đỏ.
const shownR = (s) => Math.round((s.avgR || 0) * 100);
export const statTone = (s) => (isFew(s) ? "regime-few" : toneN(shownR(s)));

export const StatHead = () => <><th>Số lệnh</th><th>R mỗi lệnh</th><th>Thắng</th><th>Tổng R</th></>;

// Thanh cạnh số R: dài hết ô là 1R mỗi lệnh.
export function StatCells({ s }) {
  return (
    <>
      <td className="mono">{s.count}</td>
      <td className="mono">
        <div className="regime-wr">
          <span className={statTone(s)}>{fmtR(s.avgR)}</span>
          {isFew(s) || !shownR(s) ? null : <i className={s.avgR < 0 ? "is-loss" : ""} style={{ "--w": Math.min(1, Math.abs(s.avgR)) }} />}
        </div>
      </td>
      <td className="mono">{fmtPct(s.winRate)}</td>
      <td className={`mono ${statTone(s)}`}>{s.rCount ? fmtR(s.totalR) : "—"}</td>
    </>
  );
}

// Thẻ lớn so hai phía bằng R mỗi lệnh. a là phía đang xét, b là phía để so: { name, s }.
export function SideHero({ label, a, b, children }) {
  const enough = Math.min(a.s.rCount, b.s.rCount) >= REGIME_MIN_SAMPLE;
  const gap = enough ? a.s.avgR - b.s.avgR : 0;
  const tied = Math.abs(gap) < 0.05;
  const up = gap > 0 ? a : b;
  const noRisk = a.s.count - a.s.rCount + b.s.count - b.s.rCount;
  // Xanh khi phía đang xét vừa lãi vừa hơn phía kia, đỏ khi vừa lỗ vừa kém. Đang lãi mà thẻ đỏ thì ai cũng hiểu nhầm.
  const tone = tied ? "" : gap > 0 && a.s.avgR > 0 ? "mc-hero-ok" : gap < 0 && a.s.avgR < 0 ? "mc-hero-cost" : "";
  return (
    <div className={`mc-hero ${tone}`}>
      <span className="mc-hero-label">{label}</span>
      {enough ? null : <strong className="mc-sides-few">Chưa đủ lệnh để so</strong>}
      <div className={`mc-sides ${enough ? "" : "is-few"}`}>
        {[a, b].map((x) => (
          <div key={x.name}>
            <span>{x.name}</span>
            <b className={`mono ${enough ? statTone(x.s) : ""}`}>{fmtR(x.s.avgR)}{x.s.rCount ? <small> mỗi lệnh</small> : null}</b>
            <span>{x.s.count ? `${x.s.count} lệnh · thắng ${fmtPct(x.s.winRate)}` : "Chưa có lệnh nào"}</span>
          </div>
        ))}
      </div>
      <p className="mc-hero-why">
        {!enough ? `Cần ít nhất ${REGIME_MIN_SAMPLE} lệnh mỗi bên.` : tied ? "Hai bên gần như ngang nhau." : `${up.name} đang ${up.s.avgR > 0 ? "ăn hơn" : "lỗ ít hơn"}.`}
        {noRisk ? ` ${noRisk} lệnh chưa ghi rủi ro nên không tính được R.` : ""}
        {enough ? children : null}
      </p>
    </div>
  );
}

export const FEW_NOTE = `Xanh là lãi, đỏ là lỗ, tính theo R mỗi lệnh. Xám là chưa đủ ${REGIME_MIN_CELL} lệnh nên chưa nói lên gì.`;

const LEVELS = [2, 1, 0, -1, -2];
const SIDE_LEVELS = [[1, "Ủng hộ"], [0, "Ngang"], [-1, "Cản"]];
// Nền đậm dần tới ±0,5R mỗi lệnh.
const heat = (s) => (shownR(s) && !isFew(s) ? { background: `rgba(var(--${s.avgR > 0 ? "win" : "loss"}-rgb), ${(0.1 + 0.6 * Math.min(0.5, Math.abs(s.avgR))).toFixed(2)})` } : undefined);

function HeatCell({ c, title, total }) {
  if (!c || !c.count) return <td className={total ? "fx-heat-total" : ""} title={title}><span className="fx-heat-empty">·</span></td>;
  return (
    <td className={total ? "fx-heat-total" : isFew(c) ? "fx-heat-few" : ""} style={total ? undefined : heat(c)} title={title}>
      <b className={`mono ${total ? statTone(c) : ""}`}>{fmtR(c.avgR)}</b>
      <small className="fx-heat-sub">{c.count} lệnh<i> · </i><span>thắng {fmtPct(c.winRate)}</span></small>
    </td>
  );
}

// Bảng điểm cặp kiểu chỉ báo (Base − Quote) — giữ lại để đối chiếu, gấp vào mặc định.
function PairScoreDetails({ st }) {
  return (
    <details className="regime-missing fx-pair-details">
      <summary>Theo điểm cặp Base − Quote (cách chấm của chỉ báo Xu Hướng Tuần)</summary>
      <div className="table-wrap">
        <table className="table regime-stats">
          <thead><tr><th>Điểm cặp theo lệnh</th><StatHead /></tr></thead>
          <tbody>
            {st.buckets.map((b) => <tr key={b.id} className={b.count ? "" : "regime-row-dim"}><td>{b.label}</td><StatCells s={b} /></tr>)}
          </tbody>
        </table>
      </div>
      <p className="field-hint" style={{ margin: "12px 0 8px" }}>Lưới CT × NH của cặp (CT, NH = Base − Quote, theo hướng lệnh). Số to trong ô là R mỗi lệnh.</p>
      <div className="table-wrap">
        <table className="table fx-heat">
          <thead><tr><th>CT ↓ · NH →</th>{LEVELS.map((n) => <th key={n} className="mono">{signed(n)}</th>)}</tr></thead>
          <tbody>
            {LEVELS.map((ct) => (
              <tr key={ct}>
                <th className="mono">{signed(ct)}</th>
                {LEVELS.map((nh) => <HeatCell key={nh} c={st.grid[`${ct}|${nh}`]} title={`CT ${signed(ct)} · NH ${signed(nh)} · điểm cặp ${signed(2 * ct + nh)}`} />)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function FxStatsPanel({ trades, resources, direction, onOpenTrade }) {
  const [baseFilter, setBaseFilter] = useState("g:with");
  const bq = useMemo(() => fxBaseQuoteStats(trades, resources, { direction, baseFilter }), [trades, resources, direction, baseFilter]);
  const st = useMemo(() => fxStats(trades, resources, { direction }), [trades, resources, direction]);
  const pickedLabel = (() => {
    const [kind, id] = baseFilter.split(":");
    if (kind === "g") return (bq.groups.find((g) => g.id === id) || {}).label || "";
    const p = bq.phases.find((x) => x.id === id);
    return p ? `Base ${p.icon} ${p.label.toLowerCase()}` : "";
  })();
  const pickRow = (key) => ({
    className: `fx-pick-row ${baseFilter === key ? "fx-pick-on" : ""}`,
    onClick: () => setBaseFilter(key),
    tabIndex: 0,
    onKeyDown: (e) => { if (e.key === "Enter") setBaseFilter(key); },
    title: "Bấm để xem Quote ảnh hưởng thế nào trong nhóm này",
  });

  return (
    <div>
      <p className="field-hint" style={{ marginBottom: 12 }}>
        Mọi thứ quy về hướng lệnh. <b>Base ủng hộ</b> = Base đi cùng chiều lệnh (Buy cần Base tăng).
        <b> Quote ủng hộ</b> = Quote đi ngược Base (Buy EURUSD cần USD giảm); Quote <b>cản</b> = đi cùng chiều Base.
      </p>
      {bq.recorded === 0 ? (
        <div className="empty-state">
          <Globe2 size={28} color="var(--text-dim)" />
          <p>Chưa có lệnh FX đã đóng nào điền đủ Cấu trúc / Ngắn hạn cho hai đồng. Mở form lệnh cặp FX, ở mục 1 bấm Tăng / Ngang / Giảm.</p>
        </div>
      ) : (
        <>
          <SideHero label="Vào đúng chiều đồng Base so với ngược chiều"
            a={{ name: "Lệnh thuận chiều Base", s: bq.groups[0] }} b={{ name: "Lệnh ngược chiều Base", s: bq.groups[2] }} />

          <h3 className="block-title">Bước 1 · Đồng Base so với chiều lệnh</h3>
          <p className="field-hint" style={{ marginTop: 4, marginBottom: 10 }}>Bấm một dòng để xem bước 2 cho đúng nhóm đó. {FEW_NOTE}</p>
          <div className="table-wrap">
            <table className="table regime-stats">
              <thead><tr><th>Base</th><StatHead /></tr></thead>
              <tbody>
                {bq.groups.map((g) => (
                  <tr key={g.id} {...pickRow(`g:${g.id}`)}><td><b>{g.label}</b> <small className="fx-hint-inline">{g.hint}</small></td><StatCells s={g} /></tr>
                ))}
                <tr className="fx-sub-head"><td colSpan={5}>Chi tiết Cấu trúc / Ngắn hạn của Base</td></tr>
                {bq.phases.filter((x) => x.count).map((x) => (
                  <tr key={x.id} {...pickRow(`p:${x.id}`)}><td>{x.icon} {x.label}</td><StatCells s={x} /></tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3 className="block-title" style={{ marginTop: 22 }}>Bước 2 · Quote ảnh hưởng thế nào — khi {pickedLabel.charAt(0).toLowerCase() + pickedLabel.slice(1)}</h3>
          <p className="field-hint" style={{ marginTop: 4, marginBottom: 10 }}>
            {bq.picked.count} lệnh. Số to trong ô là R mỗi lệnh. Hàng = Cấu trúc của Quote, cột = Ngắn hạn của Quote.
          </p>
          {bq.picked.count ? (
            <div className="table-wrap">
              <table className="table fx-heat">
                <thead>
                  <tr><th>Quote CT ↓ · NH →</th>{SIDE_LEVELS.map(([v, l]) => <th key={v}>{l}</th>)}<th>Cả hàng</th></tr>
                </thead>
                <tbody>
                  {SIDE_LEVELS.map(([ct, cl]) => (
                    <tr key={ct}>
                      <th>{cl}</th>
                      {SIDE_LEVELS.map(([nh, nl]) => <HeatCell key={nh} c={bq.grid[`${ct}|${nh}`]} title={`Quote: cấu trúc ${cl.toLowerCase()} · ngắn hạn ${nl.toLowerCase()}`} />)}
                      <HeatCell total c={bq.rowTot[ct]} title={`Quote cấu trúc ${cl.toLowerCase()} — mọi ngắn hạn`} />
                    </tr>
                  ))}
                  <tr>
                    <th>Cả cột</th>
                    {SIDE_LEVELS.map(([nh, nl]) => <HeatCell total key={nh} c={bq.colTot[nh]} title={`Quote ngắn hạn ${nl.toLowerCase()} — mọi cấu trúc`} />)}
                    <HeatCell total c={bq.picked} title="Toàn bộ nhóm đang chọn" />
                  </tr>
                </tbody>
              </table>
            </div>
          ) : <p className="empty-note">Chưa có lệnh nào trong nhóm này.</p>}
          <PairScoreDetails st={st} />
        </>
      )}

      {st.missingTrades.length ? (
        <details className="regime-missing">
          <summary>{st.missingTrades.length} lệnh FX đã đóng chưa điền đủ{st.partial ? ` (${st.partial} lệnh điền dở)` : ""}</summary>
          <div className="mc-worst">
            {[...st.missingTrades].sort((a, b) => (dateKey(b) || "").localeCompare(dateKey(a) || "")).slice(0, 40).map((t) => (
              <button type="button" key={t.id} className="mc-worst-row" onClick={() => onOpenTrade && onOpenTrade(t)}>
                <span className="mono mc-worst-date">{t.entryDate || "—"}</span>
                <b className="mc-worst-sym">{t.symbol || "—"}</b>
                <span className="mc-worst-note">{t.account}</span>
              </button>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}
