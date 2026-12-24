// Thị trường chung máy tự điền cho lệnh cổ phiếu (24/12/2026): chỉ số Trên / Dưới EMA21 + 2 món vĩ mô.
//
// Máy chủ (supabase/functions/_shared/marketGate.ts, chạy cùng bot nhắc việc) tính sẵn từng phiên đã đóng → app_data
// "marketGateLog". App tra theo ngày giờ vào lệnh và điền vào lệnh:
//   · Đọc PHIÊN LIỀN TRƯỚC lúc vào lệnh (giá đóng cửa đã chốt) — không nhìn trước, nên thống kê "cổng mở / đóng" không bị
//     đẹp giả. Ghost Mode trên chart thì chạy theo giá đang nhảy: ngày chỉ số cắt qua EMA21 trong phiên, hai bên có thể khác.
//   · Chỉ điền ô CÒN TRỐNG; ô bạn đã bấm thì giữ nguyên.
//   · Điền một lần: lệnh có dấu gateAuto rồi thì thôi — bấm bỏ / bấm khác sau đó không bị điền lại. Đổi ngày vào hay đổi
//     tài khoản (sang chỉ số khác) thì ô nào còn y số máy được điền lại theo phiên mới.
//   · Lệnh đã bấm tay đủ cũng mang dấu gateAuto: để form chỉ ra chỗ bạn ghi khác máy.
import { EMA_ABOVE, EMA_BELOW, MACRO_KINDS, macroGate, marketRegimesOf, REGIME_NONE, regimeMacro, tradeRegime } from "./marketRegime.js";

export const GATE_LOG_KEY = "marketGateLog";
export const normGateLog = (v) => (v && typeof v === "object" && !Array.isArray(v) && v.us && v.vn && v.at > 0 ? v : null);

const MAX_GAP_DAYS = 12; // nghỉ Tết dài nhất ~9 ngày; xa hơn thế là sổ thiếu nến → không điền
const sortedKeys = new WeakMap();
function keysOf(map) {
  let k = sortedKeys.get(map);
  if (!k) { k = Object.keys(map).sort(); sortedKeys.set(map, k); }
  return k;
}
// Phiên gần nhất TRƯỚC ngày `day`: [ngày, dòng] hoặc null
function before(map, day) {
  const keys = keysOf(map);
  let lo = 0, hi = keys.length - 1, hit = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (keys[mid] < day) { hit = mid; lo = mid + 1; } else hi = mid - 1; }
  if (hit < 0) return null;
  const d = keys[hit];
  return (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86400000 > MAX_GAP_DAYS ? null : [d, map[d]];
}
const hhmm = (v) => (/^\d{1,2}:\d{2}/.test(String(v || "")) ? String(v).slice(0, 5).padStart(5, "0") : "");
// Ngày theo lịch New York của lúc vào lệnh. Giờ trong nhật ký là giờ Việt Nam, đi trước New York 11–12 tiếng: lệnh khớp
// 03:30 sáng thứ Ba (giờ VN) vẫn là phiên thứ Hai của Mỹ. Không ghi giờ thì coi như vào trong phiên tối cùng ngày.
export function usDay(t) {
  const time = hhmm(t.entryTime);
  if (!time) return t.entryDate;
  const ms = Date.parse(`${t.entryDate}T${time}:00Z`);
  return Number.isFinite(ms) ? new Date(ms - 12 * 3600000).toISOString().slice(0, 10) : t.entryDate;
}

// Chỉ số của lệnh có phải đúng cái sổ đang tính không (S&P 500 / VN-Index). Chỉ số khác (VD Nasdaq) thì chỉ điền vĩ mô.
const indexKnown = (regime, kind) => (kind === "us" ? /s&p|spx|sp500/i : /vn/i).test(`${regime.id} ${regime.name}`);

// Máy đọc gì cho lệnh này: { key, d, side, gap, m } hoặc null (chưa có sổ / sổ chưa tới phiên cần / lệnh không thuộc chỉ số nào)
export function gateReading(log, t, regime) {
  const kind = regimeMacro(regime);
  if (!log || !kind || !t || !/^\d{4}-\d{2}-\d{2}$/.test(String(t.entryDate || ""))) return null;
  const day = kind === "us" ? usDay(t) : t.entryDate;
  // Sổ phải được tính SAU khi phiên liền trước chốt: Mỹ chốt chậm nhất 17:00 New York, tức trước nửa đêm New York;
  // Việt Nam cần cả phiên Mỹ đêm qua, chốt chậm nhất 05:00 sáng giờ VN.
  const need = Date.parse(kind === "us" ? `${day}T00:00:00-05:00` : `${day}T05:30:00+07:00`);
  if (!(log.at >= need)) return null;
  const us = before(log.us, day);
  if (!us) return null;
  if (kind === "us") {
    const known = indexKnown(regime, kind);
    return { key: `${regime.id}|${us[0]}`, d: us[0], side: known ? (us[1][0] ? "above" : "below") : null, gap: known ? us[1][4] : null, m: { credit: !!us[1][2], dxy: !!us[1][3] } };
  }
  const vn = before(log.vn, day);
  if (!vn) return null;
  const known = indexKnown(regime, kind);
  return { key: `${regime.id}|${vn[0]}|${us[0]}`, d: vn[0], side: known ? (vn[1][0] ? "above" : "below") : null, gap: known ? vn[1][1] : null, m: { spx: !!us[1][1], dxy: !!us[1][3] } };
}

const sideId = (side) => (side === "above" ? EMA_ABOVE : side === "below" ? EMA_BELOW : "");

