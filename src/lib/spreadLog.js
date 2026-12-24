// Spread / SL: lúc bấm nút điền lệnh (Exness / ThinkTrader, tradingview/_cdp exness_fill.mjs · think_fill.mjs) script đo
// spread THẬT của sàn so với khoảng entry→SL rồi gửi về function mt5-journal (event "spread") → app_data "spreadLog".
// App tự gắn số đo vào lệnh khớp sau đó: cùng mã + chiều, số đo trước giờ vào lệnh (lệnh thị trường ≤ 3 giờ, lệnh chờ
// ≤ 14 ngày), lấy lần đo gần nhất chưa gắn lệnh nào. Lần bấm bị chặn (spread vượt mốc, chưa bấm lại) không tính.
// Đo 09/12/2026: spread chiếm x% khoảng SL ≈ mất x% R mỗi lệnh → <5% ổn, 5–10% ăn bớt lợi thế, >10% không đáng.
import { canonicalSymbol, symbolStatKey } from "./helpers.js";

export const SPREAD_LOG_KEY = "spreadLog";
const MARKET_BEFORE = 3 * 3600 * 1000;
const PENDING_BEFORE = 14 * 86400 * 1000;
const AFTER = 5 * 60 * 1000; // lệch đồng hồ / giờ vào lệnh gõ tròn phút

// So mã không phân biệt "EUR/USD" · "EURUSD" · "EURUSDm" (đuôi tài khoản Exness)
const symKey = (s) => canonicalSymbol(String(s || ""), []).replace(/[^A-Z0-9]/g, "").replace(/^(\w{6,})M$/, "$1");

// Khoảng thời gian vào lệnh theo giờ máy (ngày + giờ gõ ở form). Không có giờ thì cả ngày đó.
function entryWindow(t) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(t.entryDate || ""));
  if (!d) return null;
  const h = /^(\d{1,2}):(\d{2})/.exec(String(t.entryTime || ""));
  if (h) {
    const at = new Date(+d[1], +d[2] - 1, +d[3], +h[1], +h[2]).getTime();
    return { from: at, to: at + 59999 };
  }
  const d0 = new Date(+d[1], +d[2] - 1, +d[3]).getTime();
  return { from: d0, to: d0 + 86400000 - 1 };
}

// Số % spread / SL của lệnh (ô "Spread / SL" ở form — tự điền, sửa tay được). null nếu chưa có.
export function spreadPctOf(t) {
  const raw = t && t.spreadPct !== undefined && t.spreadPct !== null ? String(t.spreadPct).replace(",", ".").replace("%", "").trim() : "";
  if (!raw) return null;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? v : null;
}

// Mốc màu giống nút điền lệnh: CP Mỹ chặn > 12%, cam từ 7%; còn lại chặn > 7%, cam từ 5%
export function spreadTone(pct, stock) {
  if (pct === null || pct === undefined) return "";
  const [warn, lim] = stock ? [7, 12] : [5, 7];
  return pct > lim ? "loss" : pct >= warn ? "warn" : "win";
}
export const spreadToneClass = (tn) => (tn === "loss" ? "text-loss" : tn === "warn" ? "text-warn" : tn === "win" ? "text-win" : "");
export const fmtSpreadPct = (v) => (v === null || v === undefined ? "" : `${v < 10 ? v.toFixed(1).replace(".", ",") : Math.round(v)}%`);

// Nhóm cho trang Kỳ vọng & R
export function spreadBucket(t) {
  const v = spreadPctOf(t);
  if (v === null) return "Chưa đo";
  return v < 3 ? "< 3%" : v < 5 ? "3 – 5%" : v < 7 ? "5 – 7%" : v <= 12 ? "7 – 12%" : "trên 12%";
}

