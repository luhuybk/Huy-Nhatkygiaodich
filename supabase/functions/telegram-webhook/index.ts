// Supabase Edge Function: nhận các cú bấm nút trên tin nhắn nhắc nhở gửi từ Telegram.
//
//   Symbol theo dõi   w|<groupId>|<symId>|keep   tiếp tục nhắc symbol đó ở khung giờ kế tiếp
//                     w|<groupId>|<symId>|stop   ngừng nhắc riêng symbol đó, các symbol khác giữ nguyên
//   Kiểm tra setup    sc|<accountId>|<date>|<hour>   ghi nhận đã kiểm tra, dùng để tính % hoàn thành tuần
//   Dời SL            sl|<tradeId>|moved    đã dời, tiếp tục nhắc ở khung giờ kế tiếp
//                     sl|<tradeId>|closed   lệnh đã kết thúc thật, ngừng nhắc (không đụng vào bản ghi lệnh)
//   Nhãn              n|<chữ>               ô tên mã ở đầu mỗi dòng của tin dạng bảng — không làm gì
//   Cảnh báo nhắc lại ta|<id>               "✅ Đã thấy" ở tin của alert-relay — ngừng gửi lại
//                     tr|<id>               "⏳ Kiểm lại" — setup chưa đủ, gửi lại lúc nến kế tiếp đóng
//                     ga|all / gr|all       tin gộp nhiều mã cùng khung: "✅ Thấy hết" / "⏳ Kiểm lại hết" —
//                                           áp cho mọi mã còn chờ trong tin được bấm (tìm theo id tin)
//   Khớp lệnh MT5     rn|<login>-<ticket>|<khung>  "🔁 Nến re-entry" ở tin của mt5-journal — hẹn nhắc dời SL tay
//                                                  1 lần lúc nến vào lệnh đóng (bản ghi re-<login>-<ticket>
//                                                  trong alertRepeats, alert-relay tick gửi, ✅ Đã dời = ta|)
//                     rx|<login>-<ticket>|<khung>  "↩️ Bỏ nhắc" — huỷ hẹn vừa đặt
//   Gõ chữ (tin thường, không phải nút) — trả lời ngay từ thông báo trên màn hình khoá:
//                     "ok"                  như "✅ Đã thấy"
//                     "n" (next)            như "⏳ Kiểm lại"
//     Trả lời (reply) đúng tin cảnh báo thì áp cho cảnh báo đó, không thì cho cảnh báo vừa gửi gần nhất.
//     Nhóm cảnh báo riêng mà bot bật privacy mode thì bot chỉ thấy tin reply — chat riêng với bot thì gõ thẳng được.
//
// Tin dạng bảng (symbol theo dõi, dời SL): mỗi dòng một mã. Bấm nút thì chỉ dòng đó đổi trạng thái,
// các dòng khác giữ nguyên nút. Tin cũ mỗi mã một tin thì vẫn gỡ nút và ghi thêm dòng kết quả.
//
// Deploy: supabase functions deploy telegram-webhook --no-verify-jwt
//   (bắt buộc có --no-verify-jwt vì Telegram gọi vào đây mà không mang JWT của Supabase)
// Đăng ký webhook 1 lần, mở đường dẫn sau trên trình duyệt:
//   https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=https://<PROJECT_REF>.supabase.co/functions/v1/telegram-webhook

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { groupKeyboard, normTf, RECHECK_DAYS, recheckFor, reentryId, reentryPlan, type Tf, vnTime } from "../_shared/alertRecheck.ts";
import { fillChat, shortSymbol } from "../_shared/mt5Fill.ts";
import { cancelPlan, type Plan, PLAN_KEY } from "../_shared/mt5Plan.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

type WatchSymbol = { id?: string; name?: string; done?: boolean };
type Watch = {
  id?: string; label?: string; note?: string; enabled?: boolean; symbols?: WatchSymbol[];
  hours?: string[]; activeDays?: string[];
  symbol?: string; done?: boolean; // dạng cũ: mỗi bản ghi một symbol
};

type CheckLogEntry = { accountId?: string; accountName?: string; date?: string; hour?: string; checkedAt?: string };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function answerCallback(botToken: string, callbackId: string, text: string, alert = false) {
  await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ callback_query_id: callbackId, text, show_alert: alert }),
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Gọi API sửa tin của Telegram. Bấm liên tiếp nhiều nút trên cùng một tin trong nhóm dễ dính
// giới hạn tốc độ (429 "retry after N") — đợi đúng N giây rồi thử lại một lần thay vì bỏ cuộc.
// Trả về "" khi xong, hoặc mô tả lỗi của Telegram để hiện cho người bấm.
async function telegramEdit(botToken: string, method: string, body: unknown): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return "";
    let info: { description?: string; parameters?: { retry_after?: number } } = {};
    try { info = await res.json(); } catch (_e) { /* không phải JSON */ }
    const desc = info.description || `HTTP ${res.status}`;
    console.error(method, "failed", res.status, desc);
    // Tin không đổi gì (bấm lại đúng nút cũ) thì coi như xong.
    if (/message is not modified/i.test(desc)) return "";
    const wait = info.parameters?.retry_after;
    if (res.status === 429 && wait && wait <= 8 && attempt === 0) { await sleep(wait * 1000 + 300); continue; }
    return desc;
  }
  return "Telegram từ chối sửa tin";
}

