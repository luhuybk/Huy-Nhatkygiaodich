// SL hiện tại theo EA (mục ở Lịch nhắc) + canh chừng EA + đánh giá EA kéo SL, và lịch sử SL trong chi tiết lệnh.
// Dữ liệu (EA KeoSLDuoiNen → mt5-journal → app_data, alert-relay tick xử lý — supabase/functions/_shared/slBoard.ts, eaWatch.ts):
//   slMove:<login>:<ticket>:<nến>  dòng bảng SL mỗi lệnh mỗi nến (giữ 3 ngày); :0 = mốc khớp / đóng lệnh
//   eaWatch                         cảnh báo "EA chưa báo SL" đang mở, lệnh đã đóng tra từ hộp chờ
//   slHist:<login>:<ticket>         lịch sử SL từng lệnh (giữ luôn)
//   thinktraderSl                   bảng SL tài khoản ThinkTrader (không có EA, bot chỉ nhắc dời tay) — scripts/thinktrader-sl.mjs
//   mt5Pending:<login>              lệnh chờ chưa khớp của từng tài khoản — mục ⏳ Lệnh chờ, components/Mt5Pending.jsx
//   mt5Plans                        lệnh hẹn (hẹn lệnh thứ 2, EA v2.99) — mục 🗓 Lệnh hẹn, components/Mt5Plans.jsx
//   thinktraderSlDone               ô tick "Đã dời" của bạn trên web: { <ticket>: { key: "<nến>|<SL mới>", at: ms } }
import { useCallback, useEffect, useMemo, useState } from "react";
import { Bell, BellOff, Eye, EyeOff, HelpCircle, RefreshCw } from "lucide-react";
import { computeResult, editRow, fmtR, readLocalUi, safeGet, safeList, writeLocalUi } from "../lib/helpers.js";
import { DetailGroup, Field, Switch } from "./ui.jsx";
import { VnSlSection } from "./VnSl.jsx";
import { Mt5PlansSection } from "./Mt5Plans.jsx";
import { PendingSection } from "./Mt5Pending.jsx";
import { PENDING_PREFIX, pendCount } from "../lib/pendOrders.js";
import { autoEntryType } from "../lib/spreadLog.js";
import { isCryptoSymbol, nextRecheck, normTf, sessionRuleOf, vnTime } from "../../supabase/functions/_shared/alertRecheck.ts";
import { shortSymbol } from "../../supabase/functions/_shared/mt5Fill.ts";
import { openPositions, slAfter, SL_ICON } from "../../supabase/functions/_shared/slBoard.ts";
import { EA_WATCH_KEY, histFacts, lastMissedClose, SL_HIST_PREFIX, watchable, watchCfg } from "../../supabase/functions/_shared/eaWatch.ts";

const digitsOnly = (v) => String(v || "").replace(/\D/g, "");
const pad = (n) => String(n).padStart(2, "0");
// "14:05 08/11" giờ VN từ giây UTC
const dt = (sec) => {
  const x = new Date(sec * 1000 + 7 * 3600 * 1000);
  return `${pad(x.getUTCHours())}:${pad(x.getUTCMinutes())} ${pad(x.getUTCDate())}/${pad(x.getUTCMonth() + 1)}`;
};
export const tfLabel = (tf) => (tf === "D1" ? "D" : tf || "");
const orderNo = (p) => Number(String(p.no || "").split("/")[0]) || 999;

export function mt5AccountName(login, resources, fallback) {
  const a = ((resources && resources.accounts) || []).find((x) => x && digitsOnly(x.mt5Login) === String(login));
  return (a && a.name) || fallback || `#${login}`;
}

// Tải dòng bảng SL + trạng thái canh chừng; tải lại mỗi phút khi tab đang mở
export function useEaData(active = true) {
  const [st, setSt] = useState({ rows: null, watch: null, tt: null, pend: null, pendAt: 0, at: 0 });
  const load = useCallback(async () => {
    const [rows, watch, tt, ttDone, pend] = await Promise.all([safeList("slMove:"), safeGet(EA_WATCH_KEY, null), safeGet(TT_SL_KEY, null), safeGet(TT_DONE_KEY, null), safeList(PENDING_PREFIX)]);
    const values = (list) => list.map((r) => r.value).filter(Boolean);
    // Lệnh chờ tải hỏng thì giữ danh sách đang hiện (có ghi giờ EA báo), đừng để thành "không có lệnh chờ"
    const at = Date.now();
    setSt((old) => ({ rows: rows ? values(rows) : null, watch: watch || {}, tt: tt || null, ttDone: ttDone || {}, pend: pend ? values(pend) : old.pend, pendAt: pend ? at : old.pendAt, at }));
  }, []);
  useEffect(() => {
    if (!active) return undefined;
    load();
    const id = setInterval(() => { if (!document.hidden) load(); }, 60000);
    // Quay lại tab sau khi để ẩn: tải ngay, khỏi nhìn giờ đếm ngược và bảng SL cũ tới gần 1 phút
    const onShow = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onShow); };
  }, [active, load]);
  return { ...st, load };
}

const closedTickets = (trades) => new Set((trades || []).filter((t) => t && t.ticket && (t.exitDate || t.mt5Closed)).map((t) => String(t.ticket)));

// Lệnh Limit đã khớp: giờ ĐẶT (giây UTC) — EA v3.02 đếm nến đầu từ lúc này. Gói khớp của EA có lúc thiếu kiểu lệnh và giờ đặt, khi đó
// lấy lúc bấm nút xác nhận trên Exness.
function limitSetup(t) {
  const mo = t.mt5Order || {}, click = (t.spreadInfo && t.spreadInfo.click) || {};
  if ((mo.type || autoEntryType(t)) !== "limit") return 0;
  return mo.setup > 0 ? mo.setup : click.at > 0 ? Math.floor(click.at / 1000) : 0;
}

