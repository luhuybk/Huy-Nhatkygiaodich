// Trang Phân tích lệnh: những gì tự chấm ở từng lệnh (sao, lựa chọn, Tốt / Tồi) có ăn khớp với kết quả không, và chỗ nào
// đang làm mất nhiều R nhất. Lựa chọn hay dùng nhất của mỗi mục là mốc so sánh; bảng chỉ liệt kê những lần chọn khác đi.
import { useMemo, useRef, useState } from "react";
import { Target } from "lucide-react";
import { DashboardFilters } from "./Dashboard.jsx";
import { RBars, TradeList, Verdict } from "./GroupPerf.jsx";
import { useTradeTags } from "./TypeTags.jsx";
import { SignedBar } from "./ui.jsx";
import { useAssetFilter } from "../lib/assetGroups.js";
import { GRADE_OPTIONS } from "../lib/constants.js";
import { gradeOf, byCloseOrder, closedOf, closedOfUSD, dateKey, expandAccountFilter, fmtR, inRange, toFilterList } from "../lib/helpers.js";
import { addLuck, hasR, perfRows, verdictOf } from "../lib/groupPerf.js";
import { PILLARS } from "../lib/tradeTypes.js";

const FIELDS = [
  { key: "setupNote", label: "Nhận xét setup" },
  { key: "entrySkill", label: "Vào lệnh" },
  { key: "inTradeSkill", label: "Trong lệnh" },
  { key: "exitSkill", label: "Thoát lệnh" },
  { key: "riskAction", label: "Quản trị vốn", choice: true }, // tăng / giảm vốn là quyết định, không phải lỗi
  { key: "psychology", label: "Tâm lý" },
];
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "—");
const rows = (closed, keyOf) => addLuck(perfRows(closed, keyOf)).map((r) => ({ ...r, verdict: verdictOf(r) }));
const stars = (t, key) => Number(t[key]) || 0;

