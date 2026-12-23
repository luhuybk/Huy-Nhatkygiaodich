// Supabase Edge Function: EA MT5 (KeoSLDuoiNen trên VPS) báo lệnh mới khớp → hộp chờ của nhật ký.
//
//   POST .../functions/v1/mt5-journal?key=<ALERT_RELAY_KEY>
//   {"login": 213566823, "accountName": "1. Trading - Dài", "ticket": 123456789,
//    "symbol": "EURUSDm", "side": "buy", "time": 1761700000}      (time = giây UTC lúc khớp)
//   Lệnh đóng hẳn: thêm "event": "close", "volume": 0.5 (lot lúc vào), "fees": -1.2 (hoa hồng + qua đêm),
//   "closes": [{"time": 1761800000, "lots": 0.2, "profit": 30.5}, ...] (mỗi lần đóng / chốt bớt một dòng).
//   Lệnh có SL thì cả hai gói kèm "risk": 146.2 (tiền mất nếu chạm SL ban đầu), "currency": "USD".
//   Có giá khớp thì kèm "price": "2650.80" (chuỗi số) → app đo trượt giá so với lúc bấm nút điền lệnh.
//   EA v2.97 kèm thêm "otype": "market|limit|stop", "oprice": "<giá đặt>", "osetup": <giây UTC lúc đặt>, "lot": 0.5,
//   "sl": "<SL>", "spread": "<spread lúc báo>", "spreadN": "<spread thường>" → app ghi "Vào bằng", trượt giá (khớp so với
//   giá đặt), Spread/SL cho mọi lệnh kể cả đặt trên điện thoại. Mọi ô đều tuỳ chọn.
//   EA v2.94 vừa nới SL ban đầu thêm spread thì gói khớp kèm "slFrom": "87.435", "slTo": "87.445", "padSpread": "1.0"
//   → tin 📥 thêm dòng "🛡 SL nới +1 spread: 87.435 → 87.445".
//
// Dùng chung khoá với alert-relay (EA lấy địa chỉ alert-relay trong KeoSL_telegram.txt rồi đổi tên
// function), nên không phải dán thêm khoá nào lên VPS.
//
// Không ghi thẳng vào "trades": app đang mở giữ cả danh sách trong bộ nhớ và ghi đè nguyên khối,
// lệnh chèn từ đây sẽ mất ở lần lưu kế tiếp. Ghi vào app_data "mt5Inbox", app tự lấy ra tạo lệnh
// (src/lib/mt5Inbox.js) và đánh dấu đã nhận ở khoá riêng "mt5InboxSeen".
// Gửi trùng (EA khởi động lại, mạng chập chờn) thì trả ok + dup, không thêm lần hai.
// Thêm "test": true vào JSON để thử khoá + đường đi mà không ghi lệnh nào.
//
// Lệnh mới khớp → tin "📥 Vào lệnh" vào nhóm riêng (_shared/mt5Fill.ts). Còn kịp nhắc trước lần EA tự kéo
// thì kèm nút "🔁 Nến re-entry" (rn|<login>-<ticket>|<khung>, telegram-webhook xử lý): EA bỏ qua nến vào lệnh,
// nến vào là re-entry thì bấm để được nhắc dời SL tay 1 lần lúc nến đó đóng. Khung lấy ở Tài khoản
// (ô Số MT5 + Khung). Gói đến muộn quá 30 phút (quét bù lịch sử lúc gắn EA) thì không báo.
// Tắt: supabase secrets set MT5_FILL_TELEGRAM=off
//
// Bảng dời SL (EA v2.90+): "event": "sl" — mỗi lệnh mỗi nến một dòng (status moved/be/keep/skip/wait/closed,
// slOld, slNew, pnl nếu chạm SL…). Ghi ô riêng slMove:<login>:<ticket>:<bar>; alert-relay tick gom theo tài khoản
// thành một tin Telegram — xem _shared/slBoard.ts. Gói khớp mới / gói đóng còn ghi mốc slMove:<login>:<ticket>:0
// ("open" / "gone") cho canh chừng EA + lịch sử SL (_shared/eaWatch.ts).
//
// Bảng SL ThinkTrader (scripts/thinktrader-sl.mjs, nhắc dời tay): "event": "ttsl", {login, accountName, tf, at, rows: [...]}
// → ghi đè cả bảng vào app_data "thinktraderSl"; trang "SL hiện tại" trên web hiện thành mục riêng.
//
// Số đo spread lúc bấm nút điền lệnh (tradingview/_cdp exness_fill.mjs / think_fill.mjs): "event": "spread",
// {broker, tk, sym, side, entry, plan, sl, spread, pct, pend, blk, at} → nối vào app_data "spreadLog" (giữ 900 dòng mới
// nhất); app tự gắn vào lệnh khớp sau đó cùng mã + chiều (src/lib/spreadLog.js). Thêm "kind": "click" = giá Bán/Mua
// đúng lúc bấm nút xác nhận trên sàn {sym, side, bid, ask, at, lot, open, sl, txt} → app đo trượt giá của sàn.
//
// Lệnh chờ (EA v2.98): "event": "pending", {login, accountName, at, orders: [{ticket, symbol, type (buy_limit / sell_stop …),
// price, sl, tp, lot, setup, exp, digits, bid, ask}]} — gửi khi danh sách đổi và 5 phút một lần → ghi đè app_data
// "mt5Pending:<login>"; alert-relay ?slnow=1 trả kèm "pending" cho bảng ON AIR trên TradingView (tradingview/_cdp/onair.mjs).
//
// Hẹn lệnh thứ 2 (EA v2.99, 21/12) — xem _shared/mt5Plan.ts: "plan_add" (nút Fib lúc chợ đóng) → app_data "mt5Plans";
// "plans" {login} → EA nhận {ea: "<dòng>;<dòng>"}; "plan_status" {login, id, state, ticket, lot, price, msg, late, n} → tin Telegram.
//
// Xu hướng Base / Quote + ĐCT + gấp khúc tự ghi (23/12) — xem _shared/fxCond.ts: "fx_need" {since} → lệnh FX chưa có số;
// "fx_cond" {rows: [{id: "<login>-<ticket>", sym, at, v, tf: {H4: {b: [ct, nh, ⚠️, gấp, nến], q: […]}, …}}]} → app_data "fxCondLog".
//
// Deploy: supabase functions deploy mt5-journal --no-verify-jwt

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { normTf, reentryPlan, vnTime } from "../_shared/alertRecheck.ts";
import { FX_LOG_KEY, fxNeed, mergeFx, parseFxRows } from "../_shared/fxCond.ts";
import { fillChat, shortSymbol } from "../_shared/mt5Fill.ts";
import { addedText, applyStatus, eaRows, parsePlanAdd, type Plan, PLAN_KEY, planTelegram, prunePlans } from "../_shared/mt5Plan.ts";
import { parseSlRow, SL_MOVE_PREFIX, slReplaces, slRowKey, type SlRow } from "../_shared/slBoard.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RELAY_KEY = Deno.env.get("ALERT_RELAY_KEY") || "";
const INBOX_KEY = "mt5Inbox";
const KEEP = 1000; // giữ 1000 lệnh gần nhất — đủ để lệnh nào cũng kịp được app nhận
const FILL_TG = (Deno.env.get("MT5_FILL_TELEGRAM") || "").toLowerCase() !== "off";
const FILL_FRESH_MS = 30 * 60 * 1000; // gói vào lệnh đến muộn hơn thế = quét bù lịch sử, không báo

