import { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { safeGet, safeSet } from "../lib/helpers.js";
import { vnTime } from "../../supabase/functions/_shared/alertRecheck.ts";
import { fetchVnBars, tickOf, VN_POS_KEY, VN_SL_KEY, vnOpenTrades, vnPosOf, vnSlRow } from "../../supabase/functions/_shared/vnSl.ts";
import { vnRiskOf } from "../lib/dnseInbox.js";

// Cổ phiếu VN (DNSE) ở trang SL hiện tại: không có EA / API sàn, nên bạn ghi giá vào + SL hiện tại cho từng lệnh đang mở
// (lệnh lấy từ nhật ký: tài khoản tiền VND, chưa có ngày thoát). Trang tự tính mức SL theo luật EA khung D (nến VNDirect),
// máy chủ nhắc Telegram 15:05 các ngày T2–T6 (supabase/functions/_shared/vnSl.ts). Bấm "Đã dời" = SL hiện tại thành mức mới.
// Lệnh tự vào từ email DNSE có sẵn giá khớp + khối lượng: ghi SL ban đầu là app tính rủi ro (đồng, %) và điền vào lệnh.

const ICON = { move: "📐", wait: "⏳", keep: "⏸", skip: "🆕", few: "…", nobars: "•", nosl: "🚨", noentry: "🚨" };
const px = (v) => (v > 0 ? String(Number(Number(v).toFixed(3))).replace(".", ",") : "—");
const parsePx = (s) => { const v = Number(String(s || "").replace(/\s/g, "").replace(",", ".")); return Number.isFinite(v) && v > 0 ? v : 0; };
const barCache = new Map(); // mã → { at, bars } — đỡ gọi VNDirect lại mỗi lần gõ

function PxInput({ value, onCommit, placeholder }) {
  const [v, setV] = useState(value > 0 ? px(value) : "");
  useEffect(() => { setV(value > 0 ? px(value) : ""); }, [value]);
  const commit = () => { const n = parsePx(v); if (n !== (value || 0)) onCommit(n); };
  return (
    <input className="input mono vnsl-in" inputMode="decimal" value={v} placeholder={placeholder}
      onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
  );
}

export function VnSlSection({ trades, resources, now, capitalPlan, ledger, onPatchTrade }) {
  const open = useMemo(() => vnOpenTrades(trades || [], (resources && resources.accounts) || []), [trades, resources]);
  const [pos, setPos] = useState(null);
  const [server, setServer] = useState(null);
  const [bars, setBars] = useState({});
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    Promise.all([safeGet(VN_POS_KEY, {}), safeGet(VN_SL_KEY, null)]).then(([p, s]) => { if (live) { setPos(p || {}); setServer(s); } });
    return () => { live = false; };
  }, []);
  const syms = useMemo(() => [...new Set(open.map((t) => String(t.symbol).toUpperCase().trim()))].sort(), [open]);
  const load = async (force = false) => {
    setLoading(true); setErr("");
    const out = {}, bad = [];
    for (const s of syms) {
      const c = barCache.get(s);
      if (!force && c && Date.now() - c.at < 10 * 60 * 1000) { out[s] = c.bars; continue; }
      try { const b = await fetchVnBars(s, Date.now(), true); barCache.set(s, { at: Date.now(), bars: b }); out[s] = b; } catch (e) { bad.push(s); out[s] = []; }
    }
    setBars(out); setLoading(false);
    if (bad.length) setErr(`Không lấy được nến: ${bad.join(", ")}`);
  };
  useEffect(() => { if (syms.length) load(); }, [syms.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open.length && !(server && server.rows && server.rows.length)) return null;

  const save = (id, patch) => {
    const next = { ...(pos || {}) };
    next[id] = { ...(next[id] || {}), ...patch };
    // dọn lệnh đã đóng
    const ids = new Set(open.map((t) => String(t.id)));
    Object.keys(next).forEach((k) => { if (!ids.has(k)) delete next[k]; });
    setPos(next);
    safeSet(VN_POS_KEY, next);
  };
  const ctx = { capitalPlan, ledger, accounts: (resources && resources.accounts) || [], trades };
  const rows = open.map((t) => {
    const p = vnPosOf(t, (pos || {})[String(t.id)]);
    const row = vnSlRow(
      { id: String(t.id), symbol: String(t.symbol).toUpperCase().trim(), account: String(t.account || ""), date: String(t.entryDate || "") },
      p, bars[String(t.symbol).toUpperCase().trim()] || [],
    );
    return { ...row, qty: p.qty, auto: p.auto, trade: t };
  }).sort((a, b) => a.symbol.localeCompare(b.symbol));
  // Ghi SL ban đầu (ô SL, không phải nút "Đã dời") → rủi ro = (giá vào − SL) × khối lượng vào lệnh. Lệnh đã có
  // rủi ro ghi tay thì để nguyên; riskFromSl = SL ban đầu đã dùng để tính — sửa đúng SL đó (gõ nhầm) thì tính
  // lại, còn SL đã dời lên rồi sửa thì không đụng rủi ro ban đầu.
  const commitSl = (r, v) => {
    save(r.id, { sl: v });
    const t = r.trade;
    if (!onPatchTrade || !t || !(r.qty > 0)) return;
    if (String(t.riskAmount ?? "").trim() && !(Number(t.riskFromSl) > 0 && Number(t.riskFromSl) === Number(r.sl))) return;
    const k = vnRiskOf(t, r.entry, v, r.qty, ctx);
    if (!k) return;
    onPatchTrade(t.id, { riskAmount: String(k.amount), riskPercent: k.pct === null ? t.riskPercent : String(Number(k.pct.toFixed(2))), riskFromSl: v });
  };
  const nosl = rows.filter((r) => r.st === "nosl" || r.st === "noentry").length;
  const move = rows.filter((r) => r.st === "move").length;
  const at = server && server.at ? server.at * 1000 : 0;
  return (
    <section className="easl-tt">
      <h3 className="easl-tt-title">Cổ phiếu VN · DNSE <small>dời SL tay · lệnh điều kiện trên EntradeX</small></h3>
      <div className={`easl-acc ${nosl ? "easl-alarm" : ""}`}>
        <div className="easl-head">
          <b>{open.length} lệnh đang mở</b>
          <span className="easl-meta">khung D · luật EA · đệm 2 bước giá{nosl ? ` · 🚨 ${nosl} lệnh chưa ghi SL` : ""}{move ? ` · 📐 ${move} cần dời` : ""}</span>
          <span className="easl-next field-hint" title="Máy chủ tính lại và nhắn Telegram mỗi ngày giao dịch lúc 15:05 (sau giờ đóng cửa). Bảng dưới đây trang tự tính ngay khi bạn sửa giá vào / SL.">
            bot nhắc 15:05 T2–T6{at ? ` · lần cuối ${vnTime(at, now)}` : ""}
          </span>
          <button type="button" className="row-btn" title="Lấy lại nến" onClick={() => load(true)} disabled={loading}><RefreshCw size={13} className={loading ? "spin" : ""} /></button>
        </div>
        {err ? <p className="field-hint" style={{ color: "var(--loss)", margin: "2px 0" }}>{err}</p> : null}
        {pos === null ? <p className="field-hint">Đang tải…</p> : (
          <div className="vnsl-rows">
            {rows.map((r) => {
              const warn = r.st === "move" || r.st === "nosl" || r.st === "noentry";
              const rk = r.qty > 0 && r.sl > 0 ? vnRiskOf(r.trade, r.entry, r.sl, r.qty, ctx) : null;
              const risk = r.qty > 0
                ? `${r.qty.toLocaleString("vi-VN")} CP${r.auto ? " · giá vào từ sàn" : ""}${rk ? ` · rủi ro ${rk.amount.toLocaleString("vi-VN")}đ${rk.pct !== null ? ` = ${String(Number(rk.pct.toFixed(2))).replace(".", ",")}%` : ""}` : r.sl > 0 && r.sl >= r.entry ? " · SL đã qua giá vào" : ""}`
                : "";
              const what = r.st === "move" ? <>cần dời <b className="mono">{px(r.sl)} → {px(r.newSl)}</b> <small>({r.note})</small></>
                : r.st === "nosl" || r.st === "noentry" ? <b className="text-loss">🚨 {r.note}</b>
                  : r.st === "wait" ? r.note
                    : r.st === "keep" ? `giữ — ${r.note}`
                      : r.st === "skip" ? "mới mua — bỏ qua nến đầu (như EA)"
                        : r.st === "few" ? "chưa đủ nến được tính" : r.note || (loading ? "đang lấy nến…" : "chưa tính");
              return (
                <div key={r.id} className={`vnsl-row ${warn ? "easl-row-warn" : ""}`} title={`${r.account} · mua ${r.date}${r.price ? ` · giá ${px(r.price)}` : ""}${r.bar ? ` · tới nến ${r.bar}` : ""} · bước giá ${px(tickOf(r.price || r.entry || 1))}`}>
                  <span className="easl-icon">{ICON[r.st] || "•"}</span>
                  <span className="vnsl-sym"><b>{r.symbol}</b><small>{r.date ? r.date.slice(8, 10) + "/" + r.date.slice(5, 7) : ""}</small></span>
                  <label className="vnsl-f"><small>Giá vào</small><PxInput value={r.entry} placeholder="13,45" onCommit={(v) => save(r.id, { entry: v })} /></label>
                  <label className="vnsl-f"><small>SL</small><PxInput value={r.sl} placeholder="12,80" onCommit={(v) => commitSl(r, v)} /></label>
                  <span className="vnsl-what">{what}{risk ? <small className="vnsl-risk">{risk}</small> : null}</span>
                  {r.st === "move" || (r.st === "nosl" && r.newSl > 0) ? (
                    <button type="button" className="btn btn-ghost vnsl-done" onClick={() => save(r.id, { sl: r.newSl })}
                      title="Đã đặt / sửa lệnh điều kiện trên EntradeX theo mức này — ghi làm SL hiện tại">✅ Đã dời {px(r.newSl)}</button>
                  ) : <span />}
                </div>
              );
            })}
          </div>
        )}
        <p className="field-hint" style={{ margin: "6px 0 0" }}>Giá theo nghìn đồng như bảng điện (13,45 = 13.450đ). Lệnh lấy từ nhật ký: tài khoản tiền VND, chưa có ngày thoát.</p>
      </div>
    </section>
  );
}
