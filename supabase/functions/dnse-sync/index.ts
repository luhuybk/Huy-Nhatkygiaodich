// Supabase Edge Function: lệnh khớp trên DNSE (chứng khoán VN) → hộp chờ của nhật ký.
//
// DNSE không có MT5 nên không có EA báo lệnh. Thay vào đó function này tự hỏi DNSE Open API
// (Lightspeed API) theo lịch pg_cron (5 phút một lần trong giờ giao dịch), lấy các lệnh đã khớp và
// cất vào app_data "dnseInbox". App đọc hộp này như hộp MT5 (src/lib/dnseInbox.js): tạo lệnh mới,
// điền kết quả khi bán. Đọc lệnh KHÔNG cần OTP (OTP / trading-token chỉ dùng để đặt, sửa, huỷ lệnh) —
// function này không bao giờ đặt lệnh.
//
//   POST .../functions/v1/dnse-sync?tick=1                → lượt thường (pg_cron gọi, không cần khoá)
//   POST .../functions/v1/dnse-sync?key=<ALERT_RELAY_KEY>&test=1
//        → chỉ hỏi DNSE và trả số tiểu khoản + số lệnh khớp tìm thấy, KHÔNG ghi gì, không gửi tin
//   POST .../functions/v1/dnse-sync?key=<ALERT_RELAY_KEY>&days=365
//        → lấy bù lịch sử N ngày (tối đa 365 — giới hạn của DNSE). Lấy bù không gửi tin Telegram.
//   POST .../functions/v1/dnse-sync?key=<ALERT_RELAY_KEY>&push=1[&dry=1][&quiet=1]   body { items: [...] }
//        → ĐƯỜNG CHÍNH từ 06/12/2026: lệnh khớp đọc từ email "Báo cáo khớp lệnh" của DNSE (scripts/dnse-email.mjs,
//          tác vụ Claude dnse-email). DNSE Open API chặn IP nước ngoài (Supabase timeout) nên ?tick không dùng được.
//          Mỗi item { acc, date: "YYYY-MM-DD", side: "buy"|"sell", symbol, qty, price (đồng), fee, tax } — đã gộp các
//          lần khớp cùng ngày / mã / chiều. Báo Telegram lệnh mới trong 3 ngày gần nhất (quiet=1: không báo).
//
// Khoá DNSE (người dùng tự đăng ký trên EntradeX → Lightspeed API, rồi tự đặt — Claude không đụng khoá):
//   supabase secrets set DNSE_API_KEY=… DNSE_API_SECRET=…
// Tuỳ chọn:
//   DNSE_ACCOUNT_NO=0001234567[,…]   chỉ lấy các tiểu khoản này (mặc định: mọi tiểu khoản của API key)
//   DNSE_TELEGRAM=off                 không gửi tin "📥 Khớp lệnh" vào nhóm (_shared/mt5Fill.ts)
//
// Ký request theo SDK chính thức (github.com/dnse-tech/dnse-py, _hmac_signer.py): HMAC-SHA256 trên
//   "(request-target): get /accounts/…\nx-aux-date: <RFC 2822>\nnonce: <uuid hex>"
// rồi base64 + URL-encode. Đường dẫn ký KHÔNG gồm query string.
//
// Deploy: supabase functions deploy dnse-sync --no-verify-jwt

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { chanChat } from "../_shared/mt5Fill.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RELAY_KEY = Deno.env.get("ALERT_RELAY_KEY") || "";
const API_KEY = (Deno.env.get("DNSE_API_KEY") || "").trim();
const API_SECRET = (Deno.env.get("DNSE_API_SECRET") || "").trim();
const ONLY_ACCOUNTS = (Deno.env.get("DNSE_ACCOUNT_NO") || "").split(",").map((s) => s.replace(/\D/g, "")).filter(Boolean);
const TELEGRAM = (Deno.env.get("DNSE_TELEGRAM") || "").toLowerCase() !== "off";
const BASE = "https://openapi.dnse.com.vn";
const INBOX_KEY = "dnseInbox";
const KEEP = 3000; // cả năm lệnh cổ phiếu vẫn lọt — app cần đủ lệnh MUA cũ để ghép lệnh BÁN (FIFO)
const LOOKBACK_DAYS = 5; // lượt thường hỏi lại 5 ngày gần nhất: lỡ vài lượt (DNSE bảo trì) vẫn bù được