type Close = { time: number; lots: number; profit: number };
type Item = {
  id: string; login: string; accountName: string; ticket: string; symbol: string; side: string; time: number; receivedAt: string;
  event?: "close"; volume?: number; fees?: number; closes?: Close[]; risk?: number; currency?: string;
  slFrom?: string; slTo?: string; padSpread?: string; // EA v2.94: SL ban đầu đã được nới thêm spread
  price?: string; // giá khớp thật (thinktrader-journal.mjs + EA v2.97 gửi) → đo trượt giá
  // EA v2.97: kiểu lệnh + giá đặt + lot + SL + spread lúc báo → "Vào bằng", trượt giá, Spread/SL cho cả lệnh điện thoại
  otype?: "market" | "limit" | "stop"; oprice?: string; osetup?: number; lot?: number; sl?: string; spread?: string; spreadN?: string;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const clean = (v: unknown, max = 64) => String(v ?? "").trim().slice(0, max);

// Chủ nhật ký = người đã cài bot Telegram (app một người dùng), giống alert-relay
async function ownerId(supabase: ReturnType<typeof createClient>) {
  const { data, error } = await supabase.from("app_data").select("user_id, value").eq("key", "slReminderSettings");
  if (error) throw new Error(error.message);
  const row = (data || []).find((r) => (r.value as { telegramBotToken?: string })?.telegramBotToken) || (data || [])[0];
  return row ? (row.user_id as string) : null;
}

async function readInbox(supabase: ReturnType<typeof createClient>, userId: string) {
  const { data } = await supabase.from("app_data").select("value").eq("user_id", userId).eq("key", INBOX_KEY).maybeSingle();
  return (Array.isArray(data?.value) ? data!.value : []) as Item[];
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);
  const url = new URL(req.url);
  if (!RELAY_KEY || url.searchParams.get("key") !== RELAY_KEY) return json({ ok: false, error: "bad key" }, 401);

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch (_e) { return json({ ok: false, error: "bad json" }, 400); }
  if (body.event === "sl") return await slEvent(body);
  if (body.event === "ttsl") return await ttslEvent(body);
  if (body.event === "spread") return await spreadEvent(body);
  if (body.event === "pending") return await pendingEvent(body);
  if (body.event === "plan_add" || body.event === "plans" || body.event === "plan_status") return await planEvent(body);
  if (body.event === "fx_need" || body.event === "fx_cond") return await fxEvent(body);
  const login = clean(body.login).replace(/\D/g, "");
  const ticket = clean(body.ticket).replace(/\D/g, "");
  const symbol = clean(body.symbol, 32);
  const time = Math.round(Number(body.time));
  if (!login || !ticket || !symbol || !Number.isFinite(time) || time <= 0) return json({ ok: false, error: "missing login/ticket/symbol/time" }, 400);

  const item: Item = {
    id: `${login}-${ticket}`, login, ticket, symbol, time,
    accountName: clean(body.accountName, 120),
    side: clean(body.side).toLowerCase() === "sell" ? "sell" : "buy",
    receivedAt: new Date().toISOString(),
  };
  const risk = Number(body.risk);
  if (Number.isFinite(risk) && risk > 0) {
    item.risk = Math.round(risk * 100) / 100;
    item.currency = clean(body.currency, 8).toUpperCase();
  }
  // EA v2.94 nới SL ban đầu thêm spread → gửi kèm SL gốc / SL mới (giữ nguyên chuỗi số để đúng số lẻ của mã)
  const num = (v: unknown) => { const t = clean(v, 24); return /^\d+(\.\d+)?$/.test(t) ? t : ""; };
  if (num(body.price) && Number(num(body.price)) > 0) item.price = num(body.price);
  const otype = clean(body.otype, 8).toLowerCase();
  if (otype === "market" || otype === "limit" || otype === "stop") item.otype = otype;
  for (const k of ["oprice", "sl", "spread", "spreadN"] as const) if (num(body[k]) && Number(num(body[k])) > 0) item[k] = num(body[k]);
  if (Number(body.lot) > 0) item.lot = Math.round(Number(body.lot) * 100) / 100;
  if (Number(body.osetup) > 0) item.osetup = Math.round(Number(body.osetup));
  if (num(body.slFrom) && num(body.slTo)) {
    item.slFrom = num(body.slFrom);
    item.slTo = num(body.slTo);
    item.padSpread = num(body.padSpread) || "1.0";
  }
  if (body.event === "close") {
    const closes = (Array.isArray(body.closes) ? body.closes : []).slice(0, 100).map((c: Record<string, unknown>) => ({
      time: Math.round(Number(c?.time)), lots: Number(c?.lots), profit: Number(c?.profit),
    })).filter((c: Close) => c.time > 0 && Number.isFinite(c.lots) && Number.isFinite(c.profit));
    if (!closes.length) return json({ ok: false, error: "close without closes" }, 400);
    item.id = `${login}-${ticket}-close`;
    item.event = "close";
    item.closes = closes;
    item.volume = Number.isFinite(Number(body.volume)) ? Number(body.volume) : 0;
    item.fees = Number.isFinite(Number(body.fees)) ? Number(body.fees) : 0;
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const userId = await ownerId(supabase);
  if (!userId) return json({ ok: false, error: "no owner" }, 500);
  // "test": true → chỉ kiểm khoá + dữ liệu, không ghi gì (thử đường đi mà không đẻ lệnh giả)
  if (body.test === true) return json({ ok: true, test: true, item });
  // "test": "fill" → không ghi hộp chờ, chỉ gửi thử tin 📥 Vào lệnh (bỏ qua luật gói cũ) và trả lý do
  // nếu không gửi được — để soát cấu hình (Số MT5, Khung, Telegram) mà không phải chờ lệnh thật.
  if (body.test === "fill") return json({ ok: true, test: "fill", ...(await fillMessage(supabase, userId, item, true)) });

  // Đọc-sửa-ghi cả khối: hai MT5 báo cùng lúc thì một bên có thể ghi đè bên kia, nên ghi xong đọc
  // lại kiểm, mất thì ghi lại (tối đa 3 lần).
  let stored = false;
  let dup = false;
  for (let attempt = 0; attempt < 3 && !stored; attempt++) {
    const inbox = await readInbox(supabase, userId);
    const had = inbox.find((x) => x.id === item.id);
    if (had) {
      // Gói khớp gửi lại (EA khởi động lại quét bù 3 ngày) mà bản đã lưu chưa có số của EA v2.97 (kiểu lệnh, giá đặt, giá
      // khớp, spread…) → bù các ô còn thiếu vào bản đã lưu. Vẫn tính là gửi trùng: không báo Telegram, app không tạo lệnh mới.
      const extra: Partial<Item> = {};
      for (const k of ["otype", "oprice", "osetup", "lot", "sl", "spread", "spreadN", "price"] as const) {
        if (item[k] !== undefined && had[k] === undefined) (extra as Record<string, unknown>)[k] = item[k];
      }
      if (!item.event && !had.event && Object.keys(extra).length) {
        const next = inbox.map((x) => (x === had ? { ...x, ...extra } : x));
        const { error } = await supabase.from("app_data").upsert(
          { user_id: userId, key: INBOX_KEY, value: next, updated_at: new Date().toISOString() },
          { onConflict: "user_id,key" },
        );
        if (error) return json({ ok: false, error: error.message }, 500);
      }
      dup = attempt === 0;
      stored = true;
      break;
    }
    const next = [...inbox, item].slice(-KEEP);
    const { error } = await supabase.from("app_data").upsert(
      { user_id: userId, key: INBOX_KEY, value: next, updated_at: new Date().toISOString() },
      { onConflict: "user_id,key" },
    );
    if (error) return json({ ok: false, error: error.message }, 500);
    await new Promise((r) => setTimeout(r, 150 + Math.random() * 300));
  }
  if (!stored) stored = (await readInbox(supabase, userId)).some((x) => x.id === item.id);
  if (!stored) return json({ ok: false, error: "write lost" }, 503);
  // Mốc khớp / đóng lệnh cho canh chừng EA + lịch sử SL (_shared/eaWatch.ts). Gói khớp gửi lại (EA khởi động lại) hay đến
  // muộn (quét bù lịch sử — gói đóng theo sau vài giây) thì không ghi "open": ghi là canh nhầm lệnh đã đóng. Lệnh quét bù mà
  // còn mở thì EA vừa khởi động cũng gửi ngay bảng "SL hiện tại".
  const pre = !item.event && !dup ? await accountTf(supabase, userId, item).catch(() => null) : null;
  if (item.event === "close" || (!dup && Date.now() - item.time * 1000 <= FILL_FRESH_MS)) {
    try { await writeMark(supabase, userId, item, pre?.tf || null); } catch (e) { console.error("mark failed", item.id, String((e as Error).message || e)); }
  }
  if (dup) return json({ ok: true, dup: true, id: item.id });
  let fill: unknown;
  if (!item.event && FILL_TG) {
    try { fill = (await fillMessage(supabase, userId, item, false, pre)).fill; } catch (e) { fill = String((e as Error).message || e); }
    console.log("fill", item.id, item.symbol, item.accountName, JSON.stringify(fill)); // EA không in khi thành công → xem ở Logs
  }
  return json({ ok: true, id: item.id, fill });
});

