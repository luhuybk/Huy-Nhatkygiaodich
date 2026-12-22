// Bìa còng: in lệnh ra giấy để cất và xem lại. Mỗi lệnh đã đóng = MỘT tờ A4 dọc (đủ ảnh vào + ảnh thoát),
// nằm trong ĐÚNG MỘT bìa → không in trùng; web nhớ tờ nào đã in, mã nào chưa → không in sót.
//
// Bốn bìa, xét theo thứ tự ưu tiên (lệnh dính nhiều bìa thì vào bìa đứng trước):
//   D  Lỗi       đã ghi lỗi (setup, tâm lý, vào / giữ / thoát lệnh), xếp "Giao dịch Tồi", hoặc một trụ chấm thấp
//   B  Home-run  từ +2R, hoặc đã tick 🚀
//   C  Lỗ đủ     từ −0,8R trở xuống mà không dính lỗi nào — thua đúng luật
//   A  Thường    phần còn lại (thắng nhỏ, thua nhỏ, hoà)
// Lỗi đứng trước Home-run: lệnh thắng lớn mà đánh sai luật là lệnh nguy hiểm nhất, phải nằm ở bìa Lỗi.
//
// copies = "all": bìa A thành "Tất cả" (đủ mọi lệnh), lệnh thuộc B / C / D in thêm một tờ cho bìa đó.
import { avgPillarScore, computeResult, dateKey, todayStr, uid } from "./helpers.js";
import { accountCodePrefix, parseTradeCode } from "./tradeCode.js";
import { hasAnyError, printableImage, setupErrorNames } from "./printTrades.js";

export const BINDER_CFG = { hrR: 2, lossR: 0.8, starMax: 3, copies: "one" };
export const BINDER_IDS = ["A", "B", "C", "D"];
const META = {
  A: { name: "Thường", color: "#64748b" },
  B: { name: "Home-run", color: "#2e8b57" },
  C: { name: "Lỗ đủ", color: "#b45309" },
  D: { name: "Lỗi", color: "#c0392b" },
};
const vn = (n) => String(n).replace(".", ",");

export function binderInfo(id, cfg) {
  const c = { ...BINDER_CFG, ...(cfg || {}) };
  const all = c.copies === "all";
  const rule = {
    A: all ? "mọi lệnh đã đóng" : "không thuộc B, C, D",
    B: `từ +${vn(c.hrR)}R, hoặc tick 🚀`,
    C: `từ −${vn(c.lossR)}R trở xuống, không dính lỗi`,
    D: `có ghi lỗi (setup, tâm lý, vào / thoát), “Tồi”, hoặc 1 trụ từ ${c.starMax}★ trở xuống`,
  }[id];
  return { id, ...META[id], name: id === "A" && all ? "Tất cả" : META[id].name, rule };
}

const PILLARS = [["ratingKnowledge", "Kiến thức"], ["ratingSkill", "Kỹ năng"], ["ratingRisk", "Quản trị vốn"], ["ratingPsychology", "Tâm lý"]];
// Các ô chọn sẵn cũng là lời tự nhận lỗi: Tâm lý chọn gì khác "Không lỗi" là có lỗi; Vào / Giữ / Thoát chọn
// "Bốc đồng", "Quá muộn", "Thoát chậm"… là có lỗi. Danh sách do người dùng tự sửa ở Tài nguyên nên dò theo chữ;
// mục tự thêm mà không có chữ nào dưới đây thì coi là không lỗi.
const CLEAN_MIND = /^(không lỗi|không có|không|tốt|ổn|bình thường|bình tĩnh)/i;
const BAD_MOVE = /quá sớm|quá muộn|bốc đồng|ra xa|muốn thoát|cảm tính|sợ|chậm|sai|đuổi giá|fomo/i;
function selfReported(t) {
  const out = [];
  if (/^sai/i.test(String(t.setupNote || "").trim())) out.push(String(t.setupNote).trim());
  const mind = String(t.psychology || "").trim();
  if (mind && !CLEAN_MIND.test(mind)) out.push(`Tâm lý: ${mind}`);
  [t.entrySkill, t.inTradeSkill, t.exitSkill].forEach((v) => { const s = String(v || "").trim(); if (s && BAD_MOVE.test(s)) out.push(s); });
  return out;
}

