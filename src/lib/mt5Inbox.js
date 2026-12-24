// Lệnh mới khớp trên MT5 → lệnh trong nhật ký.
//
// EA KeoSLDuoiNen trên VPS gửi mỗi vị thế mới lên function `mt5-journal`, function cất vào
// app_data "mt5Inbox" (không ghi thẳng vào "trades": app đang mở sẽ ghi đè mất). App đọc hộp này
// lúc mở / quay lại tab, tạo lệnh, rồi ghi id đã nhận vào "mt5InboxSeen" — khoá riêng của app nên
// không tranh ghi với function. Xoá lệnh tạo ra thì nó không quay lại, vì id vẫn nằm trong Seen.
import { accountBalance, accountSyncsTime, accountTimeframes, brokerId, canonicalSymbol, emptyTrade, isForexSymbol, sessionFromTime, todayStr } from "./helpers.js";
import { buildPositions, withBrokerOutcome } from "./brokerCsv.js";
import { marketForAccount, marketTierList, marketUnitBase, pickedTier, thisWeekKey, RISK_SLACK } from "./capital.js";
import { sameCurrency } from "../../supabase/functions/_shared/currency.ts";

export const MT5_INBOX_KEY = "mt5Inbox";
export const MT5_SEEN_KEY = "mt5InboxSeen";

const pad = (n) => String(n).padStart(2, "0");

// Exness thêm hậu tố chữ thường theo loại tài khoản (EURUSDm, XAUUSDc) — bỏ đi cho khớp mã đã ghi.
export function mt5Symbol(raw, known) {
  const s = String(raw || "").trim().replace(/^([A-Z0-9.]{3,})[a-z]+$/, "$1");
  return canonicalSymbol(s, known);
}

// EA v2.97 gửi kèm gói khớp: kiểu lệnh, giá đặt, giá khớp, lot, SL, spread lúc báo — giữ nguyên trên lệnh (mt5Order) để
// nhật ký ghi "Vào bằng", trượt giá và Spread/SL cho cả lệnh đặt trên điện thoại (lib/spreadLog.js).
export function mt5OrderOf(item) {
  if (!item || item.event === "close") return null;
  const n = (v) => (Number(v) > 0 ? Number(v) : null);
  const o = { type: ["market", "limit", "stop"].includes(item.otype) ? item.otype : "", price: n(item.oprice), fill: n(item.price), lot: n(item.lot),
    sl: n(item.sl), spread: n(item.spread), spreadN: n(item.spreadN), setup: n(item.osetup), at: n(item.time) ? Number(item.time) * 1000 : null,
    login: String(item.login || "") };
  return o.type || o.spread || o.price ? o : null;
}

export function mt5Account(item, accounts) {
  const list = (accounts || []).filter((a) => a && a.name);
  const login = String(item.login || "").trim();
  const byLogin = login && list.find((a) => String(a.mt5Login || "").replace(/\D/g, "") === login);
  if (byLogin) return byLogin;
  // Chưa khai số MT5: thử tên đặt trên Exness trùng tên tài khoản trong app
  const name = String(item.accountName || "").trim().toLowerCase();
  return (name && list.find((a) => a.name.trim().toLowerCase() === name)) || null;
}

// Lệnh trong nhật ký đã ghi tay trước khi hộp kịp đổ về: cùng tài khoản, mã, chiều, ngày vào lệnh
// lệch không quá 1 ngày và chưa có ticket → gắn ticket vào lệnh đó thay vì đẻ thêm lệnh trùng.
function sameTrade(t, draft) {
  if (!t || t.ticket || !t.symbol || t.account !== draft.account || t.direction !== draft.direction) return false;
  if (canonicalSymbol(t.symbol).replace(/[^A-Z0-9]/g, "") !== draft.symbol.replace(/[^A-Z0-9]/g, "")) return false;
  if (!t.entryDate || !draft.entryDate) return false;
  return Math.abs(Date.parse(t.entryDate) - Date.parse(draft.entryDate)) <= 86400000;
}