type Button = { text: string; callback_data?: string };

function editMarkup(botToken: string, chatId: number, messageId: number, keyboard: Button[][]) {
  return telegramEdit(botToken, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: keyboard } });
}

// Giờ Việt Nam dạng 14:05 — ghi lên nút để biết đã bấm lúc nào.
function vnClock(d = new Date()) {
  const t = new Date(d.getTime() + 7 * 3600 * 1000);
  return `${String(t.getUTCHours()).padStart(2, "0")}:${String(t.getUTCMinutes()).padStart(2, "0")}`;
}

const doneCell = (text: string) => ({ text, callback_data: "n|" });

// Dòng của tin dạng bảng sau khi bấm: giữ ô tên mã, đổi nút vừa bấm thành trạng thái. "Tiếp tục" /
// "Đã dời" vẫn để lại nút còn lại (sau đó vẫn có thể ngừng / kết thúc); "Ngừng" / "Kết thúc" thì
// dòng đó xong hẳn. Chữ trạng thái PHẢI khác chữ nút gốc — trước đây "✅ Đã dời" đổi thành đúng
// "✅ Đã dời", nút bị khoá mà nhìn vào không thấy gì đổi, tưởng bấm không ăn.
function rowAfter(row: Button[], kind: string, action: string): Button[] {
  const label = row[0];
  const find = (suffix: string) => row.find((b) => String(b.callback_data || "").endsWith(suffix));
  if (kind === "w") {
    if (action === "stop") return [label, doneCell("🛑 Đã ngừng")];
    const stop = find("|stop");
    return stop ? [label, doneCell("👀 Đang theo dõi"), stop] : [label, doneCell("👀 Đang theo dõi")];
  }
  if (kind === "sl") {
    if (action === "closed") return [label, doneCell("🏁 Đã kết thúc")];
    const closed = find("|closed");
    const moved = doneCell(`☑️ Dời ${vnClock()}`);
    return closed ? [label, moved, closed] : [label, moved];
  }
  return row;
}

// Gỡ hàng nút đi sau khi đã xử lý, để không bấm nhầm lần nữa vào tin nhắn cũ.
function clearButtons(botToken: string, chatId: number, messageId: number, newText: string) {
  return telegramEdit(botToken, "editMessageText", { chat_id: chatId, message_id: messageId, text: newText });
}

async function readValue(supabase: ReturnType<typeof createClient>, userId: string, key: string) {
  const { data } = await supabase.from("app_data").select("value").eq("user_id", userId).eq("key", key).maybeSingle();
  return data?.value ?? null;
}

async function writeValue(supabase: ReturnType<typeof createClient>, userId: string, key: string, value: unknown) {
  return await supabase.from("app_data").upsert(
    { user_id: userId, key, value, updated_at: new Date().toISOString() },
    { onConflict: "user_id,key" }
  );
}

// Các tin nhắn cũ (trước khi đổi sang 2 nút) vẫn còn nằm trong lịch sử chat — chuyển về hành động
// tương đương thay vì báo lỗi khó hiểu khi người dùng bấm nhầm vào chúng.
function parseCallback(raw: string) {
  if (raw.includes("|")) {
    const [kind, ...rest] = raw.split("|");
    return { kind, rest };
  }
  const [kind, id, action] = raw.split(":");
  if (kind === "w" && id) return { kind: "w", rest: [id, action === "done" ? "stop" : "keep"] };
  // (tin cũ hơn nữa: w:<id>:s3/s8/s24 là các nút hoãn đã bỏ — coi như "tiếp tục theo dõi")
  return { kind: "", rest: [] };
}

// Lỗi bất ngờ thì vẫn trả 200 và báo cho người bấm — trả 500 thì Telegram gửi lại cú bấm nhiều
// lần, còn nút thì quay mãi không dừng.
Deno.serve(async (req) => {
  const raw = await req.text();
  try {
    return await handle(raw);
  } catch (e) {
    console.error("webhook crashed", e);
    try {
      const cb = JSON.parse(raw)?.callback_query;
      const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
      const { data } = await supabase.from("app_data").select("user_id, value").eq("key", "slReminderSettings");
      // Nút ở nhóm cảnh báo riêng / nhóm vào lệnh MT5 cũng phải báo được lỗi, không thì nút quay mãi
      const chat = String(cb?.message?.chat?.id ?? "");
      const shared = chat !== "" && (chat === (Deno.env.get("ALERT_RELAY_CHAT_ID") || "").trim() || chat === fillChat().chatId);
      const owner = (data || []).find((r) => {
        const v = r.value as { telegramChatId?: string; telegramBotToken?: string };
        return !!v?.telegramBotToken && (String(v.telegramChatId) === chat || shared);
      });
      const token = (owner?.value as { telegramBotToken?: string })?.telegramBotToken;
      if (cb?.id && token) await answerCallback(token, cb.id, `⚠️ Bot gặp lỗi: ${String((e as Error)?.message || e).slice(0, 150)}`, true);
    } catch (_e) { /* không báo được thì thôi */ }
    return json({ ok: false, error: String(e) });
  }
});

