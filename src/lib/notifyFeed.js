// Hộp thông báo (trang Thông báo → tab Hộp thư, 18/12/2026). Gộp ba nguồn thành một dòng thời gian chia theo loại:
//   1. Tin bot đã gửi Telegram — app_data "notifyFeed:<hàm>" (supabase/functions/_shared/notifyFeed.ts, giữ 30 ngày).
//   2. Hộp chờ MT5 (mt5Inbox) — lệnh khớp / đóng do EA báo.
//   3. Bảng SL của EA (slMove:*) — mỗi lần EA dời SL, về hoà vốn, đóng lệnh hay chưa dời được (giữ 3 ngày).
// Tin lớn sắp tới không nằm trong dòng thời gian mà tính thẳng từ lịch tin (newsCalendar) — xem NotifyInbox.jsx.
import { useEffect as useEffectR, useState as useStateR } from "react";
import { supabase } from "../supabaseClient.js";
import { currentUserId, safeGet, safeList } from "./helpers.js";
import { MT5_INBOX_KEY } from "./mt5Inbox.js";
import { DNSE_INBOX_KEY, dnseAccountFor } from "./dnseInbox.js";
import { NOTIFY_PREFIX, notifyCat } from "../../supabase/functions/_shared/notifyFeed.ts";

export const NOTIFY_CATS = [
  { id: "von", icon: "💰", label: "Tài khoản · vốn · rủi ro", hint: "Bậc vốn (chạm mốc, lên / hạ bậc), chọn mức đi vốn, két" },
  { id: "sl", icon: "🛡", label: "Dời SL", hint: "Nhắc dời SL, EA dời / về hoà vốn / đóng lệnh, EA chưa báo SL" },
  { id: "tin", icon: "📰", label: "Tin tức · tránh vào lệnh", hint: "Tin lớn sắp ra, sát tin không vào lệnh" },
  { id: "lenh", icon: "📥", label: "Lệnh vào / đóng", hint: "Lệnh khớp và lệnh đóng do EA / DNSE báo" },
  { id: "canhbao", icon: "📈", label: "Cảnh báo · setup", hint: "Kiểm tra setup, mã theo dõi, cảnh báo giá" },
  { id: "viec", icon: "📝", label: "Nhắc việc · nhật ký", hint: "Tin sáng, nhắc nhở, lệnh chưa điền, tổng kết tuần" },
  { id: "he", icon: "⚙️", label: "Hệ thống", hint: "Sao lưu và các tin khác" },
];
export const NOTIFY_CAT = Object.fromEntries(NOTIFY_CATS.map((c) => [c.id, c]));
// Loại quan trọng — đếm vào chấm đỏ trên chuông
export const NOTIFY_ALERT_CATS = ["von", "sl", "tin"];

const SEEN_KEY = "notifySeenAt";
export const getSeenAt = () => Number(localStorage.getItem(SEEN_KEY)) || 0;
export const markSeen = (at = Date.now()) => { localStorage.setItem(SEEN_KEY, String(at)); window.dispatchEvent(new Event("notify-seen")); };

const hhmm = (ms) => new Date(ms).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" });
const px = (v, d) => (Number(v) > 0 ? Number(v).toFixed(Math.max(0, Math.min(8, Number(d) || 5))) : "—");
const money = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(v * 100) / 100).toLocaleString("vi-VN")}`;

function accountNameOf(accounts, login, fallback) {
  const l = String(login || "").replace(/\D/g, "");
  const a = (accounts || []).find((x) => x && String(x.mt5Login || "").replace(/\D/g, "") === l);
  return a?.name || fallback || (l ? `MT5 #${l}` : "");
}