// Lệnh đang mở theo EA; lệnh trong nhật ký đã có ngày thoát (EA báo đóng / tự điền) thì bỏ.
// Tài khoản ThinkTrader (không có EA, chỉ có mốc khớp lệnh) nằm ở mục riêng — bỏ khỏi đây.
export function eaPositions(data, trades) {
  if (!data || !data.rows) return null;
  const closed = closedTickets(trades);
  const gone = (data.watch && data.watch.closed) || {};
  const tt = data.tt && data.tt.login;
  const setups = new Map((trades || []).filter((t) => t && t.ticket).map((t) => [String(t.ticket), limitSetup(t)]));
  return openPositions(data.rows, (login, ticket) => login === tt || closed.has(String(ticket)) || !!gone[`${login}:${ticket}`])
    .map((p) => ({ ...p, setupAt: setups.get(String(p.ticket)) || 0 }));
}

// ───────────── ThinkTrader: nhắc dời SL tay ─────────────
// Tác vụ định kỳ của Claude đọc lệnh (chỉ đọc): 10:30 sáng T3–T7 chép lệnh + làm mới bảng (không nhắn); tối T2–T6 từ
// 30 phút trước giờ mở cửa Mỹ (20:00 VN mùa hè / 21:00 mùa đông) tới 23:30 tính SL theo luật EA (khung D), nhắc Telegram
// và gửi cả bảng lên — dòng "move" là cần bạn tự dời trên ThinkTrader.
export const TT_SL_KEY = "thinktraderSl";
// Ô tick "Đã dời" — khoá riêng của web (bảng thinktraderSl bị bot ghi đè mỗi lượt). Tick gắn với đúng nến + mức SL
// được nhắc: nến mới / mức mới thì ô tự trống lại.
export const TT_DONE_KEY = "thinktraderSlDone";
const ttMoveKey = (r) => `${r.bar}|${r.newSl}`;
const ttTicked = (r, done) => r.st === "move" && !!done && !!done[r.ticket] && done[r.ticket].key === ttMoveKey(r);
const TT_ICON = { move: "📐", wait: "⏳", keep: "⏸", skip: "🆕", few: "…", nobars: "•" };
// Bot quá lâu không gửi bảng: thường 26 giờ; CN + T2 (trước lượt tối) thì 62 giờ — từ 10:30 T7 tới tối T2 không có lượt nào
const ttStaleMs = (now) => ([0, 1].includes(new Date(now + 7 * 3600 * 1000).getUTCDay()) ? 62 : 26) * 3600 * 1000;

export function ttRows(data, trades) {
  const tt = data && data.tt;
  if (!tt || !Array.isArray(tt.rows)) return [];
  const closed = closedTickets(trades);
  return tt.rows.filter((r) => r && !closed.has(String(r.ticket)));
}

// Lượt nhắc dời SL kế tiếp: 9:00 New York (30 phút trước giờ mở cửa) ngày T2–T6 — 20:00 VN mùa hè, 21:00 VN mùa đông
const NY_FMT = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
function nyParts(t) {
  const o = {};
  for (const x of NY_FMT.formatToParts(new Date(t))) o[x.type] = x.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(o.weekday) };
}
function nyToUtc(y, m, d, h, mi) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const p = nyParts(guess);
  return guess - (Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - guess);
}
function ttNextRun(now) {
  const p = nyParts(now);
  for (let i = 0; i < 8; i++) {
    const day = new Date(Date.UTC(p.y, p.m - 1, p.d + i));
    const run = nyToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), 9, 0);
    if (run > now && ![0, 6].includes(nyParts(run).dow)) return run;
  }
  return 0;
}

function ttSummary(data, trades) {
  const rows = ttRows(data, trades);
  if (!rows.length) return "";
  // Tick rồi mà lượt bot sau đó vẫn đọc SL cũ = chưa dời thật, vẫn tính là cần dời
  const botAt = (data.tt.at || 0) * 1000;
  const ok = (r) => ttTicked(r, data.ttDone) && !(botAt > data.ttDone[r.ticket].at + 60 * 1000);
  const move = rows.filter((r) => r.st === "move" && !ok(r)).length;
  const ticked = rows.filter(ok).length;
  const nosl = rows.filter((r) => !(r.sl > 0)).length;
  return ` · ThinkTrader ${rows.length} lệnh${nosl ? ` · 🚨 ${nosl} lệnh CHƯA CÓ SL` : ""}${move ? ` · 📐 ${move} lệnh cần dời tay` : ""}${ticked ? ` · ✅ ${ticked} đã tick dời` : ""}`;
}

