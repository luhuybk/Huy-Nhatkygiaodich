// Spread / SL: lúc bấm nút điền lệnh (Exness / ThinkTrader, tradingview/_cdp exness_fill.mjs · think_fill.mjs) script đo
// spread THẬT của sàn so với khoảng entry→SL rồi gửi về function mt5-journal (event "spread") → app_data "spreadLog".
// App tự gắn số đo vào lệnh khớp sau đó: cùng mã + chiều, số đo trước giờ vào lệnh (lệnh thị trường ≤ 3 giờ, lệnh chờ
// ≤ 14 ngày), lấy lần đo gần nhất chưa gắn lệnh nào. Lần bấm bị chặn (spread vượt mốc, chưa bấm lại) không tính.
// Đo 09/12/2026: spread chiếm x% khoảng SL ≈ mất x% R mỗi lệnh → <5% ổn, 5–10% ăn bớt lợi thế, >10% không đáng.
import { canonicalSymbol } from "./helpers.js";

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

// Gắn số đo vào lệnh chưa có. Trả danh sách mới (cùng mảng nếu không đổi gì).
export function attachSpreads(log, trades) {
  const rows = (Array.isArray(log) ? log : []).filter((r) => r && r.id && !r.blk && Number(r.at) > 0 && Number(r.pct) >= 0 && r.sym);
  if (!rows.length || !Array.isArray(trades)) return trades;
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
    .filter((x) => x.t && x.w && x.w.to >= first && !x.t.spreadInfo && spreadPctOf(x.t) === null)
    .sort((a, b) => a.w.from - b.w.from);
  let out = trades;
  for (const { t, i, w } of order) {
    const cands = (bySym.get(symKey(t.symbol)) || []).filter((r) => !used.has(r.id) && (r.side === "sell" ? "sell" : "buy") === (t.direction === "sell" ? "sell" : "buy")
      && r.at <= w.to + AFTER && r.at >= w.from - (r.pend ? PENDING_BEFORE : MARKET_BEFORE));
    if (!cands.length) continue;
    const r = cands.reduce((a, b) => (b.at > a.at ? b : a));
    used.add(r.id);
    if (out === trades) out = trades.slice();
    out[i] = {
      ...t,
      spreadPct: Math.round(Number(r.pct) * 10) / 10,
      spreadInfo: { id: r.id, broker: r.broker || "", spread: Number(r.spread) || 0, entry: r.entry ?? null, sl: r.sl ?? null, pend: !!r.pend, at: r.at },
    };
  }
  return out;
}