// ───────────── Tin khớp lệnh + nút 🔁 Nến re-entry ─────────────

type Account = { name?: string; mt5Login?: string; timeframes?: string[] };

async function readKey(supabase: ReturnType<typeof createClient>, userId: string, key: string) {
  const { data } = await supabase.from("app_data").select("value").eq("user_id", userId).eq("key", key).maybeSingle();
  return data?.value ?? null;
}

// Khung của tài khoản: ô Khung ở Tài khoản; chưa chọn thì khung của lệnh gần nhất trong nhật ký (như app)
async function accountTf(supabase: ReturnType<typeof createClient>, userId: string, item: Item) {
  const res = (await readKey(supabase, userId, "resources")) as { accounts?: Account[] } | null;
  const list = (res?.accounts || []).filter((a) => a && a.name);
  const acc = list.find((a) => String(a.mt5Login || "").replace(/\D/g, "") === item.login) ||
    list.find((a) => a.name!.trim().toLowerCase() === item.accountName.trim().toLowerCase());
  if (!acc) return { acc: null, tf: null };
  const own = (acc.timeframes || []).map(normTf).find(Boolean);
  if (own) return { acc, tf: own };
  const trades = (await readKey(supabase, userId, "trades")) as { account?: string; timeframe?: string; entryDate?: string; entryTime?: string }[] | null;
  const last = (Array.isArray(trades) ? trades : [])
    .filter((t) => t && t.account === acc.name && normTf(t.timeframe))
    .sort((a, b) => `${b.entryDate || ""} ${b.entryTime || ""}`.localeCompare(`${a.entryDate || ""} ${a.entryTime || ""}`))[0];
  return { acc, tf: last ? normTf(last.timeframe) : null };
}