// Lệnh thuộc bìa nào và VÌ SAO (in luôn lý do lên tờ giấy). errors = bộ lỗi setup, để đổi id thành tên.
export function classifyTrade(t, cfg, errors) {
  const c = { ...BINDER_CFG, ...(cfg || {}) };
  const rr = computeResult(t).rr;
  const why = [];
  if (hasAnyError(t)) {
    const names = setupErrorNames(t, errors);
    if (names.length) why.push(`Lỗi setup: ${names.join(", ")}`);
    else if ((t.setupErrors || []).length) why.push("Có lỗi setup");
    if (t.hasMistake) why.push("Lỗi thực thi");
  }
  why.push(...selfReported(t));
  PILLARS.forEach(([k, label]) => { const v = Number(t[k]) || 0; if (v > 0 && v <= c.starMax) why.push(`${label} ${v}★`); });
  if (String(t.tradeGrade || "").startsWith("toi")) why.push("Giao dịch Tồi");
  if (why.length) return { id: "D", why };
  if (rr !== null && rr >= c.hrR) return { id: "B", why: [] };
  if (t.homeRun) return { id: "B", why: ["Đã tick 🚀 home-run"] };
  if (rr !== null && rr <= -c.lossR) return { id: "C", why: ["Lỗ đủ mà không ghi lỗi nào"] };
  return { id: "A", why: [] };
}

export function requiredBinders(t, cfg, errors) {
  const { id } = classifyTrade(t, cfg, errors);
  return (cfg || {}).copies === "all" && id !== "A" ? ["A", id] : [id];
}