function TtRow({ r, now, botAt, tick, onTick }) {
  const px = (v) => (v > 0 ? Number(v).toFixed(2) : "—");
  const ticked = ttTicked(r, tick ? { [r.ticket]: tick } : null);
  // Đã tick mà lượt bot SAU lúc tick vẫn đọc SL cũ → trên ThinkTrader chưa lưu được (hoặc tick nhầm)
  const unsaved = ticked && botAt > tick.at + 60 * 1000;
  // Nến D ghi giờ đóng 21:00 UTC → ngày phiên = ngày UTC của giờ đóng
  const at = r.bar ? `D ${pad(new Date(r.bar * 1000).getUTCDate())}/${pad(new Date(r.bar * 1000).getUTCMonth() + 1)}` : "";
  const nosl = !(r.sl > 0);
  const what = nosl ? <b className="text-loss">🚨 CHƯA CÓ SL — đặt ngay trên ThinkTrader{r.newSl > 0 ? ` (mức theo luật: ${px(r.newSl)})` : ""}</b>
    : unsaved ? <>⚠️ đã tick nhưng bot đọc lúc {vnTime(botAt, now)} vẫn thấy SL {px(r.sl)} — kiểm lại trên ThinkTrader đã lưu SL {px(r.newSl)} chưa</>
    : ticked ? <>đã dời tay → <b className="mono">{px(r.newSl)}</b> <small>· chờ bot đọc lại xác nhận (lượt kế)</small></>
    : r.st === "move" ? <>cần dời <b className="mono">{px(r.sl)} → {px(r.newSl)}</b> <small>({r.note})</small></>
    : r.st === "wait" ? <>mức mới {px(r.newSl)} — {r.note}</>
      : r.st === "keep" ? (String(r.note).startsWith("mức") ? `giữ — mức ${r.n} nến ${px(r.newSl)} chưa tốt hơn SL đang có` : `giữ · ${r.note}`)
        : r.st === "skip" ? "mới vào — bỏ qua nến đầu (như EA)"
          : r.st === "few" ? "chưa đủ nến được tính" : r.note || "chưa tính";
  const tip = `${r.symbol} · ${r.units} CP · vào ${px(r.open)}${r.price > 0 ? ` · giá ${px(r.price)}` : ""}${at ? ` · tính tới nến ${at}` : ""}`;
  return (
    <div className={`easl-row ${(r.st === "move" && !ticked) || unsaved || nosl ? "easl-row-warn" : ""}`} title={tip}>
      <span className="easl-icon">{nosl ? "🚨" : ticked && !unsaved ? "✅" : TT_ICON[r.st] || "•"}</span>
      <span className="easl-no mono">{String(r.units).replace(".", ",")}</span>
      <span className="easl-sym"><b>{r.ticker || r.symbol}</b> {r.side === "sell" ? "Sell" : "Buy"}</span>
      <span className="easl-sl mono">SL {px(r.sl)}</span>
      <span className={`easl-be ${r.be ? "text-win" : ""}`}>{r.be ? "đã BE" : "chưa BE"}</span>
      <span className="easl-what">{what}</span>
      <span className="easl-next field-hint">
        {r.st === "move" ? (
          <label className={`easl-tick ${ticked ? "on" : ""}`} title="Tick khi đã dời SL trên ThinkTrader — để khỏi quên. Lượt bot kế tiếp đọc lại SL để xác nhận.">
            <input type="checkbox" checked={ticked} onChange={(e) => onTick(r, e.target.checked)} /> Đã dời
          </label>
        ) : null}
        {r.st === "move" && r.remindedAt ? <small> 🔔 {vnTime(r.remindedAt * 1000, now)}</small>
          : r.st === "move" ? null : r.remindedAt && r.st !== "keep" ? `🔔 đã nhắc ${vnTime(r.remindedAt * 1000, now)}` : at ? `nến ${at}` : ""}
      </span>
    </div>
  );
}

function ThinkTraderSl({ data, trades, now }) {
  const tt = data && data.tt;
  // Tick lưu ngay trên màn (khỏi chờ lần tải lại mỗi phút), rồi ghi lên máy chủ
  const [done, setDone] = useState(data.ttDone || {});
  useEffect(() => { setDone(data.ttDone || {}); }, [data.ttDone]);
  if (!tt) return null;
  const rows = ttRows(data, trades).sort((a, b) => (a.ticker || "").localeCompare(b.ticker || ""));
  const onTick = (r, on) => {
    const live = new Set(rows.map((x) => String(x.ticket)));
    const mark = { key: ttMoveKey(r), at: Date.now() };
    const lay = (cur) => {
      const next = Object.fromEntries(Object.entries(cur || {}).filter(([k]) => live.has(k) && k !== String(r.ticket)));
      if (on) next[r.ticket] = mark;
      return next;
    };
    const before = done;
    setDone(lay);
    editRow(TT_DONE_KEY, lay).then((x) => setDone(x ? x.value || {} : before)); // lưu hỏng thì trả dấu tick về như cũ
  };
  const at = (tt.at || 0) * 1000;
  const stale = at && now - at > ttStaleMs(now);
  const next = ttNextRun(now);
  return (
    <section className="easl-tt">
      <h3 className="easl-tt-title">ThinkMarkets · ThinkTrader <small>dời SL tay</small></h3>
      <div className={`easl-acc ${stale ? "easl-alarm" : ""}`}>
        <div className="easl-head">
          <b>{tt.accountName || "ThinkTrader"}</b>
          <span className="easl-meta">
            khung D · luật EA · bot tính lúc {at ? vnTime(at, now) : "—"} · đã BE {rows.filter((r) => r.be).length}/{rows.length}
          </span>
          {stale ? <span className="easl-warn">⚠️ bot chưa chạy từ {vnTime(at, now)} — máy Mac tắt hoặc connector Thinktrader mất kết nối</span> : null}
          <span className="easl-next field-hint" title="Bot tính SL theo nến D mới và nhắc 30 phút trước giờ mở cửa Mỹ (20:00 VN mùa hè, 21:00 VN mùa đông), T2–T6, rồi xem lại mỗi 30 phút tới 23:30. 10:30 sáng chỉ chép lệnh đã đóng. Chỉ chạy khi máy Mac mở.">
            ⏭ nhắc dời SL lúc <b className="mono">{next ? vnTime(next, now) : "—"}</b>
          </span>
        </div>
        {rows.length ? <div className="easl-rows">{rows.map((r) => <TtRow key={r.ticket} r={r} now={now} botAt={at} tick={done[r.ticket]} onTick={onTick} />)}</div>
          : <p className="field-hint">Không có lệnh đang mở.</p>}
      </div>
    </section>
  );
}

const activeAlarms = (data) => Object.entries((data && data.watch && data.watch.alarms) || {}).filter(([, a]) => a && !a.okAt);

