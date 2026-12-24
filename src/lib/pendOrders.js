// Lệnh chờ trên MT5: phần tính cho mục ⏳ Lệnh chờ ở trang SL hiện tại (EA).
// Nguồn: app_data "mt5Pending:<số MT5>" do EA KeoSLDuoiNen gửi mỗi khi danh sách đổi, không đổi thì 5 phút một lần:
//   { login, accountName, at (giây UTC), orders: [{ ticket, symbol, type, price, sl, tp, lot, setup, exp, digits, bid, ask }] }
// Luật của EA với lệnh chưa khớp (PendOne trong mt5-keo-sl/KeoSLDuoiNen.mq5, bản 3.02 — đổi bên đó thì đổi cả đây):
//   · chỉ lệnh Limit có SL; nến chứa lúc đặt để yên, từ nến sau mới xét
//   · SL theo 2 nến tốt hơn SL đang đặt → dời ngay trên lệnh chờ, lot giữ nguyên nên khớp mà thua thì mất ít hơn 1R
//   · SL đó đã qua giá chờ → tự huỷ lệnh; lúc đặt mà đã vậy sẵn thì chỉ nhắc
import { nextRecheck, normTf } from "../../supabase/functions/_shared/alertRecheck.ts";
import { watchable } from "../../supabase/functions/_shared/eaWatch.ts";
import { shortSymbol } from "../../supabase/functions/_shared/mt5Fill.ts";
import { accountTimeframes } from "./helpers.js";
import { pendFirstSl } from "./spreadLog.js";

export const PENDING_PREFIX = "mt5Pending:";
const STALE_MS = 15 * 60 * 1000; // EA gửi 5 phút một lần, lỡ quá 3 lượt là đang tắt / mất mạng
const FX = new Set(["USD", "EUR", "GBP", "JPY", "CHF", "CAD", "AUD", "NZD", "SGD", "HKD", "NOK", "SEK", "DKK", "PLN", "MXN", "ZAR", "TRY", "CNH", "HUF", "CZK"]);
const isPair = (s) => /^[A-Z]{6}$/.test(s) && FX.has(s.slice(0, 3)) && FX.has(s.slice(3));

// Khung EA dùng cho lệnh: ghi trong lệnh hẹn → lần EA báo mới nhất ở chính mã đó → ở lệnh khác của tài khoản → khung khai ở mục
// Tài khoản, để trống thì khung của lệnh gần nhất. Dòng bar = 0 (mốc khớp) do máy chủ ghi khung theo mục Tài khoản nên không tính là EA báo.
function tfOf(o, login, { plan, slRows, accounts, trades }) {
  if (plan && normTf(plan.tf)) return normTf(plan.tf);
  const mine = (slRows || []).filter((r) => r && r.login === login && r.bar > 0 && r.tf).sort((a, b) => b.bar - a.bar);
  const last = mine.find((r) => shortSymbol(r.symbol) === shortSymbol(o.symbol)) || mine[0];
  if (last) return normTf(last.tf) || String(last.tf);
  const acc = (accounts || []).find((a) => a && String(a.mt5Login || "").replace(/\D/g, "") === login);
  return accountTimeframes(acc, trades).list.map(normTf).find(Boolean) || null;
}

// Lần EA xét SL kế tiếp. skip = đang trong nến chứa lúc đặt, EA để yên nên chờ thêm một nến.
// null = không tính trước được (chưa rõ khung, khung dưới H1; cổ phiếu ở khung dưới D: EA chỉ dựng nến có giao dịch).
export function pendNextCheck(o, tf, now) {
  const sym = shortSymbol(o.symbol);
  if (!normTf(tf) || (tf !== "D" && !watchable(o.symbol))) return null;
  const first = nextRecheck(tf, o.setup * 1000, sym).close;
  if (now < first) return { at: nextRecheck(tf, first, sym).close, skip: first };
  return { at: nextRecheck(tf, now, sym).close, skip: 0 };
}

// Giá còn cách mức chờ bao xa, theo giá lúc EA gửi. Lệnh mua khớp ở giá Mua (ask), lệnh bán khớp ở giá Bán (bid).
export function pendGap(o) {
  const buy = o.type.startsWith("buy"), px = buy ? o.ask : o.bid;
  if (!(px > 0)) return null;
  const away = buy === o.type.includes("stop") ? o.price - px : px - o.price;
  const s = shortSymbol(o.symbol);
  return { away, pips: isPair(s) ? away / 10 ** -(o.digits === 3 || o.digits === 5 ? o.digits - 1 : o.digits) : null, pct: (away / px) * 100, px };
}

export function pendRow(o, login, { log, plans, slRows, accounts, trades, now }) {
  const side = o.type.startsWith("buy") ? "buy" : "sell", limit = o.type === "buy_limit" || o.type === "sell_limit";
  const plan = (plans || []).find((p) => p && String(p.ticket || "") === String(o.ticket) && String(p.login) === login) || null;
  const first = (plan && Number(plan.sl) > 0 ? Number(plan.sl) : null) ?? pendFirstSl(log, { login, symbol: o.symbol, side, price: o.price, setup: o.setup, digits: o.digits });
  const hasSl = o.sl > 0, full = first ? Math.abs(o.price - first) : 0;
  const tf = tfOf(o, login, { plan, slRows, accounts, trades });
  const half = 0.6 * 10 ** -(o.digits || 5);
  const tighter = side === "buy" ? o.sl - first : first - o.sl; // > 0 = SL đã gần giá chờ hơn lúc đặt
  return {
    ...o, login, side, limit, plan, first, hasSl, tf,
    moved: !!first && hasSl && tighter > half, wider: !!first && hasSl && tighter < -half,
    left: full > 0 && hasSl ? Math.abs(o.price - o.sl) / full : null,
    managed: limit && hasSl, next: limit && hasSl ? pendNextCheck(o, tf, now) : null, gap: pendGap(o),
  };
}

// Mỗi tài khoản một nhóm: lệnh gần khớp nhất lên trước. stale = EA lâu rồi không gửi, danh sách có thể đã cũ. So với lúc web tải được
// danh sách (loadedAt), không so với bây giờ: web mất mạng hay tab ngủ lâu thì lỗi không phải ở EA.
export function pendAccounts(lists, hide, loadedAt) {
  return (lists || []).filter((a) => a && a.login && Array.isArray(a.orders) && !(hide || []).includes(String(a.login)))
    .map((a) => ({ login: String(a.login), accountName: a.accountName || "", at: (Number(a.at) || 0) * 1000, stale: loadedAt - (Number(a.at) || 0) * 1000 > STALE_MS, orders: a.orders.filter((o) => o && o.ticket && o.price > 0 && o.type) }));
}
export const pendCount = (lists, hide) => pendAccounts(lists, hide, 0).reduce((n, a) => n + a.orders.length, 0);
