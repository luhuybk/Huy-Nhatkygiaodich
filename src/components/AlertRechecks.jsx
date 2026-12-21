import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Hourglass, Trash2, PlusCircle, RefreshCw, Eraser } from "lucide-react";
import { supabase } from "../supabaseClient.js";
import { safeGet, safeSet } from "../lib/helpers.js";
import { SymbolBox } from "./SymbolBox.jsx";
// Dùng đúng hàm của máy chủ (alert-relay / telegram-webhook) để giờ nến trên web khớp Telegram
import { recheckFor, RECHECK_DAYS, vnTime } from "../../supabase/functions/_shared/alertRecheck.ts";
import { hotList, hotMatches } from "../../supabase/functions/_shared/hotSymbols.ts";

// Danh sách cảnh báo nhắc lại của alert-relay (app_data.alertRepeats) — xem / thêm / xoá trên web.
// Ba nơi cùng ghi khoá này: alert-relay (tick mỗi phút), telegram-webhook (bấm nút, gõ n/ok) và trang
// này. Mỗi lần sửa đều đọc bản mới nhất trên máy chủ ngay trước khi ghi và tăng `rev` của bản ghi bị
// sửa — tick chỉ ghi đè bản ghi có rev chưa đổi, nên không đè mất thao tác trên web.

const KEY = "alertRepeats";
const LIVE_HOURS = 12; // khớp telegram-webhook: hết lượt nhắc trong 12 tiếng vẫn gõ n/ok được
const POLL_MS = 60 * 1000;
export const ALERT_TFS = ["H4", "H8", "D"];

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(16).padStart(2, "0")).join("");

export function alertBuckets(list, now = Date.now()) {
  const cutoff = now - LIVE_HOURS * 3600 * 1000;
  const waiting = [];
  const ringing = [];
  const unhandled = [];
  let doneToday = 0;
  (list || []).forEach((r) => {
    if (!r || !r.id) return;
    if (r.recheckAt) waiting.push(r);
    else if (!r.ackedAt && !r.doneAt) ringing.push(r);
    else if (!r.ackedAt && r.doneAt && Date.parse(r.doneAt) > cutoff) unhandled.push(r);
    else doneToday += 1;
  });
  // Xếp theo mã (chữ cái — cặp cùng đồng base đứng cạnh nhau), cùng mã thì theo khung H4 → H8 → D
  const byName = (a, b) => symbolKey(a).localeCompare(symbolKey(b)) || tfRank(a) - tfRank(b)
    || Date.parse(a.recheckAt || a.createdAt || 0) - Date.parse(b.recheckAt || b.createdAt || 0);
  waiting.sort(byName);
  ringing.sort(byName);
  unhandled.sort(byName);
  return { waiting, ringing, unhandled, doneToday };
}

// Mã trong tin: "📈 [H4] - EUR/AUD — …" → EURAUD; tin TradingView "OANDA:XAUUSD …" → XAUUSD
export function symbolKey(r) {
  const line = String((r && r.text) || "").split("\n").find((x) => x.trim()) || "";
  const body = line.replace(/^\s*📈\s*/u, "").replace(/^\s*\[[^\]]*\]\s*-?\s*/, "");
  const m = body.match(/[A-Z0-9][A-Z0-9._:\/!-]*/);
  const tok = m ? m[0] : body;
  return (tok.includes(":") ? tok.split(":").pop() : tok).replace(/[^A-Z0-9]/g, "") || body;
}
const TF_ORDER = ["H1", "H2", "H3", "H4", "H6", "H8", "H12", "D"];
const tfRank = (r) => { const i = TF_ORDER.indexOf((r && (r.tf || r.candleTf)) || "D"); return i < 0 ? 99 : i; };

// Một nhắc kiểm lại theo nến (thêm tay ở đây, hoặc tự thêm khi điền Mã tiềm năng — hotId = id mã đó)
export function recheckRecord({ name, tf, note, hotId }, t = Date.now()) {
  const rc = recheckFor(tf, t, name);
  const iso = (ms) => new Date(ms).toISOString();
  return {
    id: newId(), text: recheckText(name, tf, note), every: 2, times: 5, sent: 0, tf, rev: 0,
    nextAt: iso(rc.at), createdAt: iso(t), messageIds: [], ackedAt: iso(t),
    recheckAt: iso(rc.at), recheckClose: iso(rc.close), rechecks: 0, source: hotId ? "hot" : "web",
    ...(hotId ? { hotId } : {}),
  };
}
export const recheckText = (name, tf, note) => `📈 [${tf}] - ${name}${note ? ` — ${note}` : ""}`;
// Còn hiệu lực: đang chờ nến hoặc đang nhắc (chưa bấm ✅ / chưa hết lượt)
export const recheckPending = (r) => !!(r && (r.recheckAt || (!r.ackedAt && !r.doneAt)));

