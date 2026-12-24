// Nhắc dời SL tay cho cổ phiếu Việt Nam (DNSE) — giống ThinkTrader: bot CHỈ NHẮC, bạn tự sửa lệnh điều kiện trên EntradeX.
//
// Lệnh đang mở = lệnh trong nhật ký thuộc tài khoản tiền VND, chưa có ngày thoát. Giá vào + SL hiện tại bạn ghi trên web
// (trang SL hiện tại → mục Cổ phiếu VN), lưu ở app_data "vnSlPos" = { <id lệnh>: { entry, sl0, sl, log } } — giá theo
// nghìn đồng như bảng điện (13.45 = 13.450đ). sl0 = SL ban đầu (tính rủi ro % giá / % tài khoản), sl = SL hiện tại,
// log = các lần dời [{ d, from, to }]. Bấm "Đã dời" trên web thì SL hiện tại đổi thành mức được nhắc + ghi log.
// Nến D1 lấy ở dchart-api.vndirect.com.vn (công khai, không cần khoá). Mỗi ngày giao dịch chạy 1 lần sau giờ đóng cửa
// (dự phòng 21:20 VN — tin chính do máy Mac gửi 20:00, trong lượt tick mỗi phút của alert-relay), ghi bảng vào app_data "vnSl" cho web, tin Telegram gửi qua
// chính alert-relay (có nút ✅ Đã thấy + nhắc lại).
//
// Luật = luật EA khung D1 (như scripts/thinktrader-sl.mjs): bỏ 1 nến đóng đầu sau ngày mua; đếm nến kiểu Inside Bar
// Tracker V10; chưa BE = đáy thấp nhất 2 nến được tính, đã BE (SL ≥ hoà vốn gồm phí + thuế) = 3 nến; mức 2 nến vượt giá
// vào thì lấy mức 3 nến nếu tốt hơn hoà vốn, không thì về hoà vốn (beOf). Đệm = 2 bước giá (cổ phiếu không có spread như CFD);
// bước giá theo sàn niêm yết (api-finfo.vndirect.com.vn): HOSE <10 → 0,01 · 10–<50 → 0,05 · ≥50 → 0,1; HNX/UPCoM 0,1.
// Không bao giờ nới SL. Chỉ lệnh Mua (cổ phiếu cơ sở không bán khống).
// Lệnh chưa ghi SL → dòng 🚨 trong cùng tin (mỗi ngày nhắc lại tới khi ghi).

import { isVnd } from "./currency.ts";

type Sb = { from: (t: string) => any };

export const VN_POS_KEY = "vnSlPos";
export const VN_SL_KEY = "vnSl";
const BARS_BEFORE_BE = 2, BARS_AFTER_BE = 3, SKIP_BARS = 1, COMBO_BARS = 3, PAD_TICKS = 2;
// Hoà vốn THẬT của cổ phiếu VN: bán phải trả phí giao dịch + thuế TNCN 0,1% trên giá trị bán, mua cũng mất phí.
// Giá hoà vốn = giá vào × (1 + phí) / (1 − phí − thuế). Phí lấy từ chính lệnh mua (email DNSE: phí trả sở + phí DNSE);
// chưa có thì dùng mức của DNSE thấy trong email: 0,027% (chỉ phí trả sở, DNSE thu 0đ).
export const SELL_TAX = 0.001;
export const DEFAULT_FEE = 0.00027;
export const beOf = (entry: number, fee = DEFAULT_FEE) => (entry > 0 ? entry * (1 + fee) / (1 - fee - SELL_TAX) : 0);

