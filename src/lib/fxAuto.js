// Xu hướng Base / Quote + Điểm cấu trúc (ĐCT) tự điền cho lệnh FX từ MT5 (23/12/2026).
//
// Máy Mac (tradingview/_cdp/fx_xu_huong.mjs) tính lại chỉ báo "Xu Hướng Tự Động · CS" theo giá OANDA đúng phút khớp →
// function mt5-journal → app_data "fxCondLog". App ghép vào lệnh theo ticket, lấy đúng khung của lệnh.
//   · Chỉ điền ô CÒN TRỐNG; ô bạn đã chọn thì giữ nguyên.
//   · Điền một lần: lệnh có dấu fxAuto rồi thì thôi — xoá / sửa tay sau đó không bị điền lại. Lệnh đổi khung thì phần nào còn
//     y số máy được điền lại theo khung mới.
//   · Lệnh đã điền tay đủ cũng mang dấu fxAuto, vì số gấp khúc máy đọc chỉ có ở đó. Ô gấp khúc bạn tự bấm (gk trong fxCond) thì
//     máy không đụng tới — xem lib/fxKink.js.
//   · ĐCT = điểm "Cặp" như bảng của chỉ báo, lấy số dương, tính từ 4 ô ĐANG CHỌN; đồng mang ⚠️ thì Cấu trúc ×1 thay vì ×2.
//     Đúng cách ghi tay: khớp 70/77 lệnh từ 10/10 (bỏ luật ⚠️ chỉ còn 62). KHÔNG cộng điểm gấp khúc — điểm đó chỉ nằm ở chữ chìm.
//   · Sửa ô xu hướng thì ĐCT máy điền đổi theo; ĐCT bạn tự chọn thì để yên.
//
// Lệnh ghi tay trước 29/10/2026 không có ticket: số được tính bù một lần theo giờ vào đã ghi, dòng trong sổ mang id
// "0-<giây><2 số cặp>" và ghép theo cặp + đúng phút vào. Lệnh quên ghi giờ thì giờ đọc từ ảnh chart lúc vào, <giây> là lúc lệnh
// được ghi vào web. Riêng lệnh trước 10/10/2026 chấm ĐCT theo cách khác hẳn (dòng 🏆 ĐCT của bảng Currency Strength: có nửa điểm,
// lên tới 8) nên không so được với bây giờ → thay bằng số tính theo cách đang dùng, số cũ giữ ở structureScoreOld. Đây là chỗ
// DUY NHẤT máy thay số bạn đã ghi.
import { fxCondOf, fxFilled, fxPairOf } from "./fxStrength.js";

export const FX_LOG_KEY = "fxCondLog";
const isTrend = (v) => v === 1 || v === 0 || v === -1;
const blank = (v) => v === undefined || v === null || String(v).trim() === "";
export const tfKey = (v) => { const s = String(v || "").trim().toUpperCase(); return s === "D1" || s === "1D" ? "D" : s; };

// m = số máy tính của một đồng: [Cấu trúc, Ngắn hạn, ⚠️, hướng gấp khúc, số nến từ đỉnh / đáy]. ⚠️ chỉ có nghĩa khi Cấu trúc
// đang chọn trùng với máy. Dòng ghi trong ngày đầu chỉ có 3 số, máy Mac gửi lại đủ 5 sau.
const warned = (c, m) => !!m[2] && c.ct === m[0];
const coin = (c, m) => c.ct * (warned(c, m) ? 1 : 2) + c.nh;
const full = (c) => !!c && isTrend(c.ct) && isTrend(c.nh);
// ĐCT chấm theo cách cũ và chưa được thay
const OLD_SCORE_BEFORE = "2026-10-10";
const isOldScore = (t) => blank(t.ticket) && !blank(t.structureScore) && blank(t.structureScoreOld) && !!t.entryDate && t.entryDate < OLD_SCORE_BEFORE;
const scoreOf = (fc, a) => (fc && full(fc.b) && full(fc.q) ? String(Math.abs(coin(fc.b, a.b) - coin(fc.q, a.q))) : "");

