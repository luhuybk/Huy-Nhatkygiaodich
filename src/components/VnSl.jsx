import { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { safeGet, safeSet } from "../lib/helpers.js";
import { vnTime } from "../../supabase/functions/_shared/alertRecheck.ts";
import { fetchVnBars, fetchVnFloor, vnd, VN_DNSE_KEY, VN_POS_KEY, VN_SL_KEY, vnDnseReport, vnOpenTrades, vnPosOf, vnSlRow } from "../../supabase/functions/_shared/vnSl.ts";
import { vnRiskOf } from "../lib/dnseInbox.js";

// Cổ phiếu VN (DNSE) ở trang SL hiện tại: không có EA / API sàn, nên bạn ghi giá vào + SL hiện tại cho từng lệnh đang mở
// (lệnh lấy từ nhật ký: tài khoản tiền VND, chưa có ngày thoát). Trang tự tính mức SL theo luật EA khung D (nến VNDirect),
// nhắc Telegram buổi tối T2–T6: máy Mac 20:00 (tin gộp kiểm DNSE), máy chủ 21:20 dự phòng (supabase/functions/_shared/vnSl.ts). Bấm "Đã dời" = SL hiện tại thành mức mới.
// Lệnh tự vào từ email DNSE có sẵn giá khớp + khối lượng: ghi SL ban đầu là app tính rủi ro (đồng, %) và điền vào lệnh.

const ICON = { move: "📐", wait: "⏳", keep: "⏸", skip: "🆕", few: "…", nobars: "•", nosl: "🚨", noentry: "🚨" };
// Giá lưu theo nghìn đồng (22,2) nhưng hiện + nhập theo đồng như TradingView: 22.200. Dán "22200", "22.200", "22,200"
// đều hiểu là 22.200đ; gõ kiểu cũ "22,2" (nghìn) vẫn được — số < 1.000 coi là nghìn đồng.
const px = (v) => (v > 0 ? vnd(v) : "—");
const parsePx = (s) => {
  const t = String(s || "").replace(/[\sđ]/gi, "");
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) return Number(t.replace(/[.,]/g, "")) / 1000;
  const v = Number(t.replace(",", "."));
  return !Number.isFinite(v) || !(v > 0) ? 0 : v >= 1000 ? v / 1000 : v;
};
const barCache = new Map(); // mã → { at, bars } — đỡ gọi VNDirect lại mỗi lần gõ
const floorCache = new Map(); // mã → HOSE / HNX / UPCOM (bước giá)
const ddmm = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "");
const pctVN = (v, k = 2) => String(Number(v.toFixed(k))).replace(".", ",");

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
  const [dnse, setDnse] = useState(null); // kết quả máy Mac đọc lệnh điều kiện DNSE (scripts/dnse-sl-check.mjs)
  const [bars, setBars] = useState({});
  const [floors, setFloors] = useState({});
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    Promise.all([safeGet(VN_POS_KEY, {}), safeGet(VN_SL_KEY, null), safeGet(VN_DNSE_KEY, null)]).then(([p, s, d]) => { if (live) { setPos(p || {}); setServer(s); setDnse(d); } });
    return () => { live = false; };
  }, []);
  const syms = useMemo(() => [...new Set(open.map((t) => String(t.symbol).toUpperCase().trim()))].sort(), [open]);
  const load = async (force = false) => {
    setLoading(true); setErr("");
    const out = {}, bad = [], fl = {};
    for (const s of syms) {
      if (!floorCache.has(s)) floorCache.set(s, await fetchVnFloor(s, true));
      fl[s] = floorCache.get(s);
      const c = barCache.get(s);
      if (!force && c && Date.now() - c.at < 10 * 60 * 1000) { out[s] = c.bars; continue; }
      try { const b = await fetchVnBars(s, Date.now(), true); barCache.set(s, { at: Date.now(), bars: b }); out[s] = b; } catch (e) { bad.push(s); out[s] = []; }
    }
    setBars(out); setFloors(fl); setLoading(false);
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
    const sym = String(t.symbol).toUpperCase().trim();
    const raw = (pos || {})[String(t.id)] || {};
    const p = vnPosOf(t, raw);
    const row = vnSlRow(
      { id: String(t.id), symbol: sym, account: String(t.account || ""), date: String(t.entryDate || "") },
      p, bars[sym] || [], floors[sym] || "HOSE",
    );
    // SL ban đầu: ô riêng; dữ liệu cũ chỉ có SL thì coi SL đó là ban đầu
    const sl0 = Number(raw.sl0) > 0 ? Number(raw.sl0) : Number(raw.sl) > 0 && !(raw.log || []).length ? Number(raw.sl) : 0;
    return { ...row, qty: p.qty, auto: p.auto, trade: t, sl0, log: raw.log || [], raw };
  }).sort((a, b) => a.symbol.localeCompare(b.symbol));
  // So SL hiện tại với lệnh điều kiện đang đặt trên DNSE (lần kiểm gần nhất) — so lại ngay khi bạn sửa SL trên web
  const dnseAt = dnse && dnse.at ? dnse.at * 1000 : 0;
  // Khối lượng / gói vay (tiền mặt – ký quỹ) / lệnh SL trên DNSE theo mã — chỉ hiện ở dòng đầu của mỗi mã
  const dnseRep = dnseAt ? vnDnseReport(rows, dnse, now || Date.now()) : null;
  const firstOf = new Set();
  const extraSyms = dnseRep ? Object.keys(dnseRep.bySym).filter((s) => !rows.some((r) => r.symbol === s)) : [];
  // SL ban đầu → rủi ro = (giá vào − SL ban đầu) × khối lượng, điền vào lệnh. Lệnh đã có rủi ro ghi tay thì để
  // nguyên; riskFromSl = SL ban đầu đã dùng để tính — sửa lại SL ban đầu (gõ nhầm) thì tính lại. Chưa dời lần nào
  // thì SL hiện tại đi theo SL ban đầu.
  const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const commitSl0 = (r, v) => {
    const patch = { sl0: v };
    if (!r.log.length) patch.sl = v;
    save(r.id, patch);
    const t = r.trade;
    if (!onPatchTrade || !t || !(r.qty > 0)) return;
    if (String(t.riskAmount ?? "").trim() && !(Number(t.riskFromSl) > 0 && Number(t.riskFromSl) === Number(r.sl0))) return;
    const k = vnRiskOf(t, r.entry, v, r.qty, ctx, r.fee);
    if (!k) return;
    onPatchTrade(t.id, { riskAmount: String(k.amount), riskPercent: k.pct === null ? t.riskPercent : String(Number(k.pct.toFixed(2))), riskFromSl: v });
  };
  // SL hiện tại đổi (gõ tay hoặc nút "Đã dời") → ghi một dòng nhật ký dời SL
  const moveSl = (r, v) => {
    if (!(r.sl0 > 0)) return commitSl0(r, v);
    if (!(v > 0) || v === r.sl) return;
    save(r.id, { sl: v, log: [...r.log, { d: today, from: r.sl, to: v }] });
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
          <span className="easl-next field-hint" title="Tối T2–T6: 20:00 máy Mac đọc DNSE và gửi tin gộp (mức cần dời, khối lượng, gói vay); 21:20 máy chủ chỉ nhắn nếu tối đó Mac không gửi được (đang bật VPN / tắt máy). Bảng dưới đây trang tự tính ngay khi bạn sửa giá vào / SL.">
            bot nhắc tối 20:00 T2–T6{at ? ` · lần cuối ${vnTime(at, now)}` : ""}{dnseAt ? ` · DNSE kiểm ${vnTime(dnseAt, now)}` : ""}
          </span>
          <button type="button" className="row-btn" title="Lấy lại nến" onClick={() => load(true)} disabled={loading}><RefreshCw size={13} className={loading ? "spin" : ""} /></button>
        </div>
        {err ? <p className="field-hint" style={{ color: "var(--loss)", margin: "2px 0" }}>{err}</p> : null}
        {pos === null ? <p className="field-hint">Đang tải…</p> : (
          <div className="vnsl-rows">
            {rows.map((r) => {
              const warn = r.st === "move" || r.st === "nosl" || r.st === "noentry";
              // Rủi ro ban đầu: % giá = (giá vào − SL ban đầu) / giá vào; × khối lượng = tiền; ÷ vốn = % tài khoản
              const rk = r.qty > 0 && r.sl0 > 0 ? vnRiskOf(r.trade, r.entry, r.sl0, r.qty, ctx, r.fee) : null;
              const pricePct = r.entry > 0 && r.sl0 > 0 && r.sl0 < r.entry ? ((r.entry - r.sl0) / r.entry) * 100 : null;
              const risk = [
                r.qty > 0 ? `${r.qtyLeft > 0 && r.qtyLeft < r.qty ? `còn ${r.qtyLeft.toLocaleString("vi-VN")}/` : ""}${r.qty.toLocaleString("vi-VN")} CP${r.auto ? " (giá vào từ sàn)" : ""}` : "",
                pricePct !== null ? `rủi ro ban đầu ${pctVN(pricePct, 1)}% giá` : "",
                rk ? `${rk.amount.toLocaleString("vi-VN")}đ${rk.pct !== null ? ` = ${pctVN(rk.pct)}% TK` : ""} (gồm phí + thuế)` : "",
                r.beLevel > 0 ? `hoà vốn ${px(r.beLevel)}${r.be ? " ✓ SL đã qua" : ""}` : "",
                r.log.length ? `dời ${r.log.length} lần` : "",
              ].filter(Boolean).join(" · ");
              const logTitle = r.log.map((x) => `${ddmm(x.d)}: ${px(x.from)} → ${px(x.to)}`).join("\n");
              const what = r.st === "move" ? <>cần dời <b className="mono">{px(r.sl)} → {px(r.newSl)}</b> <small>({r.note})</small></>
                : r.st === "nosl" || r.st === "noentry" ? <b className="text-loss">🚨 {r.note}</b>
                  : r.st === "wait" ? r.note
                    : r.st === "keep" ? `giữ — ${r.note}`
                      : r.st === "skip" ? "mới mua — bỏ qua nến đầu (như EA)"
                        : r.st === "few" ? "chưa đủ nến được tính" : r.note || (loading ? "đang lấy nến…" : "chưa tính");
              return (
                <div key={r.id} className={`vnsl-row ${warn ? "easl-row-warn" : ""}`} title={`${r.account} · mua ${r.date}${r.price ? ` · giá ${px(r.price)}` : ""}${r.bar ? ` · tới nến ${r.bar}` : ""} · sàn ${r.floor} · bước giá ${px(r.tick)}đ`}>
                  <span className="easl-icon">{ICON[r.st] || "•"}</span>
                  <span className="vnsl-sym"><b>{r.symbol}</b><small>{r.date ? r.date.slice(8, 10) + "/" + r.date.slice(5, 7) : ""}</small></span>
                  <label className="vnsl-f"><small>Giá vào</small><PxInput value={r.entry} placeholder="13.450" onCommit={(v) => save(r.id, { entry: v })} /></label>
                  <label className="vnsl-f"><small>SL ban đầu</small><PxInput value={r.sl0} placeholder="12.800" onCommit={(v) => commitSl0(r, v)} /></label>
                  <label className="vnsl-f"><small>SL hiện tại</small><PxInput value={r.log.length ? r.sl : 0} placeholder={r.sl0 > 0 ? px(r.sl0) : "—"} onCommit={(v) => moveSl(r, v)} /></label>
                  <span className="vnsl-what">{what}{risk ? <small className="vnsl-risk" title={`Hoà vốn = giá vào × (1 + phí ${pctVN((r.fee || 0) * 100, 3)}%) ÷ (1 − phí − thuế bán 0,1%), làm tròn lên bước giá`}>{risk}</small> : null}
                    {dnseRep && dnseRep.bySym[r.symbol] && !firstOf.has(r.symbol) && firstOf.add(r.symbol) ? dnseRep.bySym[r.symbol].map((x, i) => (
                      <small key={i} className={`vnsl-dnse ${x.warn ? "is-diff" : "is-ok"}`} title={`Máy Mac đọc DNSE lúc ${vnTime(dnseAt, now)}`}>{x.warn ? "⚠️ " : ""}{x.text}</small>
                    )) : null}
                    {r.log.length ? (
                      <small className="vnsl-log" title={logTitle}>
                        {r.log.slice(-3).map((x, i) => <span key={i}>{ddmm(x.d)} {px(x.from)}→{px(x.to)}</span>)}
                        {r.log.length > 3 ? <span>… (+{r.log.length - 3})</span> : null}
                      </small>
                    ) : null}
                  </span>
                  {r.st === "move" || (r.st === "nosl" && r.newSl > 0) ? (
                    <button type="button" className="btn btn-ghost vnsl-done" onClick={() => moveSl(r, r.newSl)}
                      title="Đã đặt / sửa lệnh điều kiện trên EntradeX theo mức này — ghi làm SL hiện tại">✅ Đã dời {px(r.newSl)}</button>
                  ) : <span />}
                </div>
              );
            })}
          </div>
        )}
        {extraSyms.length ? (
          <div className="vnsl-extra">{extraSyms.map((s) => dnseRep.bySym[s].map((x, i) => <small key={s + i} className={`vnsl-dnse ${x.warn ? "is-diff" : "is-ok"}`}>{x.warn ? "⚠️ " : ""}{s}: {x.text}</small>))}</div>
        ) : null}
        {dnse && dnse.err ? <p className="field-hint" style={{ margin: "4px 0 0" }}>{dnse.err}</p> : null}
        <p className="field-hint" style={{ margin: "6px 0 0" }}>Giá theo đồng như TradingView — dán thẳng 22200 hoặc 22.200 (gõ 22,2 cũng hiểu là 22.200đ). Lệnh lấy từ nhật ký: tài khoản tiền VND, chưa có ngày thoát.</p>
      </div>
    </section>
  );
}
