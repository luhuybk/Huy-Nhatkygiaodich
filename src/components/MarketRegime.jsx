import { Fragment, useEffect, useMemo, useState } from "react";
import { useNavTab } from "../lib/useBackNav.js";
import { Globe2, Plus, Trash2, Settings2, ChevronUp, ChevronDown, Info, FlaskConical, Scale, Copy } from "lucide-react";
import { DashboardFilters } from "./Dashboard.jsx";
import { FEW_NOTE, fmtPct, FxStatsPanel, SideHero, StatCells, StatHead, statTone } from "./FxStrength.jsx";
import { fxPairOf } from "../lib/fxStrength.js";
import { buildDemoTrades } from "../lib/demoTrades.js";
import { ConfirmButton, Field, NoteText } from "./ui.jsx";
import { dateKey, expandAccountFilter, fmtMoney, fmtR, inRange, todayStr } from "../lib/helpers.js";
import { riskTierOptions, tierMoney } from "../lib/capital.js";
import { gateAutoNote, gateNow } from "../lib/gateAuto.js";
import { useAssetFilter } from "../lib/assetGroups.js";
import {
  activeStates, cloneStates, emptyRegime, emptyState, GROUP_COLORS, groupOf, marketRegimesOf, REGIME_MIN_CELL, REGIME_NONE, REGIME_TONES,
  regimeForAccount, regimeGroupsOf, regimeStats, riskBandText, riskFit, sameDayState, stateName, stateRiskBand, toneVars, tradeRegime, tradeState,
  MACRO_KINDS, MACRO_LADDER, bandLevel, gateRule, macroGate, regimeMacro, tradeMacro, tradeRiskBand,
  EMA_STATES, GATE_TIERS, gateFor, isEmaState, stateSide, tradeGate, weekFit,
} from "../lib/marketRegime.js";

// Nhãn nhóm: ký hiệu (▲ ● ▼) + tên nhóm, tô màu nhóm — hình + màu để không phải dựa hẳn vào màu.
export function RegimeMark({ state, groups, short }) {
  if (!state) return null;
  const g = groupOf(groups, state.tone || "neutral");
  return (
    <span className={`regime-code ${short ? "" : "regime-code-full"}`} style={toneVars(g)} title={g.label}>
      <i>{g.icon}</i>{short ? null : g.label}
    </span>
  );
}

