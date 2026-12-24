// Trang Lỗi tốn bao nhiêu R: đếm theo đúng thẻ "Có lỗi" của Nhật ký nên khớp với trang Phân tích lệnh. Khối Lỗi ở Báo cáo
// tuần / tháng cũng nằm đây vì gom lỗi cùng một cách (lib/mistakeStats.js). Cách tính cũ, so với lệnh sạch, gập ở cuối trang.
import { useMemo, useRef, useState } from "react";
import { TrendingDown } from "lucide-react";
import { DashboardFilters } from "./Dashboard.jsx";
import { dmy, SignedBar, TradeList } from "./GroupPerf.jsx";
import { Fold } from "./Overview.jsx";
import { useTradeTags } from "./TypeTags.jsx";
import { useAssetFilter } from "../lib/assetGroups.js";
import { hasR } from "../lib/groupPerf.js";
import { closedOf, dateKey, expandAccountFilter, fmtR, inRange, MISTAKE_BASES, MISTAKE_FLAG_SINCE, MISTAKE_MIN_SAMPLE, mistakeBaselineDate, mistakeCost, monthKey, periodOf, shiftPeriod, todayStr } from "../lib/helpers.js";
import { BACK, hasKind, kindRows, markMistakes, mistakeMonths, periodMistakes, sumR } from "../lib/mistakeStats.js";

const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "—");
const monthName = (key) => (key ? `T${Number(key.slice(5))}/${key.slice(2, 4)}` : "Chưa ghi ngày");
const span = (rows) => ({ min: Math.min(0, ...rows.map((r) => r.totalR)), max: Math.max(0, ...rows.map((r) => r.totalR)) });
const closeAt = (t) => `${dateKey(t)} ${t.exitTime || ""}`;
const NoR = () => <span className="err-note">chưa ghi rủi ro</span>;