// Lệnh đóng hẳn: các lần đóng của EA thành dòng "file sàn" rồi đi đúng đường của Đối chiếu Exness
// (withBrokerOutcome) — chốt bớt thành phần chốt, lần cuối thành ngày giờ thoát + lợi nhuận, phí riêng.
// Nhật ký đã có lợi nhuận (bạn tự điền) thì để nguyên.
function closeTrade(trade, item, acc) {
  const closes = (item.closes || []).filter((c) => c && Number(c.time) > 0);
  if (!closes.length) return trade;
  const rows = closes.map((c, i) => ({
    key: `${item.ticket}#${i}`, ticket: String(item.ticket), closeAt: new Date(Number(c.time) * 1000),
    lots: Number(c.lots) || null, originalSize: Number(item.volume) || null, profit: Number(c.profit),
    fees: i === closes.length - 1 ? Number(item.fees) || 0 : 0,
  }));
  const position = buildPositions(rows).get(String(item.ticket));
  if (!position) return trade;
  const next = withBrokerOutcome(trade, { ...position, fullyClosed: true }, accountSyncsTime(acc), todayStr());
  // Dấu riêng của MT5: khác brokerFilled (lưu một lần là gỡ), cái này giữ lệnh trong module
  // "đã đóng, chưa ghi xong" tới khi điền đủ.
  return next === trade ? trade : { ...next, mt5Closed: true };
}

// EA gửi kèm số tiền mất nếu chạm SL ban đầu (MT5 tự tính, đúng con số Exness hiện) → "Rủi ro (số tiền)".
// % quy theo gốc vốn của mảng trong bảng Đi vốn — cùng gốc với các nút mức % trong form; tài khoản chưa
// vào bảng thì theo số dư. Có mảng thì điền luôn ô Quản trị vốn. Lệnh đã có rủi ro (ghi tay, hoặc đã sửa)
// thì để nguyên.
function withMt5Risk(trade, item, acc, ctx) {
  const risk = Number(item.risk);
  if (!acc || !(risk > 0) || String(trade.riskAmount ?? "").trim()) return trade;
  const cur = acc.currency || "USD";
  // Khác loại tiền (VD tài khoản cent báo USC) thì không đoán quy đổi
  if (item.currency && !sameCurrency(item.currency, cur)) return trade;
  const m = marketForAccount(ctx.capitalPlan, acc.name, ctx.accounts, trade.symbol, trade.assetGroup);
  const base = m && sameCurrency(m.currency, cur) ? marketUnitBase(m) : accountBalance(acc, ctx.ledger || [], ctx.trades || []);
  let pct = base > 0 ? (risk / base) * 100 : null;
  let action = "";
  if (pct !== null && m && sameCurrency(m.currency, cur)) {
    // Lot làm tròn nên tiền thật lệch mức một chút (34,24$ trên gốc 3.000$ = 1,14% thay vì 1,2%) — gần
    // mức đi vốn nào (trong 15%) thì ghi đúng mức đó như khi bấm nút mức. Tiền giữ số thật để R đúng.
    const near = marketTierList(m).map((x) => x.pct).find((x) => Math.abs(pct - x) <= x * RISK_SLACK);
    if (near !== undefined) pct = near;
    // Quản trị vốn: vượt mức tuần này = Nâng vốn, còn lại = Giữ vốn. "Giảm risk" là quyết định có chủ ý
    // nên để bạn tự chọn.
    const week = pickedTier(ctx.capitalPlan, m.id, thisWeekKey(trade.entryDate || undefined)).pct;
    action = week !== null && pct > week * (1 + RISK_SLACK) ? "Nâng vốn" : "Giữ vốn";
  }
  const next = { ...trade, riskAmount: String(risk), riskPercent: pct === null ? trade.riskPercent : String(Number(pct.toFixed(2))) };
  if (action && !String(trade.riskAction || "").trim() && (ctx.riskActions || []).includes(action)) next.riskAction = action;
  return next;
}

