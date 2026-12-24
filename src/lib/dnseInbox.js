// Lệnh khớp trên DNSE (chứng khoán VN) → lệnh trong nhật ký, tự động.
//
// Lệnh khớp vào app_data "dnseInbox" qua function `dnse-sync`:
//   - đường chính (từ 06/12/2026): email "Báo cáo khớp lệnh" DNSE gửi ~16:10 ngày có lệnh → tác vụ Claude
//     `dnse-email` 16:30 T2–T6 đọc file Excel → scripts/dnse-email.mjs → dnse-sync ?push=1 (có phí + thuế,
//     không có giờ khớp). DNSE Open API chặn IP nước ngoài nên lượt tự hỏi API (?tick=1) không chạy từ Supabase.
// App đọc hộp này cùng lượt với hộp MT5 (App.jsx pullMt5):
//   - ghép MUA/BÁN theo FIFO đúng như Đối chiếu DNSE bằng file (buildDnseTrips → buildDnsePositions):
//     một lần mua = một lệnh, các lần bán trước là chốt bớt, lần bán hết là lần đóng;
//   - lệnh mua mới (từ ngày bật đồng bộ) → tạo lệnh, như lệnh MT5 (mt5Draft: mở form là luồng vào lệnh);
//   - lệnh đã ghi tay (cùng tài khoản, mã, ngày mua lệch ≤ 3 ngày) → gắn vào, không đẻ lệnh trùng;
//   - mỗi lần bán → thêm chốt bớt / điền lần đóng + lợi nhuận theo giá, gắn dấu "sàn" (brokerFilled).
// API không trả phí / thuế / lãi vay nên ô Phí để trống — nạp file DNSE ở Đối chiếu sau là điền phí.
//
// Mỗi vị thế gắn với lệnh qua `dnsePos` = "<tiểu khoản>:<id vị thế>"; số lần bán đã ghi ở `dnseLegs`.
// Id đã tạo / gắn nằm trong "dnseInboxSeen" (khoá riêng của app) — xoá lệnh tạo ra thì nó không quay lại.
import { accountBalance, accountSyncsTime, accountTimeframes, brokerId, emptyPartialExit, emptyTrade, partialExitsOf, todayStr } from "./helpers.js";
import { marketForAccount, marketUnitBase } from "./capital.js";
import { buildDnsePositions, buildDnseTrips, dnseOutcome } from "./dnseImport.js";
import { isVnd, sameCurrency } from "../../supabase/functions/_shared/currency.ts";

export const DNSE_INBOX_KEY = "dnseInbox";
export const DNSE_SEEN_KEY = "dnseInboxSeen";
const SEEN_KEEP = 3000;
const MATCH_DAYS = 3; // ghi tay nhầm ngày mua một hai hôm vẫn là cùng một lệnh (như DNSE_DATE_TOLERANCE_DAYS)

const pad = (n) => String(n).padStart(2, "0");
const digits = (s) => String(s === null || s === undefined ? "" : s).replace(/\D/g, "");
const filled = (v) => v !== "" && v !== null && v !== undefined;

// Tài khoản chứng khoán VN trong app — cũng là cách Đối chiếu DNSE đoán sẵn tài khoản.
export function guessVnAccount(accounts, trades) {
  const list = (accounts || []).filter((a) => a && a.name);
  const vnd = list.filter((a) => isVnd(a.currency));
  if (vnd.length === 1) return vnd[0].name;
  // "US Stock" cũng có chữ Stock: chỉ dò tên trong các tài khoản tiền VNĐ, không có thì mới tới tên ghi rõ VN / DNSE.
  const named = vnd.find((a) => /vn|stock|dnse|chứng khoán|co phieu|cổ phiếu/i.test(a.name)) || list.find((a) => /\bvn\b|dnse|chứng khoán/i.test(a.name));
  if (named) return named.name;
  const used = new Set((trades || []).map((t) => t.account));
  const vndUsed = vnd.filter((a) => used.has(a.name));
  return vndUsed.length === 1 ? vndUsed[0].name : "";
}

// Tiểu khoản DNSE → tài khoản trong app: ô "Tiểu khoản DNSE" của Tài khoản; chưa khai thì nếu chỉ một
// tài khoản có khai (VD khai tiểu khoản thường, còn tiểu khoản ký quỹ chưa khai) dùng nó; không khai gì
// thì đoán như Đối chiếu DNSE. Khai nhiều mà không khớp → không đoán.
export function dnseAccountFor(accNo, accounts, trades) {
  const list = (accounts || []).filter((a) => a && a.name);
  const declared = list.filter((a) => digits(a.dnseAccount));
  const own = declared.find((a) => digits(a.dnseAccount) === digits(accNo));
  if (own) return own;
  if (declared.length === 1) return declared[0];
  if (declared.length > 1) return null;
  const name = guessVnAccount(list, trades);
  return list.find((a) => a.name === name) || null;
}