export function alertSummary(list) {
  if (!list) return "Đang tải…";
  const b = alertBuckets(list);
  const parts = [
    b.waiting.length ? `${b.waiting.length} chờ kiểm lại` : "",
    b.ringing.length ? `${b.ringing.length} đang nhắc` : "",
    b.unhandled.length ? `${b.unhandled.length} chưa xử lý` : "",
  ].filter(Boolean);
  return parts.join(" · ") || "Không có cảnh báo nào đang chờ";
}

// Hàng chờ chung cho mọi lần sửa danh sách từ trang này. Hai lần bấm liên tiếp (H4 rồi H8 của một
// mã) mà chạy song song thì cả hai cùng đọc một bản cũ, lần ghi sau đè mất lần trước — phải nối
// đuôi: lần sau chờ lần trước ghi xong rồi mới đọc.
let mutateQueue = Promise.resolve();

// Đọc danh sách + tự làm mới mỗi phút và khi quay lại tab. `mutate(fn)` = đọc mới → sửa → ghi.
export function useAlertRepeats(enabled) {
  const [list, setList] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const v = await safeGet(KEY, null);
    setList(Array.isArray(v) ? v : []);
  }, []);
  useEffect(() => {
    if (!enabled) return undefined;
    load();
    const t = setInterval(load, POLL_MS);
    const onVis = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [enabled, load]);
  const mutate = useCallback((fn) => {
    const run = async () => {
      setError("");
      const fresh = await safeGet(KEY, null);
      const base = Array.isArray(fresh) ? fresh : [];
      const next = fn(base);
      if (!(await safeSet(KEY, next))) { setError("Lưu thất bại — thử lại sau."); await load(); return false; }
      setList(next);
      return true;
    };
    // Lần trước có lỗi cũng không được làm kẹt hàng chờ.
    const p = mutateQueue.then(run, run);
    mutateQueue = p.catch(() => {});
    return p;
  }, [load]);
  return { list, load, mutate, error };
}

const titleOf = (r) => String(r.text || "").split("\n").find((x) => x.trim())?.replace(/^\s*📈\s*/u, "") || "(trống)";
// Trong khối theo khung đã có nhãn khung ở đầu khối → bỏ "[H4] - " ở đầu tên cho gọn
const shortTitle = (r) => {
  const t = titleOf(r);
  const tf = r.kind === "reentry" ? "" : r.tf;
  return tf ? t.replace(new RegExp(`^\\s*\\[${tf}\\]\\s*-?\\s*`), "") || t : t;
};

// Mỗi khung một khối riêng: H4 · H8 · D (khung khác xếp theo TF_ORDER), cảnh báo TradingView chưa gắn
// khung và nhắc dời SL tay (re-entry) đứng riêng ở cuối.
const STATES = [
  ["ringing", "🔔 Đang nhắc"],
  ["waiting", "⏳ Chờ kiểm lại"],
  ["unhandled", `Hết lượt nhắc, chưa xử lý (${LIVE_HOURS} giờ qua)`],
];
export function alertModules(b) {
  const map = new Map();
  STATES.forEach(([kind]) => (b[kind] || []).forEach((r) => {
    const key = r.kind === "reentry" ? "reentry" : (r.tf || "other");
    if (!map.has(key)) map.set(key, { key, ringing: [], waiting: [], unhandled: [] });
    map.get(key)[kind].push(r);
  }));
  const rank = (k) => (k === "reentry" ? 1000 : k === "other" ? 999 : (TF_ORDER.indexOf(k) + 1 || 500));
  return [...map.values()].sort((a, c) => rank(a.key) - rank(c.key));
}
const moduleLabel = (k) => (k === "reentry" ? "✋ Dời SL tay (re-entry)" : k === "other" ? "Cảnh báo TradingView" : `Khung ${k}`);

// Nút xoá phải bấm hai lần (không có Hoàn tác): lần đầu đổi chữ + tô đỏ, 3 giây không bấm tiếp thì thôi.
function ConfirmDelete({ className, title, label, iconSize = 12, onConfirm }) {
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    if (!ask) return undefined;
    const t = setTimeout(() => setAsk(false), 3000);
    return () => clearTimeout(t);
  }, [ask]);
  return (
    <button type="button" className={`${className}${ask ? " alert-del-ask" : ""}`} title={ask ? "Bấm lần nữa để xoá" : title}
      onClick={() => { if (ask) { setAsk(false); onConfirm(); } else setAsk(true); }}>
      <Trash2 size={iconSize} /> {ask ? "Bấm lần nữa" : label}
    </button>
  );
}