function openDraft(item, acc, known, trades, resources) {
  const when = new Date((Number(item.time) || 0) * 1000);
  const valid = Number(item.time) > 0 && !Number.isNaN(when.getTime());
  const symbol = mt5Symbol(item.symbol, known);
  const draft = {
    ...emptyTrade(),
    id: brokerId(trades, "mt5", item.login, item.ticket),
    symbol,
    direction: item.side === "sell" ? "sell" : "buy",
    account: acc ? acc.name : "",
    timeframe: acc ? accountTimeframes(acc, trades).list[0] || "" : "",
    entryDate: valid ? `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}` : "",
    entryTime: valid && accountSyncsTime(acc) ? `${pad(when.getHours())}:${pad(when.getMinutes())}` : "",
    ticket: String(item.ticket || "").trim(),
    // Giá khớp thật (ThinkTrader gửi kèm; Exness lấy sau ở lịch sử SL của EA) → đo trượt giá (lib/spreadLog.js)
    fillPrice: item.price ? String(item.price) : "",
    ...(mt5OrderOf(item) ? { mt5Order: mt5OrderOf(item) } : {}),
    // Không khớp được tài khoản nào: giữ số MT5 + tên tài khoản bên sàn để thấy lệnh đi từ đâu (healMt5Accounts)
    ...(acc ? {} : { mt5Login: String(item.login || "").trim(), mt5Name: String(item.accountName || "").trim() }),
    // Còn cờ này thì mở form là chạy luồng vào lệnh như lệnh mới; lưu một lần là gỡ.
    mt5Draft: true,
  };
  const guess = draft.entryTime && isForexSymbol(symbol) ? sessionFromTime(draft.entryTime, draft.entryDate) : "";
  if (guess && (resources.sessions || []).includes(guess)) draft.session = guess;
  return draft;
}

function lostClose(t) {
  const blank = (v) => v === undefined || v === null || String(v).trim() === "";
  return !t.mt5Closed && !t.brokerFilled && blank(t.exitDate) && blank(t.profit) && !(t.partialExits || []).length;
}

// Trả { trades: danh sách mới, added: [lệnh tạo], linked: [lệnh gắn ticket], closed: [lệnh vừa đóng],
// filled: [lệnh chỉ được điền bù rủi ro], seen: id đã xử lý }.
// `extra` = { capitalPlan, ledger } để quy rủi ro ra %.
export function applyMt5Inbox(inbox, seen, trades, resources, extra = {}) {
  const seenSet = new Set(seen || []);
  const all = Array.isArray(inbox) ? inbox : [];
  const fresh = all.filter((x) => x && x.id && !seenSet.has(x.id));
  // Gói đóng đã nhận mà lệnh vẫn chưa đóng = một bản nhật ký cũ đang mở ở tab/máy khác đã lưu đè cả
  // danh sách lệnh lên lần đóng đó (04/11 mất 4 lệnh như vậy). Áp lại — miễn lệnh chưa có giờ thoát,
  // lợi nhuận, phần chốt nào (bạn chưa tự điền gì) và gói còn mới (14 ngày).
  const healFrom = Date.now() - 14 * 86400000;
  for (const x of all) {
    if (!x || x.event !== "close" || !seenSet.has(x.id) || !(Date.parse(x.receivedAt) > healFrom)) continue;
    const t = (trades || []).find((t) => t && String(t.ticket || "") === String(x.ticket || ""));
    if (t && lostClose(t)) fresh.push(x);
  }
  if (!fresh.length) return null;
  const known = new Set([...(resources.symbols || []), ...(trades || []).map((x) => x && x.symbol)].filter(Boolean).map((x) => String(x).toUpperCase()));
  let next = [...(trades || [])];
  const added = [];
  const linked = [];
  const closed = [];
  const filled = []; // chỉ điền bù rủi ro, không đổi gì khác
  const ctx = { ...extra, accounts: resources.accounts, riskActions: resources.riskActions, trades };
  // Gói vào lệnh trước, gói đóng lệnh sau — cùng một lượt có cả hai thì lệnh phải có rồi mới đóng được
  const order = (x) => (x.event === "close" ? 1 : 0);
  fresh.sort((a, b) => order(a) - order(b) || (Number(a.time) || 0) - (Number(b.time) || 0)).forEach((item) => {
    const ticket = String(item.ticket || "").trim();
    const acc = mt5Account(item, resources.accounts);
    const have = ticket ? next.find((t) => t && String(t.ticket || "") === ticket) : null;
    if (item.event === "close") {
      // Gói vào lệnh đã nhận mà không còn lệnh mang ticket này = bạn đã xoá nó — không đẻ lại
      if (!have && seenSet.has(`${item.login}-${ticket}`)) return;
      // Lỡ mất gói vào lệnh (lệnh vào rồi đóng trong lúc EA tắt): tạo lệnh luôn rồi đóng
      // Gói vào lệnh tới mà chưa có SL thì gói đóng (SL gắn trên lệnh gốc) vẫn điền bù được rủi ro
      const base = withMt5Risk(have || openDraft(item, acc, known, trades, resources), item, acc, ctx);
      const done = closeTrade(base, item, acc);
      if (have) {
        if (done !== have) next = next.map((t) => (t === have ? done : t));
        if (done !== base) closed.push(done);
        else if (done !== have) filled.push(done);
      } else {
        next.push(done);
        added.push(done);
        if (done !== base) closed.push(done);
      }
      return;
    }
    // Cùng ticket đã nằm trong nhật ký (nhận ở máy khác) thì thôi
    if (have) return;
    const draft = withMt5Risk(openDraft(item, acc, known, trades, resources), item, acc, ctx);
    const twin = next.find((t) => sameTrade(t, draft));
    if (twin) {
      next = next.map((t) => (t === twin ? withMt5Risk({ ...t, ticket: draft.ticket, fillPrice: t.fillPrice || draft.fillPrice, ...(draft.mt5Order && !t.mt5Order ? { mt5Order: draft.mt5Order } : {}) }, item, acc, ctx) : t));
      linked.push(twin);
      return;
    }
    next.push(draft);
    added.push(draft);
  });
  // Giữ Seen gọn: chỉ những id còn nằm trong hộp (function tự cắt hộp khi quá dài)
  const inboxIds = new Set((inbox || []).map((x) => x && x.id));
  return {
    trades: next, added, linked, closed, filled,
    seen: [...new Set([...(seen || []).filter((id) => inboxIds.has(id)), ...fresh.map((x) => x.id)])],
  };
}

