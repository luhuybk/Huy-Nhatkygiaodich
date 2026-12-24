// HẸN LỆNH THỨ 2 (21/12/2026): thấy setup lúc thị trường đóng (thứ 7, chủ nhật) → bấm Fib → CHỜ trên TradingView như mọi khi,
// nút thấy chợ đóng nên lưu thành lệnh hẹn (tradingview/_cdp/exness_fill.mjs → mt5-journal "plan_add"). EA KeoSLDuoiNen v2.99
// trên VPS hỏi danh sách ("plans") và tự làm lúc mở cửa + 30 phút:
//   · 30 phút đầu giá (Bid, như chart) đã chạm SL                → huỷ hẹn, không đặt gì        (state cancel_sl)
//   · giá còn ở phía entry (Buy: Ask > entry, Sell: Bid < entry) → đặt LIMIT đúng entry         (state limit)
//   · giá đã qua entry về phía SL mà chưa chạm SL                 → vào NGAY giá thị trường     (state market)
//     (lệnh Limit đáng lẽ đã khớp; lot tính lại theo giá vào thật để thua không quá số tiền rủi ro; từ EA v3.01 tối đa 5 lần lot gốc, chạm trần thì msg ghi rõ)
//   · Limit chưa khớp (từ EA v3.00, 24/12): dời SL theo nến và tự huỷ khi SL đó qua entry (_shared/mt5Pend.ts); vẫn nhắc — mỗi nến (khung của lệnh) đóng EA nhắc một lần (tối đa vài lần), bấm "❌ Huỷ" trên Telegram
//     → cancelReq → lượt hỏi kế tiếp EA xoá lệnh chờ (state cancelled). Người dùng chốt 21/12.
// Lưu ở app_data "mt5Plans" (mảng). EA báo kết quả bằng "plan_status"; tin Telegram vào nhóm vào lệnh (fillChat).
import { fillChat } from "./mt5Fill.ts";
import { vnTime } from "./alertRecheck.ts";

export const PLAN_KEY = "mt5Plans";
export type PlanState = "wait" | "limit" | "market" | "cancel_sl" | "cancelled" | "filled" | "gone" | "error";
export type Plan = {
  id: string; login: string; tk: string; sym: string; exSym: string; side: "buy" | "sell";
  entry: string; sl: string; risk: number; level: number; tf: string; createdAt: number; // giây UTC
  state: PlanState; ticket?: string; lot?: number; price?: string; msg?: string; cancelReq?: boolean;
  remindN?: number; updatedAt: string; doneAt?: number;
};
const ACTIVE: PlanState[] = ["wait", "limit"];
export const isActive = (p: Plan) => ACTIVE.includes(p.state);

const clean = (v: unknown, max = 64) => String(v ?? "").trim().slice(0, max);
const num = (v: unknown) => { const t = clean(v, 24); return /^\d+(\.\d+)?$/.test(t) && Number(t) > 0 ? t : ""; };
const sideTxt = (p: Plan) => (p.side === "sell" ? "🔴 SELL" : "🟢 BUY");
const who = (p: Plan) => { const t = p.tk || p.login; return p.tf && !t.includes(p.tf) ? `${t} ${p.tf}` : t; };
const money = (x: number) => `${Math.round(x * 100) / 100}$`;

// Gói "plan_add" từ nút Fib (máy Mac) → kế hoạch mới; null = thiếu / sai ô
export function parsePlanAdd(body: Record<string, unknown>, nowMs = Date.now()): Plan | string {
  const login = clean(body.login).replace(/\D/g, "");
  const exSym = clean(body.exSym, 24).toUpperCase().replace(/[^A-Z0-9.]/g, "");
  const entry = num(body.entry), sl = num(body.sl);
  const risk = Number(body.risk);
  const tf = clean(body.tf, 4).toUpperCase();
  if (!login) return "thiếu login";
  if (!exSym) return "thiếu mã";
  if (!entry || !sl || entry === sl) return "entry / SL sai";
  if (!(risk > 0 && risk < 100000)) return "rủi ro sai";
  if (!["H1", "H2", "H3", "H4", "H6", "H8", "H12", "D"].includes(tf)) return "khung sai";
  const side = Number(sl) < Number(entry) ? "buy" : "sell"; // chiều theo SL, như nút Fib
  return {
    id: "p" + nowMs.toString(36), login, tk: clean(body.tk, 40), sym: clean(body.sym, 40), exSym, side, entry, sl,
    risk: Math.round(risk * 100) / 100, level: Number(body.level) > 0 ? Number(body.level) : 1, tf,
    createdAt: Math.floor(nowMs / 1000), state: "wait", updatedAt: new Date(nowMs).toISOString(),
  };
}