// ---- Dấu vân tay nội dung tờ giấy ------------------------------------------------------------
// So lúc in với bây giờ để biết tờ giấy còn đúng không. Chia bốn phần để nói được ĐÃ ĐỔI GÌ. Chỉ lấy
// thứ người đọc quan tâm: phí, spread, giờ EA cập nhật… không tính, không thì ngày nào cũng báo "phải in lại".
export const NOTE_FIELDS = [
  ["homeRunNote", "🚀 Vì sao chạy mạnh"], ["mistakeNote", "⚠ Lỗi"], ["lessonNote", "Bài học"], ["entryReason", "Lý do vào lệnh"],
  ["setupNote", "Nhận xét setup"], ["setupVariantNote", "Biến thể setup"], ["riskActionReason", "Quản trị vốn"], ["inTradeNote", "Trong lệnh"],
  ["psychologyNote", "Tâm lý"], ["skillNote", "Kỹ năng"], ["reviewNote", "Nhận xét"], ["reviewReason", "📌 Vì sao nhìn lại"], ["lateReviewNote", "Nhìn lại sau"],
];
const clean = (v) => String(v === null || v === undefined ? "" : v).replace(/^[\s•*–-]+/gm, "").replace(/\s+/g, " ").trim();
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
const SIG_PARTS = ["ghi chú", "chấm sao / lỗi", "ảnh", "thông tin lệnh"];
export function sheetSig(t) {
  return [
    NOTE_FIELDS.map(([f]) => clean(t[f])).join("|"),
    [...PILLARS.map(([k]) => Number(t[k]) || 0), t.tradeGrade || "", t.hasMistake ? 1 : 0, t.homeRun ? 1 : 0, ...(t.setupErrors || []).slice().sort()].join("|"),
    [printableImage(t.entryImage, t.entryLink) || "", printableImage(t.exitImage, t.exitLink) || ""].join("|"),
    [String(t.symbol || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase(), t.direction || "", t.setup || "", t.timeframe || "", t.entryDate || "", t.exitDate || ""].join("|"),
  ].map(hash).join(".");
}
// Tờ đã in (log) khác lệnh hiện tại ở đâu. [] = tờ giấy còn đúng.
export function sheetChanges(log, t) {
  if (!log) return [];
  const out = [];
  const a = String(log.sig || "").split("."); const b = sheetSig(t).split(".");
  SIG_PARTS.forEach((name, i) => { if (a[i] !== b[i]) out.push(name); });
  const rr = computeResult(t).rr;
  if ((log.r === null || log.r === undefined) !== (rr === null) || (rr !== null && Math.abs(Number(log.r) - rr) >= 0.1)) out.push("số R");
  if (log.code && t.code && log.code !== t.code) out.push(`mã (giấy ghi ${log.code})`);
  return out;
}

// Còn thiếu gì thì chưa nên in: in xong mới dán ảnh / chấm sao là phải in lại tờ khác.
export function sheetLacks(t) {
  const out = [];
  if (!printableImage(t.entryImage, t.entryLink)) out.push("ảnh vào");
  if (!printableImage(t.exitImage, t.exitLink)) out.push("ảnh thoát");
  if (avgPillarScore(t) === null && !t.tradeGrade) out.push("chấm sao");
  return out;
}

// ---- Sổ ghi nhớ đã in (khoá "printBinder" trên máy chủ) ----------------------------------------
// items: { idLệnh: { A: { at, sig, r, code, b (lượt in), n (in lần mấy) } } }
// skip:  { idLệnh: "A" }  — các bìa mà lệnh này được quyết định KHÔNG in
// batches: các lượt in gần nhất, để huỷ ghi nhớ hoặc in lại cả lượt khi kẹt giấy
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
export function normalizeBinder(raw) {
  const v = obj(raw);
  const cfg = { ...BINDER_CFG, ...obj(v.cfg) };
  ["hrR", "lossR", "starMax"].forEach((k) => { const n = Number(cfg[k]); cfg[k] = Number.isFinite(n) && n > 0 ? n : BINDER_CFG[k]; });
  if (cfg.copies !== "all") cfg.copies = "one";
  return { v: 1, cfg, items: obj(v.items), skip: obj(v.skip), batches: Array.isArray(v.batches) ? v.batches.filter((b) => b && b.id && Array.isArray(b.list)) : [] };
}
export const KEEP_BATCHES = 10;

const logOf = (t, extra) => {
  const rr = computeResult(t).rr;
  return { sig: sheetSig(t), r: rr === null ? null : Math.round(rr * 100) / 100, code: t.code || "", ...extra };
};

// rows: [{ t, b, from }] — những tờ đã ra giấy tử tế. `from` = bìa đang giữ tờ cũ (in lại để chuyển bìa):
// tờ cũ coi như đã rút bỏ. Bản ghi cũ cất trong lượt in (prev) để huỷ lượt thì trả lại đúng như trước.
export function markPrinted(state, rows) {
  if (!rows.length) return state;
  const id = uid();
  const items = { ...state.items };
  const skip = { ...state.skip };
  const by = {};
  const prev = {};
  rows.forEach(({ t, b, from }) => {
    const cur = obj(items[t.id]);
    if (Object.keys(obj(state.items[t.id])).length) prev[t.id] = state.items[t.id];
    const old = cur[b] || (from && cur[from]) || null;
    const next = { ...cur };
    if (from && from !== b) delete next[from];
    next[b] = logOf(t, { at: todayStr(), b: id, n: ((old && old.n) || 0) + 1 });
    items[t.id] = next;
    if (skip[t.id]) { const left = skip[t.id].replace(b, ""); if (left) skip[t.id] = left; else delete skip[t.id]; }
    by[b] = (by[b] || 0) + 1;
  });
  const batch = { id, at: new Date().toISOString(), n: rows.length, by, list: rows.map(({ t, b }) => [t.id, b]), prev };
  return { ...state, items, skip, batches: [batch, ...state.batches].slice(0, KEEP_BATCHES) };
}

// Bấm nhầm "đã in" → các tờ của lượt đó về lại như trước khi in. Tờ đã in lại ở lượt sau thì không đụng.
export function undoBatch(state, batchId) {
  const batch = state.batches.find((b) => b.id === batchId);
  if (!batch) return state;
  const items = { ...state.items };
  const prev = obj(batch.prev);
  batch.list.forEach(([id, b]) => {
    const cur = obj(items[id]);
    if (!cur[b] || cur[b].b !== batchId) return;
    const next = { ...cur };
    delete next[b];
    Object.entries(obj(prev[id])).forEach(([k, log]) => { if (!next[k]) next[k] = log; });
    if (Object.keys(next).length) items[id] = next; else delete items[id];
  });
  return { ...state, items, batches: state.batches.filter((b) => b.id !== batchId) };
}

// Tờ cũ vẫn dùng: đã chuyển sang bìa mới bằng tay, hoặc chấp nhận tờ cũ dù web đã sửa thêm.
export function keepSheet(state, unit) {
  const cur = obj(state.items[unit.t.id]);
  const from = unit.status === "move" ? unit.from : unit.b;
  if (!cur[from]) return state;
  const { [from]: log, ...rest } = cur;
  return { ...state, items: { ...state.items, [unit.t.id]: { ...rest, [unit.b]: { ...log, ...logOf(unit.t, {}) } } } };
}

// Tờ dư (bìa không còn cần) hoặc tờ của lệnh đã xoá: đã rút ra bỏ.
export function dropSheet(state, tradeId, b) {
  const cur = obj(state.items[tradeId]);
  const { [b]: _gone, ...rest } = cur;
  const items = { ...state.items };
  if (Object.keys(rest).length) items[tradeId] = rest; else delete items[tradeId];
  return { ...state, items };
}

export function setSkip(state, units, on) {
  const skip = { ...state.skip };
  units.forEach(({ t, b }) => {
    const cur = (skip[t.id] || "").replace(b, "");
    const next = on ? cur + b : cur;
    if (next) skip[t.id] = next; else delete skip[t.id];
  });
  return { ...state, skip };
}

// ---- Tình trạng từng tờ ------------------------------------------------------------------------
// Một "đơn vị" = một tờ giấy phải có (lệnh × bìa).
//   done    đã in, còn đúng            wait   chờ in            blocked  chờ, nhưng còn thiếu ảnh / chấm sao
//   skip    quyết định không in        stale  đã in rồi web sửa thêm
//   move    đã in nhưng giờ thuộc bìa khác (from → b)            extra    tờ dư, rút bỏ
export function tradeUnits(t, state, errors) {
  const cfg = state.cfg;
  const logs = obj(state.items[t.id]);
  const { id: main, why } = classifyTrade(t, cfg, errors);
  const need = cfg.copies === "all" && main !== "A" ? ["A", main] : [main];
  const spare = Object.keys(logs).filter((b) => !need.includes(b));
  const lacks = sheetLacks(t);
  const units = need.map((b) => {
    const base = { t, b, main, why, log: logs[b] || null, changes: [], lacks };
    if (logs[b]) { const changes = sheetChanges(logs[b], t); return { ...base, changes, status: changes.length ? "stale" : "done" }; }
    if (spare.length) { const from = spare.shift(); return { ...base, from, log: logs[from], changes: sheetChanges(logs[from], t), status: "move" }; }
    if (String(state.skip[t.id] || "").includes(b)) return { ...base, status: "skip" };
    return { ...base, status: lacks.length ? "blocked" : "wait" };
  });
  spare.forEach((b) => units.push({ t, b, main, why, log: logs[b], changes: [], lacks, status: "extra" }));
  return units;
}

const RANK = { move: 6, extra: 5, stale: 4, blocked: 3, wait: 2, skip: 1, done: 0 };
const codeKey = (t) => parseTradeCode(t.code) || { prefix: "~", yy: "99", num: 1e9, sub: 0 };

export function binderReport({ trades, state, accounts, errors }) {
  const order = new Map();
  (accounts || []).forEach((a) => { const p = accountCodePrefix(a); if (!order.has(p)) order.set(p, order.size); });
  const rank = (p) => (order.has(p) ? order.get(p) : 900);
  const cmp = (x, y) => {
    const a = codeKey(x); const b = codeKey(y);
    return a.yy.localeCompare(b.yy) || rank(a.prefix) - rank(b.prefix) || a.prefix.localeCompare(b.prefix) || a.num - b.num || a.sub - b.sub;
  };
  const list = (trades || []).filter((t) => t && t.id);
  const alive = new Set(list.map((t) => t.id));
  const units = [];
  const cells = new Map();
  list.forEach((t) => {
    const k = codeKey(t);
    const closed = computeResult(t).status === "closed";
    const mine = closed ? tradeUnits(t, state, errors) : [];
    units.push(...mine);
    const g = `${k.prefix}-${k.yy}`;
    if (!cells.has(g)) cells.set(g, { key: g, prefix: k.prefix, yy: k.yy, max: 0, by: new Map(), accounts: new Map(), closed: 0, open: 0 });
    const group = cells.get(g);
    group.max = Math.max(group.max, k.num < 1e9 ? k.num : 0);
    if (!group.by.has(k.num)) group.by.set(k.num, []);
    const main = mine.find((u) => u.b === u.main) || mine[0] || null;
    const status = !closed ? "open" : mine.reduce((s, u) => (RANK[u.status] > RANK[s] ? u.status : s), "done");
    group.by.get(k.num).push({ t, sub: k.sub, binder: main ? main.main : "", status, units: mine });
    group.accounts.set(t.account || "—", (group.accounts.get(t.account || "—") || 0) + 1);
    if (closed) group.closed += 1; else group.open += 1;
  });
  units.sort((a, b) => (a.b === b.b ? cmp(a.t, b.t) : a.b.localeCompare(b.b)));
  const groups = [...cells.values()]
    .sort((a, b) => b.yy.localeCompare(a.yy) || rank(a.prefix) - rank(b.prefix) || a.prefix.localeCompare(b.prefix))
    .map((g) => ({ ...g, accounts: [...g.accounts.keys()], printed: [...g.by.values()].flat().filter((c) => c.units.some((u) => u.log)).length }));
  const of = (s) => units.filter((u) => u.status === s);
  const binders = BINDER_IDS.map((id) => {
    const mine = units.filter((u) => u.b === id && u.status !== "extra");
    const n = (s) => mine.filter((u) => u.status === s).length;
    return { ...binderInfo(id, state.cfg), total: mine.length, printed: n("done") + n("stale"), wait: n("wait"), blocked: n("blocked"), skip: n("skip"), move: n("move") };
  });
  // Lệnh đã xoá khỏi nhật ký mà giấy vẫn nằm trong bìa
  const ghosts = Object.entries(state.items).filter(([id]) => !alive.has(id))
    .flatMap(([id, logs]) => Object.entries(obj(logs)).map(([b, log]) => ({ id, b, code: (log && log.code) || "?", at: log && log.at })));
  return {
    units, binders, groups, ghosts, cmp,
    wait: of("wait"), blocked: of("blocked"), stale: of("stale"), move: of("move"), extra: of("extra"), skip: of("skip"),
    printed: units.filter((u) => u.log && u.status !== "extra").length,
    closed: new Set(units.map((u) => u.t.id)).size,
  };
}

export const unitKey = (u) => `${u.t.id}:${u.b}`;
export const closedBefore = (units, day) => units.filter((u) => day && dateKey(u.t) < day);

// Lượt in tiếp theo: lấy lệnh đóng cũ nhất trước (in tới đâu là xong hẳn tới đó), rồi xếp theo bìa + mã để
// xấp giấy ra máy đã gom sẵn từng bìa.
export function nextBatch(units, size, cmp) {
  return [...units]
    .sort((x, y) => dateKey(x.t).localeCompare(dateKey(y.t)) || cmp(x.t, y.t)).slice(0, size)
    .sort((x, y) => x.b.localeCompare(y.b) || cmp(x.t, y.t));
}

// Vị trí tai màu ở mép giấy theo tài khoản: theo thứ tự ở trang Tài khoản, tài khoản chung mã thì chung chỗ.
export function prefixSlots(accounts) {
  const m = new Map();
  (accounts || []).forEach((a) => { const p = accountCodePrefix(a); if (!m.has(p)) m.set(p, m.size); });
  return (t) => { const p = (parseTradeCode(t && t.code) || {}).prefix; return m.has(p) ? m.get(p) : m.size; };
}