async function handle(raw: string): Promise<Response> {
  // Telegram luôn POST; thân rỗng / không phải JSON thì trả 200 để nó không thử lại vô tận.
  let update: Record<string, any>;
  try {
    update = JSON.parse(raw);
  } catch (_e) {
    return new Response("ok");
  }

  if (update.message?.text) return await handleText(update.message);
  const cb = update.callback_query;
  if (!cb?.data) return json({ ok: true, skipped: "not a callback" });

  const { kind, rest } = parseCallback(String(cb.data));
  if (!kind || !rest.length) return json({ ok: true, skipped: "unknown data" });

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const fromChatId = cb.message?.chat?.id;

  // Xác định chủ sở hữu bằng chính Chat ID đã cấu hình — vừa tìm đúng người, vừa chặn
  // người lạ đoán được callback_data từ nhóm khác.
  const { data: settingsRows, error } = await supabase.from("app_data").select("user_id, value").eq("key", "slReminderSettings");
  if (error) return json({ error: error.message }, 500);

  // Nút "✅ Đã thấy" của alert-relay có thể nằm ở nhóm cảnh báo riêng (ALERT_RELAY_CHAT_ID)
  // — và nhóm vào lệnh MT5 (_shared/mt5Fill.ts: 🔁 Nến re-entry, ✅ Đã dời)
  const alertChat = (Deno.env.get("ALERT_RELAY_CHAT_ID") || "").trim();
  const fillChatId = fillChat().chatId;
  const ownerRow = (settingsRows || []).find((r) => {
    const v = r.value as { telegramChatId?: string; telegramBotToken?: string };
    if (v?.telegramChatId && String(v.telegramChatId) === String(fromChatId)) return true;
    if (!["ta", "tr", "ga", "gr", "n", "rn", "rx", "pc"].includes(kind) || !v?.telegramBotToken) return false;
    return (alertChat !== "" && alertChat === String(fromChatId)) || (fillChatId !== "" && fillChatId === String(fromChatId));
  });
  if (!ownerRow) return json({ ok: true, skipped: "chat mismatch" });

  const userId = ownerRow.user_id as string;
  const botToken = (ownerRow.value as { telegramBotToken?: string })?.telegramBotToken;
  if (!botToken) return json({ ok: true, skipped: "no bot token" });

  // Ô tên mã / ô trạng thái: không đổi gì, chỉ tắt vòng quay trên nút.
  if (kind === "n") {
    await answerCallback(botToken, cb.id, "");
    return json({ ok: true, skipped: "label" });
  }

  let notice = "";
  let messageSuffix = "";

  if (kind === "w") {
    // Tin cũ chỉ có 2 phần (w|<id>|action) — khi đó tác động lên cả nhóm.
    const watchId = rest[0];
    const symId = rest.length >= 3 ? rest[1] : "";
    const action = rest[rest.length - 1];
    const watches = (await readValue(supabase, userId, "symbolWatches")) as Watch[] | null;
    const watch = Array.isArray(watches) ? watches.find((w) => w.id === watchId) : undefined;
    if (!watch) {
      await answerCallback(botToken, cb.id, "Không tìm thấy nhóm theo dõi này nữa.");
      return json({ ok: true, skipped: "watch not found" });
    }

    // Bản ghi cũ vẫn có thể chưa được web chuyển sang dạng nhóm — khi đó khớp theo tên symbol.
    const list = Array.isArray(watch.symbols) ? watch.symbols : [];
    const target = symId ? list.find((x) => x && (x.id === symId || x.name === symId)) : undefined;
    if (symId && !target && list.length) {
      await answerCallback(botToken, cb.id, "Symbol này không còn trong nhóm.");
      return json({ ok: true, skipped: "symbol not found" });
    }
    const label = target?.name || watch.symbol || watch.label || "";

    if (action === "stop") {
      if (target) target.done = true;
      else if (list.length) list.forEach((x) => { if (x) x.done = true; });
      else { watch.done = true; watch.enabled = false; } // bản ghi dạng cũ
      const { error: saveErr } = await writeValue(supabase, userId, "symbolWatches", watches);
      if (saveErr) {
        await answerCallback(botToken, cb.id, "Lưu thất bại, thử lại nhé.");
        return json({ error: saveErr.message }, 500);
      }
      notice = `🛑 Ngừng theo dõi ${label}`.trim();
      messageSuffix = `\n\n🛑 Đã ngừng theo dõi ${label}.`.trimEnd();
    } else {
      // "Tiếp tục theo dõi" không đổi dữ liệu gì — lịch nhắc vốn đã tự chạy tiếp ở khung giờ sau.
      notice = "👀 Tiếp tục theo dõi, sẽ nhắc lại ở khung giờ kế tiếp.";
      messageSuffix = "\n\n👀 Tiếp tục theo dõi — nhắc lại ở khung giờ kế tiếp.";
    }
  } else if (kind === "sc") {
    const [accountId, date, hour] = rest;
    const logs = ((await readValue(supabase, userId, "setupCheckLog")) || []) as CheckLogEntry[];
    const entry = logs.find((e) => e.accountId === accountId && e.date === date && e.hour === hour);
    if (!entry) {
      await answerCallback(botToken, cb.id, "Lần nhắc này đã quá cũ, không ghi nhận được.");
      return json({ ok: true, skipped: "check entry not found" });
    }
    if (entry.checkedAt) {
      await answerCallback(botToken, cb.id, "Lần này đã ghi nhận rồi.");
      return json({ ok: true, skipped: "already checked" });
    }
    entry.checkedAt = new Date().toISOString();
    const { error: saveErr } = await writeValue(supabase, userId, "setupCheckLog", logs);
    if (saveErr) {
      await answerCallback(botToken, cb.id, "Lưu thất bại, thử lại nhé.");
      return json({ error: saveErr.message }, 500);
    }
    const doneCount = logs.filter((e) => e.checkedAt).length;
    notice = `✅ Đã ghi nhận (${doneCount}/${logs.length} lần gần đây)`;
    messageSuffix = "\n\n✅ Đã kiểm tra.";
  } else if (kind === "sl") {
    const [tradeId, action] = rest;
    if (action === "closed") {
      const muted = ((await readValue(supabase, userId, "slMutedTrades")) || []) as { tradeId?: string; mutedAt?: string }[];
      if (!muted.some((m) => m.tradeId === tradeId)) muted.push({ tradeId, mutedAt: new Date().toISOString() });
      const { error: saveErr } = await writeValue(supabase, userId, "slMutedTrades", muted);
      if (saveErr) {
        await answerCallback(botToken, cb.id, "Lưu thất bại, thử lại nhé.");
        return json({ error: saveErr.message }, 500);
      }
      notice = "🏁 Đã ngừng nhắc lệnh này. Nhớ điền ngày thoát vào nhật ký nhé.";
      messageSuffix = "\n\n🏁 Lệnh đã kết thúc — ngừng nhắc. Nhớ điền ngày thoát vào nhật ký.";
    } else {
      // "Đã dời" chỉ để xác nhận — lệnh vẫn mở nên khung giờ sau vẫn nhắc tiếp như thường.
      notice = `☑️ Đã ghi nhận dời SL lúc ${vnClock()}, sẽ nhắc lại ở khung giờ kế tiếp.`;
      messageSuffix = `\n\n☑️ Đã dời SL lúc ${vnClock()} — nhắc lại ở khung giờ kế tiếp.`;
    }
  } else if (kind === "mf") {
    // Nhắc điền nhật ký cho lệnh đã bấm "Kết thúc lệnh" — tắt riêng nhắc này,
    // vẫn giữ lệnh trong danh sách tắt nhắc dời SL.
    const [tradeId] = rest;
    const muted = ((await readValue(supabase, userId, "slMutedTrades")) || []) as { tradeId?: string; mutedAt?: string; fillDone?: boolean }[];
    const entry = muted.find((m) => m.tradeId === tradeId);
    if (!entry) {
      await answerCallback(botToken, cb.id, "Lệnh này không còn trong danh sách nữa.");
      return json({ ok: true, skipped: "muted entry gone" });
    }
    entry.fillDone = true;
    const { error: saveErr } = await writeValue(supabase, userId, "slMutedTrades", muted);
    if (saveErr) {
      await answerCallback(botToken, cb.id, "Lưu thất bại, thử lại nhé.");
      return json({ error: saveErr.message }, 500);
    }
    notice = "🔕 Đã ngừng nhắc điền cho lệnh này.";
    messageSuffix = "\n\n🔕 Ngừng nhắc điền lệnh này.";
  } else if (kind === "pc") {
    // ❌ Huỷ hẹn lệnh thứ 2 (_shared/mt5Plan.ts): chưa đặt → huỷ luôn; đã đặt Limit → EA xoá ở lượt hỏi kế tiếp
    const { data } = await supabase.from("app_data").select("value").eq("user_id", userId).eq("key", PLAN_KEY).maybeSingle();
    const list = (Array.isArray(data?.value) ? data!.value : []) as Plan[];
    const i = list.findIndex((p) => p.id === rest[0]);
    if (i < 0) {
      await answerCallback(botToken, cb.id, "Không tìm thấy lệnh hẹn này nữa.", true);
      return json({ ok: true, skipped: "no plan" });
    }
    const res = cancelPlan(list[i]);
    if (res.plan !== list[i]) {
      list[i] = res.plan;
      const { error: upErr } = await supabase.from("app_data").upsert(
        { user_id: userId, key: PLAN_KEY, value: list, updated_at: new Date().toISOString() }, { onConflict: "user_id,key" });
      if (upErr) {
        await answerCallback(botToken, cb.id, "Lưu thất bại, thử lại nhé.");
        return json({ error: upErr.message }, 500);
      }
    }
    if (cb.message?.message_id && fromChatId) {
      const label = res.done ? `✔️ ${res.plan.state === "cancelled" ? "Đã huỷ" : "Xong"} ${vnClock()}` : `⏳ Đang huỷ… ${vnClock()}`;
      await editMarkup(botToken, fromChatId, cb.message.message_id, [[{ text: label, callback_data: "n|" }]]);
    }
    await answerCallback(botToken, cb.id, res.notice, true);
    return json({ ok: true, kind, state: res.plan.state });
  } else if (kind === "rn" || kind === "rx") {
    // Tin khớp lệnh: không gỡ chữ, chỉ đổi nút — 🔁 ↔ ↩️ để bấm nhầm còn đổi lại được
    const res = await reentryAction(supabase, userId, rest[0], rest[1], kind, fromChatId, cb.message?.message_thread_id);
    if ("error" in res) {
      await answerCallback(botToken, cb.id, "Lưu thất bại, thử lại nhé.");
      return json({ error: res.error }, 500);
    }
    if (cb.message?.message_id && fromChatId) {
      const ref = `${rest[0]}|${rest[1] || ""}`;
      const keyboard = res.state === "armed" ? [[{ text: `↩️ Bỏ nhắc (${res.when})`, callback_data: `rx|${ref}` }]]
        : res.state === "idle" ? [[{ text: "🔁 Nến re-entry", callback_data: `rn|${ref}` }]] : [];
      await editMarkup(botToken, fromChatId, cb.message.message_id, keyboard);
    }
    await answerCallback(botToken, cb.id, res.notice, res.state === "final");
    return json({ ok: true, kind, rest, state: res.state });
  } else if (kind === "ta" || kind === "tr" || kind === "ga" || kind === "gr") {
    const mid = cb.message?.message_id as number | undefined;
    const act = kind === "ga" || kind === "gr" ? (kind === "ga" ? "ta" : "tr") : kind;
    let ids = [rest[0]];
    if (kind === "ga" || kind === "gr") {
      // Nút "… hết" của tin gộp: mọi mã còn chờ bấm mà tin mới nhất của nó là tin này
      const list = ((await readValue(supabase, userId, "alertRepeats")) || []) as AlertRepeat[];
      ids = list.filter((r) => r.id && !r.ackedAt && mid && lastMidOf(r) === mid && (act === "ta" || r.tf)).map((r) => r.id!);
      if (!ids.length) {
        await answerCallback(botToken, cb.id, "Các mã trong tin này đã xử lý hết rồi.");
        if (mid && fromChatId) await refreshGroup(supabase, userId, botToken, fromChatId, mid);
        return json({ ok: true, skipped: "group empty" });
      }
    }
    const res = await alertAction(supabase, userId, botToken, fromChatId, ids, act, mid);
    if ("error" in res) {
      await answerCallback(botToken, cb.id, "Lưu thất bại, thử lại nhé.");
      return json({ error: res.error }, 500);
    }
    // Tin gộp nhiều mã: chỉ hàng của mã vừa bấm đổi thành trạng thái, các mã khác giữ nút
    if (mid && fromChatId && res.list.filter((r) => (r.messageIds || []).includes(mid)).length > 1) {
      const kb = groupKeyboard(res.list, mid);
      const editError = await editMarkup(botToken, fromChatId, mid, kb.rows);
      await answerCallback(botToken, cb.id, editError ? `${res.notice}\n\n⚠️ Không đổi được nút: ${editError}` : res.notice, !!editError);
      return json({ ok: true, kind, ids, editError });
    }
    notice = res.notice;
    messageSuffix = res.suffix;
  } else {
    await answerCallback(botToken, cb.id, "Lệnh không hợp lệ.");
    return json({ ok: true, skipped: "unknown kind" });
  }

  // Sửa nút TRƯỚC rồi mới trả lời cú bấm: có lỗi thì thông báo nói đúng lý do, thay vì báo
  // "đã ghi nhận" trong khi nút vẫn y nguyên. Dữ liệu (nếu có) đã lưu ở trên, lỗi ở đây chỉ là
  // phần hiển thị trên Telegram.
  let editError = "";
  if (cb.message?.message_id && fromChatId) {
    const keyboard = (cb.message.reply_markup?.inline_keyboard || []) as Button[][];
    const isTable = keyboard.some((row) => row.some((b) => String(b.callback_data || "").startsWith("n|")));
    if (isTable) {
      const action = rest[rest.length - 1];
      const next = keyboard.map((row) => (row.some((b) => b.callback_data === cb.data) ? rowAfter(row, kind, action) : row));
      editError = await editMarkup(botToken, fromChatId, cb.message.message_id, next);
    } else {
      editError = await clearButtons(botToken, fromChatId, cb.message.message_id, (cb.message.text || "") + messageSuffix);
    }
  }
  if (editError) {
    await answerCallback(botToken, cb.id, `${notice}\n\n⚠️ Đã ghi nhận nhưng Telegram không cho đổi nút: ${editError}`, true);
  } else {
    await answerCallback(botToken, cb.id, notice);
  }

  return json({ ok: true, kind, rest, editError });
}