const sameBoxes = (fc, a) => !!fc && [["b", a.b], ["q", a.q]].every(([k, m]) => fc[k] && fc[k].ct === m[0] && fc[k].nh === m[1]);

// Gắn số máy vào một lệnh; null = không có gì để làm
function fillOne(t, row) {
  const pair = fxPairOf(t.symbol);
  const tf = tfKey(t.timeframe);
  const m = row.tf[tf];
  if (!pair || pair.base + pair.quote !== row.sym || !m) return null;
  const old = autoOf(t);
  if (old && old.tf === tf) return old.b.length < m.b.length ? { ...t, fxAuto: { ...t.fxAuto, b: m.b, q: m.q } } : null;
  // old còn đó = lệnh vừa đổi khung: chỉ phần còn y số máy mới điền lại, phần bạn đã sửa hay xoá thì để yên
  const boxesDone = old ? !(old.boxes && sameBoxes(t.fxCond, old)) : fxFilled(t) === 4;
  const redo = !old && isOldScore(t);
  const scoreDone = old ? !scoreIsAuto(t, old) : !blank(t.structureScore) && !redo;
  const now = fxCondOf(t) || {};
  const side = (c, [ct, nh]) => ({
    ...(c && isTrend(c.gk) ? { gk: c.gk } : null),
    ct: !old && c && isTrend(c.ct) ? c.ct : ct, nh: !old && c && isTrend(c.nh) ? c.nh : nh,
  });
  const fxCond = boxesDone ? t.fxCond : { base: pair.base, quote: pair.quote, b: side(now.b, m.b), q: side(now.q, m.q) };
  const dct = scoreDone ? "" : scoreOf(fxCond, m);
  return {
    ...t, fxCond, structureScore: dct || t.structureScore, ...(redo && dct ? { structureScoreOld: String(t.structureScore) } : null),
    fxAuto: { sym: row.sym, at: row.at, tf, b: m.b, q: m.q, boxes: !boxesDone, dct }, // dct = số ĐCT máy ghi lần cuối
  };
}

// Lệnh không ticket → "EURUSD 1787045460", giờ Việt Nam. Quên ghi giờ thì tìm theo giây lệnh được ghi vào web trước (hôm đó có
// hai lệnh cùng cặp cũng không lẫn), rồi mới tới 12:00 ngày vào.
function timeKeys(t) {
  const pair = fxPairOf(t.symbol);
  if (!pair) return [];
  const entry = Date.parse(`${t.entryDate}T${t.entryTime || "12:00"}:00+07:00`) / 1000;
  return [blank(t.entryTime) ? Math.floor(t.createdAt / 1000) : 0, entry].filter(Boolean).map((at) => `${pair.base}${pair.quote} ${at}`);
}

// Trả danh sách mới (cùng mảng nếu không đổi gì)
export function attachFxCond(log, trades) {
  if (!Array.isArray(trades) || !Array.isArray(log) || !log.length) return trades;
  const byTicket = new Map();
  const byTime = new Map();
  log.forEach((r) => {
    if (!r || !r.id || !r.tf) return;
    const [login, ticket = ""] = String(r.id).split("-");
    if (login === "0") byTime.set(`${r.sym} ${ticket.slice(0, -2)}`, r);
    else byTicket.set(ticket, r);
  });
  let out = trades;
  trades.forEach((t, i) => {
    if (!t) return;
    const row = !blank(t.ticket) ? byTicket.get(String(t.ticket).trim())
      : byTime.size ? timeKeys(t).map((k) => byTime.get(k)).find(Boolean) : null;
    const next = row ? fillOne(t, row) : null;
    if (!next) return;
    if (out === trades) out = trades.slice();
    out[i] = next;
  });
  return out;
}

