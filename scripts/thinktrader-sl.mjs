#!/usr/bin/env node
// Nhắc dời SL cho lệnh ThinkTrader theo đúng luật EA KeoSLDuoiNen v2.96 (khung D1) — bot CHỈ NHẮC qua Telegram,
// bạn tự dời trên ThinkTrader. (Máy chủ MCP của ThinkTrader chặn kết nối không qua nền tảng AI, và Claude không
// sửa lệnh, nên không tự dời.)
//
// Hai tác vụ định kỳ của Claude:
//   - "thinktrader-sang" 10:30 T3–T7: chép lệnh đã đóng vào nhật ký + "run --no-tg" với sl-input rỗng (chỉ làm mới bảng web).
//   - "thinktrader-nhat-ky" tối T2–T6, cron 20:00–23:30 mỗi 30 phút: "phase" trước — chỉ làm khi đã tới 9:00 New York
//     (30 phút trước giờ mở cửa: 20:00 VN mùa hè, 21:00 VN mùa đông, tự theo giờ mùa Mỹ), rồi ghi nhật ký + 2 bước sau:
//   node scripts/thinktrader-sl.mjs need <input.json>
//       → in JSON {"bars":[mã cần nến D1], "prices":[mã cần giá]} (mã theo ô symbol của ThinkTrader, vd ROPERTECH)
//   node scripts/thinktrader-sl.mjs run <input.json> <sl-input.json> [--dry] [--test]
//       sl-input.json = {"bars": {"ROPERTECH": ["2026-12-03 21:00|O|H|L|C|V", ...]}, "prices": {"ROPERTECH": {"bid":..,"ask":..}}}
//       → tính SL mới từng lệnh, gửi MỘT tin Telegram (qua alert-relay, có nút ✅ Đã thấy + nhắc lại) cho các lệnh
//         cần dời; --dry chỉ in, --test gửi kèm chữ THỬ.
//       → đồng thời gửi CẢ BẢNG (mọi lệnh đang mở: SL đang có, cần dời / giữ / chờ…) lên mt5-journal ("event":"ttsl")
//         → app_data "thinktraderSl" → trang "SL hiện tại" trên web, mục ThinkMarkets. Chạy mỗi lượt (kể cả khi không có
//         nến mới: dùng nến + giá lưu ở sl-state.json, SL lấy mới từ input.json) để bảng theo kịp lúc bạn dời tay.
// input.json = file của thinktrader-journal.mjs (danh sách lệnh đang mở).
//
// Luật (giống EA, mặc định của EA):
//  - Nến D1 của ThinkTrader ghi giờ ĐÓNG theo UTC ("2026-12-03 21:00" = phiên 03/12, đóng 21:00 UTC = 04:00 VN);
//    nến có giờ ghi > bây giờ là nến đang chạy, bỏ.
//  - Bỏ qua 1 nến đóng đầu tiên kể từ lúc vào lệnh (nến chứa điểm vào).
//  - Đếm nến như Inside Bar Tracker V10: nến con không tính cho tới khi đủ combo 3 nến con (cả combo được tính) hoặc
//    có nến phá nến mẹ gốc (chỉ nến phá được tính); nến mẹ lồng nhau.
//  - Chưa BE: đáy thấp nhất (Buy) / đỉnh cao nhất (Sell) của 2 nến được tính gần nhất; đã BE (SL qua giá vào): 3 nến.
//  - Đệm = 2 × spread bình thường (trung vị các lần đo trong giờ chợ, lưu ở sl-state.json).
//  - Chưa BE mà mức 2 nến vượt giá vào: lấy luôn mức 3 nến nếu tốt hơn hoà vốn + phí, không thì về hoà vốn + phí
//    (hoà vốn = giá vào + 1 spread + phí qua đêm chia số CP). Mức 3 nến mà giá đã vượt thì về hoà vốn.
//  - Không bao giờ nới SL. Giá đã vượt mức mới thì báo "chưa dời được", chờ.
//  - Mỗi lệnh nhắc một lần cho mỗi nến mới (đổi mức thì nhắc lại).
//
// Chống quên SL: lệnh đang mở mà KHÔNG có SL → tin "🚨 LỆNH KHÔNG CÓ SL" riêng (có nút ✅ Đã thấy, nhắc lại tới khi
// bấm), gửi cả ở lượt sáng --no-tg vì đây là việc gấp. Mỗi lệnh báo 1 lần, còn thiếu SL thì 6 tiếng sau báo lại.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_DIR = join(homedir(), ".thinktrader-journal");
const STATE_FILE = join(STATE_DIR, "sl-state.json");
const TF = "D1";
const BARS_BEFORE_BE = 2, BARS_AFTER_BE = 3, SKIP_BARS = 1, COMBO_BARS = 3;
const SPREAD_MULT = 2, BE_PAD_SPREAD = 1;
const HOUR = 3600 * 1000;