function Cards({ closed, leak, onPick }) {
  const tagsOf = useTradeTags();
  const data = useMemo(() => {
    const kind = (t) => { const ids = tagsOf(t).map((x) => x.id); return ids.includes("D") ? "bad" : ids.includes("X") ? null : "clean"; };
    const byErr = rows(closed, kind);
    // Sao: lệnh 5★ cả bốn trụ so với lệnh có ít nhất một trụ dưới 5★.
    const byStar = rows(closed, (t) => {
      const got = PILLARS.map(([k]) => stars(t, k)).filter(Boolean);
      return got.length ? (got.every((v) => v === 5) ? "full" : "part") : null;
    });
    const all = closed.flatMap((x) => PILLARS.map(([k]) => stars(x.t, k))).filter(Boolean);
    return {
      bad: byErr.find((r) => r.key === "bad"), clean: byErr.find((r) => r.key === "clean"),
      full: byStar.find((r) => r.key === "full"), part: byStar.find((r) => r.key === "part"),
      share5: all.length ? all.filter((v) => v === 5).length / all.length : null,
    };
  }, [closed, tagsOf]);
  const { bad, clean, full, part, share5 } = data;
  const total = closed.reduce((s, x) => s + (hasR(x) ? x.r.rr : 0), 0);
  const told = part && ["sureGood", "sureBad", "leanGood", "leanBad"].includes(part.verdict);
  const starWord = share5 === null ? "Chưa chấm" : told ? (part.good ? "Ngược lại" : "Có") : "Chưa";
  return (
    <div className="perf-now">
      {leak ? (
        <button type="button" className="streak-now-card perf-card loss" onClick={() => onPick(`${leak.field}: ${leak.key}`, leak.items)}>
          <span className="streak-now-label">Chỗ làm mất nhiều nhất</span>
          <span className="perf-card-name">{leak.key}</span>
          <span className="streak-now-value text-loss">{fmtR(leak.totalR)}</span>
          <span className="streak-now-sub">{leak.field} · <b>{leak.n}</b> lệnh · mỗi lệnh <b>{fmtR(leak.avgR)}</b></span>
          <RBars items={leak.recent} />
          <span className="streak-now-note">Bình thường ({leak.usual.key}) thì mỗi lệnh {fmtR(leak.usual.avgR)}.</span>
        </button>
      ) : (
        <div className="streak-now-card win">
          <span className="streak-now-label">Chỗ làm mất nhiều nhất</span>
          <span className="streak-now-value is-word">Chưa thấy</span>
          <span className="streak-now-sub">Chưa có lựa chọn nào khác thường mà cộng lại bị âm.</span>
        </div>
      )}
      {bad ? (
        <button type="button" className={`streak-now-card perf-card ${bad.totalR < 0 ? "loss" : "warn"}`} onClick={() => onPick("Lệnh có lỗi", bad.items)}>
          <span className="streak-now-label">Các lệnh có lỗi cộng lại</span>
          <span className={`streak-now-value ${bad.totalR < 0 ? "text-loss" : "text-win"}`}>{fmtR(bad.totalR)}</span>
          <span className="streak-now-sub"><b>{bad.n}</b> lệnh · thắng <b>{pct(bad.wins, bad.n)}</b> · mỗi lệnh <b>{fmtR(bad.avgR)}</b></span>
          <RBars items={bad.recent} />
          <span className="streak-now-note">
            {clean ? <>Không lỗi: {clean.n} lệnh · thắng {pct(clean.wins, clean.n)} · mỗi lệnh <b>{fmtR(clean.avgR)}</b>. </> : null}
            Bỏ hết lệnh có lỗi thì tổng là <b>{fmtR(total - bad.totalR)}</b> thay vì {fmtR(total)}.
          </span>
        </button>
      ) : (
        <div className="streak-now-card win">
          <span className="streak-now-label">Các lệnh có lỗi cộng lại</span>
          <span className="streak-now-value is-word">Không có</span>
          <span className="streak-now-sub">Trong phạm vi đang xem chưa lệnh nào bị ghi lỗi.</span>
        </div>
      )}
      <div className="streak-now-card">
        <span className="streak-now-label">Chấm sao có tách được lệnh tốt và lệnh xấu không?</span>
        <span className="streak-now-value is-word">{starWord}</span>
        {share5 === null ? <span className="streak-now-sub">Chưa lệnh nào được chấm sao. Chấm ở mục 2 đến 5 trong lệnh.</span> : (
          <>
            <span className="streak-now-sub">
              {full ? <>5★ cả bốn trụ: <b>{full.n}</b> lệnh, mỗi lệnh <b>{fmtR(full.avgR)}</b>. </> : null}
              {part ? <>Có trụ dưới 5★: <b>{part.n}</b> lệnh, mỗi lệnh <b>{fmtR(part.avgR)}</b>.</> : null}
            </span>
            <span className="streak-now-note">
              {Math.round(share5 * 100)}% số sao đã chấm là 5★.{share5 >= 0.85 ? " Gần như lệnh nào cũng 5★ thì sao không chỉ ra được chỗ yếu; chỉ nên cho 5★ khi không có gì phải sửa." : ""}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

const STAR_FILL = { 5: "var(--border)", 4: "rgba(var(--accent-rgb), .38)", 3: "rgba(var(--accent-rgb), .68)", 2: "var(--accent)", 1: "var(--loss)" };
function PillarTable({ closed, onPick }) {
  const list = useMemo(() => PILLARS.map(([key, label]) => {
    const rated = closed.filter((x) => stars(x.t, key) > 0);
    const split = rows(rated, (t) => (stars(t, key) === 5 ? "full" : "low"));
    return {
      key, label, n: rated.length, avg: rated.length ? rated.reduce((s, x) => s + stars(x.t, key), 0) / rated.length : null,
      counts: [5, 4, 3, 2, 1].map((s) => ({ s, n: rated.filter((x) => stars(x.t, key) === s).length })).filter((c) => c.n),
      full: split.find((r) => r.key === "full"), low: split.find((r) => r.key === "low"),
    };
  }), [closed]);
  return (
    <div className="table-wrap perf-wrap">
      <table className="table perf-table">
        <thead><tr><th>Trụ</th><th>Trung bình</th><th>Đã chấm thế nào</th><th>R mỗi lệnh khi 5★</th><th>R mỗi lệnh khi dưới 5★</th><th>Đáng tin chưa?</th></tr></thead>
        <tbody>
          {list.map((p) => (
            <tr data-open={p.low ? "" : undefined} key={p.key} onClick={p.low ? () => onPick(`${p.label} dưới 5★`, p.low.items) : undefined} style={p.low ? undefined : { cursor: "default" }}>
              <td className="perf-name">{p.low ? <button type="button" onClick={(e) => { e.stopPropagation(); onPick(`${p.label} dưới 5★`, p.low.items); }}>{p.label}</button> : <b>{p.label}</b>}</td>
              <td className="mono">{p.avg === null ? "—" : `${p.avg.toFixed(2)} ★`}</td>
              <td>
                {p.n ? (
                  <>
                    <span className="star-bar">{p.counts.map((c) => <i key={c.s} style={{ flexGrow: c.n, background: STAR_FILL[c.s] }} title={`${c.s}★: ${c.n} lệnh`} />)}</span>
                    <span className="star-cap">{p.counts.map((c) => <span key={c.s}><i style={{ background: STAR_FILL[c.s] }} />{c.s}★ {c.n}</span>)}</span>
                  </>
                ) : <span className="err-note">Chưa chấm lệnh nào</span>}
              </td>
              <td className="mono">{p.full ? fmtR(p.full.avgR) : "—"}</td>
              <td className="mono">{p.low ? <>{fmtR(p.low.avgR)} <span className="err-note">({p.low.n} lệnh)</span></> : "—"}</td>
              <td>{p.low ? <Verdict row={p.low} /> : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ChoiceTable({ groups, onPick }) {
  const all = groups.flatMap((g) => g.others);
  const min = Math.min(0, ...all.map((r) => r.totalR));
  const max = Math.max(0, ...all.map((r) => r.totalR));
  return (
    <div className="table-wrap perf-wrap">
      <table className="table perf-table">
        <thead><tr><th>Chọn khác đi</th><th>Tổng R</th><th>Số lệnh</th><th>Thắng</th><th>R mỗi lệnh</th><th>24 lệnh gần nhất</th><th>Đáng tin chưa?</th></tr></thead>
        <tbody>
          {groups.map((g) => [
            <tr key={g.key} className="score-head">
              <td colSpan={7}>
                <div><b>{g.label}</b>
                {g.usual ? <span>Hay chọn nhất: {g.usual.key} ({g.usual.n} lệnh, mỗi lệnh {fmtR(g.usual.avgR)}){g.others.length ? "" : " — chưa lần nào chọn khác"}</span> : <span>Chưa lệnh nào điền mục này</span>}</div>
              </td>
            </tr>,
            ...g.others.map((r) => (
              <tr data-open key={`${g.key}|${r.key}`} onClick={() => onPick(`${g.label}: ${r.key}`, r.items)} className={r.verdict === "few" || r.verdict === "noR" ? "perf-dim" : ""}>
                <td className="perf-name score-name"><button type="button" onClick={(e) => { e.stopPropagation(); onPick(`${g.label}: ${r.key}`, r.items); }}>{r.key}</button></td>
                <td><SignedBar value={r.totalR} min={min} max={max} /></td>
                <td className="mono">{r.n}</td>
                <td className="mono">{pct(r.wins, r.n)}</td>
                <td className="mono">{fmtR(r.avgR)}</td>
                <td><RBars items={r.recent} /></td>
                <td><Verdict row={r} /></td>
              </tr>
            )),
          ])}
        </tbody>
      </table>
    </div>
  );
}

const GRADE_NOTE = {
  "tot-thang": "Đúng luật và được trả công.",
  "tot-thua": "Đúng luật mà thua: chi phí bình thường.",
  "toi-thang": "Sai luật mà vẫn ăn: dễ lặp lại nhất.",
  "toi-thua": "Sai luật và mất tiền: đáng sửa trước.",
};
const GRADE_TONE = { "tot-thang": "win", "tot-thua": "", "toi-thang": "warn", "toi-thua": "loss" };
function GradeGrid({ closed, onPick }) {
  const by = useMemo(() => new Map(perfRows(closed, (t) => (GRADE_NOTE[gradeOf(t)] ? gradeOf(t) : null)).map((r) => [r.key, r])), [closed]);
  const total = [...by.values()].reduce((s, r) => s + r.n, 0);
  if (!total) return <p className="empty-note">Chưa lệnh nào được xếp Giao dịch Tốt / Tồi.</p>;
  return (
    <div className="grade-2x2">
      {["tot-thang", "tot-thua", "toi-thang", "toi-thua"].map((id) => {
        const r = by.get(id);
        const label = (GRADE_OPTIONS.find((g) => g.id === id) || {}).label;
        return (
          <button key={id} type="button" disabled={!r} className={`streak-now-card perf-card ${GRADE_TONE[id]}`} onClick={() => onPick(label, r.items)}>
            <span className="streak-now-label">{label}</span>
            <span className={`streak-now-value ${r ? (r.totalR >= 0 ? "text-win" : "text-loss") : ""}`}>{r ? fmtR(r.totalR) : "—"}</span>
            <span className="streak-now-sub">{r ? <><b>{r.n}</b> lệnh ({pct(r.n, total)}) · mỗi lệnh <b>{fmtR(r.avgR)}</b></> : "Chưa có lệnh nào"}</span>
            <span className="streak-now-note">{GRADE_NOTE[id]}</span>
          </button>
        );
      })}
    </div>
  );
}

export function TradeAnalysisPage({ trades, resources, onViewTrade }) {
  const [scope, setScope] = useState("");
  const [range, setRange] = useState("");
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const [pick, setPick] = useState(null); // { title, ids }
  const listRef = useRef(null);
  const asset = useAssetFilter(trades, resources);
  const inScope = useMemo(() => expandAccountFilter(scope, resources.accounts), [resources.accounts, scope]);
  const one = toFilterList(scope);
  const account = one.length === 1 ? resources.accounts.find((a) => a.name === one[0]) : null;
  const closed = useMemo(() => {
    const list = trades.filter((t) => asset.match(t) && (!inScope || inScope.has(t.account)) && inRange(dateKey(t) || t.entryDate, range, rangeFrom, rangeTo));
    return account ? closedOf(list) : closedOfUSD(list, resources);
  }, [trades, asset.match, inScope, range, rangeFrom, rangeTo, account, resources]);

  const groups = useMemo(() => FIELDS.map((f) => {
    const list = rows(closed, (t) => t[f.key] || null).sort((a, b) => b.n - a.n);
    return { ...f, usual: list[0], others: list.slice(1).sort((a, b) => a.totalR - b.totalR) };
  }), [closed]);
  // Chỗ rò tốn nhất: phải có từ 3 lệnh, một lệnh đơn lẻ thì chưa gọi là thói quen được.
  const leak = groups.filter((g) => !g.choice && g.usual).flatMap((g) => g.others.map((r) => ({ ...r, field: g.label, usual: g.usual })))
    .filter((r) => r.nR >= 3 && r.totalR < 0).sort((a, b) => a.totalR - b.totalR)[0];

  const show = (title, items) => {
    setPick({ title, ids: new Set(items.map((x) => x.t.id)) });
    setTimeout(() => { if (listRef.current) listRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60);
  };
  const shown = useMemo(() => (pick ? closed.filter((x) => pick.ids.has(x.t.id)).map((x) => x.t).sort((a, b) => byCloseOrder(b, a)) : []), [pick, closed]);
  const scopeBar = (
    <DashboardFilters asset={asset} multi resources={resources} account={scope} onAccount={setScope} range={range} onRange={setRange}
      rangeFrom={rangeFrom} rangeTo={rangeTo} onRangeFrom={setRangeFrom} onRangeTo={setRangeTo} />
  );

  if (!closed.length) {
    return (
      <div>
        {scopeBar}
        <div className="empty-state">
          <Target size={28} color="var(--text-dim)" />
          <p>Chưa có lệnh đã đóng để phân tích chấm điểm.</p>
        </div>
      </div>
    );
  }
  return (
    <div>
      {scopeBar}
      <Cards closed={closed} leak={leak} onPick={show} />
      <h4 className="perf-h">Những lần chọn khác thường khi chấm lệnh, tốn nhất ở trên</h4>
      <ChoiceTable groups={groups} onPick={show} />
      <h4 className="perf-h">Tốt / Tồi và kết quả thật</h4>
      <GradeGrid closed={closed} onPick={show} />
      <h4 className="perf-h">Bốn trụ</h4>
      <PillarTable closed={closed} onPick={show} />
      <p className="field-hint perf-foot">
        Bấm một dòng hay một ô để xem các lệnh đó ở dưới. "Đáng tin chưa?": bốc đại cùng số lệnh mà hay ra kết quả cỡ này thì ghi "Chưa nói lên gì".
      </p>
      <div ref={listRef}>
        {pick ? (
          <>
            <h4 className="perf-h">
              {pick.title} ({shown.length} lệnh)
              <button type="button" className="chip-btn perf-sub" onClick={() => setPick(null)}>Đóng danh sách</button>
            </h4>
            <TradeList key={pick.title} trades={shown} resources={resources} onOpen={onViewTrade} />
          </>
        ) : null}
      </div>
    </div>
  );
}
