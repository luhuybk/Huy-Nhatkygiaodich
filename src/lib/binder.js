// Bìa còng: in lệnh ra giấy để cất và xem lại. Mỗi lệnh đã đóng = một bộ 3 trang A4 NGANG, in một mặt:
//   trang 1 thông tin lệnh + ghi chú · trang 2 ảnh vào lệnh · trang 3 ảnh thoát lệnh
// Mỗi tài khoản có 4 bìa riêng, bộ giấy của một lệnh nằm trong ĐÚNG MỘT bìa → không in trùng. Web nhớ tới
// từng TRANG: tờ nào kẹt hay thất lạc thì chỉ in lại đúng tờ đó → không in sót.
//
// Bốn bìa, xét theo thứ tự ưu tiên (lệnh dính nhiều bìa thì vào bìa đứng trước). Dữ liệu ghi bằng chữ A–D, còn
// màn hình và giấy ghi bằng SỐ 1–4, vì chữ D trùng với mã của tài khoản Trading - Dài (D-26-001).
//   4 (D)  Lỗi       đã ghi lỗi (setup, tâm lý, vào / giữ / thoát lệnh), xếp "Giao dịch Tồi", hoặc một trụ chấm thấp
//   2 (B)  Home-run  từ +2R, hoặc đã tick 🚀
//   3 (C)  Lỗ đủ     từ −0,8R trở xuống mà không dính lỗi nào — thua đúng luật
//   1 (A)  Thường    phần còn lại (thắng nhỏ, thua nhỏ, hoà)
// Lỗi đứng trước Home-run: lệnh thắng lớn mà đánh sai luật là lệnh nguy hiểm nhất, phải nằm ở bìa Lỗi.
//
// copies = "all": bìa 1 thành "Tất cả" (đủ mọi lệnh), lệnh thuộc bìa 2 / 3 / 4 in thêm một bộ cho bìa đó.
import { avgPillarScore, computeResult, dateKey, todayStr, uid } from "./helpers.js";
import { parseTradeCode } from "./tradeCode.js";
import { hasAnyError, printableImage, setupErrorNames } from "./printTrades.js";

export const BINDER_CFG = { hrR: 2, lossR: 0.8, starMax: 3, copies: "one" };
export const BINDER_IDS = ["A", "B", "C", "D"];
const META = {
  A: { no: 1, name: "Thường", color: "#64748b" },
  B: { no: 2, name: "Home-run", color: "#2e8b57" },
  C: { no: 3, name: "Lỗ đủ", color: "#b45309" },
  D: { no: 4, name: "Lỗi", color: "#c0392b" },
};
const vn = (n) => String(n).replace(".", ",");

export function binderInfo(id, cfg) {
  const c = { ...BINDER_CFG, ...(cfg || {}) };
  const all = c.copies === "all";
  const rule = {
    A: all ? "mọi lệnh đã đóng" : "không thuộc bìa 2, 3, 4",
    B: `từ +${vn(c.hrR)}R, hoặc tick 🚀`,
    C: `từ −${vn(c.lossR)}R trở xuống, không dính lỗi`,
    D: `có ghi lỗi (setup, tâm lý, vào / thoát), “Tồi”, hoặc 1 trụ từ ${c.starMax}★ trở xuống`,
  }[id];
  const name = id === "A" && all ? "Tất cả" : META[id].name;
  return { id, ...META[id], name, rule, label: `Bìa ${META[id].no} · ${name}` };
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
  [["Vào", t.entrySkill], ["Trong lệnh", t.inTradeSkill], ["Thoát", t.exitSkill]].forEach(([k, v]) => { const s = String(v || "").trim(); if (s && BAD_MOVE.test(s)) out.push(`${k}: ${s}`); });
  return out;
}

// Lệnh thuộc bìa nào và VÌ SAO (in luôn lý do lên trang 1). errors = bộ lỗi setup, để đổi id thành tên.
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