export function eaSummary(data, trades, resources, settings) {
  const hide = watchCfg(settings && settings.eaWatch).hide;
  const all = eaPositions(data, trades);
  if (!all) return data && data.at ? "Không tải được dữ liệu EA" : "Đang tải…";
  const tt = ttSummary(data, trades);
  const pos = all.filter((p) => !hide.includes(p.login));
  const alarms = activeAlarms(data).filter(([login]) => !hide.includes(login));
  const warn = alarms.length ? ` · ⚠️ EA ${alarms.map(([login]) => mt5AccountName(login, resources, (pos.find((p) => p.login === login) || {}).accountName)).join(", ")} chưa báo` : "";
  const off = watchCfg(settings && settings.eaWatch).enabled ? "" : " · đang tắt canh EA";
  const waiting = pendCount(data.pend, hide);
  const pend = waiting ? ` · ⏳ ${waiting} lệnh chờ` : "";
  if (!pos.length) return `Không có lệnh EA đang mở${pend}${warn}${off}${tt}`;
  const accs = new Set(pos.map((p) => p.login)).size;
  const noSl = pos.filter((p) => !p.marker && !(p.sl > 0)).length;
  return `${accs} tài khoản · ${pos.length} lệnh · đã BE ${pos.filter((p) => p.be).length}/${pos.length}${noSl ? ` · ⚠️ ${noSl} lệnh chưa có SL` : ""}${pend}${warn}${off}${tt}`;
}