// ── Trượt giá: giá khớp thật so với giá lúc bấm nút điền lệnh ─────────────────────────────────────────────────────
// Giá lúc bấm = spreadInfo.entry (lệnh thị trường: Ask khi Mua / Bid khi Bán; lệnh chờ: giá chờ). Giá khớp = trade.fillPrice:
// ThinkTrader gửi kèm gói khớp (thinktrader-journal.mjs → mt5-journal "price"); Exness lấy ở lịch sử SL của EA
// (app_data slHist:<số MT5>:<ticket>, ô "open" — có sau khi EA báo dòng SL đầu tiên của lệnh).
// Dương = khớp TỆ hơn lúc bấm (Mua cao hơn / Bán thấp hơn). Lệnh thị trường gồm cả lúc chần chừ giữa bấm nút và bấm Đặt lệnh.
// Trước mốc này nút Exness ghi "entry" của lệnh thị trường Fib→TT là entry KẾ HOẠCH chứ không phải giá sàn lúc bấm
// (sửa 12/12/2026 10:54 VN) → trượt tính ra gồm cả đoạn giá đã chạy qua entry. Số đo thị trường Exness cũ hơn thì bỏ.
const EXNESS_MARKET_REF_FROM = 1797045240000;
export const SLIP_ODD = 50; // |trượt| > 50% R = gần như chắc đã sửa giá / SL sau khi bấm — hiện nhưng không tính trung bình
const num = (v) => Number(String(v ?? "").replace(",", "."));
export function slipOf(t) {
  const sp = t && t.spreadInfo;
  const fill = num(t && t.fillPrice), ref = num(sp && sp.entry), sl = num(sp && sp.sl);
  if (!sp || !(fill > 0) || !(ref > 0) || !(sl > 0)) return null;
  if (sp.broker !== "think" && !sp.pend && !(Number(sp.at) >= EXNESS_MARKET_REF_FROM)) return null;
  const dist = Math.abs(ref - sl);
  if (!(dist > 0)) return null;
  const adverse = (t.direction === "sell" ? ref - fill : fill - ref);
  const pctR = (adverse / dist) * 100;
  return { fill, ref, adverse, pctR, inSpread: sp.spread > 0 ? adverse / sp.spread : null, pend: !!sp.pend, odd: Math.abs(pctR) > SLIP_ODD };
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
export function entryCostStats(trades) {
  const withSp = (trades || []).filter((t) => t && spreadPctOf(t) !== null);
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const slips = withSp.map((t) => slipOf(t)).filter((s) => s && !s.odd);
  const mk = slips.filter((s) => !s.pend).map((s) => s.pctR), pd = slips.filter((s) => s.pend).map((s) => s.pctR);
  const spreads = withSp.map(spreadPctOf);
  const totalR = (spreads.reduce((x, y) => x + y, 0) + slips.reduce((x, s) => x + s.pctR, 0)) / 100;
  return { n: withSp.length, spreadAvg: avg(spreads), slipN: slips.length, odd: withSp.filter((t) => { const s = slipOf(t); return s && s.odd; }).length,
    marketN: mk.length, marketAvg: avg(mk), pendN: pd.length, pendAvg: avg(pd), totalR };
}

// Chi phí vào lệnh theo từng mã: lệnh đã vào (spread + trượt, % R) + mọi lần bấm nút trong sổ đo (kể cả lần bị chặn /
// bấm rồi không vào). Xếp mã tốn nhất lên đầu; mã chỉ có lần bấm (chưa vào lệnh nào) xếp sau theo spread lúc bấm.
export const COST_MIN_SAMPLE = 5;
export function entryCostBySymbol(trades, log) {
  const m = new Map();
  const row = (k, label) => {
    if (!m.has(k)) m.set(k, { key: k, symbol: label, spreads: [], slips: [], odd: 0, press: [], blocked: 0 });
    return m.get(k);
  };
  for (const t of trades || []) {
    const sp = t ? spreadPctOf(t) : null;
    if (sp === null) continue;
    const r = row(symKey(t.symbol), t.symbol);
    r.symbol = t.symbol; // tên mã như trong nhật ký
    r.spreads.push(sp);
    const s = slipOf(t);
    if (s && s.odd) r.odd += 1; else if (s) r.slips.push(s.pctR);
  }
  for (const x of Array.isArray(log) ? log : []) {
    if (!x || !x.sym || !(Number(x.pct) >= 0)) continue;
    const r = row(symKey(x.sym), String(x.sym).toUpperCase());
    r.press.push(Number(x.pct));
    if (x.blk) r.blocked += 1;
  }
  const avg = (a) => (a.length ? a.reduce((p, q) => p + q, 0) / a.length : null);
  const sum = (a) => a.reduce((p, q) => p + q, 0);
  return [...m.values()].map((r) => {
    const spreadAvg = avg(r.spreads), slipAvg = avg(r.slips);
    return {
      key: r.key, symbol: r.symbol, n: r.spreads.length, spreadAvg, slipN: r.slips.length, slipAvg, odd: r.odd,
      costAvg: spreadAvg === null ? null : spreadAvg + (slipAvg || 0), totalR: (sum(r.spreads) + sum(r.slips)) / 100,
      pressN: r.press.length, pressAvg: avg(r.press), blocked: r.blocked,
    };
  }).sort((a, b) => (b.n > 0) - (a.n > 0) || (b.costAvg ?? b.pressAvg ?? 0) - (a.costAvg ?? a.pressAvg ?? 0));
}