function AlertRow({ r, kind, hot, onNext, onRemove, now }) {
  const isHot = hotMatches(String(r.text || ""), hot).length > 0;
  let state = "";
  if (kind === "waiting" && r.kind === "reentry") {
    // Bấm 🔁 Nến re-entry ở tin khớp lệnh (mt5-journal): nhắc dời SL tay 1 lần lúc nến vào lệnh đóng
    state = `✋ Nhắc dời SL tay lúc ${vnTime(Date.parse(r.recheckAt), now)}`;
    if (r.recheckClose) state += ` · nến ${r.candleTf || ""} vào lệnh đóng ${vnTime(Date.parse(r.recheckClose), now)}`;
  } else if (kind === "waiting") {
    state = `⏳ Kiểm lại lúc ${vnTime(Date.parse(r.recheckAt), now)}`;
    if (r.recheckClose) state += ` · nến ${r.tf || "D"} đóng ${vnTime(Date.parse(r.recheckClose), now)}`;
    if (r.rechecks) state += ` · lần ${r.rechecks}`;
  } else if (kind === "ringing") {
    state = `🔔 Đang nhắc · đã gửi ${r.sent || 0}/${r.times || 5}`;
  } else {
    state = `Hết lượt nhắc lúc ${vnTime(Date.parse(r.doneAt), now)} — chưa bấm gì`;
  }
  const tooOld = Date.parse(r.createdAt || "") < now - RECHECK_DAYS * 24 * 3600 * 1000;
  return (
    <div className={`alert-row ${isHot ? "alert-row-hot" : ""}`}>
      <div className="alert-main">
        <div className="alert-title">{isHot ? "🔥 " : ""}{shortTitle(r)}</div>
        <div className="alert-state">
          {state}
          <span className="alert-age"> · báo {vnTime(Date.parse(r.createdAt || 0), now)}{r.source === "web" ? " (thêm từ web)" : ""}</span>
        </div>
      </div>
      <div className="alert-actions">
        {kind !== "waiting" && r.tf && !tooOld ? (
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => onNext(r)} title="Như gõ n trên Telegram: ngừng nhắc, gửi lại lúc nến kế tiếp đóng">
            <Hourglass size={12} /> Nến sau
          </button>
        ) : null}
        <ConfirmDelete className="btn btn-ghost btn-xs alert-del" label="Xoá" title="Xoá khỏi danh sách — không nhắc nữa" onConfirm={() => onRemove(r)} />
      </div>
    </div>
  );
}

// Chọn mã như ô Mã tiềm năng: bấm chip gợi ý (chia nhóm, hàng 🔥 Mã tiềm năng đứng đầu) hoặc gõ nhiều mã
// một lần — mỗi mã thành một nhắc kiểm lại riêng, cùng khung và ghi chú.
function AddAlertForm({ resources, hot, onAdd, onCancel }) {
  const [syms, setSyms] = useState([]);
  const [tf, setTf] = useState("H4");
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const suggestions = useMemo(() => {
    const out = [...(hot || []).map((h) => String(h.name || "").toUpperCase()), ...((resources && resources.symbols) || [])];
    return [...new Set(out.filter(Boolean))];
  }, [resources, hot]);
  const pinned = useMemo(() => ({ name: "🔥 Tiềm năng", list: [...new Set((hot || []).map((h) => String(h.name || "").toUpperCase()).filter(Boolean))] }), [hot]);
  const preview = useMemo(() => {
    const r = recheckFor(tf, Date.now(), syms[0]);
    return `nến ${tf} đóng ${vnTime(r.close)} → nhắc lúc ${vnTime(r.at)}`;
  }, [tf, syms]);
  const submit = async () => {
    if (!syms.length) { setErr("Chọn ít nhất một mã."); return; }
    setErr("");
    if (await onAdd({ names: syms, tf, note: note.trim() })) { setSyms([]); setNote(""); }
  };
  return (
    <div className="alert-add">
      <SymbolBox items={syms.map((name) => ({ name }))} suggestions={suggestions} autoFocus alwaysHints pinned={pinned}
        groupOf={resources && resources.symbolGroups} order={resources && resources.symbols}
        onAdd={(names) => setSyms((cur) => [...cur, ...names.filter((n) => !cur.includes(n))])}
        onRemove={(x) => setSyms((cur) => cur.filter((n) => n !== x.name))}
        placeholder="Bấm mã bên dưới hoặc gõ: EUR/USD XAUUSD" />
      <div className="alert-add-row" style={{ marginTop: 8 }}>
        <select className="input alert-add-tf" value={tf} onChange={(e) => setTf(e.target.value)}>
          {ALERT_TFS.map((x) => <option key={x} value={x}>Nến {x}</option>)}
        </select>
        <input className="input alert-add-note" value={note} placeholder="Ghi chú (tuỳ chọn) — VD chờ phá đỉnh"
          onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submit(); }} />
      </div>
      <p className="field-hint">{preview}. Tới giờ bot gửi tin kèm nút ✅ / ⏳ như cảnh báo TradingView — gõ ok / n để trả lời.</p>
      {err ? <p className="error-text">{err}</p> : null}
      <div className="form-actions" style={{ justifyContent: "flex-start", marginTop: 4 }}>
        <button type="button" className="btn btn-primary btn-xs" onClick={submit}>
          {syms.length > 1 ? `Thêm ${syms.length} mã` : "Thêm"}
        </button>
        <button type="button" className="btn btn-ghost btn-xs" onClick={onCancel}>Đóng</button>
      </div>
    </div>
  );
}