// Lệnh từ MT5 mà chưa có tài khoản (số MT5 của lệnh không trùng "Số MT5" của tài khoản nào, tên tài khoản bên sàn cũng
// không trùng tên trong app — vd tài khoản demo / tài khoản mới chưa khai):
//   · ghi số MT5 + tên tài khoản bên sàn vào lệnh (mt5Login, mt5Name — lấy ở gói còn trong hộp chờ) để nhìn là biết;
//   · về sau khai Số MT5 đó ở trang Tài khoản thì lệnh TỰ NHẬN tài khoản + khung + rủi ro, mã lệnh cấp lại theo tài khoản.
// Trả danh sách mới (cùng mảng nếu không đổi gì).
export function healMt5Accounts(inbox, trades, resources, extra = {}) {
  if (!Array.isArray(trades)) return trades;
  const items = new Map();
  for (const x of Array.isArray(inbox) ? inbox : []) {
    const k = x && String(x.ticket || "").trim();
    if (k && (!items.has(k) || (items.get(k).event === "close" && x.event !== "close"))) items.set(k, x); // ưu tiên gói khớp
  }
  const ctx = { ...extra, accounts: resources.accounts, riskActions: resources.riskActions, trades };
  let out = trades;
  // Lệnh có ticket mà thiếu số của EA v2.97 (một tab chạy bản app cũ đã tạo lệnh): bù từ gói còn trong hộp chờ
  trades.forEach((t, i) => {
    if (!t || !String(t.ticket || "").trim() || t.mt5Order) return;
    const item = items.get(String(t.ticket).trim());
    const ord = mt5OrderOf(item);
    if (!ord) return;
    if (out === trades) out = trades.slice();
    out[i] = { ...t, mt5Order: ord, fillPrice: String(t.fillPrice ?? "").trim() ? t.fillPrice : item.price ? String(item.price) : t.fillPrice };
  });
  const base = out;
  base.forEach((t, i) => {
    if (!t || !String(t.ticket || "").trim() || String(t.account || "").trim()) return;
    const item = items.get(String(t.ticket).trim());
    const login = String(t.mt5Login || (item && item.login) || "").trim();
    const name = String(t.mt5Name || (item && item.accountName) || "").trim();
    if (!login && !name) return;
    let nt = t;
    if (String(t.mt5Login || "") !== login || String(t.mt5Name || "") !== name) nt = { ...nt, mt5Login: login, mt5Name: name };
    const acc = mt5Account({ login, accountName: name }, resources.accounts);
    if (acc) {
      nt = { ...nt, account: acc.name, timeframe: nt.timeframe || accountTimeframes(acc, trades).list[0] || "", code: "" };
      if (item) nt = withMt5Risk(nt, item, acc, ctx);
    }
    if (nt !== t) { if (out === base) out = base.slice(); out[i] = nt; }
  });
  return out;
}