// Bấm thẻ hay dòng nào cũng mở danh sách lệnh ở một chỗ. Giữ điều kiện lọc chứ không giữ danh sách, để đổi tài khoản hay
// thời gian thì danh sách vẫn khớp với con số trên bảng.
function usePicked() {
  const [pick, setPick] = useState(null); // { title, test, note, allTime }
  const ref = useRef(null);
  const show = (title, test, more = {}) => {
    setPick({ title, test, ...more });
    setTimeout(() => { if (ref.current) ref.current.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60);
  };
  return { pick, ref, show, close: () => setPick(null) };
}

function PickedList({ picked, items, resources, onOpenTrade }) {
  const { pick, ref, close } = picked;
  const trades = useMemo(() => (pick ? items.filter(pick.test).map((x) => x.t).sort((a, b) => closeAt(b).localeCompare(closeAt(a))) : []), [pick, items]);
  return (
    <div ref={ref}>
      {pick ? (
        <>
          <h4 className="perf-h">
            {pick.title} ({trades.length} lệnh){" "}
            {pick.note ? <span className="err-note mc-hint">{pick.note}</span> : null}{" "}
            <button type="button" className="chip-btn perf-sub" onClick={close}>Đóng danh sách</button>
          </h4>
          <TradeList key={pick.title} trades={trades} resources={resources} onOpen={onOpenTrade} />
        </>
      ) : null}
    </div>
  );
}

const Card = ({ tone = "", onClick, children }) => (onClick
  ? <button type="button" className={`streak-now-card perf-card ${tone}`} onClick={onClick}>{children}</button>
  : <div className={`streak-now-card ${tone}`}>{children}</div>);

function Cards({ closed, bad, rows, months, onPick }) {
  const total = sumR(closed);
  const lost = sumR(bad);
  const nR = bad.filter(hasR).length;
  const [top, next] = rows.filter((r) => !r.self && r.totalR < 0);
  const nowKey = monthKey(todayStr());
  const lastKey = monthKey(shiftPeriod("month", `${nowKey}-01`, -1));
  const now = months.find((m) => m.key === nowKey);
  const last = months.find((m) => m.key === lastKey);
  const lastName = `tháng ${Number(lastKey.slice(5))}`;
  const share = (m) => Math.round((m.items.length / m.all) * 100);
  const more = now && last ? Math.sign(share(now) - share(last)) : 0;
  return (
    <div className="perf-now mc-now">
      <Card tone={lost < 0 ? "loss" : bad.length ? "warn" : "win"} onClick={bad.length ? () => onPick("Mọi lệnh có lỗi", () => true) : undefined}>
        <span className="streak-now-label">{lost < 0 || !bad.length ? "Lỗi đã lấy mất" : "Các lệnh có lỗi cộng lại"}</span>
        <span className={`streak-now-value ${lost < 0 ? "text-loss" : bad.length ? "" : "is-word"}`}>{nR ? fmtR(lost) : bad.length ? "—" : "Không có"}</span>
        <span className="streak-now-sub">
          {bad.length ? <><b>{bad.length}</b> lệnh có lỗi trên {closed.length} lệnh đã đóng{nR ? <> · mỗi lệnh <b>{fmtR(lost / nR)}</b></> : null}</> : "Trong phạm vi đang xem chưa lệnh nào mang thẻ Có lỗi."}
        </span>
        {bad.length ? (
          <span className="streak-now-note">
            {nR ? <>{lost < 0 ? "" : "Chưa bị âm, tức là lỗi chưa bị phạt. "}Không có những lệnh này thì tổng là <b>{fmtR(total - lost)}</b> thay vì {fmtR(total)}.</> : null}
            {nR < bad.length ? ` ${bad.length - nR} lệnh chưa ghi rủi ro nên không tính được R.` : ""}
          </span>
        ) : null}
      </Card>
      <Card tone={more > 0 ? "loss" : more < 0 || (now && !now.items.length) ? "win" : ""}
        onClick={now && now.items.length ? () => onPick("Lệnh có lỗi tháng này", (x) => monthKey(dateKey(x.t)) === nowKey, { allTime: true }) : undefined}>
        <span className="streak-now-label">Tháng này</span>
        <span className={`streak-now-value ${more > 0 ? "text-loss" : now ? "" : "is-word"}`}>{now ? `${now.items.length} lệnh lỗi` : "Chưa có lệnh"}</span>
        <span className="streak-now-sub">{now ? <>Trên {now.all} lệnh đã đóng (<b>{share(now)}%</b>){now.nR ? <> · cộng lại <b>{fmtR(now.totalR)}</b></> : null}</> : "Tháng này chưa đóng lệnh nào."}</span>
        <span className="streak-now-note">
          {last ? <>{!now ? "Còn" : more > 0 ? "Nhiều hơn" : more < 0 ? "Ít hơn" : "Ngang"} {lastName}: <b>{last.items.length}</b> lệnh lỗi trên {last.all} ({share(last)}%){last.nR ? `, ${fmtR(last.totalR)}` : ""}.</> : `Không có lệnh nào đóng trong ${lastName} để so.`}
        </span>
      </Card>
      <Card tone={top ? "loss" : bad.length ? "" : "win"} onClick={top ? () => onPick(top.name, (x) => hasKind(x, top.key)) : undefined}>
        <span className="streak-now-label">Loại lỗi tốn nhất</span>
        {top ? (
          <>
            <span className="perf-card-name">{top.name}</span>
            <span className="streak-now-value text-loss">{fmtR(top.totalR)}</span>
            <span className="streak-now-sub"><b>{top.n}</b> lệnh, {top.wins ? `thắng ${top.wins}` : "không lệnh nào thắng"} · mỗi lệnh <b>{fmtR(top.avgR)}</b></span>
            {next ? <span className="streak-now-note">Kế đến: <b>{next.name}</b> {fmtR(next.totalR)}, {next.n} lệnh.</span> : null}
          </>
        ) : (
          <>
            <span className="streak-now-value is-word">Chưa thấy</span>
            <span className="streak-now-sub">
              {bad.length && !nR ? "Các lệnh có lỗi chưa ghi rủi ro nên chưa so được." : bad.length && rows.every((r) => r.self) ? "Có lệnh tự chấm thấp nhưng chưa lệnh nào ghi sai ở đâu." : "Chưa loại lỗi nào cộng lại bị âm."}
            </span>
          </>
        )}
      </Card>
    </div>
  );
}

// Ở các bảng dưới, cả dòng bấm được; nút ở cột đầu để dùng bàn phím, cú bấm của nó tự nổi lên dòng.
const KINDS_SHOWN = 7;
function KindTable({ rows, inMonth, onPick }) {
  const [full, setFull] = useState(false);
  const bar = span(rows);
  const line = (r) => (
    <tr data-open key={r.key} onClick={() => onPick(r.name, (x) => hasKind(x, r.key))}>
      <td className="perf-name score-name">
        <button type="button">{r.name}</button>
        {r.self ? null : <> <span className="mc-from">{r.from}</span></>}
        <span className="ov-narrow err-note">{r.n} lệnh{inMonth(r.key) ? `, tháng này ${inMonth(r.key)}` : ""}</span>
      </td>
      <td>{r.nR ? <SignedBar value={r.totalR} {...bar} /> : <NoR />}</td>
      <td className="mono ov-wide">{r.n}</td>
      <td className="mono ov-wide">{pct(r.wins, r.n)}</td>
      <td className="mono ov-wide">{inMonth(r.key) || "·"}</td>
    </tr>
  );
  return (
    <div className="table-wrap perf-wrap">
      <table className="table perf-table mc-kinds">
        <thead><tr><th>Loại lỗi</th><th>Tổng R</th><th className="ov-wide">Số lệnh</th><th className="ov-wide">Thắng</th><th className="ov-wide">Tháng này</th></tr></thead>
        <tbody>
          {[
            { key: "named", title: "Lỗi đã ghi rõ", hint: "tick hoặc chọn lỗi ngay trong lệnh", list: rows.filter((r) => !r.self) },
            { key: "self", title: "Tự chấm thấp", hint: "điểm chấm chung cả lệnh: xếp Giao dịch Tồi hoặc cho ít sao", list: rows.filter((r) => r.self) },
          ].filter((g) => g.list.length).map(({ key, title, hint, list }) => {
            const cut = !full && list.length > KINDS_SHOWN + 1;
            return [
              <tr key={key} className="score-head"><td colSpan={5}><div><b>{title}</b><span>{hint}</span></div></td></tr>,
              ...(cut ? list.slice(0, KINDS_SHOWN) : list).map(line),
              cut ? <tr data-open key={`${key}+`} className="perf-mid" onClick={() => setFull(true)}><td colSpan={5}><button type="button">Còn {list.length - KINDS_SHOWN} loại nữa, bấm để xem đủ</button></td></tr> : null,
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}

const MONTHS_SHOWN = 6;
function MonthTable({ months, onPick }) {
  const [full, setFull] = useState(false);
  const list = full || months.length <= MONTHS_SHOWN + 1 ? months : months.slice(0, MONTHS_SHOWN);
  const bar = span(months);
  return (
    <div className="table-wrap perf-wrap">
      <table className="table perf-table">
        <thead><tr><th>Tháng</th><th>Lệnh lỗi</th><th>R của lệnh lỗi</th></tr></thead>
        <tbody>
          {list.map((m) => {
            const name = monthName(m.key);
            const open = m.items.length ? () => onPick(`Lệnh có lỗi ${m.key ? name : "chưa ghi ngày"}`, (x) => monthKey(dateKey(x.t)) === m.key, { allTime: true }) : undefined;
            return (
              <tr data-open={open ? "" : undefined} key={m.key} onClick={open} style={open ? undefined : { cursor: "default" }}>
                <td className="perf-name">{open ? <button type="button">{name}</button> : <b>{name}</b>}</td>
                <td className="mono">{m.items.length} / {m.all} <span className="err-note">({pct(m.items.length, m.all)})</span></td>
                <td>{m.nR ? <SignedBar value={m.totalR} {...bar} /> : m.items.length ? <NoR /> : <span className="err-note">không có lệnh lỗi</span>}</td>
              </tr>
            );
          })}
          {list.length < months.length ? <tr data-open className="perf-mid" onClick={() => setFull(true)}><td colSpan={3}><button type="button">Còn {months.length - list.length} tháng nữa, bấm để xem đủ</button></td></tr> : null}
        </tbody>
      </table>
    </div>
  );
}

const WORST_SHOWN = 5;
function WorstTable({ bad, onOpenTrade }) {
  const list = useMemo(() => bad.filter((x) => hasR(x) && x.r.rr < 0).sort((a, b) => a.r.rr - b.r.rr).slice(0, WORST_SHOWN), [bad]);
  if (!list.length) return <p className="empty-note">Chưa lệnh lỗi nào bị lỗ.</p>;
  return (
    <div className="table-wrap perf-wrap">
      <table className="table perf-table">
        <thead><tr><th>Mã</th><th>R</th><th>Lỗi đã ghi</th></tr></thead>
        <tbody>
          {list.map((x) => {
            const named = x.kinds.filter((k) => !k.self);
            const note = String(x.t.mistakeNote || "").replace(/\s+/g, " ").trim();
            return (
              <tr data-open key={x.t.id} onClick={() => onOpenTrade(x.t)}>
                <td className="perf-name mc-sym"><button type="button">{x.t.symbol || "Chưa ghi mã"}</button><small>{dmy(dateKey(x.t))}</small></td>
                <td className="mono text-loss">{fmtR(x.r.rr)}</td>
                <td className="mc-why"><span>{(named.length ? named : x.kinds).map((k) => k.name).join(" · ")}</span>{note ? <small title={note}>{note}</small> : null}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function MistakeCostPage({ trades, resources, onOpenTrade }) {
  const [scope, setScope] = useState("");
  const [range, setRange] = useState("");
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const picked = usePicked();
  const tagsOf = useTradeTags();
  const asset = useAssetFilter(trades, resources);
  const inScope = useMemo(() => expandAccountFilter(scope, resources.accounts), [resources.accounts, scope]);
  // Thẻ và cột Tháng này, khối Từng tháng không theo ô Thời gian: lọc 7 ngày mà cắt cụt tháng thì so tháng nọ với tháng kia sai.
  const allTime = useMemo(() => markMistakes(closedOf(trades.filter((t) => asset.match(t) && (!inScope || inScope.has(t.account)))), tagsOf), [trades, asset.match, inScope, tagsOf]);
  const closed = useMemo(() => allTime.filter((x) => inRange(dateKey(x.t), range, rangeFrom, rangeTo)), [allTime, range, rangeFrom, rangeTo]);
  const bad = useMemo(() => closed.filter((x) => x.kinds.length), [closed]);
  const allBad = useMemo(() => allTime.filter((x) => x.kinds.length), [allTime]);
  const rows = useMemo(() => kindRows(bad), [bad]);
  const months = useMemo(() => mistakeMonths(allTime), [allTime]);
  const nowKey = monthKey(todayStr());
  const inMonth = (key) => ((months.find((m) => m.key === nowKey) || { items: [] }).items.filter((x) => hasKind(x, key)).length);
  const scopeBar = <DashboardFilters asset={asset} multi resources={resources} account={scope} onAccount={setScope} range={range} onRange={setRange} rangeFrom={rangeFrom} rangeTo={rangeTo} onRangeFrom={setRangeFrom} onRangeTo={setRangeTo} />;

  if (!closed.length) {
    return (
      <div>
        {scopeBar}
        <div className="empty-state">
          <TrendingDown size={28} color="var(--text-dim)" />
          <p>Chưa có lệnh nào đã đóng trong phạm vi đang chọn.</p>
        </div>
      </div>
    );
  }
  const oldCount = closed.filter((x) => x.t.hasMistake).length;
  return (
    <div>
      {scopeBar}
      <Cards closed={closed} bad={bad} rows={rows} months={months} onPick={picked.show} />
      <p className="field-hint perf-foot">
        Trang này đếm mọi lệnh mang thẻ Có lỗi ở Nhật ký. Trước đây chỉ đếm lệnh đã bấm "Lệnh này có lỗi" ở mục 8 ({oldCount} lệnh), nên số khác trước.
        {" "}Thẻ này gồm cả lệnh tự chấm thấp, thường chấm khi đã biết thua, nên phần R mất thật vì lỗi có thể nhỏ hơn.
        {range ? " Thẻ và cột Tháng này, bảng Từng tháng luôn đếm trọn tháng, không theo ô Thời gian." : ""}
      </p>
      {bad.length ? (
        <>
          <h4 className="perf-h">
            Loại lỗi nào tốn nhất{" "}
            {rows.reduce((s, r) => s + r.n, 0) > bad.length ? <span className="err-note mc-hint">một lệnh có thể dính nhiều lỗi, nên các dòng cộng lại nhiều hơn {bad.length} lệnh</span> : null}
          </h4>
          <KindTable rows={rows} inMonth={inMonth} onPick={picked.show} />
          <p className="field-hint perf-foot">
            Bấm một dòng để xem các lệnh đó ở dưới.{rows.some((r) => r.totalR > 0) ? " Dòng xanh là mắc lỗi mà vẫn ra lời: lần đó chưa bị phạt, không phải là nên làm." : ""}
          </p>
        </>
      ) : null}
      {months.some((m) => m.items.length) ? (
        <div className="chart-row mc-two">
          <div>
            <h4 className="perf-h">Từng tháng</h4>
            <MonthTable months={months} onPick={picked.show} />
          </div>
          <div>
            <h4 className="perf-h">Lệnh lỗi tốn nhất</h4>
            <WorstTable bad={bad} onOpenTrade={onOpenTrade} />
          </div>
        </div>
      ) : null}
      <PickedList picked={picked} items={picked.pick && picked.pick.allTime ? allBad : bad} resources={resources} onOpenTrade={onOpenTrade} />
      <Fold id="mistakeOld" title="Cách tính cũ" hint="so với lệnh sạch, chỉ đếm nút Lệnh này có lỗi ở mục 8">
        <CleanCompare trades={trades} closed={closed} resources={resources} />
      </Fold>
    </div>
  );
}

// ---- Cách tính cũ ------------------------------------------------------------------------------------------
const pct1 = (v) => (v === null || v === undefined ? "—" : `${v.toFixed(1)}%`);
// Làm tròn 1 chữ số: mẫu vài chục lệnh không đủ chính xác để ghi "12.37R".
const cost1 = (v) => (v === null || v === undefined ? "—" : `${Math.abs(v).toFixed(1)}R`);
const rTone = (v) => (v > 0 ? "text-win" : v < 0 ? "text-loss" : "");

function GroupCard({ title, kind, s }) {
  return (
    <div className={`mc-group mc-group-${kind}`}>
      <h4 className="mc-group-title">{title}</h4>
      <div className="mc-group-rows">
        <div><span>Số lệnh tính được R</span><b className="mono">{s.rCount}</b></div>
        <div><span>Tỷ lệ thắng</span><b className="mono">{pct1(s.winRate)}</b></div>
        <div><span>R mỗi lệnh</span><b className={`mono ${rTone(s.avgR)}`}>{fmtR(s.avgR)}</b></div>
        <div><span>Tổng R</span><b className={`mono ${rTone(s.totalR)}`}>{fmtR(s.totalR)}</b></div>
      </div>
    </div>
  );
}

function CleanCompare({ trades, closed, resources }) {
  const [basis, setBasis] = useState("trade");
  // null là chưa tự chỉnh, khác với chuỗi rỗng là cố ý xóa mốc để tính từ đầu. Mốc tự động: xem mistakeBaselineDate.
  const [fromOverride, setFromOverride] = useState(null);
  const [reviewedOnly, setReviewedOnly] = useState(true);
  const autoFrom = useMemo(() => mistakeBaselineDate(trades), [trades]);
  const from = basis === "setup" ? "" : (fromOverride === null ? autoFrom : fromOverride);
  const r = useMemo(() => mistakeCost(closed.map((x) => x.t), { basis, from, reviewedOnly }, resources), [closed, basis, from, reviewedOnly, resources]);
  const out = [];
  if (r.excluded.beforeFrom) out.push(`${r.excluded.beforeFrom} lệnh trước ngày ${from}${from === MISTAKE_FLAG_SINCE ? " (lúc đó web chưa có nút này, để trống không có nghĩa là sạch)" : ""}`);
  if (r.excluded.unreviewed) out.push(`${r.excluded.unreviewed} lệnh chưa ${basis === "setup" ? "soi lỗi setup" : "chấm mục 7"}`);
  if (r.flaggedNoR) out.push(`${r.flaggedNoR} lệnh có lỗi chưa ghi rủi ro`);
  return (
    <div className="mc-old">
      <p className="field-hint">
        Cách này hỏi câu khác: nếu những lệnh lỗi đánh được như lệnh sạch thì có thêm bao nhiêu R. Nó không xem thẻ Có lỗi, nên trong số lệnh "sạch" ở đây vẫn có lệnh mang thẻ đó.
      </p>
      <div className="mc-controls">
        <label className="mc-control">
          <span className="field-label">Tính theo</span>
          <select className="input" value={basis} onChange={(e) => setBasis(e.target.value)}>
            {MISTAKE_BASES.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </select>
        </label>
        {basis !== "setup" ? (
          <>
            <label className="mc-control">
              <span className="field-label">Lệnh sạch tính từ ngày</span>
              <input type="date" className="input" value={from} onChange={(e) => setFromOverride(e.target.value)} />
            </label>
            <label className="mc-check">
              <input type="checkbox" checked={reviewedOnly} onChange={(e) => setReviewedOnly(e.target.checked)} />
              <span>Chỉ tính lệnh sạch đã chấm mục 7 (đã xem lại)</span>
            </label>
            {fromOverride !== null && fromOverride !== autoFrom ? (
              <button type="button" className="btn btn-ghost mc-reset" onClick={() => setFromOverride(null)}>Về mốc tự động</button>
            ) : null}
          </>
        ) : null}
      </div>
      {!r.mistake.rCount ? <p className="empty-note">Trong phạm vi đang xem chưa có lệnh lỗi nào tính theo cách này.</p> : (
        <>
          <div className={`mc-hero ${r.cost > 0 ? "mc-hero-cost" : "mc-hero-ok"}`}>
            {!r.clean.rCount ? <p className="mc-hero-why">Có {r.mistake.rCount} lệnh có lỗi nhưng chưa có lệnh sạch nào để so.</p> : (
              <>
                <span className="mc-hero-label">{r.cost > 0 ? "Đánh được như lệnh sạch thì có thêm khoảng" : "Lệnh lỗi đang không tệ hơn lệnh sạch"}</span>
                {r.cost > 0 ? <span className="mc-hero-value">{cost1(r.cost)}</span> : null}
                <p className="mc-hero-why">Lệnh sạch trung bình <b>{fmtR(r.clean.avgR)}</b>, lệnh có lỗi <b>{fmtR(r.mistake.avgR)}</b>, lấy phần chênh nhân với {r.mistake.rCount} lệnh có lỗi.</p>
              </>
            )}
            {r.smallSample ? <p className="mc-hero-warn">Mới có {r.mistake.rCount} lệnh lỗi và {r.clean.rCount} lệnh sạch, mỗi bên cần ít nhất {MISTAKE_MIN_SAMPLE} lệnh thì số này mới đáng xem.</p> : null}
          </div>
          <div className="mc-groups">
            <GroupCard title="Lệnh có lỗi" kind="bad" s={r.mistake} />
            <GroupCard title="Lệnh sạch" kind="good" s={r.clean} />
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Tháng</th><th>Lệnh có lỗi</th><th>Tỷ lệ lỗi</th><th>R mỗi lệnh lỗi</th><th>Mất so với lệnh sạch</th></tr></thead>
              <tbody>
                {r.months.map((m) => (
                  <tr key={m.month} style={{ cursor: "default" }}>
                    <td className="mono">{m.month}</td>
                    <td className="mono">{m.count}</td>
                    <td className="mono">{pct1(m.share)}</td>
                    <td className={`mono ${rTone(m.avgR)}`}>{fmtR(m.avgR)}</td>
                    <td className={`mono ${m.cost > 0 ? "text-loss" : ""}`}>{m.cost === null ? "—" : m.cost > 0 ? `-${cost1(m.cost)}` : "không mất"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {out.length ? <p className="field-hint">Không đưa vào so: {out.join("; ")}.</p> : null}
    </div>
  );
}

// ---- Khối Lỗi ở Báo cáo tuần / tháng ------------------------------------------------------------------------
// Lỗi của kỳ đang xem đặt cạnh 3 kỳ trước, để thấy lỗi nào cứ dính lại.
export function PeriodMistakes({ trades, resources, mode, from, onOpenTrade }) {
  const picked = usePicked();
  const tagsOf = useTradeTags();
  const { noun } = periodOf(mode);
  const marked = useMemo(() => markMistakes(closedOf(trades), tagsOf), [trades, tagsOf]);
  const { all, bad, rows } = useMemo(() => periodMistakes(marked, mode, from), [marked, mode, from]);
  const bar = span(rows);
  return (
    <div className="mc-week">
      <h4 className="perf-h">
        Lỗi {noun} này{" "}
        {bad.length ? <span className="err-note mc-hint">{bad.length} lệnh có lỗi trên {all.length} lệnh, cộng lại {fmtR(sumR(bad))}{rows.reduce((s, r) => s + r.items.length, 0) > bad.length ? ". Một lệnh có thể dính nhiều lỗi." : ""}</span> : null}
      </h4>
      {!bad.length ? <p className="empty-note">Chưa lệnh nào {noun} này bị ghi lỗi.</p> : (
        <div className="table-wrap perf-wrap">
          <table className="table perf-table mc-period">
            <thead><tr><th>Lỗi</th><th className="ov-wide">Số lệnh</th><th>R {noun} này</th><th className="ov-wide">{BACK} {noun} trước đó</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const ids = new Set([...r.items, ...r.before].map((x) => x.t.id));
                const past = r.before.length ? `${r.before.length} lệnh, ${fmtR(sumR(r.before))}` : "không có";
                const open = () => picked.show(r.name, (x) => ids.has(x.t.id), { note: r.before.length ? `${r.items.length} lệnh ${noun} này, ${r.before.length} lệnh trong ${BACK} ${noun} trước đó` : "" });
                return (
                  <tr data-open={open ? "" : undefined} key={r.key} onClick={open}>
                    <td className={`perf-name ${r.seen > 1 && !r.self ? "mc-again" : "mc-once"}`}>
                      <button type="button">{r.name}</button>
                      {r.seen > 1 && !r.self ? <> <span className="mc-from">dính {r.seen} trong {BACK + 1} {noun}</span></> : null}
                      <span className="ov-narrow err-note"><span>{r.items.length} lệnh</span><span>{BACK} {noun} trước đó: {r.before.length} lệnh</span></span>
                    </td>
                    <td className="mono ov-wide">{r.items.length}</td>
                    <td>{r.nR ? <SignedBar value={r.totalR} {...bar} /> : <NoR />}</td>
                    <td className={`ov-wide ${r.before.length ? "" : "text-dim"}`}>{past}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <PickedList picked={picked} items={marked} resources={resources} onOpenTrade={onOpenTrade} />
    </div>
  );
}