// 14/12/2026 (AUDJPY H4-26-158): nút điền đọc nhầm giá ngay sau khi đổi mã → spread 0,7 thay vì 0,008 → lần bấm bị chặn,
// người dùng vẫn đặt lệnh. Số đo bị chặn bị bỏ nên lệnh lấy nhầm một lần đo lệnh chờ 4 ngày trước của lệnh khác
// (giá chờ lệch giá khớp 70% khoảng SL) → Spread / SL sai và trượt giá "lệch lạ". Ba lớp sửa:
//   1. Lần bấm bị chặn mà ≤ 10 phút sau có bấm XÁC NHẬN trên sàn → vẫn là lần đo của lệnh đó, spread lấy theo giá
//      Bán / Mua lúc bấm xác nhận (blockedFix).
//   2. Số đo lệnh chờ chỉ gắn khi giá chờ lúc đo cách giá khớp ≤ 10% khoảng SL (lệnh chờ khớp đúng giá chờ; xa hơn là
//      lần đo của lệnh khác). Lệnh thị trường ≤ 50%. Chưa biết giá khớp mà số đo cũ hơn 6 giờ thì chờ có giá khớp.
//   3. Lệnh đã gắn nhầm kiểu đó thì gỡ ra để gắn lại.
const PEND_FILL_TOL = 0.10, MARKET_FILL_TOL = 0.5, NO_FILL_MAX_AGE = 6 * 3600 * 1000;
const numPx = (v) => Number(String(v ?? "").replace(",", "."));
const fillOfTrade = (t) => (numPx(t.fillPrice) > 0 ? numPx(t.fillPrice) : t.mt5Order && numPx(t.mt5Order.fill) > 0 ? numPx(t.mt5Order.fill) : null);
// giá khớp lệch giá lúc đo bao nhiêu phần khoảng SL của lần đo (null = không tính được)
const fillOffset = (fill, entry, sl) => { const d = Math.abs(numPx(entry) - numPx(sl)); return fill > 0 && d > 0 && numPx(entry) > 0 ? Math.abs(fill - numPx(entry)) / d : null; };
const clickRowsOf = (log) => (Array.isArray(log) ? log : []).filter((r) => r && r.kind === "click" && Number(r.at) > 0 && Number(r.bid) > 0 && Number(r.ask) > Number(r.bid));
// Lần bấm bị chặn có bấm xác nhận theo sau → trả dòng đo đã tính lại theo spread lúc bấm xác nhận; không có thì null
function blockedFix(r, clicks) {
  if (!r || !r.blk || !(Number(r.at) > 0)) return null;
  const k = symKey(r.sym), d = Math.abs(numPx(r.entry) - numPx(r.sl));
  if (!(d > 0)) return null;
  const c = clicks.filter((x) => symKey(x.sym) === k && (!x.side || !r.side || x.side === r.side) && x.at >= r.at - 1000 && x.at <= r.at + 10 * 60 * 1000)
    .reduce((a, b) => (!a || b.at < a.at ? b : a), null);
  if (!c) return null;
  const spread = Number((Number(c.ask) - Number(c.bid)).toPrecision(6));
  return { ...r, blk: false, spread, pct: Math.round((spread / d) * 10000) / 100, fixed: true };
}

// Gắn số đo vào lệnh chưa có. Trả danh sách mới (cùng mảng nếu không đổi gì).
export function attachSpreads(log, trades) {
  if (!Array.isArray(trades)) return trades;
  const clicks = clickRowsOf(log);
  const rows = (Array.isArray(log) ? log : []).map((r) => (r && r.blk ? blockedFix(r, clicks) : r))
    .filter((r) => r && r.id && !r.blk && Number(r.at) > 0 && Number(r.pct) >= 0 && r.sym);
  // gỡ số đo lệnh chờ đã gắn nhầm (giá chờ lúc đo quá xa giá khớp) — Spread / SL do nó điền cũng bỏ, để gắn lại bên dưới
  let healed = trades;
  trades.forEach((t, i) => {
    const sp = t && t.spreadInfo;
    if (!sp || !sp.pend) return;
    const off = fillOffset(fillOfTrade(t), sp.entry, sp.sl);
    if (off === null || off <= PEND_FILL_TOL) return;
    if (healed === trades) healed = trades.slice();
    const { spreadInfo: _bo, ...rest } = t;
    healed[i] = { ...rest, spreadPct: "", spreadSrc: "" };
  });
  trades = healed;
  if (!rows.length) return trades;
  const used = new Set(trades.map((t) => t && t.spreadInfo && t.spreadInfo.id).filter(Boolean));
  const first = Math.min(...rows.map((r) => r.at)) - AFTER;
  const bySym = new Map();
  for (const r of rows) {
    if (used.has(r.id)) continue;
    const k = symKey(r.sym);
    if (!bySym.has(k)) bySym.set(k, []);
    bySym.get(k).push(r);
  }
  if (!bySym.size) return trades;
  // Lệnh cũ trước, để hai lệnh cùng mã cùng chiều nối nhau mỗi lệnh lấy đúng lần đo của nó
  const order = trades.map((t, i) => ({ t, i, w: t ? entryWindow(t) : null }))
    .filter((x) => x.t && x.w && x.w.to >= first && !x.t.spreadInfo && (spreadPctOf(x.t) === null || x.t.spreadSrc === "ea"))
    .sort((a, b) => a.w.from - b.w.from);
  let out = trades;
  for (const { t, i, w } of order) {
    const fill = fillOfTrade(t);
    const cands = (bySym.get(symKey(t.symbol)) || []).filter((r) => !used.has(r.id) && (r.side === "sell" ? "sell" : "buy") === (t.direction === "sell" ? "sell" : "buy")
      && r.at <= w.to + AFTER && r.at >= w.from - (r.pend ? PENDING_BEFORE : MARKET_BEFORE))
      .filter((r) => {
        const off = fillOffset(fill, r.entry, r.sl);
        if (off === null) return !(r.pend && fill === null && r.at < w.from - NO_FILL_MAX_AGE); // chưa có giá khớp: số đo cũ thì chờ
        return off <= (r.pend ? PEND_FILL_TOL : MARKET_FILL_TOL);
      });
    if (!cands.length) continue;
    const r = cands.reduce((a, b) => (b.at > a.at ? b : a));
    used.add(r.id);
    if (out === trades) out = trades.slice();
    out[i] = {
      ...t,
      spreadPct: Math.round(Number(r.pct) * 10) / 10, spreadSrc: "",
      spreadInfo: { id: r.id, broker: r.broker || "", spread: Number(r.spread) || 0, entry: r.entry ?? null, sl: r.sl ?? null, pend: !!r.pend, at: r.at,
        ...(Number(r.plan) > 0 ? { plan: Number(r.plan) } : {}) },
    };
  }
  return out;
}