// ---- Ba trang của một lệnh ---------------------------------------------------------------------
// Vào và thoát chung một ảnh (lệnh đóng ngay trong nến vào) thì trang 3 sẽ y hệt trang 2 → chỉ in trang 2, ghi
// cả hai mốc giờ. Chưa có ảnh thì chưa có trang đó; dán ảnh vào sau, web nhắc in thêm đúng trang ấy.
const entryPic = (t) => printableImage(t.entryImage, t.entryLink) || "";
const exitPic = (t) => printableImage(t.exitImage, t.exitLink) || "";
export const samePicture = (t) => !!entryPic(t) && entryPic(t) === exitPic(t);
export const pageName = (t, p) => (p === 1 ? "Thông tin" : samePicture(t) ? "Vào và thoát lệnh" : p === 2 ? "Vào lệnh" : "Thoát lệnh");
// Số trang in trên giấy ("trang 2/3") giữ cố định dù còn thiếu ảnh, để nhìn giấy biết bộ này thiếu trang nào.
export const pageTotal = (t) => (samePicture(t) ? 2 : 3);
export const pagesOf = (t) => [1, ...(entryPic(t) ? [2] : []), ...(exitPic(t) && !samePicture(t) ? [3] : [])];
// Đổi "trang bị ảnh hưởng" thành trang có thật của lệnh này (trang gộp thì việc của trang 3 nằm ở trang 2).
const realPages = (t, pages) => { const want = pages.map((p) => (p === 3 && samePicture(t) ? 2 : p)); return pagesOf(t).filter((p) => want.includes(p)); };

