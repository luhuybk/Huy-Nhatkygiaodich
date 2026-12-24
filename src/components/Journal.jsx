import { useState, useMemo, useEffect, useRef } from "react";
import { useNavTab } from "../lib/useBackNav.js";
import { BookOpen, X, Pencil, ChevronRight, ChevronLeft, ChevronDown, Check, CalendarDays, FileSpreadsheet, Filter, Copy, AlertCircle, Download, Bookmark, BookmarkPlus, GitCompare, Columns3, SlidersHorizontal, Landmark } from "lucide-react";
import { AccountTag, CompletionBar, ShotGallery, ConfirmButton, DangerConfirmButton, DetailGroup, DetailRow, FxWarning, MultiFilterSelect, RiskAlertBanner, StarRating, NoteText } from "./ui.jsx";
import { SlHistoryGroup } from "./EaSl.jsx";
import { JOURNAL_COLUMN_IDS, JOURNAL_COLUMNS, JournalTable, normalizeJournalColumns, setResultFirst, useResultFirst, withHiddenMarks } from "./JournalTable.jsx";
import { ShotPaste } from "./ShotPaste.jsx";
import { TypeTags, useTradeTags } from "./TypeTags.jsx";
import { logRangeLabel, logsForTrade, moodMeta } from "../lib/journeyLog.js";
import { gateRule, groupOf, marketRegimesOf, regimeGroupsOf, riskBandText, riskFit, stateName, stateRiskBand, tradeMacro, tradeRegime, tradeRiskBand, tradeState } from "../lib/marketRegime.js";
import { fxDetailText } from "./FxStrength.jsx";
import { scoreText } from "../lib/fxAuto.js";
import { BrokerReconcile } from "./BrokerReconcile.jsx";
import { DnseImport } from "./DnseImport.jsx";
import { FilterCompare } from "./FilterCompare.jsx";
import { assetGroupOptions } from "../lib/assetGroups.js";
import { entryTypeLabel, fmtSpreadPct, slipOf, slipText, spreadPctOf } from "../lib/spreadLog.js";
import { GRADE_OPTIONS, RESULT_FILTERS } from "../lib/constants.js";
import { fmtDateVN } from "../lib/printTrades.js";
import { binderInfo, tradeUnits } from "../lib/binder.js";
import { CHECKLIST_FILTERS, COMPLETION_FILTERS, describeFilters, ERROR_FILTERS, GRADE_FILTERS, ISSUE_FILTERS, HOMERUN_FILTERS, LESSON_FILTERS, MISTAKE_FILTERS, VARIANT_FILTERS, REVIEW_FILTERS, SCORE_FILTERS, SKILL_FILTERS, TYPE_FILTERS } from "../lib/filterLabels.js";
import { HEALTH_RR_TOLERANCE, gradeOf, isExiting, applyFilters, emptyReviewEntry, fmtMoney, migrateReviewFields, errorLabel, accountOptions, awaitingJournal, freshFromBroker, avgPillarScore, tradeIssues, issueStatusLabel, cleanFilters, sortedByOrder, countActiveFilters, filterFingerprint, fmtR, saveFilterPreset, tradeSetSummary, computeResult, computeRiskAlerts, dateKey, reviewState, fmt, fmtHold, heatColor, holdHours, missingCompletionFields, normalizeSort, partialExitR, partialExitShareR, partialExitsOf, partialExitStats, sortTrades, tradeCompletion, skillLabel, tradeCurrency, tradeErrorState, tradeImageShots, tradeProfitUSD, tradesToCsv, yearKey, todayStr, sessionOf } from "../lib/helpers.js";

// Bốn khoảng RR hay phải soi lại: thua quá mức đã định, thua trong mức, cắt non, và lệnh ăn đậm.
const RR_PRESETS = [
  { label: "Thua quá -1R", from: "", to: String(-1 - HEALTH_RR_TOLERANCE) },
  { label: "-1R → -0.7R", from: "-1", to: "-0.7" },
  { label: "Cắt non (-0.7R → 0)", from: "-0.7", to: "0" },
  { label: "Thắng từ 2R", from: "2", to: "" },
];

function PresetBar({ trades, resources, setupErrors, skills, filters, setFilters, presets, onPresetsChange }) {
  const [naming, setNaming] = useState(false);
  const [draft, setDraft] = useState("");
  const list = presets || [];
  const activeCount = countActiveFilters(filters);
  const current = filterFingerprint(filters);
  const tagsOf = useTradeTags();
  // Số lệnh mỗi bộ lọc sẽ ra — bấm vào rồi mới biết nó rỗng thì mất công một nhịp.
  const counts = useMemo(
    () => new Map(list.map((p) => [p.id, applyFilters(trades, p.filters || {}, resources, tagsOf).length])),
    [list, trades, resources, tagsOf]
  );

  const commit = () => {
    const r = saveFilterPreset(list, draft, filters);
    if (r.saved) onPresetsChange(r.items);
    setNaming(false);
    setDraft("");
  };
  const startNaming = () => { setDraft(""); setNaming(true); };
  const dupName = list.some((p) => (p.name || "").trim().toLowerCase() === draft.trim().toLowerCase());

  // Chưa lưu bộ lọc nào và cũng chưa lọc gì: không có gì để hiện — bỏ cả hàng (trên điện thoại nó chiếm gần 100px
  // ngay trên danh sách lệnh). Đang lọc thì hàng hiện lại với nút "Lưu bộ lọc này".
  if (!list.length && !activeCount && !naming) return null;
  return (
    <div className="filter-presets">
      {list.length ? <span className="filter-foot-label"><Bookmark size={12} style={{ verticalAlign: -2, marginRight: 4 }} />Bộ lọc đã lưu:</span> : null}
      {list.map((p) => {
        const on = filterFingerprint(p.filters) === current;
        const n = counts.get(p.id);
        return (
          <span key={p.id} className={`preset-chip ${on ? "preset-on" : ""}`} title={describeFilters(p.filters, resources, setupErrors, skills)}>
            <button type="button" className="preset-apply" onClick={() => setFilters(cleanFilters(p.filters))}>
              {p.name}<span className="preset-count">{n}</span>
            </button>
            <ConfirmButton className="preset-x" icon={X} label={`Xóa bộ lọc ${p.name}`}
              onConfirm={() => onPresetsChange(list.filter((x) => x.id !== p.id))} />
          </span>
        );
      })}
      {naming ? (
        <span className="preset-save">
          <input className="input" autoFocus value={draft} placeholder="Tên bộ lọc..."
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setNaming(false); }} />
          <button type="button" className="btn btn-primary" disabled={!draft.trim()} onClick={commit}>
            {dupName ? "Ghi đè" : "Lưu"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setNaming(false)}>Hủy</button>
          {dupName ? <span className="preset-empty">Trùng tên — bấm Ghi đè là thay bộ lọc cũ.</span> : null}
        </span>
      ) : (
        <button type="button" className="btn btn-ghost" disabled={!activeCount} onClick={startNaming}
          title={activeCount ? `Lưu ${activeCount} mục đang lọc thành một bộ lọc có tên` : "Chọn vài mục lọc bên dưới trước đã"}>
          <BookmarkPlus size={13} /> Lưu bộ lọc này{activeCount ? ` (${activeCount} mục)` : ""}
        </button>
      )}
    </div>
  );
}