const [cmd, inFile, slFile] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const DRY = process.argv.includes("--dry");
const TEST = process.argv.includes("--test");
const NOW = Number(process.env.TT_NOW) || Date.now(); // TT_NOW (ms) chỉ để thử

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const loadJson = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const state = loadJson(STATE_FILE, {});
state.spreads ||= {};
state.sent ||= {};
const saveState = () => { mkdirSync(STATE_DIR, { recursive: true }); writeFileSync(STATE_FILE, JSON.stringify(state, null, 1)); };

// ───────────── Giờ New York (tự theo giờ mùa hè / mùa đông của Mỹ) ─────────────
const NY_FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", hourCycle: "h23", weekday: "short",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function nyParts(t) {
  const o = {};
  for (const x of NY_FMT.formatToParts(new Date(t))) o[x.type] = x.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, dow: DOW.indexOf(o.weekday) };
}
// Giờ UTC (ms) của giờ treo tường New York y-m-d h:mi
function nyToUtc(y, m, d, h, mi) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const p = nyParts(guess);
  return guess - (Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - guess);
}
// Giờ chợ Mỹ chính (9:35–15:55 New York, T2–T6) — chỉ đo spread lúc này, ngoài giờ spread giãn không đúng
function marketOpen(t) {
  const p = nyParts(t);
  const m = p.h * 60 + p.mi;
  return p.dow >= 1 && p.dow <= 5 && m >= 9 * 60 + 35 && m < 15 * 60 + 55;
}
// Nến D1 mới nhất đã đóng tính tới lúc này: nến đóng 16:00 New York (= nhãn 21:00 UTC mùa đông, 20:00 UTC mùa hè)
function lastCloseLabel(t) {
  const p = nyParts(t);
  for (let i = 0; i < 10; i++) {
    const day = new Date(Date.UTC(p.y, p.m - 1, p.d - i));
    const c = nyToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), 16, 0);
    if (c <= t && ![0, 6].includes(nyParts(c).dow)) return c;
  }
  return t;
}

