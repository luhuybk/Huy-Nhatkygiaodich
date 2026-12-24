// Vào lại sau khi bị quét có đáng không — trang "Kỳ vọng & R" (components/Reentry.jsx).
// Cặp = lệnh vào lại + lệnh ngay trước nó. Máy tự ghép (reentryCandidates); lệnh nào người dùng đã chọn "Vào lại của" ở form
// thì theo người dùng. Ngoài kết quả từng lệnh còn đo giá vào lại tốt hay xấu hơn giá cũ (priceGains):
//   · HỆ SỐ R = khoảng SL lệnh trước ÷ khoảng SL lệnh vào lại: SL ngắn hơn thì cùng một đoạn giá chạy được nhiều R hơn
//     (lệnh trước 5R, hệ số ×2 → vào lại 10R);
//   · "nếu giữ giá cũ": cùng điểm thoát của lệnh vào lại nhưng tính theo entry + SL của lệnh trước được mấy R.
// Giá vào + SL ban đầu: giá khớp thật / số đo lúc bấm nút (lib/spreadLog.js), thiếu thì lịch sử SL của EA (slHist).
import { computeResult } from "./helpers.js";

const num = (v) => Number(String(v ?? "").replace(",", "."));
const symK = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^(\w{6,})M$/, "$1");
const sideKey = (t) => `${symK(t.symbol)}|${t.direction === "sell" ? "s" : "b"}`;
const when = (t) => `${t.entryDate || ""} ${t.entryTime || ""} ${String(t.createdAt || "")}`;
const gapDays = (prev, cur) => (Date.parse(`${cur.entryDate}T00:00:00Z`) - Date.parse(`${prev.exitDate}T00:00:00Z`)) / 86400000;
const rrOf = (t) => { const r = computeResult(t); return r.status === "closed" && r.rr !== null && Number.isFinite(r.rr) ? r.rr : null; };

// hist = Map(ticket → slHist). Trả { entry, sl, dist } hoặc null (thiếu giá / SL đã không còn ở bên lỗ).
export function tradePrices(t, hist) {
  const sp = (t && t.spreadInfo) || {};
  const h = hist && t && t.ticket ? hist.get(String(t.ticket)) : null;
  const mo = (t && t.mt5Order) || {};
  const entry = num(t && t.fillPrice) > 0 ? num(t.fillPrice) : num(mo.fill) > 0 ? num(mo.fill) : h && num(h.open) > 0 ? num(h.open) : num(sp.entry) > 0 ? num(sp.entry) : null;
  let sl = num(sp.sl) > 0 ? num(sp.sl) : num(mo.sl) > 0 ? num(mo.sl) : null;
  if (sl === null && h && Array.isArray(h.entries)) {
    const first = h.entries.filter((e) => e && num(e.old) > 0).sort((a, b) => (a.bar || 0) - (b.bar || 0))[0];
    if (first) sl = num(first.old);
  }
  if (!entry || !sl) return null;
  const sell = t.direction === "sell";
  if (sell ? !(sl > entry) : !(sl < entry)) return null;
  return { entry, sl, dist: Math.abs(entry - sl) };
}

// Cặp máy tự ghép: cùng tài khoản + mã + chiều, lệnh trước đóng lỗ / hoà / lãi nhẹ (≤ 0,3R — bị quét), lệnh sau vào trong vòng
// `days` ngày kể từ ngày lệnh trước đóng. Mới nhất trước.
export function reentryCandidates(trades, inScope = () => true, days = 5) {
  const list = (trades || []).filter((t) => t && t.symbol && t.entryDate);
  const groups = new Map();
  for (const t of list) {
    const k = `${t.account}|${sideKey(t)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const out = [];
  for (const g of groups.values()) {
    g.sort((a, b) => when(a).localeCompare(when(b)));
    for (let i = 1; i < g.length; i++) {
      const prev = g[i - 1], cur = g[i];
      if (cur.reentryOf || !prev.exitDate || !inScope(cur)) continue;
      const rr = rrOf(prev);
      if (rr === null || rr > 0.3) continue;
      const gap = gapDays(prev, cur);
      if (!(gap >= 0 && gap <= days)) continue;
      // Cùng ngày thì xem cả giờ: lệnh trước còn đang chạy mà vào thêm là nhồi lệnh, không phải vào lại.
      if (gap === 0 && cur.entryTime && prev.exitTime && cur.entryTime < prev.exitTime) continue;
      out.push({ prev, cur, gap });
    }
  }
  return out.sort((a, b) => when(b.cur).localeCompare(when(a.cur)));
}

// Mọi cặp trong phạm vi đang xem, mới nhất trước: [{ prev, cur, gap, manual, on }]. off = id các lệnh đã bấm "Không phải vào
// lại": vẫn trả về để bấm lại được, nhưng on = false nên không tính. Đã nối tay thì luôn tính, kể cả khi lệnh trước đã bị xóa.
export function reentryPairs(trades, off, inScope = () => true) {
  const byId = new Map((trades || []).filter(Boolean).map((t) => [t.id, t]));
  const no = new Set(off);
  const manual = [...byId.values()].filter((t) => t.reentryOf && t.reentryOf !== t.id && inScope(t)).map((cur) => {
    const prev = byId.get(cur.reentryOf) || null;
    return { prev, cur, gap: prev && gapDays(prev, cur), manual: true, on: true };
  });
  return [...manual, ...reentryCandidates(trades, inScope).map((x) => ({ ...x, manual: false, on: !no.has(x.cur.id) }))]
    .sort((a, b) => when(b.cur).localeCompare(when(a.cur)));
}

// Các cặp có đủ giá vào + SL của cả hai lệnh và lệnh vào lại đã đóng: [{ cur, rr, ifOld, gain, ratio }]. Nối tay thì có thể khác mã
// hay ngược chiều, giá hai bên không so được nên bỏ qua.
export function priceGains(pairs, hist) {
  return pairs.flatMap(({ prev, cur }) => {
    const rr = rrOf(cur), a = prev && tradePrices(prev, hist), b = tradePrices(cur, hist);
    if (rr === null || !a || !b || sideKey(prev) !== sideKey(cur)) return [];
    const dir = cur.direction === "sell" ? -1 : 1;
    const exit = b.entry + dir * rr * b.dist; // điểm thoát quy đổi của lệnh vào lại
    const ifOld = (dir * (exit - a.entry)) / a.dist;
    return [{ cur, rr, ifOld, gain: rr - ifOld, ratio: a.dist / b.dist }];
  });
}