export function JournalFilters({ trades, resources, setupErrors, skills, filters, setFilters, presets, onPresetsChange }) {
  // Danh sách checklist rỗng thì ô lọc đó lọc theo một thứ không tồn tại — giấu đi cho tới khi
  // Tài nguyên có mục trở lại. Bộ lọc đã lưu vẫn giữ nguyên giá trị, không xoá gì.
  const hasChecklist = ((resources && resources.checklistItems) || []).length > 0;
  const years = useMemo(() => {
    const set = new Set(trades.map((t) => yearKey(t.entryDate)).filter(Boolean));
    return Array.from(set).sort().reverse();
  }, [trades]);
  // Chỉ những nhóm có lệnh; nhóm đang lọc mà hết lệnh vẫn giữ trong danh sách để bỏ chọn được.
  const assetLabels = useMemo(() => {
    const have = assetGroupOptions(trades, resources).map((o) => o.label);
    const chosen = Array.isArray(filters.asset) ? filters.asset : filters.asset ? [filters.asset] : [];
    return [...have, ...chosen.filter((x) => !have.includes(x))];
  }, [trades, resources, filters.asset]);
  // Gom lỗi theo setup để danh sách chọn không thành một đống phẳng khi mỗi setup có 5-6 lỗi.
  const errorGroups = useMemo(() => {
    const by = new Map();
    const all = (setupErrors || []).filter((e) => e && e.name);
    // Mục con đứng ngay dưới mục cha, tên lùi vào "↳".
    const roots = all.filter((e) => !e.parentId || !all.some((x) => x.id === e.parentId));
    roots.forEach((e) => {
      const key = e.setup || "Chung (mọi setup)";
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(e);
      all.filter((k) => k.parentId === e.id).forEach((k) => by.get(key).push({ ...k, name: `↳ ${k.name}` }));
    });
    return Array.from(by, ([setup, items]) => ({ setup, items }));
  }, [setupErrors]);
  const skillOptions = useMemo(() => sortedByOrder((skills || []).filter((s) => s && s.name)), [skills]);
  const set = (k) => (v) => setFilters((p) => ({ ...p, [k]: v }));
  const clear = () => { setOpenMenu(""); setFilters({}); };
  // Mỗi lúc chỉ một bảng chọn được mở.
  const [openMenu, setOpenMenu] = useState("");
  // Mười ba ô lọc chiếm gần một phần ba màn hình trước khi thấy dòng lệnh đầu tiên. Mặc định
  // thu lại; đang lọc dở thì mở sẵn để không giấu mất thứ đang tác động lên danh sách.
  const [open, setOpen] = useState(() => countActiveFilters(filters) > 0);
  const menu = (key) => ({ open: openMenu === key, onOpenChange: (v) => setOpenMenu(v ? key : "") });

  const activeCount = countActiveFilters(filters);
  return (
    <div className="filter-panel">
      <PresetBar trades={trades} resources={resources} setupErrors={setupErrors} skills={skills} filters={filters} setFilters={setFilters}
        presets={presets} onPresetsChange={onPresetsChange} />
      <div className="filter-bar">
        <input className="input filter-q" placeholder="Tìm symbol, mã lệnh (H4-26-001) hoặc số lệnh (147)..." value={filters.q || ""} onChange={(e) => set("q")(e.target.value)} />
        <button type="button" className={`btn btn-ghost ${activeCount ? "filter-toggle-on" : ""}`} onClick={() => setOpen((v) => !v)}>
          <SlidersHorizontal size={13} /> Bộ lọc{activeCount ? ` (${activeCount})` : ""}
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        {activeCount ? <button type="button" className="btn btn-ghost" onClick={clear}><Filter size={13} /> Xóa lọc</button> : null}
      </div>
      {!open ? null : (
      <>
      <div className="filter-grid">
        <MultiFilterSelect {...menu("account")} value={filters.account} onChange={set("account")} options={accountOptions(resources.accounts)} placeholder="Tài khoản" />
        <MultiFilterSelect {...menu("asset")} value={filters.asset} onChange={set("asset")} options={assetLabels} placeholder="Loại tài sản" />
        <MultiFilterSelect {...menu("year")} value={filters.year} onChange={set("year")} options={years} placeholder="Năm" />
        <MultiFilterSelect {...menu("month")} value={filters.month} onChange={set("month")} options={["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"]} placeholder="Tháng" />
        <MultiFilterSelect {...menu("setup")} value={filters.setup} onChange={set("setup")} options={resources.setups} placeholder="Setup" />
        <MultiFilterSelect {...menu("psychology")} value={filters.psychology} onChange={set("psychology")} options={resources.psychologies} placeholder="Tâm lý" />
        <select className="input" value={filters.result || ""} onChange={(e) => set("result")(e.target.value)}>
          {RESULT_FILTERS.map((r) => <option key={r.id} value={r.id}>{r.id === "" ? "Kết quả" : r.label}</option>)}
        </select>
        <select className="input" value={filters.type || ""} onChange={(e) => set("type")(e.target.value)}>
          <option value="">Loại lệnh</option>
          {TYPE_FILTERS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        <select className="input" value={filters.grade || ""} onChange={(e) => set("grade")(e.target.value)}>
          <option value="">Chất lượng lệnh</option>
          {GRADE_FILTERS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
        </select>
        <select className="input" value={filters.setupError || ""} onChange={(e) => set("setupError")(e.target.value)}>
          <option value="">Lỗi setup</option>
          {ERROR_FILTERS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          {errorGroups.map((g) => (
            <optgroup key={g.setup} label={g.setup}>
              {g.items.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </optgroup>
          ))}
        </select>
        <select className="input" value={filters.mistake || ""} onChange={(e) => set("mistake")(e.target.value)}>
          <option value="">Lỗi đã đánh dấu</option>
          {MISTAKE_FILTERS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        <select className="input" value={filters.skill || ""} onChange={(e) => set("skill")(e.target.value)}>
          <option value="">Kỹ năng đã dùng</option>
          {SKILL_FILTERS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          {skillOptions.length ? (
            <optgroup label="Từng kỹ năng">
              {skillOptions.map((s) => <option key={s.id} value={s.id}>{skillLabel(s)}</option>)}
            </optgroup>
          ) : null}
        </select>
        <div className="filter-rr">
          <input className="input" type="text" inputMode="decimal" placeholder="RR từ" value={filters.rrFrom ?? ""} onChange={(e) => set("rrFrom")(e.target.value)} />
          <span className="filter-rr-sep">→</span>
          <input className="input" type="text" inputMode="decimal" placeholder="RR đến" value={filters.rrTo ?? ""} onChange={(e) => set("rrTo")(e.target.value)} />
        </div>
        <select className="input" value={filters.score || ""} onChange={(e) => set("score")(e.target.value)}>
          <option value="">Chấm điểm</option>
          {SCORE_FILTERS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        <select className="input" value={filters.review || ""} onChange={(e) => set("review")(e.target.value)}>
          <option value="">Nhìn lại</option>
          {REVIEW_FILTERS.filter((o) => !o.hidden || o.id === filters.review).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        {hasChecklist ? (
          <select className="input" value={filters.checklist || ""} onChange={(e) => set("checklist")(e.target.value)}>
            <option value="">Checklist</option>
            {CHECKLIST_FILTERS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        ) : null}
        <select className="input" value={filters.issue || ""} onChange={(e) => set("issue")(e.target.value)}>
          <option value="">Vấn đề</option>
          {ISSUE_FILTERS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        <select className="input" value={filters.homeRun || ""} onChange={(e) => set("homeRun")(e.target.value)}>
          <option value="">Home-run</option>
          {HOMERUN_FILTERS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        <select className="input" value={filters.variant || ""} onChange={(e) => set("variant")(e.target.value)}>
          <option value="">Biến thể setup</option>
          {VARIANT_FILTERS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        <select className="input" value={filters.hasLesson || ""} onChange={(e) => set("hasLesson")(e.target.value)}>
          <option value="">Bài học</option>
          {LESSON_FILTERS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        <select className="input" value={filters.completion || ""} onChange={(e) => set("completion")(e.target.value)}>
          <option value="">Tiến độ hoàn thành</option>
          {COMPLETION_FILTERS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </div>
      <div className="filter-foot">
        <span className="filter-foot-label">Khoảng RR nhanh:</span>
        {RR_PRESETS.map((p) => {
          const on = (filters.rrFrom ?? "") === p.from && (filters.rrTo ?? "") === p.to;
          return (
            <button key={p.label} type="button" className={`filter-rr-chip ${on ? "filter-rr-on" : ""}`}
              onClick={() => setFilters((prev) => (on ? { ...prev, rrFrom: "", rrTo: "" } : { ...prev, rrFrom: p.from, rrTo: p.to }))}>
              {p.label}
            </button>
          );
        })}
        <button type="button" className="btn btn-ghost" onClick={clear}><Filter size={13} /> Xóa lọc</button>
      </div>
      </>
      )}
    </div>
  );
}

// Lọc xong thì phải trả lời được ngay "tập lệnh này ăn hay thua". Trước đây chỗ này chỉ có
// "12 / 47 lệnh", muốn biết thêm gì cũng phải tự nhẩm qua từng dòng.
function SummaryItem({ label, value, tone }) {
  return (
    <span className="fsum-item">
      <span className="fsum-label">{label}</span>
      <span className={`fsum-value ${tone || ""}`}>{value}</span>
    </span>
  );
}

function FilteredSummary({ list, total, resources, selected }) {
  const s = useMemo(() => tradeSetSummary(list, resources), [list, resources]);
  const rTone = (v) => (v > 0 ? "text-win" : v < 0 ? "text-loss" : "");
  return (
    <div>
      <FxWarning resources={resources} trades={list} what="Ô Lãi/lỗ (USD)" />
      <div className="filter-summary">
      <SummaryItem label="Lệnh" value={s.total === total ? total : `${s.total} / ${total}`} />
      {selected ? <SummaryItem label="Đã chọn" value={selected} /> : null}
      {s.open ? <SummaryItem label="Đang mở" value={s.open} /> : null}
      {s.closed ? (
        <SummaryItem label="Winrate" value={`${s.winRate.toFixed(0)}% · ${s.win} thắng / ${s.loss} thua${s.be ? ` / ${s.be} hòa` : ""}`} />
      ) : null}
      {s.rCount ? <SummaryItem label="Tổng R" value={fmtR(s.totalR)} tone={rTone(s.totalR)} /> : null}
      {s.rCount ? <SummaryItem label="R mỗi lệnh" value={fmtR(s.avgR)} tone={rTone(s.avgR)} /> : null}
      {s.closed ? <SummaryItem label="Lãi/lỗ (USD)" value={fmt(s.profit)} tone={rTone(s.profit)} /> : null}
      {s.rCount && s.rCount < s.closed ? (
        <SummaryItem label="Chưa ghi risk" value={`${s.closed - s.rCount} lệnh`} />
      ) : null}
      {s.awaitingProfit ? <SummaryItem label="Đã thoát, chưa điền lợi nhuận" value={`${s.awaitingProfit} lệnh`} tone="text-loss" /> : null}
      </div>
    </div>
  );
}


// "Trading - Ngắn, Bìa 4 · Lỗi — đã in 22/12/2026": đang xem lệnh trên web mà muốn lấy tờ giấy thì biết mở bìa nào.
function binderText(t, binder, setupErrors, accounts) {
  return tradeUnits(t, binder, setupErrors, accounts).map((u) => {
    const where = `${u.fromAcc || t.account || "—"}, ${binderInfo(u.from || u.b, binder.cfg).label}`;
    if (!u.log) return `${where} — ${u.status === "skip" ? "không in" : "chưa in"}`;
    const more = { part: `, còn thiếu trang ${u.pages.join(", ")}`, move: `, cần chuyển sang ${u.fromAcc ? `${t.account}, ` : ""}bìa ${binderInfo(u.b, binder.cfg).no}`, extra: ", giấy dư" }[u.status] || "";
    return `${where} — đã in ${fmtDateVN(u.log.at)}${more}`;
  }).join(" · ");
}

// "22/12 09:01 → 22/12 16:02 · giữ 7 giờ"
const shortDay = (d, h) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}${h ? ` ${h.slice(0, 5)}` : ""}` : "");
function tradeSpan(t) {
  const hold = holdHours(t);
  return [[shortDay(t.entryDate, t.entryTime), shortDay(t.exitDate, t.exitTime)].filter(Boolean).join(" → "), hold !== null && t.exitDate ? `giữ ${fmtHold(hold)}` : ""].filter(Boolean).join(" · ");
}

// Lệnh đang đánh dấu "cần nhìn lại": xem ngay ở đây, ghi một câu (hoặc thôi) rồi bấm là xong, khỏi mở form.
function ReviewNow({ reason, last, onDone }) {
  const [note, setNote] = useState("");
  return (
    <form className="td-review" onSubmit={(e) => { e.preventDefault(); onDone(note.trim()); }}>
      <span>📌 <b>Cần nhìn lại</b>{reason ? `: ${reason}` : ""}</span>
      <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Giờ nhìn lại thấy gì? (bỏ trống cũng được)" />
      <button type="submit" className="btn btn-primary">{last ? "Đã nhìn lại" : "Đã nhìn lại, sang lệnh kế"}</button>
    </form>
  );
}

// `nav` = { at, total, go(±1) }: danh sách mà lệnh này được mở ra từ đó, theo đúng bộ lọc và thứ tự đang xem.
export function TradeDetailModal({ trade, resources, journeyLog, onOpenLog, setupErrors, skills, binder, nav, onClose, onEdit, onDelete, onDuplicate, onUpdate }) {
  const tagsOf = useTradeTags();
  const keys = useRef(null);
  keys.current = (e) => {
    const el = document.activeElement;
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || document.querySelector(".shot-lightbox")) return;
    if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) { if (e.key === "Escape") el.blur(); return; }
    if (e.key === "Escape") onClose();
    else if (nav && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); nav.go(e.key === "ArrowLeft" ? -1 : 1); }
  };
  useEffect(() => {
    const onKey = (e) => keys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (!trade) return null;
  const t = trade;
  const tags = tagsOf(t);
  // Bấm ô ☐/☑ trong ghi chú là lưu thẳng vào lệnh, khỏi phải mở form sửa.
  const editNote = (field) => (onUpdate ? (text) => onUpdate({ ...t, [field]: text }) : undefined);
  const { rr, outcome, status, profit } = computeResult(t);
  const partial = partialExitStats(t);
  const partialRows = partialExitsOf(t);
  const score = avgPillarScore(t);
  const grade = GRADE_OPTIONS.find((g) => g.id === gradeOf(t));
  const rv = reviewState(t);
  const logs = journeyLog ? logsForTrade(journeyLog, t.id) : [];
  // Chỉ hiện mục ĐÃ tick. Mục checklist bị gỡ khỏi Tài nguyên vẫn nằm lại trong lệnh cũ, và
  // hiện dấu ✗ đỏ cho một mục không còn tồn tại thì đọc thành "lệnh này làm thiếu" — trong khi
  // sự thật chỉ là mục đó đã bỏ. Cái đã tick thì giữ, vì đó là chuyện đã xảy ra thật.
  const checklistEntries = Object.entries(t.checklist || {}).filter(([, checked]) => checked);
  const completion = tradeCompletion(t);
  const shots = tradeImageShots(t);
  const errorState = tradeErrorState(t);
  // Mục cha đã tick vì có mục con tick thì chỉ ghi mục con (kèm tên cha) cho gọn.
  const errorNames = (t.setupErrors || [])
    .map((id) => (setupErrors || []).find((e) => e.id === id))
    .filter((e) => e && !(t.setupErrors || []).some((id) => ((setupErrors || []).find((x) => x.id === id) || {}).parentId === e.id))
    .map((e) => errorLabel(setupErrors, e));
  const skillNames = (t.skills || [])
    .map((id) => skillLabel((skills || []).find((x) => x.id === id)))
    .filter(Boolean);
  const regime = resources ? tradeRegime(t, marketRegimesOf(resources), resources.accounts) : null;
  const regimeState = regime ? tradeState(t, regime) : null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header td-head">
          <div className="td-id">
            <h3>{t.symbol || "Chưa có mã"} <span className={`dir-pill ${t.direction}`}>{t.direction === "buy" ? "Buy" : "Sell"}</span> <small className="mono">{t.code}</small></h3>
            <div className="td-res">
              {status === "open" ? <span className="status-pill open">Đang mở</span> : (
                <>
                  {rr === null ? null : <b className={`mono ${rr > 0 ? "text-win" : rr < 0 ? "text-loss" : ""}`}>{fmtR(rr)}</b>}
                  {profit === null ? null : <span className={`mono ${profit > 0 ? "text-win" : profit < 0 ? "text-loss" : ""}`}>{fmtMoney(profit, tradeCurrency(t, resources))}</span>}
                  <span className={`status-pill ${outcome}`}>{outcome === "win" ? "Thắng" : outcome === "loss" ? "Thua" : "Hòa"}</span>
                </>
              )}
              <span className="td-when">{tradeSpan(t)}</span>
            </div>
          </div>
          {nav ? (
            <div className="td-nav">
              <button type="button" className="topbar-icon" onClick={() => nav.go(-1)} disabled={nav.at <= 0} title="Lệnh trước (phím ←)" aria-label="Lệnh trước"><ChevronLeft size={17} /></button>
              <span className="mono">{nav.at + 1}/{nav.total}</span>
              <button type="button" className="topbar-icon" onClick={() => nav.go(1)} disabled={nav.at >= nav.total - 1} title="Lệnh sau (phím →)" aria-label="Lệnh sau"><ChevronRight size={17} /></button>
            </div>
          ) : null}
          <button type="button" className="row-btn" onClick={onClose} title="Đóng (Esc)" aria-label="Đóng"><X size={18} /></button>
        </div>
        <div className="modal-body" key={t.id}>
          {rv && rv.marked && onUpdate ? (
            <ReviewNow reason={rv.reason} last={!nav || nav.at >= nav.total - 1} onDone={(note) => {
              const m = migrateReviewFields(t);
              onUpdate({ ...m, needsReview: false, reviewLog: [...m.reviewLog, { ...emptyReviewEntry(), note: note || "Đã nhìn lại." }] });
              if (nav && nav.at < nav.total - 1) nav.go(1);
            }} />
          ) : null}
          {shots.length ? <div className={`td-shots n${Math.min(shots.length, 3)}`}><ShotGallery shots={shots} /></div> : null}
          {t.hasLesson ? (
            <DetailGroup title="📌 Bài học cần ghi nhớ" className="detail-group-lesson">
              <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>
                {t.lessonNote ? <NoteText text={t.lessonNote} onChange={editNote("lessonNote")} /> : <span className="field-hint">Chưa ghi nội dung bài học.</span>}
              </p>
            </DetailGroup>
          ) : null}
          {completion.percent < 100 ? <CompletionBar label={isExiting(t) ? undefined : "Phần vào lệnh"} done={completion.done} total={completion.total} percent={completion.percent} missing={missingCompletionFields(t)} /> : null}
          <div className="chart-row">
            <DetailGroup title="Thông tin">
              {t.code ? <DetailRow label="Mã lệnh" value={<span className="mono trade-code">{t.code}{t.reentryOf ? " · vào lại" : ""}</span>} /> : null}
              {tags.length ? <DetailRow label="Loại lệnh" value={<><TypeTags tags={tags} /><small className="type-why">{tags.flatMap((x) => x.why).join(" · ")}</small></>} /> : null}
              {binder && status === "closed" ? <DetailRow label="Bìa còng" value={binderText(t, binder, setupErrors, resources.accounts)} /> : null}
              <DetailRow label="Ngày entry" value={t.entryDate} />
              <DetailRow label="Giờ entry" value={t.entryTime} />
              <DetailRow label="Tài khoản" value={t.account ? <AccountTag name={t.account} accounts={resources && resources.accounts} /> : ""} />
              <DetailRow label="Symbol" value={t.symbol} />
              {t.entryType ? <DetailRow label="Vào bằng" value={entryTypeLabel(t.entryType)} /> : null}
              {slipOf(t) ? <DetailRow prose label="Trượt giá" value={slipText(t)} /> : null}
              {spreadPctOf(t) !== null ? <DetailRow label="Spread / SL" value={`${fmtSpreadPct(spreadPctOf(t))}${t.spreadInfo ? ` · spread ${t.spreadInfo.spread} (${t.spreadInfo.broker === "think" ? "ThinkTrader" : "Exness"}${t.spreadInfo.pend ? ", lệnh chờ" : ""})` : ""}`} /> : null}
              {t.homeRun ? <DetailRow prose label="🚀 Home-run" value={t.homeRunNote || "Có — chưa ghi vì sao chạy mạnh"} /> : null}
              {t.ticket ? <DetailRow label="Ticket MT5" value={<span className="mono">#{t.ticket}</span>} /> : null}
              <DetailRow label="Hướng lệnh" value={t.direction === "buy" ? "Buy" : "Sell"} />
              <DetailRow label="Khung thời gian" value={t.timeframe} />
              <DetailRow label="Phiên" value={sessionOf(t)} />
              {regime ? (
                <DetailRow label={`Thị trường chung (${regime.name})`}
                  value={regimeState ? <><b style={{ color: groupOf(regimeGroupsOf(resources), regimeState.tone || "neutral").color }}>{stateName(regimeState, regimeGroupsOf(resources))}</b> · {regimeState.label}</> : "Chưa ghi"} />
              ) : null}
              {tradeMacro(t) ? (
                <DetailRow label="Vĩ mô" value={`${tradeMacro(t).n}/2 — ${tradeMacro(t).items.map((x) => `${x.ok ? "✔" : "✘"} ${x.label}`).join(" · ")}`} />
              ) : null}
              {regimeState && stateRiskBand(regimeState) ? (
                <DetailRow label={gateRule(t) ? "Cổng thị trường" : tradeMacro(t) ? "Khung vốn cuối" : "Khung vốn"}
                  value={`${gateRule(t) ? (tradeRiskBand(t, regimeState).max === 0 ? "Đứng ngoài" : `Mở · mốc tuần ${riskBandText(tradeRiskBand(t, regimeState))}`) : riskBandText(tradeRiskBand(t, regimeState))}${!gateRule(t) && tradeMacro(t) && riskBandText(tradeRiskBand(t, regimeState)) !== riskBandText(stateRiskBand(regimeState)) ? ` (Ghost ${riskBandText(stateRiskBand(regimeState))})` : ""}${riskFit(t, regimeState) ? ` — đi ${t.riskPercent}%, ${({ in: "đúng khung", over: "vượt khung", under: "dưới khung" })[riskFit(t, regimeState)]}` : ""}`}
                  tone={riskFit(t, regimeState) === "over" ? "text-loss" : riskFit(t, regimeState) === "in" ? "text-win" : ""} />
              ) : null}
              {fxDetailText(t) ? <DetailRow prose label="Sức mạnh đồng tiền" value={fxDetailText(t)} /> : null}
              <DetailRow label="Setup" value={t.setup} />
              {t.setupVariant ? <DetailRow prose label="Biến thể setup" value={t.setupVariantNote || "Có — chưa ghi điểm khác"} /> : null}
              <DetailRow label="Bonus" value={t.setupBonus} />
              <DetailRow prose label="Nhận xét Setup" value={t.setupNote} onChange={editNote("setupNote")} />
              <DetailRow label="Lỗi / Đừng vào"
                tone={errorState === "clean" ? "win" : errorState === "errors" ? "loss" : ""}
                value={errorState === "clean" ? "Không lỗi" : errorNames.length ? errorNames.join(", ") : "Chưa soi"} />

              <DetailRow label="Kỹ năng đã dùng" value={skillNames.length ? skillNames.join(", ") : "Không dùng kỹ năng nào"} />
              <DetailRow label="Điểm cấu trúc (ĐCT)" value={scoreText(t)} />
            </DetailGroup>
            <DetailGroup title="Quản trị vốn & Kết quả">
              <DetailRow label="Rủi ro (%)" value={t.riskPercent ? `${t.riskPercent}%` : "—"} />
              <DetailRow label="Rủi ro (số tiền)" value={t.riskAmount ? fmt(Number(t.riskAmount)) : "—"} />
              <DetailRow label="Quản trị vốn" value={t.riskAction} />
              <DetailRow prose label="Lý do quản trị vốn" value={t.riskActionReason} onChange={editNote("riskActionReason")} />
              <DetailRow label="Ngày exit" value={t.exitDate} />
              <DetailRow label="Giờ exit" value={t.exitTime} />
              <DetailRow label="TG giữ lệnh" value={fmtHold(holdHours(t))} />
              {partial.count ? (
                <DetailRow label="Lợi nhuận chốt bớt" value={partial.filled ? fmt(partial.profit) : "—"}
                  tone={partial.profit > 0 ? "text-win" : partial.profit < 0 ? "text-loss" : ""} />
              ) : null}
              {partial.count ? (
                <DetailRow label="Lợi nhuận đóng nốt" value={t.profit === "" ? "—" : fmt(Number(t.profit))}
                  tone={Number(t.profit) > 0 ? "text-win" : Number(t.profit) < 0 ? "text-loss" : ""} />
              ) : null}
              {t.fees !== "" && t.fees !== undefined && t.fees !== null ? (
                <DetailRow label="Phí + thuế" value={fmt(Number(t.fees))}
                  tone={Number(t.fees) < 0 ? "text-loss" : ""} />
              ) : null}
              <DetailRow label={partial.count ? "Lợi nhuận cả lệnh" : "Lợi nhuận"} value={profit === null ? "—" : fmt(profit)}
                tone={profit > 0 ? "text-win" : profit < 0 ? "text-loss" : ""} />
              <DetailRow label="RR thực" value={rr === null ? "—" : `${rr > 0 ? "+" : ""}${rr.toFixed(2)}R`} tone={rr > 0 ? "text-win" : rr < 0 ? "text-loss" : ""} />
              <DetailRow label="Kết quả" value={status === "open" ? "Đang mở" : outcome === "win" ? "Thắng" : outcome === "loss" ? "Thua" : "Hòa"} />
            </DetailGroup>
          </div>
          <div className="chart-row">
            <DetailGroup title="Kỹ năng & Tâm lý">
              <DetailRow label="Vào lệnh" value={t.entrySkill} />
              <DetailRow label="Trong lệnh" value={t.inTradeSkill} />
              <DetailRow label="Thoát lệnh" value={t.exitSkill} />
              <DetailRow prose label="Cảm nhận kỹ năng" value={t.skillNote} onChange={editNote("skillNote")} />
              <DetailRow label="Tâm lý" value={t.psychology} />
              <DetailRow prose label="Cảm nghĩ tâm lý" value={t.psychologyNote} onChange={editNote("psychologyNote")} />
            </DetailGroup>
            <DetailGroup title="Đánh giá giao dịch">
              <DetailRow label="Nhãn đánh giá" value={grade ? `${grade.tone === "win" ? "👍" : "☠️"} ${grade.label}` : "—"} />
              <DetailRow prose label="Nhận xét / Review" value={t.reviewNote} onChange={editNote("reviewNote")} />
              {logs.length ? (
                <>
                  <DetailRow label="Log hành trình" value={<button type="button" className="link-btn" onClick={onOpenLog}>{logs.length} log đã gắn · mở tab Log</button>} />
                  {logs.map((e) => (
                    <DetailRow key={e.id} prose label={`${moodMeta(e.mood) ? `${moodMeta(e.mood).icon} ` : ""}${logRangeLabel(e)}`}
                      value={`${e.text}${e.cause ? `\nNguyên nhân: ${e.cause}` : ""}`} />
                  ))}
                </>
              ) : null}
              {rv ? (
                <>
                  <DetailRow label="Nhìn lại"
                    value={`${rv.marked ? "📌 Đang đánh dấu" : "Đã gỡ dấu"} · ${rv.count ? `${rv.count} lần, gần nhất ${rv.lastDate || "—"}` : "chưa nhìn lại lần nào"}`}
                    tone={rv.marked ? "text-pending" : ""} />
                  {rv.reason ? <DetailRow prose label="Ghi chú nhìn lại" value={rv.reason} /> : null}
                  {rv.entries.map((e, i) => (
                    <DetailRow key={e.id} prose label={`Lần ${i + 1}${e.date ? ` · ${e.date}` : ""}`} value={e.note || "(chỉ có ảnh)"} />
                  ))}
                </>
              ) : null}
              {t.hasMistake || String(t.mistakeNote || "").trim() ? (
                <>
                  <DetailRow label="Lỗi trong lệnh" tone={t.hasMistake ? "text-loss" : ""}
                    value={t.hasMistake ? "⚠ Có lỗi" : "Đã ghi nhưng chưa đánh dấu"} />
                  <DetailRow prose label="Lỗi đã ghi" value={t.mistakeNote} onChange={editNote("mistakeNote")} />
                </>
              ) : null}
              {tradeIssues(t).map((x, i) => (
                <DetailRow key={x.id} prose label={`Vấn đề ${i + 1}${x.type ? ` · ${x.type}` : ""}`} tone={x.status === "done" ? "" : "text-loss"}
                  value={`${issueStatusLabel(x.status)}${x.status === "done" && x.resolvedDate ? ` (${x.resolvedDate})` : ""}${x.what ? ` — ${x.what}` : ""}${x.fix ? `\nXử lý: ${x.fix}` : ""}`} />
              ))}
              <DetailRow prose label="Lý do vào lệnh" value={t.entryReason} onChange={editNote("entryReason")} />
              <DetailRow prose label="Cảm nghĩ trong lệnh" value={t.inTradeNote} onChange={editNote("inTradeNote")} />
            </DetailGroup>
          </div>

          <DetailGroup title="Chấm điểm (4 trụ cột)">
            <div className="pillar-grid" style={{ marginBottom: 0 }}>
              <div className="pillar-item"><span>Kiến thức</span><StarRating value={t.ratingKnowledge} size={14} /></div>
              <div className="pillar-item"><span>Kỹ năng</span><StarRating value={t.ratingSkill} size={14} /></div>
              <div className="pillar-item"><span>Quản trị vốn</span><StarRating value={t.ratingRisk} size={14} /></div>
              <div className="pillar-item"><span>Tâm lý</span><StarRating value={t.ratingPsychology} size={14} /></div>
            </div>
            <div className="pillar-avg" style={{ marginTop: 10 }}>
              <span>Trung bình</span><strong>{score === null ? "—" : `${score.toFixed(1)} / 5 ★`}</strong>
            </div>
          </DetailGroup>

          {/* Lệnh từ MT5 (có ticket): các lần EA dời SL — supabase/functions/_shared/eaWatch.ts */}
          {t.ticket ? <SlHistoryGroup trade={t} resources={resources} /> : null}
          {partialRows.length > 0 ? (
            <DetailGroup title="Thoát lệnh từng phần">
              {partialRows.map((row, i) => {
                const r = partialExitR(row, t.riskAmount);
                const share = partialExitShareR(row, t.riskAmount);
                const rText = r === null ? "" : ` · ${r > 0 ? "+" : ""}${r.toFixed(2)}R (góp ${share > 0 ? "+" : ""}${share.toFixed(2)}R)`;
                return (
                  <DetailRow key={row.id || i} label={`Lần ${i + 1}${row.date ? ` · ${row.date}` : ""}${row.time ? ` ${row.time}` : ""}`}
                    value={`${row.percent === "" ? "—" : `${row.percent}%`} · ${row.profit === "" ? "—" : fmt(Number(row.profit))}${rText}${row.note ? ` — ${row.note}` : ""}`}
                    tone={Number(row.profit) > 0 ? "text-win" : Number(row.profit) < 0 ? "text-loss" : ""} />
                );
              })}
              <DetailRow label="Tổng đã chốt bớt" value={`${Number(partial.percent.toFixed(2))}% vị thế · ${fmt(partial.profit)}${partial.rr === null ? "" : ` · góp ${partial.rr > 0 ? "+" : ""}${partial.rr.toFixed(2)}R`}`} />
            </DetailGroup>
          ) : null}

          {checklistEntries.length > 0 ? (
            <DetailGroup title="Checklist">
              <div className="pillar-grid" style={{ marginBottom: 0 }}>
                {checklistEntries.map(([item, checked]) => (
                  <div key={item} className="checklist-item checklist-checked" style={{ cursor: "default" }}>
                    <Check size={14} color="var(--win)" />
                    <span>{item}</span>
                  </div>
                ))}
              </div>
            </DetailGroup>
          ) : null}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Đóng</button>
          <DangerConfirmButton label="Xóa" confirmLabel="Bấm lần nữa để xóa" onConfirm={() => { onDelete(t.id); onClose(); }} />
          <button type="button" className="btn btn-ghost" onClick={() => { onDuplicate([t.id]); onClose(); }}>Nhân bản</button>
          <button type="button" className="btn btn-primary" onClick={() => { onEdit(t); onClose(); }}><Pencil size={14} /> Sửa</button>
        </div>
      </div>
    </div>
  );
}

// Những cột trả lời được "lệnh gì, theo kịch bản nào, kết quả ra sao" — phần còn lại là ngữ cảnh.
const JOURNAL_COMPACT = ["code", "entryDate", "symbol", "type", "setup", "profit", "rr", "status"];

function ColumnPicker({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const visible = normalizeJournalColumns(value);
  const first = useResultFirst();
  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  // Giữ nguyên thứ tự gốc của bảng dù người dùng tick theo thứ tự nào.
  const toggle = (id) => onChange(withHiddenMarks(JOURNAL_COLUMN_IDS.filter((x) => (x === id ? !visible.includes(id) : visible.includes(x)))));
  return (
    <div className="msel col-picker" ref={ref}>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen((v) => !v)}>
        <Columns3 size={13} /> Cột ({visible.length}/{JOURNAL_COLUMN_IDS.length})
      </button>
      {open ? (
        <div className="msel-pop col-pop">
          <div className="col-presets">
            <button type="button" className="chip-btn" onClick={() => onChange(withHiddenMarks(JOURNAL_COMPACT))}>Gọn</button>
            <button type="button" className="chip-btn" onClick={() => onChange(JOURNAL_COLUMN_IDS)}>Đầy đủ</button>
          </div>
          <button type="button" className={`msel-opt col-first ${first ? "msel-opt-on" : ""}`} onClick={() => setResultFirst(!first)}
            title="Hướng, RR, Lãi/Lỗ, Kết quả nằm ngay sau tên mã nên mở bảng là thấy. Bỏ dấu này thì về thứ tự cũ.">
            <span className="msel-box">{first ? <Check size={11} /> : null}</span>
            <span className="msel-opt-label">Kết quả đứng đầu bảng</span>
          </button>
          {JOURNAL_COLUMNS.map((c) => (
            <button key={c.id} type="button" className={`msel-opt ${visible.includes(c.id) ? "msel-opt-on" : ""}`}
              onClick={() => toggle(c.id)}>
              <span className="msel-box">{visible.includes(c.id) ? <Check size={11} /> : null}</span>
              <span className="msel-opt-label">{c.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// Hiện rõ đang sắp xếp theo những cấp nào — vừa để biết, vừa là cách thêm/bớt cấp
// trên điện thoại (không giữ Shift được).
function SortBar({ sort, onChange }) {
  const cols = JOURNAL_COLUMNS.filter((c) => c.key);
  const labelOf = (key) => (cols.find((c) => c.key === key) || {}).label || key;
  const used = new Set(sort.map((l) => l.key));
  const flip = (i) => onChange(sort.map((l, x) => (x === i ? { ...l, dir: l.dir === "desc" ? "asc" : "desc" } : l)));
  const remove = (i) => onChange(sort.filter((_, x) => x !== i));
  const add = (key) => { if (key) onChange([...sort, { key, dir: "desc" }]); };
  const available = cols.filter((c) => !used.has(c.key));

  return (
    <div className="sort-bar">
      <span className="field-hint" style={{ margin: 0 }}>Sắp xếp:</span>
      {sort.map((l, i) => (
        <span key={l.key} className="sort-chip">
          {sort.length > 1 ? <span className="sort-chip-order">{i + 1}</span> : null}
          <button type="button" onClick={() => flip(i)} title="Đổi chiều tăng/giảm">
            {labelOf(l.key)} {l.dir === "asc" ? "↑" : "↓"}
          </button>
          {sort.length > 1 ? (
            <button type="button" className="sort-chip-x" onClick={() => remove(i)} title="Bỏ cấp này"><X size={11} /></button>
          ) : null}
        </span>
      ))}
      {available.length ? (
        <select className="input input-inline sort-add" value="" onChange={(e) => add(e.target.value)}>
          <option value="">+ thêm cấp</option>
          {available.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
      ) : null}
      <span className="field-hint sort-shift-hint" style={{ margin: 0 }}>Hoặc giữ Shift khi bấm tiêu đề cột.</span>
    </div>
  );
}

export function TradingCalendar({ trades, resources, onEdit, onEditForm, columns }) {
  const [cursor, setCursor] = useState(() => { const d = new Date(); d.setDate(1); return d; });
  const [selected, setSelected] = useState("");
  const y = cursor.getFullYear(), m = cursor.getMonth();
  const firstDow = (new Date(y, m, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const pad = (n) => String(n).padStart(2, "0");

  // Gộp nhiều tài khoản khác tiền tệ nên phải quy đổi USD trước khi cộng,
  // nếu không một lệnh VNĐ sẽ áp đảo toàn bộ con số của ngày đó.
  const byDay = useMemo(() => {
    const out = {};
    trades.forEach((t) => {
      const key = dateKey(t);
      if (!key) return;
      if (!out[key]) out[key] = { pnl: 0, count: 0 };
      out[key].count += 1;
      const usd = tradeProfitUSD(t, resources);
      if (usd) out[key].pnl += usd;
    });
    return out;
  }, [trades, resources]);
  const mixedCurrency = useMemo(() => {
    const set = new Set(trades.map((t) => tradeCurrency(t, resources)));
    return set.size > 1;
  }, [trades, resources]);

  const cells = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const selectedTrades = selected ? trades.filter((t) => dateKey(t) === selected) : [];

  return (
    <div>
      <div className="cal-nav">
        <button type="button" className="row-btn" onClick={() => setCursor(new Date(y, m - 1, 1))}><ChevronLeft size={16} /></button>
        <span className="cal-title">Tháng {m + 1}/{y}</span>
        <button type="button" className="row-btn" onClick={() => setCursor(new Date(y, m + 1, 1))}><ChevronRight size={16} /></button>
      </div>
      {mixedCurrency ? (
        <p className="field-hint" style={{ textAlign: "center", marginBottom: 10 }}>
          Có nhiều tài khoản khác đơn vị tiền — số tiền trong lịch được quy đổi sang USD theo tỷ giá ở mục Tài khoản.
        </p>
      ) : null}
      <div className="cal-grid cal-head">
        {["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map((d) => <div key={d} className="cal-dow">{d}</div>)}
      </div>
      <div className="cal-grid">
        {cells.map((d, i) => {
          if (d === null) return <div key={i} className="cal-cell cal-empty" />;
          const key = `${y}-${pad(m + 1)}-${pad(d)}`;
          const info = byDay[key];
          const isSel = selected === key;
          return (
            <button type="button" key={i} className={`cal-cell ${isSel ? "cal-sel" : ""} ${info ? "cal-cell-filled" : ""}`}
              style={info ? { background: heatColor(info.pnl, Math.max(1, ...Object.values(byDay).map((x) => Math.abs(x.pnl)))) } : {}}
              onClick={() => setSelected(isSel ? "" : key)}>
              <span className="cal-daynum">{d}</span>
              {info ? <span className={`cal-pnl ${info.pnl >= 0 ? "text-win" : "text-loss"}`}>{fmt(info.pnl)}</span> : null}
              {info ? <span className="cal-count">{info.count} lệnh</span> : null}
            </button>
          );
        })}
      </div>
      {selected ? (
        <div style={{ marginTop: 16 }}>
          <h3 className="block-title">Giao dịch ngày {selected}</h3>
          <JournalTable trades={selectedTrades} resources={resources} onEdit={onEdit} onEditForm={onEditForm} columns={columns} />
        </div>
      ) : null}
    </div>
  );
}


const daysSince = (d) => { const ms = Date.parse(`${d}T00:00:00`); return Number.isFinite(ms) ? Math.max(0, Math.round((Date.parse(`${todayStr()}T00:00:00`) - ms) / 86400000)) : 0; };

// Lệnh đã đóng chưa ghi xong: chỉ giữ cột trả lời "lệnh nào, để bao lâu rồi, còn thiếu gì" để điện thoại cũng xem được.
function AwaitingTable({ trades, onOpen }) {
  return (
    <div className="table-wrap">
      <table className="table wait-table">
        <thead><tr><th>Lệnh</th><th>Đóng</th><th className="cell-num">Kết quả</th><th>Còn thiếu</th></tr></thead>
        <tbody>
          {trades.map((t) => {
            const miss = missingCompletionFields(t);
            const r = computeResult(t);
            const days = daysSince(dateKey(t));
            const has = r.rr !== null && Number.isFinite(r.rr);
            return (
              <tr data-open key={t.id} className="wait-row" tabIndex={0} onClick={() => onOpen(t)}
                onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) onOpen(t); }}>
                <td><b>{t.symbol || "—"}</b> <span className={`dir-pill ${t.direction}`}>{t.direction === "buy" ? "Buy" : "Sell"}</span><small className="wait-code mono">{t.code}</small></td>
                <td>{dateKey(t).slice(8, 10)}/{dateKey(t).slice(5, 7)}<small>{days ? `${days} ngày trước` : "hôm nay"}</small></td>
                <td className={`cell-num mono ${r.outcome === "win" ? "text-win" : r.outcome === "loss" ? "text-loss" : ""}`}>{has ? fmtR(r.rr) : "—"}</td>
                <td><b>{miss.length} mục</b><small>{miss.slice(0, 3).join(", ")}{miss.length > 3 ? "…" : ""}</small></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function JournalSection({ trades, resources, setupErrors, skills, ledger, filterPresets, onFilterPresetsChange, onEdit, onEditForm, onCreate, onUpdate, onDelete, onBulkDelete, onDuplicate, onAddTrades, onAttachShot, uiSettings, onUiSettingsChange, pick, onPickClear, onWriteQueue }) {
  // useNavTab nhớ tab qua lần rời trang: sửa một lệnh từ tab đối chiếu Exness/DNSE là sang trang form
  // rồi lưu quay về — không nhớ thì bị đá về Danh sách, phải bấm lại tab và soát tiếp từ đầu.
  const [tab, setTab] = useNavTab("journalTab", "list");
  const [selected, setSelected] = useState(() => new Set());
  // Bộ lọc + kiểu sắp xếp lưu vào uiSettings để rời trang quay lại vẫn giữ nguyên.
  // Phải qua useMemo: chưa lưu bộ lọc nào thì `|| {}` đẻ ra object MỚI mỗi lần render,
  // useEffect bên dưới thấy dependency đổi nên gọi setSelected liên tục -> render vô tận.
  // Khoá theo chính journalFilters (không phải cả uiSettings) để đổi sắp xếp hay đổi cột
  // không bị coi là đổi bộ lọc, kẻo mất luôn danh sách đang tick.
  // pick = danh sách lệnh trang khác gửi sang ({ ids, short }): lọc thêm gì thì chỉ lọc tạm trong đó, bộ lọc đã lưu để yên.
  const savedFilters = uiSettings && uiSettings.journalFilters;
  const [pickFilters, setPickFilters] = useState({});
  const filters = useMemo(() => (pick ? pickFilters : savedFilters) || {}, [pick, pickFilters, savedFilters]);
  const sort = useMemo(() => {
    const levels = normalizeSort(uiSettings && uiSettings.journalSort);
    return levels.length ? levels : [{ key: "entryDate", dir: "desc" }];
  }, [uiSettings]);
  const setFilters = (updater) => {
    const next = typeof updater === "function" ? updater(filters) : updater;
    if (pick) setPickFilters(next); else onUiSettingsChange({ ...uiSettings, journalFilters: next });
  };
  const setSort = (next) => onUiSettingsChange({ ...uiSettings, journalSort: next });
  const setColumns = (next) => onUiSettingsChange({ ...uiSettings, journalColumns: next });
  const tagsOf = useTradeTags();
  const picked = useMemo(() => (pick ? trades.filter((t) => pick.ids.includes(t.id)) : trades), [trades, pick]);
  const filtered = useMemo(
    () => sortTrades(applyFilters(picked, filters, resources, tagsOf), sort, resources, tagsOf),
    [picked, filters, resources, sort, tagsOf]
  );
  const riskAlerts = useMemo(() => computeRiskAlerts(resources, trades, ledger), [resources, trades, ledger]);
  // Không theo bộ lọc phía trên: bộ lọc "đang mở" hay dùng sẽ làm lệnh vừa được sàn đóng hộ
  // biến mất khỏi bảng trong khi phần đánh giá còn trống.
  const awaiting = useMemo(() => trades.filter(awaitingJournal).sort((a, b) => dateKey(a).localeCompare(dateKey(b))), [trades]);
  const fresh = useMemo(() => trades.filter(freshFromBroker).length, [trades]);

  useEffect(() => { setSelected(new Set()); }, [filters, pick]);

  const awaitingRef = useRef(null);
  const listKey = useMemo(() => JSON.stringify([filters, sort, pick && pick.ids]), [filters, sort, pick]); // đổi bộ lọc / sắp xếp thì bảng về đầu

  const exportCsv = () => {
    const blob = new Blob([tradesToCsv(filtered, tagsOf)], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nhat-ky-giao-dich-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const toggleOne = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleAll = (ids) => setSelected((prev) => {
    const allIn = ids.length > 0 && ids.every((id) => prev.has(id));
    if (allIn) { const next = new Set(prev); ids.forEach((id) => next.delete(id)); return next; }
    return new Set([...prev, ...ids]);
  });

  if (trades.length === 0) {
    return (
      <div className="empty-state">
        <BookOpen size={28} color="var(--text-dim)" />
        <p>Chưa có giao dịch nào. Bắt đầu bằng cách thêm giao dịch đầu tiên.</p>
      </div>
    );
  }
  return (
    <div>
      <RiskAlertBanner alerts={riskAlerts} />
      <div className="subtabs">
        <button className={`subtab ${tab === "list" ? "subtab-active" : ""}`} onClick={() => setTab("list")}><BookOpen size={13} style={{ marginRight: 5, verticalAlign: -2 }} />Danh sách</button>
        <button className={`subtab ${tab === "calendar" ? "subtab-active" : ""}`} onClick={() => setTab("calendar")}><CalendarDays size={13} style={{ marginRight: 5, verticalAlign: -2 }} />Lịch</button>
        <button className={`subtab ${tab === "compare" ? "subtab-active" : ""}`} onClick={() => setTab("compare")}><GitCompare size={13} style={{ marginRight: 5, verticalAlign: -2 }} />So sánh bộ lọc</button>
        <button className={`subtab ${tab === "reconcile" ? "subtab-active" : ""}`} onClick={() => setTab("reconcile")}><FileSpreadsheet size={13} style={{ marginRight: 5, verticalAlign: -2 }} />Đối chiếu Exness</button>
        <button className={`subtab ${tab === "dnse" ? "subtab-active" : ""}`} onClick={() => setTab("dnse")}><Landmark size={13} style={{ marginRight: 5, verticalAlign: -2 }} />Đối chiếu DNSE</button>
      </div>
      {tab === "compare" ? (
        <FilterCompare trades={trades} resources={resources} setupErrors={setupErrors} skills={skills} presets={filterPresets} currentFilters={filters} />
      ) : null}
      {tab === "reconcile" ? (
        <BrokerReconcile trades={trades} resources={resources} onCreateTrade={onCreate} onEditTrade={onEdit} onUpdateTrade={onUpdate} />
      ) : null}
      {tab === "dnse" ? (
        <DnseImport trades={trades} resources={resources} onAddTrades={onAddTrades} onCreateTrade={onCreate} onEditTrade={onEdit} onUpdateTrade={onUpdate} />
      ) : null}
      {tab === "list" ? (
        <div>
          {pick ? (
            <div className="wait-strip">
              <Filter size={16} />
              <span className="wait-strip-text"><b>Đang xem: {picked.length} lệnh {pick.short}</b></span>
              <button type="button" className="btn btn-ghost" onClick={onPickClear}><X size={13} /> Bỏ, xem lại cả nhật ký</button>
            </div>
          ) : fresh || awaiting.length ? (
            <div className="wait-strip">
              <AlertCircle size={16} />
              <span className="wait-strip-text">
                <b>{[fresh ? `${fresh} lệnh mới vào chưa điền` : "", awaiting.length ? `${awaiting.length} lệnh đã đóng chưa ghi xong` : ""].filter(Boolean).join(", ")}</b>
                {awaiting.length && daysSince(dateKey(awaiting[0])) > 0 ? <span> · lâu nhất {daysSince(dateKey(awaiting[0]))} ngày</span> : null}
              </span>
              {awaiting.length ? <button type="button" className="btn btn-ghost" onClick={() => awaitingRef.current && awaitingRef.current.scrollIntoView({ block: "start" })}>Xem danh sách</button> : null}
              <button type="button" className="btn btn-primary" onClick={onWriteQueue} title="Mở lần lượt từng lệnh: lệnh mới vào trước, rồi tới lệnh đóng lâu nhất. Lưu xong là sang lệnh kế.">Ghi lần lượt</button>
            </div>
          ) : null}
          <JournalFilters key={pick ? "pick" : "all"} trades={picked} resources={resources} setupErrors={setupErrors} skills={skills} filters={filters} setFilters={setFilters}
            presets={filterPresets} onPresetsChange={onFilterPresetsChange} />
          <div className="journal-tools">
            <FilteredSummary list={filtered} total={trades.length} resources={resources} selected={selected.size} />
            <div className="journal-tools-btns">
              {selected.size > 0 ? (
                <>
                  <button type="button" className="btn btn-ghost" onClick={() => { onDuplicate(Array.from(selected)); setSelected(new Set()); }}>
                    <Copy size={13} /> Nhân bản ({selected.size})
                  </button>
                  <DangerConfirmButton label={`Xóa (${selected.size})`} confirmLabel="Bấm lần nữa để xóa" onConfirm={() => { onBulkDelete(Array.from(selected)); setSelected(new Set()); }} />
                </>
              ) : null}
              <ColumnPicker value={uiSettings && uiSettings.journalColumns} onChange={setColumns} />
              <button type="button" className="btn btn-ghost csv-btn" onClick={exportCsv} disabled={filtered.length === 0}
                title="Xuất đúng những lệnh đang hiển thị theo bộ lọc và thứ tự hiện tại">
                <Download size={13} /> <span className="btn-text">Xuất CSV ({filtered.length})</span>
              </button>
            </div>
          </div>
          <div className="shot-bar">
            <SortBar sort={sort} onChange={setSort} />
            <ShotPaste trades={trades} resources={resources} onAttach={onAttachShot} />
          </div>
          <JournalTable trades={filtered} resources={resources} onEdit={onEdit} onEditForm={onEditForm} onDelete={onDelete} selected={selected} onToggleOne={toggleOne} onToggleAll={toggleAll} sort={sort} onSortChange={setSort} columns={uiSettings && uiSettings.journalColumns} sticky resetKey={listKey} />
          {awaiting.length && !pick ? (
            <section className="awaiting-journal" ref={awaitingRef}>
              <h3 className="awaiting-journal-title">
                <AlertCircle size={15} /> Lệnh đã đóng — chưa ghi xong <span className="awaiting-journal-count">{awaiting.length}</span>
              </h3>
              <p className="field-hint">
                Lợi nhuận, ngày giờ thoát do MT5 (hoặc file sàn) điền hộ, phần đánh giá còn thiếu. Bảng này không theo bộ lọc phía trên;
                lệnh rời khỏi đây khi điền đủ 100%. Bấm một dòng để mở form.
              </p>
              <AwaitingTable trades={awaiting} onOpen={onEditForm} />
            </section>
          ) : null}
        </div>
      ) : tab === "calendar" ? (
        <TradingCalendar trades={trades} resources={resources} onEdit={onEdit} onEditForm={onEditForm} columns={uiSettings && uiSettings.journalColumns} />
      ) : null}
    </div>
  );
}