// Form đang mở mà máy vừa điền vào lệnh này trong danh sách → các ô cần đắp vào form (chỉ ô form còn trống), hoặc null
export function fxAutoPatch(t, saved) {
  const a = saved && saved.fxAuto;
  if (!a || t.fxAuto) return null;
  const next = fillOne(t, { sym: a.sym, at: a.at, tf: { [a.tf]: { b: a.b, q: a.q } } });
  return next && {
    fxCond: next.fxCond, structureScore: next.structureScore, fxAuto: next.fxAuto,
    ...(next.structureScoreOld ? { structureScoreOld: next.structureScoreOld } : null),
  };
}

// Số máy tính của lệnh — chỉ khi còn khớp symbol hiện tại
export function autoOf(t) {
  const a = t && t.fxAuto;
  const pair = fxPairOf(t && t.symbol);
  return a && pair && a.sym === pair.base + pair.quote && Array.isArray(a.b) && Array.isArray(a.q) ? { ...a, pair } : null;
}
const scoreIsAuto = (t, a) => !!a.dct && String(t.structureScore) === a.dct;

// Gọi sau khi sửa ô xu hướng trong form
export function fxFollowScore(t) {
  const a = autoOf(t);
  if (!a || !scoreIsAuto(t, a)) return t;
  const dct = scoreOf(fxCondOf(t), a);
  return dct && dct !== a.dct ? { ...t, structureScore: dct, fxAuto: { ...t.fxAuto, dct } } : t;
}

// "lúc khớp 17:59, khung H3" — lệnh ghi tay thì là lúc vào lệnh; nhật ký chưa ghi giờ vào thì không nêu giờ
export function fxAutoWhen(t) {
  const a = autoOf(t);
  if (!a) return "";
  const d = new Date(a.at * 1000);
  const when = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `${blank(t.entryTime) ? "trong ngày vào lệnh" : `${blank(t.ticket) ? "lúc vào lệnh" : "lúc khớp"} ${when}`}, khung ${a.tf}`;
}

// Dòng chú dưới bảng Sức mạnh đồng tiền
export function fxAutoNote(t) {
  const a = autoOf(t);
  if (!a || !a.boxes) return "";
  return `Máy ${blank(t.ticket) ? "tính lại" : "điền"} theo chỉ báo ${fxAutoWhen(t)}. ${sameBoxes(fxCondOf(t), a) ? "Thấy sai thì bấm chọn lại." : "Bạn đã sửa khác máy nên máy để yên."}`;
}

// Gợi ý dưới ô ĐCT khi số đang có là số máy điền
export function fxScoreNote(t) {
  const a = autoOf(t);
  const fc = a && fxCondOf(t);
  if (!fc || !scoreIsAuto(t, a)) return "";
  const warn = [["b", a.pair.base], ["q", a.pair.quote]].filter(([k]) => fc[k] && warned(fc[k], a[k])).map(([, code]) => code);
  return `Máy điền: điểm Cặp tính từ 4 ô xu hướng ở mục 1, lấy số dương, không cộng gấp khúc.${warn.length ? ` ${warn.join(" và ")} lúc đó có ⚠️ nên Cấu trúc chỉ tính ×1.` : ""}${blank(t.structureScoreOld) ? "" : ` Trước đây bạn ghi ${t.structureScoreOld}, theo cách tính cũ.`}`;
}

// Dòng ĐCT ở chi tiết lệnh
export const scoreText = (t) => (blank(t.structureScore) ? "—" : `${t.structureScore}${blank(t.structureScoreOld) ? "" : ` (cách cũ: ${t.structureScoreOld})`}`);

// Lệnh MT5 mới khớp mà máy chưa tính tới. Máy Mac chỉ tự lo lệnh trong 14 ngày gần nhất.
export function fxAutoComing(t) {
  if (!t || t.fxAuto || blank(t.ticket) || !fxPairOf(t.symbol)) return false;
  const at = Date.parse(`${t.entryDate}T00:00:00`);
  return Number.isFinite(at) && Date.now() - at < 14 * 86400000;
}
// … và bốn ô xu hướng còn thiếu: để trống cũng được
export const fxAutoWaiting = (t) => fxAutoComing(t) && fxFilled(t) !== 4;