// Giữ kế hoạch còn chạy + kế hoạch xong trong 30 ngày (tối đa 200)
export function prunePlans(list: Plan[], nowMs = Date.now()) {
  const keep = list.filter((p) => isActive(p) || !p.doneAt || nowMs / 1000 - p.doneAt < 30 * 86400);
  return keep.slice(-200);
}

// Hàng gửi EA (MQL không có JSON): mỗi kế hoạch một dòng, ô ngăn bằng "|", dòng ngăn bằng ";"
//   id|exSym|side|entry|sl|risk|createdAt|state|ticket|cancel|tf
export function eaRows(list: Plan[], login: string) {
  return list.filter((p) => p.login === login && isActive(p))
    .map((p) => [p.id, p.exSym, p.side, p.entry, p.sl, p.risk, p.createdAt, p.state, p.ticket || "0", p.cancelReq ? 1 : 0, p.tf].join("|"))
    .join(";");
}

// Gói "plan_status" của EA → sửa kế hoạch; trả { plan, text, cancelBtn } để gửi Telegram (text rỗng = không báo)
export function applyStatus(p: Plan, body: Record<string, unknown>, nowMs = Date.now()) {
  const st = clean(body.state, 12) as PlanState | "remind";
  const msg = clean(body.msg, 200);
  const nowIso = new Date(nowMs).toISOString();
  const head = `${p.exSym} ${sideTxt(p)} · ${who(p)}`;
  const plan = { ...p, updatedAt: nowIso };
  let text = "", cancelBtn = false;
  const ticket = clean(body.ticket).replace(/\D/g, "");
  const lot = Number(body.lot);
  const price = num(body.price);
  if (st === "remind") {
    if (p.state !== "limit") return { plan: p, text: "", cancelBtn: false };
    plan.remindN = Math.max(p.remindN || 0, Number(body.n) || 1);
    text = `⏰ Limit hẹn CHƯA KHỚP · ${head}\nChờ ${p.entry} · giá đang ${price || "?"}${msg ? " · " + msg : ""}\nCòn hợp lệ thì để, không thì bấm Huỷ`;
    cancelBtn = true;
    return { plan, text, cancelBtn };
  }
  if (!["limit", "market", "cancel_sl", "cancelled", "filled", "gone", "error"].includes(st)) return { plan: p, text: "", cancelBtn: false };
  // gói đến trễ / lặp: kế hoạch đã xong thì giữ nguyên
  if (!isActive(p)) return { plan: p, text: "", cancelBtn: false };
  plan.state = st as PlanState;
  if (ticket) plan.ticket = ticket;
  if (lot > 0) plan.lot = Math.round(lot * 100) / 100;
  if (price) plan.price = price;
  if (msg) plan.msg = msg;
  if (st !== "limit") plan.doneAt = Math.floor(nowMs / 1000);
  const late = Number(body.late) > 0 ? ` (trễ ${Math.round(Number(body.late))} phút)` : "";
  const lotTxt = plan.lot ? ` · ${plan.lot} lot` : "";
  if (st === "limit") {
    text = `⏳ ĐÃ ĐẶT LIMIT hẹn · ${head}\nChờ ${p.entry} · SL ${p.sl}${lotTxt} (${money(p.risk)}) · giá lúc đặt ${price || "?"}${late}\nMỗi nến đóng SL dời theo 2 nến; SL qua entry thì EA tự huỷ. Muốn bỏ sớm thì bấm Huỷ`;
    cancelBtn = true;
  } else if (st === "market") {
    text = `⚡ VÀO NGAY (giá đã qua entry) · ${head}\nKhớp ${price || "?"} (entry hẹn ${p.entry}) · SL ${p.sl}${lotTxt} (${msg ? "hẹn " : ""}${money(p.risk)})${late}${msg ? "\n" + msg : ""}`;
  } else if (st === "cancel_sl") {
    text = `❌ HUỶ HẸN · ${head}\n${msg || `Giá đã chạm SL ${p.sl} sau khi mở cửa`} — không đặt lệnh`;
  } else if (st === "cancelled") {
    text = `🗑 Đã huỷ lệnh chờ hẹn · ${head}${p.ticket ? " #" + p.ticket : ""}`;
  } else if (st === "error") {
    text = `⚠️ Hẹn lệnh LỖI · ${head}\n${msg || "không rõ"} — vào tay nếu còn muốn`;
  }
  // filled: tin 📥 khớp lệnh của nhật ký đã báo · gone: tự huỷ tay trên sàn → không báo thêm
  return { plan, text, cancelBtn };
}