// ---- Dấu vân tay nội dung giấy -----------------------------------------------------------------
// So lúc in với bây giờ để biết giấy còn đúng không. Chia theo phần để nói được ĐÃ ĐỔI GÌ và phải in lại TRANG
// NÀO: sửa ghi chú thì chỉ trang 1. Chỉ lấy thứ người đọc quan tâm: phí, spread, giờ EA cập nhật… không tính,
// không thì ngày nào cũng báo "phải in lại". Ghi chú "Nhìn lại" cũng không tính: đọc giấy xong mới ghi thì đương nhiên
// giấy chưa có.
export const NOTE_FIELDS = [
  ["homeRunNote", "🚀 Vì sao chạy mạnh"], ["mistakeNote", "⚠ Lỗi"], ["lessonNote", "Bài học"], ["entryReason", "Lý do vào lệnh"],
  ["setupNote", "Nhận xét setup"], ["setupVariantNote", "Biến thể setup"], ["riskActionReason", "Quản trị vốn"], ["inTradeNote", "Trong lệnh"],
  ["psychologyNote", "Tâm lý"], ["skillNote", "Kỹ năng"], ["reviewNote", "Nhận xét"], ["reviewReason", "📌 Vì sao nhìn lại"],
];
const clean = (v) => String(v === null || v === undefined ? "" : v).replace(/^[\s•*–-]+/gm, "").replace(/\s+/g, " ").trim();
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
const INFO = "thông tin lệnh";
const PARTS = [
  ["ghi chú", [1], (t) => NOTE_FIELDS.map(([f]) => clean(t[f])).join("|")],
  ["chấm sao / lỗi", [1], (t) => [...PILLARS.map(([k]) => Number(t[k]) || 0), t.tradeGrade || "", t.hasMistake ? 1 : 0, t.homeRun ? 1 : 0, ...(t.setupErrors || []).slice().sort()].join("|")],
  [INFO, [1], (t) => [t.setup, t.timeframe, t.riskPercent, t.session, t.structureScore, t.psychology, t.entrySkill, t.inTradeSkill, t.exitSkill].map(clean).join("|")],
  ["ảnh vào", [2], entryPic],
  ["ảnh thoát", [3], (t) => (samePicture(t) ? "=" : exitPic(t))],
  [INFO, [1, 2, 3], (t) => [String(t.symbol || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase(), t.direction || ""].join("|")],
  [INFO, [1, 2], (t) => t.entryDate || ""],
  [INFO, [1, 3], (t) => t.exitDate || ""],
];
const SHARED_PIC = hash("=");
const NO_PIC = hash("");
export const sheetSig = (t) => PARTS.map(([, , f]) => hash(f(t))).join(".");
const rrOf = (t) => { const rr = computeResult(t).rr; return rr === null ? null : Math.round(rr * 100) / 100; };

// Giấy đã in (log) khác lệnh hiện tại ở đâu → { names, pages, fresh }. names rỗng = giấy còn đúng.
// fresh = trang lúc in chưa có ảnh nên chưa ra giấy, nay đã dán ảnh: in thêm chứ không phải in lại.
export function sheetChanges(log, t) {
  if (!log) return { names: [], pages: [], fresh: [] };
  const names = [];
  const pages = [];
  const fresh = [];
  const add = (name, list) => { if (!names.includes(name)) names.push(name); pages.push(...list); };
  const a = String(log.sig || "").split("."); const b = sheetSig(t).split(".");
  PARTS.forEach(([name, list], i) => {
    if (a[i] === undefined || a[i] === b[i]) return;
    if (a[i] === NO_PIC && (name === "ảnh vào" || (name === "ảnh thoát" && b[i] !== SHARED_PIC))) { fresh.push(...list); return; }
    // Từ chung một ảnh sang hai ảnh (hoặc ngược lại): tiêu đề trang 2 và số trang của cả bộ cũng đổi theo.
    add(name, name === "ảnh thoát" && (a[i] === SHARED_PIC || b[i] === SHARED_PIC) ? [1, 2, 3] : list);
  });
  const rr = rrOf(t);
  if ((log.r === null || log.r === undefined) !== (rr === null) || (rr !== null && Math.abs(Number(log.r) - rr) >= 0.1)) add("số R", [1, 3]);
  if (log.code && t.code && log.code !== t.code) add(`mã (giấy ghi ${log.code})`, [1, 2, 3]);
  const real = realPages(t, pages);
  return { names, pages: names.length && !real.length ? pagesOf(t) : real, fresh: realPages(t, fresh) };
}

// Còn thiếu gì thì chưa nên in: in xong mới dán ảnh / chấm sao là phải in thêm.
export function sheetLacks(t) {
  const out = [];
  if (!entryPic(t)) out.push("ảnh vào");
  if (!exitPic(t)) out.push("ảnh thoát");
  if (avgPillarScore(t) === null && !t.tradeGrade) out.push("chấm sao");
  return out;
}

// ---- Sổ ghi nhớ đã in (khoá "printBinder" trên máy chủ) ----------------------------------------
// items: { idLệnh: { A: { at, sig, r, code, acc + an (id + tên tài khoản), b (lượt in), n (in lần mấy), miss: [trang còn thiếu] } } }
// skip:  { idLệnh: "A" }  — các bìa mà lệnh này được quyết định KHÔNG in
// batches: các lượt in gần nhất, để huỷ ghi nhớ khi bấm nhầm
// Bản ghi không có `an` là kiểu một tờ dọc có cả hai ảnh (chỉ dùng ngày 22/12/2026). Sang bộ 3 trang thì giấy kiểu cũ
// không tính nữa: lệnh về lại hàng chờ, `old` = số lệnh đã in kiểu cũ để nhắc bỏ giấy cũ đi. Xét từng bản ghi chứ không
// xét số `v`: một tab còn mở bản web cũ mà lưu đè thì `v` lùi về 1, xét theo `v` là mất cả sổ.
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
export function normalizeBinder(raw) {
  const v = obj(raw);
  const cfg = { ...BINDER_CFG, ...obj(v.cfg) };
  ["hrR", "lossR", "starMax"].forEach((k) => { const n = Number(cfg[k]); cfg[k] = Number.isFinite(n) && n > 0 ? n : BINDER_CFG[k]; });
  if (cfg.copies !== "all") cfg.copies = "one";
  const items = {};
  let old = Number(v.old) || 0;
  Object.entries(obj(v.items)).forEach(([id, logs]) => {
    const kept = Object.entries(obj(logs)).filter(([, log]) => log && log.an !== undefined);
    if (kept.length) items[id] = Object.fromEntries(kept); else old += 1;
  });
  return {
    v: 2, cfg, skip: obj(v.skip), items, old,
    batches: Array.isArray(v.batches) ? v.batches.filter((b) => b && b.id && b.sheets && Array.isArray(b.list)) : [],
  };
}
export const KEEP_BATCHES = 10;

// Ghi cả id lẫn tên tài khoản: chỉ khi CẢ HAI cùng khác mới là lệnh đã sang tài khoản khác. Đổi tên tài khoản thì
// id vẫn cũ, xoá rồi tạo lại đúng tên thì tên vẫn cũ — giấy vẫn nằm đúng bìa.
const accId = (accounts, name) => ((accounts || []).find((a) => a && a.name === name) || {}).id || "";
const logOf = (t, accounts) => ({ sig: sheetSig(t), r: rrOf(t), code: t.code || "", acc: accId(accounts, t.account), an: t.account || "" });

// rows: [{ t, b, from, status, pages, bad }] — pages = các trang vừa cho in, bad = trang kẹt / mờ trong số đó.
// Phần nào của tờ giấy đã có trang mới thì ghi dấu vân tay mới; trang chưa in lại giữ dấu cũ để web còn nhắc.
// Bản ghi trước đó cất trong lượt in (prev) để huỷ lượt thì trả lại đúng như trước.
export function markPrinted(state, rows, accounts) {
  const id = uid();
  const items = { ...state.items };
  const skip = { ...state.skip };
  const prev = {};
  const list = [];
  const by = {};
  let sheets = 0;
  rows.forEach(({ t, b, from, status, pages, bad }) => {
    const all = pagesOf(t);
    const failed = bad || [];
    const good = pages.filter((p) => !failed.includes(p));
    const cur = obj(items[t.id]);
    const old = cur[b] || (from && cur[from]) || null;
    // Hỏng hết: lệnh chưa in thì coi như chưa in; giấy cũ cần thay thì vẫn là giấy cũ. Riêng lệnh đang đủ bộ mà
    // đi in lại (thất lạc trang) thì trang đó vẫn đang thiếu, phải ghi lại.
    const lost = old && (status === "done" || status === "part") ? failed : [];
    if (!good.length && !lost.length) return;
    const has = (list3) => realPages(t, list3).every((p) => good.includes(p));
    const now = logOf(t, accounts);
    let log;
    if (!old) log = { ...now, at: todayStr(), n: 1, miss: all.filter((p) => !good.includes(p)) };
    else {
      const a = String(old.sig || "").split("."); const c = now.sig.split(".");
      log = {
        ...old, sig: PARTS.map(([, list3], i) => (has(list3) ? c[i] : a[i])).join("."),
        r: has([1, 3]) ? now.r : old.r, code: has([1, 2, 3]) ? now.code : old.code,
        acc: has([1, 2, 3]) ? now.acc : old.acc, an: has([1, 2, 3]) ? now.an : old.an,
        at: good.length ? todayStr() : old.at, n: (old.n || 0) + (good.length ? 1 : 0),
        miss: all.filter((p) => ((old.miss || []).includes(p) || lost.includes(p)) && !good.includes(p)),
      };
    }
    log.b = id;
    if (!log.miss.length) delete log.miss;
    // Chuyển bìa xong khi trang 1 mới (trang ghi tên bìa) đã ra; chưa ra thì giấy vẫn thuộc bìa cũ.
    const at = from && from !== b && !good.includes(1) ? from : b;
    if (Object.keys(obj(state.items[t.id])).length) prev[t.id] = state.items[t.id];
    const next = { ...cur };
    if (from && from !== at) delete next[from];
    next[at] = log;
    items[t.id] = next;
    if (skip[t.id]) { const left = skip[t.id].replace(b, ""); if (left) skip[t.id] = left; else delete skip[t.id]; }
    list.push([t.id, at]);
    by[t.account || "—"] = (by[t.account || "—"] || 0) + 1;
    sheets += good.length;
  });
  if (!list.length) return state;
  const batch = { id, at: new Date().toISOString(), n: list.length, sheets, by, list, prev };
  return { ...state, items, skip, batches: [batch, ...state.batches].slice(0, KEEP_BATCHES) };
}

// Bấm nhầm "đã in" → các lệnh của lượt đó về lại như trước khi in. Lệnh đã in lại ở lượt sau thì không đụng.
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

// Giấy cũ vẫn dùng: đã chuyển sang bìa mới bằng tay, hoặc chấp nhận giấy cũ dù web đã sửa thêm. Trang chưa từng ra
// giấy thì vẫn nhớ là còn thiếu, trừ khi bấm "khỏi in trang này" (waive).
export function keepSheet(state, unit, accounts, waive) {
  const cur = obj(state.items[unit.t.id]);
  const from = unit.status === "move" ? unit.from : unit.b;
  if (!cur[from]) return state;
  const { [from]: old, ...rest } = cur;
  const log = { ...old, ...logOf(unit.t, accounts), miss: waive ? [] : unit.miss };
  if (!log.miss.length) delete log.miss;
  return { ...state, items: { ...state.items, [unit.t.id]: { ...rest, [unit.b]: log } } };
}

// Giấy dư (bìa không còn cần) hoặc giấy của lệnh đã xoá: đã rút ra bỏ.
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

// ---- Tình trạng từng bộ giấy --------------------------------------------------------------------
// Một "đơn vị" = một bộ giấy phải có (lệnh × bìa). pages = các trang cần in bây giờ.
//   done    đủ bộ, còn đúng            wait   chờ in            blocked  chờ, nhưng còn thiếu ảnh / chấm sao
//   part    đã in nhưng thiếu trang     skip   quyết định không in
//   stale   đã in rồi web sửa thêm      move   đã in nhưng giờ thuộc bìa khác (from) hoặc tài khoản khác (fromAcc)
//   extra   giấy dư, rút bỏ
export function tradeUnits(t, state, errors, accounts) {
  const cfg = state.cfg;
  const logs = obj(state.items[t.id]);
  const { id: main, why } = classifyTrade(t, cfg, errors);
  const need = cfg.copies === "all" && main !== "A" ? ["A", main] : [main];
  const spare = Object.keys(logs).filter((b) => !need.includes(b));
  const lacks = sheetLacks(t);
  const all = pagesOf(t);
  const here = accId(accounts, t.account);
  const base = { t, main, why, acc: t.account || "—", log: null, changes: [], lacks, all, pages: all, miss: [] };
  const units = need.map((b) => {
    const from = logs[b] ? b : spare.shift();
    if (!from) {
      if (String(state.skip[t.id] || "").includes(b)) return { ...base, b, status: "skip" };
      return { ...base, b, status: lacks.length ? "blocked" : "wait" };
    }
    const log = logs[from];
    const { names, pages, fresh } = sheetChanges(log, t);
    const miss = all.filter((p) => (log.miss || []).includes(p) || fresh.includes(p));
    // Trang nào cũng ghi tên tài khoản nên sang tài khoản khác là in lại cả bộ; chỉ đổi bìa thì thay mỗi trang 1.
    const otherAcc = log.an && log.an !== t.account && log.acc !== here ? log.an : "";
    const moved = from !== b || !!otherAcc;
    const todo = all.filter((p) => otherAcc || (moved && p === 1) || pages.includes(p) || miss.includes(p));
    if (moved) return { ...base, b, log, from, fromAcc: otherAcc, changes: names, pages: todo, miss, status: "move" };
    if (names.length) return { ...base, b, log, changes: names, pages: todo, miss, status: "stale" };
    if (miss.length) return { ...base, b, log, pages: miss, miss, status: "part" };
    return { ...base, b, log, status: "done" };
  });
  spare.forEach((b) => units.push({ ...base, b, log: logs[b], pages: [], status: "extra" }));
  return units;
}

const RANK = { move: 7, extra: 6, stale: 5, part: 4, blocked: 3, wait: 2, skip: 1, done: 0 };
const codeKey = (t) => parseTradeCode(t.code) || { prefix: "~", yy: "99", num: 1e9, sub: 0 };
const cmpCode = (x, y) => {
  const a = codeKey(x); const b = codeKey(y);
  return a.yy.localeCompare(b.yy) || a.prefix.localeCompare(b.prefix) || a.num - b.num || a.sub - b.sub;
};
export const sheetCount = (units) => units.reduce((n, u) => n + u.pages.length, 0);

// Xấp giấy vừa in chia vào bìa nào: tài khoản → bìa → mấy lệnh. Thứ tự đúng như thứ tự tờ trong xấp.
export function filing(units, cfg) {
  const out = [];
  units.forEach((u) => {
    let a = out.find((x) => x.acc === u.acc);
    if (!a) { a = { acc: u.acc, binders: [] }; out.push(a); }
    let b = a.binders.find((x) => x.id === u.b);
    if (!b) { b = { ...binderInfo(u.b, cfg), n: 0 }; a.binders.push(b); }
    b.n += 1;
  });
  return out;
}

// Bốn bìa của một nhóm bộ giấy (một tài khoản, hoặc tất cả): phải có bao nhiêu lệnh, đủ bộ bao nhiêu, dày mấy tờ.
export function tally(units, cfg) {
  return BINDER_IDS.map((id) => {
    const mine = units.filter((u) => u.b === id && u.status !== "extra");
    const n = (...s) => mine.filter((u) => s.includes(u.status)).length;
    const need = mine.filter((u) => u.status !== "skip");
    return { ...binderInfo(id, cfg), need: need.length, have: n("done", "stale", "move"), wait: n("wait", "part"), blocked: n("blocked"), skip: n("skip"), sheets: need.reduce((s, u) => s + u.all.length, 0) };
  });
}

export function binderReport({ trades, state, accounts, errors }) {
  const order = new Map((accounts || []).filter((a) => a && a.name).map((a, i) => [a.name, i]));
  const rank = (name) => (order.has(name) ? order.get(name) : 900);
  const cmpAcc = (a, b) => rank(a) - rank(b) || a.localeCompare(b);
  // Xấp giấy ra máy theo thứ tự này: tài khoản → bìa → mã lệnh, cầm từng cụm cất thẳng vào bìa.
  const cmp = (x, y) => cmpAcc(x.acc, y.acc) || x.b.localeCompare(y.b) || cmpCode(x.t, y.t);
  const list = (trades || []).filter((t) => t && t.id);
  const alive = new Set(list.map((t) => t.id));
  const units = [];
  const cells = new Map();
  list.forEach((t) => {
    const k = codeKey(t);
    const acc = t.account || "—";
    const closed = computeResult(t).status === "closed";
    const mine = closed ? tradeUnits(t, state, errors, accounts) : [];
    units.push(...mine);
    const series = `${k.prefix}-${k.yy}`;
    const key = `${acc}|${series}`;
    if (!cells.has(key)) cells.set(key, { key, series, acc, yy: k.yy, max: 0, by: new Map(), closed: 0, open: 0 });
    const group = cells.get(key);
    group.max = Math.max(group.max, k.num < 1e9 ? k.num : 0);
    if (!group.by.has(k.num)) group.by.set(k.num, []);
    const main = mine.find((u) => u.b === u.main) || mine[0] || null;
    const status = !closed ? "open" : mine.reduce((s, u) => (RANK[u.status] > RANK[s] ? u.status : s), "done");
    group.by.get(k.num).push({ t, sub: k.sub, binder: main ? main.main : "", status, units: mine });
    if (closed) group.closed += 1; else group.open += 1;
  });
  units.sort(cmp);
  const groups = [...cells.values()]
    .sort((a, b) => b.yy.localeCompare(a.yy) || cmpAcc(a.acc, b.acc) || a.series.localeCompare(b.series))
    .map((g, _, all) => ({
      ...g,
      // Hai tài khoản chung một mã (Trading - Dài và US Stock - M cùng "D") thì dãy số đan xen nhau.
      shared: all.filter((x) => x.series === g.series && x.acc !== g.acc).map((x) => x.acc),
      printed: [...g.by.values()].flat().filter((c) => c.units.some((u) => u.log)).length,
    }));
  const of = (...s) => units.filter((u) => s.includes(u.status));
  const accs = [...new Set(units.map((u) => u.acc))].sort(cmpAcc)
    .map((name) => { const mine = units.filter((u) => u.acc === name); return { name, wait: mine.filter((u) => u.status === "wait" || u.status === "part").length }; });
  // Lệnh đã xoá khỏi nhật ký mà giấy vẫn nằm trong bìa
  const ghosts = Object.entries(state.items).filter(([id]) => !alive.has(id))
    .flatMap(([id, logs]) => Object.entries(obj(logs)).map(([b, log]) => ({ id, b, code: (log && log.code) || "?", acc: (log && log.an) || "" })));
  return {
    units, groups, ghosts, cmp, accs,
    wait: of("wait", "part"), blocked: of("blocked"), stale: of("stale"), move: of("move"), extra: of("extra"), skip: of("skip"),
    printed: units.filter((u) => u.log && u.status !== "extra").length,
    closed: new Set(units.map((u) => u.t.id)).size,
  };
}

export const unitKey = (u) => `${u.t.id}:${u.b}`;
export const closedBefore = (units, day) => units.filter((u) => day && dateKey(u.t) < day);

// Lượt in tiếp theo: lấy lệnh đóng cũ nhất trước (in tới đâu là xong hẳn tới đó), rồi xếp theo tài khoản → bìa → mã.
export function nextBatch(units, size, cmp) {
  return [...units].sort((x, y) => dateKey(x.t).localeCompare(dateKey(y.t)) || cmpCode(x.t, y.t)).slice(0, size).sort(cmp);
}