// Lệnh khớp / đóng từ hộp chờ MT5
export function inboxItems(inbox, accounts, since) {
  const out = [];
  for (const m of Array.isArray(inbox) ? inbox : []) {
    if (!m || !m.symbol) continue;
    const acc = accountNameOf(accounts, m.login, m.accountName);
    const side = m.side === "sell" ? "🔴 Sell" : "🟢 Buy";
    if (m.event === "close") {
      const closes = Array.isArray(m.closes) ? m.closes : [];
      const at = Math.max(0, ...closes.map((c) => Number(c.time) || 0)) * 1000 || Date.parse(m.receivedAt) || 0;
      if (at < since) continue;
      const pnl = closes.reduce((s, c) => s + (Number(c.profit) || 0), 0) + (Number(m.fees) || 0);
      out.push({
        id: `inbox-${m.id || `${m.login}-${m.ticket}-c`}`, at, cat: "lenh", src: "mt5", acc, kind: "out", pnl,
        title: `${m.symbol} ${side} — đóng ${money(pnl)}`,
        text: `đóng ${hhmm(at)}${closes.length > 1 ? ` · ${closes.length} phần` : ""}${m.ticket ? ` · #${m.ticket}` : ""}`,
      });
    } else {
      const at = (Number(m.time) || 0) * 1000 || Date.parse(m.receivedAt) || 0;
      if (at < since) continue;
      const bits = [`khớp ${hhmm(at)}`];
      if (m.price) bits.push(`giá ${m.price}`);
      if (m.lot) bits.push(`${m.lot} lot`);
      if (m.otype) bits.push(m.otype === "market" ? "lệnh thị trường" : `lệnh chờ ${m.otype}`);
      out.push({
        id: `inbox-${m.id || `${m.login}-${m.ticket}`}`, at, cat: "lenh", src: "mt5", acc, kind: "in",
        title: `${m.symbol} ${side}${m.price ? ` @ ${m.price}` : ""}`,
        text: bits.filter(Boolean).join(" · ") + (m.sl ? ` · SL ban đầu ${m.sl}` : "") + (m.ticket ? ` · #${m.ticket}` : ""),
      });
    }
  }
  return out;
}

// Lệnh khớp DNSE (cổ phiếu VN) từ hộp dnseInbox — mua = VÀO, bán = RA. Lệnh qua email báo cáo khớp lệnh không có giờ
// khớp → đặt mốc 15:00 ngày giao dịch (hết phiên), ghi "cả ngày" thay cho giờ.
const vnd = (v) => Math.round(Number(v) || 0).toLocaleString("vi-VN");
export function dnseItems(inbox, accounts, since) {
  const out = [];
  for (const x of Array.isArray(inbox) ? inbox : []) {
    if (!x || !x.symbol || !(Number(x.qty) > 0)) continue;
    const day = String(x.transDate || "").slice(0, 10);
    const email = x.src === "email" || !Date.parse(x.createdAt);
    const at = email && day ? Date.parse(`${day}T08:00:00Z`) : Date.parse(x.createdAt) || Date.parse(x.receivedAt) || 0;
    if (!at || at < since) continue;
    const a = dnseAccountFor(x.acc, accounts, []);
    const buy = x.side !== "sell";
    const fee = (Number(x.fee) || 0) + (Number(x.tax) || 0);
    out.push({
      id: `dnse-${x.id || `${x.acc}-${x.orderId}`}`, at, cat: "lenh", src: "dnse", acc: a?.name || `DNSE ${x.acc || ""}`.trim(),
      kind: buy ? "in" : "out", allDay: email,
      title: `${String(x.symbol).toUpperCase()} ${buy ? "🟢 MUA" : "🔴 BÁN"} ${vnd(x.qty)} @ ${vnd(x.price)}`,
      text: [email ? `khớp trong phiên ${day.slice(8, 10)}/${day.slice(5, 7)} (email DNSE)` : `khớp ${hhmm(at)}`,
        `giá trị ${vnd(Number(x.qty) * Number(x.price))}`, fee ? `phí + thuế ${vnd(fee)}` : ""].filter(Boolean).join(" · "),
    });
  }
  return out;
}