// ───────────── Cảnh báo nhắc lại (function alert-relay) ─────────────

type AlertRepeat = {
  id?: string; text?: string; ackedAt?: string; doneAt?: string; messageIds?: number[]; createdAt?: string;
  tf?: Tf | null; recheckAt?: string; recheckClose?: string; rechecks?: number; rev?: number;
  every?: number; times?: number; sent?: number; nextAt?: string;
  kind?: "reentry"; candleTf?: Tf; ref?: string; // nhắc dời SL tay nến re-entry: khung nến, <login>-<ticket>
  chat?: string; topic?: number; // nhóm/topic gửi nhắc (nhóm của tin vào lệnh); trống = nhóm cảnh báo
};

type InboxItem = { id?: string; login?: string; ticket?: string; symbol?: string; side?: string; time?: number; accountName?: string };

// 🔁 Nến re-entry / ↩️ Bỏ nhắc. state: armed = đã hẹn, idle = chưa hẹn (còn nút 🔁), final = hết nút
async function reentryAction(
  supabase: ReturnType<typeof createClient>, userId: string, ref: string, tfRaw: string | undefined, kind: "rn" | "rx",
  chatId?: number, threadId?: number,
): Promise<{ notice: string; state: "armed" | "idle" | "final"; when?: string } | { error: string }> {
  const [login, ticket] = String(ref || "").split("-");
  if (!login || !ticket) return { notice: "Nút không hợp lệ.", state: "final" };
  const id = reentryId(login, ticket);
  const list = ((await readValue(supabase, userId, "alertRepeats")) || []) as AlertRepeat[];
  const existing = list.find((r) => r.id === id);
  const now = Date.now();

  if (kind === "rx") {
    if (!existing?.recheckAt) {
      return existing ? { notice: "Đã nhắc rồi, không bỏ được nữa.", state: "final" } : { notice: "↩️ Chưa hẹn nhắc nào.", state: "idle" };
    }
    const { error } = await writeValue(supabase, userId, "alertRepeats", list.filter((r) => r.id !== id));
    if (error) return { error: error.message };
    return { notice: "↩️ Đã bỏ nhắc dời SL tay.", state: "idle" };
  }

  if (existing?.recheckAt) {
    const when = vnTime(Date.parse(existing.recheckAt), now);
    return { notice: `Đã hẹn nhắc lúc ${when} rồi.`, state: "armed", when };
  }
  const inbox = ((await readValue(supabase, userId, "mt5Inbox")) || []) as InboxItem[];
  const it = inbox.find((x) => x.id === `${login}-${ticket}`);
  if (!it?.time) return { notice: "Không tìm thấy lệnh này trong hộp chờ nữa.", state: "final" };
  if (inbox.some((x) => x.id === `${login}-${ticket}-close`)) return { notice: "Lệnh này đã đóng rồi.", state: "final" };
  const tf = normTf(tfRaw) || "H4";
  const plan = reentryPlan(tf, it.time * 1000, String(it.symbol || "").replace(/[a-z]+$/, ""));
  if (now >= plan.eaAt) {
    return { notice: `EA đã tự kéo SL từ nến đóng ${vnTime(plan.eaAt, now)} rồi — không cần dời tay nữa.`, state: "final" };
  }
  const at = Math.max(plan.at, now); // bấm muộn (nến vào lệnh đã đóng) → nhắc ngay ở lượt tick kế
  const iso = (ms: number) => new Date(ms).toISOString();
  const side = it.side === "sell" ? "🔴 SELL" : "🟢 BUY";
  const record: AlertRepeat = {
    id, kind: "reentry", ref: `${login}-${ticket}`, candleTf: tf, tf: null,
    text: `${shortSymbol(it.symbol)} ${side} · ${it.accountName || login} · vào ${vnTime(it.time * 1000, now)}`,
    every: 2, times: 5, sent: 0, rev: 0, createdAt: iso(now), messageIds: [],
    ...(chatId ? { chat: String(chatId) } : {}), ...(threadId ? { topic: threadId } : {}),
    ackedAt: iso(now), nextAt: iso(at), recheckAt: iso(at), recheckClose: iso(plan.close),
  };
  const { error } = await writeValue(supabase, userId, "alertRepeats", [...list.filter((r) => r.id !== id), record]);
  if (error) return { error: error.message };
  const when = vnTime(at, now);
  return { notice: `🔁 Sẽ nhắc dời SL tay lúc ${when} (nến ${tf} vào lệnh đóng ${vnTime(plan.close, now)}).`, state: "armed", when };
}