// phase: tác vụ buổi tối hỏi trước có làm không — tính SL + nhắc từ 30 phút trước giờ mở cửa (9:00 New York = 20:00 VN
// mùa hè / 21:00 VN mùa đông) tới lúc đóng cửa, T2–T6. Sớm hơn thì "skip": dừng luôn, khỏi gọi ThinkTrader.
if (cmd === "phase") {
  const p = nyParts(NOW);
  const m = p.h * 60 + p.mi;
  const open = nyToUtc(p.y, p.m, p.d, 9, 30);
  const vn = (t) => { const d = new Date(t + 7 * HOUR); return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
  const full = p.dow >= 1 && p.dow <= 5 && m >= 9 * 60 && m < 16 * 60;
  console.log(JSON.stringify({ mode: full ? "full" : "skip", marketOpenVN: vn(open), remindVN: vn(open - 30 * 60 * 1000) }));
  process.exit(0);
}

const NO_TG = process.argv.includes("--no-tg"); // lượt sáng: chỉ làm mới bảng web, không nhắn Telegram
const input = loadJson(inFile, null);
if (!input || !["need", "run"].includes(cmd)) {
  console.error("Cách dùng: thinktrader-sl.mjs phase | need <input.json> | run <input.json> <sl-input.json> [--dry] [--test] [--no-tg]");
  process.exit(2);
}
const positions = (input.open || []).filter((p) => num(p.openTime) > 0 && p.symbol);
const ticketOf = (p) => String(Math.round(num(p.openTime)));
const isBuy = (p) => String(p.positionSide || p.side || "").toLowerCase() !== "sell";

if (cmd === "need") {
  const syms = [...new Set(positions.map((p) => p.symbol))];
  const last = lastCloseLabel(NOW);
  // Cần nến khi có lệnh chưa xử lý nến đóng mới nhất
  const bars = syms.filter((s) => positions.some((p) => p.symbol === s && (state.sent[ticketOf(p)]?.done || 0) < last));
  const prices = marketOpen(NOW) ? syms : bars; // giờ chợ: đo spread mọi mã; ngoài giờ: chỉ mã đang tính SL
  console.log(JSON.stringify({ bars, prices }));
  process.exit(0);
}

// ───────────── run ─────────────
const sl = loadJson(slFile, { bars: {}, prices: {} });
const prices = sl.prices || {};
const barsBy = sl.bars || {};

// Ghi mẫu spread trong giờ chợ
for (const [sym, p] of Object.entries(prices)) {
  const spread = num(p.spread) || (num(p.ask) - num(p.bid));
  if (marketOpen(NOW) && spread > 0) {
    const arr = (state.spreads[sym] ||= []);
    arr.push({ t: NOW, s: Math.round(spread * 10000) / 10000 });
    state.spreads[sym] = arr.slice(-40);
  }
}
function normalSpread(sym) {
  const arr = (state.spreads[sym] || []).map((x) => x.s).filter((x) => x > 0).sort((a, b) => a - b);
  if (arr.length) return { v: arr[Math.floor(arr.length / 2)], est: false };
  const p = prices[sym];
  const s = p ? num(p.spread) || (num(p.ask) - num(p.bid)) : 0;
  return { v: s > 0 ? s : 0, est: true };
}

function parseBars(list) {
  return (list || []).map((row) => {
    const [dt, o, h, l, c] = String(row).split("|");
    const end = Date.parse(dt.trim().replace(" ", "T") + ":00Z");
    return { end, open: num(o), high: num(h), low: num(l), close: num(c) };
  }).filter((b) => Number.isFinite(b.end) && b.high > 0 && b.end <= NOW).sort((a, b) => a.end - b.end);
}

// Đếm nến giống hệt Advanced Inside Bar Tracker V10 / CountedCandles của EA
function countedCandles(c) {
  const fHigh = [], fLow = [], fIdx = [], fStart = [];
  let ch = [], lv = 0;
  const counted = [];
  const push = (high, low, idx, start) => { fHigh[lv] = high; fLow[lv] = low; fIdx[lv] = idx; fStart[lv] = start; lv++; };
  for (let i = 0; i < c.length; i++) {
    const inside = i > 0 && c[i].high <= c[i - 1].high && c[i].low >= c[i - 1].low;
    let ended = false;
    if (lv === 0) {
      if (inside) { push(c[i - 1].high, c[i - 1].low, i - 1, 0); ch = [i]; }
      else counted.push(i);
    } else {
      let broken = -1;
      for (let k = 0; k < lv; k++) if (c[i].high > fHigh[k] || c[i].low < fLow[k]) { broken = k; break; }
      if (broken === 0) { counted.push(i); ended = true; }
      else {
        if (broken > 0) {
          const mother = fIdx[broken];
          ch = ch.slice(0, fStart[broken]);
          lv = broken;
          ch.push(mother, i);
        } else if (inside) {
          const prev = ch.pop();
          push(c[i - 1].high, c[i - 1].low, prev, ch.length);
          ch.push(i);
        } else ch.push(i);
        const top = fStart[lv - 1];
        if (ch.length - top >= COMBO_BARS) {
          for (let j = top; j < ch.length; j++) counted.push(ch[j]);
          ended = true;
        }
      }
    }
    if (ended) { lv = 0; ch = []; }
  }
  return counted;
}

const TICK = 0.01;
const floorT = (x) => Math.round(Math.floor(x / TICK + 1e-7) * TICK * 100) / 100;
const ceilT = (x) => Math.round(Math.ceil(x / TICK - 1e-7) * TICK * 100) / 100;
const f2 = (x) => Number(x).toFixed(2);

// Nến + giá lần trước: lượt không xin nến mới (nến đóng mới nhất đã xử lý) vẫn tính lại được bảng cho web
// với SL hiện tại (bạn vừa dời tay thì bảng đổi sang "đã dời").
state.bars ||= {};
state.prices ||= {};
for (const [sym, list] of Object.entries(barsBy)) if (Array.isArray(list) && list.length) state.bars[sym] = list.slice(-60);
for (const [sym, p] of Object.entries(prices)) if (num(p.bid) > 0) state.prices[sym] = { bid: num(p.bid), ask: num(p.ask), t: NOW };

const lines = [];
const notes = [];
// ⏰ Nhắc lại khi CHƯA DỜI: SL thật đọc từ ThinkTrader mỗi lượt (30 phút). Đã nhắc mà ~1 tiếng sau SL vẫn chưa đổi →
// nhắc lần 2; từ 23:00 VN vẫn chưa dời → nhắc lần cuối. Dời rồi (SL thật ≥ mức mới) thì im. Nến mới = đếm lại từ đầu.
const NAG_AFTER = 55 * 60 * 1000, NAG_LAST_GAP = 25 * 60 * 1000;
const vnHour = new Date(NOW + 7 * HOUR).getUTCHours();
const hm = (sec) => new Date(sec * 1000 + 7 * HOUR).toISOString().slice(11, 16);
const late = [];
const prevSent = JSON.parse(JSON.stringify(state.sent)); // --no-tg: hoàn lại dấu "đã nhắc" của dòng không gửi
const remindKeys = {};
const rows = []; // bảng cho web (mục ThinkMarkets ở trang SL hiện tại)
const label = (p) => `${p.ticker || p.symbol} ${isBuy(p) ? "🟢 Buy" : "🔴 Sell"}`;
for (const p of positions) {
  const t = ticketOf(p);
  const buy = isBuy(p);
  const open = num(p.price), cur = num(p.stopLoss), units = num(p.units);
  const fresh = !!barsBy[p.symbol];
  const c = parseBars(state.bars[p.symbol]);
  const pr = prices[p.symbol] || state.prices[p.symbol];
  const bid = pr ? num(pr.bid) : 0, ask = pr ? num(pr.ask) : 0;
  const row = {
    ticket: t, ticker: p.ticker || p.symbol, symbol: p.symbol, side: buy ? "buy" : "sell", units, open, sl: cur,
    price: buy ? bid : ask, openTime: Math.round(num(p.openTime) / 1000), be: cur > 0 && (buy ? cur >= open : cur <= open),
    st: "nobars", newSl: 0, n: 0, extreme: 0, note: "", bar: 0,
  };
  rows.push(row);
  if (!c.length) { row.note = "chưa có nến"; if (fresh) notes.push(`${p.symbol}: không có nến`); continue; }
  const lastBar = c[c.length - 1].end;
  row.bar = Math.round(lastBar / 1000);
  const doneAt = Math.max(lastBar, lastCloseLabel(NOW)); // ngày lễ không có nến mới: khỏi xin nến lại mỗi lượt
  const done = () => { if (fresh) state.sent[t] = { ...(state.sent[t] || {}), done: doneAt }; };
  const closedSince = c.filter((b) => b.end > num(p.openTime)).length;
  if (closedSince <= SKIP_BARS) {
    row.st = "skip"; row.note = "mới vào, bỏ qua nến đầu";
    if (fresh) notes.push(`${label(p)}: mới vào, bỏ qua nến đầu`); done(); continue;
  }

  const be = row.be;
  let n = be ? BARS_AFTER_BE : BARS_BEFORE_BE;
  const counted = countedCandles(c);
  if (counted.length < n) { row.st = "few"; row.note = "chưa đủ nến được tính"; if (fresh) notes.push(`${label(p)}: chưa đủ nến được tính`); done(); continue; }
  const ext = (k) => counted.slice(-k).reduce((m, i) => (buy ? Math.min(m, c[i].low) : Math.max(m, c[i].high)), buy ? Infinity : -Infinity);
  const sp = normalSpread(p.symbol);
  const pad = SPREAD_MULT * sp.v;
  const lvl = (x) => (buy ? floorT(x - pad) : ceilT(x + pad));
  let extreme = ext(n);
  let newSL = lvl(extreme);
  let kind = be ? "đã BE" : "chưa BE";
  let beSL = null, jumped = false, toBE = false;
  if (!be && (buy ? newSL > open : newSL < open)) {
    const fees = num(p.interest) + num(p.commission) * 2; // tiền, âm là chi phí
    let dist = BE_PAD_SPREAD * sp.v + (fees < 0 && units > 0 ? -fees / units : 0);
    beSL = buy ? ceilT(open + dist) : floorT(open - dist);
    newSL = beSL; toBE = true; kind = "về hoà vốn + phí";
    if (counted.length >= BARS_AFTER_BE) {
      const e3 = ext(BARS_AFTER_BE), j = lvl(e3);
      if (buy ? j > beSL : j < beSL) { newSL = j; extreme = e3; n = BARS_AFTER_BE; jumped = true; toBE = false; kind = "qua giá vào, tính như đã BE"; }
    }
  }
  const better = cur <= 0 || (buy ? newSL >= cur + TICK / 2 : newSL <= cur - TICK / 2);
  Object.assign(row, { newSl: newSL, n, extreme: toBE ? 0 : extreme });
  if (!better) {
    row.st = "keep";
    row.note = state.sent[t]?.key?.startsWith(`${lastBar}|`) ? "đã dời theo nhắc" : `mức ${n} nến chưa tốt hơn SL đang có`;
    if (fresh) notes.push(`${label(p)}: giữ SL ${f2(cur)} (mức ${n} nến ${f2(newSL)} chưa tốt hơn)`);
    done(); continue;
  }
  let beyond = pr ? (buy ? newSL >= bid : newSL <= ask) : false;
  if (beyond && jumped && (buy ? beSL < bid : beSL > ask)) {
    newSL = beSL; jumped = false; toBE = true; beyond = false; kind = "về hoà vốn + phí (mức 3 nến giá đã vượt)";
    Object.assign(row, { newSl: newSL, extreme: 0 });
  }
  // Có cờ "vượt" trong khoá: lượt trước giá vượt (đã báo ⏳), giá quay lại thì nhắc dời thật
  const key = `${lastBar}|${newSL}|${beyond ? 1 : 0}`;
  const what = toBE ? `${kind}` : `${buy ? "đáy thấp nhất" : "đỉnh cao nhất"} ${n} nến ${TF} ${f2(extreme)}, ${kind}`;
  const est = sp.est ? " · spread tạm" : "";
  row.st = beyond ? "wait" : "move";
  row.note = beyond ? `giá ${f2(buy ? bid : ask)} đã vượt mức mới — chờ` : `${what} · đệm ${SPREAD_MULT}×spread ${f2(pad)}${est}`;
  if (beyond) {
    if (state.sent[t]?.key !== key) lines.push(`⏳ ${label(p)}: mức mới ${f2(newSL)} nhưng giá ${f2(buy ? bid : ask)} đã vượt — chưa dời được, giữ ${f2(cur)}`);
  } else if (state.sent[t]?.key !== key) {
    lines.push(`${label(p)}: SL ${cur > 0 ? f2(cur) : "—"} → ${f2(newSL)}\n   (${what} · đệm ${SPREAD_MULT}×spread ${f2(pad)}${est})`);
  } else {
    notes.push(`${label(p)}: đã nhắc ${f2(newSL)} lúc ${hm(num(state.sent[t]?.at))} — SL vẫn ${cur > 0 ? f2(cur) : "—"}`);
    const s0 = state.sent[t] || {};
    const since = NOW - num(s0.at) * 1000, nag = num(s0.nag);
    const due = nag === 0 ? since >= NAG_AFTER : nag === 1 && vnHour >= 23 && NOW - num(s0.nagAt) >= NAG_LAST_GAP;
    if (due && !NO_TG) {
      late.push({ t, prev: { ...s0 }, text: `${label(p)}: SL vẫn ${cur > 0 ? f2(cur) : "—"}, cần ${f2(newSL)} (nhắc lúc ${hm(num(s0.at))}${nag === 1 ? ", lần cuối tối nay" : ""})` });
      state.sent[t] = { ...s0, nag: nag + 1, nagAt: NOW };
    }
  }
  if (state.sent[t]?.key !== key) { remindKeys[t] = key; state.sent[t] = { ...(state.sent[t] || {}), key, at: Math.round(NOW / 1000), nag: 0, nagAt: 0 }; }
  row.remindedAt = state.sent[t]?.at || 0;
  done();
}

// Dọn trạng thái lệnh đã đóng, nến / giá của mã không còn lệnh
const live = new Set(positions.map(ticketOf));
for (const k of Object.keys(state.sent)) if (!live.has(k)) delete state.sent[k];
const liveSyms = new Set(positions.map((p) => p.symbol));
for (const s of Object.keys(state.bars)) if (!liveSyms.has(s)) delete state.bars[s];

const ROOT_KEY = () => readFileSync(join(ROOT, ".alert-relay-key"), "utf8").trim();
const fnUrl = (name) => `https://${readFileSync(join(ROOT, "supabase/.temp/project-ref"), "utf8").trim()}.supabase.co/functions/v1/${name}?key=${encodeURIComponent(ROOT_KEY())}`;

// ───────────── 🚨 Lệnh không có SL ─────────────
state.nosl ||= {};
const NOSL_AGAIN = 6 * HOUR;
const nosl = positions.filter((p) => !(num(p.stopLoss) > 0));
const noslLines = [];
for (const p of nosl) {
  const t = ticketOf(p);
  const last = num(state.nosl[t]);
  const row = rows.find((r) => r.ticket === t);
  if (row) row.nosl = true;
  if (last && NOW - last < NOSL_AGAIN) { notes.push(`${label(p)}: vẫn chưa có SL (đã báo)`); continue; }
  const units = num(p.units), open = num(p.price);
  const age = Math.max(0, Math.round((NOW - num(p.openTime)) / 60000));
  noslLines.push(`${label(p)} · ${units} CP @ ${f2(open)} — vào ${age >= 60 ? `${Math.round(age / 60)} giờ` : `${age} phút`} trước${last ? " (nhắc lại)" : ""}`);
  state.nosl[t] = NOW;
}
for (const k of Object.keys(state.nosl)) if (!nosl.some((p) => ticketOf(p) === k)) delete state.nosl[k];
if (noslLines.length) {
  const text = [`${TEST ? "🧪 THỬ · " : ""}🚨 LỆNH KHÔNG CÓ SL · ThinkTrader`, ...noslLines, "→ Đặt SL ngay trên ThinkTrader (1R theo bậc vốn)"].join("\n");
  if (DRY) console.log(text);
  else {
    const res = await fetch(fnUrl("alert-relay"), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, repeat: !TEST, from: "bot", chan: "sl" }),
    }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
    const body = await res.text().catch(() => "");
    const ok = res.ok && !/"muted":\s*true/.test(body);
    console.log(ok ? `🚨 Đã báo ${noslLines.length} lệnh không có SL` : `LỖI báo lệnh không SL ${res.status} ${body.slice(0, 200)}`);
    if (!ok) { process.exitCode = 1; for (const p of nosl) delete state.nosl[ticketOf(p)]; }
  }
}