// Dọn tin trên Telegram qua alert-relay (?clean=alerts|all) — bot xoá, web chỉ ra lệnh.
function TelegramCleaner({ onClose }) {
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState(null);
  const run = async (mode) => {
    setBusy(mode); setResult(null);
    try {
      const { data, error } = await supabase.functions.invoke(`alert-relay?clean=${mode}`, { body: {} });
      if (error) {
        let msg = error.message;
        try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch (e) { /* không có nội dung */ }
        setResult({ ok: false, text: `Không dọn được: ${msg}` });
        return;
      }
      const parts = [mode === "all" ? "Đã dọn sạch nhóm cảnh báo." : `Đã dọn ${data.tried - data.failed} tin cảnh báo.`];
      if (data.kept) parts.push(`Giữ lại ${data.kept} tin của cảnh báo đang nhắc.`);
      if (data.failed) {
        parts.push(`${data.failed} tin không xoá được${data.reason ? ` (${data.reason})` : ""} — Telegram chỉ cho bot xoá tin trong 48 giờ; tin bạn tự gõ (n, ok) cần bot là quản trị viên nhóm có quyền xoá tin.`);
      }
      setResult({ ok: true, text: parts.join(" ") });
    } catch (e) {
      setResult({ ok: false, text: `Không dọn được: ${String((e && e.message) || e)}` });
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="alert-add">
      <p className="field-hint" style={{ marginTop: 0 }}>
        Bot xoá tin trong nhóm nhận cảnh báo. Tin mới nhất của cảnh báo <b>đang nhắc</b> luôn được giữ lại.
        Cảnh báo chờ kiểm lại không mất — tới giờ bot vẫn gửi tin mới.
      </p>
      <div className="form-actions" style={{ justifyContent: "flex-start", flexWrap: "wrap", marginTop: 4 }}>
        <button type="button" className="btn btn-ghost btn-xs" disabled={!!busy} onClick={() => run("alerts")}
          title="Chỉ các tin cảnh báo TradingView bot đã gửi (trong 24 giờ qua)">
          {busy === "alerts" ? "Đang dọn…" : "Chỉ tin cảnh báo"}
        </button>
        <button type="button" className="btn btn-ghost btn-xs alert-del" disabled={!!busy} onClick={() => run("all")}
          title="Mọi tin trong nhóm cảnh báo 48 giờ qua: cảnh báo, tin trả lời n/ok, các tin nhắc khác nếu chung nhóm">
          {busy === "all" ? "Đang dọn… (có thể mất nửa phút)" : "Dọn sạch cả nhóm (48 giờ)"}
        </button>
        <button type="button" className="btn btn-ghost btn-xs" disabled={!!busy} onClick={onClose}>Đóng</button>
      </div>
      <p className="field-hint">
        "Dọn sạch cả nhóm" xoá mọi tin bot xoá được trong nhóm cảnh báo — nếu nhóm này cũng nhận nhắc dời SL / kiểm tra setup
        thì các tin đó (và nút trên tin) cũng mất.
      </p>
      {result ? <p className={result.ok ? "field-hint alert-clean-ok" : "error-text"}>{result.text}</p> : null}
    </div>
  );
}

export function AlertRechecksBody({ data, resources, settings }) {
  const { list, load, mutate, error } = data;
  const [adding, setAdding] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [busy, setBusy] = useState(false);
  const now = Date.now();
  const hot = useMemo(() => hotList(settings), [settings]);
  const b = useMemo(() => alertBuckets(list || [], now), [list, now]);

  // Đếm số lần sửa còn đang chạy: bấm dồn hai lần thì chỉ hết "đang lưu" khi cả hai xong.
  const pending = useRef(0);
  const edit = async (fn) => {
    pending.current += 1; setBusy(true);
    try { return await mutate(fn); } finally { pending.current -= 1; if (!pending.current) setBusy(false); }
  };
  const remove = (r) => edit((all) => all.filter((x) => x.id !== r.id));
  const removeMany = (items) => { const ids = new Set(items.map((x) => x.id)); return edit((all) => all.filter((x) => !ids.has(x.id))); };
  const next = (r) => edit((all) => all.map((x) => {
    if (x.id !== r.id) return x;
    const t = Date.now();
    const rc = recheckFor(x.tf || "D", t, x.text);
    return {
      ...x, ackedAt: x.ackedAt || new Date(t).toISOString(),
      recheckAt: new Date(rc.at).toISOString(), recheckClose: new Date(rc.close).toISOString(),
      rechecks: (x.rechecks || 0) + 1, rev: (x.rev || 0) + 1,
    };
  }));
  const add = ({ names, tf, note }) => edit((all) => {
    const t = Date.now();
    return [...all, ...names.map((name) => recheckRecord({ name, tf, note }, t))];
  });

  if (!list) return <p className="field-hint" style={{ marginTop: 8 }}>Đang tải…</p>;
  const empty = !b.waiting.length && !b.ringing.length && !b.unhandled.length;
  const modules = alertModules(b);
  const moduleBox = (m) => {
    const total = m.ringing.length + m.waiting.length + m.unhandled.length;
    const counts = STATES.filter(([k]) => m[k].length).map(([k]) => `${m[k].length} ${k === "ringing" ? "đang nhắc" : k === "waiting" ? "chờ" : "chưa xử lý"}`);
    return (
      <div key={m.key} className={`alert-tf-box alert-tf-${m.key}${m.ringing.length ? " alert-tf-has-ring" : ""}`}>
        <div className="alert-tf-head">
          <span className="alert-tf-badge">{moduleLabel(m.key)}</span>
          <span className="alert-tf-count">{total} mã · {counts.join(" · ")}</span>
        </div>
        {STATES.map(([kind, title]) => (m[kind].length ? (
          <div key={kind} className="alert-group">
            <div className="alert-group-title">
              {title} <span>({m[kind].length})</span>
              {kind === "unhandled" && m[kind].length > 1 ? (
                <ConfirmDelete className="alert-clear-all" iconSize={11} label="Xoá hết" title="Xoá cả nhóm này khỏi danh sách" onConfirm={() => removeMany(m[kind])} />
              ) : null}
            </div>
            {m[kind].map((r) => <AlertRow key={r.id} r={r} kind={kind} hot={hot} now={now} onNext={next} onRemove={remove} />)}
          </div>
        ) : null))}
      </div>
    );
  };

  return (
    <div className={busy ? "alert-busy" : ""}>
      <p className="field-hint" style={{ marginTop: 8 }}>
        Cảnh báo TradingView bấm ⏳ / gõ <b>n</b> trên Telegram sẽ nằm ở đây cho tới lúc nến kế tiếp đóng. Xoá = không nhắc nữa;
        thêm tay khi muốn bot nhắc kiểm lại một mã mà không có cảnh báo TradingView.
      </p>
      {empty ? <p className="field-hint alert-empty">Không có cảnh báo nào đang chờ.</p> : null}
      {modules.length ? <div className="alert-tf-grid">{modules.map(moduleBox)}</div> : null}
      {error ? <p className="error-text">{error}</p> : null}
      {adding ? <AddAlertForm resources={resources} hot={hot} onAdd={add} onCancel={() => setAdding(false)} /> : null}
      {cleaning ? <TelegramCleaner onClose={() => setCleaning(false)} /> : null}
      {adding || cleaning ? null : (
        <div className="form-actions" style={{ justifyContent: "flex-start", flexWrap: "wrap", marginTop: 8 }}>
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => setAdding(true)}><PlusCircle size={12} /> Thêm nhắc kiểm lại</button>
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => setCleaning(true)} title="Xoá bớt tin trên Telegram cho đỡ rối">
            <Eraser size={12} /> Dọn tin Telegram
          </button>
          <button type="button" className="btn btn-ghost btn-xs" onClick={load} title="Tải lại từ máy chủ"><RefreshCw size={12} /> Làm mới</button>
          {b.doneToday ? <span className="field-hint">{b.doneToday} cảnh báo đã xong trong 24 giờ qua</span> : null}
        </div>
      )}
    </div>
  );
}