// SL lúc ĐẶT của một lệnh chờ Exness còn treo — EA v3 dời SL ngay trên lệnh chờ nên sàn chỉ còn SL hiện tại. Lấy ở lần bấm xác
// nhận đúng tài khoản + mã + chiều + giá chờ, sát lúc sàn ghi nhận lệnh; không có thì lần bấm nút điền trong 15 phút trước đó.
// null = đặt trên điện thoại, hoặc đã sửa giá chờ sau khi đặt.
export function pendFirstSl(log, { login, symbol, side, price, setup, digits }) {
  const k = symKey(symbol), at = Number(setup) * 1000, tol = 0.6 * 10 ** -(Number(digits) || 5);
  const near = (list, px, from, to) => list
    .filter((r) => String(r.tk) === String(login) && symKey(r.sym) === k && r.side === side && numPx(r.sl) > 0
      && Math.abs(numPx(r[px]) - price) <= tol && r.at >= at + from && r.at <= at + to)
    .reduce((a, b) => (!a || Math.abs(b.at - at) < Math.abs(a.at - at) ? b : a), null);
  const rows = (Array.isArray(log) ? log : []).filter((r) => r && Number(r.at) > 0);
  const hit = near(rows.filter((r) => r.kind === "click"), "open", -120e3, 120e3) || near(rows.filter((r) => r.kind !== "click" && r.pend), "entry", -900e3, 60e3);
  return hit ? numPx(hit.sl) : null;
}