// Ô thị trường chung trong form lệnh (mục 1). Từ 24/12/2026 chỉ còn hai nút Trên EMA21 / Dưới EMA21 (luật cổng
// không cần gì hơn) + 2 món vĩ mô, rồi web tự kết luận cổng mở hay đứng ngoài. Bấm lại nút đang chọn là bỏ chọn.
// Lệnh cũ (vào trước 21/12) đã tick một trong các trạng thái cũ thì vẫn hiện danh sách cũ để xem / sửa như trước.
export function MarketCondPicker({ t, setT, resources, trades, weekPct }) {
  const regimes = useMemo(() => marketRegimesOf(resources), [resources]);
  const groups = useMemo(() => regimeGroupsOf(resources), [resources]);
  const auto = regimeForAccount(regimes, t.account, resources.accounts);
  const regime = tradeRegime(t, regimes, resources.accounts);
  const picked = (t.marketCond && t.marketCond.regimeId) || "";
  const current = tradeState(t, regime);
  const kind = regimeMacro(regime);
  const sameDay = regime && !current ? sameDayState(trades, t, regime) : null;
  // Vĩ mô là của cả ngày, không của riêng lệnh — lệnh cùng ngày đã tick thì chép sang được.
  const sameDayMacro = regime && kind && !tradeMacro(t)
    ? (trades || []).find((x) => x && x.id !== t.id && x.entryDate && x.entryDate === t.entryDate && tradeMacro(x) && x.macroCond.regimeId === regime.id && x.macroCond.kind === kind)
    : null;

  const pickRegime = (id) => setT((prev) => {
    if (!id) return { ...prev, marketCond: null };
    const keep = prev.marketCond && prev.marketCond.regimeId === id ? prev.marketCond.stateId : "";
    return { ...prev, marketCond: { regimeId: id, stateId: keep || "" } };
  });
  // Bấm lại đúng phía đang sáng là bỏ chọn — kể cả khi phía đó đang sáng nhờ một dòng ghi theo kiểu cũ.
  const pickState = (stateId) => setT((prev) => {
    const same = stateSide(tradeState(prev, regime)) === EMA_STATES.find((s) => s.id === stateId).ema;
    return { ...prev, marketCond: { regimeId: regime.id, stateId: same ? "" : stateId } };
  });
  const setMacro = (id, val) => setT((prev) => {
    const cur = prev.macroCond && prev.macroCond.regimeId === regime.id && prev.macroCond.kind === kind ? prev.macroCond : { regimeId: regime.id, kind };
    const next = { ...cur };
    if (next[id] === val) delete next[id]; else next[id] = val;
    return { ...prev, macroCond: next };
  });
  const copyDay = (src) => setT((prev) => ({
    ...prev,
    marketCond: src.state ? { regimeId: regime.id, stateId: emaIdOf(src.state) || src.state.id } : prev.marketCond,
    macroCond: src.macro ? { ...src.macro } : prev.macroCond,
  }));
  // Chép từ lệnh cùng ngày: lệnh kia tick dòng cũ thì lệnh này vẫn ghi kiểu mới (Trên / Dưới) theo phía của dòng đó.
  const emaIdOf = (state) => { const sd = stateSide(state); const hit = sd ? EMA_STATES.find((x) => x.ema === sd) : null; return hit ? hit.id : ""; };
  // Lệnh cũ tick một trong 8 dòng trước đây: nút Trên / Dưới sáng theo phía của dòng đó, tên dòng cũ ghi ở khung kết luận.
  // Lệnh vào trước 21/12 ghi kiểu cũ thì khung vốn vẫn chấm theo bảng cũ (thống kê quá khứ không đổi).
  const oldRule = !!current && !gateFor(t, current);
  const side = stateSide(current);
  const autoNote = regime ? gateAutoNote(t, regime, side) : "";
  const gate = regime ? tradeGate(t, regime) : null;
  // Cặp FX đã có bảng sức mạnh đồng tiền riêng — khỏi hiện thêm khung "không có chỉ số".
  if (!regime && !picked && fxPairOf(t.symbol)) return null;
  // Khung kết luận tô theo CỔNG (mở xanh, đóng đỏ, chưa rõ thì trung tính); danh sách cũ thì theo nhóm của trạng thái.
  const curGroup = !current ? null
    : oldRule || !gate ? groupOf(groups, current.tone || "neutral")
    : groupOf(groups, gate.open === true ? "good" : gate.open === false ? "bad" : "neutral");

  return (
    <div className="regime-picker">
      <div className="regime-picker-head">
        <span className="field-label">Thị trường chung</span>
        <select className="input regime-select" value={picked} onChange={(e) => pickRegime(e.target.value)}>
          <option value="">{auto ? `Theo tài khoản — ${auto.name}` : "Theo tài khoản — không có chỉ số"}</option>
          {regimes.map((r) => <option key={r.id} value={r.id}>{r.name || "(chưa đặt tên)"}</option>)}
          <option value={REGIME_NONE}>Không áp dụng</option>
        </select>
      </div>
      {!regime ? (
        <p className="field-hint">
          {picked === REGIME_NONE ? "Lệnh này không tính vào thống kê thị trường chung." : "Tài khoản này chưa gắn chỉ số chung (VD hàng hoá) — bỏ qua được. Gắn ở Phân tích → Thị trường chung."}
        </p>
      ) : (
        <>
          <div className="ema-pick">
            <div className="ema-pick-q">
              <span>{regime.name} đang <b>trên</b> hay <b>dưới</b> EMA21 khung ngày?</span>
              <span className="field-hint">đã tính đệm 0,5% — như Ghost Mode báo</span>
            </div>
            <div className="ema-pick-btns">
              {EMA_STATES.map((s) => (
                <button key={s.id} type="button" className={`ema-btn ${side === s.ema ? "ema-btn-on" : ""}`} style={toneVars(groupOf(groups, s.tone))}
                  aria-pressed={side === s.ema} onClick={() => pickState(s.id)}>
                  <i>{s.ema === "above" ? "▲" : "▼"}</i>
                  <span>{s.label}</span>
                  <small>{s.ema === "above" ? "xét tiếp vĩ mô" : "đứng ngoài"}</small>
                </button>
              ))}
            </div>
          </div>
          {kind ? <MacroPicker t={t} regime={regime} kind={kind} onSet={setMacro} gate={!oldRule} /> : null}
          {autoNote ? <p className="field-hint gate-auto-note">{autoNote}</p> : null}
          {current ? (
            <div className={`regime-current ${oldRule ? "" : "regime-current-gate"}`} style={toneVars(curGroup)}>
              {isEmaState(current.id) ? null : (
                <div className="regime-current-head regime-current-old">
                  <small className="field-hint">Lúc đó ghi theo kiểu cũ:</small>
                  <span>{current.label}</span>
                </div>
              )}
              <RegimeRiskHint t={t} state={current} kind={kind} weekPct={weekPct} />
            </div>
          ) : null}
          {sameDay ? (
            <button type="button" className="btn btn-ghost btn-xs regime-copy"
              onClick={() => copyDay({ state: sameDay.state, macro: kind && !tradeMacro(t) && tradeMacro(sameDay.trade) && sameDay.trade.macroCond.kind === kind ? sameDay.trade.macroCond : null })}>
              Giống lệnh {sameDay.trade.symbol || "khác"} cùng ngày: {emaIdOf(sameDay.state) ? EMA_STATES.find((x) => x.id === emaIdOf(sameDay.state)).label : `${stateName(sameDay.state, groups)} · ${sameDay.state.label}`}
              {kind && !tradeMacro(t) && tradeMacro(sameDay.trade) && sameDay.trade.macroCond.kind === kind ? ` · vĩ mô ${tradeMacro(sameDay.trade).n}/2` : ""}
            </button>
          ) : sameDayMacro ? (
            <button type="button" className="btn btn-ghost btn-xs regime-copy" onClick={() => copyDay({ macro: sameDayMacro.macroCond })}>
              Vĩ mô giống lệnh {sameDayMacro.symbol || "khác"} cùng ngày: {tradeMacro(sameDayMacro).items.map((x) => `${x.ok ? "✔" : "✘"} ${x.label}`).join(" · ")}
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

const FIT_TEXT = { in: "đúng khung", over: "vượt khung", under: "dưới khung" };
const WEEK_TEXT = { in: "đúng mốc", over: "vượt mốc tuần", under: "dưới mốc tuần" };
const pctText = (v) => riskBandText({ min: v, max: v });

// Hai món vĩ mô ngoài trạng thái Ghost — mỗi món bấm ✔ (thuận) hoặc ✘ (không thuận), bấm lại là bỏ.
function MacroPicker({ t, regime, kind, onSet, gate }) {
  const def = MACRO_KINDS[kind];
  const m = t.macroCond && t.macroCond.regimeId === regime.id && t.macroCond.kind === kind ? t.macroCond : {};
  // Đếm thẳng từ ô đã tick — chưa chọn trạng thái Ghost thì tradeMacro chưa nhận, nhưng số món vẫn phải hiện đúng.
  const full = def.items.every((x) => typeof m[x.id] === "boolean");
  const n = def.items.filter((x) => m[x.id] === true).length;
  return (
    <div className="macro-picker">
      <div className="macro-picker-head">
        <span className="field-label">Vĩ mô {def.label}</span>
        <span className="field-hint">EMA21 khung ngày, so 12 phiên trước · {full ? <b>{n}/2 xác nhận</b> : "tick cả 2 món"}{gate ? ` · cổng cần ${kind === "vn" ? "đủ 2/2" : "từ 1/2"}` : ""}</span>
      </div>
      {def.items.map((x) => (
        <div key={x.id} className="macro-row">
          <span className="macro-row-label">{x.label} <small>{x.want}</small></span>
          <div className="seg macro-seg">
            <button type="button" className={`seg-btn ${m[x.id] === true ? "seg-active macro-yes" : ""}`} onClick={() => onSet(x.id, true)}>✔ Đúng</button>
            <button type="button" className={`seg-btn ${m[x.id] === false ? "seg-active macro-no" : ""}`} onClick={() => onSet(x.id, false)}>✘ Không</button>
          </div>
        </div>
      ))}
    </div>
  );
}

// Dòng nhắc khung vốn của trạng thái đang tick — hiện cả ở mục 1 (cạnh trạng thái) lẫn mục 2
// (cạnh ô Rủi ro %), vì lúc gõ % rủi ro thì mục 1 đã cuộn khuất. Có vĩ mô thì báo khung CUỐI.
function RegimeRiskHint({ t, state, kind, weekPct }) {
  const ghost = stateRiskBand(state);
  if (!ghost) return null;
  const band = tradeRiskBand(t, state);
  const m = tradeMacro(t);
  const pct = String(t.riskPercent || "").trim();
  const gate = gateFor(t, state);
  // Cổng mở mà biết mốc tuần này thì so thẳng với mốc đó, khỏi so với cả dải 0,6–1,8.
  const wk = gate && band.max !== 0 && weekPct > 0 ? weekPct : null;
  const fit = wk ? weekFit(t, wk) : riskFit(t, state);
  // Trên EMA21 mà chưa tick vĩ mô: chưa nói được cổng mở — đừng báo "Cổng mở" sớm.
  const waitMacro = gate && kind && !m && band.max !== 0;
  const why = gate
    ? (ghost.max === 0 ? " (chỉ số dưới EMA21)" : m ? ` (vĩ mô ${m.n}/2${m.kind === "vn" && m.n === 1 ? " — VN cần 2/2" : ""})` : "")
    : m ? ` (Ghost ${riskBandText(ghost)}, vĩ mô ${m.n}/2)` : "";
  const prep = m && m.n === 2 && ghost.max === 0 ? " Vĩ mô ủng hộ — lọc sẵn mã, chờ chỉ số lên EMA21." : "";
  const text = band.max === 0
    ? `${gate ? "Đứng ngoài" : "Khuyến nghị đứng ngoài"}${why}${fit === "over" ? ` — lệnh đang đi ${pct}%.` : "."}${prep}`
    : waitMacro
      ? "Chỉ số trên EMA21 — tick 2 món vĩ mô để biết cổng mở hay đóng."
    : gate
      ? wk
        ? `Cổng mở${why} — đi theo mốc tuần này: ${pctText(wk)}${fit ? `; lệnh đang đi ${pct}%, ${WEEK_TEXT[fit]}.` : "; chưa điền Rủi ro (%) ở mục 2."}`
        : `Cổng mở${why} — đi theo mốc tuần (${riskBandText(band)})${fit ? `; lệnh đang đi ${pct}%, ${FIT_TEXT[fit]}.` : "; chưa điền Rủi ro (%) ở mục 2."}`
      : `Khung vốn${m ? " cuối" : ""}: ${riskBandText(band)}${why}${fit ? ` — lệnh đang đi ${pct}%, ${FIT_TEXT[fit]}.` : " — chưa điền Rủi ro (%) ở mục 2."}`;
  return (
    <>
      <p className={`regime-risk-hint regime-fit-${waitMacro ? "none" : fit || "none"}`}><Scale size={13} /> {text}</p>
      {!m && kind && !waitMacro ? <MacroMissingHint t={t} kind={kind} gate={gate} /> : null}
    </>
  );
}

function MacroMissingHint({ t, kind, gate }) {
  const m = t.macroCond && t.marketCond && t.macroCond.regimeId === t.marketCond.regimeId && t.macroCond.kind === kind ? t.macroCond : {};
  const left = MACRO_KINDS[kind].items.filter((x) => typeof m[x.id] !== "boolean").map((x) => x.label);
  return <p className="field-hint macro-missing">Chưa tick vĩ mô ({left.join(", ")}) — {gate ? "chưa biết cổng mở hay đóng." : "khung đang theo Ghost, chưa trừ vĩ mô."}</p>;
}

// Chip gọn cho thanh dính của form (mục lục bên phải / thanh đáy): khung vốn CUỐI và % đang đi — cuộn tới
// đâu cũng thấy, khỏi kéo lên mục 1/2. Bấm là tới mục cần làm tiếp.
export function RegimeRiskChip({ t, resources, onJump, weekPct, className = "" }) {
  const regimes = useMemo(() => marketRegimesOf(resources), [resources]);
  const regime = tradeRegime(t, regimes, resources.accounts);
  if (!regime) return null;
  const state = tradeState(t, regime);
  const kind = regimeMacro(regime);
  if (!state) {
    return <button type="button" className={`risk-chip risk-chip-todo ${className}`} onClick={() => onJump("sec-1")} title="Chưa chọn chỉ số trên hay dưới EMA21 (mục 1)"><Scale size={13} /> Vốn ? <small>chọn thị trường</small></button>;
  }
  const ghost = stateRiskBand(state);
  if (!ghost) return null;
  const band = tradeRiskBand(t, state);
  const macroOk = !kind || tradeMacro(t);
  const gate = gateFor(t, state);
  // Cổng mở mà biết mốc tuần này: ghi thẳng mốc đó và so với nó, khỏi ghi cả dải 0,6–1,8%.
  const wk = gate && band.max !== 0 && macroOk && weekPct > 0 ? weekPct : null;
  const fit = wk ? weekFit(t, wk) : riskFit(t, state);
  const pct = String(t.riskPercent || "").trim();
  const tone = !macroOk ? "todo" : fit || "none";
  const sub = !macroOk ? "tick vĩ mô" : pct ? `đi ${pct}%` : "chưa ghi %";
  return (
    <button type="button" className={`risk-chip risk-chip-${tone} ${className}`} onClick={() => onJump(!macroOk ? "sec-1" : "sec-2")}
      title={`${gate ? (band.max === 0 ? "Cổng đóng" : wk ? "Cổng mở — mốc tuần này" : "Cổng mở — mốc tuần") : `Khung vốn ${macroOk && kind ? "cuối (Ghost + vĩ mô)" : "theo Ghost"}`}: ${wk ? pctText(wk) : riskBandText(band)}${fit ? ` — ${(wk ? WEEK_TEXT : FIT_TEXT)[fit]}` : ""}`}>
      <Scale size={13} /> {band.max === 0 ? "Đứng ngoài" : wk ? `Mốc tuần ${pctText(wk)}` : riskBandText(band)} <small>{sub}</small>
    </button>
  );
}

// Bản dùng ở mục 2 của form lệnh: tự tìm trạng thái đã tick ở mục 1.
export function RegimeRiskNote({ t, resources, weekPct }) {
  const regimes = useMemo(() => marketRegimesOf(resources), [resources]);
  const regime = tradeRegime(t, regimes, resources.accounts);
  const state = tradeState(t, regime);
  if (!state || !stateRiskBand(state)) return null;
  return <RegimeRiskHint t={t} state={state} kind={regimeMacro(regime)} weekPct={weekPct} />;
}

// Ô chữ chỉ lưu khi rời ô / Enter — lưu theo từng phím là mỗi chữ một lần ghi lên Supabase.
// multiline: Enter xuống dòng như mọi ô ghi chú khác, chỉ lưu khi rời ô.
function CommitInput({ value, onCommit, multiline, ...rest }) {
  const [draft, setDraft] = useState(value || "");
  useEffect(() => { setDraft(value || ""); }, [value]);
  const commit = () => { if (draft.trim() !== (value || "").trim()) onCommit(multiline ? draft.replace(/\s+$/, "") : draft.trim()); };
  if (multiline) {
    return <textarea className="input textarea" rows={2} {...rest} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} />;
  }
  return (
    <input className="input" {...rest} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
  );
}

// Ô màu tự chọn: kéo trong bảng màu bắn onChange liên tục — đợi tay dừng mới lưu một lần.
function DebouncedColor({ value, onCommit }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  useEffect(() => {
    if (draft === value) return undefined;
    const id = setTimeout(() => onCommit(draft), 500);
    return () => clearTimeout(id);
  }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps
  return <input type="color" value={draft} onChange={(e) => setDraft(e.target.value)} />;
}

// Tên + màu ba nhóm, dùng chung cho mọi chỉ số.
function GroupSettings({ groups, onChange }) {
  const patch = (id, p) => {
    const next = {};
    groups.forEach((g) => { next[g.id] = { label: g.label, color: g.color, ...(g.id === id ? p : {}) }; });
    onChange(next);
  };
  return (
    <div className="account-form regime-card">
      <span className="field-label">Nhóm trạng thái <small className="field-hint">— dùng chung cho mọi chỉ số, thống kê gộp theo 3 nhóm này</small></span>
      <div className="regime-group-edit-list">
        {groups.map((g) => (
          <div key={g.id} className="regime-group-edit" style={toneVars(g)}>
            <span className="regime-group-icon">{g.icon}</span>
            <CommitInput value={g.label} placeholder={REGIME_TONES.find((x) => x.id === g.id).label} onCommit={(v) => patch(g.id, { label: v })} />
            <div className="acct-swatches">
              {GROUP_COLORS.map((c) => (
                <button key={c} type="button" aria-label={`Màu ${c}`} className={`acct-swatch ${g.color.toLowerCase() === c ? "acct-swatch-on" : ""}`} style={{ background: c }}
                  onClick={() => patch(g.id, { color: c })} />
              ))}
              <label className={`acct-swatch acct-swatch-custom ${!GROUP_COLORS.includes(g.color.toLowerCase()) ? "acct-swatch-on" : ""}`} title="Màu khác"
                style={!GROUP_COLORS.includes(g.color.toLowerCase()) ? { background: g.color } : undefined}>
                +<DebouncedColor value={g.color} onCommit={(c) => patch(g.id, { color: c })} />
              </label>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Chép trạng thái từ chỉ số khác — bấm hai lần (thay hẳn danh sách hiện có).
function CloneStates({ regime, regimes, onClone }) {
  const others = regimes.filter((x) => x.id !== regime.id && activeStates(x).length);
  const [from, setFrom] = useState("");
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return undefined;
    const id = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(id);
  }, [armed]);
  if (!others.length) return null;
  const src = others.find((x) => x.id === from) || null;
  return (
    <div className="regime-clone">
      <Copy size={13} />
      <select className="input" value={from} onChange={(e) => { setFrom(e.target.value); setArmed(false); }}>
        <option value="">Chép trạng thái từ chỉ số khác…</option>
        {others.map((x) => <option key={x.id} value={x.id}>{x.name || "(chưa đặt tên)"} — {activeStates(x).length} trạng thái</option>)}
      </select>
      {src ? (
        <button type="button" className={`btn btn-xs ${armed ? "btn-primary" : "btn-ghost"}`}
          onClick={() => { if (!armed) { setArmed(true); return; } onClone(src); setArmed(false); setFrom(""); }}>
          {armed ? `Bấm lần nữa: thay ${activeStates(regime).length} trạng thái hiện có` : `Chép ${activeStates(src).length} trạng thái của ${src.name}`}
        </button>
      ) : null}
    </div>
  );
}

function RegimeSettings({ regimes, groups, accounts, onChange, onGroupsChange }) {
  // Vừa bấm Thêm chỉ số / Thêm trạng thái thì con trỏ nằm sẵn ở ô tên của mục mới.
  const [focusId, setFocusId] = useState(null);
  const addRegime = () => { const r = emptyRegime(); setFocusId(r.id); onChange([...regimes, r]); };
  const update = (id, patch) => onChange(regimes.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const owner = (accId, selfId) => regimes.find((r) => r.id !== selfId && (r.accountIds || []).includes(accId));
  const toggleAccount = (r, accId) => {
    const has = (r.accountIds || []).includes(accId);
    // Một tài khoản chỉ thuộc một chỉ số — gắn vào chỉ số này thì gỡ khỏi chỉ số kia.
    onChange(regimes.map((x) => {
      if (x.id === r.id) return { ...x, accountIds: has ? x.accountIds.filter((a) => a !== accId) : [...(x.accountIds || []), accId] };
      return has ? x : { ...x, accountIds: (x.accountIds || []).filter((a) => a !== accId) };
    }));
  };
  const setStates = (r, states) => update(r.id, { states });
  const patchState = (r, sid, patch) => setStates(r, r.states.map((s) => (s.id === sid ? { ...s, ...patch } : s)));
  // Lên / xuống trong cùng nhóm: đổi chỗ với trạng thái liền kề CÙNG nhóm trong danh sách.
  const move = (r, list, i, d) => {
    const a = list[i];
    const b = list[i + d];
    if (!a || !b) return;
    setStates(r, r.states.map((s) => (s.id === a.id ? b : s.id === b.id ? a : s)));
  };
  const list = (accounts || []).filter((a) => a && a.name);

  return (
    <div className="regime-settings">
      <p className="field-hint">
        <b>Từ 24/12/2026 form lệnh chỉ hỏi chỉ số Trên hay Dưới EMA21 và 2 món vĩ mô</b> — danh sách trạng thái bên dưới giữ lại để các lệnh cũ đã tick vẫn đọc được,
        và để web biết mỗi dòng cũ thuộc phía nào của EMA21 (ô "So với EMA21"). Không cần thêm trạng thái mới nữa.
        Mỗi chỉ số là "nhiệt kế" của một loại thị trường. Mỗi trạng thái thuộc một nhóm (Tích cực / Trung tính / Tiêu cực — tự đổi tên, màu ở khung dưới). Ghi chú hiện khi rê chuột / khi chọn trạng thái trong form lệnh.
        Khung vốn (% rủi ro mỗi lệnh) thì form lệnh nhắc ngay khi đi lệch. Sửa chữ không mất dữ liệu cũ; xoá trạng thái thì các lệnh đã tick nó thành "chưa ghi".
      </p>
      <GroupSettings groups={groups} onChange={onGroupsChange} />
      {regimes.map((r) => (
        <div key={r.id} className="account-form regime-card">
          <div className="regime-card-head">
            <Field label="Tên chỉ số">
              <CommitInput value={r.name} autoFocus={r.id === focusId} onCommit={(v) => update(r.id, { name: v })} placeholder="VD: S&P 500, VN-Index" />
            </Field>
            <ConfirmButton onConfirm={() => onChange(regimes.filter((x) => x.id !== r.id))} className="btn btn-ghost" icon={Trash2} label="Xoá chỉ số" />
          </div>
          <CloneStates regime={r} regimes={regimes} onClone={(src) => setStates(r, cloneStates(src, r))} />
          <div className="regime-macro-set">
            <span className="field-label">Vĩ mô 2 món</span>
            <select className="input" value={r.macro || ""} onChange={(e) => update(r.id, { macro: e.target.value })}>
              <option value="">Tự nhận theo tên{regimeMacro({ ...r, macro: "" }) ? ` — ${MACRO_KINDS[regimeMacro({ ...r, macro: "" })].label}` : " — không dùng"}</option>
              <option value="us">US — Nhiệt kế tín dụng + DXY</option>
              <option value="vn">VN — S&P 500 xu hướng + DXY</option>
              <option value="off">Không dùng</option>
            </select>
            <span className="field-hint">Form lệnh hỏi thêm 2 món. Cổng mở khi chỉ số trên EMA21 và vĩ mô đủ (US từ 1/2, VN đủ 2/2); mở thì đi theo mốc tuần.</span>
          </div>
          <span className="field-label">Tài khoản dùng chỉ số này</span>
          <div className="regime-accounts">
            {list.length === 0 ? <span className="field-hint">Chưa có tài khoản nào.</span> : list.map((a) => {
              const on = (r.accountIds || []).includes(a.id);
              const other = !on ? owner(a.id, r.id) : null;
              return (
                <button type="button" key={a.id} className={`day-chip ${on ? "day-chip-on" : ""}`} onClick={() => toggleAccount(r, a.id)}
                  title={other ? `Đang gắn với ${other.name} — bấm để chuyển sang đây` : undefined}>
                  {a.name}{other ? <small> · {other.name}</small> : null}
                </button>
              );
            })}
          </div>
          {groups.map((g) => {
            const inGroup = (r.states || []).filter((s) => (s.tone || "neutral") === g.id);
            return (
              <div key={g.id} className="regime-group regime-group-settings" style={toneVars(g)}>
                <div className="regime-group-head"><i>{g.icon}</i>{g.label}<small>{inGroup.length} trạng thái</small></div>
                {inGroup.map((s, i) => (
                  <div key={s.id} className="regime-state-edit">
                    <div className="regime-cond-row">
                      <CommitInput value={s.label} autoFocus={s.id === focusId} placeholder="VD: Trên EMA9 · nhưng dưới EMA21" onCommit={(v) => patchState(r, s.id, { label: v })} />
                      <select className="input regime-tone-select" value={s.tone || "neutral"} onChange={(e) => patchState(r, s.id, { tone: e.target.value })} title="Chuyển sang nhóm khác">
                        {groups.map((x) => <option key={x.id} value={x.id}>{x.icon} {x.label}</option>)}
                      </select>
                      <button type="button" className="row-btn" disabled={i === 0} onClick={() => move(r, inGroup, i, -1)} title="Lên"><ChevronUp size={14} /></button>
                      <button type="button" className="row-btn" disabled={i === inGroup.length - 1} onClick={() => move(r, inGroup, i, 1)} title="Xuống"><ChevronDown size={14} /></button>
                      <ConfirmButton onConfirm={() => setStates(r, r.states.filter((x) => x.id !== s.id))} />
                    </div>
                    <div className="regime-note-edit">
                      <div className="regime-band-edit">
                        <span className="field-hint">Khung vốn %</span>
                        <CommitInput type="number" step="0.1" min="0" inputMode="decimal" className="input mono" value={s.riskMin === undefined ? "" : String(s.riskMin)}
                          placeholder="từ" onCommit={(v) => patchState(r, s.id, { riskMin: v })} />
                        <span className="field-hint">–</span>
                        <CommitInput type="number" step="0.1" min="0" inputMode="decimal" className="input mono" value={s.riskMax === undefined ? "" : String(s.riskMax)}
                          placeholder="đến" onCommit={(v) => patchState(r, s.id, { riskMax: v })} />
                        <span className="field-hint regime-band-hint">{stateRiskBand(s) ? riskBandText(stateRiskBand(s)) : "để trống = không đặt khung · đến 0 = đứng ngoài"}</span>
                        <span className="field-hint">· So với EMA21</span>
                        <select className="input regime-side-select" value={s.ema === "above" || s.ema === "below" ? s.ema : ""} onChange={(e) => patchState(r, s.id, { ema: e.target.value })}
                          title="Lệnh cũ tick dòng này được xếp vào Trên hay Dưới EMA21 ở bảng luật cổng">
                          <option value="">Tự nhận — {({ above: "Trên", below: "Dưới" })[stateSide({ ...s, ema: "" })] || "chưa rõ"}</option>
                          <option value="above">Trên EMA21</option>
                          <option value="below">Dưới EMA21</option>
                        </select>
                      </div>
                      <CommitInput multiline value={s.note} onCommit={(v) => patchState(r, s.id, { note: v })}
                        placeholder="Ghi chú — hiện khi rê chuột / khi chọn trạng thái. VD: Đi vốn 1.2% · ưu tiên setup breakout" />
                    </div>
                  </div>
                ))}
                <button type="button" className="btn btn-ghost btn-xs regime-add-state" onClick={() => { const s = emptyState(g.id); setFocusId(s.id); setStates(r, [...(r.states || []), s]); }}>
                  <Plus size={13} /> Thêm trạng thái {g.label}
                </button>
              </div>
            );
          })}
        </div>
      ))}
      <button type="button" className="btn btn-ghost" onClick={addRegime}><Plus size={14} /> Thêm chỉ số</button>
    </div>
  );
}

// Kỷ luật đi vốn: lệnh đi đúng khung của trạng thái so với lệnh vượt / dưới khung. So bằng R nên
// không bị cỡ lệnh làm lệch — câu hỏi là những lần "tay to" có thật sự là lệnh tốt hơn không.
function RiskDiscipline({ st, groups, onOpenTrade }) {
  const measured = st.fit.reduce((n, x) => n + x.count, 0);
  const inFit = st.fit.find((x) => x.id === "in");
  const over = st.fit.find((x) => x.id === "over");
  const offList = [...st.fitTrades.over.map((x) => ({ ...x, kind: "over" })), ...st.fitTrades.under.map((x) => ({ ...x, kind: "under" }))]
    .sort((a, b) => (dateKey(b.t) || "").localeCompare(dateKey(a.t) || ""));

  return (
    <>
      <h3 className="block-title" style={{ marginTop: 22 }}>Kỷ luật đi vốn</h3>
      {measured === 0 ? (
        <p className="field-hint">
          {st.noBand && !st.noRisk
            ? "Các trạng thái đã tick chưa đặt khung vốn — đặt ở tab Cài đặt (ô \"Khung vốn %\" dưới mỗi trạng thái)."
            : "Chưa có lệnh nào vừa có khung vốn vừa ghi Rủi ro (%) để so."}
        </p>
      ) : (
        <>
          <p className="field-hint">
            <b>{inFit.count}/{measured}</b> lệnh đi vốn đúng khung ({fmtPct((inFit.count / measured) * 100)}).
            {over.count ? <> Vượt khung {over.count} lệnh, mỗi lệnh <b className={statTone(over)}>{fmtR(over.avgR)}</b>, còn đúng khung là <b className={statTone(inFit)}>{fmtR(inFit.avgR)}</b>.</> : " Chưa lệnh nào vượt khung."}
            {st.noBand || st.noRisk ? ` Không tính ${st.noBand + st.noRisk} lệnh (${[st.noBand ? `${st.noBand} ở trạng thái chưa đặt khung` : "", st.noRisk ? `${st.noRisk} chưa ghi Rủi ro %` : ""].filter(Boolean).join(", ")}).` : ""}
          </p>
          <div className="table-wrap">
            <table className="table regime-stats">
              <thead><tr><th>Đi vốn</th><StatHead /></tr></thead>
              <tbody>
                {st.fit.map((x) => (
                  <tr key={x.id} className={x.count ? "" : "regime-row-dim"}>
                    <td><span className={`regime-dot regime-fit-dot-${x.id}`} />{x.label}</td>
                    <StatCells s={x} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {offList.length ? (
            <details className="regime-missing">
              <summary>{offList.length} lệnh đi lệch khung</summary>
              <div className="mc-worst">
                {offList.slice(0, 40).map(({ t, state, kind }) => (
                  <button type="button" key={t.id} className="mc-worst-row" onClick={() => onOpenTrade && onOpenTrade(t)}>
                    <span className="mono mc-worst-date">{t.entryDate || "—"}</span>
                    <b className="mc-worst-sym">{t.symbol || "—"}</b>
                    <span className={`mono regime-fit-${kind}`}>{t.riskPercent}%</span>
                    <RegimeMark state={state} groups={groups} short />
                    <span className="mc-worst-note">khung {riskBandText(tradeRiskBand(t, state))}{tradeMacro(t) ? ` (vĩ mô ${tradeMacro(t).n}/2)` : ""} · {state.label}</span>
                  </button>
                ))}
              </div>
            </details>
          ) : null}
        </>
      )}
    </>
  );
}

// Bảng Ghost × vĩ mô: mỗi ô = lệnh vào ở bậc khung Ghost đó với 2 / 1 / 0 xác nhận vĩ mô. Trong ô ghi kết quả
// theo LUẬT CỔNG (được trade / đứng ngoài), để thấy cổng chặn có đúng chỗ không (ô bị chặn mà R vẫn dương → luật quá chặt).
const MACRO_COLS = [
  { n: 2, label: "2 xác nhận" },
  { n: 1, label: "1 xác nhận" },
  { n: 0, label: "0 xác nhận" },
  { n: null, label: "Chưa ghi vĩ mô" },
];
function MacroGrid({ st, regime }) {
  const kind = st.macroKind;
  if (!kind) return null;
  const present = new Set(activeStates(regime).map((s) => bandLevel(stateRiskBand(s))).filter((x) => x !== null));
  const levels = [4, 3, 2, 1, 0].filter((lv) => present.has(lv) || st.macro[lv].some((c) => c.count));
  if (!levels.length) return null;
  const total = MACRO_COLS.map((_, ci) => {
    const b = { count: 0, wins: 0, rCount: 0, totalR: 0 };
    levels.forEach((lv) => { const c = st.macro[lv][ci]; b.count += c.count; b.wins += c.wins; b.rCount += c.rCount; b.totalR += c.totalR; });
    return { ...b, winRate: b.count ? (b.wins / b.count) * 100 : null, avgR: b.rCount ? b.totalR / b.rCount : null };
  });
  const recorded = total.slice(0, 3).reduce((n, c) => n + c.count, 0);
  const cell = (c, finalText) => (
    <td className={`macro-cell ${c.count ? "" : "regime-row-dim"}`}>
      <div className="macro-cell-band mono">{finalText}</div>
      {c.count ? (
        <div className="macro-cell-stat mono">
          <b className={statTone(c)}>{fmtR(c.avgR)}</b>
          <span>{c.count} lệnh · thắng {fmtPct(c.winRate)}</span>
        </div>
      ) : <div className="macro-cell-stat field-hint">—</div>}
    </td>
  );
  return (
    <>
      <h3 className="block-title" style={{ marginTop: 22 }}>Ghost × Vĩ mô {MACRO_KINDS[kind].label}</h3>
      <p className="field-hint">
        Hàng = khung vốn của trạng thái Ghost, cột = số món vĩ mô thuận ({MACRO_KINDS[kind].items.map((x) => `${x.label} ${x.want}`).join(" · ")}).
        Dòng trên của ô là kết quả theo luật cổng (từ 21/12/2026: chỉ số trên EMA21 và vĩ mô {kind === "vn" ? "đủ 2/2" : "từ 1/2"} thì được trade, mốc vốn theo tuần). {recorded ? `${recorded} lệnh đã ghi đủ vĩ mô.` : "Chưa lệnh nào ghi đủ 2 món vĩ mô — tick ở mục 1 form lệnh."}
      </p>
      <div className="table-wrap">
        <table className="table macro-grid">
          <thead><tr><th>Ghost</th>{MACRO_COLS.map((c) => <th key={c.label}>{c.label}</th>)}</tr></thead>
          <tbody>
            {levels.map((lv) => (
              <tr key={lv}>
                <td className="mono"><b>{riskBandText(MACRO_LADDER[lv])}</b></td>
                {MACRO_COLS.map((c, ci) => (
                  <Fragment key={c.label}>
                    {cell(st.macro[lv][ci], c.n === null ? "chưa rõ cổng" : lv > 0 && macroGate(kind, c.n) ? "→ được trade · mốc tuần" : `→ đứng ngoài${lv === 0 && c.n === 2 ? " · lọc mã chờ" : ""}`)}
                  </Fragment>
                ))}
              </tr>
            ))}
            <tr className="macro-grid-total">
              <td>Cộng</td>
              {total.map((c, ci) => <Fragment key={ci}>{cell(c, "")}</Fragment>)}
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

// ── Trang thống kê theo LUẬT CỔNG ─────────────────────────────────────────────────────────────────────────
// Ba thẻ đầu (trên EMA21 · dưới EMA21 · kỷ luật cổng), bảng cổng mở / đóng theo vĩ mô, bảng theo mốc vốn đã đi.
// Gộp cả lệnh ghi kiểu mới lẫn lệnh cũ (dòng cũ tự xếp vào Trên / Dưới EMA21 theo tên của nó).
const TIER_LABEL = { 0.6: ["0,6%", "thử nước"], 1.2: ["1,2%", "duy trì"], 1.8: ["1,8%", "thị trường tốt"], other: ["Mức khác", "VD 0,3% cũ"], none: ["Chưa ghi % rủi ro", ""] };
const CLOSED_WHY = (g, kind) => (g.why === "below" ? "chỉ số dưới EMA21" : `vĩ mô ${g.n}/2${kind === "vn" && g.n === 1 ? " — VN cần đủ 2/2" : ""}`);

function GateTag({ open }) {
  const id = open === true ? "open" : open === false ? "closed" : "unknown";
  return <span className={`gate-tag gate-tag-${id}`}>{open === true ? "Mở" : open === false ? "Đóng" : "Chưa rõ"}</span>;
}

function GateBlock({ st, regime, groups, onOpenTrade }) {
  const kind = st.macroKind;
  const judged = st.gate.open.count + st.gate.closed.count;
  const rows = st.gateRows.filter((x) => (kind ? x.id !== "an" || x.count : x.id === "a2" || x.id === "below"));
  const rowLabel = (x) => (x.id === "below" ? "Dưới EMA21" : !kind ? "Trên EMA21" : x.n === null ? "Trên EMA21 · chưa ghi vĩ mô" : `Trên EMA21 · vĩ mô ${x.n}/2`);
  const tiers = st.tiers.filter((x) => typeof x.id === "number" || x.count);
  const tierTotal = st.tiers.reduce((n, x) => n + x.count, 0);
  const weekKnown = (x) => x.weekIn + x.weekOver + x.weekUnder;
  const anyWeek = st.tiers.some((x) => weekKnown(x));
  const closedList = [...st.closedTrades].sort((a, b) => (dateKey(b.t) || "").localeCompare(dateKey(a.t) || ""));
  const card = (tone, icon, title, s, foot) => {
    const g = groupOf(groups, tone);
    return (
      <div className={`regime-group-card ${s.count ? "" : "regime-group-card-empty"}`} style={toneVars(g)}>
        <div className="regime-group-card-head"><i>{icon}</i>{title}<small>{s.count} lệnh</small></div>
        <div className={`regime-group-card-wr mono ${statTone(s)}`}>{fmtR(s.avgR)}{s.rCount ? <small> mỗi lệnh</small> : null}</div>
        <div className="regime-group-card-foot mono">
          <span>Thắng {fmtPct(s.winRate)}</span>
          <span>Tổng <b className={statTone(s)}>{s.rCount ? fmtR(s.totalR) : "—"}</b></span>
        </div>
        {foot ? <div className="gate-card-note">{foot}</div> : null}
      </div>
    );
  };

  return (
    <>
      <div className="regime-group-cards gate-cards">
        {card("good", "▲", "Vào khi trên EMA21", st.side.above, "được xét vào lệnh nếu vĩ mô đủ")}
        {card("bad", "▼", "Vào khi dưới EMA21", st.side.below, "theo luật cổng là đứng ngoài")}
        <div className={`regime-group-card gate-card-rule ${judged ? "" : "regime-group-card-empty"}`}>
          <div className="regime-group-card-head">Kỷ luật cổng<small>{judged} lệnh xét được</small></div>
          <div className="regime-group-card-wr mono">{judged ? <>{st.gate.open.count}/{judged}<small> lệnh vào lúc cổng mở</small></> : "—"}</div>
          <div className="regime-group-card-foot mono">
            <span>Cổng mở <b className={statTone(st.gate.open)}>{fmtR(st.gate.open.avgR)}</b></span>
            <span>Cổng đóng <b className={statTone(st.gate.closed)}>{fmtR(st.gate.closed.avgR)}</b></span>
          </div>
          <div className="gate-card-note">
            {st.gate.unknown.count ? `${st.gate.unknown.count} lệnh trên EMA21 chưa ghi vĩ mô nên chưa xét được` : "R mỗi lệnh của hai bên"}
          </div>
        </div>
      </div>

      <h3 className="block-title" style={{ marginTop: 22 }}>Cổng mở hay đóng lúc vào lệnh</h3>
      <p className="field-hint" style={{ marginTop: 4, marginBottom: 10 }}>
        Cổng mở = {regime.name} trên EMA21{kind ? <> và vĩ mô {kind === "vn" ? "đủ 2/2" : "từ 1/2"} ({MACRO_KINDS[kind].items.map((x) => `${x.label} ${x.want}`).join(" · ")})</> : null}. Cổng đóng thì đứng ngoài.
        {" "}{FEW_NOTE}{st.noSide ? ` ${st.noSide} lệnh tick trạng thái cũ không nói rõ trên hay dưới EMA21 nên không xếp được (đặt ở Cài đặt, ô "So với EMA21").` : ""}
      </p>
      <div className="table-wrap">
        <table className="table regime-stats gate-table">
          <thead><tr><th>Lúc vào lệnh · cổng</th><StatHead /></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.id} className={x.count ? "" : "regime-row-dim"}>
                <td><span className="regime-state-cell gate-row-cell"><span className="regime-dot" style={toneVars(groupOf(groups, x.side === "below" ? "bad" : "good"))} /><span>{rowLabel(x)}</span><GateTag open={x.open} /></span></td>
                <StatCells s={x} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {closedList.length ? (
        <details className="regime-missing gate-closed-list">
          <summary>{closedList.length} lệnh vào lúc cổng đóng</summary>
          <div className="mc-worst">
            {closedList.slice(0, 40).map(({ t, gate }) => (
              <button type="button" key={t.id} className="mc-worst-row" onClick={() => onOpenTrade && onOpenTrade(t)}>
                <span className="mono mc-worst-date">{t.entryDate || "—"}</span>
                <b className="mc-worst-sym">{t.symbol || "—"}</b>
                <span className="mono">{t.riskPercent ? `${t.riskPercent}%` : "—"}</span>
                <span className="mc-worst-note">{CLOSED_WHY(gate, kind)}</span>
              </button>
            ))}
          </div>
        </details>
      ) : null}

      <h3 className="block-title" style={{ marginTop: 22 }}>Theo mốc vốn đã đi</h3>
      <p className="field-hint" style={{ marginTop: 4, marginBottom: 10 }}>
        Lệnh vào lúc cổng không đóng, chia theo mức rủi ro đã đi. Cổng mở thì đi theo mốc tuần ở Phân bổ vốn: bắt đầu 0,6%, tuần lãi lên một mốc, tuần lỗ xuống một mốc.
        {st.tierUnknownMacro ? ` Gồm ${st.tierUnknownMacro} lệnh cũ trên EMA21 chưa ghi vĩ mô.` : ""}
        {anyWeek ? " Cột cuối: lệnh đi đúng mốc của tuần đó." : ""}
      </p>
      {tierTotal === 0 ? <p className="field-hint">Chưa có lệnh nào vào lúc cổng không đóng.</p> : (
        <div className="table-wrap">
          <table className="table regime-stats gate-table">
            <thead><tr><th>Mốc vốn</th><StatHead />{anyWeek ? <th>Đúng mốc tuần</th> : null}</tr></thead>
            <tbody>
              {tiers.map((x) => (
                <tr key={x.id} className={x.count ? "" : "regime-row-dim"}>
                  <td><b className="mono">{TIER_LABEL[x.id][0]}</b>{TIER_LABEL[x.id][1] ? <span className="gate-tier-name"> · {TIER_LABEL[x.id][1]}</span> : null}</td>
                  <StatCells s={x} />
                  {anyWeek ? (
                    <td className="mono">{weekKnown(x) ? <>{x.weekIn}/{weekKnown(x)}{x.weekOver ? <span className="text-loss"> · {x.weekOver} vượt</span> : null}</> : "—"}</td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// Bảng tổng hợp "Cách đi vốn" (24/12/2026): cả luật trên một khung — bước 1 cổng mở hay đóng, bước 2 mốc tuần, và
// tiền của từng mốc theo vốn đang chia ở Phân bổ vốn. Dòng đang đúng lúc này (theo sổ máy tính) được tô.
const TIER_NAMES = { 0.6: "thử nước", 1.2: "duy trì", 1.8: "thị trường tốt" };
const GUIDE_FOLD_KEY = "tj:capGuideFold";
function CapitalGuide({ regime, gateLog, capitalPlan, resources }) {
  const kind = regimeMacro(regime);
  const [fold, setFold] = useState(() => { try { return localStorage.getItem(GUIDE_FOLD_KEY) === "1"; } catch { return false; } });
  const toggle = (e) => { const v = !e.currentTarget.open; setFold(v); try { localStorage.setItem(GUIDE_FOLD_KEY, v ? "1" : "0"); } catch { /* không lưu được thì thôi */ } };
  const now = useMemo(() => gateNow(gateLog, regime), [gateLog, regime]);
  const markets = useMemo(() => {
    if (!capitalPlan) return [];
    const seen = new Set();
    const out = [];
    (regime.accountIds || []).forEach((id) => {
      const a = (resources.accounts || []).find((x) => x.id === id);
      const o = a ? riskTierOptions(capitalPlan, a.name, todayStr(), resources.accounts) : null;
      if (!o || seen.has(o.market.id)) return;
      seen.add(o.market.id);
      out.push(o);
    });
    return out;
  }, [capitalPlan, regime, resources.accounts]);
  if (!kind) return null;
  const items = MACRO_KINDS[kind].items;
  const pct = (v) => `${String(v).replace(".", ",")}%`;
  const ddmm = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const weekOf = (o) => (o.picked && o.picked.from && GATE_TIERS.includes(o.picked.pct) ? o.picked.pct : null);
  const gateRows = [
    { id: "below", side: "Dưới EMA21", macro: "không cần xét", open: false, act: "Đứng ngoài" },
    { id: "a0", side: "Trên EMA21", macro: "0/2", open: false, act: "Đứng ngoài" },
    { id: "a1", side: "Trên EMA21", macro: "1/2", open: macroGate(kind, 1), act: macroGate(kind, 1) ? "Cổng mở → đi theo mốc tuần" : "Đứng ngoài — cần đủ 2/2" },
    { id: "a2", side: "Trên EMA21", macro: "2/2", open: true, act: "Cổng mở → đi theo mốc tuần" },
  ];
  const weekRows = [
    ["Cổng vừa mở lại, hoặc cả tuần không có lệnh nào", `Về ${pct(GATE_TIERS[0])} — thử nước lại`],
    ["Tuần lãi (cộng R các lệnh đóng trong tuần lớn hơn 0)", `Lên 1 mốc, cao nhất ${pct(GATE_TIERS[GATE_TIERS.length - 1])}`],
    ["Tuần lỗ", `Xuống 1 mốc, thấp nhất ${pct(GATE_TIERS[0])}`],
    ["Tuần hoà, hoặc chưa đóng lệnh nào", "Giữ mốc"],
    ["Sụt vốn chạm mức cảnh báo", "Tuần lãi cũng chưa lên mốc"],
    ["Sụt vốn chạm mức giảm hẳn", `Về ${pct(GATE_TIERS[0])}`],
  ];
  const nowText = now
    ? `${regime.name} ${now.side === "above" ? "trên" : "dưới"} EMA21${typeof now.gap === "number" ? ` (cách ${now.gap > 0 ? "+" : ""}${String(now.gap).replace(".", ",")}%)` : ""} · vĩ mô ${now.n}/2: ${items.map((x) => `${x.label} ${now.m[x.id] ? "✔" : "✘"}`).join(" · ")}`
    : "";
  const weekText = markets.map((o) => (weekOf(o) ? `${o.market.name} ${pct(weekOf(o))}` : "")).filter(Boolean).join(" · ");
  return (
    <details className="cap-guide" open={!fold} onToggle={toggle}>
      <summary>
        <Scale size={14} /> <b>Cách đi vốn · {regime.name}</b>
        {now ? <span className={`cap-guide-pill ${now.open ? "cap-guide-open" : "cap-guide-closed"}`}>{now.open ? `Lúc này: cổng mở${weekText ? ` — mốc tuần ${weekText}` : ""}` : "Lúc này: đứng ngoài"}</span> : null}
      </summary>
      <p className="field-hint cap-guide-now">
        {now ? <>Theo giá đóng cửa phiên {ddmm(now.d)}: {nowText}.</> : "Chưa có số của phiên gần nhất (máy cập nhật mỗi giờ) nên chưa tô được dòng đang đúng."}
        {" "}Luật này cho lệnh Buy.
      </p>
      <div className="cap-guide-grid">
        <div>
          <h4>Bước 1 — Cổng mở hay đóng</h4>
          <div className="table-wrap">
            <table className="table cap-guide-table">
              <thead><tr><th>{regime.name}</th><th>Vĩ mô</th><th>Làm gì</th></tr></thead>
              <tbody>
                {gateRows.map((r) => (
                  <tr key={r.id} className={now && now.row === r.id ? "cap-guide-row-now" : ""}>
                    <td>{r.side}</td>
                    <td className={/\d/.test(r.macro) ? "mono" : "text-dim"}>{r.macro}</td>
                    <td className={r.open ? "text-win" : "text-dim"}>{r.act}{now && now.row === r.id ? <span className="cap-guide-tag">lúc này</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="field-hint">Vĩ mô 2 món: {items.map((x) => `${x.label} ${x.want}`).join(" · ")}. Trên / dưới EMA21 có đệm 0,5%: đang trên thì phải đóng cửa thấp hơn EMA21 quá 0,5% mới tính là dưới, và ngược lại. Cổng đóng giữa tuần thì thôi vào lệnh mới ngay, không chờ hết tuần.</p>
        </div>
        <div>
          <h4>Bước 2 — Cổng mở thì đi mốc nào</h4>
          <div className="table-wrap">
            <table className="table cap-guide-table">
              <thead><tr><th>Tuần vừa rồi</th><th>Tuần này</th></tr></thead>
              <tbody>{weekRows.map(([a, b]) => <tr key={a}><td>{a}</td><td>{b}</td></tr>)}</tbody>
            </table>
          </div>
          <p className="field-hint">Mỗi tuần chỉ lên hoặc xuống một mốc. Mốc tuần chọn ở trang Phân bổ vốn, web gợi ý sẵn vào cuối tuần.</p>
        </div>
      </div>
      <h4>Ba mốc vốn — mỗi lệnh mất tối đa bao nhiêu</h4>
      <div className="table-wrap">
        <table className="table cap-guide-table cap-guide-tiers">
          <thead>
            <tr><th>Mảng vốn</th>{GATE_TIERS.map((v) => <th key={v}>{pct(v)} <small>{TIER_NAMES[v]}</small></th>)}</tr>
          </thead>
          <tbody>
            {markets.length ? markets.map((o) => (
              <tr key={o.market.id}>
                <td>{o.market.name || "(chưa đặt tên)"}</td>
                {GATE_TIERS.map((v) => (
                  <td key={v} className={`mono ${weekOf(o) === v ? "cap-guide-cell-now" : ""}`}>
                    {fmtMoney(tierMoney(o.market, v), o.currency)}{weekOf(o) === v ? <span className="cap-guide-tag">tuần này</span> : null}
                  </td>
                ))}
              </tr>
            )) : (
              <tr><td className="text-dim">Chưa gắn tài khoản nào của chỉ số này với một mảng ở Phân bổ vốn</td>{GATE_TIERS.map((v) => <td key={v} className="mono text-dim">—</td>)}</tr>
            )}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function MarketRegimePage({ trades: realTrades, resources, capitalPlan, gateLog, onResourcesChange, onOpenTrade: openReal }) {
  const regimes = useMemo(() => marketRegimesOf(resources), [resources]);
  // Dữ liệu mẫu chỉ sống trong state của trang này — không lưu, rời trang / tải lại là mất.
  // Lệnh mẫu không mở được: mở ra là có nút Sửa, lưu lại là lọt lệnh giả vào dữ liệu thật.
  const [demo, setDemo] = useState(false);
  const demoTrades = useMemo(() => (demo ? buildDemoTrades(regimes) : null), [demo, regimes]);
  const trades = demo ? demoTrades : realTrades;
  const onOpenTrade = demo ? undefined : openReal;
  const [tab, setTab] = useNavTab("marketRegimeTab", regimes[0] ? regimes[0].id : "settings");
  const [direction, setDirection] = useState("");
  const [scope, setScope] = useState("");
  const [range, setRange] = useState("");
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const asset = useAssetFilter(trades, resources);
  const regime = regimes.find((r) => r.id === tab) || null;
  useEffect(() => { if (tab !== "settings" && tab !== "fx" && !regime) setTab(regimes[0] ? regimes[0].id : "settings"); }, [tab, regime, regimes]);

  const inScope = useMemo(() => expandAccountFilter(scope, resources.accounts), [resources.accounts, scope]);
  const scoped = useMemo(
    () => trades.filter((t) => asset.match(t) && (!inScope || inScope.has(t.account)) && inRange(dateKey(t) || t.entryDate, range, rangeFrom, rangeTo)),
    [trades, asset.match, inScope, range, rangeFrom, rangeTo]
  );
  // Mốc vốn của tuần lệnh vào (Phân bổ vốn) — chỉ tính khi tuần đó hoặc tuần trước đã có lần chọn mốc.
  const weekPct = useMemo(() => {
    if (demo) return (t) => t.demoWeek || null;
    if (!capitalPlan) return null;
    return (t) => {
      const o = riskTierOptions(capitalPlan, t.account, t.entryDate, resources.accounts, t.symbol, t.assetGroup);
      // Mốc đã gỡ khỏi danh sách (VD 0,3% cũ) thì không lấy làm chuẩn để so.
      return o && o.picked && o.picked.from && o.tiers.some((x) => x.isPicked) ? o.picked.pct : null;
    };
  }, [demo, capitalPlan, resources.accounts]);
  const st = useMemo(() => (regime ? regimeStats(scoped, regime, resources, { direction, weekPct }) : null), [scoped, regime, resources, direction, weekPct]);
  const groups = useMemo(() => regimeGroupsOf(resources), [resources]);
  const saveRegimes = (next) => onResourcesChange({ ...resources, marketRegimes: next });
  const saveGroups = (next) => onResourcesChange({ ...resources, regimeGroups: next });
  const linkedNames = (r) => (r.accountIds || []).map((id) => (resources.accounts.find((a) => a.id === id) || {}).name).filter(Boolean);

  const tabs = (
    <div className="subtabs">
      {regimes.map((r) => (
        <button key={r.id} type="button" className={`subtab ${tab === r.id ? "subtab-active" : ""}`} onClick={() => setTab(r.id)}>{r.name || "(chưa đặt tên)"}</button>
      ))}
      <button type="button" className={`subtab ${tab === "fx" ? "subtab-active" : ""}`} onClick={() => setTab("fx")}>Cặp tiền FX</button>
      <button type="button" className={`subtab ${tab === "settings" ? "subtab-active" : ""}`} onClick={() => setTab("settings")}><Settings2 size={13} /> Cài đặt</button>
      <button type="button" className={`btn btn-ghost btn-xs demo-toggle ${demo ? "demo-toggle-on" : ""}`} onClick={() => setDemo((v) => !v)}
        title="Sinh tạm vài trăm lệnh giả trong trình duyệt để xem bảng thống kê — không lưu, không đụng dữ liệu thật">
        <FlaskConical size={13} /> {demo ? "Tắt dữ liệu mẫu" : "Xem thử với dữ liệu mẫu"}
      </button>
    </div>
  );
  const demoBanner = demo ? (
    <div className="demo-banner">
      <FlaskConical size={14} />
      <span><b>Đang xem dữ liệu mẫu</b> — số liệu giả, sinh tạm trong trình duyệt, không lưu vào nhật ký. Bấm "Tắt dữ liệu mẫu" hoặc rời trang là về dữ liệu thật.</span>
    </div>
  ) : null;
  const filters = (
    <>
      <DashboardFilters asset={asset} multi resources={resources} account={scope} onAccount={setScope} range={range} onRange={setRange} rangeFrom={rangeFrom} rangeTo={rangeTo} onRangeFrom={setRangeFrom} onRangeTo={setRangeTo} />
      <div className="mc-controls">
        <div className="seg">
          {[["", "Buy + Sell"], ["buy", "Chỉ Buy"], ["sell", "Chỉ Sell"]].map(([id, label]) => (
            <button key={id} type="button" className={`seg-btn ${direction === id ? "seg-active" : ""}`} onClick={() => setDirection(id)}>{label}</button>
          ))}
        </div>
        {regime ? (
          <span className="field-hint">
            {linkedNames(regime).length ? `Tài khoản: ${linkedNames(regime).join(", ")}` : "Chưa gắn tài khoản nào — chỉ tính lệnh tự chọn chỉ số này."}
            {direction !== "buy" ? " · Luật cổng là cho lệnh Buy — lệnh Sell nên xem riêng." : ""}
          </span>
        ) : null}
      </div>
    </>
  );

  if (tab === "fx") {
    return (
      <div>
        {tabs}
        {demoBanner}
        {filters}
        <FxStatsPanel trades={scoped} resources={resources} direction={direction} onOpenTrade={onOpenTrade} />
      </div>
    );
  }

  if (tab === "settings" || !regime) {
    return (
      <div>
        {tabs}
        <RegimeSettings regimes={regimes} groups={groups} accounts={resources.accounts} onChange={saveRegimes} onGroupsChange={saveGroups} />
      </div>
    );
  }

  const recorded = st.recorded;
  const [best, second] = st.states.filter((s) => s.rCount >= REGIME_MIN_CELL).sort((a, b) => b.avgR - a.avgR);
  const oldStates = activeStates(regime).length;

  return (
    <div>
      {tabs}
      {demoBanner}
      <CapitalGuide regime={regime} gateLog={gateLog} capitalPlan={capitalPlan} resources={resources} />
      {filters}

      {recorded === 0 ? (
        <div className="empty-state">
          <Globe2 size={28} color="var(--text-dim)" />
          <p>Chưa có lệnh đã đóng nào ghi {regime.name} trên hay dưới EMA21. Mở form lệnh, ở mục 1 bấm Trên EMA21 / Dưới EMA21 rồi tick 2 món vĩ mô.</p>
          {st.missing.count ? <p className="field-hint">{st.missing.count} lệnh đã đóng thuộc {regime.name} chưa ghi.</p> : null}
        </div>
      ) : (
        <>
          <GateBlock st={st} regime={regime} groups={groups} onOpenTrade={onOpenTrade} />

          {st.oldCount ? (
            <details className="regime-missing regime-old">
              <summary>Bảng {oldStates} trạng thái cũ — {st.oldCount} lệnh ghi theo kiểu cũ (trước 24/12/2026), số giữ nguyên</summary>
              <p className="field-hint">Trước khi có luật cổng, mỗi lệnh tick một trong {oldStates} trạng thái và đi vốn theo khung của trạng thái đó. Các bảng dưới đây chỉ đếm những lệnh ấy; lệnh mới ghi bằng hai nút Trên / Dưới EMA21 nằm ở các bảng phía trên.</p>
              <SideHero label={`Khi ${regime.name} ${groups[0].label.toLowerCase()} so với các lúc khác`}
                a={{ name: `Lệnh vào lúc ${groups[0].label.toLowerCase()}`, s: st.good }} b={{ name: "Lệnh vào các lúc khác", s: st.rest }}>
                {second && best.avgR > 0 ? <> Trạng thái ăn tốt nhất (từ {REGIME_MIN_CELL} lệnh): <b>{best.label}</b> ({stateName(best, groups)}), {fmtR(best.avgR)} mỗi lệnh.</> : null}
              </SideHero>

              <div className="regime-group-cards">
                {st.tones.map((x) => {
                  const g = groupOf(groups, x.id);
                  return (
                    <div key={x.id} className={`regime-group-card ${x.count ? "" : "regime-group-card-empty"}`} style={toneVars(g)}>
                      <div className="regime-group-card-head"><i>{g.icon}</i>{g.label}<small>{x.count} lệnh</small></div>
                      <div className={`regime-group-card-wr mono ${statTone(x)}`}>{fmtR(x.avgR)}{x.rCount ? <small> mỗi lệnh</small> : null}</div>
                      <div className="regime-group-card-foot mono">
                        <span>Thắng {fmtPct(x.winRate)}</span>
                        <span>Tổng <b className={statTone(x)}>{x.rCount ? fmtR(x.totalR) : "—"}</b></span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <h3 className="block-title" style={{ marginTop: 22 }}>Theo trạng thái</h3>
              <p className="field-hint" style={{ marginTop: 4, marginBottom: 10 }}>{FEW_NOTE}</p>
              <div className="table-wrap">
                <table className="table regime-stats">
                  <thead><tr><th>Trạng thái</th><StatHead /></tr></thead>
                  <tbody>
                    {groups.map((g) => {
                      const rows = st.states.filter((s) => (s.tone || "neutral") === g.id);
                      if (!rows.length) return null;
                      return [
                        <tr key={`h-${g.id}`} className="regime-group-row" style={toneVars(g)}><td colSpan={5}><i>{g.icon}</i>{g.label}</td></tr>,
                        ...rows.map((s) => (
                          <tr key={s.id} className={s.count ? "" : "regime-row-dim"}>
                            <td className={s.note ? "regime-has-note" : ""} title={s.note || undefined}>
                              <span className="regime-state-cell"><span className="regime-dot" style={toneVars(groupOf(groups, s.tone || "neutral"))} /><span>{s.label}</span></span>
                            </td>
                            <StatCells s={s} />
                          </tr>
                        )),
                      ];
                    })}
                  </tbody>
                </table>
              </div>

              <MacroGrid st={st} regime={regime} />

              <RiskDiscipline st={st} groups={groups} onOpenTrade={onOpenTrade} />
            </details>
          ) : null}
        </>
      )}

      {st.missingTrades.length ? (
        <details className="regime-missing">
          <summary>{st.missingTrades.length} lệnh đã đóng chưa ghi {regime.name} trên hay dưới EMA21</summary>
          <p className="field-hint">Bấm vào lệnh để mở, rồi bấm Sửa và chọn ở mục 1. Mở chart chỉ số ngày vào lệnh là thấy lúc đó giá nằm trên hay dưới EMA21.</p>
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