function groupByAccount(pos, resources) {
  const m = new Map();
  for (const p of pos) {
    if (!m.has(p.login)) m.set(p.login, { login: p.login, name: mt5AccountName(p.login, resources, p.accountName), list: [] });
    m.get(p.login).list.push(p);
  }
  for (const g of m.values()) g.list.sort((a, b) => orderNo(a) - orderNo(b) || a.symbol.localeCompare(b.symbol));
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// Nến kế tiếp EA sẽ báo / dời SL — cùng hàm giờ nến với canh chừng EA trên máy chủ (nextRecheck, phiên riêng theo mã như
// EA v2.92), để đối chiếu: tới giờ đó mà bảng SL không có dòng nến mới là EA và hệ thống lệch nhau.
//   late  = nến đã đóng sau lần báo cuối mà EA chưa báo (0 = không có)
//   skip  = nến kế là nến đầu sau khi vào lệnh, EA bỏ qua (InpSkipBars = 1) → kéo thật từ `after`. Lệnh Limit tính từ lúc
//           ĐẶT (TooNew trong EA v3.02): đã chờ qua nến khác rồi mới khớp thì nến khớp đóng là kéo luôn
// Trả null (cột hiện —) khi không tính trước được: khung lạ, hoặc mã ngoài nhóm canh chừng (cổ phiếu…) ở khung dưới D —
// EA dựng nến từ nến H1 có giao dịch nên phần lớn mốc nến trong ngày của cổ phiếu không có dòng nào.
export function eaNextPlan(p, now) {
  const tf = normTf(p.tf);
  if (!tf || (tf !== "D" && !watchable(p.symbol))) return null;
  const sym = shortSymbol(p.symbol);
  const rule = sessionRuleOf(sym);
  const basis = rule ? rule.label : isCryptoSymbol(sym) ? "crypto · nến chia từ 0h UTC" : "nến 17:00 New York (Forex, vàng, bạc, khí, cổ phiếu…)";
  // EA có thể báo SỚM nến sắp đóng (thị trường nghỉ trước giờ đóng nến: cổ phiếu khung D báo ~3:45, nến ghi 5:00) —
  // nến đó coi như xong, nến kế tiếp tính từ sau nó
  const next = nextRecheck(tf, Math.max(now, (p.bar || 0) * 1000), sym).close;
  // Dòng mốc khớp giữ 3 ngày nên lệnh còn trong nến đầu luôn có openedAt, kể cả khi dòng mới nhất là 📍 lúc EA khởi động
  const from = p.openedAt && p.setupAt ? Math.min(p.setupAt, p.openedAt) : p.openedAt;
  const skip = !!from && nextRecheck(tf, from * 1000, sym).close === next;
  return { tf, basis, next, late: lastMissedClose(p, now, 0), skip, after: skip ? nextRecheck(tf, next, sym).close : 0 };
}

export const leftText = (ms) => {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `còn ${m}p`;
  if (m < 48 * 60) return `còn ${Math.floor(m / 60)}g${m % 60 ? pad(m % 60) : ""}`;
  return `còn ${Math.floor(m / 1440)} ngày${Math.floor((m % 1440) / 60) ? ` ${Math.floor((m % 1440) / 60)}g` : ""}`;
};

function EaNext({ p, now, graceMin }) {
  const plan = eaNextPlan(p, now);
  if (!plan) return <span className="easl-next field-hint" title="Không tính trước được giờ nến: khung không chia hết 24 giờ, hoặc cổ phiếu ở khung dưới D (EA chỉ báo nến có giao dịch).">—</span>;
  const tip = `Giờ đóng nến ${tfLabel(plan.tf)} theo ${plan.basis}. Đúng giờ này EA dời/giữ SL và gửi dòng lên bảng SL — tới giờ mà không thấy dòng mới là EA lệch với hệ thống.`;
  // Nến vừa đóng: EA cần vài giây tới vài phút để báo (chờ spread hết giãn) — quá thời gian canh chừng thì tô cam
  if (plan.late && now - plan.late > 90 * 1000) {
    const over = now - plan.late > graceMin * 60000;
    return (
      <span className={`easl-next ${over ? "easl-next-late" : ""}`} title={tip}>
        ⏳ chờ EA báo nến {vnTime(plan.late, now)}
      </span>
    );
  }
  return (
    <span className="easl-next" title={tip}>
      ⏭ <b className="mono">{vnTime(plan.next, now)}</b> <small>{leftText(plan.next - now)}</small>
      {plan.skip ? <small> · bỏ nến đầu, kéo từ {vnTime(plan.after, now)}</small> : null}
    </span>
  );
}

function EaRow({ p, now, graceMin }) {
  const px = (v) => (v > 0 ? Number(v).toFixed(p.digits || 5) : "—");
  const noSl = !p.marker && !(p.sl > 0);
  const at = p.bar ? vnTime(p.bar * 1000, now) : "";
  const icon = p.marker ? "🆕" : noSl ? "⚠️" : SL_ICON[p.status] || "•";
  const what = p.marker ? "mới khớp — chờ nến đầu đóng"
    : noSl ? "CHƯA CÓ SL"
      : p.status === "wait" ? `chưa dời được (${p.note || "đang chờ"})`
        : p.status === "moved" ? `dời lúc nến ${at}${p.note.startsWith("dời sớm") ? ` · ${p.note}` : ""}`
          : p.status === "be" ? `về BE lúc nến ${at}`
            : p.status === "keep" ? `giữ · nến ${at}`
              : p.status === "skip" ? `mới vào, chưa kéo · nến ${at}`
                : p.status === "now" ? `lúc EA khởi động ${at}` : "";
  return (
    <div className={`easl-row ${noSl || p.status === "wait" ? "easl-row-warn" : ""}`}>
      <span className="easl-icon">{icon}</span>
      <span className="easl-no mono">{p.no}</span>
      <span className="easl-sym"><b>{shortSymbol(p.symbol)}</b> {p.side === "buy" ? "Buy" : "Sell"}</span>
      <span className="easl-sl mono">{p.marker ? "" : `SL ${px(p.sl)}`}</span>
      <span className={`easl-be ${p.be ? "text-win" : ""}`}>{p.marker ? "" : p.be ? "đã BE" : "chưa BE"}</span>
      <span className="easl-what">{what}</span>
      <EaNext p={p} now={now} graceMin={graceMin} />
    </div>
  );
}

function EaAccount({ g, alarm, muted, onMute, onHide, watchOn, now, graceMin }) {
  const real = g.list.filter((p) => !p.marker);
  const last = Math.max(0, ...real.map((p) => p.bar));
  const tfs = [...new Set(g.list.map((p) => tfLabel(p.tf)).filter(Boolean))].join("/");
  const active = alarm && !alarm.okAt;
  return (
    <div className={`easl-acc ${active ? "easl-alarm" : ""}`}>
      <div className="easl-head">
        <b>{g.name}</b>
        <span className="easl-meta">
          {tfs ? `khung ${tfs} · ` : ""}{last ? `báo lúc nến ${vnTime(last * 1000, now)}` : "chưa có dòng nến"} · đã BE {real.filter((p) => p.be).length}/{g.list.length}
        </span>
        {active ? <span className="easl-warn">⚠️ EA chưa báo nến {vnTime(alarm.bar, now)}</span> : null}
        {watchOn ? (
          <button type="button" className={`easl-mute ${muted ? "on" : ""}`} onClick={onMute}
            title={muted ? "Đang không canh tài khoản này — bấm để canh lại" : "Bấm để thôi canh tài khoản này (vd tắt EA có chủ ý)"}>
            {muted ? <BellOff size={12} /> : <Bell size={12} />}{muted ? " không canh" : ""}
          </button>
        ) : null}
        <button type="button" className={`easl-mute ${watchOn ? "" : "easl-push"}`} onClick={onHide}
          title="Ẩn tài khoản này (test, demo…): không hiện ở đây, không lên tin sáng, không canh">
          <EyeOff size={12} /> Ẩn
        </button>
      </div>
      <div className="easl-rows">{g.list.map((p) => <EaRow key={p.key} p={p} now={now} graceMin={graceMin} />)}</div>
    </div>
  );
}

// Ô "Báo sau giờ đóng nến": nháp cục bộ, chỉ kẹp 3–120 và lưu khi rời ô / Enter. Kẹp + lưu theo từng
// phím thì không gõ nổi 10–29 (gõ "1" bị kẹp ngay thành 3, gõ tiếp "5" ra 35) và mỗi phím ghi cả
// khối cài đặt lên máy chủ. Xoá trắng / gõ không ra số thì giữ số cũ.
function GraceInput({ value, onCommit }) {
  const [text, setText] = useState(null);
  const commit = () => {
    if (text === null) return;
    const n = Math.round(Number(text));
    setText(null);
    if (text.trim() === "" || !Number.isFinite(n)) return;
    const v = Math.min(120, Math.max(3, n));
    if (v !== value) onCommit(v);
  };
  return (
    <input type="number" className="input input-inline" min={3} max={120} step={1} value={text ?? value}
      onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
  );
}

export function EaSlBody({ settings, onChange, resources, trades, data, vn }) {
  const cfg = watchCfg(settings.eaWatch);
  // cfg.mute đã gộp cả tài khoản ẩn (cho máy chủ) — lưu lại thì dùng danh sách "không canh" gốc
  const raw = (settings.eaWatch && Array.isArray(settings.eaWatch.mute)) ? settings.eaWatch.mute.map(String) : [];
  const setCfg = (patch) => onChange({ ...settings, eaWatch: { ...cfg, mute: raw, ...patch } });
  const pos = eaPositions(data, trades);
  const all = pos ? groupByAccount(pos, resources) : [];
  const groups = all.filter((g) => !cfg.hide.includes(g.login));
  const alarms = (data.watch && data.watch.alarms) || {};
  // Cảnh báo của tài khoản không còn lệnh nào trên bảng (vd lệnh vừa đóng) vẫn hiện cho biết
  const orphan = activeAlarms(data).filter(([login]) => !cfg.hide.includes(login) && !groups.some((g) => g.login === login));
  const now = Date.now();
  const toggleMute = (login) => setCfg({ mute: raw.includes(login) ? raw.filter((x) => x !== login) : [...raw, login] });
  const hideAcc = (login) => setCfg({ hide: [...cfg.hide, login] });
  const showAcc = (login) => setCfg({ hide: cfg.hide.filter((x) => x !== login) });
  const hiddenNames = cfg.hide.map((login) => {
    const g = all.find((x) => x.login === login);
    return { login, name: g ? g.name : mt5AccountName(login, resources, `#${login}`) };
  });
  // Giải thích + số phút canh chừng thu vào một nút: bảng SL là thứ cần xem, phải nằm ngay đầu trang (nhất là trên điện thoại)
  const [help, setHelp] = useState(() => readLocalUi("easlHelp", "") === "1");
  const toggleHelp = () => { const next = !help; setHelp(next); writeLocalUi("easlHelp", next ? "1" : ""); };
  return (
    <>
      <div className="easl-cfg">
        <span className="field-hint easl-upd">Cập nhật {data.at ? vnTime(data.at, now) : "—"} · tự tải lại mỗi phút</span>
        <button type="button" className="btn btn-ghost btn-xs" onClick={data.load}><RefreshCw size={12} /> Tải lại</button>
        <button type="button" className={`btn btn-ghost btn-xs easl-help-btn ${help ? "filter-toggle-on" : ""}`} onClick={toggleHelp} aria-expanded={help}>
          <HelpCircle size={12} /> Giải thích &amp; cài đặt
        </button>
      </div>
      {help ? (
        <div className="easl-help">
          <p className="plan-hint">
            SL của mọi lệnh EA đang quản, theo lần EA báo gần nhất (mỗi lần nến khung đóng) — như bảng 🛡 trên Telegram nhưng xem lúc nào cũng được.
            {" "}<b>Canh chừng EA</b> (công tắc góc trên): tài khoản có lệnh mà quá <b>{cfg.graceMin} phút</b> sau giờ đóng nến chưa thấy bảng SL thì bot
            báo <code>⚠️ EA CHƯA BÁO SL</code> vào nhóm MT5 — EA tắt, VPS treo, Algo Trading tắt, EA chưa nạp bản mới… EA báo lại thì tin tự sửa thành ✅.
            Cổ phiếu và khung dưới H1 không canh.
          </p>
          <p className="plan-hint">
            Cột <b>⏭</b> là giờ nến kế tiếp đóng — lúc EA sẽ dời/giữ SL — tính bằng cùng bảng phiên với EA v2.92: Forex, vàng, bạc, khí theo
            nến 17:00 New York; đồng, nhôm, niken, chì, kẽm theo phiên London 01:00; XPT, XPD, dầu theo phiên New York 18:00 (Brent T3–T6 20:00);
            crypto từ 0h UTC. Lệnh mới khớp thì EA bỏ qua nến đầu; riêng lệnh Limit đã chờ qua nến khác rồi mới khớp thì nến khớp đóng là EA kéo luôn. Tới giờ đó mà dòng của lệnh không đổi sang nến mới (cột hiện
            <code>⏳ chờ EA báo</code>) là EA và hệ thống lệch nhau. Rê chuột vào giờ để xem lệnh tính theo phiên nào.
          </p>
          <p className="plan-hint">
            <b>⏳ Lệnh chờ</b>: lệnh Limit chưa khớp cũng được EA trông. Nến chứa lúc đặt thì để yên, từ nến sau trở đi mỗi lần nến đóng EA tính SL theo
            2 nến gần nhất: tốt hơn SL đang đặt thì dời ngay trên lệnh chờ (lot giữ nguyên, nên khớp mà thua thì mất ít hơn 1R), đã qua giá chờ thì huỷ
            lệnh và báo Telegram. Lúc đặt mà SL theo nến đã qua giá chờ sẵn thì EA chỉ nhắc. Lệnh Stop và lệnh chưa có SL thì EA không đụng tới.
          </p>
          <Field label="Báo sau giờ đóng nến (phút)">
            <GraceInput value={cfg.graceMin} onCommit={(n) => setCfg({ graceMin: n })} />
          </Field>
        </div>
      ) : null}
      {orphan.map(([login, a]) => (
        <div key={login} className="easl-acc easl-alarm">
          <div className="easl-head"><b>{mt5AccountName(login, resources, `#${login}`)}</b><span className="easl-warn">⚠️ EA chưa báo nến {vnTime(a.bar, now)}</span></div>
        </div>
      ))}
      {!pos ? <p className="field-hint">{data.at ? "Không tải được dữ liệu EA — thử Tải lại." : "Đang tải…"}</p>
        : !groups.length ? <p className="field-hint">Không có lệnh EA đang mở (EA chỉ báo khi có lệnh; dữ liệu 3 ngày gần nhất).</p>
          : groups.map((g) => (
            <EaAccount key={g.login} g={g} alarm={alarms[g.login]} muted={raw.includes(g.login)} onMute={() => toggleMute(g.login)}
              onHide={() => hideAcc(g.login)} watchOn={cfg.enabled} now={now} graceMin={cfg.graceMin} />
          ))}
      {hiddenNames.length ? (
        <p className="field-hint easl-hidden">
          <Eye size={12} /> Đã ẩn: {hiddenNames.map((h, i) => (
            <span key={h.login}>{i ? " · " : ""}{h.name} <button type="button" className="plan-link" onClick={() => showAcc(h.login)}>hiện lại</button></span>
          ))}
        </p>
      ) : null}
      <PendingSection data={data} resources={resources} trades={trades} hide={cfg.hide} shown={groups.map((g) => g.login)} onHide={hideAcc} now={now} />
      <Mt5PlansSection resources={resources} pend={data.pend} now={now} />
      <ThinkTraderSl data={data} trades={trades} now={now} />
      <VnSlSection trades={trades} resources={resources} now={now} {...(vn || {})} />
      <EaStats trades={trades} resources={resources} />
    </>
  );
}

// ───────────── Đánh giá EA kéo SL ─────────────
// Lệnh đã đóng (có R) có lịch sử SL → nhóm theo cách kết thúc. Mục đích: xem thông số 2 nến (chưa BE) / 3 nến (đã BE)
// có hợp không — về BE rồi bị quét ở BE nhiều = khoá BE sớm; dời SL mà vẫn thua nhiều = SL kéo chưa đủ chặt…

const BUCKETS = [
  ["initial", "Chạm SL ban đầu", "chưa dời lần nào, thua"],
  ["movedLoss", "Đã dời SL, vẫn thua", "SL kéo chưa qua giá vào"],
  ["be", "Hòa vốn", "R trong khoảng ±0,3"],
  ["win", "Có lãi", "R trên +0,3"],
];
const bucketOf = (r, moves) => (r > 0.3 ? "win" : r >= -0.3 ? "be" : moves ? "movedLoss" : "initial");

export function eaStats(hists, trades, resources) {
  const byTicket = new Map((trades || []).filter((t) => t && t.ticket).map((t) => [String(t.ticket), t]));
  const items = [];
  for (const h of hists || []) {
    const t = h && byTicket.get(String(h.ticket));
    if (!t) continue;
    const res = computeResult(t);
    if (res.status !== "closed" || res.rr === null) continue;
    const f = histFacts(h);
    if (!f.candles) continue;
    items.push({ f, r: res.rr, bucket: bucketOf(res.rr, f.moves), account: t.account || mt5AccountName(h.login, resources, h.accountName) });
  }
  const avg = (list, fn) => (list.length ? list.reduce((a, x) => a + fn(x), 0) / list.length : null);
  const sum = (list) => {
    const reached = list.filter((x) => x.f.reachedBe);
    const bars = list.filter((x) => x.f.barsToBe !== null);
    return {
      n: list.length, avgR: avg(list, (x) => x.r), avgMoves: avg(list, (x) => x.f.moves),
      beRate: list.length ? reached.length / list.length : null, avgBars: avg(bars, (x) => x.f.barsToBe), barsN: bars.length,
      stoppedAtBe: reached.filter((x) => x.bucket === "be").length,
      buckets: Object.fromEntries(BUCKETS.map(([k]) => {
        const b = list.filter((x) => x.bucket === k);
        return [k, { n: b.length, avgR: avg(b, (x) => x.r) }];
      })),
    };
  };
  const names = [...new Set(items.map((x) => x.account))].sort();
  return { all: sum(items), byAccount: names.map((name) => ({ name, ...sum(items.filter((x) => x.account === name)) })) };
}

const pct = (v) => (v === null ? "—" : `${Math.round(v * 100)}%`);
const num1 = (v) => (v === null ? "—" : String(Number(v.toFixed(1))).replace(".", ","));

function EaStats({ trades, resources }) {
  const [open, setOpen] = useState(false);
  const [hists, setHists] = useState(null);
  useEffect(() => {
    if (open && hists === null) safeList(SL_HIST_PREFIX).then((r) => setHists(r ? r.map((x) => x.value).filter(Boolean) : []));
  }, [open, hists]);
  const st = useMemo(() => (hists ? eaStats(hists, trades, resources) : null), [hists, trades, resources]);
  const a = st && st.all;
  return (
    <details className="easl-stats" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>📊 Đánh giá EA kéo SL</summary>
      {!st ? <p className="field-hint">Đang tải lịch sử SL…</p> : !a.n ? (
        <p className="field-hint">Chưa có lệnh đã đóng nào có lịch sử SL. Lịch sử bắt đầu lưu từ 08/11/2026 (bảng SL của EA v2.91) — sau vài tuần lệnh mới đóng sẽ đủ để xem.</p>
      ) : (
        <>
          <p className="easl-stat-line">
            <b>{a.n}</b> lệnh · tới BE <b>{pct(a.beRate)}</b>
            {a.avgBars !== null ? <> · trung bình <b>{num1(a.avgBars)}</b> nến tới BE</> : null}
            {" "}· dời SL trung bình {num1(a.avgMoves)} lần · về BE rồi bị quét ở BE: <b>{a.stoppedAtBe}</b>
          </p>
          {/* Bọc khung cuộn ngang: bảng 6 cột bên dưới rộng hơn màn hình điện thoại, không bọc thì cả trang bị đẩy ngang. */}
          <div className="easl-table-wrap">
          <table className="easl-table">
            <thead><tr><th>Kết thúc</th><th className="num">Lệnh</th><th className="num">R trung bình</th></tr></thead>
            <tbody>
              {BUCKETS.map(([k, label, hint]) => (
                <tr key={k}>
                  <td>{label} <small className="field-hint">— {hint}</small></td>
                  <td className="num">{a.buckets[k].n}</td>
                  <td className={`num ${a.buckets[k].avgR > 0 ? "text-win" : a.buckets[k].avgR < 0 ? "text-loss" : ""}`}>{fmtR(a.buckets[k].avgR)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          {st.byAccount.length > 1 ? (
            <div className="easl-table-wrap">
            <table className="easl-table">
              <thead><tr><th>Tài khoản</th><th className="num">Lệnh</th><th className="num">Tới BE</th><th className="num">Nến tới BE</th><th className="num">Bị quét ở BE</th><th className="num">R TB</th></tr></thead>
              <tbody>
                {st.byAccount.map((x) => (
                  <tr key={x.name}>
                    <td>{x.name}</td><td className="num">{x.n}</td><td className="num">{pct(x.beRate)}</td>
                    <td className="num">{num1(x.avgBars)}</td><td className="num">{x.stoppedAtBe}</td>
                    <td className={`num ${x.avgR > 0 ? "text-win" : x.avgR < 0 ? "text-loss" : ""}`}>{fmtR(x.avgR)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          ) : null}
          <p className="field-hint" style={{ marginTop: 8 }}>
            Nến tới BE chỉ tính lệnh có lịch sử từ nến đầu ({a.barsN} lệnh). Về BE rồi bị quét ở BE nhiều → khoá BE sớm (thử thêm nến trước BE);
            dời SL mà vẫn thua nhiều → SL kéo còn xa giá. Chi tiết từng lệnh: mở lệnh trong Nhật ký → mục Lịch sử SL.
          </p>
        </>
      )}
    </details>
  );
}

// ───────────── Lịch sử SL trong chi tiết lệnh ─────────────

function histText(e, px) {
  if (e.st === "moved") return `dời ${px(e.old)} → ${px(e.nw)}${e.note && e.note.startsWith("dời sớm") ? ` (${e.note})` : ""}`;
  if (e.st === "be") return `về BE ${px(e.old)} → ${px(e.nw)}`;
  if (e.st === "keep") return `giữ ${px(e.old)}`;
  if (e.st === "skip") return `mới vào, chưa kéo · SL ${px(e.old)}`;
  if (e.st === "wait") return `chưa dời được (${e.note || "đang chờ"}) · SL ${px(e.old)}, sẽ dời → ${px(e.nw)}`;
  if (e.st === "closed") return `EA đóng lệnh (${e.note || "giá vượt SL mới"})`;
  if (e.st === "now") return `EA khởi động · SL ${px(e.old)}`;
  return "";
}

// Lịch sử SL (slHist) của một lệnh theo ticket — undefined = đang tải, null = không có. Dùng ở chi tiết lệnh
// và khung "Lịch sử dời SL" cạnh form lệnh.
export function useSlHist(trade, resources) {
  const ticket = String((trade && trade.ticket) || "");
  const account = (trade && trade.account) || "";
  const [h, setH] = useState(undefined);
  useEffect(() => {
    let alive = true;
    if (!ticket) { setH(null); return undefined; }
    (async () => {
      const acc = ((resources && resources.accounts) || []).find((a) => a && a.name === account);
      const login = acc ? digitsOnly(acc.mt5Login) : "";
      let v = login ? await safeGet(`${SL_HIST_PREFIX}${login}:${ticket}`, null) : null;
      if (!v) {
        const list = await safeList(SL_HIST_PREFIX);
        v = (list || []).map((x) => x.value).find((x) => x && String(x.ticket) === ticket) || null;
      }
      if (alive) setH(v && Array.isArray(v.entries) && v.entries.length ? v : null);
    })();
    return () => { alive = false; };
  }, [ticket, account, resources]);
  return h;
}

export { dt as slTime, histText as slHistText };

export function SlHistoryGroup({ trade, resources }) {
  const h = useSlHist(trade, resources);
  const [all, setAll] = useState(false);
  if (!h) return null;
  const f = histFacts(h);
  const px = (v) => (v > 0 ? Number(v).toFixed(h.digits || 5) : "—");
  const buy = h.side !== "sell";
  const beyond = (sl) => h.open > 0 && sl > 0 && (buy ? sl >= h.open : sl <= h.open);
  const entries = h.entries;
  const shown = all ? entries : entries.slice(-12);
  const be = f.reachedBe ? (f.barsToBe ? `về BE sau ${f.barsToBe} nến` : "đã về BE") : "chưa về BE";
  return (
    <DetailGroup title="Lịch sử SL (EA)">
      <p className="easl-hist-sum">
        Dời <b>{f.moves}</b> lần · {be} · SL {px(f.firstSl)} → <b>{px(f.lastSl)}</b>
        {f.closedByEa ? " · EA đóng lệnh" : ""}
        {h.openedAt ? <span className="field-hint"> · vào {dt(h.openedAt)}{h.closedAt ? ` · đóng ${dt(h.closedAt)}` : ""}</span> : null}
      </p>
      <div className="easl-hist">
        {entries.length > shown.length ? <button type="button" className="plan-link" onClick={() => setAll(true)}>… {entries.length - shown.length} nến trước — xem hết</button> : null}
        {shown.map((e) => (
          <div key={e.bar} className="easl-hist-row">
            <span className="easl-hist-time">{dt(e.bar)}{e.tf ? ` ${tfLabel(e.tf)}` : ""}</span>
            <span>{SL_ICON[e.st] || "•"} {histText(e, px)}{e.st !== "closed" && beyond(slAfter(e)) ? <small className="text-win"> · đã BE</small> : null}</span>
          </div>
        ))}
      </div>
    </DetailGroup>
  );
}

// Trang riêng "SL hiện tại (EA)" (menu Theo dõi) — công tắc canh chừng EA ở đầu trang
export function EaSlPage({ settings, onChange, resources, trades, vn }) {
  const data = useEaData(true);
  const cfg = watchCfg(settings.eaWatch);
  return (
    <div className="reminders-page">
      <div className="reminders-page-head easl-page-head">
        <h2 style={{ fontSize: 19 }}>SL hiện tại (EA)</h2>
        <span className="easl-page-sum">{eaSummary(data, trades, resources, settings)}</span>
        <span className="easl-page-sw">
          <span className="field-hint">Canh chừng EA</span>
          <Switch checked={cfg.enabled} onChange={(v) => onChange({ ...settings, eaWatch: { ...(settings.eaWatch || {}), enabled: v } })}
            title={cfg.enabled ? "Đang canh — bấm để tắt" : "Đang tắt — bấm để bật"} />
        </span>
      </div>
      <EaSlBody settings={settings} onChange={onChange} resources={resources} trades={trades} data={data} vn={vn} />
    </div>
  );
}