// ── Trượt giá & đuổi giá ───────────────────────────────────────────────────────────────────────────────────────────
// Một lệnh thị trường đi qua 4 mốc giá:  kế hoạch (entry Fib) → lúc bấm nút điền → lúc bấm XÁC NHẬN trên sàn → khớp thật.
//   · ĐUỔI GIÁ  = giá lúc vào (bấm xác nhận, chưa có thì lúc bấm nút điền) so với entry kế hoạch. Dương = vào tệ hơn kế
//     hoạch (Mua cao hơn / Bán thấp hơn); âm = vào được giá TỐT hơn kế hoạch.
//   · TRƯỢT GIÁ = giá khớp thật so với giá sàn lúc bấm xác nhận (spreadInfo.click, exness_lenh.js ghi lúc bấm) = phần của
//     SÀN. Chưa có lần bấm xác nhận thì so với giá lúc bấm nút điền (gồm cả lúc chần chừ) — via "press".
//     Lệnh chờ: so với giá chờ (via "pend"). Dương = khớp tệ hơn.
// Giá khớp = trade.fillPrice: ThinkTrader gửi kèm gói khớp; Exness lấy ở lịch sử SL của EA (slHist:<số MT5>:<ticket>, ô open).
// Đơn vị % R: chia cho khoảng entry→SL (entry kế hoạch nếu có, không thì giá lúc bấm nút).
// Trước mốc dưới, nút Exness ghi "entry" của lệnh thị trường Fib→TT là entry KẾ HOẠCH chứ không phải giá sàn lúc bấm
// (sửa 12/12/2026 ~10:14 VN) → số đo thị trường Exness cũ hơn mà không có lần bấm xác nhận thì bỏ.
const EXNESS_MARKET_REF_FROM = 1797045240000;
export const SLIP_ODD = 50; // |trượt| > 50% R = gần như chắc đã sửa giá / SL sau khi bấm — hiện nhưng không tính trung bình
const num = (v) => Number(String(v ?? "").replace(",", "."));
export function slipOf(t) {
  const sp = (t && t.spreadInfo) || null, mo = (t && t.mt5Order) || null;
  if (!sp && !mo) return null;
  const fill = num(t.fillPrice) > 0 ? num(t.fillPrice) : mo ? num(mo.fill) : NaN;
  const pend = mo && mo.type ? mo.type !== "market" : !!(sp && sp.pend);
  const sl = sp && num(sp.sl) > 0 ? num(sp.sl) : mo ? num(mo.sl) : NaN;
  const press = sp ? num(sp.entry) : NaN;
  const click = !pend && sp && sp.click && num(sp.click.px) > 0 ? num(sp.click.px) : null;
  // Mốc so. Lệnh chờ: giá đặt MT5 ghi (EA v2.97 — đúng cả khi sửa giá chờ sau lúc bấm, có cả cho lệnh đặt trên điện
  // thoại), không có thì giá chờ lúc bấm nút. Lệnh thị trường: giá sàn lúc bấm xác nhận, không có thì giá lúc bấm nút
  // điền. Lệnh thị trường KHÔNG dùng giá đặt của MT5 (MT5 thường ghi luôn giá khớp → trượt luôn bằng 0, vô nghĩa).
  let ref = null, via = "";
  if (pend) { ref = mo && num(mo.price) > 0 ? num(mo.price) : press > 0 ? press : null; via = "pend"; }
  else if (click !== null) { ref = click; via = "click"; }
  else if (sp && press > 0 && (sp.broker === "think" || Number(sp.at) >= EXNESS_MARKET_REF_FROM)) { ref = press; via = "press"; }
  if (ref === null || !(fill > 0) || !(sl > 0)) return null;
  const plan = !pend && sp && num(sp.plan) > 0 ? num(sp.plan) : null;
  const dist = Math.abs((plan ?? ref) - sl);
  if (!(dist > 0)) return null;
  const dir = t.direction === "sell" ? -1 : 1;
  const adverse = dir * (fill - ref);
  const pctR = (adverse / dist) * 100;
  const risk = num(t.riskAmount);
  const spread = sp && sp.spread > 0 ? sp.spread : mo && mo.spread > 0 ? mo.spread : 0;
  return {
    fill, ref, press: press > 0 ? press : null, click, plan, adverse, pctR, pend, via,
    kind: mo && mo.type ? mo.type : "", // limit / stop theo MT5
    inSpread: spread > 0 ? adverse / spread : null, odd: Math.abs(pctR) > SLIP_ODD,
    chaseR: plan === null ? null : (dir * (ref - plan) / dist) * 100, // đuổi giá so với kế hoạch
    money: risk > 0 ? (pctR / 100) * risk : null, // trượt quy ra tiền theo Rủi ro (tiền) của lệnh
    lot: sp && sp.click && num(sp.click.lot) > 0 ? num(sp.click.lot) : mo && num(mo.lot) > 0 ? num(mo.lot) : null,
  };
}
// Đuổi giá khi chưa có giá khớp (lệnh thị trường có entry kế hoạch): tính ngay từ giá lúc bấm
export function chaseOf(t) {
  const s = slipOf(t);
  if (s) return s.chaseR;
  const sp = t && t.spreadInfo;
  if (!sp || sp.pend || !(num(sp.plan) > 0) || !(num(sp.sl) > 0)) return null;
  const ref = sp.click && num(sp.click.px) > 0 ? num(sp.click.px) : num(sp.entry);
  const dist = Math.abs(num(sp.plan) - num(sp.sl));
  if (!(ref > 0) || !(dist > 0)) return null;
  return ((t.direction === "sell" ? -1 : 1) * (ref - num(sp.plan)) / dist) * 100;
}
// Một dòng chữ kể lại đường đi của giá — dùng cho ô rê chuột, dòng chi tiết và gợi ý ở form
export function slipText(t) {
  const s = slipOf(t);
  if (!s) return "";
  const parts = [];
  if (s.plan !== null) parts.push(`kế hoạch ${s.plan}`);
  if (s.pend) parts.push(`giá chờ${s.kind ? ` (${s.kind === "limit" ? "Limit" : "Stop"})` : ""} ${s.ref}`);
  else if (s.click !== null) parts.push(`lúc bấm xác nhận ${s.click}`);
  else parts.push(`lúc bấm nút điền ${s.ref}`);
  parts.push(`khớp ${s.fill}`);
  const how = s.adverse > 0 ? "tệ hơn" : s.adverse < 0 ? "tốt hơn" : "đúng giá";
  let out = `${parts.join(" → ")}: ${s.via === "click" ? "sàn khớp" : "khớp"} ${how}${s.adverse ? ` ${fmtPx(Math.abs(s.adverse), s.ref, s.fill)}` : ""}`;
  if (s.inSpread !== null && s.adverse) out += ` (${Math.abs(s.inSpread).toFixed(1)} spread)`;
  out += ` = ${fmtSlip(s.pctR)}`;
  if (s.money !== null && Math.abs(s.money) >= 0.005) out += ` ≈ ${s.money > 0 ? "mất" : "lợi"} ${Math.abs(s.money).toFixed(2)} (tiền tài khoản)`;
  if (s.lot !== null) out += ` · ${s.lot} lot`;
  if (s.chaseR !== null) out += ` · ${s.chaseR > 0.05 ? "đuổi giá" : s.chaseR < -0.05 ? "vào tốt hơn kế hoạch" : "đúng kế hoạch"} ${fmtSlip(s.chaseR)}`;
  if (s.via === "press") out += " · chưa có giá lúc bấm xác nhận nên gồm cả lúc chần chừ";
  if (s.odd) out += " · lệch quá 50% R, chắc đã sửa giá / SL sau khi bấm — không tính trung bình";
  return out;
}
export const fmtSlip = (v) => {
  if (v === null || v === undefined || !Number.isFinite(v)) return "";
  const a = Math.abs(v), s = a < 10 ? a.toFixed(1).replace(".", ",") : String(Math.round(a));
  return `${v > 0.05 ? "+" : v < -0.05 ? "−" : ""}${s}% R`;
};
// Số chênh theo số lẻ nhiều nhất của các giá đi kèm (195.2 / 195.18 → 2 số lẻ; tối đa 6)
export const fmtPx = (v, ...likes) => {
  const d = Math.min(6, Math.max(...likes.map((x) => (String(x ?? "").split(".")[1] || "").length), 0));
  return Number(v).toFixed(d);
};