export type VnSlLog = { d: string; from: number; to: number };
export type VnPos = { entry?: number; sl0?: number; sl?: number; log?: VnSlLog[]; fee?: number; qtyLeft?: number };
export type VnBar = { t: number; open: number; high: number; low: number; close: number }; // t = 00:00 UTC ngày phiên
export type VnRow = {
  id: string; symbol: string; account: string; date: string; entry: number; sl: number; price: number;
  st: "move" | "keep" | "skip" | "few" | "nobars" | "nosl" | "noentry" | "wait"; newSl: number; n: number; extreme: number;
  be: boolean; bar: string; note: string; remindedAt?: number; floor?: string; tick?: number;
  beLevel?: number; fee?: number; qtyLeft?: number;
};

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const p2 = (n: number) => String(n).padStart(2, "0");
// Bước giá (nghìn đồng): HOSE < 10 → 0,01 (10đ); 10–< 50 → 0,05 (50đ); ≥ 50 → 0,1 (100đ). HNX / UPCoM mọi giá 0,1 (100đ).
export const tickOf = (p: number, floor = "HOSE") => (floor && floor !== "HOSE" ? 0.1 : p < 10 ? 0.01 : p < 50 ? 0.05 : 0.1);
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const floorT = (x: number, t: number) => r3(Math.floor(x / t + 1e-7) * t);
const ceilT = (x: number, t: number) => r3(Math.ceil(x / t - 1e-7) * t);
const vnDay = (ms: number) => new Date(ms + 7 * 3600 * 1000).toISOString().slice(0, 10);
const vnMin = (ms: number) => { const d = new Date(ms + 7 * 3600 * 1000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const vnDow = (ms: number) => new Date(ms + 7 * 3600 * 1000).getUTCDay();
// Giá nghìn đồng → chuỗi đồng kiểu TradingView / bảng giá: 22,2 → "22.200"
export const vnd = (x: number) => String(Math.round(x * 1000)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const f2 = (x: number) => (x > 0 ? vnd(x) : "—");

// Đếm nến giống Advanced Inside Bar Tracker V10 / CountedCandles của EA (bản JS: scripts/thinktrader-sl.mjs)
export function countedCandles(c: VnBar[]) {
  const fHigh: number[] = [], fLow: number[] = [], fIdx: number[] = [], fStart: number[] = [];
  let ch: number[] = [], lv = 0;
  const counted: number[] = [];
  const push = (high: number, low: number, idx: number, start: number) => { fHigh[lv] = high; fLow[lv] = low; fIdx[lv] = idx; fStart[lv] = start; lv++; };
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
          const prev = ch.pop()!;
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

// Lệnh cổ phiếu VN đang mở: tài khoản tiền VND, chưa có ngày thoát, lệnh Mua (web dùng chung)
export function vnOpenTrades(trades: Record<string, unknown>[], accounts: { name?: string; currency?: string }[]) {
  const vnd = new Set((accounts || []).filter((a) => a && isVnd(a.currency)).map((a) => a.name));
  return (trades || []).filter((t) => t && t.id && t.symbol && !t.exitDate && vnd.has(t.account as string) && t.direction !== "sell" && (!t.type || t.type === "trade"));
}

// Giá vào / SL của một lệnh: số bạn ghi ở trang SL hiện tại; chưa ghi giá vào thì lấy giá khớp mua từ sàn
// (dnseEntry, đồng — email báo cáo khớp lệnh DNSE) quy ra nghìn đồng. qty = khối lượng mua (dnseQty).
export function vnPosOf(t: Record<string, unknown>, saved: VnPos | undefined): VnPos & { qty: number; auto: boolean } {
  const p = { ...(saved || {}) } as VnPos;
  // Chưa dời lần nào: SL hiện tại = SL ban đầu
  if (!(num(p.sl) > 0) && num(p.sl0) > 0) p.sl = p.sl0;
  const de = num(t.dnseEntry);
  const auto = !(num(p.entry) > 0) && de > 0;
  if (auto) p.entry = Math.round(de) / 1000;
  // Tỉ lệ phí lúc mua (dnseFeeRate = phí ÷ giá trị khớp, app ghi khi tạo lệnh từ email DNSE) — khác nhau theo gói vay:
  // GD Tiền mặt ≈ 0,027% (chỉ phí sở), RocketX ≈ 0,072% (+0,045% phí môi giới). Lệnh cũ / ghi tay: 0,027%.
  // (Ô Phí của lệnh là số ÂM gom cả phí bán + thuế sau mỗi lần bán — không dùng để suy ra tỉ lệ.)
  const q = num(t.dnseQty);
  const sold = Array.isArray(t.partialExits) && (t.partialExits as unknown[]).length > 0;
  const rate = num(t.dnseFeeRate);
  p.fee = rate > 0 && rate < 0.005 ? rate : DEFAULT_FEE;
  // Khối lượng còn giữ = khối lượng mua − các lần chốt bớt (percent tính trên khối lượng mua)
  const soldPct = sold ? (t.partialExits as { percent?: unknown }[]).reduce((a, x) => a + num(x?.percent), 0) : 0;
  p.qtyLeft = q > 0 ? Math.max(0, Math.round(q * (1 - Math.min(100, soldPct) / 100))) : 0;
  return { ...p, qty: q, auto };
}

export function vnSlRow(base: { id: string; symbol: string; account: string; date: string }, pos: VnPos | undefined, bars: VnBar[], floor = "HOSE"): VnRow {
  const tickOfF = (p: number) => tickOf(p, floor);
  const entry = num(pos?.entry), sl = num(pos?.sl);
  const fee = num(pos?.fee) > 0 ? num(pos?.fee) : DEFAULT_FEE;
  // Mức hoà vốn gồm phí + thuế, làm tròn LÊN bước giá — SL từ mức này trở lên mới là "đã BE" (bán ở đó không lỗ)
  const beLevel = entry > 0 ? Math.max(ceilT(beOf(entry, fee), tickOf(entry, floor)), r3(entry + tickOf(entry, floor))) : 0;
  const last = bars[bars.length - 1];
  const row: VnRow = {
    ...base, entry, sl, price: last ? last.close : 0, st: "nobars", newSl: 0, n: 0, extreme: 0,
    be: sl > 0 && beLevel > 0 && sl >= beLevel - 1e-6, beLevel, fee, qtyLeft: num(pos?.qtyLeft), bar: last ? new Date(last.t).toISOString().slice(0, 10) : "", note: "",
    floor, tick: tickOfF(last ? last.close : entry || 1),
  };
  if (!(entry > 0)) { row.st = "noentry"; row.note = "chưa ghi giá vào"; return row; }
  if (!bars.length) { row.note = "không lấy được nến"; return row; }
  const closedSince = bars.filter((b) => new Date(b.t).toISOString().slice(0, 10) > base.date).length;
  if (closedSince <= SKIP_BARS) { row.st = sl > 0 ? "skip" : "nosl"; row.note = "mới mua, bỏ qua nến đầu"; return row; }
  let n = row.be ? BARS_AFTER_BE : BARS_BEFORE_BE;
  const counted = countedCandles(bars);
  if (counted.length < n) { row.st = sl > 0 ? "few" : "nosl"; row.note = "chưa đủ nến được tính"; return row; }
  const ext = (k: number) => counted.slice(-k).reduce((m, i) => Math.min(m, bars[i].low), Infinity);
  const tk = tickOfF(row.price || entry);
  const lvl = (x: number) => floorT(x - PAD_TICKS * tickOfF(x), tickOfF(x));
  let extreme = ext(n);
  let newSl = lvl(extreme);
  let kind = row.be ? "đã BE" : "chưa BE";
  let toBE = false;
  if (!row.be && newSl > entry) {
    // Mức 2 nến đã qua giá vào: dời về HOÀ VỐN THẬT (gồm phí mua + phí bán + thuế 0,1%), không phải đúng giá vào
    const beSl = beLevel;
    newSl = beSl; toBE = true; kind = `về hoà vốn gồm phí + thuế (giá vào ${f2(entry)})`;
    if (counted.length >= BARS_AFTER_BE) {
      const e3 = ext(BARS_AFTER_BE), j = lvl(e3);
      if (j > beSl) { newSl = j; extreme = e3; n = BARS_AFTER_BE; toBE = false; kind = "qua giá vào, tính như đã BE"; }
    }
  }
  Object.assign(row, { newSl, n, extreme: toBE ? 0 : extreme });
  const what = toBE ? kind : `đáy thấp nhất ${n} nến D ${f2(extreme)}, ${kind}`;
  if (!(sl > 0)) { row.st = "nosl"; row.note = `chưa ghi SL · mức theo luật ${f2(newSl)} (${what})`; return row; }
  if (!(newSl >= sl + tk / 2)) { row.st = "keep"; row.note = `mức ${n} nến ${f2(newSl)} chưa tốt hơn SL đang có`; return row; }
  if (row.price > 0 && newSl >= row.price) { row.st = "wait"; row.note = `giá ${f2(row.price)} đã dưới mức mới ${f2(newSl)} — chờ`; return row; }
  row.st = "move";
  row.note = `${what} · đệm ${PAD_TICKS} × ${f2(tickOfF(extreme || newSl))}đ (${floor})`;
  return row;
}

// Sàn niêm yết của mã (HOSE / HNX / UPCOM) — quyết định bước giá. Lỗi thì coi như HOSE.
export async function fetchVnFloor(symbol: string, browser = false): Promise<string> {
  try {
    const res = await fetch(`https://api-finfo.vndirect.com.vn/v4/stocks?q=code:${encodeURIComponent(symbol)}&size=1`, {
      headers: browser ? {} : { "User-Agent": "Mozilla/5.0", Accept: "application/json" }, signal: AbortSignal.timeout(10000),
    });
    const j = await res.json();
    const f = String(j?.data?.[0]?.floor || "").toUpperCase();
    return f === "HNX" || f === "UPCOM" ? f : "HOSE";
  } catch { return "HOSE"; }
}

// browser = true: gọi từ trang web (VNDirect cho phép CORS), không đặt User-Agent
export async function fetchVnBars(symbol: string, nowMs: number, browser = false): Promise<VnBar[]> {
  const to = Math.floor(nowMs / 1000), from = to - 120 * 86400;
  const res = await fetch(`https://dchart-api.vndirect.com.vn/dchart/history?resolution=D&symbol=${encodeURIComponent(symbol)}&from=${from}&to=${to}`, {
    headers: browser ? {} : { "User-Agent": "Mozilla/5.0", Accept: "application/json" }, signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`VNDirect ${res.status}`);
  const d = await res.json();
  const t: number[] = d.t || [];
  const today = vnDay(nowMs);
  const closedToday = vnMin(nowMs) >= 15 * 60; // phiên đóng 14:45 (ATC) — trước 15:00 cây hôm nay còn đang chạy
  return t.map((x, i) => ({ t: x * 1000, open: num(d.o[i]), high: num(d.h[i]), low: num(d.l[i]), close: num(d.c[i]) }))
    .filter((b) => b.high > 0 && (closedToday || new Date(b.t).toISOString().slice(0, 10) < today));
}

type VnState = { at?: number; day?: string; rows?: VnRow[]; sent?: Record<string, string>; nosl?: Record<string, string>; err?: string };

// Lượt tính: force = chạy ngay bất kể giờ (nút "Tính lại" trên web / thử); dry = không ghi, không nhắn.
export async function vnSlRun(supabase: Sb, userId: string, nowMs: number, opts: { force?: boolean; dry?: boolean; send?: (text: string) => Promise<unknown> } = {}) {
  const day = vnDay(nowMs);
  const { data: st0, error: stErr } = await supabase.from("app_data").select("value").eq("user_id", userId).eq("key", VN_SL_KEY).maybeSingle();
  // Đọc lỗi ≠ chưa có dữ liệu: ghi tiếp thì bảng SL rỗng + đánh dấu "đã chạy hôm nay" → tối đó không nhắc. Bỏ lượt, 5 phút sau chạy lại.
  if (stErr) return { skipped: "đọc lỗi" };
  const state: VnState = (st0?.value as VnState) || {};
  if (!opts.force) {
    const dow = vnDow(nowMs), m = vnMin(nowMs);
    // Từ 06/12/2026 nhắc BUỔI TỐI (người dùng ngồi máy giờ đó): máy Mac gửi tin gộp "🔎 KIỂM CP VN TRÊN DNSE" lúc
    // 20:00 (bù 21:00); lượt máy chủ 21:20 chỉ là dự phòng khi tối đó Mac không gửi được — xem macSentToday bên dưới.
    if (dow === 0 || dow === 6 || m < 21 * 60 + 20 || m >= 23 * 60 + 30) return { skipped: "ngoài giờ" };
    if (state.day === day) return { skipped: "đã chạy hôm nay" };
  }
  const [{ data: tr, error: trErr }, { data: rs, error: rsErr }, { data: ps, error: psErr }] = await Promise.all([
    supabase.from("app_data").select("value").eq("user_id", userId).eq("key", "trades").maybeSingle(),
    supabase.from("app_data").select("value").eq("user_id", userId).eq("key", "resources").maybeSingle(),
    supabase.from("app_data").select("value").eq("user_id", userId).eq("key", VN_POS_KEY).maybeSingle(),
  ]);
  if (trErr || rsErr || psErr) return { skipped: "đọc lỗi" };
  const pos = (ps?.value || {}) as Record<string, VnPos>;
  const open = vnOpenTrades((tr?.value || []) as Record<string, unknown>[], (rs?.value?.accounts || []) as { name?: string; currency?: string }[]);
  const bySym = new Map<string, VnBar[]>();
  const floors = new Map<string, string>();
  const errs: string[] = [];
  for (const sym of [...new Set(open.map((t) => String(t.symbol).toUpperCase().trim()))]) {
    try { bySym.set(sym, await fetchVnBars(sym, nowMs)); } catch (e) { errs.push(`${sym}: ${(e as Error).message}`); bySym.set(sym, []); }
    floors.set(sym, await fetchVnFloor(sym));
  }
  const rows = open.map((t) => vnSlRow(
    { id: String(t.id), symbol: String(t.symbol).toUpperCase().trim(), account: String(t.account || ""), date: String(t.entryDate || "") },
    vnPosOf(t, pos[String(t.id)]), bySym.get(String(t.symbol).toUpperCase().trim()) || [], floors.get(String(t.symbol).toUpperCase().trim()) || "HOSE",
  )).sort((a, b) => a.symbol.localeCompare(b.symbol));

  const sent = { ...(state.sent || {}) }, nosl = { ...(state.nosl || {}) };
  const lines: string[] = [], alarm: string[] = [];
  for (const r of rows) {
    const key = `${r.bar}|${r.newSl}`;
    if (r.st === "move" && sent[r.id] !== key) {
      lines.push(`${r.symbol} · ${r.account}: SL ${f2(r.sl)} → ${f2(r.newSl)}\n   (${r.note})`);
      sent[r.id] = key;
    }
    if ((r.st === "nosl" || r.st === "noentry") && nosl[r.id] !== day) {
      alarm.push(`${r.symbol} · ${r.account} — ${r.st === "noentry" ? "chưa ghi giá vào + SL" : `chưa ghi SL${r.newSl > 0 ? ` (luật: ${f2(r.newSl)})` : ""}`}`);
      nosl[r.id] = day;
    }
    if (sent[r.id]) r.remindedAt = Math.round(nowMs / 1000);
  }
  const live = new Set(rows.map((r) => r.id));
  for (const k of Object.keys(sent)) if (!live.has(k)) delete sent[k];
  for (const k of Object.keys(nosl)) if (!live.has(k)) delete nosl[k];

  const parts: string[] = [];
  if (alarm.length) parts.push("🚨 CHƯA CÓ SL · Cổ phiếu VN", ...alarm, "→ Đặt lệnh điều kiện (cắt lỗ) trên EntradeX rồi ghi SL ban đầu ở trang SL hiện tại");
  if (lines.length) parts.push(`${parts.length ? "\n" : ""}📐 DỜI SL TAY · Cổ phiếu VN D1`, ...lines, "→ Sửa lệnh điều kiện trên EntradeX, rồi bấm \"Đã dời\" ở trang SL hiện tại");
  const text = parts.join("\n");
  const out = { rows: rows.length, move: lines.length, nosl: alarm.length, errs, text: opts.dry ? text : undefined };
  if (opts.dry) return { ...out, table: rows };
  // Tối nay máy Mac đã gửi tin kiểm DNSE (đã gồm mức cần dời + lệnh chưa ghi SL) → lượt máy chủ không nhắn trùng
  let macSentToday = false;
  if (!opts.force) {
    const { data: dn } = await supabase.from("app_data").select("value").eq("user_id", userId).eq("key", VN_DNSE_KEY).maybeSingle();
    const at = Number((dn?.value as DnseState | null)?.at) || 0;
    macSentToday = at > 0 && vnDay(at * 1000) === day;
  }
  if (text && opts.send && !macSentToday) await opts.send(text);
  // Lượt bấm tay (force) không tính là lượt của ngày — lượt 21:20 vẫn chạy
  const next: VnState = { at: Math.round(nowMs / 1000), day: opts.force ? state.day : day, rows, sent, nosl, err: errs.join("; ") || undefined };
  await supabase.from("app_data").upsert({ user_id: userId, key: VN_SL_KEY, value: next, updated_at: new Date().toISOString() }, { onConflict: "user_id,key" });
  return out;
}

// ───────────── Kiểm SL trên DNSE (lệnh điều kiện) ─────────────
// DNSE Open API chặn IP nước ngoài nên máy chủ không tự hỏi được. Máy Mac (tắt VPN) chạy scripts/dnse-sl-check.mjs buổi
// tối: đọc sổ lệnh điều kiện → gửi lên alert-relay ?vnsl=1&dnse=1 → so với SL hiện tại trong nhật ký, nhắn Telegram và
// cất vào app_data vnSlDnse để trang SL hiện tại hiện ✅ / ⚠️ cạnh từng lệnh.
export const VN_DNSE_KEY = "vnSlDnse";
export type DnseCond = { acc?: string; symbol: string; stop: number; qty: number; status?: string; id?: string; pkg?: number; pkgName?: string };
// Vị thế DNSE theo GÓI VAY (tiền mặt / ký quỹ): CP mua gói nào thì lệnh bán (kể cả lệnh điều kiện) phải chọn đúng gói đó
export type DnsePos = { acc?: string; symbol: string; pkg?: number; pkgName?: string; qty: number; tradeQty?: number; cost?: number; be?: number };
export type DnsePending = { acc?: string; symbol: string; qty: number; pkg?: number; pkgName?: string; price?: number; cond?: boolean };
export type DnseState = {
  at?: number; orders?: DnseCond[]; positions?: DnsePos[]; pending?: DnsePending[]; confirmed?: boolean;
  err?: string; errAt?: number; vpn?: boolean;
};
export type DnseMark = { st: "ok" | "diff" | "none" | "qty"; text: string; stop?: number };

// Mỗi lệnh trong nhật ký tìm một lệnh điều kiện cùng mã có giá kích hoạt = SL hiện tại (lệch < nửa bước giá).
// Hai lệnh cùng mã thì mỗi lệnh điều kiện chỉ ghép được một lần. Không có giá trùng → báo giá DNSE đang đặt.
export function vnDnseMatch(rows: { id: string; symbol: string; sl: number; qtyLeft?: number; floor?: string }[], orders: DnseCond[]) {
  const out: Record<string, DnseMark> = {};
  const used = new Set<number>();
  const list = orders.map((o, i) => ({ ...o, i, symbol: String(o.symbol || "").toUpperCase().trim() }));
  const sorted = [...rows].sort((a, b) => (b.sl || 0) - (a.sl || 0));
  // Lượt 1: giá khớp; lượt 2: lệnh còn lại so lệch
  for (const r of sorted) {
    if (!(r.sl > 0)) continue;
    const half = tickOf(r.sl, r.floor) / 2;
    const o = list.find((x) => !used.has(x.i) && x.symbol === r.symbol && Math.abs(x.stop - r.sl) < half);
    if (!o) continue;
    used.add(o.i);
    const q = num(r.qtyLeft);
    out[r.id] = q > 0 && o.qty > 0 && o.qty < q
      ? { st: "qty", stop: o.stop, text: `DNSE ${f2(o.stop)} nhưng chỉ ${o.qty.toLocaleString("vi-VN")}/${q.toLocaleString("vi-VN")} CP` }
      : { st: "ok", stop: o.stop, text: `DNSE ${f2(o.stop)} khớp` };
  }
  for (const r of sorted) {
    if (out[r.id]) continue;
    const o = list.find((x) => !used.has(x.i) && x.symbol === r.symbol);
    if (o) { used.add(o.i); out[r.id] = { st: "diff", stop: o.stop, text: `DNSE đặt ${f2(o.stop)} ≠ nhật ký ${f2(r.sl)}` }; }
    else out[r.id] = { st: "none", text: r.sl > 0 ? `DNSE chưa có lệnh điều kiện (nhật ký ${f2(r.sl)})` : "DNSE chưa có lệnh điều kiện" };
  }
  return out;
}

// Báo cáo kiểm DNSE theo MÃ: khối lượng nhật ký vs DNSE, gói vay, lệnh bán chờ / lệnh điều kiện sai gói hoặc thiếu
// khối lượng (lỗi hay gặp: SL 500 trong khi giữ 1.000 CP; mua gói Tiền mặt mà lệnh bán chọn gói ký quỹ).
// bySym[mã] = các dòng ⚠️ / ✅ để trang web hiện cạnh lệnh; text = tin Telegram.
export function vnDnseReport(rows: VnRow[], d: DnseState, nowMs: number) {
  const fmt = (n: number) => Math.round(n).toLocaleString("vi-VN");
  const nm = (x: { pkg?: number; pkgName?: string }) => x.pkgName || (x.pkg ? `gói #${x.pkg}` : "gói ?");
  const positions = d.positions || [], pending = d.pending || [], orders = d.orders || [];
  const syms = [...new Set([...rows.map((r) => r.symbol), ...positions.map((p) => p.symbol)])].sort();
  const marks = d.confirmed ? vnDnseMatch(rows, orders) : {};
  const bySym: Record<string, { warn: boolean; text: string }[]> = {};
  let bad = 0, needSl = false;
  for (const sym of syms) {
    const J = rows.filter((r) => r.symbol === sym), P = positions.filter((p) => p.symbol === sym);
    const jq = J.reduce((a, r) => a + num(r.qtyLeft), 0), pq = P.reduce((a, p) => a + num(p.qty), 0);
    const pkgs = new Set(P.map((p) => p.pkg).filter(Boolean));
    const out: { warn: boolean; text: string }[] = [];
    const add = (warn: boolean, text: string) => { out.push({ warn, text }); if (warn) bad++; };
    if (P.length) {
      const tq = P.reduce((a, p) => a + num(p.tradeQty ?? p.qty), 0);
      add(false, `DNSE giữ ${P.map((p) => `${fmt(p.qty)} CP · ${nm(p)}`).join(" + ")}${tq < pq ? ` (bán được ${fmt(tq)}, phần còn lại chưa về T+2)` : ""}`);
    }
    if (J.length && !P.length && d.positions) add(true, "nhật ký còn mở nhưng DNSE không còn CP này — đã bán? đóng lệnh trong nhật ký");
    if (P.length && !J.length) add(true, `DNSE có ${fmt(pq)} CP nhưng nhật ký không có lệnh mở`);
    if (jq > 0 && pq > 0 && jq !== pq) add(true, `khối lượng lệch: nhật ký còn ${fmt(jq)}, DNSE ${fmt(pq)} CP`);
    for (const o of pending.filter((x) => x.symbol === sym)) {
      const kind = o.cond ? "lệnh điều kiện" : "lệnh bán chờ";
      if (o.pkg && pkgs.size && !pkgs.has(o.pkg)) add(true, `${kind} ${fmt(o.qty)} CP chọn ${nm(o)} — nhưng CP nằm ở ${P.map(nm).join(" + ")} → sẽ không bán được`);
    }
    if (d.confirmed && P.length) {
      const C = orders.filter((o) => o.symbol === sym);
      const cq = C.reduce((a, o) => a + num(o.qty), 0);
      if (!C.length) { add(true, `🚨 chưa có lệnh điều kiện (SL) cho ${fmt(pq)} CP`); needSl = true; }
      else {
        if (cq < pq) add(true, `SL chỉ đặt ${fmt(cq)}/${fmt(pq)} CP — thiếu ${fmt(pq - cq)} CP`);
        for (const o of C) if (o.pkg && pkgs.size && !pkgs.has(o.pkg)) add(true, `SL chọn ${nm(o)} nhưng CP nằm ở ${P.map(nm).join(" + ")}`);
      }
    } else if (P.length) {
      add(false, `khi đặt SL trên EntradeX: bán ĐỦ ${P.map((p) => `${fmt(p.qty)} CP chọn ${nm(p)}`).join(" và ")}`);
      needSl = true;
    }
    for (const r of J) {
      if (r.st === "nosl" || r.st === "noentry") add(true, `🚨 nhật ký chưa ghi ${r.st === "noentry" ? "giá vào + SL" : "SL"}${r.newSl > 0 ? ` (luật: ${f2(r.newSl)})` : ""}`);
      const m = marks[r.id];
      if (m && m.st !== "qty") add(m.st !== "ok", m.text); // thiếu khối lượng đã báo ở dòng "SL chỉ đặt …"
      if (r.st === "move") add(true, `📐 luật mới ${f2(r.newSl)} → cần dời (đang ${f2(r.sl)})`);
    }
    if (out.length) bySym[sym] = out;
  }
  const dd = new Date(nowMs + 7 * 3600000);
  const head = `🔎 KIỂM CP VN TRÊN DNSE · ${p2(dd.getUTCDate())}/${p2(dd.getUTCMonth() + 1)} ${p2(dd.getUTCHours())}:${p2(dd.getUTCMinutes())}`;
  const body = Object.entries(bySym).map(([sym, l]) => [`${l.some((x) => x.warn) ? "⚠️" : "✅"} ${sym}`, ...l.map((x) => `   ${x.warn ? "• " : "· "}${x.text}`)].join("\n"));
  const foot = !d.confirmed && needSl
    ? "⚪ Chưa đọc được lệnh điều kiện qua API — đặt SL trên EntradeX xong, nhắn Claude \"đã đặt SL DNSE\" để dò lại"
    : bad ? "→ Sửa lệnh trên EntradeX hoặc nhật ký cho khớp" : "→ Mọi thứ khớp";
  return { text: body.length ? [head, ...body, foot].join("\n") : "", bySym, bad };
}
