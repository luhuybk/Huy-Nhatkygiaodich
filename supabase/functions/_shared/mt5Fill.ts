// Nhóm Telegram nhận tin "📥 Vào lệnh" của mt5-journal và tin "✋ dời SL tay" nhắc theo nút 🔁 Nến re-entry
// (tách khỏi nhóm cảnh báo TradingView cho đỡ lẫn). Đổi nhóm không cần sửa mã:
//   supabase secrets set MT5_FILL_CHAT_ID=-100… MT5_FILL_TOPIC=<id topic, 0 = topic chung>
// Bot phải là thành viên của nhóm này.

export function fillChat() {
  const chatId = (Deno.env.get("MT5_FILL_CHAT_ID") || "-1003955222065").trim();
  const t = Deno.env.get("MT5_FILL_TOPIC");
  return { chatId, topic: t == null || t === "" ? 2 : Number(t) || 0 };
}

// Chủ đề riêng trong cùng nhóm TRADING (06/12/2026, người dùng tách cho đỡ lẫn):
//   "vn" = VN-Stock: nhắc dời SL cổ phiếu VN, kiểm DNSE buổi tối, nhắc tắt VPN, tin khớp lệnh 📥 DNSE
//   "tt" = ThinkMarket: 📐 dời SL / ⏰ chưa dời / 🚨 không có SL của ThinkTrader
// Chủ đề "Dời Stoploss | Vào Lệnh" (fillChat) giữ cho EA: 📥 vào lệnh MT5 + bảng dời SL tự động.
// Đổi chủ đề không cần sửa mã: supabase secrets set SL_VN_TOPIC=<id> SL_TT_TOPIC=<id> (0 = về chủ đề vào lệnh)
const CHAN_TOPIC: Record<string, { env: string; def: number }> = {
  vn: { env: "SL_VN_TOPIC", def: 7322 }, // "VN-Stock (DNSE)"
  tt: { env: "SL_TT_TOPIC", def: 7324 }, // "ThinkMarket"
};
export function chanChat(chan: string) {
  const base = fillChat();
  const c = CHAN_TOPIC[chan];
  if (!c) return base;
  const t = Number(Deno.env.get(c.env) || c.def) || 0;
  return { chatId: base.chatId, topic: t || base.topic };
}

// Exness gắn đuôi chữ thường vào mã (XAUUSDm, EURUSDc) — bỏ đi cho dễ đọc
export const shortSymbol = (s: unknown) => {
  const v = String(s ?? "").trim();
  return v.replace(/[a-z]+$/, "") || v;
};