// Exness: điền giá khớp từ lịch sử SL của EA. getHist(key) → giá trị app_data (hoặc null). Mỗi lệnh hỏi lại tối đa
// 30 phút một lần, chỉ lệnh có số đo spread, có ticket, vào trong 14 ngày. Trả danh sách mới (cùng mảng nếu không đổi).
const lastTry = new Map();
export async function attachFills(trades, accounts, getHist) {
  if (!Array.isArray(trades)) return trades;
  const now = Date.now();
  const logins = new Map((accounts || []).filter((a) => a && a.name).map((a) => [a.name, String(a.mt5Login || "").replace(/\D/g, "")]));
  let out = trades;
  for (let i = 0; i < trades.length; i++) {
    const t = trades[i];
    if (!t || !t.spreadInfo || t.spreadInfo.broker === "think" || String(t.fillPrice ?? "").trim() || !t.ticket) continue;
    if (!(now - Number(t.spreadInfo.at) < 14 * 86400000)) continue;
    const login = logins.get(t.account);
    if (!login) continue;
    const key = `slHist:${login}:${t.ticket}`;
    if (now - (lastTry.get(key) || 0) < 30 * 60000) continue;
    lastTry.set(key, now);
    const h = await getHist(key).catch(() => null);
    const open = Number(h && h.open);
    if (!(open > 0)) continue;
    if (out === trades) out = trades.slice();
    out[i] = { ...t, fillPrice: String(open) };
  }
  return out;
}

// Chi phí vào lệnh của một nhóm lệnh: spread (% R) + trượt giá (% R, tách lệnh thị trường / lệnh chờ, bỏ lệnh lệch lạ)
// + đuổi giá so với entry kế hoạch (không cộng vào chi phí: âm là vào tốt hơn kế hoạch).
export function entryCostStats(trades) {
  const withSp = (trades || []).filter((t) => t && spreadPctOf(t) !== null);
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const all = withSp.map((t) => slipOf(t)).filter(Boolean);
  const slips = all.filter((s) => !s.odd);
  const mk = slips.filter((s) => !s.pend), pd = slips.filter((s) => s.pend);
  const spreads = withSp.map(spreadPctOf);
  const chases = (trades || []).map((t) => (t ? chaseOf(t) : null)).filter((v) => v !== null && Math.abs(v) <= 300);
  const money = slips.map((s) => s.money).filter((v) => v !== null);
  const totalR = (spreads.reduce((x, y) => x + y, 0) + slips.reduce((x, s) => x + s.pctR, 0)) / 100;
  return {
    n: withSp.length, spreadAvg: avg(spreads), slipN: slips.length, odd: all.length - slips.length, slipAvg: avg(slips.map((s) => s.pctR)),
    marketN: mk.length, marketAvg: avg(mk.map((s) => s.pctR)), marketClickN: mk.filter((s) => s.via === "click").length,
    pendN: pd.length, pendAvg: avg(pd.map((s) => s.pctR)),
    chaseN: chases.length, chaseAvg: avg(chases), chaseLate: chases.filter((v) => v > 0.05).length, chaseBetter: chases.filter((v) => v < -0.05).length,
    slipMoney: money.length ? money.reduce((x, y) => x + y, 0) : null,
    totalR, costAvg: withSp.length ? (totalR / withSp.length) * 100 : null, // % R mỗi lệnh; lệnh chưa có giá khớp thì mới tính được spread
  };
}

// Trượt giá theo cỡ lệnh (nỗi lo "lot lớn thì sàn khớp tệ hơn"): nhóm theo Rủi ro (%) của lệnh — lot càng lớn rủi ro
// càng cao. keyFn(t) → tên nhóm. Chỉ lệnh có giá khớp, bỏ lệnh lệch lạ.
export function slipBySize(trades, keyFn) {
  const m = new Map();
  for (const t of trades || []) {
    const s = t ? slipOf(t) : null;
    if (!s || s.odd) continue;
    const k = keyFn(t) || "—";
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(s);
  }
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  return [...m].map(([key, l]) => ({
    key, n: l.length, slipAvg: avg(l.map((s) => s.pctR)), worst: Math.max(...l.map((s) => s.pctR)),
    spreadsAvg: avg(l.map((s) => s.inSpread).filter((v) => v !== null)), money: l.some((s) => s.money !== null) ? l.reduce((x, s) => x + (s.money || 0), 0) : null,
    lotAvg: avg(l.map((s) => s.lot).filter((v) => v !== null)),
  }));
}