// Giờ VN của một mốc ISO (DNSE trả UTC "2026-03-24T03:15:22.22Z")
function vnParts(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t + 7 * 3600000);
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`,
    seconds: Math.floor(t / 1000),
  };
}

// Lệnh trong hộp → dạng lệnh của file sao kê (parseDnseOrders) để dùng chung buildDnseTrips.
// Ngày lấy "transDate" (ngày giao dịch): lệnh đặt tối hôm trước tính vào phiên hôm sau, giống file.
export function inboxOrders(items) {
  return (items || []).map((x) => {
    const at = vnParts(x.createdAt);
    const date = String(x.transDate || "").slice(0, 10) || (at ? at.date : "");
    if (!x || !x.symbol || !(Number(x.qty) > 0) || !date) return null;
    const qty = Number(x.qty);
    const price = Number(x.price) || 0;
    return {
      symbol: String(x.symbol).toUpperCase(), side: x.side === "sell" ? "sell" : "buy", qty, price, value: qty * price,
      // Email không có giờ khớp (createdAt chỉ để giữ thứ tự) → không ghi giờ. Email có phí + thuế; API thì không.
      date, time: at && x.src !== "email" ? at.time : "", at: at ? at.seconds : Math.floor(Date.parse(`${date}T02:00:00Z`) / 1000),
      fees: (Number(x.fee) || 0) + (Number(x.tax) || 0), cashRatio: 0, channel: x.src === "email" ? "Email" : "API",
    };
  }).filter(Boolean).sort((a, b) => a.at - b.at);
}

function dayGap(a, b) {
  const x = Date.parse(`${a}T00:00:00Z`);
  const y = Date.parse(`${b}T00:00:00Z`);
  return Number.isFinite(x) && Number.isFinite(y) ? Math.abs(x - y) / 86400000 : Infinity;
}

// Ghi các lần bán mới của vị thế vào lệnh. Lần bán đã ghi (dnseLegs) bỏ qua; lệnh bạn đã tự điền
// lợi nhuận, hoặc tự ghi chốt bớt khác số app biết, thì để nguyên — không đoán dòng nào ứng lần nào.
// Lần đầu gắn một lệnh ghi tay: các lần bán trước ngày bật đồng bộ coi như bạn đã tự lo.
export function applyLegs(trade, pos, since, stamp) {
  const raw = trade.dnseLegs;
  const known = filled(raw) ? Number(raw) || 0 : pos.legs.filter((l) => l.exitDate < since).length;
  const base = filled(raw) ? trade : { ...trade, dnseLegs: known };
  if (pos.legs.length <= known || filled(trade.profit)) return { trade: base, partial: false, closed: false };
  const has = partialExitsOf(trade);
  if (has.length !== known) return { trade: base, partial: false, closed: false };
  const out = dnseOutcome(pos);
  const next = { ...base, dnseLegs: pos.legs.length, brokerFilled: stamp };
  const add = out.partials.slice(known);
  if (add.length) next.partialExits = [...has, ...add.map((p) => ({ ...emptyPartialExit(), ...p }))];
  if (out.close) Object.assign(next, out.close);
  // Phí + thuế các lần bán đã ghi (email có, API không có → costs = 0 thì để trống). Ô Phí bạn tự ghi thì để nguyên;
  // ô do app điền (feesFromDnse) thì cập nhật theo mỗi lần bán.
  if (out.fees !== null && Number(out.fees) !== 0 && (!filled(trade.fees) || trade.feesFromDnse)) { next.fees = out.fees; next.feesFromDnse = true; }
  return { trade: next, partial: add.length > 0, closed: !!out.close };
}

// Trả null nếu không có gì đổi; ngược lại { trades, added, linked, closed, partial, seen }.
export function applyDnseInbox(inbox, seen, trades, resources) {
  const items = (Array.isArray(inbox) ? inbox : []).filter((x) => x && x.id && x.acc);
  if (!items.length) return null;
  const seenSet = new Set(seen || []);
  // Ngày bật đồng bộ = ngày lượt đầu tiên cất lệnh vào hộp. Lệnh mua trước đó không tự tạo (lấy bù
  // lịch sử chỉ để ghép đúng FIFO cho lệnh bán) — lệnh cũ chưa ghi thì dùng Đối chiếu DNSE bằng file.
  const since = items.map((x) => (vnParts(x.receivedAt) || {}).date).filter(Boolean).sort()[0] || todayStr();
  const accounts = (resources && resources.accounts) || [];
  const symbols = (resources && resources.symbols) || [];
  const stamp = todayStr();
  let next = [...(trades || [])];
  const added = [];
  const linked = [];
  const closed = [];
  const partial = [];
  const newSeen = [];
  let changed = false;

  const byAcc = new Map();
  items.forEach((x) => { if (!byAcc.has(x.acc)) byAcc.set(x.acc, []); byAcc.get(x.acc).push(x); });

  byAcc.forEach((list, accNo) => {
    const acc = dnseAccountFor(accNo, accounts, trades);
    if (!acc) return;
    const positions = buildDnsePositions(buildDnseTrips(inboxOrders(list), []));
    [...positions].sort((a, b) => a.entryAt - b.entryAt).forEach((pos) => {
      const touches = pos.entryDate >= since || pos.legs.some((l) => l.exitDate >= since);
      if (!touches) return;
      const key = `${digits(accNo)}:${pos.id}`;
      let trade = next.find((t) => t && t.dnsePos === key);
      if (!trade) {
        if (seenSet.has(key)) return; // đã tạo / gắn rồi mà không còn lệnh nào mang khoá = bạn đã xoá
        const twin = next
          .filter((t) => t && !t.dnsePos && t.account === acc.name && t.direction !== "sell" &&
            String(t.symbol || "").trim().toUpperCase() === pos.symbol && t.entryDate &&
            dayGap(t.entryDate, pos.entryDate) <= MATCH_DAYS)
          .sort((a, b) => dayGap(a.entryDate, pos.entryDate) - dayGap(b.entryDate, pos.entryDate))[0];
        if (twin) {
          trade = { ...twin, dnsePos: key, ...(twin.dnseEntry ? {} : { dnseEntry: pos.entryPrice, dnseQty: pos.lotQty, dnseFeeRate: pos.buyFeeRate || 0 }) };
          next = next.map((t) => (t === twin ? trade : t));
          linked.push(trade);
        } else if (pos.entryDate >= since) {
          const sym = symbols.find((s) => String(s).trim().toUpperCase() === pos.symbol) || pos.symbol;
          trade = {
            ...emptyTrade(), id: brokerId(next, "dnse", accNo, pos.symbol, pos.entryAt), account: acc.name, symbol: sym, direction: "buy",
            timeframe: accountTimeframes(acc, trades).list[0] || "",
            entryDate: pos.entryDate, entryTime: accountSyncsTime(acc) ? pos.entryTime || "" : "",
            dnsePos: key, dnseLegs: 0,
            // Giá khớp mua (đồng) + khối lượng: trang SL hiện tại điền sẵn giá vào, ghi SL là ra rủi ro
            dnseEntry: pos.entryPrice, dnseQty: pos.lotQty, dnseFeeRate: pos.buyFeeRate || 0,
            // Như lệnh MT5: mở form là chạy luồng vào lệnh (setup, ảnh, rủi ro), lưu một lần là gỡ
            mt5Draft: true,
          };
          next.push(trade);
          added.push(trade);
        } else return;
        newSeen.push(key);
        changed = true;
      }
      const res = applyLegs(trade, pos, since, stamp);
      if (res.trade !== trade) {
        const was = trade;
        next = next.map((t) => (t === was ? res.trade : t));
        [added, linked].forEach((arr) => { const i = arr.indexOf(was); if (i >= 0) arr[i] = res.trade; });
        if (res.closed) closed.push(res.trade);
        else if (res.partial) partial.push(res.trade);
        changed = true;
      }
    });
  });

  if (!changed) return null;
  return {
    trades: next, added, linked, closed, partial,
    seen: [...new Set([...(seen || []), ...newSeen])].slice(-SEEN_KEEP),
  };
}

// Rủi ro của lệnh cổ phiếu VN khi ghi SL ban đầu: (giá vào − SL) × khối lượng, đồng. % quy theo gốc vốn của
// mảng trong bảng Đi vốn (cùng gốc với nút mức % trong form, như lệnh MT5); chưa vào bảng thì theo số dư.
// Giá vào / SL theo nghìn đồng như bảng điện.
// Rủi ro thật nếu dính SL: (giá vào − SL) × khối lượng + phí mua + phí bán + thuế bán 0,1% (giá theo nghìn đồng).
// fee = tỉ lệ phí mỗi chiều (vnPosOf tính từ lệnh mua); không truyền thì chỉ tính chênh giá như trước.
export function vnRiskOf(trade, entry, sl, qty, ctx = {}, fee = 0) {
  const e = Number(entry), s = Number(sl), q = Number(qty);
  if (!(e > 0 && s > 0 && q > 0 && s < e)) return null;
  const f = Number(fee) > 0 ? Number(fee) : 0;
  const cost = f > 0 ? Math.round((e * f + s * (f + 0.001)) * 1000 * q) : 0;
  const amount = Math.round((e - s) * 1000 * q) + cost;
  const accounts = ctx.accounts || [];
  const acc = accounts.find((a) => a && a.name === trade.account);
  let base = 0;
  if (acc) {
    const m = marketForAccount(ctx.capitalPlan, acc.name, accounts, trade.symbol, trade.assetGroup);
    const cur = acc.currency || "VND";
    base = m && sameCurrency(m.currency, cur) ? marketUnitBase(m) : accountBalance(acc, ctx.ledger || [], ctx.trades || []);
  }
  return { amount, cost, pct: base > 0 ? (amount / base) * 100 : null, base };
}