if (lines.length && NO_TG) {
  console.log(`Có ${lines.length} dòng nhắc — lượt này không nhắn (để lượt tối trước giờ mở cửa)`);
  for (const t of Object.keys(remindKeys)) { if (prevSent[t]) state.sent[t] = prevSent[t]; else delete state.sent[t]; }
} else if (lines.length) {
  const text = [`${TEST ? "🧪 THỬ · " : ""}📐 DỜI SL TAY · ThinkTrader ${TF}`, ...lines, "→ Dời trên ThinkTrader trước giờ mở cửa"].join("\n");
  if (DRY) console.log(text);
  else {
    const res = await fetch(fnUrl("alert-relay"), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, repeat: !TEST, from: "bot", chan: "sl" }),
    });
    const body = await res.text().catch(() => "");
    const muted = res.ok && /"muted":\s*true/.test(body);
    console.log(muted ? "LỖI tin bị relay tắt tiếng (máy chủ alert-relay chưa deploy bản nhận from=bot)" : res.ok ? `Đã gửi tin nhắc ${lines.length} lệnh` : `LỖI gửi Telegram ${res.status} ${body.slice(0, 200)}`);
    if (muted) process.exitCode = 1;
    if (!res.ok) process.exitCode = 1;
  }
} else console.log("Không có lệnh cần dời SL");
if (late.length) {
  const text = [`${TEST ? "🧪 THỬ · " : ""}⏰ CHƯA DỜI SL · ThinkTrader`, ...late.map((x) => x.text), "→ Dời trên ThinkTrader (máy đọc SL thật mỗi 30 phút, dời xong là thôi nhắc)"].join("\n");
  if (DRY) console.log(text);
  else {
    const res = await fetch(fnUrl("alert-relay"), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, repeat: !TEST, from: "bot", chan: "sl" }),
    }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
    const body = await res.text().catch(() => "");
    const ok = res.ok && !/"muted":\s*true/.test(body);
    console.log(ok ? `⏰ Đã nhắc lại ${late.length} lệnh chưa dời SL` : `LỖI nhắc chưa dời ${res.status} ${body.slice(0, 200)}`);
    if (!ok) { process.exitCode = 1; for (const x of late) state.sent[x.t] = x.prev; }
  }
}
for (const n of notes) console.log("  · " + n);

// Bảng SL lên web (trang "SL hiện tại", mục ThinkMarkets) — mỗi lượt ghi đè cả bảng, lệnh đã đóng tự rơi khỏi bảng
const login = String(input.accountId || "").replace(/\D/g, "");
const snap = { event: "ttsl", login, accountName: "ThinkTrader", tf: TF, at: Math.round(NOW / 1000), rows };
if (DRY) console.log("Bảng web (thử khô): " + JSON.stringify(snap));
else if (login) {
  try {
    const res = await fetch(fnUrl("mt5-journal"), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(TEST ? { ...snap, test: true } : snap),
    });
    const j = await res.json().catch(() => ({}));
    console.log(j.ok ? `Bảng SL web: ${rows.length} lệnh${j.test ? " (thử, không ghi)" : ""}` : `LỖI bảng SL web ${res.status} ${j.error || ""}`);
    if (!j.ok) process.exitCode = 1;
  } catch (e) {
    console.log(`LỖI bảng SL web: ${e.message}`);
    process.exitCode = 1;
  }
}
if (!DRY) saveState();
