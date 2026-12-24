import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { editRow, failedLoads, safeGet } from "../lib/helpers.js";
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
  const saved = useRef(null); // bản SL gần nhất biết chắc đang nằm trên máy chủ
  const edits = useRef(0);
  const [server, setServer] = useState(null);
  const [dnse, setDnse] = useState(null); // kết quả máy Mac đọc lệnh điều kiện DNSE (scripts/dnse-sl-check.mjs)
  const [bars, setBars] = useState({});
  const [floors, setFloors] = useState({});
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  // Đọc lại mỗi khi quay lại trang: SL có thể vừa được dời ở máy kia, bảng kiểm DNSE thì máy Mac ghi mỗi tối.
  const readSl = useCallback(async () => {
    const at = edits.current;
    const [p, s, d] = await Promise.all([safeGet(VN_POS_KEY, null), safeGet(VN_SL_KEY, null), safeGet(VN_DNSE_KEY, null)]);
    if (failedLoads.has(VN_POS_KEY)) setErr("Chưa tải được bảng SL (mạng lỗi). Bấm sang trang khác rồi quay lại là app thử lại.");
    else if (at === edits.current) { saved.current = p || {}; setPos(saved.current); setErr(""); } // vừa sửa xen vào thì bản đọc này đã cũ
    if (!failedLoads.has(VN_SL_KEY)) setServer(s);
    if (!failedLoads.has(VN_DNSE_KEY)) setDnse(d);
  }, []);
  useEffect(() => {
    readSl();
    const back = () => { if (!document.hidden) readSl(); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => { document.removeEventListener("visibilitychange", back); window.removeEventListener("focus", back); };
  }, [readSl]);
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

  // Đắp phần vừa sửa của MỘT lệnh lên bảng đang có trên máy chủ, nên SL máy kia vừa dời cho mã khác vẫn còn. `patch` nhận dòng
  // đang có của lệnh đó. Lưu hỏng thì trả màn hình về số trên máy chủ, để bấm lại được.
  const save = (id, patch) => {
    const isOpen = new Set(open.map((t) => String(t.id)));
    const closed = new Set((trades || []).map((t) => String(t.id)).filter((k) => !isOpen.has(k)));
    const lay = (cur) => {
      const had = (cur || {})[id] || {};
      const next = Object.fromEntries(Object.entries(cur || {}).filter(([k]) => !closed.has(k))); // dọn lệnh đã đóng
      next[id] = { ...had, ...patch(had) };
      return next;
    };
    setErr("");
    edits.current += 1;
    setPos(lay);
    editRow(VN_POS_KEY, lay).then((r) => {
      if (r) saved.current = r.value || {};
      else setErr("Chưa lưu được lên máy chủ, số vừa sửa chưa được ghi. Có mạng rồi thì sửa lại.");
      setPos(saved.current || {});
    });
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
    save(r.id, (had) => ((had.log || []).length ? { sl0: v } : { sl0: v, sl: v }));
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
    save(r.id, (had) => (Number(had.sl) === v ? {} : { sl: v, log: [...(had.log || []), { d: today, from: Number(had.sl) || r.sl, to: v }] }));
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
        {pos === null ? (err ? null : <p className="field-hint">Đang tải…</p>) : (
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
                  <label className="vnsl-f"><small>Giá vào</small><PxInput value={r.entry} placeholder="13.450" onCommit={(v) => save(r.id, () => ({ entry: v }))} /></label>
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
        {/* Lời báo lỗi chỉ đúng trong tối đó ("tắt VPN, 21:00 kiểm lại"); để sang hôm sau là chỉ sai việc. */}
        {dnse && dnse.err && Date.now() - (dnse.errAt || 0) * 1000 < 12 * 3600000 ? <p className="field-hint" style={{ margin: "4px 0 0" }}>{dnse.err}</p> : null}
        <p className="field-hint" style={{ margin: "6px 0 0" }}>Giá theo đồng như TradingView — dán thẳng 22200 hoặc 22.200 (gõ 22,2 cũng hiểu là 22.200đ). Lệnh lấy từ nhật ký: tài khoản tiền VND, chưa có ngày thoát.</p>
      </div>
    </section>
  );
}
