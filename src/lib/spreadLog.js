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