export function addedText(p: Plan, nowMs = Date.now()) {
  return [
    `🗓 HẸN LỆNH · ${p.exSym} ${sideTxt(p)} · ${who(p)}`,
    `Entry ${p.entry} · SL ${p.sl} · ${money(p.risk)}${p.level && p.level !== 1 ? ` (${p.level}R)` : ""} · lưu ${vnTime(p.createdAt * 1000, nowMs)}`,
    `Mở cửa + 30 phút: chạm SL → huỷ · giá còn phía entry → Limit · đã qua entry → vào ngay`,
  ].join("\n");
}

// Gửi tin vào nhóm vào lệnh; cancelBtn → nút "❌ Huỷ" (pc|<id>, telegram-webhook xử lý)
export async function planTelegram(token: string | undefined, p: Plan, text: string, cancelBtn: boolean) {
  if (!token || !text) return "skip";
  const { chatId, topic } = fillChat();
  const payload: Record<string, unknown> = { chat_id: chatId, text };
  if (topic) payload.message_thread_id = topic;
  if (cancelBtn) payload.reply_markup = { inline_keyboard: [[{ text: p.state === "wait" ? "❌ Huỷ hẹn" : "❌ Huỷ lệnh chờ", callback_data: `pc|${p.id}` }]] };
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  }).catch(() => null);
  return res?.ok ? "sent" : `telegram ${res?.status ?? "net"}`;
}

// Nút ❌ Huỷ: chưa đặt lệnh → huỷ luôn; đã đặt Limit → đánh dấu để EA xoá ở lượt hỏi kế tiếp
export function cancelPlan(p: Plan, nowMs = Date.now()): { plan: Plan; notice: string; done: boolean } {
  if (p.state === "wait") {
    return { plan: { ...p, state: "cancelled", doneAt: Math.floor(nowMs / 1000), updatedAt: new Date(nowMs).toISOString(), msg: "huỷ bằng nút" }, notice: "Đã huỷ hẹn — EA sẽ không đặt lệnh này.", done: true };
  }
  if (p.state === "limit") {
    if (p.cancelReq) return { plan: p, notice: "Đã gửi lệnh huỷ rồi — EA xoá trong vòng 1–2 phút.", done: false };
    return { plan: { ...p, cancelReq: true, updatedAt: new Date(nowMs).toISOString() }, notice: "Đã gửi lệnh huỷ — EA xoá lệnh chờ trong vòng 1–2 phút, xong sẽ báo.", done: false };
  }
  const why: Record<string, string> = { market: "lệnh đã vào thị trường", filled: "lệnh đã khớp", cancel_sl: "hẹn đã huỷ (chạm SL)", cancelled: "đã huỷ rồi", gone: "lệnh chờ đã bị huỷ trên sàn", error: "hẹn đã lỗi, không có lệnh" };
  return { plan: p, notice: `Không còn gì để huỷ: ${why[p.state] || p.state}.`, done: true };
}