// Gắn số máy vào một lệnh; null = không có gì để làm
export function fillGate(t, log, regimes, accounts) {
  if (!t || !log) return null;
  if (t.marketCond && t.marketCond.regimeId === REGIME_NONE) return null;
  const regime = tradeRegime(t, regimes, accounts);
  const r = regime ? gateReading(log, t, regime) : null;
  if (!r) return null;
  const old = t.gateAuto;
  if (old && old.key === r.key) return null;
  const kind = regimeMacro(regime);
  const items = MACRO_KINDS[kind].items;
  const curState = t.marketCond && t.marketCond.regimeId === regime.id ? t.marketCond.stateId || "" : "";
  const curMacro = t.macroCond && t.macroCond.regimeId === regime.id && t.macroCond.kind === kind ? t.macroCond : null;
  // Ô đang trống, hoặc còn y số máy điền lần trước (lệnh vừa đổi ngày / đổi chỉ số) → điền; ô bạn đã bấm thì để yên
  const stale = old && old.regime === regime.id ? old : null;
  const want = sideId(r.side);
  const fillSide = !!want && (!curState || (!!stale && stale.f[0] && curState === stale.state));
  const fills = items.map((x, i) => typeof (curMacro || {})[x.id] !== "boolean" || (!!stale && stale.f[i + 1] && curMacro[x.id] === stale.m[x.id]));
  const macro = { regimeId: regime.id, kind };
  items.forEach((x, i) => { if (fills[i]) macro[x.id] = r.m[x.id]; else macro[x.id] = curMacro[x.id]; });
  return {
    ...t,
    marketCond: fillSide ? { regimeId: regime.id, stateId: want } : t.marketCond && t.marketCond.regimeId === regime.id ? t.marketCond : { regimeId: regime.id, stateId: "" },
    macroCond: macro,
    // f = ô nào máy điền: [Trên / Dưới, món 1, món 2]
    gateAuto: { key: r.key, regime: regime.id, d: r.d, state: want, gap: r.gap, m: r.m, f: [fillSide, ...fills] },
  };
}

// Trả danh sách mới (cùng mảng nếu không đổi gì)
export function attachGate(log, trades, resources) {
  if (!log || !Array.isArray(trades) || !resources) return trades;
  const regimes = marketRegimesOf(resources);
  if (!regimes.length) return trades;
  let out = trades;
  trades.forEach((t, i) => {
    const next = t ? fillGate(t, log, regimes, resources.accounts) : null;
    if (!next) return;
    if (out === trades) out = trades.slice();
    out[i] = next;
  });
  return out;
}

// Số máy của lệnh — chỉ khi còn đúng chỉ số đang ghi
export function gateAutoOf(t, regime) {
  const a = t && t.gateAuto;
  return a && regime && a.regime === regime.id && a.m ? a : null;
}
const dm = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const gapText = (g) => (typeof g === "number" ? `, cách ${g > 0 ? "+" : ""}${String(g).replace(".", ",")}%` : "");

// Dòng chú dưới hai nút + 2 món vĩ mô: máy đọc gì, bạn có ghi khác không
export function gateAutoNote(t, regime, side) {
  const a = gateAutoOf(t, regime);
  const kind = regimeMacro(regime);
  if (!a || !kind) return "";
  const items = MACRO_KINDS[kind].items;
  const m = t.macroCond && t.macroCond.regimeId === regime.id && t.macroCond.kind === kind ? t.macroCond : {};
  const idx = a.state ? `${regime.name} ${a.state === EMA_ABOVE ? "trên" : "dưới"} EMA21${gapText(a.gap)}` : "";
  const mac = items.map((x) => `${x.label.replace(/ \(.*\)| xu hướng/g, "")} ${a.m[x.id] ? "✔" : "✘"}`).join(" · ");
  const diff = (a.state && side && sideId(side) !== a.state) || items.some((x) => typeof m[x.id] === "boolean" && m[x.id] !== a.m[x.id]);
  return `Máy đọc theo giá đóng cửa phiên ${dm(a.d)} (phiên liền trước lúc vào lệnh): ${[idx, mac].filter(Boolean).join(" · ")}. ${diff ? "Bạn đang ghi khác máy — máy để yên." : "Thấy khác với Ghost Mode lúc vào thì bấm chọn lại."}`;
}

// Cổng LÚC NÀY của một chỉ số — cho bảng "Cách đi vốn" ở trang Thị trường chung. Lấy PHIÊN MỚI NHẤT ĐÃ ĐÓNG trong sổ
// (sổ chỉ chứa nến đã đóng), tức đúng thứ mà lệnh kế tiếp sẽ được điền. Trả { d, side, gap, m, n, open, row } hoặc null
// khi sổ chưa có / sổ cũ quá / chỉ số không thuộc sổ. row: dòng của bảng cổng đang đúng — "below" | "a0" | "a1" | "a2".
export function gateNow(log, regime, now = Date.now()) {
  const kind = regimeMacro(regime);
  if (!log || !kind || !indexKnown(regime, kind)) return null;
  const last = (map) => { const k = keysOf(map); return k.length ? k[k.length - 1] : null; };
  const usD = last(log.us);
  const d = kind === "us" ? usD : last(log.vn);
  if (!usD || !d || (now - Date.parse(`${d}T00:00:00Z`)) / 86400000 > MAX_GAP_DAYS) return null;
  const us = log.us[usD];
  const above = !!(kind === "us" ? us[0] : log.vn[d][0]);
  const m = kind === "us" ? { credit: !!us[2], dxy: !!us[3] } : { spx: !!us[1], dxy: !!us[3] };
  const n = MACRO_KINDS[kind].items.filter((x) => m[x.id]).length;
  return { d, side: above ? "above" : "below", gap: kind === "us" ? us[4] : log.vn[d][1], m, n, open: above && macroGate(kind, n), row: above ? `a${n}` : "below" };
}
