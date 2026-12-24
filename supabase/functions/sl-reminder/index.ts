// Supabase Edge Function: kiểm tra định kỳ tài khoản nào đang có lệnh mở đúng vào khung giờ
// người dùng đã đặt (Thông báo → Nhắc dời SL), và bắn tin nhắn Telegram nhắc dời SL cho TỪNG lệnh.
// Đồng thời kiểm tra các nhắc nhở chung (tab "Hôm nay"/"Tất cả") có bật "Nhắc qua Telegram" và đến hạn hôm nay,
// và lịch nhắc kiểm tra setup theo tài khoản (Thông báo → Kiểm tra setup) để tránh miss setup vì không theo dõi kịp.
// Deploy: supabase functions deploy sl-reminder
// Cần biến môi trường SUPABASE_URL và SUPABASE_SERVICE_ROLE_KEY — Supabase tự cấp sẵn cho mọi Edge Function.
// Kích hoạt gọi định kỳ bằng file supabase-sl-reminder-cron.sql (pg_cron + pg_net) ở thư mục gốc repo.
// Các nút bấm trong tin nhắn do function telegram-webhook xử lý.
// Việc đã tự tích "xong" ở tab Timeline làm việc trên web (khoá timelineDone) thì bỏ qua, không gửi.
// Ngoài ra còn nhắc hằng tuần: điền nốt lệnh dở, tổng kết tuần, và đối chiếu file sàn.
// Tin buổi sáng (mặc định 8:45 thứ 2–6): tin lớn 24 giờ tới, SL các tài khoản, EA chưa báo, cảnh báo chưa xử lý, hẹn kiểm lại,
// mã tiềm năng — _shared/brief.ts.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { vnTime } from "../_shared/alertRecheck.ts";
import { hotList, hotMatches, type HotSettings, type HotSymbol } from "../_shared/hotSymbols.ts";
import { BACKUP_KEYS, backupCaption, backupCfg, buildBackup, sendBackupFile, type BackupCfg } from "../_shared/backup.ts";
import { briefBody, briefCfg, type BriefCfg, type BriefRepeat, type BriefResult } from "../_shared/brief.ts";
import { isVnd, sameCurrency } from "../_shared/currency.ts";
import { EA_WATCH_KEY, SL_HIST_PREFIX, watchCfg, type EaWatchCfg, type EaWatchState } from "../_shared/eaWatch.ts";
import { NEWS_KEY, newsEvents, type NewsStore } from "../_shared/newsCalendar.ts";
import { openPositions, SL_MOVE_PREFIX, type SlPos, type SlRow } from "../_shared/slBoard.ts";
import { notifyBuffer, notifyFlush } from "../_shared/notifyFeed.ts";
import { patchRow } from "../_shared/patchRow.ts";
import { refreshMarketGate } from "../_shared/marketGate.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VN_TZ = "Asia/Ho_Chi_Minh"; // UTC+7, không có DST — nhưng vẫn dùng Intl để tránh tự tính offset thủ công
const MATCH_TOLERANCE_MIN = 2; // dung sai so khớp giờ, phù hợp với cron chạy mỗi 5 phút
const LOG_RETENTION_DAYS = 3;
const CHECK_LOG_RETENTION_DAYS = 90; // đủ dài để xem tỷ lệ hoàn thành nhiều tuần liền
const MAX_INCOMPLETE_LINES = 15; // tránh tin nhắn dài quá giới hạn Telegram
const MAX_SL_MESSAGES_PER_RUN = 20; // chặn trường hợp mở quá nhiều lệnh làm spam Telegram
const MAX_WATCH_MESSAGES_PER_RUN = 20; // tương tự cho nhóm symbol theo dõi
const MAX_FILL_MESSAGES_PER_RUN = 10; // nhắc điền nhật ký cho lệnh đã bấm "Kết thúc lệnh"
const MUTED_FILL_DEFAULT_DAYS = 3;

// Ký tự Braille rỗng (U+2800). Telegram cắt khoảng trắng ở đầu tin nhắn nhưng giữ ký tự này,
// nhờ đó dòng tiêu đề nằm riêng một dòng thay vì dính vào tên bot ở phần xem trước thông báo.
const LEAD = "⠀";

const vnFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: VN_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const vnWeekdayFormatter = new Intl.DateTimeFormat("en-US", { timeZone: VN_TZ, weekday: "short" });

// Khớp với WEEKDAY_CODES ở src/lib/helpers.js — Thứ 2 → Chủ nhật
const WEEKDAY_CODE_BY_EN_SHORT: Record<string, string> = {
  Mon: "T2", Tue: "T3", Wed: "T4", Thu: "T5", Fri: "T6", Sat: "T7", Sun: "CN",
};

// Khớp với Date.getDay() dùng ở reminderDueToday() trong src/lib/helpers.js — Chủ nhật = 0
const JS_WEEKDAY_NUM_BY_EN_SHORT: Record<string, number> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
};

const WEEKDAY_FULL: Record<string, string> = { T2: "Thứ 2", T3: "Thứ 3", T4: "Thứ 4", T5: "Thứ 5", T6: "Thứ 6", T7: "Thứ 7", CN: "Chủ nhật" };

// Trả về ngày + giờ hiện tại theo múi giờ Việt Nam, bất kể server chạy ở UTC hay múi giờ nào khác.
function vnNowParts(date: Date) {
  const parts = Object.fromEntries(vnFormatter.formatToParts(date).map((p) => [p.type, p.value])) as Record<string, string>;
  let hour = parts.hour;
  if (hour === "24") hour = "00"; // một số runtime trả "24:00" thay vì "00:00" cho nửa đêm với hour12:false
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${hour}:${parts.minute}`,
  };
}

function vnWeekdayCode(date: Date) {
  return WEEKDAY_CODE_BY_EN_SHORT[vnWeekdayFormatter.format(date)] || "";
}

function vnWeekdayNum(date: Date) {
  return JS_WEEKDAY_NUM_BY_EN_SHORT[vnWeekdayFormatter.format(date)];
}

function minutesDiff(a: string, b: string) {
  const [ah, am] = a.split(":").map(Number);
  const [bh, bm] = b.split(":").map(Number);
  return Math.abs(ah * 60 + am - (bh * 60 + bm));
}

// ---- Giờ đóng nến tự tính — BẢN CHÉP của src/lib/candles.js, sửa một bên phải sửa bên kia ----
// Nến H4/H8/D xếp từ giờ mở phiên của từng mã, mỗi nguồn dữ liệu một phiên (chuỗi phiên TradingView
// + múi giờ). Tính bằng múi giờ thật nên tự đổi theo giờ mùa hè/mùa đông của New York / London.
type CandleSession = { id?: string; tz?: string; spec?: string; open?: string; length?: number; week?: string; intradayAs?: string };
const NY_TZ = "America/New_York";
const SESSION_PRESETS: CandleSession[] = [
  { id: "fx", tz: NY_TZ, spec: "1700-1700" },
  { id: "lme", tz: "Europe/London", spec: "0100-1850" },
  { id: "pgm", tz: NY_TZ, spec: "1800-1700" },
  { id: "usoil", tz: NY_TZ, spec: "1800-1700" },
  { id: "ukoil", tz: NY_TZ, spec: "1800-1700:2|2000-1700:3456" },
  { id: "crypto", tz: "Etc/UTC", spec: "24x7" },
];
const DEFAULT_SYMBOL_RULES: [RegExp, string][] = [
  [/^X(CU|AL|NI|PB|ZN)/, "lme"],
  [/^XP[TD]/, "pgm"],
  [/^(US?OIL|WTI|XTI)/, "usoil"],
  [/^(UKOIL|BRENT|XBR)/, "ukoil"],
  // tên coin + đồng định giá — cùng mẫu với src/lib/candles.js và isCryptoSymbol (_shared/alertRecheck.ts);
  // chỉ xét tiền tố thì cổ phiếu SOLV, LTC, "UnitedHealth"… bị xếp nhầm phiên crypto 24×7
  [/^(BTC|ETH|SOL|XRP|LTC|BCH|ADA|DOGE|DOT|LINK|BNB|AVAX|TRX|XLM|UNI|ATOM|TON|SHIB)[^A-Z0-9]*(USD|EUR|GBP|JPY|AUD|CAD|CHF|KRW|CNH|THB|ZAR|XAU|XAG|BTC|ETH|BUSD|PERP)/, "crypto"],
];
const DEFAULT_AUTO_QUIET = { from: "00:30", to: "08:30" };
const DEFAULT_AUTO_SLOTS = { enabled: false, hours: ["00:00", "08:30", "12:00", "16:00", "20:00"] };
const hhmmToMin = (x: string) => +x.slice(0, 2) * 60 + +x.slice(3, 5);
function slotHours(settings: CandleSettings) {
  const sl = settings.autoSlots || DEFAULT_AUTO_SLOTS;
  if (!sl.enabled) return null;
  const list = [...new Set((sl.hours || []).filter((h) => /^\d{2}:\d{2}$/.test(h)))].sort();
  return list.length ? list : null;
}

function tfHours(tf: unknown) {
  const s = String(tf || "").trim().toUpperCase();
  const m = /^H(\d{1,2})$/.exec(s) || /^(\d{1,2})H$/.exec(s);
  if (m) { const n = Number(m[1]); return n >= 1 && n <= 24 ? n : null; }
  if (/^(D|D1|1D)$/.test(s)) return 24;
  return null;
}

const candleDtf = new Map<string, Intl.DateTimeFormat>();
function partsIn(tz: string, ms: number) {
  if (!candleDtf.has(tz)) {
    candleDtf.set(tz, new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", weekday: "short",
    }));
  }
  const p = Object.fromEntries(candleDtf.get(tz)!.formatToParts(new Date(ms)).map((x) => [x.type, x.value])) as Record<string, string>;
  const hour = p.hour === "24" ? "00" : p.hour;
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${hour}:${p.minute}`, weekday: p.weekday };
}

function offsetMin(tz: string, ms: number) {
  const p = partsIn(tz, ms);
  const asUtc = Date.UTC(+p.date.slice(0, 4), +p.date.slice(5, 7) - 1, +p.date.slice(8, 10), +p.time.slice(0, 2), +p.time.slice(3, 5));
  return Math.round((asUtc - Math.floor(ms / 60000) * 60000) / 60000);
}

function wallToMs(tz: string, dateStr: string, hhmm: string) {
  const base = Date.UTC(+dateStr.slice(0, 4), +dateStr.slice(5, 7) - 1, +dateStr.slice(8, 10), +hhmm.slice(0, 2), +hhmm.slice(3, 5));
  let ms = base - offsetMin(tz, base) * 60000;
  ms = base - offsetMin(tz, ms) * 60000;
  return ms;
}

const FX_WEEK_START = new Set(["Sun", "Mon", "Tue", "Wed", "Thu"]);

function parseSessionSpec(spec: unknown) {
  const str = String(spec || "").trim();
  if (!str) return [] as { days: string; start: string; end: string }[];
  if (/^24x7$/i.test(str)) return [{ days: "1234567", start: "0000", end: "0000" }];
  return str.split("|").map((seg) => {
    const m = /^(\d{4})-(\d{4})(?::([1-7]+))?$/.exec(seg.trim());
    return m ? { days: m[3] || "23456", start: m[1], end: m[2] } : null;
  }).filter(Boolean) as { days: string; start: string; end: string }[];
}

function sessionRanges(session: CandleSession, vnDate: string) {
  const tz = session.tz || NY_TZ;
  const out: [number, number][] = [];
  const hm = (x: string) => `${x.slice(0, 2)}:${x.slice(2, 4)}`;
  if (session.spec) {
    const segs = parseSessionSpec(session.spec);
    for (let k = -2; k <= 2; k += 1) {
      const day = shiftDateStr(vnDate, k);
      const wd = String(new Date(`${day}T00:00:00Z`).getUTCDay() + 1);
      segs.forEach((g) => {
        if (!g.days.includes(wd)) return;
        const startMin = +g.start.slice(0, 2) * 60 + +g.start.slice(2);
        const endMin = g.end === "0000" ? 1440 : +g.end.slice(0, 2) * 60 + +g.end.slice(2);
        const overnight = endMin <= startMin;
        const start = wallToMs(tz, overnight ? shiftDateStr(day, -1) : day, hm(g.start));
        const end = g.end === "0000" ? wallToMs(tz, shiftDateStr(day, 1), "00:00") : wallToMs(tz, day, hm(g.end));
        if (end > start) out.push([start, end]);
      });
    }
    return out;
  }
  if (!/^\d{2}:\d{2}$/.test(String(session.open || ""))) return out;
  const length = Math.min(24, Math.max(1, Number(session.length) || 24));
  for (let k = -2; k <= 1; k += 1) {
    const start = wallToMs(tz, shiftDateStr(vnDate, k), session.open!);
    if (session.week !== "all" && !FX_WEEK_START.has(partsIn(tz, start).weekday)) continue;
    out.push([start, start + length * 3600000]);
  }
  return out;
}