async function fillMessage(supabase: ReturnType<typeof createClient>, userId: string, item: Item, test = false,
  pre?: Awaited<ReturnType<typeof accountTf>> | null) {
  const { acc, tf } = pre || await accountTf(supabase, userId, item);
  const info: Record<string, unknown> = { account: acc?.name || null, mt5Login: acc?.mt5Login || null, timeframes: acc?.timeframes || null, tf };
  const now = Date.now();
  const fillMs = item.time * 1000;
  if (!test && now - fillMs > FILL_FRESH_MS) return { ...info, fill: "old" };
  const plan = tf ? reentryPlan(tf, fillMs, shortSymbol(item.symbol)) : null;
  // Nút 🔁 chỉ khi nhắc còn kịp trước lần EA tự kéo (nến vào đóng lúc nghỉ đêm thì thường EA kéo trước 8h45)
  const canRemind = !!plan && plan.useful && now < plan.eaAt;
  if (plan) Object.assign(info, { close: vnTime(plan.close, now), remindAt: vnTime(plan.at, now), eaAt: vnTime(plan.eaAt, now), button: canRemind });
  const { data } = await supabase.from("app_data").select("value").eq("user_id", userId).eq("key", "slReminderSettings").maybeSingle();
  const settings = (data?.value || {}) as { telegramBotToken?: string };
  const { chatId, topic } = fillChat();
  if (!settings.telegramBotToken || !chatId) return { ...info, fill: "no telegram" };

  // 📥 XAUUSD 🟢 BUY
  // Trading - Ngắn · H4 · 14:05
  // 🔁 Re-entry? Bấm → nhắc dời SL 17:01
  const side = item.side === "sell" ? "🔴 SELL" : "🟢 BUY";
  const meta = [acc?.name || item.accountName || item.login, tf, vnTime(fillMs, now)];
  const lines = [
    `${test ? "🧪 THỬ · " : ""}📥 ${shortSymbol(item.symbol)} ${side}`,
    meta.filter(Boolean).join(" · "),
  ];
  if (item.slFrom && item.slTo) {
    const k = Number(item.padSpread);
    lines.push(`🛡 SL nới +${Number.isFinite(k) && k !== 1 ? `${k} ` : "1 "}spread: ${item.slFrom} → ${item.slTo}`);
  }
  if (canRemind) lines.push(`🔁 Re-entry? Bấm → nhắc dời SL ${vnTime(plan!.at, now)}`);
  const payload: Record<string, unknown> = { chat_id: chatId, text: lines.join("\n") };
  if (canRemind) {
    payload.reply_markup = { inline_keyboard: [[{ text: "🔁 Nến re-entry", callback_data: `rn|${item.login}-${item.ticket}|${tf}` }]] };
  }
  if (topic) payload.message_thread_id = topic;
  const res = await fetch(`https://api.telegram.org/bot${settings.telegramBotToken}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  });
  if (res.ok) return { ...info, fill: "sent" };
  const why = await res.text().catch(() => "");
  return { ...info, fill: `telegram ${res.status}`, telegram: why.slice(0, 300) };
}

// ───────────── Bảng dời SL ─────────────

// Mốc slMove:<login>:<ticket>:0 — "open" lúc khớp (khung của tài khoản, đã có SL chưa), "gone" lúc đóng hẳn. Bảng Telegram
// bỏ qua ô bar = 0; canh chừng EA biết lệnh mới khớp chưa có dòng nến nào và lệnh đã đóng; lịch sử SL lấy giờ vào / đóng.
async function writeMark(supabase: ReturnType<typeof createClient>, userId: string, item: Item, tf: string | null) {
  const close = item.event === "close";
  const at = new Date().toISOString();
  const row: SlRow = {
    login: item.login, accountName: item.accountName, ticket: item.ticket, symbol: item.symbol,
    side: item.side === "sell" ? "sell" : "buy", status: close ? "gone" : "open", no: "", tf: tf || "", bar: 0,
    slOld: 0, slNew: 0, level: 0, open: 0, digits: 0, currency: item.currency || "", note: "", at, openedAt: item.time,
    ...(close ? { closedAt: Math.max(...(item.closes || []).map((c) => c.time)) } : { hasSl: !!item.risk }),
  };
  const { error } = await supabase.from("app_data").upsert(
    { user_id: userId, key: `${SL_MOVE_PREFIX}${item.login}:${item.ticket}:0`, value: row, updated_at: at },
    { onConflict: "user_id,key" },
  );
  if (error) throw new Error(error.message);
}

async function slEvent(body: Record<string, unknown>) {
  const row = parseSlRow(body);
  if (!row) return json({ ok: false, error: "bad sl row" }, 400);
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const userId = await ownerId(supabase);
  if (!userId) return json({ ok: false, error: "no owner" }, 500);
  if (body.test === true) return json({ ok: true, test: true, row, key: slRowKey(row) });
  const key = slRowKey(row);
  const { data } = await supabase.from("app_data").select("value").eq("user_id", userId).eq("key", key).maybeSingle();
  const prev = data?.value as SlRow | null;
  if (!slReplaces(prev, row)) return json({ ok: true, kept: prev!.status });
  // EA khởi động lại gửi lại y hệt dòng cũ: khỏi ghi, để giờ của dòng vẫn là lúc nội dung đổi lần cuối
  if (prev && JSON.stringify({ ...prev, at: "" }) === JSON.stringify({ ...row, at: "" })) return json({ ok: true, same: true, key });
  const { error } = await supabase.from("app_data").upsert(
    { user_id: userId, key, value: row, updated_at: new Date().toISOString() },
    { onConflict: "user_id,key" },
  );
  if (error) return json({ ok: false, error: error.message }, 500);
  return json({ ok: true, key });
}

// Bảng SL ThinkTrader: chỉ giữ các ô đã biết, số là số, chữ cắt ngắn
const TT_STATES = ["move", "wait", "keep", "skip", "few", "nobars"];
async function ttslEvent(body: Record<string, unknown>) {
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const login = clean(body.login).replace(/\D/g, "");
  if (!login || !Array.isArray(body.rows)) return json({ ok: false, error: "bad ttsl" }, 400);
  const rows = (body.rows as Record<string, unknown>[]).slice(0, 60).filter((r) => r && typeof r === "object").map((r) => ({
    ticket: clean(r.ticket).replace(/\D/g, ""), ticker: clean(r.ticker, 16), symbol: clean(r.symbol, 32),
    side: clean(r.side).toLowerCase() === "sell" ? "sell" : "buy", units: n(r.units), open: n(r.open), sl: n(r.sl),
    price: n(r.price), openTime: Math.round(n(r.openTime)), be: r.be === true,
    st: TT_STATES.includes(clean(r.st)) ? clean(r.st) : "nobars", newSl: n(r.newSl), n: Math.round(n(r.n)),
    extreme: n(r.extreme), note: clean(r.note, 160), bar: Math.round(n(r.bar)), remindedAt: Math.round(n(r.remindedAt)),
  }));
  const value = {
    login, accountName: clean(body.accountName, 60) || "ThinkTrader", tf: clean(body.tf, 8).toUpperCase() || "D1",
    at: Math.round(n(body.at)) || Math.round(Date.now() / 1000), receivedAt: new Date().toISOString(), rows,
  };
  if (body.test === true) return json({ ok: true, test: true, rows: rows.length });
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const userId = await ownerId(supabase);
  if (!userId) return json({ ok: false, error: "no owner" }, 500);
  const { error } = await supabase.from("app_data").upsert(
    { user_id: userId, key: "thinktraderSl", value, updated_at: value.receivedAt },
    { onConflict: "user_id,key" },
  );
  if (error) return json({ ok: false, error: error.message }, 500);
  return json({ ok: true, rows: rows.length });
}

// Số đo spread lúc điền lệnh: chỉ giữ các ô đã biết, số là số
const SPREAD_KEY = "spreadLog";
const SPREAD_KEEP = 900; // số đo lúc bấm nút + dòng "click" (giá lúc bấm xác nhận)
const body_num = (v: unknown) => (v === null || v === undefined || v === "" ? NaN : Number(v));
async function spreadEvent(body: Record<string, unknown>) {
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : NaN);
  const sym = clean(body.sym, 32).toUpperCase();
  const at = Math.round(n(body.at));
  const broker = clean(body.broker, 16).toLowerCase() === "think" ? "think" : "exness";
  const pos = (v: unknown) => (body_num(v) > 0 ? body_num(v) : null);
  let row: Record<string, unknown>;
  if (body.kind === "click") {
    // Giá Bán/Mua đúng lúc bấm nút xác nhận đặt lệnh trên sàn → app so với giá khớp thật = trượt giá của sàn
    const bid = n(body.bid), ask = n(body.ask);
    if (!sym || !(at > 0) || !(bid > 0) || !(ask > 0)) return json({ ok: false, error: "bad spread" }, 400);
    const side = clean(body.side).toLowerCase();
    row = {
      id: `click-${broker}-${sym}-${at}`, kind: "click", broker, tk: clean(body.tk, 40), sym,
      side: side === "sell" || side === "buy" ? side : "", bid, ask, at,
      lot: pos(body.lot), open: pos(body.open), sl: pos(body.sl), txt: clean(body.txt, 60), how: clean(body.how, 12),
    };
  } else {
    const spread = n(body.spread), pct = n(body.pct), entry = n(body.entry), sl = n(body.sl);
    if (!sym || !(at > 0) || !(spread > 0) || !(pct >= 0)) return json({ ok: false, error: "bad spread" }, 400);
    row = {
      id: `${broker}-${sym}-${at}`, broker, tk: clean(body.tk, 40), sym,
      side: clean(body.side).toLowerCase() === "sell" ? "sell" : "buy",
      entry: Number.isFinite(entry) ? entry : null, sl: Number.isFinite(sl) ? sl : null,
      plan: pos(body.plan), // entry kế hoạch (Fib) của lệnh thị trường → đo "đuổi giá"
      spread, pct: Math.round(pct * 100) / 100, pend: body.pend === true, blk: body.blk === true, at,
    };
  }
  if (body.test === true) return json({ ok: true, test: true, row });
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const userId = await ownerId(supabase);
  if (!userId) return json({ ok: false, error: "no owner" }, 500);
  const { data } = await supabase.from("app_data").select("value").eq("user_id", userId).eq("key", SPREAD_KEY).maybeSingle();
  const list = (Array.isArray(data?.value) ? data!.value : []) as { id: string }[];
  if (list.some((x) => x && x.id === row.id)) return json({ ok: true, dup: true });
  const value = [...list, row].slice(-SPREAD_KEEP);
  const { error } = await supabase.from("app_data").upsert(
    { user_id: userId, key: SPREAD_KEY, value, updated_at: new Date().toISOString() },
    { onConflict: "user_id,key" },
  );
  if (error) return json({ ok: false, error: error.message }, 500);
  return json({ ok: true, n: value.length });
}

// Lệnh chờ của một tài khoản (EA v2.98) → ghi đè app_data "mt5Pending:<login>"
const PENDING_TYPES = ["buy_limit", "sell_limit", "buy_stop", "sell_stop", "buy_stop_limit", "sell_stop_limit"];
async function pendingEvent(body: Record<string, unknown>) {
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const login = clean(body.login).replace(/\D/g, "");
  if (!login || !Array.isArray(body.orders)) return json({ ok: false, error: "bad pending" }, 400);
  const orders = (body.orders as Record<string, unknown>[]).slice(0, 100).filter((o) => o && typeof o === "object")
    .map((o) => ({
      ticket: clean(o.ticket).replace(/\D/g, ""), symbol: clean(o.symbol, 32), type: clean(o.type, 16).toLowerCase(),
      price: n(o.price), sl: n(o.sl), tp: n(o.tp), lot: n(o.lot), setup: Math.round(n(o.setup)), exp: Math.round(n(o.exp)),
      digits: Math.round(n(o.digits)), bid: n(o.bid), ask: n(o.ask),
    }))
    .filter((o) => o.ticket && o.symbol && PENDING_TYPES.includes(o.type) && o.price > 0);
  const value = {
    login, accountName: clean(body.accountName, 120), at: Math.round(n(body.at)) || Math.round(Date.now() / 1000),
    receivedAt: new Date().toISOString(), orders,
  };
  if (body.test === true) return json({ ok: true, test: true, orders: orders.length });
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const userId = await ownerId(supabase);
  if (!userId) return json({ ok: false, error: "no owner" }, 500);
  const { error } = await supabase.from("app_data").upsert(
    { user_id: userId, key: `mt5Pending:${login}`, value, updated_at: value.receivedAt },
    { onConflict: "user_id,key" },
  );
  if (error) return json({ ok: false, error: error.message }, 500);
  return json({ ok: true, orders: orders.length });
}

// Xu hướng Base / Quote + ĐCT: máy Mac hỏi lệnh nào còn thiếu ("fx_need") và gửi kết quả về ("fx_cond")
async function fxEvent(body: Record<string, unknown>) {
  const rows = body.event === "fx_cond" ? parseFxRows(body.rows) : [];
  if (body.event === "fx_cond" && !rows.length) return json({ ok: false, error: "bad fx rows" }, 400);
  if (body.test === true) return json({ ok: true, test: true, rows: rows.length });
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const userId = await ownerId(supabase);
  if (!userId) return json({ ok: false, error: "no owner" }, 500);
  // Đọc lỗi thì báo lỗi, đừng coi là sổ rỗng rồi ghi đè mất dòng cũ
  const { data, error } = await supabase.from("app_data").select("value").eq("user_id", userId).eq("key", FX_LOG_KEY).maybeSingle();
  if (error) return json({ ok: false, error: error.message }, 500);
  if (body.event === "fx_need") return json({ ok: true, need: fxNeed(await readInbox(supabase, userId), data?.value, Number(body.since) || 0) });
  const value = mergeFx(data?.value, rows);
  const { error: e2 } = await supabase.from("app_data").upsert(
    { user_id: userId, key: FX_LOG_KEY, value, updated_at: new Date().toISOString() }, { onConflict: "user_id,key" });
  if (e2) return json({ ok: false, error: e2.message }, 500);
  return json({ ok: true, n: value.length });
}

// ───────────── Hẹn lệnh thứ 2 ─────────────
async function planEvent(body: Record<string, unknown>) {
  const login = clean(body.login).replace(/\D/g, "");
  if (!login) return json({ ok: false, error: "missing login" }, 400);
  if (body.test === true) return json({ ok: true, test: true });
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const userId = await ownerId(supabase);
  if (!userId) return json({ ok: false, error: "no owner" }, 500);
  const { data } = await supabase.from("app_data").select("value").eq("user_id", userId).eq("key", PLAN_KEY).maybeSingle();
  let list = (Array.isArray(data?.value) ? data!.value : []) as Plan[];
  if (body.event === "plans") return json({ ok: true, ea: eaRows(list, login) });

  const save = async () => {
    list = prunePlans(list);
    const { error } = await supabase.from("app_data").upsert(
      { user_id: userId, key: PLAN_KEY, value: list, updated_at: new Date().toISOString() }, { onConflict: "user_id,key" });
    return error?.message || "";
  };
  const token = async () => {
    const { data: s } = await supabase.from("app_data").select("value").eq("user_id", userId).eq("key", "slReminderSettings").maybeSingle();
    return (s?.value as { telegramBotToken?: string } | undefined)?.telegramBotToken;
  };

  if (body.event === "plan_add") {
    const p = parsePlanAdd(body);
    if (typeof p === "string") return json({ ok: false, error: p }, 400);
    // bấm hai lần cùng một Fib → giữ hẹn cũ
    const same = list.find((x) => x.login === p.login && x.exSym === p.exSym && x.entry === p.entry && x.sl === p.sl && x.state === "wait");
    if (same) return json({ ok: true, id: same.id, dup: true });
    list.push(p);
    const err = await save();
    if (err) return json({ ok: false, error: err }, 500);
    const tg = await planTelegram(await token(), p, addedText(p), true);
    return json({ ok: true, id: p.id, telegram: tg });
  }

  // plan_status
  const id = clean(body.id, 24);
  const i = list.findIndex((x) => x.id === id && x.login === login);
  if (i < 0) return json({ ok: true, skipped: "no plan" });
  const r = applyStatus(list[i], body);
  if (r.plan === list[i]) return json({ ok: true, skipped: "no change", state: list[i].state });
  list[i] = r.plan;
  const err = await save();
  if (err) return json({ ok: false, error: err }, 500);
  const tg = await planTelegram(await token(), r.plan, r.text, r.cancelBtn);
  return json({ ok: true, state: r.plan.state, telegram: tg });
}