// Chi phí vào lệnh theo từng mã: các lệnh đã vào (trades, kèm mọi số của entryCostStats) + các lần bấm nút (measures, gom sẵn ở
// press; null nếu chưa bấm lần nào). Nhận kết quả của spreadMeasures chứ không nhận sổ thô: sổ thô còn lần nút đọc nhầm giá ngày
// 14/12, AUDJPY từng ra 13% ở đây trong khi bảng khác ghi 1,8%. Mã đã lấy nhiều R nhất lên đầu, mã chưa vào lệnh nào xếp sau.
export const COST_MIN_SAMPLE = 5;
export function entryCostBySymbol(trades, measures, isStock) {
  const m = new Map();
  const row = (sym) => {
    const key = symbolStatKey(symKey(sym)) || "Chưa ghi mã";
    if (!m.has(key)) m.set(key, { key, trades: [], measures: [] });
    return m.get(key);
  };
  for (const t of trades || []) if (t && spreadPctOf(t) !== null) row(t.symbol).trades.push(t);
  for (const x of measures || []) row(x.sym).measures.push(x);
  return [...m.values()].map((r) => ({ ...r, ...entryCostStats(r.trades), press: spreadGroups(r.measures, () => r.key, isStock)[0] || null }))
    .sort((a, b) => (b.n > 0) - (a.n > 0) || b.totalR - a.totalR || (b.press ? b.press.pctAvg : 0) - (a.press ? a.press.pctAvg : 0));
}

// Gắn lần bấm XÁC NHẬN trên sàn (dòng kind "click" trong sổ đo) vào lệnh đã có số đo spread: cùng mã (+ chiều nếu ghi được),
// bấm sau lần bấm nút điền ≤ 10 phút và không muộn hơn giờ vào lệnh; nhiều lần thì lấy lần CUỐI (sàn từ chối giá → bấm lại).
const CLICK_AFTER = 10 * 60 * 1000;
export function attachClicks(log, trades) {
  const rows = (Array.isArray(log) ? log : []).filter((r) => r && r.kind === "click" && r.id && Number(r.at) > 0 && Number(r.bid) > 0 && Number(r.ask) > 0);
  if (!rows.length || !Array.isArray(trades)) return trades;
  const used = new Set(trades.map((t) => t && t.spreadInfo && t.spreadInfo.click && t.spreadInfo.click.id).filter(Boolean));
  let out = trades;
  trades.map((t, i) => ({ t, i })).filter((x) => x.t && x.t.spreadInfo && x.t.spreadInfo.broker !== "think" && !x.t.spreadInfo.click)
    .sort((a, b) => a.t.spreadInfo.at - b.t.spreadInfo.at)
    .forEach(({ t, i }) => {
      const sp = t.spreadInfo, k = symKey(t.symbol), side = t.direction === "sell" ? "sell" : "buy", w = entryWindow(t);
      const cands = rows.filter((r) => !used.has(r.id) && symKey(r.sym) === k && (!r.side || r.side === side)
        && r.at >= sp.at - 1000 && r.at <= sp.at + CLICK_AFTER && (!w || r.at <= w.to + AFTER));
      if (!cands.length) return;
      const r = cands.reduce((a, b) => (b.at > a.at ? b : a));
      used.add(r.id);
      if (out === trades) out = trades.slice();
      out[i] = { ...t, spreadInfo: { ...sp, click: { id: r.id, px: side === "sell" ? Number(r.bid) : Number(r.ask), bid: Number(r.bid), ask: Number(r.ask), at: r.at, lot: Number(r.lot) || null, open: Number(r.open) || null } } };
    });
  return out;
}