type Item = {
  id: string; acc: string; orderId: string; symbol: string; side: "buy" | "sell";
  qty: number; price: number; orderType: string; status: string;
  transDate: string; createdAt: string; modifiedAt: string; receivedAt: string; updatedAt?: string;
  fee?: number; tax?: number; src?: "email";
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// ───────────── Ký request DNSE ─────────────

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const p2 = (n: number) => String(n).padStart(2, "0");

// Giống strftime("%a, %d %b %Y %H:%M:%S %z") theo UTC của SDK: "Sun, 08 Nov 2026 03:00:00 +0000"
function rfc2822(d = new Date()) {
  return `${DAYS[d.getUTCDay()]}, ${p2(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ` +
    `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())} +0000`;
}

async function hmacBase64(secret: string, text: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
  let bin = "";
  sig.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin);
}

async function dnseGet(path: string, query: Record<string, string> = {}) {
  const date = rfc2822();
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const signing = `(request-target): get ${path}\nx-aux-date: ${date}\nnonce: ${nonce}`;
  // urllib.parse.quote(safe="") trên chuỗi base64 = mã hoá + / = — encodeURIComponent làm đúng như vậy
  const signature = encodeURIComponent(await hmacBase64(API_SECRET, signing));
  const qs = new URLSearchParams(query).toString();
  // DNSE không trả lời thì báo lỗi sau 15 giây, đừng treo tới khi Supabase cắt (trả về rỗng, không biết vì sao)
  const res = await fetch(`${BASE}${path}${qs ? `?${qs}` : ""}`, {
    signal: AbortSignal.timeout(15000),
    headers: {
      "Accept": "application/json",
      "x-api-key": API_KEY,
      "x-aux-date": date,
      "X-Signature": `Signature keyId="${API_KEY}",algorithm="hmac-sha256",headers="(request-target) x-aux-date",signature="${signature}",nonce="${nonce}"`,
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`DNSE ${res.status} ${path}: ${text.slice(0, 300)}`);
  // DNSE nhúng JSON chưa thoát dấu nháy vào ô "metadata" (lỗi phía sàn, SDK cũng phải vá) — bỏ ô đó đi
  const fixed = text.replace(/"metadata":\s*"\{.*?\}"/gs, '"metadata": null');
  return JSON.parse(fixed);
}

// ───────────── Đọc lệnh ─────────────

type RawOrder = {
  id?: string | number; symbol?: string; side?: string; orderType?: string; orderStatus?: string;
  fillQuantity?: number; averagePrice?: number; price?: number; transDate?: string; createdDate?: string; modifiedDate?: string;
};

const vnDate = (ms: number) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);

async function accountList() {
  if (ONLY_ACCOUNTS.length) return ONLY_ACCOUNTS;
  const data = await dnseGet("/accounts");
  return ((data?.accounts || []) as { id?: string }[]).map((a) => String(a.id || "").trim()).filter(Boolean);
}

async function ordersOf(acc: string, days: number) {
  const now = Date.now();
  const from = vnDate(now - days * 86400000);
  const to = vnDate(now);
  // Sổ lệnh hôm nay + lịch sử: chưa chắc lịch sử đã có lệnh trong ngày, nên hỏi cả hai rồi gộp theo id
  const [today, hist] = await Promise.all([
    dnseGet(`/accounts/${acc}/orders`, { marketType: "STOCK", orderCategory: "NORMAL" }),
    dnseGet(`/accounts/${acc}/orders/history`, { marketType: "STOCK", orderCategory: "NORMAL", from, to }),
  ]);
  const list = [...((hist?.data || []) as RawOrder[]), ...((today?.orders || []) as RawOrder[])];
  const total = Number(hist?.total);
  return { list, truncated: Number.isFinite(total) && total > (hist?.data || []).length, from, to };
}

function toItem(acc: string, o: RawOrder, at: string): Item | null {
  const qty = Number(o.fillQuantity) || 0;
  const symbol = String(o.symbol || "").trim().toUpperCase();
  const side = String(o.side || "").toUpperCase();
  if (qty <= 0 || !symbol || (side !== "NB" && side !== "NS") || o.id === undefined || o.id === null) return null;
  return {
    id: `dnse-${acc}-${o.id}`, acc, orderId: String(o.id), symbol, side: side === "NB" ? "buy" : "sell",
    qty, price: Number(o.averagePrice) || Number(o.price) || 0,
    orderType: String(o.orderType || ""), status: String(o.orderStatus || ""),
    transDate: String(o.transDate || "").slice(0, 10), createdAt: String(o.createdDate || ""), modifiedAt: String(o.modifiedDate || ""),
    receivedAt: at,
  };
}

// ───────────── Hộp chờ ─────────────

async function ownerId(supabase: ReturnType<typeof createClient>) {
  const { data, error } = await supabase.from("app_data").select("user_id, value").eq("key", "slReminderSettings");
  if (error) throw new Error(error.message);
  const row = (data || []).find((r) => (r.value as { telegramBotToken?: string })?.telegramBotToken) || (data || [])[0];
  return row ? (row.user_id as string) : null;
}

async function readKey(supabase: ReturnType<typeof createClient>, userId: string, key: string) {
  const { data } = await supabase.from("app_data").select("value").eq("user_id", userId).eq("key", key).maybeSingle();
  return data?.value ?? null;
}

// Gộp lệnh mới vào hộp. Lệnh khớp dần (khớp một phần rồi khớp tiếp) thì cập nhật khối lượng / giá TB,
// giữ receivedAt cũ. Trả các lệnh mới hẳn và các lệnh vừa khớp thêm (để báo Telegram).
function merge(inbox: Item[], found: Item[]) {
  const byId = new Map(inbox.map((x) => [x.id, x]));
  const fresh: Item[] = [];
  const grown: { item: Item; was: number }[] = [];
  let updated = 0;
  for (const f of found) {
    const old = byId.get(f.id);
    if (!old) { byId.set(f.id, f); fresh.push(f); continue; }
    if (old.qty !== f.qty || old.price !== f.price || old.status !== f.status) {
      const next = { ...f, receivedAt: old.receivedAt, updatedAt: f.receivedAt };
      byId.set(f.id, next);
      updated += 1;
      if (f.qty > old.qty) grown.push({ item: next, was: old.qty });
    }
  }
  const list = [...byId.values()].sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || "")).slice(-KEEP);
  return { list, fresh, grown, changed: fresh.length + updated > 0 };
}