// "✅ Đã thấy" (ta): ngừng gửi lại, bỏ luôn lịch kiểm lại. "⏳ Kiểm lại" (tr): ngừng nhắc vòng này, hẹn
// gửi lại lúc nến kế tiếp của khung đóng. Áp cho 1 hoặc nhiều cảnh báo (tin gộp). Gỡ nút ở các tin của
// các cảnh báo đó (trừ `keepMid` — tin vừa bấm, phần hiển thị của nó do chỗ gọi lo); tin gộp còn mã khác
// đang chờ thì chỉ đổi hàng của mã đã xử lý.
const lastMidOf = (r: AlertRepeat) => Math.max(0, ...(r.messageIds || []));

async function refreshGroup(supabase: ReturnType<typeof createClient>, userId: string, botToken: string, chatId: number, mid: number) {
  const list = ((await readValue(supabase, userId, "alertRepeats")) || []) as AlertRepeat[];
  await editMarkup(botToken, chatId, mid, groupKeyboard(list, mid).rows);
}

async function alertAction(
  supabase: ReturnType<typeof createClient>, userId: string, botToken: string, chatId: number | undefined,
  alertIds: string[], kind: "ta" | "tr", keepMid?: number,
): Promise<{ notice: string; suffix: string; list: AlertRepeat[]; items: AlertRepeat[] } | { error: string }> {
  const list = ((await readValue(supabase, userId, "alertRepeats")) || []) as AlertRepeat[];
  const items = list.filter((r) => r.id && alertIds.includes(r.id));
  const now = Date.now();
  if (!items.length) return { notice: "Cảnh báo này đã quá cũ, không còn nhắc nữa.", suffix: "\n\n☑️ Đã xong.", list, items };
  let firstRecheck: { at: number; close: number } | null = null;
  let old = 0;
  for (const item of items) {
    const tooOld = Date.parse(item.createdAt || "") < now - RECHECK_DAYS * 24 * 3600 * 1000;
    if (kind === "tr" && tooOld) old += 1;
    const recheck = kind === "tr" && !tooOld ? recheckFor(item.tf || "D", now, item.text) : null;
    if (recheck && !firstRecheck) firstRecheck = recheck;
    item.ackedAt = item.ackedAt || new Date(now).toISOString();
    item.recheckAt = recheck ? new Date(recheck.at).toISOString() : undefined;
    item.recheckClose = recheck ? new Date(recheck.close).toISOString() : undefined;
    if (recheck) item.rechecks = (item.rechecks || 0) + 1;
    item.rev = (item.rev || 0) + 1;
  }
  const { error: saveErr } = await writeValue(supabase, userId, "alertRepeats", list);
  if (saveErr) return { error: saveErr.message };
  const mids = new Set(items.flatMap((r) => r.messageIds || []));
  for (const mid of mids) {
    if (mid === keepMid || !chatId) continue;
    // Tin cũ hơn thì gỡ hết nút; tin mới nhất của tin gộp thì đổi hàng của mã đã xử lý thành trạng thái
    const kb = groupKeyboard(list, mid, now);
    const latest = items.some((r) => lastMidOf(r) === mid);
    await editMarkup(botToken, chatId, mid, latest && kb.members > 1 ? kb.rows : []);
  }
  const item = items[0];
  const many = items.length > 1 ? ` ${items.length} mã` : "";
  if (firstRecheck) {
    const when = vnTime(firstRecheck.at, now);
    return {
      list, items,
      notice: `⏳ Sẽ nhắc kiểm lại${many} lúc ${when} (nến ${item.tf || "D"} đóng ${vnTime(firstRecheck.close, now)}).`
        + (old ? ` ${old} mã quá ${RECHECK_DAYS} ngày thì ngừng nhắc.` : ""),
      suffix: `\n\n⏳ Chưa đủ setup — kiểm lại lúc ${when}.`,
    };
  }
  if (kind === "tr") {
    return { list, items, notice: `Cảnh báo đã quá ${RECHECK_DAYS} ngày, ngừng nhắc.`, suffix: `\n\n☑️ Quá ${RECHECK_DAYS} ngày, ngừng nhắc.` };
  }
  if (item.kind === "reentry") {
    return { list, items, notice: `✅ Đã dời SL lúc ${vnClock()} — từ nến sau EA tự kéo.`, suffix: `\n\n✅ Đã dời SL lúc ${vnClock()}.` };
  }
  return { list, items, notice: `✅ Đã thấy${many} lúc ${vnClock()}, ngừng nhắc.`, suffix: `\n\n✅ Đã thấy lúc ${vnClock()}.` };
}