// intradayAs: nến dưới D của phiên này xếp theo phiên khác — kim loại LME, dầu lệch FX một hai tiếng, nhắc
// chung giờ FX cho đỡ lắt nhắt. Nến D giữ phiên thật.
function candleClosesVN(hours: number, session: CandleSession | undefined, vnDate: string) {
  if (!hours || !session) return [] as string[];
  if (hours < 24 && session.intradayAs) session = SESSION_PRESETS.find((x) => x.id === session!.intradayAs) || session;
  const out = new Set<string>();
  sessionRanges(session, vnDate).forEach(([start, end]) => {
    const marks: number[] = [];
    for (let t = start + hours * 3600000; t < end - 60000; t += hours * 3600000) marks.push(t);
    marks.push(end);
    marks.forEach((t) => {
      const p = partsIn(VN_TZ, t);
      if (p.date === vnDate) out.add(p.time);
    });
  });
  return [...out].sort();
}

function inQuiet(hhmm: string, quiet?: { from?: string; to?: string }) {
  const q = quiet || DEFAULT_AUTO_QUIET;
  const from = q.from || "";
  const to = q.to || "";
  if (!from || !to || from === to) return false;
  return from < to ? hhmm >= from && hhmm < to : hhmm >= from || hhmm < to;
}

type CandleSettings = { sessions?: CandleSession[]; symbolSessions?: Record<string, string>; defaultSession?: string; autoQuiet?: { from?: string; to?: string }; autoSlots?: { enabled?: boolean; hours?: string[] } };
function sessionFor(settings: CandleSettings, symbol: unknown) {
  const list = [...SESSION_PRESETS, ...((settings.sessions || []).filter((x) => x && x.id))];
  const sym = String(symbol || "").trim().toUpperCase();
  const rule = DEFAULT_SYMBOL_RULES.find(([re]) => re.test(sym));
  const id = (settings.symbolSessions || {})[sym] || (rule && rule[1]) || settings.defaultSession || "fx";
  return list.find((x) => x.id === id) || list[0];
}

// Nến đóng trong giờ ngủ dồn về giờ thức dậy (cuối khoảng ngủ), kể cả nến đóng sau giờ đi ngủ hôm qua.
function tradeAutoHours(trade: Record<string, unknown>, settings: CandleSettings, vnDate: string) {
  const h = tfHours(trade.timeframe);
  if (!h) return null;
  const slots = slotHours(settings);
  if (slots) {
    const ses = sessionFor(settings, trade.symbol);
    const closes = [
      ...candleClosesVN(h, ses, shiftDateStr(vnDate, -1)).map((x) => hhmmToMin(x) - 1440),
      ...candleClosesVN(h, ses, vnDate).map(hhmmToMin),
    ];
    const mins = slots.map(hhmmToMin);
    return slots.filter((_x, i) => {
      const lo = i ? mins[i - 1] : mins[mins.length - 1] - 1440;
      return closes.some((c) => c > lo && c <= mins[i]);
    });
  }
  const quiet = settings.autoQuiet || DEFAULT_AUTO_QUIET;
  const wake = quiet.to || DEFAULT_AUTO_QUIET.to;
  const out = new Set<string>();
  candleClosesVN(h, sessionFor(settings, trade.symbol), vnDate).forEach((x) => {
    if (!inQuiet(x, quiet)) { out.add(x); return; }
    if (x < wake) out.add(wake);
  });
  if ((quiet.from || "") > wake) {
    const y = shiftDateStr(vnDate, -1);
    if (candleClosesVN(h, sessionFor(settings, trade.symbol), y).some((x) => x >= (quiet.from || ""))) out.add(wake);
  }
  return [...out].sort();
}

type WatchSymbol = { id?: string; name?: string; done?: boolean };
type WatchGroup = {
  id?: string; label?: string; note?: string; enabled?: boolean; symbols?: WatchSymbol[];
  hours?: string[]; activeDays?: string[]; skip?: string[];
  timeframe?: string; // có khung nến (H4/H8/D) thì giờ tự tính theo nến của từng mã, như lệnh dời SL
  symbol?: string; done?: boolean; // dạng cũ: mỗi bản ghi một symbol
};

// Function này CHỈ ĐỌC symbolWatches. Chống gửi trùng đã có slReminderLog lo, nên không cần
// ghi lại gì — tránh luôn việc ghi đè mất thay đổi người dùng vừa thực hiện trên web.

// Bản ghi cũ (một symbol/bản ghi) vẫn có thể còn trong DB nếu cron chạy trước khi người dùng
// mở web để chuyển đổi. Dùng chính tên symbol làm id để nút bấm vẫn khớp được ở webhook.
function watchSymbols(w: WatchGroup): { id: string; name: string; done: boolean }[] {
  if (Array.isArray(w.symbols)) {
    return w.symbols
      .filter((x) => x && x.name)
      .map((x) => ({ id: String(x!.id || x!.name), name: String(x!.name), done: !!x!.done }));
  }
  return String(w.symbol || "")
    .split(",")
    .map((x) => x.replace(/\|/g, "").trim().toUpperCase()) // "|" là dấu phân cách của callback_data
    .filter(Boolean)
    .map((name) => ({ id: name, name, done: !!w.done }));
}

// Cộng/trừ ngày trên chuỗi "YYYY-MM-DD". Dùng UTC vì đây chỉ là phép tính lịch trên
// chuỗi ngày đã ở giờ Việt Nam, không phải quy đổi múi giờ.
function shiftDateStr(dateStr: string, days: number) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function ddmm(dateStr: string) {
  const [, m, d] = dateStr.split("-");
  return `${d}/${m}`;
}

function signed(n: number, digits: number) {
  return `${n > 0 ? "+" : ""}${n.toFixed(digits)}`;
}

// Mỗi tài khoản một loại tiền — cộng thẳng sẽ ra số vô nghĩa, phải quy về USD trước.
// Khớp với toUSD() ở src/lib/helpers.js: fxRates lưu "bao nhiêu đơn vị cho 1 USD".
// Chốt bớt 25-50% rồi trailing phần còn lại: mỗi lần chốt là một dòng con của lệnh.
function partialProfitOf(t: Record<string, unknown>) {
  const rows = Array.isArray(t.partialExits) ? t.partialExits : [];
  let sum = 0;
  for (const row of rows) {
    const v = (row as { profit?: unknown })?.profit;
    if (v === "" || v === null || v === undefined) continue;
    const n = Number(v);
    if (!Number.isNaN(n)) sum += n;
  }
  return sum;
}

// Phí hoa hồng + qua đêm, giữ nguyên dấu như sàn xuất (bị trừ là số âm) nên cộng thẳng.
// computeResult() bên web luôn cộng khoản này; thiếu ở đây thì tin nhắn Telegram và số
// trong app lệch nhau đúng bằng tổng phí, mà lệnh giữ nhiều ngày thì phí không hề nhỏ.
function feesOf(t: Record<string, unknown>) {
  const v = t.fees;
  if (v === "" || v === null || v === undefined) return 0;
  const n = Number(v);
  return Number.isNaN(n) ? 0 : n;
}

function fxRate(currency: string | undefined, fxRates: Record<string, number> | undefined) {
  if (!currency || currency === "USD") return 1;
  const r = Number(fxRates && fxRates[currency]);
  return Number.isFinite(r) && r > 0 ? r : null;
}

function toUSD(amount: number, currency: string | undefined, fxRates: Record<string, number> | undefined) {
  if (!currency || currency === "USD") return amount;
  const rate = (fxRates && fxRates[currency]) || 1;
  return amount / rate;
}

// ——— Bảng phân bổ vốn (khoá capitalPlan) ———
// Bản chép của src/lib/capital.js — sửa cách tính bên đó thì sửa luôn ở đây, không thì tin nhắn
// và app nói hai con số sụt vốn khác nhau.
type CapMarket = {
  id: string; name?: string; currency?: string; rate?: number; allocated?: number; accountCount?: number;
  tiers?: number[]; defaultTier?: number; accountIds?: string[]; holdTier?: number | null; side?: boolean;
  rRule?: Partial<Record<CapRuleKey, number>>; assetGroups?: string[];
  ladder?: { on?: boolean; alert?: boolean; capital?: number; from?: string; stepPct?: number; downPct?: number; deposits?: { date?: string; amount?: number }[]; keepR?: number; vault?: { date?: string; amount?: number }[]; plan?: { pct?: number } } | null;
};
type CapRuleKey = "downW1" | "downW2" | "holdM" | "upW1" | "upM" | "minUp";
type CapPlan = { startDate?: string; ddWarnPct?: number; ddCutPct?: number; markets?: CapMarket[]; picks?: Record<string, Record<string, number>> };
type CapAccount = { id: string; name: string; currency?: string; parentId?: string };

function capPicked(plan: CapPlan, m: CapMarket, week: string) {
  const picks = plan.picks || {};
  const has = (v: unknown) => v !== undefined && v !== null && v !== "";
  const keys = Object.keys(picks).filter((k) => k <= week).sort();
  for (let i = keys.length - 1; i >= 0; i--) {
    const v = (picks[keys[i]] || {})[m.id];
    if (has(v)) return { pct: Number(v), explicit: keys[i] === week };
  }
  const tiers = (m.tiers || []).map(Number).filter((x) => x > 0).sort((a, b) => a - b);
  const def = Number(m.defaultTier);
  return { pct: tiers.includes(def) ? def : (tiers[Math.floor((tiers.length - 1) / 2)] ?? null), explicit: false };
}

function capUnitBase(m: CapMarket) {
  const rate = m.currency && m.currency !== "USD" ? Number(m.rate) || 1 : 1;
  return ((Number(m.allocated) || 0) * rate) / Math.max(1, Math.round(Number(m.accountCount) || 1));
}

function capFamily(accounts: CapAccount[], m: CapMarket) {
  const names = new Set<string>();
  for (const id of m.accountIds || []) {
    const root = accounts.find((a) => a.id === id);
    if (!root) continue;
    names.add(root.name);
    const ids = new Set([root.id]);
    let added = true;
    while (added) {
      added = false;
      for (const a of accounts) {
        if (a.parentId && ids.has(a.parentId) && !ids.has(a.id)) { ids.add(a.id); names.add(a.name); added = true; }
      }
    }
  }
  return names;
}

// Nhóm tài sản theo mã — bản chép của assetGroupOfSymbol trong src/lib/assetGroups.js (sửa bên đó
// thì sửa luôn ở đây). Chỉ dùng để chia lệnh giữa các mảng: mảng "Hàng hóa" chỉ nhận nhóm hàng hóa /
// crypto dù gắn chung tài khoản với mảng FX.
const CAP_FX_CCY = new Set(["AUD", "CAD", "CHF", "EUR", "GBP", "JPY", "NZD", "USD", "SGD", "HKD", "CNH", "MXN", "ZAR", "TRY",
  "SEK", "NOK", "DKK", "PLN", "HUF", "CZK", "THB", "INR", "ILS", "KRW", "TWD", "BRL", "AED", "SAR"]);
const CAP_GROUPS = new Set(["fx", "commodity", "index", "crypto", "us", "vn", "other"]);
function capAssetGroup(symbol: unknown, currency: string | undefined) {
  if (isVnd(currency)) return "vn";
  const s = String(symbol || "").trim().toUpperCase();
  const c = s.replace(/[^A-Z0-9]/g, "");
  if (!c) return "other";
  if (/^(XAU|XAG|XPT|XPD|XCU|XAL|XNI|XPB|XZN|XNG|XBR|XTI|USOIL|UKOIL|WTI|BRENT|NGAS|NATGAS|GOLD|SILVER|COPPER|PLATINUM|PALLADIUM|COCOA|COFFEE|SUGAR|CORN|WHEAT|SOYBEAN|COTTON)/.test(c)
    || /^(GC|SI|HG|CL|NG|PL|PA|ZC|ZW|ZS|KC|CC|SB|CT|MGC|MCL)[FGHJKMNQUVXZ]\d{1,2}$/.test(c)) return "commodity";
  if (/^(US30|US100|US500|US2000|USTEC|NAS100|NDX|SPX|SP500|SPX500|DJ30|DJI|UK100|FTSE|DE30|DE40|GER30|GER40|DAX|FR40|CAC40|EU50|STOXX50|ESTX50|JP225|JPN225|NIKKEI|HK50|HSI|AUS200|ASX200|CN50|CHINA50|IN50|VIX|DXY|USDX)/.test(c)
    || /^(ES|NQ|YM|RTY|MES|MNQ|MYM)[FGHJKMNQUVXZ]\d{1,2}$/.test(c)) return "index";
  if (/^(BTC|ETH|XRP|LTC|SOL|ADA|DOGE|BNB|DOT|AVAX|LINK|TRX|XLM|BCH|SHIB|TON)(USD|USDT|USDC|EUR|JPY|BTC)?M?$/.test(c)) return "crypto";
  if (c.length >= 6 && c.length <= 9 && CAP_FX_CCY.has(c.slice(0, 3)) && CAP_FX_CCY.has(c.slice(3, 6))) return "fx";
  if (/^[A-Z]{1,5}([.\-][A-Z]{1,3})?$/.test(s)) return "us";
  return "other";
}