// ───────────── Telegram ─────────────

const fmt = (n: number) => new Intl.NumberFormat("vi-VN").format(Math.round(n));
function hhmm(iso: string) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t + 7 * 3600000);
  return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
}

// 📥 HPG 🟢 MUA 1.000 @ 27.200
// DNSE 0001234567 · 10:15
async function notify(supabase: ReturnType<typeof createClient>, userId: string, items: { item: Item; was: number }[]) {
  if (!TELEGRAM || !items.length) return "off";
  const settings = ((await readKey(supabase, userId, "slReminderSettings")) || {}) as { telegramBotToken?: string };
  const { chatId, topic } = chanChat("vn"); // chủ đề VN-Stock (chưa đặt thì về chủ đề vào lệnh)
  if (!settings.telegramBotToken || !chatId) return "no telegram";
  const res = ((await readKey(supabase, userId, "resources")) || {}) as { accounts?: { name?: string; dnseAccount?: string }[] };
  const accName = (acc: string) => (res.accounts || []).find((a) => a && String(a.dnseAccount || "").replace(/\D/g, "") === acc)?.name || `DNSE ${acc}`;
  const out: string[] = [];
  for (const { item, was } of items.slice(0, 10)) {
    const add = item.qty - was;
    const head = item.side === "buy" ? `📥 ${item.symbol} 🟢 MUA` : `📤 ${item.symbol} 🔴 BÁN`;
    const part = was > 0 ? ` (khớp thêm ${fmt(add)}, tổng ${fmt(item.qty)})` : "";
    const when = item.src === "email"
      ? `ngày ${item.transDate.slice(8, 10)}/${item.transDate.slice(5, 7)} (email DNSE)${(item.fee || item.tax) ? ` · phí+thuế ${fmt((item.fee || 0) + (item.tax || 0))}` : ""}\n→ Ghi SL ban đầu ở trang SL hiện tại`
      : hhmm(item.modifiedAt || item.createdAt);
    const text = `${head} ${fmt(was > 0 ? add : item.qty)} @ ${fmt(item.price)}${part}\n${accName(item.acc)} · ${when}`;
    const r = await fetch(`https://api.telegram.org/bot${settings.telegramBotToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, ...(topic ? { message_thread_id: topic } : {}), disable_web_page_preview: true }),
    });
    out.push(r.ok ? "sent" : `telegram ${r.status}`);
  }
  return out.join(",");
}

// Đọc-sửa-ghi cả khối, ghi xong đọc lại kiểm (hai lượt chạy chồng nhau thì lượt sau ghi lại)
async function saveInbox(supabase: ReturnType<typeof createClient>, userId: string, found: Item[]) {
  let result = merge([], []);
  for (let attempt = 0; attempt < 3; attempt++) {
    const inbox = (await readKey(supabase, userId, INBOX_KEY)) as Item[] | null;
    result = merge(Array.isArray(inbox) ? inbox : [], found);
    if (!result.changed) break;
    const { error } = await supabase.from("app_data").upsert(
      { user_id: userId, key: INBOX_KEY, value: result.list, updated_at: new Date().toISOString() },
      { onConflict: "user_id,key" },
    );
    if (error) throw new Error(error.message);
    await new Promise((r) => setTimeout(r, 150 + Math.random() * 300));
    const back = (await readKey(supabase, userId, INBOX_KEY)) as Item[] | null;
    if (Array.isArray(back) && found.every((f) => back.some((x) => x.id === f.id))) break;
  }
  return result;
}

// Lệnh từ email báo cáo khớp lệnh (đã gộp theo ngày / mã / chiều). Không có số hiệu lệnh → id theo
// tiểu khoản + ngày + mã + chiều; createdAt giả 09:00 VN + thứ tự dòng, chỉ để giữ thứ tự cho FIFO.
async function pushRun(req: Request, at: string, dry: boolean, quiet: boolean) {
  let body: { items?: unknown[] } = {};
  try { body = await req.json(); } catch { return json({ ok: false, error: "body không phải JSON" }, 400); }
  const raw = Array.isArray(body.items) ? body.items : [];
  const found: Item[] = [];
  const bad: unknown[] = [];
  raw.forEach((r0, i) => {
    const r = (r0 || {}) as Record<string, unknown>;
    const acc = String(r.acc || "").replace(/\D/g, "");
    const date = String(r.date || "");
    const symbol = String(r.symbol || "").trim().toUpperCase();
    const side = r.side === "sell" ? "sell" : r.side === "buy" ? "buy" : "";
    const qty = Number(r.qty) || 0, price = Number(r.price) || 0;
    if (!acc || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !symbol || !side || qty <= 0 || price <= 0) { bad.push(r0); return; }
    const t = Date.parse(`${date}T02:00:00Z`) + (Number(r.seq) || i) * 1000;
    found.push({
      id: `dnse-${acc}-${date}-${symbol}-${side}`, acc, orderId: "", symbol, side, qty, price,
      orderType: "", status: "email", transDate: date, createdAt: new Date(t).toISOString(), modifiedAt: "",
      receivedAt: at, fee: Math.max(0, Number(r.fee) || 0), tax: Math.max(0, Number(r.tax) || 0), src: "email",
    });
  });
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const userId = await ownerId(supabase);
  if (!userId) return json({ ok: false, error: "no owner" }, 500);
  if (dry) {
    const inbox = ((await readKey(supabase, userId, INBOX_KEY)) || []) as Item[];
    const ids = new Set(inbox.map((x) => x.id));
    return json({ ok: true, dry: true, parsed: found.length, bad: bad.length, fresh: found.filter((f) => !ids.has(f.id)).length,
      inbox: inbox.length, inboxApi: inbox.filter((x) => x.src !== "email").length });
  }
  let result;
  try { result = await saveInbox(supabase, userId, found); } catch (e) { return json({ ok: false, error: String((e as Error).message || e) }, 500); }
  const since = vnDate(Date.now() - 3 * 86400000);
  const news = [...result.fresh.map((item) => ({ item, was: 0 })), ...result.grown].filter((x) => x.item.transDate >= since);
  let telegram = "skip";
  if (!quiet && news.length) {
    try { telegram = await notify(supabase, userId, news); } catch (e) { telegram = String((e as Error).message || e); }
  }
  return json({ ok: true, parsed: found.length, bad: bad.length, fresh: result.fresh.length, grown: result.grown.length, total: result.list.length, telegram,
    freshList: result.fresh.map((x) => `${x.transDate} ${x.side === "buy" ? "MUA" : "BÁN"} ${x.symbol} ${x.qty}@${x.price}`) });
}

// ───────────── Lượt chạy ─────────────

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const tick = url.searchParams.get("tick") === "1";
  const test = url.searchParams.get("test") === "1";
  const days = Math.min(365, Math.max(1, Math.round(Number(url.searchParams.get("days")) || LOOKBACK_DAYS)));
  const keyed = !!RELAY_KEY && url.searchParams.get("key") === RELAY_KEY;
  // tick không cần khoá (chỉ đồng bộ, không trả dữ liệu ra ngoài); thử / lấy bù thì cần khoá
  if (!tick && !keyed) return json({ ok: false, error: "bad key" }, 401);
  const at = new Date().toISOString();
  if (url.searchParams.get("push") === "1") return await pushRun(req, at, url.searchParams.get("dry") === "1", url.searchParams.get("quiet") === "1");
  if (!API_KEY || !API_SECRET) return json({ ok: false, error: "chưa đặt DNSE_API_KEY / DNSE_API_SECRET" }, 200);

  const found: Item[] = [];
  const report: Record<string, unknown>[] = [];
  let accounts: string[] = [];
  try {
    accounts = await accountList();
    for (const acc of accounts) {
      const { list, truncated, from, to } = await ordersOf(acc, tick ? LOOKBACK_DAYS : days);
      const items = list.map((o) => toItem(acc, o, at)).filter((x): x is Item => !!x);
      const ids = new Set<string>();
      for (const it of items) { if (!ids.has(it.id)) { ids.add(it.id); found.push(it); } }
      report.push({ acc, from, to, orders: list.length, filled: ids.size, truncated });
    }
  } catch (e) {
    const error = String((e as Error).message || e);
    console.error("dnse", error);
    return json({ ok: false, error, accounts }, 502);
  }
  if (test) {
    return json({ ok: true, test: true, accounts: report, sample: found.slice(-3).map(({ symbol, side, qty, price, transDate }) => ({ symbol, side, qty, price, transDate })) });
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const userId = await ownerId(supabase);
  if (!userId) return json({ ok: false, error: "no owner" }, 500);

  // Đọc-sửa-ghi cả khối, ghi xong đọc lại kiểm (hai lượt chạy chồng nhau thì lượt sau ghi lại)
  let result = merge([], []);
  for (let attempt = 0; attempt < 3; attempt++) {
    const inbox = (await readKey(supabase, userId, INBOX_KEY)) as Item[] | null;
    result = merge(Array.isArray(inbox) ? inbox : [], found);
    if (!result.changed) break;
    const { error } = await supabase.from("app_data").upsert(
      { user_id: userId, key: INBOX_KEY, value: result.list, updated_at: new Date().toISOString() },
      { onConflict: "user_id,key" },
    );
    if (error) return json({ ok: false, error: error.message }, 500);
    await new Promise((r) => setTimeout(r, 150 + Math.random() * 300));
    const back = (await readKey(supabase, userId, INBOX_KEY)) as Item[] | null;
    if (Array.isArray(back) && found.every((f) => back.some((x) => x.id === f.id))) break;
  }

  // Chỉ báo lệnh khớp HÔM NAY (lượt đầu tiên / lấy bù sẽ thấy cả trăm lệnh cũ — không báo những cái đó)
  const today = vnDate(Date.now());
  const news = [
    ...result.fresh.map((item) => ({ item, was: 0 })),
    ...result.grown,
  ].filter((x) => x.item.transDate === today);
  let telegram = "skip";
  if (tick && news.length) {
    try { telegram = await notify(supabase, userId, news); } catch (e) { telegram = String((e as Error).message || e); }
  }
  console.log("dnse", JSON.stringify({ accounts: report, fresh: result.fresh.length, grown: result.grown.length, telegram }));
  return json({ ok: true, accounts: report, fresh: result.fresh.length, grown: result.grown.length, total: result.list.length, telegram });
});