// Chữ gõ tay → hành động. Bỏ dấu, dấu câu để "OK.", "Ok!", "N" đều nhận.
function textCommand(raw: string): "ta" | "tr" | null {
  const t = raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
  if (["n", "next", "nn", "kl", "kiem lai"].includes(t)) return "tr";
  if (["ok", "oke", "okay", "k", "da thay", "dt"].includes(t)) return "ta";
  return null;
}

async function sendReply(botToken: string, chatId: number, text: string, replyTo?: number, threadId?: number) {
  const body: Record<string, unknown> = { chat_id: chatId, text, disable_notification: true };
  if (replyTo) body.reply_parameters = { message_id: replyTo, allow_sending_without_reply: true };
  if (threadId) body.message_thread_id = threadId;
  await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

// Cảnh báo còn "sống" để nhận chữ gõ: đang nhắc, hoặc vừa nhắc hết lượt trong 12 tiếng mà chưa bấm gì.
const LIVE_HOURS = 12;

// Gõ "n" / "ok" thay cho bấm nút — từ thông báo trên màn hình khoá trả lời được bằng chữ nhưng không bấm
// được nút. Chữ khác thì im lặng bỏ qua (chat này còn dùng cho việc khác).
async function handleText(msg: Record<string, any>): Promise<Response> {
  const kind = textCommand(String(msg.text || ""));
  if (!kind) return json({ ok: true, skipped: "text" });
  const chatId = msg.chat?.id;
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const { data: settingsRows, error } = await supabase.from("app_data").select("user_id, value").eq("key", "slReminderSettings");
  if (error) return json({ error: error.message }, 500);
  const alertChat = (Deno.env.get("ALERT_RELAY_CHAT_ID") || "").trim();
  const ownerRow = (settingsRows || []).find((r) => {
    const v = r.value as { telegramChatId?: string; telegramBotToken?: string };
    if (!v?.telegramBotToken) return false;
    return String(v.telegramChatId || "") === String(chatId) || (alertChat !== "" && alertChat === String(chatId));
  });
  if (!ownerRow) return json({ ok: true, skipped: "chat mismatch" });
  const userId = ownerRow.user_id as string;
  const botToken = (ownerRow.value as { telegramBotToken: string }).telegramBotToken;
  const thread = msg.is_topic_message ? msg.message_thread_id : undefined;

  const list = ((await readValue(supabase, userId, "alertRepeats")) || []) as AlertRepeat[];
  const replyTo = msg.reply_to_message?.message_id;
  const cutoff = Date.now() - LIVE_HOURS * 3600 * 1000;
  const live = list.filter((r) => !r.ackedAt && !r.recheckAt && (!r.doneAt || Date.parse(r.doneAt) > cutoff) && lastMidOf(r) > 0)
    .sort((a, b) => lastMidOf(b) - lastMidOf(a));
  // Trả lời đúng một tin → các cảnh báo của tin đó (tin gộp = cả tin); không thì tin cảnh báo mới nhất
  let targets: AlertRepeat[] = [];
  let mid = 0;
  if (replyTo) {
    const members = list.filter((r) => (r.messageIds || []).includes(replyTo));
    targets = members.filter((r) => !r.ackedAt);
    if (!targets.length) targets = members.slice(0, 1);
    if (targets.length) mid = replyTo;
  }
  if (!targets.length && live[0]) {
    mid = lastMidOf(live[0]);
    targets = live.filter((r) => lastMidOf(r) === mid);
  }
  if (!targets.length) {
    await sendReply(botToken, chatId, "Không có cảnh báo nào đang chờ — gõ n/ok chỉ dùng cho tin cảnh báo đang nhắc.", msg.message_id, thread);
    return json({ ok: true, skipped: "no live alert" });
  }
  if (kind === "tr") {
    const withTf = targets.filter((r) => r.tf);
    if (!withTf.length) {
      await sendReply(botToken, chatId, "Cảnh báo này không có khung nến để kiểm lại — gõ ok để ngừng nhắc.", msg.message_id, thread);
      return json({ ok: true, skipped: "no tf" });
    }
    targets = withTf;
  }
  const res = await alertAction(supabase, userId, botToken, chatId, targets.map((r) => r.id!), kind);
  if ("error" in res) {
    await sendReply(botToken, chatId, "⚠️ Lưu thất bại, gõ lại nhé.", msg.message_id, thread);
    return json({ error: res.error }, 500);
  }
  // Nói rõ là cảnh báo nào (dòng đầu của tin / tên các mã), và còn cảnh báo khác đang nhắc không
  const title = targets.length > 1
    ? targets.map((r) => String(r.text || "").split("\n")[0].replace(/^\s*📈\s*/u, "").replace(/^\s*\[[^\]]*\]\s*-?\s*/, "").split(/\s+[—-]\s+/)[0]).sort().join(", ")
    : String(targets[0].text || "").split("\n").find((x) => x.trim()) || "";
  const ids = new Set(targets.map((r) => r.id));
  const others = live.filter((r) => !ids.has(r.id)).length;
  const lines = [title ? `${res.notice}\n› ${title.slice(0, 200)}` : res.notice];
  if (others) lines.push(`Còn ${others} cảnh báo khác đang nhắc — gõ tiếp n/ok, hoặc trả lời đúng tin muốn xử lý.`);
  await sendReply(botToken, chatId, lines.join("\n"), msg.message_id, thread);
  return json({ ok: true, kind, ids: [...ids], mid });
}