// Mỗi lần EA đổi SL (bảng SL theo nến)
const SL_WHAT = {
  moved: (r) => `↗ dời SL ${px(r.slOld, r.digits)} → ${px(r.slNew, r.digits)}`,
  be: (r) => `🟰 về hoà vốn · SL ${px(r.slOld, r.digits)} → ${px(r.slNew, r.digits)}`,
  closed: (r) => `⛔ EA đã đóng lệnh — ${r.note || "giá vượt SL mới"}`,
  wait: (r) => `⏳ CHƯA DỜI (${r.note || "đang chờ"}) · sẽ dời ${px(r.slOld, r.digits)} → ${px(r.slNew, r.digits)}`,
};
export function slItems(rows, accounts, since) {
  const out = [];
  for (const x of Array.isArray(rows) ? rows : []) {
    const r = x?.value || x;
    if (!r || !r.bar || !SL_WHAT[r.status]) continue;
    const at = Date.parse(r.at) || r.bar * 1000;
    if (at < since) continue;
    const acc = accountNameOf(accounts, r.login, r.accountName);
    out.push({
      id: `sl-${r.login}-${r.ticket}-${r.bar}`, at, cat: "sl", src: "ea", acc,
      title: `${r.no ? `${r.no} ` : ""}${r.symbol} ${r.side === "sell" ? "Sell" : "Buy"} — ${SL_WHAT[r.status](r)}`,
      text: [r.tf ? `khung ${r.tf}` : "", `nến ${hhmm(r.bar * 1000)}`].filter(Boolean).join(" · ")
        + (r.status === "moved" && String(r.note || "").startsWith("dời sớm") ? `\n${r.note}` : ""),
    });
  }
  return out;
}

// Tài khoản trong tiêu đề tin bot: "⏰ DỜI SL | Trading - Dài · khung H4" → "Trading - Dài"
function botAccount(title) {
  const m = /\|\s*(.+?)(?:\s*·\s*khung\b.*)?$/.exec(String(title || ""));
  return m ? m[1].trim() : "";
}

// Tin bot (Telegram) — nhận lại loại theo luật mới nhất của web, phòng bản lưu cũ nhận sai
export function botItems(feedRows) {
  const out = [];
  for (const row of Array.isArray(feedRows) ? feedRows : []) {
    for (const it of Array.isArray(row?.value) ? row.value : []) {
      if (!it || !it.at || !it.text) continue;
      const cat = NOTIFY_CAT[it.cat] ? notifyCat(it.text, it.cat) : notifyCat(it.text);
      out.push({ ...it, cat, acc: it.acc || botAccount(it.title) });
    }
  }
  return out;
}

export async function loadNotifyFeed(accounts, days = 14) {
  const since = Date.now() - days * 86400000;
  const [feed, inbox, sl, dnse] = await Promise.all([safeList(NOTIFY_PREFIX), safeGet(MT5_INBOX_KEY, []), safeList("slMove:"), safeGet(DNSE_INBOX_KEY, [])]);
  const items = [...botItems(feed || []), ...inboxItems(inbox, accounts, since), ...slItems(sl || [], accounts, since), ...dnseItems(dnse, accounts, since)]
    .filter((x) => x.at >= since)
    .sort((a, b) => b.at - a.at);
  return { items, ok: feed !== null };
}

// Chuông: chỉ hỏi dấu thời gian các ô notifyFeed (nhẹ), đổi mới tải nội dung để đếm tin chưa xem loại quan trọng.
export async function feedStamp() {
  if (!currentUserId) return "";
  try {
    const { data, error } = await supabase.from("app_data").select("key, updated_at").eq("user_id", currentUserId).like("key", `${NOTIFY_PREFIX}%`);
    if (error) return "";
    return (data || []).map((r) => `${r.key}@${r.updated_at}`).sort().join("|");
  } catch {
    return "";
  }
}
export async function unreadBotCount(seenAt) {
  const feed = await safeList(NOTIFY_PREFIX);
  return botItems(feed || []).filter((x) => x.at > seenAt && NOTIFY_ALERT_CATS.includes(x.cat)).length;
}

// Số tin chưa xem thuộc loại quan trọng (vốn · SL · tin) — cho chuông và nhãn tab Hộp thư. Hỏi dấu thời gian 2 phút / lần,
// đổi mới tải nội dung; bấm "Đã xem hết" / mở Hộp thư thì đếm lại ngay.
export function useNotifyUnread(enabled = true) {
  const [n, setN] = useStateR(0);
  useEffectR(() => {
    if (!enabled) return undefined;
    let last = null, stop = false;
    const tick = async (force = false) => {
      const s = await feedStamp();
      if (stop || (!force && s === last)) return;
      last = s;
      const c = s ? await unreadBotCount(getSeenAt()) : 0;
      if (!stop) setN(c);
    };
    tick(true);
    const t = setInterval(() => tick(), 120000);
    const onSeen = () => tick(true);
    window.addEventListener("notify-seen", onSeen);
    return () => { stop = true; clearInterval(t); window.removeEventListener("notify-seen", onSeen); };
  }, [enabled]);
  return n;
}