// Lệnh thuộc mảng `m` — bản chép của marketResolver trong src/lib/capital.js: trong các mảng gắn
// tài khoản của lệnh, mảng ghi đúng nhóm tài sản được ưu tiên, không có thì tới mảng không giới hạn nhóm.
function capOwns(plan: CapPlan, m: CapMarket, accounts: CapAccount[]) {
  const all = (plan.markets || []).filter((x) => x && x.id).map((x) => ({ x, names: capFamily(accounts, x), groups: x.assetGroups || [] }));
  return (t: Record<string, unknown>) => {
    const acc = t.account as string;
    const cands = all.filter((c) => c.names.has(acc));
    if (!cands.length) return false;
    let hit = null as null | CapMarket;
    if (cands.some((c) => c.groups.length)) {
      // Lệnh có chọn tay loại tài sản ở form thì theo đó.
      const own = String(t.assetGroup || "");
      const g = CAP_GROUPS.has(own) ? own : capAssetGroup(t.symbol, accounts.find((a) => a.name === acc)?.currency);
      hit = cands.find((c) => c.groups.includes(g))?.x || null;
    }
    if (!hit) hit = cands.find((c) => !c.groups.length)?.x || null;
    return !!hit && hit.id === m.id;
  };
}

// Bậc vốn tự tăng — bản chép của ladderOn / ladderState trong src/lib/capital.js.
function capLadderOn(m: CapMarket) {
  const l = m.ladder;
  return !!(l && l.on && Number(l.capital) > 0 && l.from);
}
function capDeposits(m: CapMarket, today: string) {
  const l = m.ladder || {};
  return (l.deposits || [])
    .filter((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(String(d.date || "")) && Number(d.amount) && String(d.date) >= String(l.from || "") && String(d.date) <= today)
    .map((d) => ({ date: String(d.date), amount: Number(d.amount) }));
}
// Két (bản chép phần két của ladderState): lên bậc thì giữ keepR × 1R chuẩn (của bậc `base`) trên sàn, phần dư
// rút về két (làm tròn xuống 100). `soon` = báo trước khi mới chạm mốc, tuần chưa chốt.
function capVaultHint(m: CapMarket, equity: number, base: number, pct: number, today: string, soon = false) {
  const l = m.ladder || {};
  const keepR = Math.max(0, Number(l.keepR) || 0);
  if (!(keepR > 0)) return "";
  const vault = (l.vault || []).filter((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(String(d.date || "")) && String(d.date) <= today)
    .reduce((t, d) => t + (Number(d.amount) || 0), 0);
  const unit = (base * pct) / 100;
  const keep = keepR * unit;
  const onBroker = equity - vault;
  const out = unit > 0 && onBroker - keep >= 100 ? Math.floor((onBroker - keep) / 100) * 100 : 0;
  if (soon) return out > 0 ? `\n🏦 Lên bậc rồi thì giữ ${keepR}R = ${capMoney(Math.round(keep))} trên sàn → rút về két ≈ ${capMoney(out)}.` : "";
  return `\n🏦 Trên sàn ≈ ${capMoney(Math.round(onBroker))} · giữ ${keepR}R = ${capMoney(Math.round(keep))}`
    + (out > 0 ? ` → rút về két ${capMoney(out)} (rồi ghi "Về két" ở Bậc vốn)` : " — chưa cần rút");
}
// Mức rủi ro chuẩn của mảng bật bậc — bản chép ladderStdPct: mức chọn ở Lộ trình → mức mặc định → mức giữa.
function capStdPct(m: CapMarket) {
  const tiers = (m.tiers || []).filter((x) => Number(x) > 0);
  return Number(m.ladder?.plan?.pct) || Number(m.defaultTier) || tiers[Math.floor((tiers.length - 1) / 2)] || 1;
}
// Mốc chốt tuần của bậc vốn = THỨ 7 gần nhất (≤ ngày đó) — bản chép ladderCloseDay (từ 20/12/2026, trước là thứ 2).
function capCloseDay(d: string) {
  const sat = shiftDateStr(capWeekStart(d), 5);
  return d >= sat ? sat : shiftDateStr(sat, -7);
}
function capWeekStart(d: string) {
  const dow = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
  return shiftDateStr(d, -dow);
}
// Thứ tự đóng lệnh: ngày đóng, giờ đóng (thiếu thì coi như cuối ngày), rồi lúc nhập. Bản chép closeKey trong src/lib/helpers.js.
function capCloseKey(t: Record<string, unknown>) {
  return `${t.exitDate || t.entryDate || ""} ${t.exitTime || "99:99"} ${String(t.createdAt || 0).padStart(14, "0")}`;
}
const capByClose = (a: Record<string, unknown>, b: Record<string, unknown>) => capCloseKey(a).localeCompare(capCloseKey(b));

function capLadder(plan: CapPlan, m: CapMarket, trades: Record<string, unknown>[], accounts: CapAccount[], fxRates: Record<string, number>, today: string) {
  if (!capLadderOn(m)) return null;
  const l = m.ladder!;
  const rate = m.currency && m.currency !== "USD" ? Number(m.rate) || 1 : 1;
  const step = Number(l.stepPct) > 0 ? Number(l.stepPct) : 20;
  const up = 1 + step / 100;
  const cut = 1 - Math.max(0, Number(l.downPct ?? 5)) / 100;
  const from = String(l.from);
  const owns = capOwns(plan, m, accounts);
  const mCur = m.currency || "USD";
  const events = [
    ...capDeposits(m, today).map((d) => ({ date: d.date, k: 0, v: d.amount })),
    ...trades
      .filter((t) => owns(t) && String(t.exitDate || t.entryDate || "") >= from && String(t.exitDate || t.entryDate || "") <= today)
      .filter((t) => t.profit !== "" && t.profit !== null && t.profit !== undefined && !Number.isNaN(Number(t.profit)))
      .sort(capByClose)
      .map((t) => {
        const profit = Number(t.profit) + partialProfitOf(t) + feesOf(t);
        const cur = accounts.find((a) => a.name === t.account)?.currency || "USD";
        const r = cur === "USD" ? 1 : Number(fxRates[cur]) || 0;
        const usd = sameCurrency(cur, mCur) ? profit / rate : (r > 0 ? profit / r : profit);
        return { date: String(t.exitDate || t.entryDate || ""), k: 1, v: usd };
      }),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.k - b.k);
  // Nạp chỉ cộng vào vốn — vốn tính rủi ro nằm trên các mốc vốn gốc × 1,2ⁿ, chỉ đổi khi đổi bậc.
  let equity = Number(l.capital), base = equity;
  const floor = equity;
  const history: { date: string; kind: "up" | "down"; from: number; to: number; equity: number }[] = [];
  const upCheck = (date: string) => {
    while (equity >= base * up - 0.005) { const to = Math.round(base * up * 100) / 100; history.push({ date, kind: "up", from: base, to, equity }); base = to; }
  };
  const downCheck = (date: string) => {
    while (base > floor + 0.005 && equity < (base / up) * cut) { const to = Math.max(floor, Math.round((base / up) * 100) / 100); history.push({ date, kind: "down", from: base, to, equity }); base = to; }
  };
  let week = capCloseDay(from);
  for (const e of events) {
    const wk = capCloseDay(e.date);
    // Thứ 7 ĐẦU TIÊN sau lệnh làm vốn vượt mốc — như ladderState ở web (ngày lên bậc không trôi theo tuần).
    if (wk > week) { upCheck(shiftDateStr(week, 7)); week = wk; }
    equity += e.v;
    // Nạp làm vốn vượt mốc thì lên bậc ngay (không chờ chốt tuần) — như bản app.
    if (e.k === 0 && e.v > 0) upCheck(e.date); else downCheck(e.date);
  }
  if (capCloseDay(today) > week) upCheck(shiftDateStr(week, 7));
  const next = Math.round(base * up * 100) / 100;
  return { base, equity, next, rate, history, pendingUp: equity >= next - 0.005, floor };
}

function capDrawdown(plan: CapPlan, m: CapMarket, trades: Record<string, unknown>[], accounts: CapAccount[], fxRates: Record<string, number>, today = "9999-12-31") {
  const names = capFamily(accounts, m);
  const owns = capOwns(plan, m, accounts);
  // Bật bậc vốn thì "vốn phân chia" đã nâng theo lãi — tính trên vốn gốc của bậc + tiền nạp.
  const lad = capLadderOn(m) ? m.ladder! : null;
  const from = lad ? String(lad.from) : plan.startDate || "";
  const ladRate = m.currency && m.currency !== "USD" ? Number(m.rate) || 1 : 1;
  const base = lad ? Number(lad.capital) * ladRate : capUnitBase(m);
  const deposits = lad ? capDeposits(m, today) : [];
  const mCur = m.currency || "USD";
  const closed = trades
    .filter((t) => owns(t) && (!from || String(t.exitDate || t.entryDate || "") >= from))
    .filter((t) => t.profit !== "" && t.profit !== null && t.profit !== undefined && !Number.isNaN(Number(t.profit)))
    .sort(capByClose);
  const pnl = (t: Record<string, unknown>) => {
    const profit = Number(t.profit) + partialProfitOf(t) + feesOf(t);
    const cur = accounts.find((a) => a.name === t.account)?.currency || "USD";
    if (sameCurrency(cur, mCur)) return profit;
    const r = cur === "USD" ? 1 : Number(fxRates[cur]) || 0;
    const usd = r > 0 ? profit / r : profit;
    return usd * (mCur === "USD" ? 1 : Number(m.rate) || 1);
  };
  const curve = (list: Record<string, unknown>[]) => {
    let eq = base, peak = base;
    const ev = [
      ...deposits.map((d) => ({ date: d.date, k: 0, v: d.amount * ladRate })),
      ...list.map((t) => ({ date: String(t.exitDate || t.entryDate || ""), k: 1, v: pnl(t) })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.k - b.k);
    for (const e of ev) { eq += e.v; if (eq > peak) peak = eq; }
    return peak > 0 ? Math.max(0, ((peak - eq) / peak) * 100) : 0;
  };
  const cut = Number(plan.ddCutPct) || 12, warn = Number(plan.ddWarnPct) || 8;
  const levelOf = (pct: number) => (pct >= cut ? "cut" : pct >= warn ? "warn" : "ok");
  const streakOf = (list: Record<string, unknown>[]) => {
    let n = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = Number(list[i].profit) + partialProfitOf(list[i]) + feesOf(list[i]);
      if (p > 0) break;
      if (p < 0) n++; // lệnh hoà không làm đứt chuỗi, như lossStreakOf ở web
    }
    return n;
  };
  // Mỗi mảng một đường; gắn nhiều tài khoản vào một mảng nghĩa là chúng dùng chung vốn.
  const pct = curve(closed);
  return { pct, level: levelOf(pct), linked: names.size > 0, lossStreak: streakOf(closed) };
}

// Phong độ R → gợi ý mức tuần sau. Bản chép của marketRStats / suggestNextTier trong
// src/lib/capital.js: R cộng dồn 1 / 2 / 4 tuần theo ngày đóng lệnh, tính tới hết tuần này.
const CAP_R_RULE: Record<CapRuleKey, number> = { downW1: -2, downW2: -3, holdM: -5, upW1: 2, upM: 0, minUp: 2 };
const capNum = (v: unknown, d: number) => {
  if (v === "" || v === null || v === undefined) return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
function capRule(m: CapMarket) {
  const r = (m.rRule && typeof m.rRule === "object" ? m.rRule : {}) as Record<string, unknown>;
  const out = { ...CAP_R_RULE };
  (Object.keys(CAP_R_RULE) as CapRuleKey[]).forEach((k) => { out[k] = capNum(r[k], CAP_R_RULE[k]); });
  out.minUp = Math.max(0, Math.round(out.minUp));
  // Luật theo tuần (chốt 21/12/2026 cho cổ phiếu): tuần lãi lên 1 mốc, tuần lỗ xuống 1 mốc, cả tuần không có lệnh về mốc thấp nhất.
  return { ...out, weekly: !!r.weekly };
}
function capTierList(m: CapMarket) {
  const hold = capNum(m.holdTier, 0) > 0 ? capNum(m.holdTier, 0) : null;
  const tiers = [...new Set((m.tiers || []).map((x) => capNum(x, NaN)).filter((x) => Number.isFinite(x) && x > 0))];
  if (hold !== null && !tiers.includes(hold)) tiers.push(hold);
  return tiers.sort((a, b) => a - b);
}
function capRStats(plan: CapPlan, m: CapMarket, trades: Record<string, unknown>[], accounts: CapAccount[], weekNow: string) {
  const names = capFamily(accounts, m);
  const owns = capOwns(plan, m, accounts);
  const to = shiftDateStr(weekNow, 6);
  const sum = (weeks: number) => {
    const from = shiftDateStr(weekNow, -7 * (weeks - 1));
    let r = 0, n = 0;
    for (const t of trades) {
      const d = String(t.exitDate || t.entryDate || ""); // như marketRStats ở web (dateKey)
      if (!owns(t) || !d || d < from || d > to) continue;
      if (t.profit === "" || t.profit === null || t.profit === undefined || !Number.isFinite(Number(t.profit))) continue;
      const risk = capNum(t.riskAmount, 0);
      if (!risk) continue;
      r += (Number(t.profit) + partialProfitOf(t) + feesOf(t)) / risk;
      n++;
    }
    return { r, n };
  };
  // Tuần này mảng có lệnh "sống" không (đóng trong tuần hoặc đang giữ) — như marketRStats.active ở web.
  const active = trades.some((t) => {
    if (!owns(t)) return false;
    const closed = !(t.profit === "" || t.profit === null || t.profit === undefined) && Number.isFinite(Number(t.profit));
    if (closed) { const d = String(t.exitDate || t.entryDate || ""); return !!d && d >= weekNow && d <= to; }
    return !!t.entryDate && String(t.entryDate) <= to;
  });
  return { linked: names.size > 0, w1: sum(1), w2: sum(2), w4: sum(4), active };
}
function capSuggest(plan: CapPlan, m: CapMarket, st: ReturnType<typeof capRStats>, dd: { level: string }, weekNow: string) {
  const rule = capRule(m);
  const list = capTierList(m);
  const base = capPicked(plan, m, weekNow).pct;
  if (!list.length || base === null || !st.linked) return null;
  let idx = -1;
  list.forEach((p, i) => { if (p <= base) idx = i; });
  if (idx < 0) idx = 0;
  const inList = list[idx] === base;
  // Không luật nào chạm thì giữ mức đang đi; mức đó đã bị gỡ khỏi danh sách thì về mốc thấp nhất (như suggestNextTier ở web).
  const land = (fired: boolean, target: number) => {
    const pct = fired ? list[target] : inList ? base : list[0];
    const action = pct > base ? "up" : pct < base ? "down" : "same";
    return { base, pct, action, dropped: !inList && (!fired || (target === 0 && action === "up")) };
  };
  if (rule.weekly) {
    // Bản chép nhánh weekly của suggestNextTier (web).
    let t = idx, hit = false;
    if (dd.level === "cut") { t = 0; hit = true; }
    else if (!st.active) { t = 0; hit = true; }
    else if (st.w1.n && st.w1.r > 0) { if (dd.level !== "warn") { t = Math.min(list.length - 1, idx + 1); hit = true; } }
    else if (st.w1.n && st.w1.r < 0) { t = Math.max(0, inList ? idx - 1 : idx); hit = true; }
    return land(hit, t);
  }
  let target = idx, fired = false, toHold = false, down = 0;
  if (st.w4.r <= rule.holdM && st.w4.n) toHold = true;
  if (dd.level === "cut") toHold = true;
  if (st.w1.r <= rule.downW1 && st.w1.n) down++;
  if (st.w2.r <= rule.downW2 && st.w2.n) down++;
  if (toHold) { target = 0; fired = true; } else if (down) { target = Math.max(0, (list[idx] === base ? idx : idx + 1) - down); fired = true; } else if (st.w1.r >= rule.upW1 && st.w4.r >= rule.upM && st.w1.n >= rule.minUp && dd.level === "ok") {
    target = Math.min(list.length - 1, idx + 1); fired = true;
  }
  return land(fired, target);
}
const rVN = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${String(Number(Math.abs(v).toFixed(1))).replace(".", ",")}R`;

const pctVN = (v: number | null, digits = 2) => (v === null || !Number.isFinite(v) ? "—" : `${Number(v.toFixed(digits))}%`.replace(".", ","));
function capMoney(v: number, currency?: string) {
  const s = Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (!currency || currency === "USD") return `$${s}`;
  if (isVnd(currency)) return `${s}₫`;
  return `${s} ${currency}`;
}

// Khuôn tin nhắn chung: dòng trống → tiêu đề (kèm bối cảnh) → chủ thể được làm nổi bật.
type AlertRepeatLite = { text?: string; createdAt?: string; ackedAt?: string; recheckAt?: string };

// "🔥 Mã tiềm năng — xem trước:" rồi mỗi mã một dòng; mã đã có cảnh báo xếp trước, mới nhất trước.
function hotSetupLines(hot: HotSymbol[], repeats: AlertRepeatLite[], now: number) {
  const since = now - 24 * 3600 * 1000;
  const rows = hot.map((h) => {
    const fired = repeats
      .filter((r) => Date.parse(r.createdAt || "") > since && hotMatches(String(r.text || ""), [h]).length)
      .sort((a, b) => Date.parse(b.createdAt!) - Date.parse(a.createdAt!));
    const last = fired[0];
    let state = "chưa có cảnh báo";
    if (last) {
      const at = vnTime(Date.parse(last.createdAt!), now);
      state = last.recheckAt ? `báo ${at} · ⏳ hẹn kiểm lại ${vnTime(Date.parse(last.recheckAt), now)}`
        : last.ackedAt ? `báo ${at} · ✅ đã thấy` : `📈 BÁO ${at} — CHƯA XỬ LÝ`;
      if (fired.length > 1) state += ` (${fired.length} lần)`;
    }
    const note = String(h.note || "").trim();
    return { at: last ? Date.parse(last.createdAt!) : 0, text: `• ${String(h.name).toUpperCase()} — ${state}${note ? `\n   📝 ${note}` : ""}` };
  }).sort((a, b) => b.at - a.at);
  return ["", "🔥 Mã tiềm năng — xem trước:", ...rows.map((r) => r.text)].join("\n");
}

function buildMessage(titleIcon: string, title: string, mark: string, subject: string, titleSuffix?: string, extra?: string) {
  const head = titleSuffix ? `${titleIcon} ${title} | ${titleSuffix}` : `${titleIcon} ${title}`;
  const lines = [LEAD, head, `${mark} ${subject} ${mark}`];
  if (extra) lines.push(extra);
  return lines.join("\n");
}

// Tin gộp dạng bảng: mỗi dòng một mã, ô đầu là tên mã (nút "n|" không làm gì, chỉ để làm nhãn),
// các ô sau là nút hành động. Webhook nhận ra tin gộp nhờ nút "n|" và chỉ sửa đúng dòng được bấm.
const MAX_TABLE_ROWS = 25;
const noopButton = (text: string) => ({ text, callback_data: "n|" });

async function sendTelegram(botToken: string, chatId: string, text: string, threadId?: string, replyMarkup?: unknown) {
  const payload: Record<string, unknown> = { chat_id: chatId, text };
  const thread = threadId ? Number(threadId) : undefined;
  if (thread && !Number.isNaN(thread)) payload.message_thread_id = thread;
  if (replyMarkup) payload.reply_markup = replyMarkup;
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.ok) FEED.add(text); // chép vào Hộp thông báo trên web (ghi một lần cuối lượt — notifyFlush)
  return res.ok;
}
// Tin đã gửi trong lượt chạy này → app_data "notifyFeed:sl-reminder" (trang Thông báo trên web chia theo loại).
const FEED = notifyBuffer("sl-reminder", "viec");

// Bản rút gọn của tradeCompletionFields() ở src/lib/helpers.js — giữ đúng danh sách trường
// để % ở Telegram khớp với cột "Tiến độ" trên web.
function completionPercent(t: Record<string, unknown>) {
  const filled = (v: unknown) => v !== "" && v !== null && v !== undefined && v !== 0;
  const checks = [
    !!t.entryDate, !!t.account, !!t.timeframe, !!(t.entryImage || t.entryLink),
    filled(t.riskPercent), filled(t.riskAmount), !!t.riskAction, !!t.ratingRisk,
    !!t.setup, !!t.setupNote, !!t.ratingKnowledge,
    !!t.exitDate, filled(t.profit), !!(t.exitImage || t.exitLink),
    !!t.entrySkill, !!t.inTradeSkill, !!t.exitSkill, !!t.ratingSkill,
    !!t.psychology, !!t.ratingPsychology, !!t.tradeGrade,
  ];
  return Math.round((checks.filter(Boolean).length / checks.length) * 100);
}

// Tương đương reminderDueToday() ở src/lib/helpers.js, tính theo ngày/thứ VN thay vì giờ máy chủ.
function reminderDueOnVn(r: { frequency?: string; weekday?: number; dayOfMonth?: number; date?: string; active?: boolean; doneDates?: string[] }, vnDate: string, vnWeekdayN: number) {
  if (!r.active) return false;
  if ((r.doneDates || []).includes(vnDate)) return false;
  if (r.frequency === "weekly") return Number(r.weekday) === vnWeekdayN;
  if (r.frequency === "monthly") return Number(r.dayOfMonth) === Number(vnDate.split("-")[2]);
  if (r.frequency === "once") return r.date === vnDate;
  return false;
}

// Tin sáng báo kết quả từ lần tin trước: các ngày từ thứ gần nhất có gửi tin tới hôm qua (thứ 2 → từ thứ 6).
const WD_CODE = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const weekdayCodeOf = (dateStr: string) => WD_CODE[new Date(`${dateStr}T00:00:00Z`).getUTCDay()];
function briefRange(today: string, days: string[]) {
  const to = shiftDateStr(today, -1);
  let from = to;
  for (let i = 0; i < 6 && !days.includes(weekdayCodeOf(from)); i++) from = shiftDateStr(from, -1);
  const label = from === to ? `Hôm qua ${ddmm(to)}` : `Từ ${(WEEKDAY_FULL[weekdayCodeOf(from)] || "").toLowerCase()} ${ddmm(from)}`;
  return { from, to, label };
}

const hasProfit = (t: Record<string, unknown>) => t.profit !== "" && t.profit !== null && t.profit !== undefined && !Number.isNaN(Number(t.profit));
type InboxClose = { event?: string; login?: string; ticket?: string; fees?: number; risk?: number; closes?: { time?: number; profit?: number }[] };

// Lệnh đóng trong khoảng ngày: theo nhật ký (ngày thoát + lợi nhuận); lệnh EA báo đóng mà nhật ký chưa kịp nhận (chưa mở
// app từ lúc đó) thì lấy từ hộp chờ MT5 — tin sáng là lúc cần biết nhất các lệnh dính SL trong đêm.
function briefResult(trades: Record<string, unknown>[], inbox: InboxClose[], hide: string[], from: string, to: string, label: string): BriefResult {
  const res: BriefResult = { label, count: 0, win: 0, loss: 0, r: 0, rCount: 0 };
  const add = (profit: number, risk: number) => {
    res.count++;
    if (profit > 0) res.win++; else if (profit < 0) res.loss++;
    if (risk > 0) { res.r += profit / risk; res.rCount++; }
  };
  const inRange = (d: string) => !!d && d >= from && d <= to;
  const done = new Set<string>();
  for (const t of trades) {
    if (!t || !t.exitDate || !hasProfit(t)) continue;
    if (t.ticket) done.add(String(t.ticket));
    if (!inRange(String(t.exitDate))) continue;
    add(Number(t.profit) + partialProfitOf(t) + feesOf(t), Number(t.riskAmount) || 0);
  }
  for (const x of inbox) {
    if (!x || x.event !== "close" || !x.ticket || done.has(String(x.ticket)) || hide.includes(String(x.login || ""))) continue;
    const closes = (Array.isArray(x.closes) ? x.closes : []).filter((c) => c && Number(c.time) > 0);
    if (!closes.length) continue;
    const last = Math.max(...closes.map((c) => Number(c.time)));
    if (!inRange(new Date(last * 1000 + 7 * 3600 * 1000).toISOString().slice(0, 10))) continue;
    done.add(String(x.ticket));
    add(closes.reduce((sum, c) => sum + (Number(c.profit) || 0), 0) + (Number(x.fees) || 0), Number(x.risk) || 0);
  }
  return res;
}

// Đọc dữ liệu cho tin buổi sáng: lịch tin, cảnh báo nhắc lại, bảng SL (lệnh đang mở theo EA), cảnh báo EA im lặng,
// hộp chờ MT5 (lệnh đóng chưa vào nhật ký).
async function morningBrief(
  supabase: ReturnType<typeof createClient>, userId: string, settings: HotSettings, trades: Record<string, unknown>[],
  resources: { accounts?: { name?: string; mt5Login?: string }[] } | null | undefined, nowMs: number, today: string, days: string[],
) {
  const [{ data: newsRow }, { data: repRow }, { data: ewRow }, { data: moveRows }, { data: inboxRow }] = await Promise.all([
    supabase.from("app_data").select("value").eq("user_id", userId).eq("key", NEWS_KEY).maybeSingle(),
    supabase.from("app_data").select("value").eq("user_id", userId).eq("key", "alertRepeats").maybeSingle(),
    supabase.from("app_data").select("value").eq("user_id", userId).eq("key", EA_WATCH_KEY).maybeSingle(),
    supabase.from("app_data").select("value").eq("user_id", userId).like("key", `${SL_MOVE_PREFIX}%`),
    supabase.from("app_data").select("value").eq("user_id", userId).eq("key", "mt5Inbox").maybeSingle(),
  ]);
  const ew = (ewRow?.value || {}) as EaWatchState;
  // Lệnh đã đóng trong nhật ký (EA báo đóng, hoặc tự điền) thì không còn tính là đang mở
  const closed = new Set(trades.filter((t) => t && t.ticket && (t.exitDate || t.mt5Closed)).map((t) => String(t.ticket)));
  const rows = ((moveRows || []) as { value: SlRow }[]).map((r) => r.value).filter(Boolean);
  const hide = watchCfg((settings as { eaWatch?: EaWatchCfg }).eaWatch).hide; // tài khoản test / demo đã ẩn
  const positions = openPositions(rows, (login, ticket) => closed.has(ticket) || !!ew.closed?.[`${login}:${ticket}`])
    .filter((p) => !hide.includes(p.login));
  const accounts = (resources?.accounts || []).filter(Boolean);
  const byLogin = (login: string) => accounts.find((a) => String(a.mt5Login || "").replace(/\D/g, "") === login)?.name;
  const nameOf = (p: SlPos) => byLogin(p.login) || p.accountName || `#${p.login}`;
  const alarms = Object.entries(ew.alarms || {}).filter(([login, a]) => a && !a.okAt && !hide.includes(login)).map(([login, a]) => ({
    name: byLogin(login) || positions.find((p) => p.login === login)?.accountName || `#${login}`, bar: a.bar,
  }));
  const range = briefRange(today, days);
  const inbox = (Array.isArray(inboxRow?.value) ? inboxRow!.value : []) as InboxClose[];
  // Như mục "Lệnh đã đóng — chưa ghi xong" trên web (awaitingJournal): đã có kết quả, dù sàn điền hộ hay nhập tay, mà chưa ghi đủ
  const unfinished = trades
    .filter((t) => t && hasProfit(t) && completionPercent(t) < 100)
    .map((t) => String(t.symbol || "?"));
  return briefBody({
    nowMs, news: newsEvents(newsRow?.value as NewsStore), positions, nameOf, alarms,
    repeats: (Array.isArray(repRow?.value) ? repRow!.value : []) as BriefRepeat[], hot: hotList(settings),
    result: briefResult(trades, inbox, hide, range.from, range.to, range.label), unfinished,
  });
}

Deno.serve(async () => {
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const now = new Date();
  const { date: today, time: currentHHMM } = vnNowParts(now);
  const todayWeekdayCode = vnWeekdayCode(now);
  const todayWeekdayNum = vnWeekdayNum(now);

  const { data: settingsRows, error: settingsErr } = await supabase
    .from("app_data")
    .select("user_id, value")
    .eq("key", "slReminderSettings");

  if (settingsErr) {
    return new Response(JSON.stringify({ error: settingsErr.message }), { status: 500 });
  }

  let sent = 0;

  // Sổ cổng thị trường chung (S&P 500 / VN-Index trên hay dưới EMA21 + 2 món vĩ mô theo từng phiên) cho web tự điền vào lệnh
  // cổ phiếu. Mỗi giờ tính lại một lần; lỗi mạng thì giữ sổ cũ, không được làm hỏng phần nhắc việc bên dưới.
  try {
    await refreshMarketGate(supabase, (settingsRows || []).map((r) => r.user_id));
  } catch (e) {
    console.error("marketGate:", e instanceof Error ? e.message : e);
  }

  for (const row of settingsRows || []) {
    const settings = row.value as {
      enabled?: boolean;
      telegramBotToken?: string;
      telegramChatId?: string;
      schedules?: { accountId: string; accountName?: string; timeframe?: string; enabled?: boolean; auto?: boolean; hours?: string[]; threadId?: string; activeDays?: string[]; skip?: string[] }[];
      sessions?: CandleSession[];
      symbolSessions?: Record<string, string>;
      defaultSession?: string;
      autoQuiet?: { from?: string; to?: string };
      autoSlots?: { enabled?: boolean; hours?: string[] };
      setupCheckEnabled?: boolean;
      setupCheckSchedules?: { accountId: string; accountName?: string; enabled?: boolean; hours?: string[]; threadId?: string; activeDays?: string[]; skip?: string[] }[];
      incompleteReminder?: { enabled?: boolean; weekday?: string; time?: string; threadId?: string };
      weeklySummary?: { enabled?: boolean; weekday?: string; time?: string; threadId?: string };
      mutedFillReminder?: { enabled?: boolean; days?: number | string; time?: string; threadId?: string };
      reconcileReminder?: { enabled?: boolean; weekday?: string; time?: string; threadId?: string };
      capitalPickReminder?: { enabled?: boolean; weekday?: string; time?: string; threadId?: string };
      symbolWatchEnabled?: boolean;
      symbolWatchThreadId?: string;
      morningBrief?: BriefCfg;
      weeklyBackup?: BackupCfg;
    } & HotSettings;
    // Bot Token + Chat ID dùng chung cho cả nhắc dời SL, nhắc kiểm tra setup và nhắc việc chung — thiếu 1 trong 2 thì bỏ qua toàn bộ.
    if (!settings?.telegramBotToken || !settings.telegramChatId) continue;

    // Lịch theo khung (có `timeframe`) mượn thứ trong tuần và topic của lịch chung tài khoản —
    // bản chép slEffectiveSchedules / tradeInSchedule trong src/lib/helpers.js.
    const allSchedules = settings.schedules || [];
    const effective = allSchedules.map((s) => {
      if (!s || !s.timeframe) return s;
      const base = allSchedules.find((b) => b && !b.timeframe && b.accountId === s.accountId);
      return { ...s, activeDays: base?.activeDays || s.activeDays, threadId: s.threadId || base?.threadId || "" };
    });
    const schedKey = (s: { accountId: string; timeframe?: string }) => (s.timeframe ? `${s.accountId}~${s.timeframe}` : s.accountId);
    const inSchedule = (t: Record<string, unknown>, s: { accountId: string; timeframe?: string }) => {
      const tf = String(t.timeframe || "");
      if (s.timeframe) return tf === s.timeframe;
      return !allSchedules.some((x) => x && x.timeframe && x.accountId === s.accountId && x.timeframe === tf);
    };
    // Lịch tự tính giờ (auto) không cần giờ gõ tay — giờ là giờ đóng nến của từng lệnh.
    const schedules = settings.enabled ? effective.filter((s) => s && s.enabled && ((s.hours || []).length || s.auto)) : [];
    const setupCheckSchedules = settings.setupCheckEnabled ? (settings.setupCheckSchedules || []).filter((s) => s.enabled && (s.hours || []).length) : [];

    // Bỏ qua tài khoản có activeDays nhưng hôm nay không nằm trong đó (VD: Forex nghỉ T7/CN).
    // activeDays không tồn tại (dữ liệu cũ trước khi có tính năng này) → mặc định coi như chạy mọi ngày.
    // Một lịch có thể bỏ riêng vài ô giờ × thứ (VD: 22h thứ 6 khỏi kiểm tra setup vì sáng
    // chủ nhật đã kiểm tra) — khớp với `skip` trên web, dạng "T6@22:00".
    const isSkipped = (s: { skip?: string[] }, hour: string) =>
      (s.skip || []).includes(`${todayWeekdayCode}@${hour}`);
    const hoursDueNow = (s: { activeDays?: string[]; hours?: string[]; skip?: string[] }) => {
      const activeDays = Array.isArray(s.activeDays) ? s.activeDays : null;
      if (activeDays && !activeDays.includes(todayWeekdayCode)) return [];
      return (s.hours || []).filter((h) => minutesDiff(h, currentHHMM) <= MATCH_TOLERANCE_MIN && !isSkipped(s, h));
    };
    const isDueNow = (s: { activeDays?: string[]; hours?: string[]; skip?: string[] }) => hoursDueNow(s).length > 0;
    // Lịch tự tính thì chưa biết có đến giờ hay không cho tới khi xem từng lệnh (mã + khung).
    const dueSchedules = schedules.filter((s) => s.auto || isDueNow(s));
    const dueSetupChecks = setupCheckSchedules.filter(isDueNow);

    // Đọc lỗi (mạng / Supabase chập chờn) KHÔNG phải là "chưa có dữ liệu": coi là rỗng thì bên dưới dọn danh sách tắt nhắc,
    // ghi đè sổ đã nhắc bằng bản gần trống rồi gửi lặp. Thử lại một lần; vẫn lỗi thì bỏ lượt của người này, 5 phút sau chạy lại.
    const readUserRows = () => Promise.all([
      supabase.from("app_data").select("value").eq("user_id", row.user_id).eq("key", "resources").maybeSingle(),
      supabase.from("app_data").select("value").eq("user_id", row.user_id).eq("key", "trades").maybeSingle(),
      supabase.from("app_data").select("value").eq("user_id", row.user_id).eq("key", "slReminderLog").maybeSingle(),
      supabase.from("app_data").select("value").eq("user_id", row.user_id).eq("key", "reminders").maybeSingle(),
      supabase.from("app_data").select("value").eq("user_id", row.user_id).eq("key", "symbolWatches").maybeSingle(),
      supabase.from("app_data").select("value").eq("user_id", row.user_id).eq("key", "slMutedTrades").maybeSingle(),
      supabase.from("app_data").select("value").eq("user_id", row.user_id).eq("key", "setupCheckLog").maybeSingle(),
      supabase.from("app_data").select("value").eq("user_id", row.user_id).eq("key", "timelineDone").maybeSingle(),
    ]);
    let userRows = await readUserRows();
    if (userRows.some((r) => r.error)) { await new Promise((r) => setTimeout(r, 1500)); userRows = await readUserRows(); }
    const readErr = userRows.find((r) => r.error);
    if (readErr) { console.error("sl-reminder: đọc dữ liệu lỗi — bỏ lượt", row.user_id, readErr.error); continue; }
    const [{ data: resourcesRow }, { data: tradesRow }, { data: logRow }, { data: remindersRow }, { data: watchesRow }, { data: mutedRow }, { data: checkLogRow }, { data: doneRow }] = userRows;

    const accounts = (resourcesRow?.value?.accounts || []) as { id: string; name: string }[];
    const trades = (tradesRow?.value || []) as {
      id?: string; account?: string; symbol?: string; entryDate?: string; entryTime?: string; exitDate?: string;
      [key: string]: unknown;
    }[];
    const log = (logRow?.value || {}) as Record<string, boolean>;
    const reminders = (remindersRow?.value || []) as {
      id?: string; title?: string; frequency?: string; weekday?: number; dayOfMonth?: number; date?: string;
      active?: boolean; doneDates?: string[]; notifyTelegram?: boolean; notifyTime?: string;
    }[];
    const watches = (watchesRow?.value || []) as WatchGroup[];
    // Lệnh người dùng đã bấm "Kết thúc lệnh" trên Telegram — thật sự đã chạm SL/TP nhưng
    // chưa kịp điền ngày thoát vào nhật ký, nên ngừng nhắc mà không đụng vào bản ghi lệnh.
    let muted = (mutedRow?.value || []) as { tradeId?: string; mutedAt?: string; fillDone?: boolean }[];
    const checkLog = (checkLogRow?.value || []) as {
      accountId?: string; accountName?: string; date?: string; hour?: string; checkedAt?: string;
    }[];
    // Việc người dùng đã tự tích "xong" trên web (tab Timeline làm việc) trước khi tin nhắn kịp
    // bay tới. Function này CHỈ ĐỌC khoá timelineDone — web là bên duy nhất ghi, nên không bao giờ
    // có chuyện ghi đè mất cái vừa tích trên điện thoại.
    const doneToday = ((doneRow?.value || {}) as Record<string, Record<string, string>>)[today] || {};
    const isTaskDone = (sourceKey: string, hour?: string) => !!(hour && doneToday[`${sourceKey}@${hour}`]);

    let logChanged = false;
    let mutedChanged = false;
    const newChecks: typeof checkLog = []; // lần nhắc kiểm tra setup gửi trong lượt này

    // Lệnh đã đóng hoặc đã bị xóa thì không cần giữ trong danh sách tắt nhắc nữa.
    const openTradeIds = new Set(trades.filter((t) => t.entryDate && !t.exitDate && t.id).map((t) => t.id as string));
    const doneMuted = new Set(muted.filter((m) => !m.tradeId || !openTradeIds.has(m.tradeId)).map((m) => m.tradeId));
    if (doneMuted.size) { muted = muted.filter((m) => !doneMuted.has(m.tradeId)); mutedChanged = true; }
    const mutedIds = new Set(muted.map((m) => m.tradeId));

    let slMessages = 0;
    for (const sched of dueSchedules) {
      const account = accounts.find((a) => a.id === sched.accountId);
      const accountName = account ? account.name : sched.accountName;
      if (!accountName) continue;

      const scheduleTrades = trades.filter((t) => t.account === accountName && t.entryDate && !t.exitDate && t.id && !mutedIds.has(t.id) && inSchedule(t, sched));
      if (!scheduleTrades.length) continue;

      // Lịch thường: cả lịch đến giờ thì nhắc mọi lệnh. Lịch tự tính: chỉ những lệnh mà nến khung
      // của nó vừa đóng (theo phiên của mã) — H4 vàng và H4 EURUSD có thể lệch nhau một tiếng.
      let matchedHour = "";
      let openTrades = scheduleTrades;
      if (sched.auto) {
        const activeDays = Array.isArray(sched.activeDays) ? sched.activeDays : null;
        if (activeDays && !activeDays.includes(todayWeekdayCode)) continue;
        openTrades = scheduleTrades.filter((t) => {
          const hrs = tradeAutoHours(t, settings, today) || sched.hours || [];
          const hit = hrs.find((h) => minutesDiff(h, currentHHMM) <= MATCH_TOLERANCE_MIN && !isSkipped(sched, h));
          if (hit && !matchedHour) matchedHour = hit;
          return !!hit;
        });
        if (!openTrades.length || !matchedHour) continue;
      } else {
        matchedHour = hoursDueNow(sched)[0];
      }
      if (isTaskDone(`sl_${schedKey(sched)}`, matchedHour)) continue;

      // Một tin cho cả tài khoản, dạng bảng: mỗi lệnh một dòng [mã] [Đã dời] [Kết thúc]. Nút mang id
      // lệnh nên vẫn gắn đúng lệnh; bấm dòng nào thì webhook chỉ đổi dòng đó.
      if (slMessages >= MAX_SL_MESSAGES_PER_RUN) break;
      // Giữ vị trí "ngày" ở phần tử thứ 2 của key để logic dọn log cũ bên dưới hoạt động đúng.
      const logKey = `${schedKey(sched)}_${today}_${matchedHour}_all`;
      if (log[logKey]) continue; // đã gửi khung giờ này rồi, tránh gửi trùng

      const shown = openTrades.slice(0, MAX_TABLE_ROWS);
      // Lịch chung của tài khoản có thể gồm nhiều khung — ghi khung để biết lệnh nào dời theo nến nào.
      const tfOf = (t: Record<string, unknown>) => (!sched.timeframe && t.timeframe ? ` ${t.timeframe}` : "");
      const symCount = new Map<string, number>();
      shown.forEach((t) => { const k = String(t.symbol || "?") + tfOf(t); symCount.set(k, (symCount.get(k) || 0) + 1); });
      // Hai lệnh cùng mã (cùng khung) thì thêm ngày vào để phân biệt.
      const labelOf = (t: Record<string, unknown>) => {
        const sym = String(t.symbol || "?");
        const dir = t.direction === "sell" ? " ↓" : t.direction === "buy" ? " ↑" : "";
        return `${sym}${dir}${tfOf(t)}${(symCount.get(sym + tfOf(t)) || 0) > 1 && t.entryDate ? ` ${ddmm(String(t.entryDate))}` : ""}`;
      };
      const list = shown.map((t) => labelOf(t)).join(" · ");
      const more = openTrades.length > shown.length ? `\n…và ${openTrades.length - shown.length} lệnh nữa — xem trên web.` : "";
      const text = buildMessage("⏰", "DỜI SL", "🔴", sched.auto ? `${openTrades.length} lệnh · ${slotHours(settings) ? `mốc ${matchedHour} · nến đã đóng` : matchedHour === ((settings.autoQuiet || DEFAULT_AUTO_QUIET).to || DEFAULT_AUTO_QUIET.to) ? "nến đóng trong đêm" : `nến đóng ${matchedHour}`}` : `${openTrades.length} lệnh đang mở`, sched.timeframe ? `${accountName} · khung ${sched.timeframe}` : accountName, `${list}${more}`);
      const ok = await sendTelegram(settings.telegramBotToken!, settings.telegramChatId!, text, sched.threadId, {
        inline_keyboard: shown.map((t) => [
          noopButton(labelOf(t)),
          { text: "✅ Đã dời", callback_data: `sl|${t.id}|moved` },
          { text: "🏁 Kết thúc", callback_data: `sl|${t.id}|closed` },
        ]),
      });

      if (ok) {
        log[logKey] = true;
        logChanged = true;
        slMessages++;
        sent++;
      }
    }

    // Mã tiềm năng đứng đầu tin kiểm tra setup, kèm cảnh báo TradingView 24 giờ qua của từng mã
    const hot = dueSetupChecks.length ? hotList(settings) : [];
    let hotExtra = "";
    if (hot.length) {
      const { data: repRow } = await supabase.from("app_data").select("value").eq("user_id", row.user_id).eq("key", "alertRepeats").maybeSingle();
      hotExtra = hotSetupLines(hot, (Array.isArray(repRow?.value) ? repRow!.value : []) as AlertRepeatLite[], Date.now());
    }

    for (const sched of dueSetupChecks) {
      const account = accounts.find((a) => a.id === sched.accountId);
      const accountName = account ? account.name : sched.accountName;
      if (!accountName) continue;

      const matchedHour = hoursDueNow(sched)[0];
      if (isTaskDone(`sc_${sched.accountId}`, matchedHour)) continue;
      // Giữ vị trí "ngày" ở phần tử thứ 2 của key để logic dọn log cũ bên dưới hoạt động đúng.
      const logKey = `setup_${today}_${sched.accountId}_${matchedHour}`;
      if (log[logKey]) continue;

      const text = buildMessage("🔍", "KIỂM TRA SETUP", "⚡", accountName, undefined, hotExtra || undefined);
      const ok = await sendTelegram(settings.telegramBotToken!, settings.telegramChatId!, text, sched.threadId, {
        inline_keyboard: [[
          { text: "✅ Đã kiểm tra", callback_data: `sc|${sched.accountId}|${today}|${matchedHour}` },
        ]],
      });

      if (ok) {
        log[logKey] = true;
        logChanged = true;
        // Ghi lại lần nhắc này để tính tỷ lệ hoàn thành theo tuần trên web.
        // checkedAt để trống, telegram-webhook sẽ điền khi bấm "Đã kiểm tra".
        const check = { accountId: sched.accountId, accountName, date: today, hour: matchedHour, checkedAt: "" };
        checkLog.push(check);
        newChecks.push(check);
        sent++;
      }
    }

    // Nhắc việc chung (VD: cập nhật đường cong vốn) đã bật "Nhắc qua Telegram" và đến hạn hôm nay,
    // đúng khung giờ đã đặt cho từng nhắc nhở — gửi vào chat chính, không gắn Topic vì không thuộc tài khoản nào.
    const dueReminders = reminders.filter((r) => {
      if (!r.notifyTelegram || !r.id) return false;
      if (!reminderDueOnVn(r, today, todayWeekdayNum)) return false;
      return minutesDiff(r.notifyTime || "08:00", currentHHMM) <= MATCH_TOLERANCE_MIN;
    });

    for (const r of dueReminders) {
      if (isTaskDone(`r_${r.id}`, r.notifyTime || "08:00")) continue;
      // Giữ vị trí "ngày" ở phần tử thứ 2 của key (giống key nhắc dời SL) để logic dọn log cũ bên dưới hoạt động đúng.
      const logKey = `reminder_${today}_${r.id}`;
      if (log[logKey]) continue;

      const text = buildMessage("🔔", "NHẮC NHỞ", "📌", r.title || "(không có tiêu đề)");
      if (await sendTelegram(settings.telegramBotToken!, settings.telegramChatId!, text)) {
        log[logKey] = true;
        logChanged = true;
        sent++;
      }
    }

    // Nhắc điền nốt các lệnh ĐÃ ĐÓNG chưa hoàn thành 100% — mỗi tuần 1 lần vào thứ + giờ đã chọn. Lệnh đang mở chưa
    // thoát thì chưa thể điền đủ, đếm vào là lệch với số ở trang Nhật ký / Kiểm tra dữ liệu.
    const inc = settings.incompleteReminder;
    if (inc?.enabled && (inc.weekday || "CN") === todayWeekdayCode && minutesDiff(inc.time || "20:00", currentHHMM) <= MATCH_TOLERANCE_MIN
        && !isTaskDone("incomplete", inc.time || "20:00")) {
      const logKey = `incomplete_${today}`;
      if (!log[logKey]) {
        const pending = trades
          .filter(hasProfit)
          .map((t) => ({ t, percent: completionPercent(t) }))
          .filter((x) => x.percent < 100)
          .sort((a, b) => a.percent - b.percent);

        if (pending.length) {
          const shown = pending.slice(0, MAX_INCOMPLETE_LINES);
          const lines = shown.map((x) => `. [${x.t.symbol || "?"}] ${x.t.entryDate || ""} — ${x.percent}%`);
          if (pending.length > shown.length) lines.push(`. ...và ${pending.length - shown.length} lệnh nữa`);
          const text = buildMessage("📝", "LỆNH CHƯA ĐIỀN XONG", "📌", `${pending.length} lệnh đã đóng, dưới 100%`, undefined, lines.join("\n"));
          if (await sendTelegram(settings.telegramBotToken!, settings.telegramChatId!, text, inc.threadId)) {
            log[logKey] = true;
            logChanged = true;
            sent++;
          }
        }
      }
    }

    // Bấm "Kết thúc lệnh" trên Telegram là hẹn sẽ ghi nhật ký sau. Quá số ngày đã đặt mà
    // lệnh vẫn chưa có ngày thoát thì nhắc riêng từng lệnh, mỗi lệnh mỗi ngày một lần.
    // Danh sách `muted` ở trên đã lọc bỏ lệnh đã đóng, nên còn ở đây tức là vẫn chưa điền.
    const fill = settings.mutedFillReminder;
    if (fill?.enabled !== false && muted.length
        && minutesDiff(fill?.time || "20:00", currentHHMM) <= MATCH_TOLERANCE_MIN) {
      const daysNum = Number(fill?.days);
      const waitDays = Number.isFinite(daysNum) && daysNum > 0 ? Math.round(daysNum) : MUTED_FILL_DEFAULT_DAYS;
      const cutoffMs = Date.now() - waitDays * 86400000;
      let fillSent = 0;
      for (const m of muted) {
        if (fillSent >= MAX_FILL_MESSAGES_PER_RUN) break;
        if (!m.tradeId || m.fillDone) continue;
        const mutedAtMs = Date.parse(m.mutedAt || "");
        if (!Number.isFinite(mutedAtMs) || mutedAtMs > cutoffMs) continue;
        const t = trades.find((x) => x.id === m.tradeId);
        if (!t) continue;
        // Giữ ngày ở phần tử thứ 2 của key để logic dọn log cũ bên dưới hoạt động đúng.
        const logKey = `mutedfill_${today}_${m.tradeId}`;
        if (log[logKey]) continue;

        const waited = Math.floor((Date.now() - mutedAtMs) / 86400000);
        const text = buildMessage(
          "📝", "CHƯA ĐIỀN NHẬT KÝ", "🔴", (t.symbol as string) || "?", (t.account as string) || undefined,
          `Đã bấm "Kết thúc lệnh" ${waited} ngày trước — lệnh vào ${t.entryDate || "?"} vẫn chưa điền ngày thoát.`,
        );
        const markup = {
          inline_keyboard: [[
            { text: "🔕 Ngừng nhắc điền", callback_data: `mf|${m.tradeId}|stop` },
          ]],
        };
        if (await sendTelegram(settings.telegramBotToken!, settings.telegramChatId!, text, fill?.threadId, markup)) {
          log[logKey] = true;
          logChanged = true;
          sent++;
          fillSent++;
        }
      }
    }

    // Nhắc đối chiếu file sàn — việc này bắt lệnh quên ghi, mà lệnh quên ghi thì không để lại
    // dấu vết nào trong nhật ký để tự nhắc được. Nên nhắc theo lịch là cách duy nhất.
    const rec = settings.reconcileReminder;
    if (rec?.enabled && (rec.weekday || "CN") === todayWeekdayCode
        && minutesDiff(rec.time || "10:00", currentHHMM) <= MATCH_TOLERANCE_MIN
        && !isTaskDone("reconcile", rec.time || "10:00")) {
      const logKey = `reconcile_${today}`;
      if (!log[logKey]) {
        const accountNames = [...new Set(trades
          .filter((t) => t.entryDate && t.entryDate >= shiftDateStr(today, -7) && t.account)
          .map((t) => t.account as string))];
        const body = accountNames.length
          ? `Tuần này có lệnh ở: ${accountNames.join(", ")}.`
          : "Tuần này chưa ghi lệnh nào — quét một lượt cho chắc.";
        const text = buildMessage(
          "📑", "ĐỐI CHIẾU FILE SÀN", "🧾", "Xuất CSV lịch sử tuần này", undefined,
          `${body}\nMở Nhật ký → Đối chiếu sàn rồi thả file vào để soi lệnh quên ghi.`,
        );
        if (await sendTelegram(settings.telegramBotToken!, settings.telegramChatId!, text, rec.threadId)) {
          log[logKey] = true;
          logChanged = true;
          sent++;
        }
      }
    }

    // Cuối tuần chọn mức đi vốn cho tuần sau (tab Phân bổ vốn). Chỉ gửi khi còn mảng chưa chọn —
    // chọn đủ rồi thì im, không thì thành tin nhắn rác mỗi tuần.
    const cap = settings.capitalPickReminder;
    if (cap?.enabled && (cap.weekday || "CN") === todayWeekdayCode
        && minutesDiff(cap.time || "20:00", currentHHMM) <= MATCH_TOLERANCE_MIN
        && !isTaskDone("capitalPick", cap.time || "20:00")) {
      const logKey = `capitalpick_${today}`;
      if (!log[logKey]) {
        const { data: planRow } = await supabase.from("app_data").select("value").eq("user_id", row.user_id).eq("key", "capitalPlan").maybeSingle();
        const plan = (planRow?.value || null) as CapPlan | null;
        // Tài khoản phụ (crypto, hàng hóa...) không cần chọn mức mỗi tuần — bỏ khỏi tin nhắc.
        const markets = plan && Array.isArray(plan.markets) ? plan.markets.filter((m) => m && m.id && !m.side) : [];
        if (plan && markets.length) {
          const weekNow = shiftDateStr(today, -((todayWeekdayNum + 6) % 7));
          const weekNext = shiftDateStr(weekNow, 7);
          const fxRates = (resourcesRow?.value?.fxRates || {}) as Record<string, number>;
          const rows = markets.map((m) => ({
            m, label: m.name || "?",
            now: capPicked(plan, m, weekNow), next: capPicked(plan, m, weekNext),
            dd: capDrawdown(plan, m, trades, accounts as CapAccount[], fxRates, today),
            st: capRStats(plan, m, trades, accounts as CapAccount[], weekNow),
            lad: capLadder(plan, m, trades, accounts as CapAccount[], fxRates, today),
            ladNext: capLadder(plan, m, trades, accounts as CapAccount[], fxRates, weekNext),
          }));
          const missing = rows.filter((r) => !r.next.explicit);
          if (missing.length) {
            const lines = rows.map(({ m, label, now, next, dd, st, lad, ladNext }) => {
              const money = now.pct === null ? "" : ` (${capMoney((capUnitBase(m) * now.pct) / 100, m.currency)})`;
              const ddText = !dd.linked ? "chưa gắn tài khoản"
                : `sụt ${pctVN(dd.pct, 1)}${dd.level === "cut" ? " 🔴 nên giảm risk hẳn" : dd.level === "warn" ? " 🟡 cảnh báo" : " ✅"}${dd.lossStreak >= 2 ? ` · thua ${dd.lossStreak} liên tiếp` : ""}`;
              const nextText = next.explicit ? `✔ tuần sau ${pctVN(next.pct)}` : "⏳ chưa chọn";
              const holdText = now.pct !== null && Number(m.holdTier) === now.pct ? " cầm chừng" : "";
              const sug = capSuggest(plan, m, st, dd, weekNow);
              const rText = st.linked ? `\n   R: 1T ${st.w1.n ? rVN(st.w1.r) : "—"} · 2T ${st.w2.n ? rVN(st.w2.r) : "—"} · 4T ${st.w4.n ? rVN(st.w4.r) : "—"}` : "";
              const sugText = !sug ? "" : ` → gợi ý ${sug.action === "up" ? "▲" : sug.action === "down" ? "▼" : "="} ${pctVN(sug.pct)}${Number(m.holdTier) === sug.pct ? " cầm chừng" : ""}${sug.dropped ? ` (mức ${pctVN(sug.base)} đã bỏ)` : ""}`;
              // Bậc vốn: tuần sau có lên / hạ bậc không, tiền rủi ro mức chuẩn đổi ra sao.
              const stdPct = capStdPct(m);
              const ladText = !lad || !ladNext ? "" : ladNext.base > lad.base + 0.005
                ? `\n   📶 ▲ Tuần sau lên bậc: vốn tính risk ${capMoney(Math.round(lad.base))} → ${capMoney(Math.round(ladNext.base))} (${pctVN(stdPct)} = ${capMoney(Math.round(ladNext.base * stdPct) / 100)})`
                : `\n   📶 Bậc vốn ${capMoney(Math.round(lad.base))} · vốn ${capMoney(Math.round(lad.equity))} · mốc kế ${capMoney(Math.round(lad.next))} (còn +${pctVN(Math.max(0, (lad.next / lad.equity - 1) * 100), 1)})`;
              return `• ${label}: tuần này ${pctVN(now.pct)}${holdText}${money} · ${ddText} · ${nextText}${rText}${sugText}${ladText}`;
            });
            const text = buildMessage(
              "💰", "CHỌN MỨC ĐI VỐN", "⭐", `Tuần ${ddmm(weekNext)} – ${ddmm(shiftDateStr(weekNext, 6))}`, undefined,
              `${lines.join("\n")}\nMở tab Phân bổ vốn để chọn — chưa chọn thì tuần sau giữ nguyên mức tuần này.`,
            );
            if (await sendTelegram(settings.telegramBotToken!, settings.telegramChatId!, text, cap.threadId)) {
              log[logKey] = true;
              logChanged = true;
              sent++;
            }
          } else {
            log[logKey] = true;
            logChanged = true;
          }
        }
      }
    }

    // Bậc vốn tự tăng: báo khi số dư chạm mốc bậc kế (lên bậc thứ 7 tới), và khi bậc thật sự
    // đổi (lên do chốt tuần / nạp, hạ do thủng mốc dưới). Mỗi mốc / mỗi lần đổi bậc báo một lần; chỉ gửi
    // 07:00–22:00 giờ VN — đổi bậc lúc 0h thứ 7 thì sáng ra mới báo.
    if (settings.telegramBotToken && settings.telegramChatId && currentHHMM >= "07:00" && currentHHMM <= "22:00") {
      const { data: ladPlanRow } = await supabase.from("app_data").select("value").eq("user_id", row.user_id).eq("key", "capitalPlan").maybeSingle();
      const ladPlan = (ladPlanRow?.value || null) as CapPlan | null;
      const ladMarkets = ladPlan && Array.isArray(ladPlan.markets) ? ladPlan.markets.filter((m) => m && m.id && capLadderOn(m) && m.ladder!.alert !== false) : [];
      if (ladPlan && ladMarkets.length) {
        const fxRates = (resourcesRow?.value?.fxRates || {}) as Record<string, number>;
        const yesterday = shiftDateStr(today, -1);
        const weekNow = shiftDateStr(today, -((todayWeekdayNum + 6) % 7));
        for (const m of ladMarkets) {
          const lad = capLadder(ladPlan, m, trades, accounts as CapAccount[], fxRates, today);
          if (!lad) continue;
          const pct = capStdPct(m);
          const one = (b: number) => capMoney(Math.round((b * pct) / 100 * 100) / 100);
          const name = m.name || "?";
          const msgs: { key: string; text: string }[] = [];
          // Đổi bậc hôm nay / hôm qua (bot nghỉ đêm thì sáng báo bù) — không lôi lịch sử cũ ra báo lại.
          for (const h of lad.history.filter((x) => x.date >= yesterday)) {
            const isUp = h.kind === "up";
            msgs.push({
              key: `ladstep_${h.date}_${m.id}_${Math.round(h.to)}`,
              text: buildMessage(
                isUp ? "📶" : "📉", isUp ? "ĐÃ LÊN BẬC VỐN" : "ĐÃ HẠ BẬC VỐN", isUp ? "🟢" : "🔴", name, undefined,
                `Vốn tính rủi ro ${capMoney(Math.round(h.from))} → ${capMoney(Math.round(h.to))} (số dư ${capMoney(Math.round(h.equity))}).\n`
                + `Từ giờ 1 lệnh ${pctVN(pct)} = ${one(h.to)} (trước ${one(h.from)}).`
                + (isUp ? capVaultHint(m, lad.equity, lad.base, pct, today) : "\nVốn thủng mốc dưới — đi nhỏ lại cho tới khi lấy lại mốc."),
              ),
            });
          }
          if (lad.pendingUp) {
            const nextUp = Math.round(lad.next * (1 + (Number(m.ladder!.stepPct) > 0 ? Number(m.ladder!.stepPct) : 20) / 100) * 100) / 100;
            msgs.push({
              // Ngày trong key = CHỦ NHẬT của tuần (không phải thứ 2): bước dọn log cuối hàm xoá key có ngày cũ hơn 3 ngày,
              // để thứ 2 thì từ thứ 6 key bị xoá ngay sau khi gửi → cứ 5 phút báo lại một lần (lỗi 18/12/2026, TK Trung).
              key: `ladhit_${shiftDateStr(weekNow, 6)}_${m.id}_${Math.round(lad.next)}`,
              text: buildMessage(
                "🎯", "CHẠM MỐC BẬC VỐN", "🟢", name, undefined,
                `Số dư ${capMoney(Math.round(lad.equity))} đã vượt mốc ${capMoney(Math.round(lad.next))} (+${pctVN(Number(m.ladder!.stepPct) || 20)} so với bậc ${capMoney(Math.round(lad.base))}).\n`
                + `Từ thứ 7 (${ddmm(shiftDateStr(capCloseDay(today), 7))}) 1 lệnh ${pctVN(pct)} = ${one(lad.next)} (đang ${one(lad.base)}) — giữ được số dư tới hết tuần là lên.\n`
                + `Mốc tiếp theo: ${capMoney(Math.round(nextUp))}.`
                + capVaultHint(m, lad.equity, lad.next, pct, today, true),
              ),
            });
          }
          for (const x of msgs) {
            if (log[x.key]) continue;
            if (await sendTelegram(settings.telegramBotToken!, settings.telegramChatId!, x.text, settings.capitalPickReminder?.threadId)) {
              log[x.key] = true;
              logChanged = true;
              sent++;
            }
          }
        }
      }
    }

    // Tổng kết 7 ngày gần nhất — gom số liệu rải rác trên web thành một nhịp tuần.
    const ws = settings.weeklySummary;
    if (ws?.enabled && (ws.weekday || "CN") === todayWeekdayCode && minutesDiff(ws.time || "19:00", currentHHMM) <= MATCH_TOLERANCE_MIN
        && !isTaskDone("weekly", ws.time || "19:00")) {
      const logKey = `weekly_${today}`;
      if (!log[logKey]) {
        const from = shiftDateStr(today, -6);
        const inRange = (d?: string) => !!d && d >= from && d <= today;
        const fxRates = (resourcesRow?.value?.fxRates || {}) as Record<string, number>;
        const currencyOf = (accName?: string) =>
          (accounts.find((a) => a.name === accName) as { currency?: string } | undefined)?.currency;

        const closed = trades.filter((t) => inRange(t.exitDate as string | undefined));
        let win = 0, loss = 0, be = 0, totalR = 0, rCount = 0, usd = 0, usdCount = 0;
        // Thiếu tỷ giá thì toUSD quy 1:1 và dòng "Lãi/lỗ quy USD" thành vô nghĩa mà không ai biết.
        const noRate = new Set<string>();
        // Tách R thắng và R lỗ cho từng tài khoản: +2R do "thắng 3R lỗ 1R" khác hẳn
        // +2R do "thắng 12R lỗ 10R", mà nhìn mỗi con số ròng thì không phân biệt được.
        type AccR = { win: number; loss: number; rWin: number; rLoss: number; rCount: number };
        const byAccount = new Map<string, AccR>();
        for (const t of closed) {
          const closingProfit = t.profit === "" || t.profit === null || t.profit === undefined ? null : Number(t.profit);
          if (closingProfit === null || Number.isNaN(closingProfit)) continue;
          // Lời/lỗ cả lệnh = các lần chốt bớt + lần đóng nốt + phí, giống hệt bên web.
          const profit = closingProfit + partialProfitOf(t) + feesOf(t);
          if (profit > 0) win++; else if (profit < 0) loss++; else be++;

          const name = (t.account as string | undefined) || "(chưa gán tài khoản)";
          const acc = byAccount.get(name) || { win: 0, loss: 0, rWin: 0, rLoss: 0, rCount: 0 };
          if (profit > 0) acc.win++; else if (profit < 0) acc.loss++;

          const risk = Number(t.riskAmount);
          if (t.riskAmount !== "" && t.riskAmount !== null && t.riskAmount !== undefined && risk && !Number.isNaN(risk)) {
            const rr = profit / risk;
            totalR += rr;
            rCount++;
            if (rr > 0) acc.rWin += rr; else acc.rLoss += rr;
            acc.rCount++;
          }
          byAccount.set(name, acc);

          const cur = currencyOf(t.account as string | undefined);
          if (fxRate(cur, fxRates) === null) noRate.add(cur || "—");
          const converted = toUSD(profit, cur, fxRates);
          if (!Number.isNaN(converted)) { usd += converted; usdCount++; }
        }
        const accountLines = [...byAccount.entries()]
          .map(([name, a]) => ({ name, ...a, rNet: a.rWin + a.rLoss }))
          .sort((a, b) => b.rNet - a.rNet)
          .map((a) => a.rCount
            ? `• ${a.name}: ${signed(a.rNet, 2)}R (thắng ${a.rWin.toFixed(2)}R | lỗ ${Math.abs(a.rLoss).toFixed(2)}R) · ${a.win} thắng / ${a.loss} thua`
            : `• ${a.name}: ${a.win} thắng / ${a.loss} thua · chưa lệnh nào ghi risk`);
        const graded = win + loss + be;
        const opened = trades.filter((t) => inRange(t.entryDate as string | undefined)).length;
        const stillOpen = trades.filter((t) => t.entryDate && !t.exitDate).length;
        const incompleteCount = trades.filter((t) => hasProfit(t) && completionPercent(t) < 100).length; // lệnh đang mở chưa thể điền đủ

        // Ba mục setup chỉ cần cho tin này nên đọc tại chỗ, khỏi tải mỗi 5 phút.
        const [{ data: missRow }, { data: skipRow }, { data: variantRow }] = await Promise.all([
          supabase.from("app_data").select("value").eq("user_id", row.user_id).eq("key", "missedSetups").maybeSingle(),
          supabase.from("app_data").select("value").eq("user_id", row.user_id).eq("key", "skippedSetups").maybeSingle(),
          supabase.from("app_data").select("value").eq("user_id", row.user_id).eq("key", "setupVariants").maybeSingle(),
        ]);
        const missCount = ((missRow?.value || []) as { missDate?: string }[]).filter((x) => inRange(x.missDate)).length;
        const skipCount = ((skipRow?.value || []) as { skipDate?: string }[]).filter((x) => inRange(x.skipDate)).length;
        const variantCount = ((variantRow?.value || []) as { variantDate?: string }[]).filter((x) => inRange(x.variantDate)).length;

        // Chuỗi kiểm tra setup: một ngày chỉ tính khi bấm đủ mọi lần nhắc hôm đó,
        // và chỉ đếm những ngày có lịch nhắc (khớp setupCheckStreak ở src/lib/helpers.js).
        const byDate = new Map<string, { total: number; done: number }>();
        for (const e of checkLog) {
          if (!e.date) continue;
          const cur = byDate.get(e.date) || { total: 0, done: 0 };
          cur.total++;
          if (e.checkedAt) cur.done++;
          byDate.set(e.date, cur);
        }
        const fullDay = (d: string) => { const x = byDate.get(d); return !!x && x.total > 0 && x.done === x.total; };
        const datesDesc = [...byDate.keys()].sort().reverse();
        let streak = 0;
        for (let i = datesDesc[0] === today && !fullDay(today) ? 1 : 0; i < datesDesc.length; i++) {
          if (!fullDay(datesDesc[i])) break;
          streak++;
        }
        const weekChecks = checkLog.filter((e) => inRange(e.date));
        const weekChecked = weekChecks.filter((e) => e.checkedAt).length;

        // Chín dòng số liệu dính liền nhau thì đọc trên điện thoại rất mệt — mắt không biết
        // dừng ở đâu. Chia theo chủ đề: kết quả → R từng tài khoản → hoạt động → kỷ luật.
        // Khối nào rỗng thì bỏ luôn cả vạch ngăn, không thì có tuần hiện ra hai vạch dính nhau.
        const blocks: string[][] = [
          [
            `Lệnh đóng: ${graded}${graded ? ` (${win} thắng / ${loss} thua${be ? ` / ${be} hòa` : ""}) · ${Math.round((win / graded) * 100)}% thắng` : ""}`,
            rCount ? `Tổng R: ${signed(totalR, 2)}R (${rCount} lệnh có risk)` : "Tổng R: — (chưa lệnh nào điền risk)",
          ],
          [
            ...(accountLines.length ? ["R từng tài khoản:", ...accountLines] : []),
            usdCount ? `Lãi/lỗ quy USD: ${signed(usd, 2)}${noRate.size ? " ⚠ chưa đáng tin" : ""}` : "",
            noRate.size ? `⚠ ${[...noRate].join(", ")} chưa có tỷ giá — đang cộng thẳng như USD. Điền ở tab Tài khoản.` : "",
          ],
          [
            `Lệnh mới mở: ${opened} · đang mở: ${stillOpen}`,
            `Setup: ${missCount} miss · ${skipCount} skip · ${variantCount} biến thể`,
          ],
          [
            weekChecks.length
              ? `Kiểm tra setup: ${weekChecked}/${weekChecks.length} (${Math.round((weekChecked / weekChecks.length) * 100)}%) · chuỗi ${streak} ngày`
              : "",
            incompleteCount ? `Còn ${incompleteCount} lệnh đã đóng chưa điền xong` : "Mọi lệnh đã đóng đều điền đủ 100% 🎯",
          ],
        ];
        const body = blocks
          .map((b) => b.filter(Boolean).join("\n"))
          .filter(Boolean)
          .join("\n----\n");

        const text = buildMessage("📊", "TỔNG KẾT TUẦN", "⭐", `${ddmm(from)} – ${ddmm(today)}`, undefined, body);
        if (await sendTelegram(settings.telegramBotToken!, settings.telegramChatId!, text, ws.threadId)) {
          log[logKey] = true;
          logChanged = true;
          sent++;
        }
      }
    }

    // Tin buổi sáng (mặc định 8:45 thứ 2–6) — xem _shared/brief.ts
    const mb = briefCfg(settings.morningBrief);
    if (mb.enabled && mb.days.includes(todayWeekdayCode) && minutesDiff(mb.time, currentHHMM) <= MATCH_TOLERANCE_MIN) {
      const logKey = `brief_${today}`;
      if (!log[logKey]) {
        try {
          const body = await morningBrief(supabase, row.user_id, settings, trades, resourcesRow?.value, now.getTime(), today, mb.days);
          const text = buildMessage("☀️", "TIN SÁNG", "📌", `${WEEKDAY_FULL[todayWeekdayCode] || todayWeekdayCode} ${ddmm(today)}`, undefined, body);
          if (await sendTelegram(settings.telegramBotToken!, settings.telegramChatId!, text, mb.threadId)) {
            log[logKey] = true;
            logChanged = true;
            sent++;
          }
        } catch (e) {
          console.error("morning brief failed", e);
        }
      }
    }

    // Sao lưu tuần ra Telegram (mặc định Chủ nhật 21:00) — xem _shared/backup.ts. Gửi hỏng thì các lượt sau thử lại
    // trong 60 phút; lần hỏng đầu báo một tin chữ để biết tuần này chưa có file.
    const bk = backupCfg(settings.weeklyBackup);
    const sinceBackupTime = hhmmToMin(currentHHMM) - hhmmToMin(bk.time);
    if (bk.enabled && bk.weekday === todayWeekdayCode && sinceBackupTime >= -MATCH_TOLERANCE_MIN && sinceBackupTime <= 60) {
      const logKey = `backup_${today}`;
      if (!log[logKey]) {
        try {
          const [{ data: mainRows, error: e1 }, { data: histRows, error: e2 }] = await Promise.all([
            supabase.from("app_data").select("key, value").eq("user_id", row.user_id).in("key", BACKUP_KEYS),
            supabase.from("app_data").select("key, value").eq("user_id", row.user_id).like("key", `${SL_HIST_PREFIX}%`),
          ]);
          if (e1 || e2) throw new Error((e1 || e2)!.message);
          const b = buildBackup([...(mainRows || []), ...(histRows || [])] as { key: string; value: unknown }[], now.toISOString());
          const warn = async (why: string) => {
            if (log[`backupFail_${today}`]) return;
            const text = buildMessage("💾", "SAO LƯU TUẦN", "⚠️", "Chưa gửi được file sao lưu", undefined, why);
            if (await sendTelegram(settings.telegramBotToken!, settings.telegramChatId!, text, bk.threadId)) {
              log[`backupFail_${today}`] = true;
              logChanged = true;
            }
          };
          if (b.tooBig) {
            await warn("File lớn hơn mức Telegram nhận (45 MB) dù đã bỏ ảnh nhúng. Xuất tay ở web → Cài đặt → Xuất JSON.");
            log[logKey] = true;
            logChanged = true;
          } else {
            const r = await sendBackupFile(settings.telegramBotToken!, settings.telegramChatId!, bk.threadId,
              `nhat-ky-sao-luu-${today}.json`, b.json, backupCaption(b, ddmm(today)));
            if (r.ok) {
              log[logKey] = true;
              logChanged = true;
              sent++;
            } else {
              console.error("weekly backup send failed", r.description);
              await warn(`Telegram báo: ${r.description || "không rõ"}. Bot sẽ thử lại trong 1 giờ; không được thì xuất tay ở web → Cài đặt → Xuất JSON.`);
            }
          }
        } catch (e) {
          console.error("weekly backup failed", e);
        }
      }
    }

    // Symbol theo dõi — mỗi nhóm một tin dạng bảng: mỗi symbol một dòng [mã] [Theo dõi] [Ngừng].
    // Vẫn bấm được cho từng symbol độc lập, mà không thành một chuỗi tin dài mỗi khung giờ.
    if (settings.symbolWatchEnabled && watches.length) {
      let watchMessages = 0;
      for (const w of watches) {
        if (!w.id || !w.enabled) continue;

        const activeDays = Array.isArray(w.activeDays) ? w.activeDays : null;
        if (activeDays && !activeDays.includes(todayWeekdayCode)) continue;
        const auto = !!tfHours(w.timeframe);
        let live = watchSymbols(w).filter((x) => !x.done);
        let matchedHour = "";
        if (auto) {
          // Nhóm theo khung nến: chỉ những mã mà nến khung vừa đóng (theo phiên của mã) tới mốc này.
          live = live.filter((x) => {
            const hrs = tradeAutoHours({ symbol: x.name, timeframe: w.timeframe }, settings, today) || [];
            const hit = hrs.find((h) => minutesDiff(h, currentHHMM) <= MATCH_TOLERANCE_MIN && !isSkipped(w, h));
            if (hit && !matchedHour) matchedHour = hit;
            return !!hit;
          });
        } else {
          matchedHour = hoursDueNow(w)[0];
        }
        if (!matchedHour) continue;
        if (isTaskDone(`w_${w.id}`, matchedHour)) continue;

        const groupName = (w.label || "").trim();
        if (!live.length) continue;
        if (watchMessages >= MAX_WATCH_MESSAGES_PER_RUN) break;
        const logKey = `watch_${today}_${w.id}_${matchedHour}_all`;
        if (log[logKey]) continue;

        const shown = live.slice(0, MAX_TABLE_ROWS);
        const more = live.length > shown.length ? `\n…và ${live.length - shown.length} mã nữa — xem trên web.` : "";
        const body = [shown.map((x) => x.name).join(" · ") + more, w.note || ""].filter(Boolean).join("\n");
        const when = !auto ? "" : slotHours(settings) ? ` · mốc ${matchedHour} · nến ${w.timeframe} đã đóng`
          : matchedHour === ((settings.autoQuiet || DEFAULT_AUTO_QUIET).to || DEFAULT_AUTO_QUIET.to) ? ` · nến ${w.timeframe} đóng trong đêm` : ` · nến ${w.timeframe} đóng ${matchedHour}`;
        const text = buildMessage("👀", "SYMBOL THEO DÕI", "⭐", `${live.length} mã${when}`, groupName || undefined, body);
        const ok = await sendTelegram(settings.telegramBotToken!, settings.telegramChatId!, text, settings.symbolWatchThreadId, {
          inline_keyboard: shown.map((sym) => [
            noopButton(sym.name),
            { text: "👀 Theo dõi", callback_data: `w|${w.id}|${sym.id}|keep` },
            { text: "🛑 Ngừng", callback_data: `w|${w.id}|${sym.id}|stop` },
          ]),
        });

        if (ok) {
          log[logKey] = true;
          logChanged = true;
          watchMessages++;
          sent++;
        }
      }
    }

    if (mutedChanged) {
      await patchRow(supabase, row.user_id, "slMutedTrades", (cur) => (cur || []).filter((m: { tradeId?: string }) => !doneMuted.has(m.tradeId)));
    }

    if (newChecks.length) {
      const checkCutoff = vnNowParts(new Date(now.getTime() - CHECK_LOG_RETENTION_DAYS * 24 * 60 * 60000)).date;
      await patchRow(supabase, row.user_id, "setupCheckLog", (cur) => {
        const list = (cur || []) as typeof checkLog;
        const had = (n: typeof checkLog[number]) => list.some((e) => e.accountId === n.accountId && e.date === n.date && e.hour === n.hour);
        return [...list, ...newChecks.filter((n) => !had(n))].filter((e) => (e.date || "") >= checkCutoff);
      });
    }

    if (logChanged) {
      const cutoffDate = new Date(now.getTime() - LOG_RETENTION_DAYS * 24 * 60 * 60000);
      const cutoffStr = vnNowParts(cutoffDate).date;
      for (const k of Object.keys(log)) {
        const d = k.split("_")[1];
        if (d && d < cutoffStr) delete log[k];
      }
      await supabase
        .from("app_data")
        .upsert(
          { user_id: row.user_id, key: "slReminderLog", value: log, updated_at: new Date().toISOString() },
          { onConflict: "user_id,key" }
        );
    }
    if (FEED.items.length) await notifyFlush(supabase, row.user_id, "sl-reminder", FEED.items.splice(0));
  }

  return new Response(
    JSON.stringify({ ok: true, sent, vnTime: currentHHMM, vnDate: today, vnWeekday: todayWeekdayCode }),
    { headers: { "content-type": "application/json" } }
  );
});
