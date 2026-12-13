// Re-entry (lệnh vào lại) có đáng không — trang "Kỳ vọng & R".
// Chuỗi = lệnh gốc + các lệnh "Vào lại của" nó (ô ở form lệnh, mã H4-26-001 → .2 .3). Đo:
//   · R của lệnh gốc, R của từng lệnh vào lại, R cả chuỗi — vào lại đã thêm hay bớt bao nhiêu R;
//   · HỆ SỐ R = khoảng SL lệnh gốc ÷ khoảng SL lệnh vào lại: vào lại ở giá tốt hơn, SL ngắn hơn thì cùng một đoạn giá
//     chạy được nhiều R hơn (gốc 5R, hệ số ×2 → vào lại 10R);
//   · "nếu vẫn là entry gốc": cùng điểm thoát của lệnh vào lại nhưng tính theo entry + SL của lệnh gốc được mấy R
//     → phần R có được NHỜ entry tốt hơn = R thật − R đó.
// Giá vào + SL ban đầu: giá khớp thật / số đo lúc bấm nút (lib/spreadLog.js), thiếu thì lịch sử SL của EA (slHist).
import { computeResult } from "./helpers.js";

const num = (v) => Number(String(v ?? "").replace(",", "."));
const symK = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^(\w{6,})M$/, "$1");
const when = (t) => `${t.entryDate || ""} ${t.entryTime || ""} ${String(t.createdAt || "")}`;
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

export function reentryChains(trades, hist, inScope = () => true) {
  const list = (trades || []).filter(Boolean);
  const byId = new Map(list.map((t) => [t.id, t]));
  const rootOf = (t) => { let x = t; for (let k = 0; k < 12 && x && x.reentryOf && byId.has(x.reentryOf); k++) x = byId.get(x.reentryOf); return x; };
  const groups = new Map();
  for (const t of list) {
    if (!t.reentryOf || !byId.has(t.reentryOf)) continue;
    const root = rootOf(t);
    if (!root || root === t) continue;
    if (!groups.has(root.id)) groups.set(root.id, { root, res: [] });
    groups.get(root.id).res.push(t);
  }
  const chains = [...groups.values()].filter((g) => inScope(g.root)).map((g) => {
    const rootR = rrOf(g.root), rootP = tradePrices(g.root, hist), dir = g.root.direction === "sell" ? -1 : 1;
    const res = g.res.sort((a, b) => when(a).localeCompare(when(b))).map((t) => {
      const rr = rrOf(t), p = tradePrices(t, hist);
      const x = { t, rr, ratio: null, ifRoot: null, gain: null };
      if (p && rootP) {
        x.ratio = rootP.dist / p.dist;
        if (rr !== null) {
          const exitEq = p.entry + dir * rr * p.dist; // điểm thoát quy đổi của lệnh vào lại
          x.ifRoot = (dir * (exitEq - rootP.entry)) / rootP.dist;
          x.gain = rr - x.ifRoot;
        }
      }
      return x;
    });
    const closedRe = res.filter((x) => x.rr !== null);
    const reR = closedRe.reduce((s, x) => s + x.rr, 0);
    return { root: g.root, rootR, res, reR, done: rootR !== null && closedRe.length === res.length, totalR: (rootR || 0) + reR };
  }).sort((a, b) => when(b.root).localeCompare(when(a.root)));

  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const roots = chains.map((c) => c.rootR).filter((v) => v !== null);
  const reAll = chains.flatMap((c) => c.res).filter((x) => x.rr !== null);
  const gains = reAll.map((x) => x.gain).filter((v) => v !== null);
  const ratios = chains.flatMap((c) => c.res).map((x) => x.ratio).filter((v) => v !== null);
  return {
    chains,
    stats: {
      n: chains.length, reN: chains.reduce((s, c) => s + c.res.length, 0),
      rootAvg: avg(roots), reAvg: avg(reAll.map((x) => x.rr)), reWin: reAll.length ? reAll.filter((x) => x.rr > 0).length / reAll.length : null,
      chainAvg: avg(chains.filter((c) => c.done).map((c) => c.totalR)), added: reAll.reduce((s, x) => s + x.rr, 0),
      rootSum: roots.reduce((s, v) => s + v, 0), gainSum: gains.length ? gains.reduce((s, v) => s + v, 0) : null, gainN: gains.length,
      ratioAvg: avg(ratios),
    },
  };
}

// Cặp lệnh trông như vào lại mà chưa nối: cùng tài khoản + mã + chiều, lệnh trước đóng lỗ / hoà / lãi nhẹ (≤ 0,3R — bị
// quét), lệnh sau vào trong vòng `days` ngày kể từ ngày lệnh trước đóng. Mới nhất trước.
export function reentryCandidates(trades, inScope = () => true, days = 5) {
  const list = (trades || []).filter((t) => t && t.symbol && t.entryDate);
  const parents = new Set(list.map((t) => t.reentryOf).filter(Boolean));
  const groups = new Map();
  for (const t of list) {
    const k = `${t.account}|${symK(t.symbol)}|${t.direction === "sell" ? "s" : "b"}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const out = [];
  const day = (s) => Date.parse(`${s}T00:00:00Z`);
  for (const g of groups.values()) {
    g.sort((a, b) => when(a).localeCompare(when(b)));
    for (let i = 1; i < g.length; i++) {
      const prev = g[i - 1], cur = g[i];
      if (cur.reentryOf || !prev.exitDate || !inScope(cur)) continue;
      const rr = rrOf(prev);
      if (rr === null || rr > 0.3) continue;
      const gap = (day(cur.entryDate) - day(prev.exitDate)) / 86400000;
      if (!(gap >= 0 && gap <= days)) continue;
      out.push({ prev, cur, prevR: rr, gap, prevIsParent: parents.has(prev.id) });
    }
  }
  return out.sort((a, b) => when(b.cur).localeCompare(when(a.cur)));
}