// ── Spread từ MỌI lần bấm nút điền lệnh (sổ đo, kể cả lần bị chặn / bấm rồi không vào) ───────────────────────────────
// Mỗi dòng đo có: pct = spread chiếm % khoảng SL (thứ ăn vào R) và spread thô. Spread thô giữa các mã không so được với
// nhau nên so với CHÍNH MÃ ĐÓ: "giãn ×" = spread lần này ÷ spread thường (trung vị) của mã — cần ≥ 3 lần đo.
const median = (a) => { const b = [...a].sort((x, y) => x - y); const m = b.length >> 1; return b.length ? (b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2) : null; };
const avgOf = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
// Bấm liền nhiều cái ở một mã (chờ spread hẹp lại, sửa lệnh) là MỘT lần định vào, giữ lần cuối. Đếm đủ mọi cái bấm thì một phút
// bấm 5 cái nặng bằng 5 ngày khác nhau: 23/12 sổ có 183 cái bấm mà chỉ là 67 lần định vào.
const BURST = 10 * 60000;
function lastOfBurst(rows) {
  const open = new Map(), out = [];
  [...rows].sort((a, b) => Number(a.at) - Number(b.at)).forEach((r) => {
    const k = symKey(r.sym), g = open.get(k);
    if (g && Number(r.at) - Number(g.row.at) <= BURST) { g.row = r; return; }
    const fresh = { row: r };
    open.set(k, fresh); out.push(fresh);
  });
  return out.map((g) => g.row);
}
export function spreadMeasures(log) {
  // lần bấm bị chặn mà sau đó vẫn bấm xác nhận: tính theo spread lúc bấm xác nhận (14/12 — nút từng đọc nhầm giá), không còn là "bị chặn"
  const clicks = clickRowsOf(log);
  const rows = lastOfBurst((Array.isArray(log) ? log : []).filter((r) => r && r.kind !== "click" && r.sym && Number(r.at) > 0 && Number(r.pct) >= 0 && Number(r.spread) > 0)
    .map((r) => (r.blk ? blockedFix(r, clicks) || r : r)));
  const bySym = new Map();
  for (const r of rows) { const k = symKey(r.sym); if (!bySym.has(k)) bySym.set(k, []); bySym.get(k).push(Number(r.spread)); }
  const base = new Map([...bySym].map(([k, a]) => [k, a.length >= 3 ? median(a) : null]));
  return rows.map((r) => {
    const k = symKey(r.sym), b = base.get(k);
    return { key: k, sym: k, at: Number(r.at), pct: Number(r.pct), spread: Number(r.spread), ratio: b ? Number(r.spread) / b : null, blk: !!r.blk, pend: !!r.pend, tk: String(r.tk || ""), id: r.id, broker: r.broker || "" };
  });
}
// Gom theo keyFn(m) → { key, n, pctAvg, pctMax, over (số lần từ mốc cam trở lên), blocked, ratioAvg, ratioMax, spreadMed }
export function spreadGroups(measures, keyFn, isStock = () => false) {
  const m = new Map();
  for (const x of measures || []) { const k = keyFn(x); if (k === null || k === undefined || k === "") continue; if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return [...m].map(([key, l]) => {
    const ratios = l.map((x) => x.ratio).filter((v) => v !== null);
    return {
      key, n: l.length, pctAvg: avgOf(l.map((x) => x.pct)), pctMax: Math.max(...l.map((x) => x.pct)),
      over: l.filter((x) => spreadTone(x.pct, isStock(x.sym)) !== "win").length, blocked: l.filter((x) => x.blk).length,
      ratioAvg: avgOf(ratios), ratioMax: ratios.length ? Math.max(...ratios) : null, spreadMed: median(l.map((x) => x.spread)),
      stock: isStock(l[0].sym),
    };
  });
}

// Giờ nên tránh: giờ đắt nhất trong các giờ có từ HOUR_MIN_SAMPLE lần đo. bad = qua mốc cam VÀ đắt hơn hẳn các giờ còn lại.
// Bấm vài lần liền ở một mã spread to là đủ kéo cả giờ đó lên, nên thử bỏ từng mã ra: bỏ mã nào mà giờ đó hết đắt thì lỗi nằm ở mã
// đó (cause) chứ không ở giờ. Trả null khi chưa giờ nào đủ lần đo, hoặc không có giờ khác để so.
export const HOUR_MIN_SAMPLE = 6;
const HOUR_GAP = 1.3;
export const hourOf = (m) => new Date(m.at).getHours();
export function worstHour(measures, isStock = () => false) {
  const top = spreadGroups(measures, hourOf, isStock).filter((x) => x.n >= HOUR_MIN_SAMPLE).sort((a, b) => b.pctAvg - a.pctAvg)[0];
  if (!top) return null;
  const without = (sym) => {
    const list = measures.filter((m) => m.sym !== sym);
    const avg = avgOf(list.filter((m) => hourOf(m) === top.key).map((m) => m.pct)), rest = avgOf(list.filter((m) => hourOf(m) !== top.key).map((m) => m.pct));
    return { sym, avg, rest, bad: avg !== null && spreadTone(avg, top.stock) !== "win" && avg >= rest * HOUR_GAP };
  };
  const all = without(null);
  if (all.rest === null) return null;
  const cause = all.bad ? [...new Set(measures.filter((m) => hourOf(m) === top.key).map((m) => m.sym))].map(without)
    .filter((x) => !x.bad).sort((a, b) => (a.avg || 0) - (b.avg || 0))[0] || null : null;
  return { hour: top.key, n: top.n, avg: all.avg, rest: all.rest, bad: all.bad, cause };
}

// ── Kiểu vào lệnh: lệnh thị trường hay lệnh chờ (ô "Kiểu vào lệnh" ở form) ───────────────────────────────────────────
// Tự ghi từ nút điền lệnh: lúc bấm nút đang ở chế độ Thị trường hay Đang chờ (spreadInfo.pend). Có lần bấm XÁC NHẬN
// (spreadInfo.click) thì theo đúng lúc đó: ô "Giá mở lệnh" có giá = lệnh chờ, và giá chờ so với giá sàn cho biết
// Limit (chờ giá tốt hơn: Mua dưới giá / Bán trên giá) hay Stop (chờ phá: Mua trên giá / Bán dưới giá).
// Lệnh vào tay trên điện thoại / không qua nút thì chọn tay. Đã chọn tay (entryTypeAuto = false) thì không tự đổi nữa.
export const ENTRY_TYPES = [
  { id: "market", label: "Thị trường", short: "Thị trường" },
  { id: "pending", label: "Lệnh chờ", short: "Chờ" },
  { id: "limit", label: "Lệnh chờ · Limit", short: "Chờ limit" },
  { id: "stop", label: "Lệnh chờ · Stop", short: "Chờ stop" },
];
export const entryTypeLabel = (v, short) => { const x = ENTRY_TYPES.find((e) => e.id === v); return x ? (short ? x.short : x.label) : ""; };
export const isPendingEntry = (v) => v === "pending" || v === "limit" || v === "stop";
export function autoEntryType(t) {
  const sp = t && t.spreadInfo;
  if (!sp) return "";
  const c = sp.click;
  if (c && "open" in c) {
    if (!(num(c.open) > 0)) return "market";
    const sell = t.direction === "sell", px = sell ? num(c.bid) : num(c.ask);
    if (!(px > 0)) return "pending";
    return (sell ? num(c.open) > px : num(c.open) < px) ? "limit" : "stop";
  }
  return sp.pend ? "pending" : "market";
}
// Điền / cập nhật kiểu vào lệnh cho các lệnh có số đo. Trả danh sách mới (cùng mảng nếu không đổi gì).
export function applyEntryTypes(trades) {
  if (!Array.isArray(trades)) return trades;
  let out = trades;
  trades.forEach((t, i) => {
    if (!t || (!t.spreadInfo && !t.mt5Order) || (t.entryType && t.entryTypeAuto !== true)) return;
    // EA v2.97 gửi kiểu lệnh MT5 ghi (đúng tuyệt đối, có cả cho lệnh đặt trên điện thoại) → hơn suy đoán từ nút
    const v = (t.mt5Order && t.mt5Order.type) || autoEntryType(t);
    if (!v || v === t.entryType) return;
    if (out === trades) out = trades.slice();
    out[i] = { ...t, entryType: v, entryTypeAuto: true };
  });
  return out;
}

// Spread / SL cho lệnh KHÔNG qua nút điền lệnh (đặt trên điện thoại): EA v2.97 gửi spread lúc báo lệnh khớp + SL + giá
// khớp → spreadPct = spread ÷ |giá khớp − SL|. Đánh dấu spreadSrc "ea"; về sau có số đo từ nút thì số đo đó thay vào.
export function applyMt5Spreads(trades) {
  if (!Array.isArray(trades)) return trades;
  let out = trades;
  trades.forEach((t, i) => {
    const mo = t && t.mt5Order;
    if (!mo || t.spreadInfo || spreadPctOf(t) !== null) return;
    const spread = num(mo.spread) > 0 ? num(mo.spread) : num(mo.spreadN), fill = num(t.fillPrice) > 0 ? num(t.fillPrice) : num(mo.fill), sl = num(mo.sl);
    if (!(spread > 0) || !(fill > 0) || !(sl > 0) || !(Math.abs(fill - sl) > 0)) return;
    const sell = t.direction === "sell";
    if (sell ? !(sl > fill) : !(sl < fill)) return; // SL không còn ở bên lỗ = không phải SL ban đầu
    if (out === trades) out = trades.slice();
    out[i] = { ...t, spreadPct: Math.round((spread / Math.abs(fill - sl)) * 1000) / 10, spreadSrc: "ea" };
  });
  return out;
}
// Các lần đo của EA dưới dạng dòng sổ đo — để bảng spread theo mã / giờ / khung tính cả lệnh đặt trên điện thoại
export function mt5SpreadRows(trades) {
  return (trades || []).filter((t) => t && t.spreadSrc === "ea" && t.mt5Order && spreadPctOf(t) !== null && num(t.mt5Order.at) > 0).map((t) => ({
    id: `ea-${t.id}`, broker: "mt5", tk: String(t.mt5Order.login || ""), sym: t.symbol, side: t.direction === "sell" ? "sell" : "buy",
    spread: num(t.mt5Order.spread) > 0 ? num(t.mt5Order.spread) : num(t.mt5Order.spreadN), pct: spreadPctOf(t), pend: t.mt5Order.type !== "market", blk: false, at: num(t.mt5Order.at),
  }));
}
