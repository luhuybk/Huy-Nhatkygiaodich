import { supabase } from "../supabaseClient.js";
import { isCodeQuery, isNumberQuery, codeMatches, parseTradeCode } from "./tradeCode.js";
import { newStamp } from "./tradeSync.js";
import { entryTypeLabel, slipOf, spreadPctOf } from "./spreadLog.js";
import { DEFAULT_RESOURCES, GRADE_OPTIONS, LEGACY_DEFAULT_SYMBOLS, LEGACY_SYMBOL_ALIASES, NOTE_TYPES, structureScoreNumber, SYMBOL_CATALOG, SYMBOL_CATALOG_VERSION, WEEKDAY_LABEL } from "./constants.js";
// Vòng import với assetGroups.js và fxKink.js là cố ý: hai bên chỉ gọi nhau bên trong hàm, không dùng lúc nạp module.
import { assetGroupInfo, assetGroupOf } from "./assetGroups.js";
import { fxKinkPoints, fxKinkText } from "./fxKink.js";
import { autoScheduleHours, DEFAULT_AUTO_QUIET, DEFAULT_AUTO_SLOTS, tfHours, tradeAutoHours, winterHours } from "./candles.js";
import { isVnd } from "../../supabase/functions/_shared/currency.ts";

// Đang ở trang/tab nào là trạng thái riêng của thiết bị, không phải dữ liệu người dùng —
// để ở localStorage cho tức thì thay vì chờ ghi lên máy chủ mỗi lần đổi trang.
// Bọc try/catch vì trình duyệt ở chế độ ẩn danh có thể chặn localStorage.
export function readLocalUi(key, fallback) {
  try {
    const v = window.localStorage.getItem(`tj:${key}`);
    return v === null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

export function writeLocalUi(key, value) {
  try {
    window.localStorage.setItem(`tj:${key}`, value);
  } catch (e) {
    /* bỏ qua — chỉ là tiện ích, không phải dữ liệu quan trọng */
  }
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// Mã nội bộ cho lệnh máy tự tạo từ gói của sàn: suy ra từ số lệnh bên sàn, nên điện thoại và máy tính cùng mở, cùng nhận một
// gói thì ra CÙNG một lệnh, gộp lại còn một dòng. Thiếu số, hoặc mã đó đã có lệnh dùng, thì lấy mã ngẫu nhiên như lệnh thường.
export function brokerId(trades, ...parts) {
  const bits = parts.map((p) => String(p || "").replace(/[^A-Za-z0-9]/g, ""));
  const id = bits.join("-");
  return bits.every(Boolean) && !(trades || []).some((t) => t && t.id === id) ? id : uid();
}

export const IN_TRADE_MAX_IMAGES = 2;

export function emptyTrade() {
  return {
    id: uid(),
    createdAt: Date.now(),
    // Mã lệnh "H4-26-001" — App tự cấp khi lưu (lib/tradeCode.js). reentryOf = id lệnh gốc nếu đây là
    // lệnh vào lại → mã thành "H4-26-001.2".
    code: "", reentryOf: "",
    symbol: "", entryDate: "", entryTime: "", entryLink: "", entryImage: "",
    direction: "buy", account: "", timeframe: "", session: "",
    // Loại tài sản chọn tay — rỗng là tự nhận theo mã (assetGroups.js). Chỉ cần khi app nhận sai.
    assetGroup: "",
    inTradeImages: [{ link: "", image: "" }], inTradeNote: "",
    riskPercent: "", riskAmount: "", riskAction: "", riskActionReason: "", ratingRisk: 0,
    setup: "", setupBonus: "", setupNote: "", entryReason: "",
    // Lệnh vào theo một biến thể lạ của setup — đánh dấu để sau lọc riêng ra xem lại.
    setupVariant: false, setupVariantNote: "", ratingKnowledge: 0, structureScore: "",
    // Lệnh home-run: lệnh chạy mạnh, đáng giữ lại để in ra xem chung (Sổ home-run ở trang In).
    homeRun: false, homeRunNote: "",
    partialExits: [],
    exitDate: "", exitTime: "", exitLink: "", exitImage: "", profit: "", fees: "",
    entrySkill: "", inTradeSkill: "", exitSkill: "", ratingSkill: 0, skillNote: "",
    psychology: "", ratingPsychology: 0, psychologyNote: "",
    setupErrors: [], setupClean: false,
    skills: [],
    tradeGrade: "", reviewNote: "", needsReview: false, reviewReason: "", reviewLog: [],
    hasMistake: false, mistakeNote: "", mistakeImages: [{ link: "", image: "" }],
    // Vấn đề kỹ thuật / vận hành của lệnh cần đi sửa (lệch SL với sàn, EA không kéo SL...) — khác
    // "Lỗi" là cái mình đánh sai. Mỗi vấn đề có trạng thái riêng tới khi xử lý xong.
    issues: [],
    // Spread chiếm bao nhiêu % khoảng entry→SL (tự gắn từ nút điền lệnh — lib/spreadLog.js; sửa tay được)
    spreadPct: "",
    // Giá khớp thật (ThinkTrader gửi kèm / Exness lấy ở lịch sử SL của EA) — đo trượt giá so với lúc bấm nút
    fillPrice: "",
    // Kiểu vào lệnh: "market" | "pending" | "limit" | "stop" — tự ghi từ nút điền lệnh (lib/spreadLog.js), chọn tay được
    entryType: "",
    checklist: {},
    hasLesson: false, lessonNote: "",
  };
}

// Nhân bản chỉ chép phần VÀO LỆNH. Chép cả lãi lỗ thì thống kê đổi ngay mà không hay; chép cả số ticket thì sàn báo đóng
// một lệnh là máy điền vào cả hai.
const NOT_COPIED = ["code", "issues", "slLog", "exitDate", "exitTime", "exitLink", "exitImage", "profit", "fees", "partialExits",
  "inTradeImages", "inTradeNote", "lateReviewNote", "lateReviewImages", "lateReviewDate", "lateReviewDone",
  "inTradeSkill", "exitSkill", "ratingSkill", "skillNote", "tradeGrade", "reviewNote", "needsReview", "reviewReason", "reviewLog",
  "hasMistake", "mistakeNote", "mistakeImages", "hasLesson", "lessonNote", "homeRun", "homeRunNote",
  "ticket", "mt5Login", "mt5Name", "mt5Order", "mt5Closed", "mt5Draft", "brokerFilled", "entryTypeAuto", "spreadInfo", "spreadSrc", "spreadPct", "fillPrice"];
export function duplicateTrade(t) {
  const blank = emptyTrade();
  const next = { ...t, id: blank.id, createdAt: blank.createdAt };
  NOT_COPIED.forEach((k) => { if (k in blank) next[k] = blank[k]; else delete next[k]; });
  return next;
}

export function emptyFlow(date) {
  return { id: uid(), type: "deposit", accountId: "", toAccountId: "", amount: "", date: date || "", note: "" };
}

export function emptyNote(date) {
  return { id: uid(), date: date || "", type: NOTE_TYPES[0], content: "" };
}

export function emptyLesson(date) {
  return { id: null, date: date || todayStr(), categories: [], symbol: "", tradeId: "", title: "", content: "", link: "", image: "", images: [{ link: "", image: "" }], level: 0 };
}

// Không phải bài học nào cũng nặng như nhau. Cấp 1 là thứ phải thuộc, cấp 3 là chi tiết vặt —
// xếp cấp 1 lên đầu để mỗi lần mở trang là đọc lại đúng những cái đắt giá nhất.
export const LESSON_LEVELS = [
  { id: 1, label: "Cấp 1 — Cốt lõi", hint: "Phải thuộc nằm lòng, sai là trả giá đắt" },
  { id: 2, label: "Cấp 2 — Quan trọng", hint: "Cần nhớ, ảnh hưởng rõ tới kết quả" },
  { id: 3, label: "Cấp 3 — Ghi nhận", hint: "Chi tiết nhỏ, biết thì tốt" },
];

// 0 = chưa phân cấp. Bài học cũ không có trường này, và giá trị lạ cũng về 0 chứ không
// được phép đẻ ra một nhóm thứ tư không ai gọi tên được.
export function lessonLevel(n) {
  const v = Number(n && n.level);
  return v === 1 || v === 2 || v === 3 ? v : 0;
}

export function lessonLevelMeta(level) {
  return LESSON_LEVELS.find((x) => x.id === lessonLevel({ level })) || null;
}

// Nhóm theo cấp: 1 → 2 → 3, "chưa phân cấp" xuống cuối. Nhóm rỗng không hiện, nên lúc mới
// bắt đầu trang chỉ có đúng một nhóm "chưa phân cấp" chứ không phải bốn tiêu đề trống.
export function groupByLevel(items, dateField = "date") {
  const groups = new Map();
  (items || []).forEach((n) => {
    const lv = lessonLevel(n);
    if (!groups.has(lv)) groups.set(lv, []);
    groups.get(lv).push(n);
  });
  return Array.from(groups.entries())
    .map(([level, list]) => ({
      level,
      list: list.slice().sort((a, b) => (b[dateField] || "").localeCompare(a[dateField] || "")),
    }))
    .sort((a, b) => (a.level === 0) - (b.level === 0) || a.level - b.level);
}

export function countByLevel(items) {
  const out = { 0: 0, 1: 0, 2: 0, 3: 0 };
  (items || []).forEach((n) => { out[lessonLevel(n)] += 1; });
  return out;
}

// KẾ HOẠCH GIAO DỊCH
// Cấp 1-2-3 nằm ở CẢ HAI tầng, và cố ý mang nghĩa khác nhau. Ở tầng ngoài, cấp nói kế hoạch
// nào lớn hơn: chiến lược đi vốn chi phối mọi thứ, còn cách xử lý riêng một mã chỉ là nhánh
// bên dưới nó. Ở tầng trong, cấp nói mục nào trong CÙNG một kế hoạch là nặng nhất. Trộn hai
// thang này làm một sẽ mất đúng cái phân biệt đó: một mục vặt trong kế hoạch lớn nhất không
// vì thế mà quan trọng hơn cả một kế hoạch nhỏ.
export const PLAN_LEVELS = [
  { id: 1, label: "Cấp 1 — Chiến lược", hint: "Khung lớn chi phối mọi lệnh: đi vốn, phân bổ, khi nào đứng ngoài" },
  { id: 2, label: "Cấp 2 — Xử lý cụ thể", hint: "Từng nhóm, từng mã, từng lệnh đang chạy" },
  { id: 3, label: "Cấp 3 — Phụ trợ", hint: "Việc bên lề, có thì tốt" },
];

// Thang trong một kế hoạch: so các mục với nhau, không so với kế hoạch khác.
export const PLAN_ITEM_LEVELS = [
  { id: 1, label: "Cấp 1 — Xương sống", hint: "Sai là hỏng cả kế hoạch" },
  { id: 2, label: "Cấp 2 — Vận hành", hint: "Việc cơ bản chạy hằng ngày" },
  { id: 3, label: "Cấp 3 — Tình huống", hint: "Hiếm gặp, nhưng phải biết đường xử lý" },
];

export function planLevelMeta(level) {
  return PLAN_LEVELS.find((x) => x.id === lessonLevel({ level })) || null;
}

export function planItemLevelMeta(level) {
  return PLAN_ITEM_LEVELS.find((x) => x.id === lessonLevel({ level })) || null;
}

export function emptyPlan() {
  return { id: null, name: "", scope: "", note: "", level: 0, active: true, items: [] };
}

export function emptyPlanItem() {
  return { id: null, level: 0, when: "", then: "", note: "" };
}

// Nhóm theo cấp, GIỮ NGUYÊN thứ tự người dùng xếp trong từng nhóm — kế hoạch đọc theo trình
// tự ("trước tiên... sau đó..."), sắp lại theo ngày hay theo tên là làm hỏng mạch đọc. Dùng
// chung cho cả hai tầng: danh sách kế hoạch và danh sách mục trong một kế hoạch.
export function groupByPlanLevel(list) {
  const groups = new Map();
  (list || []).forEach((it) => {
    const lv = lessonLevel(it);
    if (!groups.has(lv)) groups.set(lv, []);
    groups.get(lv).push(it);
  });
  return Array.from(groups.entries())
    .map(([level, items]) => ({ level, list: items }))
    .sort((a, b) => (a.level === 0) - (b.level === 0) || a.level - b.level);
}

// Các mục cấp 1 của những kế hoạch đang bật — thứ được ghim lên Tổng quan, và chỉ ghim được
// vài dòng. Kế hoạch cấp cao đứng trước để nếu phải cắt thì cắt từ nhánh nhỏ trở đi: mục
// xương sống của chiến lược đi vốn phải thắng mục xương sống của một kế hoạch phụ trợ.
export function corePlanItems(plans) {
  const out = [];
  (plans || []).forEach((p) => {
    if (!p || p.active === false) return;
    const planLv = lessonLevel(p);
    (p.items || []).forEach((it) => {
      if (lessonLevel(it) === 1) out.push({ ...it, planId: p.id, planName: p.name || "", planLevel: planLv });
    });
  });
  // Kế hoạch chưa phân cấp (0) xuống cuối chứ không được coi là cấp cao nhất.
  return out.sort((a, b) => (a.planLevel === 0) - (b.planLevel === 0) || a.planLevel - b.planLevel);
}

// Đổi chỗ hai phần tử CÙNG CẤP trong danh sách gốc. Hai phần tử cạnh nhau trên màn hình có
// thể nằm cách nhau vài phần tử khác cấp trong mảng, nên phải tìm hàng xóm cùng cấp rồi mới
// hoán vị — đổi chỗ theo vị trí hiển thị sẽ làm thứ tự các nhóm khác nhảy lung tung.
export function moveWithinLevel(items, id, dir) {
  const list = items || [];
  const target = list.find((it) => it.id === id);
  if (!target) return list;
  const lv = lessonLevel(target);
  const sameLevel = list.filter((it) => lessonLevel(it) === lv);
  const pos = sameLevel.findIndex((it) => it.id === id);
  const neighbour = sameLevel[pos + dir];
  if (!neighbour) return list;
  const a = list.findIndex((it) => it.id === id);
  const b = list.findIndex((it) => it.id === neighbour.id);
  const next = list.slice();
  next[a] = list[b];
  next[b] = list[a];
  return next;
}

// Một mục hiện ra sao khi chỉ có một dòng: có điều kiện thì "Nếu A → B", không thì chỉ còn B.
export function planItemLine(it) {
  const when = String((it && it.when) || "").trim();
  const then = String((it && it.then) || "").trim();
  if (when && then) return `Nếu ${when} → ${then}`;
  return then || when || "";
}

export const LESSON_MAX_IMAGES = 4;

export function lessonAttachments(lesson) {
  if (lesson.images && lesson.images.length) return lesson.images;
  if (lesson.link || lesson.image) return [{ link: lesson.link || "", image: lesson.image || "" }];
  return [];
}

export function lessonTitle(lesson) {
  if (lesson.title && lesson.title.trim()) return lesson.title.trim();
  const c = (lesson.content || "").trim();
  return c.length > 70 ? `${c.slice(0, 70)}…` : c;
}

export function emptySetupDef() {
  return { id: null, name: "", note: "", link: "", image: "", checklist: [], variants: [] };
}

export function emptySetupVariant() {
  return { id: null, name: "", note: "", link: "", image: "", checklist: [] };
}

// ——— Lỗi theo setup ———
// Mỗi setup có một bộ lỗi riêng (DD: quá dốc, lỗi 2 nến... / BB: lỗi lỏng, lỗi xa...).
// setup === "" nghĩa là lỗi dùng chung cho mọi setup.
// ---- Thứ tự thủ công, dùng chung cho bộ lỗi và kỹ năng ----
// Dữ liệu cũ chưa có `order`: xếp sau các mục đã sắp, giữ nguyên thứ tự đã nhập.
// Không tự đánh số hàng loạt vì như thế mỗi lần mở app lại ghi đè dữ liệu mà người dùng không làm gì.
function orderKey(item, idx) {
  return item && Number.isFinite(item.order) ? item.order : 1e6 + idx;
}

export function sortedByOrder(list) {
  return (list || [])
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => orderKey(a.item, a.idx) - orderKey(b.item, b.idx) || a.idx - b.idx)
    .map((x) => x.item);
}

export function nextOrder(group) {
  const nums = (group || []).map((x) => x && x.order).filter((v) => Number.isFinite(v));
  return nums.length ? Math.max(...nums) + 1 : (group || []).length;
}

// Đổi chỗ một mục với hàng xóm trong cùng nhóm, rồi đánh số lại cả nhóm. Phải đánh số lại
// thì lần sau mới có mốc để so — chỉ ghi `order` cho một mục thì các mục cũ vẫn trôi về cuối.
// Kéo thả: đưa `id` tới đúng chỗ của `targetId` (cùng nhóm), các mục giữa dồn lại, rồi đánh số lại cả nhóm.
export function moveByOrderTo(list, id, targetId, groupOf = () => "") {
  const all = list || [];
  const a = all.find((x) => x && x.id === id);
  const b = all.find((x) => x && x.id === targetId);
  if (!a || !b || id === targetId || groupOf(a) !== groupOf(b)) return { items: all, changed: false };
  const group = sortedByOrder(all.filter((x) => x && groupOf(x) === groupOf(a)));
  const from = group.findIndex((x) => x.id === id);
  const to = group.findIndex((x) => x.id === targetId);
  const next = [...group];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  const orderById = new Map(next.map((x, i) => [x.id, i]));
  return { items: all.map((x) => (x && orderById.has(x.id) ? { ...x, order: orderById.get(x.id) } : x)), changed: true };
}

export function moveByOrder(list, id, delta, groupOf = () => "") {
  const all = list || [];
  const target = all.find((x) => x && x.id === id);
  if (!target) return { items: all, changed: false };
  const key = groupOf(target);
  const group = sortedByOrder(all.filter((x) => x && groupOf(x) === key));
  const at = group.findIndex((x) => x.id === id);
  const to = at + delta;
  if (at < 0 || to < 0 || to >= group.length) return { items: all, changed: false };
  const next = [...group];
  [next[at], next[to]] = [next[to], next[at]];
  const orderById = new Map(next.map((x, i) => [x.id, i]));
  return {
    items: all.map((x) => (x && orderById.has(x.id) ? { ...x, order: orderById.get(x.id) } : x)),
    changed: true,
  };
}

// Bộ lỗi của setup = một checklist "lỗi / đừng vào": dính mục nào là lỗi, lần sau thấy thì đừng vào lệnh.
// Mỗi mục có thể có mục con (parentId, chỉ 1 tầng) — VD "Sai xu hướng" › "Ngược D1", "Ngược W1".
// (Bản 29/11 tách riêng loại "nogo" + t.noGoHits; 30/11 gộp lại — migrateNoGo chuyển dữ liệu cũ.)
export function emptySetupError(setup, parentId) {
  return { id: null, setup: setup || "", name: "", note: "", order: null, ...(parentId ? { parentId } : {}) };
}

// Thứ tự xếp riêng trong từng setup và trong từng mục cha.
const errorGroupOf = (e) => `${(e && e.parentId) || ""}|${(e && e.setup) || ""}`;

export function sortSetupErrors(list) {
  return sortedByOrder(list);
}

export function moveSetupError(errors, id, delta) {
  return moveByOrder(errors, id, delta, errorGroupOf);
}
export function moveSetupErrorTo(errors, id, targetId) {
  return moveByOrderTo(errors, id, targetId, errorGroupOf);
}
export const setupErrorGroupKey = errorGroupOf;
// Ảnh / link minh hoạ của một mục lỗi (tối đa SETUP_ERROR_MAX_IMAGES) — dạng { link, image } như ảnh lệnh.
export const SETUP_ERROR_MAX_IMAGES = 3;
export function setupErrorImages(e) {
  return ((e && e.images) || []).filter((x) => x && (x.link || x.image));
}

export function errorsForSetup(errors, setupName) {
  // Không có setup thì chưa biết bộ lỗi nào — trả rỗng để nơi gọi hiện lời nhắc chọn setup,
  // chứ không đổ hết mọi lỗi của mọi setup ra.
  if (!setupName) return [];
  const named = (errors || []).filter((e) => e && e.name);
  // Lỗi riêng của setup lên trước, lỗi dùng chung xuống sau — mỗi nhóm theo thứ tự đã sắp.
  // Trộn chung rồi sắp một lượt thì hai nhóm đánh số từ 0 sẽ cài răng lược vào nhau.
  // Mục con đứng ngay sau mục cha của nó.
  const ids = new Set(named.map((e) => e.id));
  const roots = (list) => sortedByOrder(list.filter((e) => !e.parentId || !ids.has(e.parentId)));
  const kids = (id) => sortedByOrder(named.filter((e) => e.parentId === id));
  const out = [];
  [...roots(named.filter((e) => e.setup === setupName)), ...roots(named.filter((e) => !e.setup))]
    .forEach((r) => { out.push(r); out.push(...kids(r.id)); });
  return out;
}

// Danh sách phẳng (cha rồi tới con) → cây [{ item, children }].
export function errorTree(flat) {
  const ids = new Set((flat || []).map((e) => e.id));
  const roots = (flat || []).filter((e) => !e.parentId || !ids.has(e.parentId));
  return roots.map((item) => ({ item, children: (flat || []).filter((e) => e.parentId === item.id) }));
}

// Tên hiển thị kèm mục cha: "Sai xu hướng › Ngược D1".
export function errorLabel(errors, e) {
  if (!e) return "";
  const p = e.parentId ? (errors || []).find((x) => x && x.id === e.parentId) : null;
  return p ? `${p.name} › ${e.name}` : e.name;
}

export function allSetupErrors(errors) {
  return (errors || []).filter((e) => e && e.name);
}

// Chuyển dữ liệu bản tách "Đừng vào" (29/11) về bộ lỗi chung: bỏ kind, t.noGoHits gộp vào t.setupErrors,
// t.noGoClear → t.setupClean (khi lệnh không có lỗi nào).
export function migrateNoGo(errors, trades) {
  let changed = false;
  const nextErrors = (errors || []).map((e) => {
    if (!e || !("kind" in e)) return e;
    changed = true;
    const { kind, ...rest } = e; // eslint-disable-line no-unused-vars
    return rest;
  });
  const nextTrades = (trades || []).map((t) => {
    if (!t || (!("noGoHits" in t) && !("noGoClear" in t))) return t;
    changed = true;
    const { noGoHits, noGoClear, ...rest } = t;
    const errs = [...new Set([...(rest.setupErrors || []), ...(noGoHits || [])])];
    return { ...rest, setupErrors: errs, setupClean: errs.length ? false : !!(rest.setupClean || noGoClear) };
  });
  return { errors: nextErrors, trades: nextTrades, changed };
}

// Ba trạng thái, và phải phân biệt được "đã soi, sạch lỗi" với "chưa soi bao giờ" —
// nếu gộp hai cái đó thì mẫu số của mọi tỷ trọng bên dưới đều sai.
export function tradeErrorState(trade) {
  if (!trade) return "unreviewed";
  if ((trade.setupErrors || []).length > 0) return "errors";
  if (trade.setupClean) return "clean";
  return "unreviewed";
}

// Chọn "Không lỗi" thì bỏ hết lỗi đang tick, và ngược lại — hai thứ này loại trừ nhau.
// Có mục con: tick mục con thì tick luôn mục cha; bỏ tick mục cha thì bỏ luôn các mục con.
export function toggleTradeError(trade, errorId, catalog) {
  const cur = trade.setupErrors || [];
  const item = (catalog || []).find((e) => e && e.id === errorId);
  let next;
  if (cur.includes(errorId)) {
    const kids = new Set((catalog || []).filter((e) => e && e.parentId === errorId).map((e) => e.id));
    next = cur.filter((x) => x !== errorId && !kids.has(x));
  } else {
    next = [...cur, errorId];
    if (item && item.parentId && !next.includes(item.parentId)) next.push(item.parentId);
  }
  return { ...trade, setupErrors: next, setupClean: next.length ? false : trade.setupClean };
}

export function setTradeClean(trade, clean) {
  return { ...trade, setupClean: !!clean, setupErrors: clean ? [] : trade.setupErrors || [] };
}

// Xóa một lỗi khỏi bộ lỗi thì phải gỡ nó khỏi các lệnh đã tick, không thì lệnh đó
// mãi mãi đứng ở nhóm "có lỗi" mà không hiện lỗi nào.
export function stripSetupError(trades, errorId) {
  let changed = false;
  const items = (trades || []).map((t) => {
    const inErr = (t.setupErrors || []).includes(errorId);
    const inNoGo = (t.noGoHits || []).includes(errorId);
    if (!inErr && !inNoGo) return t;
    changed = true;
    return {
      ...t,
      ...(inErr ? { setupErrors: t.setupErrors.filter((x) => x !== errorId) } : {}),
      ...(inNoGo ? { noGoHits: t.noGoHits.filter((x) => x !== errorId) } : {}),
    };
  });
  return { items, changed };
}

function errorPerf(list, resources) {
  const closed = list.filter((t) => computeResult(t).status === "closed");
  const wins = closed.filter((t) => computeResult(t).outcome === "win").length;
  const rrs = closed.map((t) => computeResult(t).rr).filter((v) => v !== null && Number.isFinite(v));
  const profit = closed.reduce((sum, t) => sum + (tradeProfitUSD(t, resources) || 0), 0);
  return {
    count: list.length,
    closed: closed.length,
    wins,
    winRate: closed.length ? (wins / closed.length) * 100 : null,
    avgRR: rrs.length ? rrs.reduce((a, b) => a + b, 0) / rrs.length : null,
    profit,
  };
}

// Thống kê cho một setup (setupName rỗng = mọi setup). Mẫu số là số lệnh ĐÃ SOI,
// nên tỷ trọng đọc được là "trong những lần đã ngồi soi lại, lỗi này chiếm bao nhiêu".
// Một lệnh dính nhiều lỗi thì được đếm ở nhiều dòng — tổng các dòng vượt 100% là bình thường.
export function setupErrorStats(trades, errors, setupName, resources) {
  const items = (trades || []).filter((t) => t && (!setupName || t.setup === setupName));
  const reviewed = items.filter((t) => tradeErrorState(t) !== "unreviewed");
  const clean = items.filter((t) => tradeErrorState(t) === "clean");
  const dirty = items.filter((t) => tradeErrorState(t) === "errors");
  const catalog = setupName ? errorsForSetup(errors, setupName) : allSetupErrors(errors);
  const rows = catalog.map((e) => {
    const hit = items.filter((t) => (t.setupErrors || []).includes(e.id));
    return {
      ...e,
      ...errorPerf(hit, resources),
      share: reviewed.length ? (hit.length / reviewed.length) * 100 : null,
    };
  }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return {
    total: items.length,
    reviewed: reviewed.length,
    unreviewed: items.length - reviewed.length,
    clean: errorPerf(clean, resources),
    dirty: errorPerf(dirty, resources),
    rows,
  };
}

// Đổi tên setup trong Tài nguyên thì bộ lỗi phải đi theo, không thì bộ lỗi của DD
// vẫn treo ở cái tên cũ và lệnh mang tên mới sẽ không thấy lỗi nào để chọn.
export function renameSetupInErrors(errors, from, to) {
  let changed = false;
  const items = (errors || []).map((e) => {
    if (e.setup !== from) return e;
    changed = true;
    return { ...e, setup: to };
  });
  return { items, changed };
}

// ---- Kỹ năng ----
// Kỹ năng là thứ đem ra thực thi ngay tại bàn, nên phần "cách làm" tách thành từng bước rời
// chứ không phải một đoạn văn — lúc đang có lệnh chạy thì không ai đọc hết đoạn văn.
export const SKILL_MAX_IMAGES = 8;

export const SKILL_LEVELS = [
  { id: "learning", label: "Đang học", tone: "" },
  { id: "practicing", label: "Đang luyện", tone: "warn" },
  { id: "solid", label: "Thành thạo", tone: "win" },
];

export function skillLevel(id) {
  return SKILL_LEVELS.find((x) => x.id === id) || SKILL_LEVELS[0];
}

export function emptySkill() {
  return {
    id: null, name: "", shortName: "", level: "learning", setups: [],
    summary: "", steps: [], watchOut: "",
    images: [{ link: "", image: "" }], order: null,
  };
}

// Tên trong danh mục viết cho đủ ý ("Bóp SL khi giá quét thanh khoản rồi đóng nến ngoài vùng").
// Chip trong form ghi lệnh mà dài như vậy là vỡ hàng — nên có tên ngắn riêng để hiện ở đó.
export function skillLabel(skill) {
  if (!skill) return "";
  const short = (skill.shortName || "").trim();
  return short || skill.name || "";
}

export function skillAttachments(skill) {
  return ((skill && skill.images) || []).filter((it) => it && ((it.link && it.link.trim()) || it.image));
}

// Không tick gì nghĩa là không dùng kỹ năng nào — không có trạng thái "chưa soi" riêng.
export function tradeSkillState(trade) {
  return trade && (trade.skills || []).length > 0 ? "skills" : "none";
}

export function toggleTradeSkill(trade, skillId) {
  const cur = trade.skills || [];
  const next = cur.includes(skillId) ? cur.filter((x) => x !== skillId) : [...cur, skillId];
  return { ...trade, skills: next };
}

// Xóa kỹ năng khỏi danh mục thì gỡ luôn khỏi các lệnh đã tick — bỏ sót là lệnh đó kẹt ở
// nhóm "có dùng kỹ năng" mà rỗng, kéo lệch mọi con số.
export function stripSkill(trades, skillId) {
  let changed = false;
  const items = (trades || []).map((t) => {
    if (!(t.skills || []).includes(skillId)) return t;
    changed = true;
    return { ...t, skills: t.skills.filter((x) => x !== skillId) };
  });
  return { items, changed };
}

// Kỹ năng khai "áp dụng cho setup nào" thì lên trước, còn lại vẫn hiện chứ không giấu —
// bạn hoàn toàn có thể dùng Re-entry ở một setup chưa gắn nhãn cho nó.
export function skillsForSetup(skills, setupName) {
  const list = sortedByOrder((skills || []).filter((s) => s && s.name));
  const fits = (s) => !(s.setups || []).length || (setupName && (s.setups || []).includes(setupName));
  return { primary: list.filter(fits), others: list.filter((s) => !fits(s)) };
}

export function moveSkill(skills, id, delta) {
  return moveByOrder(skills, id, delta);
}

export function applySkillFilters(items, filters) {
  const f = filters || {};
  const q = (f.q || "").trim().toLowerCase();
  return (items || []).filter((s) => {
    if (f.level && (s.level || "learning") !== f.level) return false;
    if (f.setup && !(s.setups || []).includes(f.setup)) return false;
    if (q) {
      const hay = [s.name, s.summary, s.watchOut, ...(s.steps || [])].filter(Boolean).join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function skillStats(items) {
  const list = items || [];
  const by = (id) => list.filter((s) => (s.level || "learning") === id).length;
  return {
    total: list.length,
    learning: by("learning"),
    practicing: by("practicing"),
    solid: by("solid"),
    // Kỹ năng khai ra mà chưa ghi bước thực thi thì mới là ý định, chưa dùng được.
    noSteps: list.filter((s) => !(s.steps || []).length).length,
  };
}

export const PROBLEM_MAX_IMAGES = 4;

export function emptyProblemLog(date) {
  return { id: null, date: date || todayStr(), problem: "", cause: "", solution: "", rounds: [], images: [{ link: "", image: "" }], resolved: false };
}

// Mỗi vấn đề xử lý theo vòng: đưa ra hướng xử lý → test thử một thời gian → ghi kết quả thực tế →
// rút ra điều cần tối ưu, rồi mở vòng tiếp theo cho tới khi chốt được cách làm.
export const PROBLEM_RESULTS = [
  { id: "testing", label: "Đang test", short: "…" },
  { id: "works", label: "Hiệu quả", short: "✓" },
  { id: "partial", label: "Một phần", short: "◐" },
  { id: "fail", label: "Không hiệu quả", short: "✗" },
];
export function problemResultLabel(id) {
  return (PROBLEM_RESULTS.find((r) => r.id === id) || PROBLEM_RESULTS[0]).label;
}
export function emptyProblemRound(idea) {
  return { id: uid(), idea: idea || "", from: todayStr(), to: "", result: "testing", note: "", next: "" };
}
// Vấn đề ghi trước khi có vòng xử lý chỉ có một ô "Hướng xử lý" — coi như vòng 1.
export function problemRounds(p) {
  const rounds = ((p && p.rounds) || []).filter((r) => r && (String(r.idea || "").trim() || String(r.note || "").trim() || String(r.next || "").trim()));
  if (rounds.length || !p || !String(p.solution || "").trim()) return rounds;
  return [{ id: `${p.id || "p"}-r1`, idea: p.solution, from: p.date || "", to: "", result: p.resolved ? "works" : "testing", note: "", next: "" }];
}
export const PROBLEM_STAGES = [
  { id: "new", label: "Chưa có hướng xử lý", hint: "Mới ghi nhận — cần nghĩ hướng xử lý" },
  { id: "testing", label: "Đang test", hint: "Đang thử hướng xử lý của vòng gần nhất" },
  { id: "optimize", label: "Cần tối ưu", hint: "Vòng gần nhất chưa hiệu quả hẳn — mở vòng tiếp theo" },
  { id: "works", label: "Test đạt", hint: "Vòng gần nhất hiệu quả — chốt lại nếu đã ổn định" },
  { id: "done", label: "Đã xử lý", hint: "Đã chốt cách làm" },
];
export function problemStage(p) {
  if (p && p.resolved) return "done";
  const rounds = problemRounds(p);
  if (!rounds.length) return "new";
  const last = rounds[rounds.length - 1].result || "testing";
  return last === "works" ? "works" : last === "testing" ? "testing" : "optimize";
}
export function problemStageMeta(id) {
  return PROBLEM_STAGES.find((s) => s.id === id) || PROBLEM_STAGES[0];
}

export const MISS_MAX_IMAGES = 4;
export const SKIP_MAX_IMAGES = 4;

export function emptyMissed() {
  return {
    id: null, symbol: "", missDate: "", timeframe: "", setup: "", link: "", image: "", images: [{ link: "", image: "" }], reason: "", note: "",
    watch: false, watchDone: false, reviewDate: "", reviewDirection: "", reviewNote: "", homeRun: false,
  };
}

export function emptySkipped() {
  return {
    id: null, symbol: "", skipDate: "", timeframe: "", setup: "", link: "", image: "", images: [{ link: "", image: "" }], reason: "", note: "",
    watch: false, watchDone: false, reviewDate: "", reviewDirection: "", reviewNote: "", homeRun: false,
  };
}

export const VARIANT_MAX_IMAGES = 4;

// Setup biến thể: vẫn là setup quen thuộc nhưng nến chạy khác đi nên lúc đang giao dịch
// không nhận ra, xong lệnh nhìn lại mới thấy. Lưu ảnh lại để lần sau nhận diện sớm hơn.
export function emptyVariant() {
  return { id: null, symbol: "", variantDate: "", timeframe: "", setup: "", images: [{ link: "", image: "" }], desc: "", note: "" };
}

// Dòng đầu của một đoạn văn, dùng làm nhãn nhận diện khi phần còn lại được thu gọn.
// Bỏ qua các dòng trống ở đầu để không lấy nhầm một dòng rỗng làm nhãn.
export function firstLine(text) {
  return String(text || "").split("\n").map((x) => x.trim()).find(Boolean) || "";
}

// Phần còn lại sau dòng đầu. Rỗng thì đừng hiện nút mở — không ai muốn bấm ra để đọc lại
// đúng câu vừa đọc.
export function restLines(text) {
  const lines = String(text || "").split("\n");
  const at = lines.findIndex((x) => x.trim());
  if (at < 0) return "";
  return lines.slice(at + 1).join("\n").trim();
}

// Mô tả biến thể: một dòng để nhận ra ngay trên thẻ ("Reversal + Doji"). Bản ghi cũ chưa có
// trường này nên lấy tạm dòng đầu của ghi chú — không thì thẻ cũ đột nhiên trống trơn.
// Điền mô tả riêng là nó nhường chỗ ngay.
export function variantDesc(n) {
  if (!n) return "";
  const d = String(n.desc || "").trim();
  if (d) return d;
  return String(n.note || "").split("\n").map((x) => x.trim()).find(Boolean) || "";
}

// Phần ghi chú còn lại sau khi dòng đầu đã bị mượn làm mô tả. Rỗng thì khỏi hiện nút mở —
// không ai muốn bấm ra để đọc lại đúng câu vừa đọc.
export function variantNoteRest(n) {
  if (!n) return "";
  const note = String(n.note || "");
  if (String(n.desc || "").trim()) return note.trim();
  const lines = note.split("\n");
  const at = lines.findIndex((x) => x.trim());
  return at < 0 ? "" : lines.slice(at + 1).join("\n").trim();
}

export const SL_REMINDER_DEFAULT_HOURS = ["09:00", "12:00", "15:00", "18:00", "21:00"];

// Thứ 2 → Chủ nhật — dùng trực tiếp làm value lưu trong activeDays, khớp với nhãn hiển thị trên UI
export const WEEKDAY_CODES = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

export function emptySlReminderSettings() {
  return {
    enabled: false, telegramBotToken: "", telegramChatId: "",
    schedules: [], setupCheckEnabled: false, setupCheckSchedules: [],
    incompleteReminder: emptyIncompleteReminder(),
    weeklySummary: emptyWeeklySummary(),
    mutedFillReminder: emptyMutedFillReminder(),
    reconcileReminder: emptyReconcileReminder(),
    capitalPickReminder: emptyCapitalPickReminder(),
    taskDurations: emptyTaskDurations(),
    symbolWatchEnabled: false, symbolWatchThreadId: "",
    // Giờ đóng nến tự tính (src/lib/candles.js): phiên tự đặt, mã → phiên, và giờ không nhắc.
    sessions: [], symbolSessions: {}, autoQuiet: { ...DEFAULT_AUTO_QUIET },
    autoSlots: { ...DEFAULT_AUTO_SLOTS, hours: [...DEFAULT_AUTO_SLOTS.hours] },
    morningBrief: emptyMorningBrief(),
    weeklyBackup: emptyWeeklyBackup(),
    eaWatch: emptyEaWatch(),
  };
}

// Nhắc điền nốt các lệnh chưa hoàn thành 100% — mặc định tối Chủ nhật.
export function emptyIncompleteReminder() {
  return { enabled: false, weekday: "CN", time: "20:00", threadId: "" };
}

// Tổng kết 7 ngày gần nhất gửi qua Telegram — mặc định tối Chủ nhật.
export function emptyWeeklySummary() {
  return { enabled: false, weekday: "CN", time: "19:00", threadId: "" };
}

// Tin buổi sáng (sl-reminder + supabase/functions/_shared/brief.ts): tin lớn 24 giờ tới, SL các tài khoản, cảnh báo
// chưa xử lý, hẹn kiểm lại, mã tiềm năng. Mặc định bật, 8:45 thứ 2–6 — khớp BRIEF_DEFAULT phía máy chủ.
export function emptyMorningBrief() {
  return { enabled: true, time: "08:45", days: ["T2", "T3", "T4", "T5", "T6"], threadId: "" };
}

// Sao lưu tuần ra Telegram (sl-reminder + supabase/functions/_shared/backup.ts): bot gửi file JSON toàn bộ dữ liệu vào chat,
// nằm ngoài cơ sở dữ liệu. Mặc định bật, 21:00 Chủ nhật — khớp BACKUP_DEFAULT phía máy chủ.
export function emptyWeeklyBackup() {
  return { enabled: true, weekday: "CN", time: "21:00", threadId: "" };
}

// Canh chừng EA (alert-relay tick + _shared/eaWatch.ts): tài khoản có lệnh mà quá giờ đóng nến graceMin phút chưa báo
// bảng SL → cảnh báo vào nhóm MT5. mute = các số MT5 không canh.
export function emptyEaWatch() {
  return { enabled: true, graceMin: 10, mute: [] };
}

// Bấm "Kết thúc lệnh" trên Telegram là hẹn sẽ điền nhật ký sau. Quá số ngày này mà
// lệnh vẫn chưa có ngày thoát thì nhắc lại, mỗi lệnh mỗi ngày một lần.
export function emptyMutedFillReminder() {
  return { enabled: true, days: 3, time: "20:00", threadId: "" };
}

// Đối chiếu file sàn chỉ có tác dụng nếu nhớ chạy — mỗi tuần một lần, sau khi thị trường
// đóng cửa, nhắc xuất CSV rồi quét ở tab Nhật ký → Đối chiếu sàn.
export function emptyReconcileReminder() {
  return { enabled: false, weekday: "CN", time: "10:00", threadId: "" };
}

// Cuối tuần chọn mức đi vốn cho tuần sau (tab Phân bổ vốn). Bot chỉ gửi khi còn mảng chưa chọn.
export function emptyCapitalPickReminder() {
  return { enabled: false, weekday: "CN", time: "20:00", threadId: "" };
}

export const MUTED_FILL_DEFAULT_DAYS = 3;

export function mutedFillDays(cfg) {
  const n = Number(cfg && cfg.days);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : MUTED_FILL_DEFAULT_DAYS;
}

// Số ngày kể từ lúc bấm "Kết thúc lệnh", để hiện trên web cho khớp với tin nhắn.
export function daysSince(iso, nowMs) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return null;
  return Math.floor(((nowMs || Date.now()) - t) / 86400000);
}

export const SYMBOL_WATCH_DEFAULT_HOURS = ["09:00", "14:00", "20:00"];

// Một nhóm theo dõi = một khung giờ nhắc + nhiều symbol. Thường đặt theo timeframe
// ("H4", "Khung ngày") nhưng dùng cho watchlist hay phiên giao dịch đều được.
// Mỗi symbol có trạng thái done riêng để bấm "Ngừng theo dõi" cho từng symbol trên Telegram.
export function emptySymbolWatch() {
  return {
    id: uid(), label: "", symbols: [], note: "", enabled: true,
    hours: [...SYMBOL_WATCH_DEFAULT_HOURS], activeDays: [...WEEKDAY_CODES],
  };
}

// Gõ nhanh nên nhận mọi kiểu ngăn cách: dấu phẩy, khoảng trắng, xuống dòng, chấm phẩy.
// "XAUUSD EURUSD" và "XAUUSD, EURUSD" ra cùng một kết quả — không phải gõ dấu phẩy nữa.
// Bỏ ký tự "|" vì nó là dấu phân cách trong callback_data của nút bấm Telegram.
// GÕ SYMBOL KHI ĐANG BẬT TELEX
// Bộ gõ Telex biến phím thành dấu ngay trong ô: "AJ" thành "Ạ" (j = dấu nặng), "VIX" thành
// "VĨ", "MWG" thành "MƯG", "DD" thành "Đ". Trang web không tắt được bộ gõ của máy, nên dịch
// ngược: mã giao dịch không bao giờ có chữ tiếng Việt, thấy chữ có dấu thì trả về đúng các
// phím đã gõ ra nó. Chỉ nhìn vào chữ kết quả nên chạy với mọi bộ gõ (Unikey, EVKey, OpenKey,
// bộ gõ có sẵn của macOS).
const TELEX_TONE_KEYS = { "\u0301": "S", "\u0300": "F", "\u0309": "R", "\u0303": "X", "\u0323": "J" };
const TELEX_MAX_CANDIDATES = 400;

function hasHorn(ch) {
  return !!ch && ch.normalize("NFD").includes("\u031B");
}

// Một chữ → { keys: phần gốc kèm phím mũ/móc, tone: phím thanh }. null = không phải chữ Telex.
function telexPiece(ch, next) {
  if (ch === "Đ" || ch === "đ") return { keys: "DD", tone: "" };
  const parts = Array.from(ch.normalize("NFD"));
  const base = parts[0].toUpperCase();
  if (!/^[A-Z]$/.test(base)) return null;
  let keys = base;
  let tone = "";
  for (const m of parts.slice(1)) {
    if (m === "\u0302") keys += base;                 // â ê ô ← aa ee oo
    else if (m === "\u0306") keys += "W";              // ă ← aw
    else if (m === "\u031B") {
      // ư có hai đường: "uw" và gõ riêng một phím "w". Mã có W (MWG, DGW, BWE) nhiều hơn hẳn mã
      // có "UW", nên ư đứng một mình đọc là W. Riêng cặp ươ thì là "uo" + w → UOW.
      if (base === "U") keys = hasHorn(next) ? "U" : "W";
      else keys += "W";                                // ơ ← ow
    } else if (TELEX_TONE_KEYS[m]) tone = TELEX_TONE_KEYS[m];
    else return null;
  }
  return { keys, tone };
}

// Phím thanh (s f r x j) gõ ở đâu thì bộ gõ cũng dời dấu về nguyên âm, nên không biết chắc nó
// nằm chỗ nào trong mã. Nó chỉ có thể nằm từ sau nguyên âm mang dấu tới hết cụm chữ. Nếu có
// danh sách mã đã biết thì thử hết các vị trí, khớp mã nào lấy mã đó; không thì đặt ở cuối
// cụm — với mã 3 chữ, phím thanh gần như luôn là chữ cuối (VIX, GAS, HAX, IDJ, AJ).
export function untelexSymbol(raw, known) {
  const text = String(raw === null || raw === undefined ? "" : raw).trim();
  if (!/[^\x00-\x7F]/.test(text)) return text.toUpperCase();
  const chars = Array.from(text.normalize("NFC"));
  let skeleton = "";
  const tones = [];
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (/[\x00-\x7F]/.test(ch)) { skeleton += ch.toUpperCase(); continue; }
    const piece = telexPiece(ch, chars[i + 1]);
    if (!piece) { skeleton += ch.toUpperCase(); continue; }
    skeleton += piece.keys;
    if (piece.tone) tones.push({ key: piece.tone, min: skeleton.length });
  }
  tones.forEach((t) => {
    let end = t.min;
    while (end < skeleton.length && /[A-Z]/.test(skeleton[end])) end += 1;
    t.max = end;
  });
  const build = (positions) => {
    let out = skeleton;
    // chèn từ phải sang trái để vị trí phía trước không bị xô lệch
    positions.map((pos, i) => ({ pos, i })).sort((a, b) => b.pos - a.pos || b.i - a.i)
      .forEach(({ pos, i }) => { out = out.slice(0, pos) + tones[i].key + out.slice(pos); });
    return out;
  };
  const fallback = build(tones.map((t) => t.max));
  const knownSet = known instanceof Set ? known : new Set((known || []).map((k) => String(k || "").toUpperCase()));
  if (!knownSet.size || !tones.length) return fallback;
  if (knownSet.has(fallback)) return fallback;
  const total = tones.reduce((n, t) => n * (t.max - t.min + 1), 1);
  if (total > TELEX_MAX_CANDIDATES) return fallback;
  const pick = (i, acc) => {
    if (i === tones.length) { const c = build(acc); return knownSet.has(c) ? c : null; }
    for (let pos = tones[i].min; pos <= tones[i].max; pos += 1) {
      const hit = pick(i + 1, [...acc, pos]);
      if (hit) return hit;
    }
    return null;
  };
  return pick(0, []) || fallback;
}

// Gõ nhanh "cadchf" / "CADCHF" / "cad chf" → "CAD/CHF": cặp hai đồng tiền chính luôn viết có "/".
// Mã khác (vàng, chỉ số, cổ phiếu) mà đã từng dùng thì theo đúng cách viết cũ, ưu tiên bản có "/" —
// gõ "xauusd" mà nhật ký đang ghi "XAUUSD" thì giữ "XAUUSD", không tự đẻ ra mã thứ hai.
const FX_SLASH_CCY = ["AUD", "CAD", "CHF", "EUR", "GBP", "JPY", "NZD", "USD"];
// Mọi cặp hai đồng chính, viết liền — để dịch ngược Telex đoán đúng ("eủusd" → EURUSD chứ không EUUSDR).
const FX_SLASH_PAIRS = FX_SLASH_CCY.flatMap((a) => FX_SLASH_CCY.filter((b) => b !== a).map((b) => a + b));
export function canonicalSymbol(raw, known) {
  const list = known instanceof Set ? [...known] : (known || []).map((k) => String(k || "").toUpperCase());
  const s = untelexSymbol(raw, new Set([...list, ...FX_SLASH_PAIRS]));
  if (!s) return s;
  const compact = s.replace(/[^A-Z0-9]/g, "");
  const base = compact.slice(0, 3);
  const quote = compact.slice(3);
  if (/^[A-Z]{6}$/.test(compact) && base !== quote && FX_SLASH_CCY.includes(base) && FX_SLASH_CCY.includes(quote)) return `${base}/${quote}`;
  const same = list.filter((k) => k.replace(/[^A-Z0-9]/g, "") === compact);
  if (!same.length || same.includes(s)) return s;
  return same.find((k) => k.includes("/")) || same[0];
}

// Khoá gom nhóm theo mã: "CADCHF" (lệnh cũ) và "CAD/CHF" (lệnh mới) là cùng một mã — thống kê theo
// symbol phải gộp chung, không thì một cặp tách làm hai dòng.
export const symbolGroupKey = (s) => (s ? canonicalSymbol(s) : "");
// Vàng, hàng hóa, crypto từng gõ tay bằng tên tắt ("XAU", "USOIL"); từ khi EA tự tạo lệnh thì mang tên sàn ("XAUUSD",
// "XTIUSD"). Cùng một món nên bảng thống kê phải cộng chung. Chỉ dùng để THỐNG KÊ: tìm kiếm vẫn theo đúng chữ đã ghi.
const BARE_SYMBOL = /^(XAU|XAG|XPT|XPD|XCU|XAL|XNI|XPB|XZN|XNG|BTC|ETH)$/;
const SAME_SYMBOL = { USOIL: "XTIUSD", UKOIL: "XBRUSD" };
export function symbolStatKey(s) {
  const k = symbolGroupKey(s);
  return BARE_SYMBOL.test(k) ? `${k}USD` : SAME_SYMBOL[k] || k;
}
// Lệnh cũ ghi mã chưa chuẩn ("CADCHF", "eurusd", gõ Telex) → đổi về cách viết chuẩn một lần cho cả nhật
// ký. Gom theo từng cặp cũ → mới để xem trước; kèm danh sách symbol trong Tài nguyên đã gộp trùng.
export function symbolFixPlan(trades, resources) {
  const groups = new Map();
  (trades || []).forEach((t) => {
    if (!t || !t.symbol) return;
    const to = canonicalSymbol(t.symbol, []);
    if (!to || to === t.symbol) return;
    const key = `${t.symbol}→${to}`;
    if (!groups.has(key)) groups.set(key, { from: t.symbol, to, ids: [] });
    groups.get(key).ids.push(t.id);
  });
  const list = (resources && resources.symbols) || [];
  const symbols = [...new Set(list.map((s) => canonicalSymbol(s, [])).filter(Boolean))];
  const symbolsChanged = symbols.length !== list.length || symbols.some((s, i) => s !== list[i]);
  return {
    groups: [...groups.values()].sort((a, b) => b.ids.length - a.ids.length || a.from.localeCompare(b.from)),
    tradeCount: [...groups.values()].reduce((n, g) => n + g.ids.length, 0),
    symbols: symbolsChanged ? symbols : null,
  };
}

// Setup miss / skip / biến thể / bài học cũng có ô Symbol — đổi theo cùng lúc với lệnh, không thì
// "USDCHF" cũ ở đó và "USD/CHF" mới vẫn là hai mã khác nhau khi tìm kiếm.
export const SYMBOL_FIX_LISTS = [
  { key: "missed", label: "setup bị miss" },
  { key: "skipped", label: "setup bị skip" },
  { key: "variants", label: "setup biến thể" },
  { key: "lessons", label: "bài học" },
];
export function symbolFixLists(lists) {
  return SYMBOL_FIX_LISTS.map((d) => {
    let count = 0;
    const next = ((lists && lists[d.key]) || []).map((n) => {
      if (!n || !n.symbol) return n;
      const to = canonicalSymbol(n.symbol, []);
      if (!to || to === n.symbol) return n;
      count += 1;
      return { ...n, symbol: to };
    });
    return { ...d, count, next };
  }).filter((d) => d.count);
}

// Chữ gõ tìm mã khớp bất kể dấu "/" hay cách: "cadchf" tìm ra "CAD/CHF" và ngược lại.
export const symbolSearchKey = (s) => untelexSymbol(s).replace(/[^A-Z0-9]/g, "");

// Chữ để tìm: không phân biệt hoa thường và dấu ("Quá cao" = "qua cao"). Mỗi chữ vẫn ra đúng một chữ, nên vị trí tìm thấy
// dùng lại được trên câu gốc để tô đậm.
export const foldText = (s) => String(s || "").normalize("NFC").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");

// Tìm chữ q trong một nhóm câu. Bỏ dấu rồi thì "ngủ" dính cả "người", "lỗ" dính cả "lời": đã có chỗ đứng trọn từ thì chỉ lấy
// những chỗ trọn từ, chưa có (đang gõ dở "spre") mới lấy chỗ khớp một phần. Trả hàm (câu) → vị trí, -1 = không có; null = chưa gõ gì.
export function textFinder(q, texts) {
  const key = foldText(q).trim();
  if (!key) return null;
  const part = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const edge = (c) => (/\w/.test(c) ? "\\b" : "");
  const whole = new RegExp(edge(key[0]) + part + edge(key[key.length - 1]));
  const re = texts.some((s) => whole.test(foldText(s))) ? whole : new RegExp(part);
  return (s) => foldText(s).search(re);
}

// Có chữ tiếng Việt thì tức là bộ gõ đã can thiệp — dùng để báo cho người gõ biết.
export function looksTelexed(raw) {
  return /[^\x00-\x7F]/.test(String(raw || ""));
}

export function parseSymbolList(text, known) {
  return [...new Set(
    String(text || "").split(/[,;\s]+/).map((x) => untelexSymbol(x.replace(/\|/g, ""), known)).filter(Boolean)
  )];
}

// Gợi ý symbol để bấm thay vì gõ: symbol đánh nhiều nhất đứng trước, rồi tới danh sách
// trong Tài nguyên chưa từng đánh. `exclude` là những cái đã chọn rồi.
export function symbolSuggestions(resources, trades, exclude, limit) {
  const skip = new Set((exclude || []).map((s) => String(s || "").trim().toUpperCase()));
  const count = new Map();
  (trades || []).forEach((t) => {
    const s = String((t && t.symbol) || "").trim().toUpperCase();
    if (!s) return;
    count.set(s, (count.get(s) || 0) + 1);
  });
  const traded = [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([s]) => s);
  const rest = [...new Set(((resources && resources.symbols) || []).map((s) => String(s || "").trim().toUpperCase()).filter(Boolean))]
    .filter((s) => !count.has(s))
    .sort();
  return [...traded, ...rest].filter((s) => !skip.has(s)).slice(0, limit || 40);
}

// Giữ nguyên id và trạng thái done của những symbol không đổi tên, để lần sửa danh sách
// không làm mất trạng thái đã bấm trên Telegram và không làm hỏng nút của tin nhắn cũ.
export function mergeSymbolList(text, existing) {
  const current = existing || [];
  return sortWatchSymbols(parseSymbolList(text).map((name) => {
    const old = current.find((x) => x.name === name);
    return old || { id: uid(), name, done: false };
  }));
}

// Symbol theo dõi luôn xếp theo ABC, gõ theo thứ tự nào cũng vậy. Với kiểu viết tắt forex
// (AJ, AU, EJ, EU, GJ, GU...) xếp ABC là gom theo đồng tiền đứng trước, nhìn phát thấy ngay.
// Xếp ngay lúc LƯU chứ không chỉ lúc vẽ: bot Telegram đọc thẳng thứ tự đã lưu, xếp riêng trên
// màn hình thì tin nhắn và app lệch nhau. numeric: "US30" đứng trước "US500".
const SYMBOL_ORDER = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export function sortWatchSymbols(list) {
  return (list || []).slice().sort((a, b) => SYMBOL_ORDER.compare(String((a && a.name) || ""), String((b && b.name) || "")));
}

export function sortSymbolNames(names) {
  return (names || []).slice().sort((a, b) => SYMBOL_ORDER.compare(String(a || ""), String(b || "")));
}

function watchSymbolsSorted(list) {
  return (list || []).every((x, i, arr) => i === 0 || SYMBOL_ORDER.compare(String((arr[i - 1] && arr[i - 1].name) || ""), String((x && x.name) || "")) <= 0);
}

export function symbolWatchText(w) {
  return (w.symbols || []).map((x) => x.name).join(", ");
}

// Dữ liệu cũ: mỗi bản ghi là một symbol duy nhất ở trường `symbol`, done nằm ở cấp bản ghi.
// Chuyển sang dạng nhóm, tách luôn chuỗi "A, B, C" nếu người dùng đã gõ nhiều symbol vào một ô.
// Sửa ngay lúc mở app những danh sách đã lưu từ trước: symbol lỡ dính dấu ("Ạ" thay vì
// "AJ"), và danh sách chưa xếp ABC. Giữ nguyên id và trạng thái đã bấm trên Telegram. Hai mục
// trùng tên sau khi sửa ("Ạ" và "AJ") thì giữ mục đầu.
export function watchSymbolsNeedFix(w) {
  if (!w || !Array.isArray(w.symbols)) return false;
  return w.symbols.some((x) => looksTelexed(x && x.name)) || !watchSymbolsSorted(w.symbols);
}

export function normalizeSymbolWatch(w) {
  const base = { ...emptySymbolWatch(), ...w };
  if (Array.isArray(w.symbols)) {
    if (!watchSymbolsNeedFix(w)) return { ...base, symbols: w.symbols };
    const seen = new Set();
    const symbols = w.symbols
      .map((x) => ({ ...x, name: untelexSymbol(x.name) }))
      .filter((x) => { if (!x.name || seen.has(x.name)) return false; seen.add(x.name); return true; });
    return { ...base, symbols: sortWatchSymbols(symbols) };
  }
  const names = parseSymbolList(w.symbol);
  return {
    ...base,
    label: w.label || "",
    symbols: sortWatchSymbols(names.map((name) => ({ id: uid(), name, done: !!w.done }))),
  };
}

export function symbolWatchActiveCount(watches) {
  return (watches || []).reduce(
    (n, w) => n + (w.enabled ? (w.symbols || []).filter((x) => !x.done).length : 0),
    0
  );
}

export function emptyReminderSchedule(accountId, accountName) {
  return { accountId, accountName, enabled: false, hours: [...SL_REMINDER_DEFAULT_HOURS], threadId: "", activeDays: [...WEEKDAY_CODES] };
}

// Lịch dời SL theo khung: một tài khoản trade nhiều khung (hàng hóa đánh cả D, H8, H3) thì mỗi
// khung dời SL vào một lúc khác — nến D đóng một lần, H3 đóng tám lần mỗi ngày. Lịch theo khung
// nằm chung danh sách `schedules`, có thêm `timeframe`. Lệnh khung đó CHỈ nhắc theo giờ riêng;
// lệnh khác (kể cả lệnh chưa ghi khung) vẫn theo giờ chung của tài khoản.
// Bot (sl-reminder) chép y logic này — sửa ở đây thì sửa luôn bên đó.
export function slSchedKey(s) {
  return s && s.timeframe ? `${s.accountId}~${s.timeframe}` : (s && s.accountId) || "";
}

export function emptyTimeframeSchedule(base, timeframe) {
  return {
    accountId: base.accountId, accountName: base.accountName, timeframe, enabled: true,
    hours: [...(base.hours && base.hours.length ? base.hours : SL_REMINDER_DEFAULT_HOURS)], skip: [],
  };
}

// Lịch theo khung không có thứ trong tuần và topic riêng — mượn của lịch chung tài khoản.
export function slEffectiveSchedules(list) {
  const all = Array.isArray(list) ? list : [];
  return all.map((s) => {
    if (!s || !s.timeframe) return s;
    const base = all.find((b) => b && !b.timeframe && b.accountId === s.accountId) || {};
    return { ...s, activeDays: base.activeDays || s.activeDays, threadId: s.threadId || base.threadId || "" };
  });
}

export function tradeInSchedule(t, sched, list) {
  const tf = (t && t.timeframe) || "";
  if (sched.timeframe) return tf === sched.timeframe;
  return !(list || []).some((x) => x && x.timeframe && x.accountId === sched.accountId && x.timeframe === tf);
}

// Cùng lý do với parseSymbolList: nhận mọi kiểu ngăn cách, và viết tắt được giờ —
// "9" → 09:00, "930" → 09:30, "1430" → 14:30. Gõ "9 14 20" là xong ba khung giờ.
function normalizeHour(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  let h = null;
  let m = 0;
  // Cũng nhận kiểu gõ quen tay: "9h", "9h30", "21h", "9.30".
  let g = s.match(/^(\d{1,2})[:.](\d{1,2})$/) || s.match(/^(\d{1,2})h(\d{1,2})$/i);
  if (g) { h = +g[1]; m = +g[2]; }
  else if ((g = s.match(/^(\d{1,2})h$/i))) { h = +g[1]; m = 0; }
  else if ((g = s.match(/^(\d{1,2})(\d{2})$/))) { h = +g[1]; m = +g[2]; }
  else if ((g = s.match(/^(\d{1,2})$/))) { h = +g[1]; m = 0; }
  if (h === null || h > 23 || m > 59) return "";
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function parseHoursInput(text) {
  return [...new Set(String(text || "").split(/[,;\s]+/).map(normalizeHour).filter(Boolean))].sort();
}

// Toàn bộ dữ liệu nằm trong vài blob JSON, không có lịch sử phiên bản.
// Một lần nhập nhầm file hoặc bấm "Xóa toàn bộ" là mất sạch — nên tự giữ vài bản chụp gần nhất.
export const BACKUP_KEEP = 4;
export const BACKUP_INTERVAL_DAYS = 7;

export function shouldSnapshot(backups, nowMs) {
  if (!backups || !backups.length) return true;
  const latest = backups.reduce((a, b) => ((a.createdAt || 0) > (b.createdAt || 0) ? a : b));
  return (nowMs - (latest.createdAt || 0)) >= BACKUP_INTERVAL_DAYS * 24 * 3600000;
}

// Ảnh dán trực tiếp được lưu thành chuỗi base64 ngay trong bản ghi (tối đa 1.5MB/ảnh).
// Giữ nguyên chúng trong bản sao lưu thì 4 bản sẽ phình gấp 5 lần dữ liệu gốc và có thể
// làm hỏng cả việc đọc/ghi. Bản sao lưu chỉ giữ phần chữ + link, bỏ ảnh base64.
function stripInlineImages(value) {
  if (Array.isArray(value)) return value.map(stripInlineImages);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = typeof v === "string" && v.startsWith("data:image") ? "" : stripInlineImages(v);
    }
    return out;
  }
  return value;
}

export function makeSnapshot(data, nowMs) {
  const slim = stripInlineImages(data);
  return {
    id: uid(),
    createdAt: nowMs,
    counts: {
      trades: (data.trades || []).length,
      lessons: (data.lessons || []).length,
      missedSetups: (data.missedSetups || []).length,
      skippedSetups: (data.skippedSetups || []).length,
      setupVariants: (data.setupVariants || []).length,
    },
    sizeKB: Math.round(JSON.stringify(slim).length / 1024),
    data: slim,
  };
}

export function pruneBackups(backups) {
  return [...backups].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, BACKUP_KEEP);
}

export const NEWS_MAX_IMAGES = 4;

export function emptyNewsLog(date) {
  return { id: null, date: date || todayStr(), title: "", currencies: [], content: "", images: [{ link: "", image: "" }] };
}

export function applyNewsLogFilters(items, filters) {
  return items.filter((n) => {
    if (filters.q) {
      const q = filters.q.toLowerCase();
      if (!(n.title || "").toLowerCase().includes(q) && !(n.content || "").toLowerCase().includes(q)) return false;
    }
    if (filters.currency && !(n.currencies || []).includes(filters.currency)) return false;
    if (filters.from && (n.date || "") < filters.from) return false;
    if (filters.to && (n.date || "") > filters.to) return false;
    return true;
  });
}

export function startOfWeek(dateStr) {
  const d = dateStr ? new Date(dateStr + "T00:00:00") : new Date();
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function emptyProcessImprovement() {
  return { id: null, weekStart: startOfWeek(), doneWell: "", mistakes: "", improveNext: "", violatedPrinciples: [] };
}

export function emptyReminder() {
  return { id: null, title: "", frequency: "weekly", weekday: 0, dayOfMonth: 1, date: "", active: true, doneDates: [], notifyTelegram: false, notifyTime: "08:00" };
}

export function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function shiftDate(dateStr, days) {
  const d = new Date((dateStr || todayStr()) + "T00:00:00");
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Chuỗi ngày hoàn thành đủ: một ngày chỉ tính là xong khi MỌI lần nhắc hôm đó đều đã bấm.
// Chuỗi đếm theo những ngày CÓ nhắc, nên cuối tuần tắt lịch không làm đứt chuỗi.
// Hôm nay đang dở thì chưa cộng vào chuỗi nhưng cũng không làm đứt.
export function setupCheckStreak(log, fromToday) {
  const list = Array.isArray(log) ? log : [];
  const byDate = new Map();
  list.forEach((e) => {
    if (!e.date) return;
    const cur = byDate.get(e.date) || { total: 0, done: 0 };
    cur.total += 1;
    if (e.checkedAt) cur.done += 1;
    byDate.set(e.date, cur);
  });

  const today = fromToday || todayStr();
  const full = (d) => { const x = byDate.get(d); return !!x && x.total > 0 && x.done === x.total; };
  const asc = [...byDate.keys()].sort();
  const desc = [...asc].reverse();

  let i = 0;
  if (desc[0] === today && !full(today)) i = 1;
  let current = 0;
  for (; i < desc.length; i += 1) {
    if (!full(desc[i])) break;
    current += 1;
  }

  let best = 0;
  let run = 0;
  asc.forEach((d) => {
    if (full(d)) { run += 1; if (run > best) best = run; } else { run = 0; }
  });

  return { current, best, todayDone: byDate.has(today) ? full(today) : null };
}

// Tỷ lệ hoàn thành nhắc kiểm tra setup: đã bấm "Đã kiểm tra" trên Telegram bao nhiêu lần
// trên tổng số lần được nhắc. setupCheckLog do Edge Function ghi, web chỉ đọc.
export function setupCheckStats(log, days = 7, fromToday) {
  const list = Array.isArray(log) ? log : [];
  const from = shiftDate(fromToday || todayStr(), -(days - 1));
  const inRange = list.filter((e) => (e.date || "") >= from);
  const byAccount = new Map();
  inRange.forEach((e) => {
    const name = e.accountName || e.accountId || "?";
    const cur = byAccount.get(name) || { name, total: 0, done: 0 };
    cur.total += 1;
    if (e.checkedAt) cur.done += 1;
    byAccount.set(name, cur);
  });
  const done = inRange.filter((e) => e.checkedAt).length;
  return {
    from,
    days,
    total: inRange.length,
    done,
    percent: inRange.length ? Math.round((done / inRange.length) * 100) : null,
    accounts: [...byAccount.values()].sort((a, b) => b.total - a.total),
  };
}

export function reminderDueToday(r, ts) {
  if (!r.active) return false;
  if ((r.doneDates || []).includes(ts)) return false;
  const d = new Date(ts + "T00:00:00");
  if (r.frequency === "weekly") return Number(r.weekday) === d.getDay();
  if (r.frequency === "monthly") return Number(r.dayOfMonth) === d.getDate();
  if (r.frequency === "once") return r.date === ts;
  return false;
}

export function reminderScheduleLabel(r) {
  if (r.frequency === "weekly") return `Hằng tuần · ${WEEKDAY_LABEL[Number(r.weekday)]}`;
  if (r.frequency === "monthly") return `Hằng tháng · ngày ${r.dayOfMonth}`;
  if (r.frequency === "once") return `Một lần · ${r.date || "—"}`;
  return "—";
}

// ---- Timeline làm việc ------------------------------------------------------
// Lịch nhắc nằm rải ở 3-4 khối cài đặt khác nhau nên không nhìn ra được một ngày
// thật sự phải làm bao nhiêu việc, và hai việc dài có trùng giờ nhau hay không.
// Phần dưới gom hết mọi lịch về cùng một trục thời gian của một thứ trong tuần.
export const TASK_KINDS = [
  { key: "sl", label: "Dời SL", defaultMinutes: 5, color: "#e0615a" },
  { key: "setupCheck", label: "Kiểm tra setup", defaultMinutes: 30, color: "#d4a24e" },
  { key: "symbolWatch", label: "Symbol theo dõi", defaultMinutes: 10, color: "#4a90e2" },
  { key: "reminder", label: "Nhắc nhở riêng", defaultMinutes: 10, color: "#9b7fe0" },
  { key: "report", label: "Tổng kết / nhắc điền", defaultMinutes: 15, color: "#4caf7d" },
];

export function taskKind(key) {
  return TASK_KINDS.find((k) => k.key === key) || TASK_KINDS[0];
}

export function emptyTaskDurations() {
  const out = {};
  TASK_KINDS.forEach((k) => { out[k.key] = k.defaultMinutes; });
  return out;
}

// Thứ tự ưu tiên: số riêng của lịch đó → số chung của loại việc → mặc định.
// Bỏ trống hoặc điền số vô lý thì rơi xuống mức sau, để timeline không bao giờ vỡ.
export function taskMinutes(durations, kind, override) {
  const clean = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), 12 * 60) : null;
  };
  return clean(override)
    ?? clean((durations || {})[kind])
    ?? ((TASK_KINDS.find((k) => k.key === kind) || {}).defaultMinutes || 10);
}

export function hhmmToMinutes(hhmm) {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec((hhmm || "").trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function minutesToHhmm(mins) {
  const v = Math.max(0, Math.round(mins));
  return `${String(Math.floor(v / 60) % 24).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
}

export function fmtDuration(mins) {
  const v = Math.max(0, Math.round(mins));
  if (v < 60) return `${v}p`;
  const h = Math.floor(v / 60);
  const m = v % 60;
  return m ? `${h}h${String(m).padStart(2, "0")}` : `${h}h`;
}

// Nhắc nhở riêng lưu thứ theo số của Date.getDay() (0 = Chủ nhật), còn các lịch
// khác lưu theo mã "T2".."CN" — quy về cùng một mã trước khi so.
export function weekdayCodeFromNumber(n) {
  return WEEKDAY_CODES[(Number(n) + 6) % 7];
}

// Nhắc dời SL chỉ được gửi khi tài khoản còn lệnh đang mở (xem supabase/functions/
// sl-reminder/index.ts) — đếm y hệt ở đây để timeline hiện mờ đúng những mốc mà thực tế
// sẽ không có tin nào chạy. Lệnh đã bấm "Kết thúc lệnh" trên Telegram cũng không tính.
export function openTradeCounter({ accounts, trades, mutedTrades } = {}) {
  const mutedIds = new Set((mutedTrades || []).map((m) => m && m.tradeId).filter(Boolean));
  const byName = {};
  (trades || []).forEach((t) => {
    if (!t || !t.id || !t.entryDate || t.exitDate || mutedIds.has(t.id)) return;
    const name = t.account || "";
    if (name) (byName[name] = byName[name] || []).push(t);
  });
  const nameById = {};
  (accounts || []).forEach((a) => { if (a && a.id) nameById[a.id] = a.name; });
  // Lịch trỏ tới tài khoản đã xoá thì lấy tên đã lưu trong lịch, giống hàm gửi tin.
  // Truyền thêm lịch (và cả danh sách lịch) thì chỉ đếm lệnh thuộc đúng lịch đó — lịch theo khung
  // chỉ đếm lệnh khung đó, lịch chung thì trừ các khung đã có lịch riêng.
  const tradesOf = (accountId, fallbackName, sched, list) => {
    const name = nameById[accountId] || fallbackName || "";
    const open = name ? byName[name] || [] : [];
    return sched ? open.filter((t) => tradeInSchedule(t, sched, list)) : open;
  };
  const count = (accountId, fallbackName, sched, list) => tradesOf(accountId, fallbackName, sched, list).length;
  // Lịch "tự tính giờ" cần chính các lệnh (mã + khung) chứ không chỉ số lượng.
  count.trades = tradesOf;
  return count;
}

// Ngày (YYYY-MM-DD) của một thứ trong TUẦN NÀY — timeline xếp theo thứ, còn giờ đóng nến tự tính
// thì phụ thuộc ngày cụ thể (cuối tuần, ngày đổi giờ mùa).
export function dateOfWeekdayThisWeek(day, ref) {
  const i = WEEKDAY_CODES.indexOf(day);
  return shiftDate(weekStart(ref || todayStr()), i < 0 ? 0 : i);
}

// Giờ của một lịch dời SL trong ngày cụ thể. Lịch thường: giờ gõ tay. Lịch tự tính: gộp giờ
// đóng nến của các lệnh đang mở thuộc lịch. Không có danh sách lệnh (xuất feed Life Hub) thì
// lịch theo khung vẫn tính được từ khung của lịch với phiên mặc định; lịch chung thì đành dùng giờ gõ tay.
export function slScheduleHours(sched, settings, openTrades, date) {
  if (!sched || !sched.auto) return sched ? sched.hours || [] : [];
  const list = openTrades && typeof openTrades.trades === "function"
    ? openTrades.trades(sched.accountId, sched.accountName, sched, (settings && settings.schedules) || [])
    : null;
  if (list) return autoScheduleHours(sched, settings, list, date);
  if (sched.timeframe && tfHours(sched.timeframe)) return autoScheduleHours(sched, settings, [{ symbol: "", timeframe: sched.timeframe }], date);
  return sched.hours || [];
}

// Nhóm theo dõi có khung nến (H4/H8/D) thì giờ nhắc tự tính như lệnh đang mở: mỗi mã một phiên,
// cùng chế độ "nhắc ngay khi nến đóng" / "chỉ nhắc ở các mốc" với dời SL — để hai việc rơi cùng giờ.
export function watchIsAuto(w) {
  return !!(w && tfHours(w.timeframe));
}

export function watchLiveSymbols(w) {
  return ((w && w.symbols) || []).filter((x) => x && x.name && !x.done);
}

export function watchScheduleHours(w, settings, date) {
  if (!watchIsAuto(w)) return (w && w.hours) || [];
  const live = watchLiveSymbols(w);
  const items = (live.length ? live : [{ name: "" }]).map((x) => ({ symbol: x.name, timeframe: w.timeframe }));
  return autoScheduleHours(w, settings || {}, items, date);
}

// Một lịch dùng chung một danh sách giờ cho MỌI ngày đang bật, nhưng đời thật không đều
// như vậy: 22h thứ 6 khỏi kiểm tra setup vì sáng chủ nhật đã kiểm tra rồi, còn 22h chủ nhật
// thì thị trường chưa mở lại. `skip` ghi đúng những ô lẻ đó, dạng "T6@22:00".
export function skipKey(day, hour) {
  return `${day}@${hour}`;
}

export function skipListOf(x) {
  return Array.isArray(x && x.skip) ? x.skip : [];
}

export function toggleSkip(list, day, hour, off) {
  const key = skipKey(day, hour);
  const cur = Array.isArray(list) ? list : [];
  if (off) return cur.includes(key) ? cur : [...cur, key].sort();
  return cur.filter((k) => k !== key);
}

// Giờ hoặc thứ bị bỏ ở nơi khác thì ô lẻ trỏ tới nó thành rác — dọn để nó không âm thầm
// sống lại khi bạn thêm lại đúng mốc giờ đó.
export function pruneSkip(list, hours, activeDays) {
  const days = Array.isArray(activeDays) ? activeDays : WEEKDAY_CODES;
  return (Array.isArray(list) ? list : []).filter((k) => {
    const [d, h] = String(k).split("@");
    return days.includes(d) && (hours || []).includes(h);
  });
}

// Sửa ô giờ của thẻ lịch (VD "10, 17" → "10, 17:30"): ô lẻ đã bỏ đi theo giờ mới thay vì nằm lại
// ở mốc không còn tồn tại. Số mốc giữ nguyên thì đổi theo vị trí; thêm / bớt mốc thì giữ những
// ô có giờ vẫn còn.
export function migrateSkipHours(list, oldHours, newHours) {
  const cur = Array.isArray(list) ? list : [];
  const from = oldHours || [];
  const to = newHours || [];
  if (from.length !== to.length) return cur.filter((k) => to.includes(String(k).split("@")[1]));
  const map = new Map(from.map((h, i) => [h, to[i]]));
  return [...new Set(cur.map((k) => {
    const [d, h] = String(k).split("@");
    return map.has(h) ? skipKey(d, map.get(h)) : k;
  }))].sort();
}

// Ô lẻ chia hai loại: đang có tác dụng, và đang "ngủ" vì thứ / giờ của nó đã tắt — ô ngủ sống
// lại khi bật lại đúng thứ đó (VD tắt CN rồi bật T7: ô "CN@17:30" thôi tác dụng, thứ 7 chạy đủ).
export function skipStatus(x) {
  const days = Array.isArray(x && x.activeDays) ? x.activeDays : WEEKDAY_CODES;
  const all = skipListOf(x);
  const live = pruneSkip(all, (x && x.hours) || [], days);
  return { live, dormant: all.filter((k) => !live.includes(k)) };
}

// Những thứ mà một mốc giờ thật sự chạy — đã trừ các ô lẻ đã bỏ.
export function daysOfHour(x, hour) {
  const days = Array.isArray(x && x.activeDays) ? x.activeDays : WEEKDAY_CODES;
  const skip = skipListOf(x);
  return days.filter((d) => !skip.includes(skipKey(d, hour)));
}

function pushHours(out, { hours, activeDays, day, kind, title, sub, enabled, minutes, sourceId, id, skip, fixedTime, detail }) {
  const days = Array.isArray(activeDays) ? activeDays : WEEKDAY_CODES;
  if (!days.includes(day)) return;
  const off = Array.isArray(skip) ? skip : [];
  (hours || []).forEach((h) => {
    if (off.includes(skipKey(day, h))) return;
    const start = hhmmToMinutes(h);
    if (start === null) return;
    // `source` cho biết đổi giờ thì phải ghi ngược vào bản ghi nào, và `days` để
    // nhắc rằng giờ này dùng chung cho mọi thứ mà lịch đó đang bật.
    out.push({
      id: `${sourceId}_${h}`, kind, title, sub, start, minutes, enabled,
      source: { kind, key: sourceId, id, hour: h }, days,
      // Giờ tự tính theo giờ đóng nến — không kéo/sửa giờ được, chỉ đổi thời lượng.
      fixedTime: !!fixedTime,
      // Mã nào tới lượt ở đúng mốc này — "XAU, XCU" — để tab Hôm nay khỏi phải mở tin Telegram.
      detail: typeof detail === "function" ? detail(h) : "",
    });
  });
}

// activeDays: thiếu hẳn (dữ liệu cũ) = mọi ngày; mảng rỗng = bỏ hết thứ, đúng như bot hiểu.
// Trả về mọi việc của một thứ trong tuần, kể cả việc đang tắt (để hiện mờ) —
// bên dùng tự lọc theo `enabled` khi cần cộng tổng.
export function buildDayTimeline(day, { settings, watches, reminders, durations, openTrades }) {
  const st = settings || {};
  const out = [];
  const mins = (kind, override) => taskMinutes(durations, kind, override);
  // Không truyền danh sách lệnh vào thì để nguyên trạng thái bật/tắt của lịch —
  // thà không làm mờ còn hơn làm mờ nhầm vì thiếu dữ liệu.
  const countOpen = typeof openTrades === "function" ? openTrades : null;

  slEffectiveSchedules(st.schedules).forEach((s) => {
    const open = countOpen ? countOpen(s.accountId, s.accountName, s, st.schedules) : null;
    const name = `${s.accountName || ""}${s.timeframe ? ` · khung ${s.timeframe}` : ""}`;
    const list = countOpen && countOpen.trades ? countOpen.trades(s.accountId, s.accountName, s, st.schedules) : [];
    const date = dateOfWeekdayThisWeek(day);
    pushHours(out, {
      detail: (h) => uniqueSymbols(list.filter((t) => !s.auto || (tradeAutoHours(t, st, date) || s.hours || []).includes(h))),
      hours: slScheduleHours(s, st, countOpen, dateOfWeekdayThisWeek(day)), activeDays: s.activeDays, day, kind: "sl",
      title: s.auto ? "Dời SL (giờ đóng nến)" : "Dời SL", fixedTime: !!s.auto,
      sub: open === null ? name : `${name}${name ? " · " : ""}${open ? `${open} lệnh mở` : "không có lệnh mở"}`,
      minutes: mins("sl", s.minutes),
      enabled: !!st.enabled && !!s.enabled && open !== 0, sourceId: `sl_${slSchedKey(s)}`, id: slSchedKey(s),
      skip: s.skip,
    });
  });

  (st.setupCheckSchedules || []).forEach((s) => {
    pushHours(out, {
      hours: s.hours, activeDays: s.activeDays, day, kind: "setupCheck",
      title: "Kiểm tra setup", sub: s.accountName || "", minutes: mins("setupCheck", s.minutes),
      enabled: !!st.setupCheckEnabled && !!s.enabled, sourceId: `sc_${s.accountId}`, id: s.accountId,
      skip: s.skip,
    });
  });

  (watches || []).forEach((w) => {
    const live = (w.symbols || []).filter((x) => !x.done).length;
    const auto = watchIsAuto(w);
    const date = dateOfWeekdayThisWeek(day);
    pushHours(out, {
      detail: (h) => uniqueSymbols(watchLiveSymbols(w)
        .filter((x) => !auto || (tradeAutoHours({ symbol: x.name, timeframe: w.timeframe }, st, date) || []).includes(h))
        .map((x) => ({ symbol: x.name }))),
      hours: watchScheduleHours(w, st, date), activeDays: w.activeDays, day, kind: "symbolWatch",
      title: auto ? "Symbol theo dõi (giờ đóng nến)" : "Symbol theo dõi", fixedTime: auto,
      sub: `${w.label || "Nhóm chưa đặt tên"}${auto ? ` · khung ${w.timeframe}` : ""} · ${live} symbol`,
      minutes: mins("symbolWatch", w.minutes),
      enabled: !!st.symbolWatchEnabled && !!w.enabled && live > 0, sourceId: `w_${w.id}`, id: w.id,
      skip: w.skip,
    });
  });

  const weeklyJobs = [
    { cfg: st.incompleteReminder, title: "Nhắc điền nốt lệnh", id: "incomplete" },
    { cfg: st.weeklySummary, title: "Tổng kết tuần", id: "weekly" },
    { cfg: st.reconcileReminder, title: "Đối chiếu file sàn", id: "reconcile" },
    { cfg: st.capitalPickReminder, title: "Chọn mức đi vốn tuần sau", id: "capitalPick" },
  ];
  weeklyJobs.forEach(({ cfg, title, id }) => {
    if (!cfg) return;
    pushHours(out, {
      hours: [cfg.time], activeDays: [cfg.weekday], day, kind: "report",
      title, sub: "Hằng tuần", minutes: mins("report", cfg.minutes),
      enabled: !!cfg.enabled, sourceId: id, id,
    });
  });

  (reminders || []).forEach((r) => {
    if (r.frequency !== "weekly" || !r.notifyTelegram) return;
    pushHours(out, {
      hours: [r.notifyTime || "08:00"], activeDays: [weekdayCodeFromNumber(r.weekday)], day,
      kind: "reminder", title: r.title || "Nhắc nhở", sub: "Hằng tuần",
      minutes: mins("reminder", r.minutes), enabled: r.active !== false, sourceId: `r_${r.id}`, id: r.id,
    });
  });

  out.sort((a, b) => a.start - b.start || kindRank(a.kind) - kindRank(b.kind) || a.title.localeCompare(b.title));
  return queueSameSlot(out);
}

function uniqueSymbols(list) {
  return [...new Set((list || []).map((t) => t && t.symbol).filter(Boolean))].join(", ");
}

const KIND_RANK = { sl: 0, symbolWatch: 1, setupCheck: 2, report: 3, reminder: 4 };
function kindRank(kind) {
  return KIND_RANK[kind] ?? 9;
}

// Nhiều việc chung một mốc (chế độ "chỉ nhắc ở các mốc" cố tình dồn dời SL + theo dõi về 12h)
// là MỘT LƯỢT làm nối tiếp nhau, không phải trùng giờ: việc sau bắt đầu khi việc trước xong.
// `slotStart` giữ mốc gốc để gom nhóm và để kéo/sửa giờ vẫn tính theo mốc thật.
function queueSameSlot(items) {
  const cursor = new Map();
  return items.map((x) => {
    const slotStart = x.start;
    if (!x.enabled) return { ...x, slotStart };
    const at = cursor.has(slotStart) ? cursor.get(slotStart) : slotStart;
    cursor.set(slotStart, at + x.minutes);
    return { ...x, start: at, slotStart };
  });
}

// Hai việc chồng nhau khi khoảng [bắt đầu, bắt đầu + dự kiến) giao nhau.
// Việc đang tắt không tính — nó không thật sự chiếm thời gian của bạn.
export function timelineConflicts(items) {
  const live = (items || []).filter((x) => x.enabled);
  const ids = new Set();
  for (let i = 0; i < live.length; i += 1) {
    for (let j = i + 1; j < live.length; j += 1) {
      const a = live[i];
      const b = live[j];
      if (b.start < a.start + a.minutes && a.start < b.start + b.minutes) {
        ids.add(a.id);
        ids.add(b.id);
      }
    }
  }
  return ids;
}

export function timelineDayLoad(items) {
  const live = (items || []).filter((x) => x.enabled);
  return {
    count: live.length,
    minutes: live.reduce((n, x) => n + x.minutes, 0),
    conflicts: timelineConflicts(live).size,
  };
}

export function buildWeekTimeline(args) {
  return WEEKDAY_CODES.map((day) => {
    const items = buildDayTimeline(day, args);
    return { day, items, load: timelineDayLoad(items) };
  });
}

// Việc trong ngày mà bạn đã tự làm xong trước khi Telegram kịp nhắc. Lưu theo ngày để
// sáng hôm sau danh sách tự sạch, và giữ lại vài ngày phòng khi cần nhìn lại hôm qua.
// CHỈ web ghi khoá này; Edge Function chỉ đọc để biết mốc nào khỏi gửi.
export const TASK_DONE_RETENTION_DAYS = 14;

// Một "mốc việc" = một lịch tại một giờ, đúng đơn vị mà Telegram bắn tin. Dấu "@" ngăn
// nhầm với dấu "_" đã có sẵn trong khoá lịch (sl_<accountId>, w_<groupId>...).
export function taskSlotKey(source) {
  if (!source || !source.key || !source.hour) return "";
  return `${source.key}@${source.hour}`;
}

export function taskDoneAt(doneMap, date, key) {
  const day = doneMap && doneMap[date];
  return (day && day[key]) || "";
}

export function setTaskDone(doneMap, date, key, done) {
  const next = { ...(doneMap || {}) };
  const day = { ...(next[date] || {}) };
  if (done) day[key] = new Date().toISOString();
  else delete day[key];
  if (Object.keys(day).length) next[date] = day;
  else delete next[date];
  // app_data chỉ có một ô cho khoá này nên phải tự dọn, không thì nó phình mãi.
  const cutoff = shiftDate(date, -TASK_DONE_RETENTION_DAYS);
  Object.keys(next).forEach((d) => { if (d < cutoff) delete next[d]; });
  return next;
}

// Việc của hôm nay, kèm trạng thái đã xong — dùng cho danh sách tích việc ở tab timeline.
// Lịch đang tắt không đưa vào: nó không gửi tin thì cũng không có gì để làm.
export function todayChecklist({ day, date, items, doneMap, setupCheckLog }) {
  const checked = {};
  (setupCheckLog || []).forEach((e) => {
    if (e && e.date === date && e.checkedAt) checked[`sc_${e.accountId}@${e.hour}`] = e.checkedAt;
  });
  return (items || [])
    .filter((x) => x.enabled)
    .map((x) => {
      const key = taskSlotKey(x.source);
      // Bấm "Đã kiểm tra" trên Telegram cũng là làm xong — hiện đã tích cho khớp.
      const at = taskDoneAt(doneMap, date, key) || checked[key] || "";
      return { ...x, slotKey: key, done: !!at, doneAt: at, day };
    });
}

// Tab "Kiểm tra setup" tính tỷ lệ hoàn thành từ setupCheckLog, mà log đó chỉ sinh ra lúc
// Telegram gửi tin. Tự tay tích trước giờ nhắc thì phải ghi vào đây, không thì việc đã làm
// lại biến mất khỏi thống kê. `via: "web"` để lúc bỏ tích còn biết dòng nào do web tạo ra.
export function markSetupCheckDone(log, { accountId, accountName, date, hour }, done) {
  const list = Array.isArray(log) ? [...log] : [];
  const i = list.findIndex((e) => e && e.accountId === accountId && e.date === date && e.hour === hour);
  if (!done) {
    if (i < 0) return list;
    if (list[i].via === "web") return list.filter((_, n) => n !== i);
    return list.map((e, n) => (n === i ? { ...e, checkedAt: "" } : e));
  }
  const at = new Date().toISOString();
  if (i < 0) return [...list, { accountId, accountName, date, hour, checkedAt: at, via: "web" }];
  return list.map((e, n) => (n === i ? { ...e, checkedAt: e.checkedAt || at } : e));
}

// Danh sách mọi lịch đang tồn tại, để chỉnh thời gian dự kiến riêng cho từng cái —
// kiểm tra setup của Forex-H3 tốn 40 phút trong khi VN Stock chỉ 10.
export function timelineSources({ settings, watches, reminders, durations, openTrades }) {
  const st = settings || {};
  const out = [];
  const add = (kind, id, key, name, hours, activeDays, enabled, override, skip, auto) => {
    out.push({
      auto: !!auto,
      key, kind, id, name, hours: hours || [], activeDays: activeDays || WEEKDAY_CODES,
      enabled, override: override === undefined || override === null ? "" : override,
      minutes: taskMinutes(durations, kind, override),
      // Chỉ lịch nhiều giờ/nhiều thứ mới bỏ được ô lẻ; nhắc nhở và báo cáo tuần chỉ có
      // đúng một giờ một thứ nên không có gì để bỏ.
      skip: Array.isArray(skip) ? skip : [],
      canSkip: kind === "sl" || kind === "setupCheck" || kind === "symbolWatch",
    });
  };

  const countOpen = typeof openTrades === "function" ? openTrades : null;
  slEffectiveSchedules(st.schedules).forEach((x) => add("sl", slSchedKey(x), `sl_${slSchedKey(x)}`, `${x.accountName || "—"}${x.timeframe ? ` · khung ${x.timeframe}` : ""}${x.auto ? " · giờ đóng nến" : ""}`, slScheduleHours(x, st, countOpen, todayStr()), x.activeDays, !!st.enabled && !!x.enabled && (!countOpen || countOpen(x.accountId, x.accountName, x, st.schedules) > 0), x.minutes, x.skip, x.auto));
  (st.setupCheckSchedules || []).forEach((x) => add("setupCheck", x.accountId, `sc_${x.accountId}`, x.accountName || "—", x.hours, x.activeDays, !!st.setupCheckEnabled && !!x.enabled, x.minutes, x.skip));
  (watches || []).forEach((w) => add("symbolWatch", w.id, `w_${w.id}`, `${w.label || "Nhóm chưa đặt tên"}${watchIsAuto(w) ? ` · khung ${w.timeframe} · giờ đóng nến` : ""}`, watchScheduleHours(w, st, todayStr()), w.activeDays, !!st.symbolWatchEnabled && !!w.enabled, w.minutes, w.skip, watchIsAuto(w)));
  if (st.incompleteReminder) add("report", "incomplete", "incomplete", "Nhắc điền nốt lệnh", [st.incompleteReminder.time], [st.incompleteReminder.weekday], !!st.incompleteReminder.enabled, st.incompleteReminder.minutes);
  if (st.weeklySummary) add("report", "weekly", "weekly", "Tổng kết tuần", [st.weeklySummary.time], [st.weeklySummary.weekday], !!st.weeklySummary.enabled, st.weeklySummary.minutes);
  if (st.reconcileReminder) add("report", "reconcile", "reconcile", "Đối chiếu file sàn", [st.reconcileReminder.time], [st.reconcileReminder.weekday], !!st.reconcileReminder.enabled, st.reconcileReminder.minutes);
  if (st.capitalPickReminder) add("report", "capitalPick", "capitalPick", "Chọn mức đi vốn tuần sau", [st.capitalPickReminder.time], [st.capitalPickReminder.weekday], !!st.capitalPickReminder.enabled, st.capitalPickReminder.minutes);
  (reminders || []).forEach((r) => {
    if (r.frequency !== "weekly" || !r.notifyTelegram) return;
    add("reminder", r.id, `r_${r.id}`, r.title || "Nhắc nhở", [r.notifyTime || "08:00"], [weekdayCodeFromNumber(r.weekday)], r.active !== false, r.minutes);
  });
  return out;
}

// Đổi một mốc giờ: giữ danh sách không trùng và luôn sắp xếp, để lần sau đọc ra
// vẫn theo đúng thứ tự trong ngày.
function replaceHour(hours, oldHour, newHour) {
  const next = (hours || []).map((h) => (h === oldHour ? newHour : h));
  return [...new Set(next)].sort();
}

// `auto`: giờ tự tính theo nến, khác nhau từng ngày — ô bỏ chỉ lọc theo thứ, không lọc theo giờ gõ tay.
function patchItem(item, source, patch, auto) {
  const next = { ...item };
  if (patch.hour) {
    next.hours = replaceHour(item.hours, source.hour, patch.hour);
    // Dời giờ thì ô lẻ đã bỏ phải đi theo, không thì nó nằm lại ở mốc giờ không còn tồn tại.
    next.skip = skipListOf(item).map((k) => {
      const [d, h] = String(k).split("@");
      return h === source.hour ? skipKey(d, patch.hour) : k;
    });
  }
  if ("minutes" in patch) next.minutes = patch.minutes;
  if ("skip" in patch) {
    next.skip = auto
      ? pruneSkip(patch.skip, patch.skip.map((k) => String(k).split("@")[1]), next.activeDays)
      : pruneSkip(patch.skip, next.hours, next.activeDays);
  }
  return next;
}

// Mỗi báo cáo tuần nằm ở một khoá riêng trong cài đặt — bảng này để timeline biết sửa vào đâu.
const REPORT_KEYS = { weekly: "weeklySummary", incomplete: "incompleteReminder", reconcile: "reconcileReminder", capitalPick: "capitalPickReminder" };

// Ghi một thay đổi (dời giờ hoặc đổi thời gian dự kiến) ngược về đúng bản ghi gốc.
// `changed` cho biết phải lưu khoá nào, để không ghi đè những khoá không liên quan.
export function applyTaskPatch({ settings, watches, reminders }, source, patch) {
  const st = settings || {};
  const mapList = (list, match) => (list || []).map((x) => (match(x) ? patchItem(x, source, patch) : x));

  if (source.kind === "sl") {
    // Lịch tự tính giờ: giờ là giờ đóng nến, không phải thứ dời được — chỉ nhận đổi thời lượng/ô bỏ.
    const auto = (st.schedules || []).some((x) => slSchedKey(x) === source.id && x.auto);
    const p = auto && patch.hour ? { ...patch, hour: undefined } : patch;
    const mapSl = (list) => (list || []).map((x) => (slSchedKey(x) === source.id ? patchItem(x, source, p, auto) : x));
    return { settings: { ...st, schedules: mapSl(st.schedules) }, changed: "settings" };
  }
  if (source.kind === "setupCheck") {
    return { settings: { ...st, setupCheckSchedules: mapList(st.setupCheckSchedules, (x) => x.accountId === source.id) }, changed: "settings" };
  }
  if (source.kind === "symbolWatch") {
    const auto = (watches || []).some((x) => x.id === source.id && watchIsAuto(x));
    const p = auto && patch.hour ? { ...patch, hour: undefined } : patch;
    return { watches: (watches || []).map((x) => (x.id === source.id ? patchItem(x, source, p, auto) : x)), changed: "watches" };
  }
  if (source.kind === "report") {
    const key = REPORT_KEYS[source.id] || "incompleteReminder";
    const cfg = st[key] || {};
    const next = { ...cfg };
    if (patch.hour) next.time = patch.hour;
    if ("minutes" in patch) next.minutes = patch.minutes;
    return { settings: { ...st, [key]: next }, changed: "settings" };
  }
  if (source.kind === "reminder") {
    return {
      reminders: (reminders || []).map((r) => {
        if (r.id !== source.id) return r;
        const next = { ...r };
        if (patch.hour) next.notifyTime = patch.hour;
        if ("minutes" in patch) next.minutes = patch.minutes;
        return next;
      }),
      changed: "reminders",
    };
  }
  return { changed: null };
}

// Kéo khối trên timeline nhích theo từng 5 phút — đủ mượt mà vẫn ra giờ tròn trịa.
export const TIMELINE_SNAP = 5;

export function snapMinutes(mins) {
  const v = Math.round(mins / TIMELINE_SNAP) * TIMELINE_SNAP;
  return Math.max(0, Math.min(v, 23 * 60 + 55));
}

export function emptyCapitalAccount() {
  return { id: null, name: "", currency: "USD" };
}

export function emptyCapitalEntry(date, reserveCapital) {
  return { id: null, accountId: "", date: date || "", reserveCapital: reserveCapital ?? "", tradeCapital: "", note: "" };
}

export function emptyCapitalFlow(date) {
  return { id: null, accountId: "", type: "deposit", amount: "", direction: "reserveToTrade", date: date || "", note: "" };
}

export function buildCapitalIndexCurve(entries, flows) {
  const sorted = [...entries].sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  if (!sorted.length) return [];
  const points = [];
  let index = 100;
  let prevDate = null, prevTotal = null;
  sorted.forEach((e, i) => {
    const total = (Number(e.reserveCapital) || 0) + (Number(e.tradeCapital) || 0);
    if (i === 0) {
      index = 100;
    } else {
      const netCF = flows
        .filter((f) => (f.type === "deposit" || f.type === "withdraw") && f.date > prevDate && f.date <= e.date)
        .reduce((s, f) => s + (f.type === "deposit" ? Number(f.amount) || 0 : -(Number(f.amount) || 0)), 0);
      const growth = prevTotal ? (total - netCF) / prevTotal : 1;
      index = index * growth;
    }
    points.push({ date: e.date, index: Number(index.toFixed(2)), total, reserve: Number(e.reserveCapital) || 0, trade: Number(e.tradeCapital) || 0 });
    prevDate = e.date; prevTotal = total;
  });
  return points;
}

export let currentUserId = null;

export function setCurrentUserId(id) { currentUserId = id; }

// Key mà lần ĐỌC gần nhất bị LỖI (mạng / máy chủ) — khác hẳn "máy chủ chưa có dòng nào". Đọc lỗi thì app chỉ đang cầm
// giá trị mặc định (rỗng); ghi tiếp là đè bản rỗng lên dữ liệu thật (13/12 mất danh sách tài khoản kiểu này). Vì vậy
// writeRow TỪ CHỐI ghi key đang nằm ở đây, cho tới khi đọc lại key đó thành công. Các mục đi qua keySync.js cũng ghi vào sổ
// này khi chưa đọc được lần nào — App hiện dải báo và tự đọc lại.
export const failedLoads = new Set();
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// Đường truyền chết giữa chừng (đổi VPN, mất Wi-Fi) thì trình duyệt không tự bỏ cuộc: màn hình đứng "Đang tải" mãi. Quá giờ
// thì cắt để thử lại; lần sau chờ lâu hơn vì có thể mạng chỉ chậm.
const giveUpAfter = (ms) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };

// Có lần ghi nào đang trên đường tới máy chủ không — để hiện "Đang lưu…" và hỏi lại khi đóng tab. Mấy mục ghi ngầm thì không báo.
export const QUIET_KEYS = new Set(["uiSettings", "mt5InboxSeen", "dnseInboxSeen", "backups"]);
const writingKeys = new Map(); // key → số lần ghi đang chạy
let savingListener = null;
export const savingNow = () => [...writingKeys].some(([k, n]) => n > 0 && !QUIET_KEYS.has(k));
export function onSaving(cb) { savingListener = cb; return () => { if (savingListener === cb) savingListener = null; }; }

// Một mục trên máy chủ: { value, stamp }, stamp null = chưa có dòng nào; null = đọc hỏng cả ba lần.
export async function readRow(key) {
  if (!currentUserId) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { data, error } = await supabase
        .from("app_data")
        .select("value, updated_at")
        .eq("user_id", currentUserId)
        .eq("key", key)
        .abortSignal(giveUpAfter(10000 * 2 ** attempt))
        .maybeSingle();
      if (!error) return data ? { value: data.value, stamp: data.updated_at } : { value: undefined, stamp: null };
    } catch (e) { /* thử lại */ }
    if (attempt < 2) await pause(400 * (attempt + 1));
  }
  console.error("storage get failed", key);
  return null;
}

export async function safeGet(key, fallback) {
  if (!currentUserId) return fallback;
  const row = await readRow(key);
  if (!row) { failedLoads.add(key); return fallback; }
  failedLoads.delete(key);
  return row.stamp ? row.value : fallback;
}

// Dấu thời gian lần ghi gần nhất của nhiều mục, một lượt hỏi (nhẹ, không tải giá trị): Map key → dấu. null = hỏi hỏng.
export async function readStamps(keys) {
  if (!currentUserId) return null;
  try {
    const { data, error } = await supabase
      .from("app_data")
      .select("key, updated_at")
      .eq("user_id", currentUserId)
      .in("key", keys)
      .abortSignal(giveUpAfter(12000));
    return error ? null : new Map((data || []).map((r) => [r.key, r.updated_at]));
  } catch (e) {
    return null;
  }
}

// Mọi ô có key bắt đầu bằng `prefix` (vd "slMove:", "slHist:") — trả null khi lỗi, [] khi không có.
export async function safeList(prefix) {
  if (!currentUserId) return null;
  try {
    const { data, error } = await supabase
      .from("app_data")
      .select("key, value, updated_at")
      .eq("user_id", currentUserId)
      .like("key", `${prefix}%`);
    if (error) return null;
    return data || [];
  } catch (e) {
    return null;
  }
}

// Nhiều ô biết trước tên, một lượt hỏi: Map key → giá trị (ô chưa có thì không nằm trong Map). null = hỏi lỗi, để nơi gọi
// giữ số đang có thay vì hiểu nhầm là "không có gì".
export async function safeGetMany(keys) {
  if (!currentUserId) return null;
  if (!keys.length) return new Map();
  try {
    const { data, error } = await supabase
      .from("app_data")
      .select("key, value")
      .eq("user_id", currentUserId)
      .in("key", keys);
    if (error) return null;
    return new Map((data || []).map((r) => [r.key, r.value]));
  } catch (e) {
    return null;
  }
}

// Máy chủ từ chối CẢ khối nếu trong đó có một ký tự hỏng: nửa biểu tượng cảm xúc (cắt chữ đúng giữa 😀) hoặc ký tự 0 dán từ nơi
// khác. Bỏ riêng ký tự đó đi, không thì từ lúc ấy cả mục không lưu được nữa.
const BAD_CHAR = /[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]|\0/g;
const mend = (v) => {
  if (typeof v === "string") return v.replace(BAD_CHAR, (c) => (c.length === 2 ? c : ""));
  if (Array.isArray(v)) return v.map(mend);
  return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mend(x)])) : v;
};
export const storable = (v) => (/\\u(d[89a-f]|0000)/.test(JSON.stringify(v)) ? mend(v) : v);

// Một lần ghi. `expect` = dấu thời gian phải còn đúng trên máy chủ (null = phải chưa có dòng nào): nơi khác vừa ghi thì KHÔNG
// ghi, trả "conflict". Không truyền `expect` thì ghi thẳng.
export async function writeRow(key, value, stamp, expect) {
  if (!currentUserId) return false;
  if (failedLoads.has(key)) { console.error("storage set blocked — key chưa tải được", key); return false; }
  writingKeys.set(key, (writingKeys.get(key) || 0) + 1);
  if (savingListener) savingListener();
  try {
    const row = { value: storable(value), updated_at: stamp || new Date().toISOString() };
    const full = { user_id: currentUserId, key, ...row };
    const table = supabase.from("app_data");
    const ask = expect ? table.update(row).eq("user_id", currentUserId).eq("key", key).eq("updated_at", expect).select("key")
      : expect === null ? table.upsert(full, { onConflict: "user_id,key", ignoreDuplicates: true }).select("key")
        : table.upsert(full, { onConflict: "user_id,key" });
    const { data, error } = await ask.abortSignal(giveUpAfter(60000));
    if (error) { console.error("storage set failed", key, error); return false; }
    return expect === undefined || (data || []).length ? true : "conflict";
  } catch (e) {
    console.error("storage set failed", key, e);
    return false;
  } finally {
    writingKeys.set(key, Math.max(0, (writingKeys.get(key) || 1) - 1));
    if (savingListener) savingListener();
  }
}

// Sửa một ô mà App không giữ trong bộ lưu chung (bảng SL cổ phiếu VN, hàng chờ cảnh báo, lệnh hẹn…). Bot hoặc máy kia cũng ghi
// mấy ô này, nên lần nào cũng đọc bản mới nhất, sửa trên bản đó và chỉ ghi khi chưa ai chen vào giữa; có người chen thì đọc
// lại rồi sửa tiếp. `change(bản đang có)` trả bản mới, trả undefined là thôi không ghi; nó có thể được gọi mấy lần.
// Trả { value } = bản trên máy chủ sau cùng, null = đọc / ghi hỏng.
const editing = new Map(); // mỗi ô sửa từng lần một: bấm liền tay thì lần sau chờ lần trước ghi xong
export function editRow(key, change) {
  const run = async () => {
    for (let i = 0; i < 6; i++) {
      const row = await readRow(key);
      if (!row) return null;
      failedLoads.delete(key);
      const next = change(row.stamp ? row.value : undefined);
      if (next === undefined) return { value: row.value };
      const ok = await writeRow(key, next, newStamp(), row.stamp);
      if (ok !== "conflict") return ok ? { value: next } : null;
    }
    return null;
  };
  const p = (editing.get(key) || Promise.resolve()).then(run, run);
  editing.set(key, p);
  return p;
}

export function normalizeResources(rs) {
  const merged = { ...DEFAULT_RESOURCES, ...(rs || {}) };
  merged.accounts = (merged.accounts || []).map((a) =>
    typeof a === "string"
      ? { id: uid(), name: a, broker: "", currency: "USD", initialBalance: 0, parentId: "" }
      // id là thứ nối cha-con. Bản sao lưu cũ (hoặc file sửa tay) có thể có tài khoản dạng
      // object mà thiếu id — thiếu thì accountOptions đệ quy vô hạn và cả app trắng màn hình.
      : { initialBalance: 0, parentId: "", ...a, id: a.id || uid() }
  );
  if (!merged.sessions || !merged.sessions.length) merged.sessions = DEFAULT_RESOURCES.sessions;
  merged.fxRates = { ...DEFAULT_RESOURCES.fxRates, ...(merged.fxRates || {}), USD: 1 };
  if (!merged.setupGroups || typeof merged.setupGroups !== "object" || Array.isArray(merged.setupGroups)) merged.setupGroups = {};
  if (!merged.symbolGroups || typeof merged.symbolGroups !== "object" || Array.isArray(merged.symbolGroups)) merged.symbolGroups = {};
  // Cập nhật một lần theo SYMBOL_CATALOG: đủ mã FX / hàng hoá đang giao dịch, đúng thứ tự và nhóm như
  // watchlist; bỏ 4 mã mặc định đời đầu (GC, CL, ES, NQ). Mã khác bạn tự thêm (cổ phiếu…) giữ nguyên ở sau.
  // Đọc phiên bản từ dữ liệu đã lưu (rs), không phải `merged` — merged đã trộn số phiên bản mặc định.
  const savedCatalogV = rs ? Number(rs.symbolCatalogV) || 0 : SYMBOL_CATALOG_VERSION;
  if (savedCatalogV < SYMBOL_CATALOG_VERSION) {
    const catalog = SYMBOL_CATALOG.flatMap((g) => g.symbols);
    // So theo mã bỏ dấu: USDJPY và USD/JPY là một — giữ cách viết của danh sách chuẩn
    const compact = (x) => String(x || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    const inCatalog = new Set(catalog.map(compact));
    const legacy = new Set([...LEGACY_DEFAULT_SYMBOLS, ...LEGACY_SYMBOL_ALIASES]);
    const seen = new Set();
    const groups = { ...merged.symbolGroups };
    const others = (merged.symbols || []).filter((x) => {
      const raw = String(x || "").trim().toUpperCase();
      const k = compact(x);
      const drop = !k || inCatalog.has(k) || legacy.has(raw) || seen.has(k);
      if (drop) delete groups[x];
      else seen.add(k);
      return !drop;
    });
    LEGACY_DEFAULT_SYMBOLS.forEach((x) => { delete groups[x]; });
    SYMBOL_CATALOG.forEach((g) => g.symbols.forEach((x) => { groups[x] = g.group; }));
    merged.symbols = [...catalog, ...others];
    merged.symbolGroups = groups;
    merged.symbolCatalogV = SYMBOL_CATALOG_VERSION;
  }
  // Dọn một lần hai mục checklist đã có chỗ khác lo: ảnh vào/ra lệnh nằm trong % hoàn thành,
  // còn review nguội thành mục "Nhìn lại sau" có hạn ngày. Cờ checklistTrimmed để nếu bạn tự
  // thêm lại đúng hai tên đó thì lần sau không bị dọn nữa — dọn một lần rồi thôi.
  if (!merged.checklistTrimmed) {
    merged.checklistItems = (merged.checklistItems || []).filter((x) => !LEGACY_CHECKLIST_ITEMS.has(String(x || "").trim().toLowerCase()));
    merged.checklistTrimmed = true;
  }
  return merged;
}

// Chia danh sách theo nhóm: mục chưa có nhóm đứng đầu (không tiêu đề), rồi tới từng nhóm theo
// thứ tự mục đầu tiên của nhóm đó trong danh sách — kéo thả ở Tài nguyên là đổi được thứ tự nhóm.
export function groupResourceOptions(options, groupOf) {
  const loose = [];
  const groups = new Map();
  (options || []).forEach((o) => {
    const g = String((groupOf && groupOf[o]) || "").trim();
    if (!g) { loose.push(o); return; }
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(o);
  });
  return { loose, groups: [...groups].map(([name, items]) => ({ name, items })) };
}

const LEGACY_CHECKLIST_ITEMS = new Set(["có screenshot", "co screenshot", "có review", "co review", "có ghi lại nhật ký", "co ghi lai nhat ky"]);

// Forex/hàng hoá vào ra trong ngày nên giờ khớp lệnh mới là thứ đáng tin; cổ phiếu giữ
// nhiều ngày thì chỉ cần đúng ngày. Bỏ trống = có đồng bộ giờ, để tài khoản cũ giữ nguyên
// hành vi mặc định.
export function accountSyncsTime(account) {
  return !account || account.syncBrokerTime !== false;
}

// Trả null khi tiền tệ đó chưa có tỷ giá dùng được (thiếu, 0, âm, không phải số).
// Không có hàm này thì chỗ nào cũng phải tự đoán, và cái đoán ấy là 1:1 — im lặng và sai.
export function fxRate(currency, fxRates) {
  if (!currency || currency === "USD") return 1;
  const r = Number(fxRates && fxRates[currency]);
  return Number.isFinite(r) && r > 0 ? r : null;
}

export function toUSD(amount, currency, fxRates) {
  const rate = fxRate(currency, fxRates);
  // Vẫn quy 1:1 như trước để con số không đổi đột ngột — nhưng mọi nơi hiện số USD phải
  // gọi kèm missingFxAccounts() để nói ra là số đó không đáng tin.
  return rate === null ? amount : amount / rate;
}

// Những tài khoản có mặt trong tập lệnh này mà tiền tệ chưa có tỷ giá. Truyền trades = null
// để soi toàn bộ tài khoản trong Tài nguyên.
export function missingFxAccounts(resources, trades) {
  const accounts = (resources && resources.accounts) || [];
  const fx = resources && resources.fxRates;
  const inScope = trades ? new Set((trades || []).map((t) => t && t.account).filter(Boolean)) : null;
  const bad = accounts.filter((a) => {
    if (!a || !a.name) return false;
    if (inScope && !inScope.has(a.name)) return false;
    return fxRate(a.currency, fx) === null;
  });
  const byCurrency = new Map();
  bad.forEach((a) => {
    const c = a.currency || "—";
    if (!byCurrency.has(c)) byCurrency.set(c, []);
    byCurrency.get(c).push(a.name);
  });
  return Array.from(byCurrency, ([currency, names]) => ({ currency, accounts: names }));
}

// Lãi/lỗ của một lệnh quy đổi sang USD theo tiền tệ của tài khoản.
// Bắt buộc dùng khi gộp nhiều tài khoản lại (lịch, tổng quan, sắp xếp) — nếu không
// một lệnh VNĐ sẽ nuốt trọn tổng của cả tháng vì con số lớn gấp hàng chục nghìn lần.
export function tradeProfitUSD(t, resources) {
  const { profit } = computeResult(t);
  if (profit === null) return null;
  const acc = ((resources && resources.accounts) || []).find((a) => a.name === t.account);
  return toUSD(profit, acc ? acc.currency : "USD", resources && resources.fxRates);
}

export function tradeCurrency(t, resources) {
  const acc = ((resources && resources.accounts) || []).find((a) => a.name === t.account);
  return acc && acc.currency ? acc.currency : "USD";
}

// Với mỗi loại tài nguyên: đổi tên nó thì phải đổi theo ở những trường nào của lệnh / setup miss / skip.
// Thiếu bảng này là đổi tên xong toàn bộ dữ liệu cũ rơi ra khỏi thống kê và bộ lọc.
export const RESOURCE_TRADE_FIELDS = {
  symbols: { trade: ["symbol"], missed: ["symbol"], skipped: ["symbol"], variant: ["symbol"] },
  setups: { trade: ["setup"], missed: ["setup"], skipped: ["setup"], variant: ["setup"] },
  setupBonus: { trade: ["setupBonus"] },
  setupNotes: { trade: ["setupNote"] },
  entrySkills: { trade: ["entrySkill"] },
  inTradeSkills: { trade: ["inTradeSkill"] },
  exitSkills: { trade: ["exitSkill"] },
  psychologies: { trade: ["psychology"] },
  riskActions: { trade: ["riskAction"] },
  timeframes: { trade: ["timeframe"], missed: ["timeframe"], skipped: ["timeframe"], variant: ["timeframe"] },
  sessions: { trade: ["session"] },
  missReasons: { missed: ["reason"] },
  skipReasons: { skipped: ["reason"] },
  checklistItems: { checklistKey: true },
  lessonCategories: { lessonArray: ["categories"] },
  issueTypes: { tradeIssues: true },
  structureScores: { trade: ["structureScore"] },
};

// Đọc ra số rồi viết lại theo một kiểu duy nhất: "7,5" → "7.5", "07" → "7". Lệnh cũ đều lưu
// dạng "7.5" (dấu chấm), để "7,5" lọt vào thì thành hai mức khác nhau cho cùng một điểm, và
// trang Phân tích ĐCT tách chúng ra làm hai thẻ.
export function normalizeStructureScore(raw) {
  const text = String(raw === null || raw === undefined ? "" : raw).trim();
  if (!text) return { error: "" };
  const n = structureScoreNumber(text);
  if (n === null) return { error: `"${text}" không phải số — điểm cấu trúc chỉ nhận số, VD 7.5 hay 11.` };
  if (n < 0) return { error: "Điểm cấu trúc không âm được." };
  return { value: String(Math.round(n * 1e6) / 1e6) };
}

// Sinh một dải điểm đều nhau, VD 0 → 12 bước 0.5. Làm tròn từng mức vì cộng dồn 0.1 nhiều lần
// sẽ ra 0.30000000000000004. Chặn 200 mức: gõ nhầm bước 0.001 thì ô chọn điểm dài cả nghìn
// dòng, không ai chọn nổi.
export const STRUCTURE_RANGE_MAX = 200;

export function structureScaleRange(from, to, step) {
  const a = structureScoreNumber(from);
  const b = structureScoreNumber(to);
  const st = structureScoreNumber(step);
  if (a === null || b === null || st === null) return { error: "Điền đủ ba ô: từ, đến và bước." };
  if (a < 0) return { error: "Điểm bắt đầu không âm được." };
  if (st <= 0) return { error: "Bước phải lớn hơn 0." };
  if (b < a) return { error: "Điểm kết thúc phải lớn hơn hoặc bằng điểm bắt đầu." };
  const count = Math.floor((b - a) / st + 1e-9) + 1;
  if (count > STRUCTURE_RANGE_MAX) return { error: `Dải này ra ${count} mức — quá nhiều để chọn trong một ô. Tăng bước lên.` };
  const values = Array.from({ length: count }, (_, i) => String(Math.round((a + i * st) * 1e6) / 1e6));
  return { values };
}

export function renameInList(items, fields, oldName, newName) {
  if (!fields || !fields.length) return { items, changed: false };
  let changed = false;
  const next = items.map((item) => {
    let copy = item;
    fields.forEach((f) => {
      if (copy[f] === oldName) {
        if (copy === item) copy = { ...item };
        copy[f] = newName;
        changed = true;
      }
    });
    return copy;
  });
  return { items: changed ? next : items, changed };
}

// Checklist lưu theo dạng { "Tên mục": true } nên đổi tên mục phải đổi cả khóa,
// nếu không mọi lệnh đã tick sẽ bị coi như chưa tick.
export function renameChecklistKey(trades, oldName, newName) {
  let changed = false;
  const next = trades.map((t) => {
    if (!t.checklist || !(oldName in t.checklist)) return t;
    const checklist = { ...t.checklist };
    checklist[newName] = checklist[oldName];
    delete checklist[oldName];
    changed = true;
    return { ...t, checklist };
  });
  return { items: changed ? next : trades, changed };
}

export function renameInArrayField(items, fields, oldName, newName) {
  let changed = false;
  const next = items.map((item) => {
    let copy = item;
    fields.forEach((f) => {
      const arr = item[f];
      if (Array.isArray(arr) && arr.includes(oldName)) {
        if (copy === item) copy = { ...item };
        copy[f] = arr.map((v) => (v === oldName ? newName : v));
        changed = true;
      }
    });
    return copy;
  });
  return { items: changed ? next : items, changed };
}

// ---- Thoát lệnh từng phần ---------------------------------------------------
// Chốt bớt 25-50% rồi trailing phần còn lại là một lệnh chứ không phải hai, nên
// mỗi lần chốt là một dòng con của lệnh đó. R của mỗi lần vẫn chia cho rủi ro ban
// đầu của cả lệnh — chốt 50% được 300$ với rủi ro 100$ là 3R, không phải 6R.
export const PARTIAL_MAX = 4;

export function emptyPartialExit() {
  return { id: uid(), date: "", time: "", percent: "", profit: "", link: "", image: "", note: "" };
}

export function partialExitsOf(t) {
  return Array.isArray(t && t.partialExits) ? t.partialExits.filter(Boolean) : [];
}

function numOrNull(v) {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// R của một lần chốt bớt = giá đã chạy được bao nhiêu R tại lúc chốt, không phải phần
// đóng góp vào R tổng. Rủi ro chỉ ứng với đúng phần vị thế đã đóng: chốt 50% của lệnh
// rủi ro 100$ thì phần đó chỉ gánh 50$, lãi 200$ nghĩa là giá đã chạy 4R. Chia cho cả
// 100$ sẽ ra 2R và làm mọi lần chốt bớt trông tệ hơn thực tế đúng bằng tỷ lệ đã đóng.
// Giả định SL của cả vị thế là một mức — rủi ro trên mỗi cổ phiếu/lot là như nhau.
export function partialExitR(row, riskAmount) {
  const profit = numOrNull(row && row.profit);
  const risk = numOrNull(riskAmount);
  const pct = numOrNull(row && row.percent);
  if (profit === null || !risk || !pct || pct <= 0) return null;
  return profit / (risk * (pct / 100));
}

// Phần đóng góp vào R tổng của lệnh. Cộng hết các lần chốt cộng với lần đóng cuối
// thì đúng bằng R của cả lệnh — đây mới là con số ăn vào tài khoản.
export function partialExitShareR(row, riskAmount) {
  const profit = numOrNull(row && row.profit);
  const risk = numOrNull(riskAmount);
  return profit === null || !risk ? null : profit / risk;
}

export function partialExitStats(t) {
  const rows = partialExitsOf(t);
  const risk = numOrNull(t && t.riskAmount);
  let profit = 0;
  let percent = 0;
  let filled = 0;
  rows.forEach((row) => {
    const p = numOrNull(row.profit);
    if (p !== null) { profit += p; filled += 1; }
    const pc = numOrNull(row.percent);
    if (pc !== null) percent += pc;
  });
  return {
    count: rows.length, filled, profit, percent,
    remainingPercent: 100 - percent,
    rr: filled && risk ? profit / risk : null,
  };
}

export function computeResult(trade) {
  const finalProfit = numOrNull(trade.profit);
  const riskAmount = numOrNull(trade.riskAmount);
  const partial = partialExitStats(trade);
  // Lệnh chỉ tính là đã đóng khi điền lợi nhuận lần đóng cuối. Chốt bớt vài phần
  // mà chưa đóng hẳn thì vẫn là lệnh đang mở — mọi thống kê "lệnh đã đóng" đang
  // dựa vào đây, và tiền của phần còn lại thì vẫn đang chạy.
  const status = finalProfit !== null ? "closed" : "open";
  // Phí hoa hồng + qua đêm giữ dấu đúng như sàn xuất (bị trừ là số âm) nên cứ cộng thẳng.
  // Cổ phiếu giữ nhiều ngày thì khoản này ăn hẳn vào kết quả, bỏ qua là sai số thật.
  const fees = numOrNull(trade.fees) || 0;
  const profit = status === "closed" ? finalProfit + partial.profit + fees : null;
  let rr = null;
  if (profit !== null && riskAmount) rr = profit / riskAmount;
  const outcome = profit !== null ? (profit > 0 ? "win" : profit < 0 ? "loss" : "be") : null;
  return {
    profit, riskAmount, rr, outcome, status, fees,
    finalProfit, partialProfit: partial.profit, partialCount: partial.count, partialFilled: partial.filled,
  };
}

// Nhãn Đánh giá: bạn chỉ chọn Tốt hay Tồi, nửa Thắng / Thua theo lãi sau phí. Sàn sửa lãi hay thêm phí làm lệnh đổi
// dấu thì nhãn đổi theo, không còn "Tốt - Thắng" ở lệnh lỗ.
export const gradeId = (side, outcome) => `${side}-${outcome === "loss" ? "thua" : "thang"}`;
export function gradeOf(t) {
  const g = t.tradeGrade || "";
  if (!g) return "";
  const { outcome } = computeResult(t);
  return outcome === "win" || outcome === "loss" ? gradeId(g.startsWith("tot") ? "tot" : "toi", outcome) : g;
}

// Tiền một lệnh đã thực sự đưa vào tài khoản, kể cả khi lệnh còn đang chạy.
//   - Lệnh đã đóng: kết quả cuối, đã gồm phí.
//   - Lệnh còn mở: tổng các lần chốt bớt đã điền. Tiền này về tài khoản thật rồi, bỏ ra khỏi
//     số dư là sai số dư, sai đường cong vốn, sai luôn drawdown và % rủi ro (vì mẫu số thiếu).
// KHÔNG cộng phí của lệnh còn mở: phí qua đêm tăng dần mỗi ngày, chỉ chốt được lúc đóng lệnh.
export function bankedProfit(t) {
  const r = computeResult(t);
  if (r.status === "closed") return r.profit || 0;
  return r.partialFilled ? r.partialProfit : 0;
}

// Cùng số tiền đó nhưng kèm ngày, cho đường cong vốn. Lệnh đã đóng vẫn gom về một mốc ở ngày
// đóng như trước. Lệnh còn mở thì mỗi lần chốt bớt là một mốc riêng đúng ngày chốt — đó mới là
// lúc tiền vào, dồn hết về ngày vào lệnh sẽ vẽ sai chỗ. `at` để xếp các mốc trong cùng một ngày.
export function bankedEvents(t) {
  const r = computeResult(t);
  const event = (exitDate, exitTime, amount) => ({ date: exitDate, at: closeKey({ exitDate, exitTime, createdAt: t.createdAt }), amount });
  if (r.status === "closed") return r.profit ? [event(dateKey(t), t.exitTime, r.profit)] : [];
  return partialExitsOf(t)
    .map((row) => event(row.date || dateKey(t), row.time, numOrNull(row.profit)))
    .filter((e) => e.amount);
}

// Chốt bớt rồi thì phần vị thế đã đóng không còn gì để mất — rủi ro đang treo chỉ ứng với phần
// chưa đóng. Không ghi % chốt thì coi như còn nguyên: thà tính dư còn hơn tính thiếu.
export function openRiskShare(t) {
  const s = partialExitStats(t);
  if (!(s.percent > 0)) return 1;
  return Math.min(1, Math.max(0, s.remainingPercent / 100));
}

export function accountsInFamily(accounts, name) {
  const names = accountFamily(accounts, name);
  return (accounts || []).filter((a) => a && a.name && names.has(a.name));
}

// Phạm vi tính toán của một tài khoản: mặc định là chính nó, nhưng nếu nó là tài khoản tổng
// thì gồm cả các tài khoản bên dưới. Mọi hàm tính số dư/đường cong/rủi ro đều nhận phạm vi này,
// nhờ vậy thẻ "Forex" không còn hiện 0 lệnh trong khi bên dưới có hàng trăm.
export function familyScope(account, accounts, fxRates) {
  // Tài khoản thử nằm trong nhóm thì không cộng vào số của nhóm; xem riêng chính nó thì vẫn đủ.
  const members = accounts ? accountsInFamily(accounts, account && account.name).filter((a) => !a.test || account.test || a.id === account.id) : [];
  const list = members.length ? members : [account].filter(Boolean);
  const currencies = new Set(list.map((a) => a.currency || "USD"));
  // Nhóm trộn nhiều loại tiền thì quy hết về USD — cộng thẳng số khác đơn vị là vô nghĩa.
  const mixed = currencies.size > 1;
  const currency = mixed ? "USD" : (list[0] && list[0].currency) || "USD";
  const conv = (amount, name) => {
    if (!mixed) return amount;
    const a = list.find((x) => x.name === name);
    return toUSD(amount, a && a.currency, fxRates);
  };
  return {
    members: list,
    isGroup: list.length > 1,
    ids: new Set(list.map((a) => a.id)),
    names: new Set(list.map((a) => a.name)),
    initial: list.reduce((sum, a) => sum + conv(Number(a.initialBalance) || 0, a.name), 0),
    currency, mixed,
    convId: (amount, id) => conv(amount, (list.find((x) => x.id === id) || {}).name),
    convName: conv,
  };
}

function ownScope(account) {
  return {
    members: [account], isGroup: false,
    ids: new Set([account.id]), names: new Set([account.name]),
    initial: Number(account.initialBalance) || 0,
    currency: account.currency || "USD", mixed: false,
    convId: (x) => x, convName: (x) => x,
  };
}

export function accountBalance(account, ledger, trades, scope) {
  const sc = scope || ownScope(account);
  let bal = sc.initial;
  ledger.forEach((e) => {
    const amt = Number(e.amount) || 0;
    if (sc.ids.has(e.accountId)) {
      const v = sc.convId(amt, e.accountId);
      if (e.type === "deposit") bal += v;
      else if (e.type === "withdraw") bal -= v;
      else if (e.type === "transfer") bal -= v;
    }
    // Chuyển vốn giữa hai tài khoản trong cùng nhóm thì trừ bên này cộng bên kia, tự triệt tiêu.
    if (e.type === "transfer" && sc.ids.has(e.toAccountId)) bal += sc.convId(amt, e.toAccountId);
  });
  trades.forEach((t) => {
    if (sc.names.has(t.account)) {
      const banked = bankedProfit(t);
      if (banked) bal += sc.convName(banked, t.account);
    }
  });
  return bal;
}

// EA kéo SL lại gần thì chạm SL mất ít hơn lúc vào. `left` = Map id lệnh → phần rủi ro còn lại (lib/openSl.js); lệnh không có
// trong đó thì tính đủ như lúc vào.
const slShare = (t, left) => { const v = left ? left.get(t.id) : undefined; return Number.isFinite(v) ? v : 1; };

// money / pct = rủi ro CÒN LẠI; entryMoney / entryPct = rủi ro lúc vào, để chỗ hiện nói được vì sao hai số khác nhau.
export function accountOpenRisk(account, ledger, trades, scope, left) {
  const sc = scope || ownScope(account);
  const openTrades = trades.filter((t) => sc.names.has(t.account) && computeResult(t).status === "open");
  const balance = accountBalance(account, ledger, trades, sc);
  // Vẫn phải trả về vốn kể cả khi không có lệnh nào mở: totalOpenRisk cộng vốn của MỌI tài
  // khoản làm mẫu số, thiếu một cái là tổng ra NaN.
  if (!openTrades.length) return { pct: 0, count: 0, money: 0, entryPct: 0, entryMoney: 0, unmeasured: 0, balance, currency: sc.currency };
  // Với một nhóm, KHÔNG cộng thẳng % của từng tài khoản con: 3% của tài khoản 1.000$ và 3% của
  // tài khoản 10.000$ không phải 6% của cả nhóm. Quy về tiền rồi mới chia cho vốn cả nhóm.
  let money = 0;
  let entryMoney = 0;
  // Lệnh không ghi rủi ro thì cộng 0 — nhưng phải ĐẾM lại. Bỏ qua im lặng là con số cảnh báo
  // nói dối theo hướng nguy hiểm nhất: 4 lệnh cổ phiếu đang cầm mà badge hiện "0.00% · 4 lệnh"
  // đọc thành "đang mở nhưng không rủi ro gì", trong khi tiền vẫn nằm ngoài thị trường.
  let unmeasured = 0;
  openTrades.forEach((t) => {
    // Đã chốt bớt 50% thì chỉ còn nửa vị thế đang treo, đừng tính đủ rủi ro ban đầu.
    const share = openRiskShare(t);
    if (share <= 0) return;
    const held = slShare(t, left);
    const add = (v) => { const m = sc.convName(v * share, t.account); entryMoney += m; money += m * held; };
    // SL đã qua giá vào thì không còn gì để mất, chưa ghi rủi ro cũng biết là 0.
    const miss = () => { if (held > 0) unmeasured += 1; };
    const amt = numOrNull(t.riskAmount);
    if (amt !== null) { add(amt); return; }
    const pct = numOrNull(t.riskPercent);
    if (pct === null) { miss(); return; }
    const own = sc.members.find((a) => a.name === t.account);
    // Có %risk nhưng tài khoản chưa có vốn thì cũng không quy ra tiền được.
    const ownBalance = own ? accountBalance(own, ledger, trades) : 0;
    if (!own || !ownBalance) { miss(); return; }
    add((ownBalance * pct) / 100);
  });
  const pctOf = (v) => (balance ? (v / balance) * 100 : 0);
  return { pct: pctOf(money), count: openTrades.length, money, entryPct: pctOf(entryMoney), entryMoney, unmeasured, balance, currency: sc.currency };
}

// Tài khoản đã ngừng (VD "Hàng Hóa" sau khi hàng hóa chuyển sang đánh chung tài khoản Trading): lệnh
// cũ giữ nguyên tên tài khoản để lịch sử và báo cáo các kỳ trước vẫn đúng, nhưng tài khoản biến khỏi
// các ô chọn dùng để nhập mới. `keep`: tên đang được chọn — sửa một lệnh cũ của tài khoản đã ngừng
// vẫn phải thấy đúng tài khoản của nó.
export const isAccountClosed = (a) => !!(a && a.closed);
export function openAccounts(accounts, keep) {
  return (accounts || []).filter((a) => a && (!a.closed || (keep && a.name === keep)));
}

// Khung thời gian của một tài khoản (tài khoản đặt theo khung: Ngắn = H3/H4, Trung = H8…). Ghi ở tab
// Tài khoản thì dùng đúng thứ tự đó, khung đầu là mặc định. Chưa ghi thì đoán theo các lệnh đã có của
// tài khoản, khung của lệnh gần nhất đứng đầu — `configured` false để form chỉ tự điền chứ không
// cảnh báo "lệch khung".
export function accountTimeframes(account, trades) {
  if (!account) return { list: [], configured: false };
  const own = (account.timeframes || []).filter(Boolean);
  if (own.length) return { list: own, configured: true };
  const seen = [];
  (trades || [])
    .filter((t) => t && t.account === account.name && t.timeframe)
    .sort((a, b) => `${b.entryDate || ""} ${b.entryTime || ""}`.localeCompare(`${a.entryDate || ""} ${a.entryTime || ""}`))
    .forEach((t) => { if (!seen.includes(t.timeframe)) seen.push(t.timeframe); });
  return { list: seen, configured: false };
}

// Tài khoản gốc = không thuộc nhóm nào, HOẶC thuộc một nhóm đã bị xóa. Vế sau quan trọng:
// thiếu nó thì tài khoản mồ côi rơi khỏi mọi tổng cộng và biến mất khỏi trang Tài khoản.
export function rootAccounts(accounts) {
  const list = (accounts || []).filter((a) => a && a.name);
  return list.filter((a) => !a.parentId || !list.some((p) => p.id === a.parentId));
}

// Tài khoản được tính vào các con số TỔNG (tổng vốn, rủi ro toàn bộ): bỏ tài khoản thử (kèm cả nhánh bên dưới) và tài khoản đã
// ngừng không còn lệnh mở. Hai con số đứng cạnh nhau phải chia cho cùng một tổng, nên mọi chỗ cộng tổng đều lấy từ đây.
export function countedAccounts(accounts, trades) {
  const list = (accounts || []).filter((a) => a && a.name);
  const test = new Set(list.filter((a) => a.test).flatMap((a) => [...accountFamily(list, a.name)]));
  const busy = (a) => (trades || []).some((t) => t && t.account === a.name && computeResult(t).status === "open");
  return list.filter((a) => !test.has(a.name) && (!a.closed || busy(a)));
}

// Rủi ro đang treo trên TẤT CẢ tài khoản gộp lại. Sáu tài khoản mỗi cái 3% không phải là bạn
// đang chịu 3% — là 18% tài sản. Từng thẻ tài khoản chỉ nói phần của nó, không chỗ nào nói
// con số toàn cục, mà đúng con số đó mới là thứ giết tài khoản trong một phiên xấu.
// Cộng theo tài khoản gốc (mỗi gốc đã gộp cả nhánh) để không đếm trùng, không sót.
export function totalOpenRisk(accounts, ledger, trades, fxRates, left) {
  const list = countedAccounts(accounts, trades);
  const roots = rootAccounts(list);
  const scopes = roots.map((a) => ({ a, sc: familyScope(a, list, fxRates) }));
  const mixed = new Set(scopes.map((x) => x.sc.currency)).size > 1;
  const currency = mixed ? "USD" : (scopes[0] && scopes[0].sc.currency) || "USD";
  let money = 0;
  let entryMoney = 0;
  let equity = 0;
  let count = 0;
  let unmeasured = 0;
  scopes.forEach(({ a, sc }) => {
    const r = accountOpenRisk(a, ledger, trades, sc, left);
    const conv = (v) => (mixed ? toUSD(v, sc.currency, fxRates) : v);
    money += conv(r.money);
    entryMoney += conv(r.entryMoney);
    equity += conv(r.balance);
    count += r.count;
    unmeasured += r.unmeasured || 0;
  });

  // Lệnh đang mở mà tên tài khoản không còn trong Tài nguyên (đã xóa hoặc đổi tên) không nằm
  // trong scope nào, nên trước đây rơi thẳng ra ngoài con số này — thẻ báo 2% trong khi thực
  // tế đang treo 7%. Báo THIẾU một con số cảnh báo rủi ro là hướng sai nguy hiểm nhất, nên
  // vẫn cộng vào tiền rủi ro. Vốn thì không cộng được (tài khoản đó không còn để tính số dư),
  // nghĩa là % nghiêng về phía thận trọng — và thẻ nói thẳng ra là đang có bao nhiêu lệnh như vậy.
  const known = new Set((accounts || []).filter((a) => a && a.name).map((a) => a.name));
  const orphanTrades = (trades || []).filter(
    (t) => t && t.account && !known.has(t.account) && computeResult(t).status === "open"
  );
  let orphanMoney = 0;
  let orphanUnknown = 0;
  orphanTrades.forEach((t) => {
    const share = openRiskShare(t);
    const amt = numOrNull(t.riskAmount);
    // Không có tiền rủi ro tuyệt đối thì đành chịu: %rủi ro cần số dư tài khoản, mà tài khoản
    // đó không còn. Đếm riêng để thẻ nói "còn N lệnh chưa tính được" thay vì lặng lẽ bỏ qua.
    if (amt === null || share <= 0) { orphanUnknown += 1; return; }
    orphanMoney += amt * share;
  });

  const totalMoney = money + orphanMoney;
  const totalEntry = entryMoney + orphanMoney;
  return {
    money: totalMoney, equity, count: count + orphanTrades.length, currency, mixed,
    pct: equity ? (totalMoney / equity) * 100 : 0,
    entryMoney: totalEntry, entryPct: equity ? (totalEntry / equity) * 100 : 0,
    // Lệnh đang mở nhưng chưa ghi rủi ro — không nằm trong `money`, nên % bên trên chỉ nói
    // được phần đã đo. Cổ phiếu nhập từ sàn rơi hết vào đây vì sàn không biết SL của bạn.
    unmeasured: unmeasured + orphanUnknown,
    orphan: { count: orphanTrades.length, money: orphanMoney, unknown: orphanUnknown,
      accounts: Array.from(new Set(orphanTrades.map((t) => t.account))) },
  };
}

const RISK_ALERT_LOSS_STREAK = 10;
const RISK_ALERT_DRAWDOWN_PCT = 7;

export function accountRiskAlert(account, ledger, trades) {
  const closed = sortedByCloseDate(closedOf(trades).filter((x) => x.t.account === account.name));

  let consecutiveLosses = 0;
  for (let i = closed.length - 1; i >= 0; i--) {
    if (closed[i].r.outcome === "loss") consecutiveLosses++;
    else if (closed[i].r.outcome === "win") break;
  }

  const curve = buildBalanceCurve(account, ledger, trades);
  let peak = -Infinity;
  curve.forEach((p) => { if (p.balance > peak) peak = p.balance; });
  const current = curve.length ? curve[curve.length - 1].balance : 0;
  const drawdownPercent = peak > 0 ? Math.max(0, ((peak - current) / peak) * 100) : 0;

  const streakTriggered = consecutiveLosses >= RISK_ALERT_LOSS_STREAK;
  const drawdownTriggered = drawdownPercent >= RISK_ALERT_DRAWDOWN_PCT;
  const reasons = [];
  if (streakTriggered) reasons.push(`${consecutiveLosses} lệnh thua liên tiếp`);
  if (drawdownTriggered) reasons.push(`Sụt giảm ${drawdownPercent.toFixed(1)}% từ đỉnh vốn`);

  return {
    accountName: account.name,
    consecutiveLosses,
    drawdownPercent,
    streakTriggered,
    drawdownTriggered,
    triggered: streakTriggered || drawdownTriggered,
    reasons,
  };
}

// ——— Chuỗi thắng / thua liên tiếp ———
// Lệnh hòa không làm đứt chuỗi và cũng không kéo dài nó: R của nó bằng 0 nên bỏ qua
// hẳn cũng không mất gì, mà chuỗi thì đọc đúng như lúc ngồi trade.
function sortedByCloseDate(closed) {
  return [...closed].sort((a, b) => byCloseOrder(a.t, b.t));
}

// Sụt sâu nhất theo R (Max DD): đường R cộng dồn tụt từ đỉnh xuống đáy bao nhiêu — lệnh thắng xen giữa
// vẫn tính chung cả đợt (khác "chuỗi thua tốn nhất" chỉ cộng các lệnh thua liền nhau). Tính trên mọi lệnh
// đã đóng có R, kể cả lệnh hoà, nên Tổng quan và trang Chuỗi dùng chung hàm này để luôn ra cùng một số.
// Trả thêm đợt sụt đó: từ ngày nào đến ngày nào, mấy lệnh thắng / thua / hoà, đã gỡ lại đỉnh chưa.
export function maxDrawdownR(closed) {
  const list = sortedByCloseDate(closed).filter((x) => x.r.rr !== null && Number.isFinite(x.r.rr));
  let cum = 0, peak = 0, peakAt = -1, best = null;
  const cums = list.map((x) => { cum += x.r.rr; return cum; });
  cums.forEach((c, i) => {
    if (c > peak) { peak = c; peakAt = i; }
    const dd = peak - c;
    if (dd > 1e-9 && (!best || dd > best.r)) best = { r: dd, peakAt, troughAt: i, peak };
  });
  const last = cums.length ? cums[cums.length - 1] : 0;
  const currentPeak = Math.max(0, ...cums);
  const current = currentPeak - last;
  if (!best) return { r: 0, current, count: list.length };
  const seg = list.slice(best.peakAt + 1, best.troughAt + 1);
  const rec = cums.findIndex((c, i) => i > best.troughAt && c >= best.peak - 1e-9);
  return {
    r: best.r, current, count: list.length,
    from: seg.length ? dateKey(seg[0].t) || "" : "",
    to: dateKey(list[best.troughAt].t) || "",
    peakDate: best.peakAt >= 0 ? dateKey(list[best.peakAt].t) || "" : "",
    trades: seg.length,
    wins: seg.filter((x) => x.r.outcome === "win").length,
    losses: seg.filter((x) => x.r.outcome === "loss").length,
    be: seg.filter((x) => x.r.outcome !== "win" && x.r.outcome !== "loss").length,
    recovered: rec >= 0, recoveredDate: rec >= 0 ? dateKey(list[rec].t) || "" : "",
  };
}

// Đường cong cộng dồn: mỗi lệnh thắng +1, mỗi lệnh thua -1. Mỗi đoạn đi lên hoặc đi
// xuống liền mạch chính là một chuỗi, nên đỉnh và đáy của đường cong đúng là chỗ chuỗi
// kết thúc — không cần dò lại lần nữa.
export function buildStreakCurve(closed) {
  const sorted = sortedByCloseDate(closed);
  const points = [{ i: 0, date: "", symbol: "", net: 0, cumR: 0, outcome: "", streak: 0, streakType: "", rr: null }];
  const streaks = [];
  let net = 0;
  let cumR = 0;
  let cur = null;
  let beCount = 0;
  let rCovered = 0;

  sorted.forEach((x) => {
    const outcome = x.r.outcome;
    if (outcome !== "win" && outcome !== "loss") { beCount += 1; return; }
    const rr = x.r.rr !== null && Number.isFinite(x.r.rr) ? x.r.rr : null;
    net += outcome === "win" ? 1 : -1;
    if (rr !== null) { cumR += rr; rCovered += 1; }

    if (!cur || cur.type !== outcome) {
      cur = { type: outcome, length: 0, r: 0, rCount: 0, profit: 0, from: dateKey(x.t) || "", to: "", endIndex: 0, items: [] };
      streaks.push(cur);
    }
    cur.length += 1;
    cur.items.push(x);
    if (rr !== null) { cur.r += rr; cur.rCount += 1; }
    cur.profit += x.r.profit || 0;
    cur.to = dateKey(x.t) || "";

    points.push({
      i: points.length, date: dateKey(x.t) || "", symbol: x.t.symbol || "", net, cumR,
      outcome, streak: cur.length, streakType: cur.type, rr,
    });
    cur.endIndex = points.length - 1;
  });

  const wins = streaks.filter((s) => s.type === "win");
  const losses = streaks.filter((s) => s.type === "loss");
  const longest = (list) => list.reduce((best, s) => (!best || s.length > best.length ? s : best), null);
  // Chuỗi thua tốn kém nhất tính theo R, chỉ xét những chuỗi có ghi rủi ro — dài nhất
  // chưa chắc đã đắt nhất, và đó mới là điều đáng biết.
  const costliest = losses
    .filter((s) => s.rCount > 0)
    .reduce((worst, s) => (!worst || s.r < worst.r ? s : worst), null);

  return {
    points, streaks, beCount,
    total: points.length - 1,
    rCovered,
    longestWin: longest(wins),
    longestLoss: longest(losses),
    costliestLoss: costliest,
    current: streaks.length ? streaks[streaks.length - 1] : null,
  };
}

// Một lượt đi qua mọi lệnh đã đóng cho trang Chuỗi: đường R cộng dồn, đỉnh cũ, khoảng cách tới đỉnh,
// TỪNG ĐỢT SỤT (đỉnh → đáy → gỡ lại) và dải chuỗi thắng/thua theo cùng một trục số lệnh — để ba biểu
// đồ xếp chồng khớp nhau từng lệnh. Lệnh không ghi rủi ro vẫn chiếm một chỗ trên trục (R coi như 0),
// lệnh hoà không làm đứt chuỗi. Độ sâu đợt sụt lớn nhất luôn bằng maxDrawdownR(closed).r.
export function buildRiskCurve(closed) {
  const sorted = sortedByCloseDate(closed);
  const points = [{ i: 0, date: "", symbol: "", outcome: "", rr: null, cumR: 0, peak: 0, dd: 0, run: 0, runType: "" }];
  const episodes = [];
  const runs = [];
  let cum = 0, peak = 0, peakI = 0, peakDate = "", ep = null, run = null, rCovered = 0;

  sorted.forEach((x, k) => {
    const i = k + 1;
    const date = dateKey(x.t) || "";
    const outcome = x.r.outcome === "win" || x.r.outcome === "loss" ? x.r.outcome : "be";
    const rr = x.r.rr !== null && Number.isFinite(x.r.rr) ? x.r.rr : null;
    if (rr !== null) { cum += rr; rCovered += 1; }

    if (cum >= peak - 1e-9) {
      if (ep) { ep.recoveredI = i; ep.recoveredDate = date; ep = null; }
      peak = Math.max(peak, cum); peakI = i; peakDate = date;
    } else {
      if (!ep) {
        ep = { peakI, peakDate, peak, startDate: date, depth: 0, troughI: i, troughDate: date, trough: cum,
          recoveredI: null, recoveredDate: "", endI: i, wins: 0, losses: 0, be: 0, _w: 0, _l: 0, _b: 0 };
        episodes.push(ep);
      }
      if (outcome === "win") ep._w += 1; else if (outcome === "loss") ep._l += 1; else ep._b += 1;
      ep.endI = i;
      if (peak - cum > ep.depth + 1e-9) {
        ep.depth = peak - cum; ep.troughI = i; ep.troughDate = date; ep.trough = cum;
        ep.wins = ep._w; ep.losses = ep._l; ep.be = ep._b;
      }
    }

    if (outcome !== "be") {
      if (!run || run.type !== outcome) { run = { type: outcome, length: 0, r: 0, rCount: 0, startI: i, endI: i, from: date, to: date }; runs.push(run); }
      run.length += 1; run.endI = i; run.to = date;
      if (rr !== null) { run.r += rr; run.rCount += 1; }
    }
    points.push({ i, date, symbol: x.t.symbol || "", outcome, rr, cumR: cum, peak, dd: Math.min(0, cum - peak),
      run: run ? run.length : 0, runType: run ? run.type : "" });
  });

  episodes.forEach((e) => { delete e._w; delete e._l; delete e._b; });
  const last = points[points.length - 1];
  const open = episodes.length && episodes[episodes.length - 1].recoveredI === null ? episodes[episodes.length - 1] : null;
  const deepest = episodes.reduce((b, e) => (!b || e.depth > b.depth ? e : b), null);
  // Lâu gỡ nhất: số lệnh từ đỉnh tới lúc vượt lại đỉnh (đợt chưa gỡ thì tính tới lệnh cuối).
  const span = (e) => (e.recoveredI === null ? e.endI : e.recoveredI) - e.peakI;
  const slowest = episodes.reduce((b, e) => (!b || span(e) > span(b) ? e : b), null);
  return {
    points, episodes, runs, rCovered, total: sorted.length,
    deepest, slowest, open,
    cumR: last.cumR, peak: last.peak, peakI, peakDate,
    currentDD: open ? Math.max(0, last.peak - last.cumR) : 0,
    span,
  };
}

// Chuỗi thua dài cỡ nào là "bình thường" với tỷ lệ thắng này? Coi các lệnh độc lập, xác suất thua q:
// số chuỗi thua dài từ k lệnh trong N lệnh ≈ q^k × (1 + (N − k) × p). So với số lần đã gặp thật để biết
// chuỗi thua đến từ xác suất (chịu được) hay dày hơn ngẫu nhiên (đánh tệ đi sau khi thua).
export function streakExpectation(curve) {
  const streaks = curve.streaks || [];
  const n = curve.total || 0;
  const wins = streaks.filter((s) => s.type === "win").reduce((a, s) => a + s.length, 0);
  if (!n || !wins || wins === n) return null;
  const p = wins / n, q = 1 - p;
  const lossRuns = streaks.filter((s) => s.type === "loss");
  const longest = lossRuns.reduce((m, s) => Math.max(m, s.length), 0);
  const expectedLongest = Math.max(1, Math.round(Math.log(Math.max(n * p, 1.0001)) / Math.log(1 / q)));
  const rows = [2, 3, 4, 5, 6, 8, 10, 12, 15, 20].map((k) => {
    const expected = k > n ? 0 : Math.pow(q, k) * (1 + (n - k) * p);
    return { k, actual: lossRuns.filter((s) => s.length >= k).length, expected, every: 1 / (p * Math.pow(q, k)) };
  }).filter((r) => r.actual > 0 || r.expected >= 0.3);
  return { n, p, q, winRate: p * 100, longest, expectedLongest, rows };
}

// ——— Báo cáo theo kỳ (tuần / tháng) theo tài khoản ———
// Tuần tính từ Thứ 2 đến Chủ nhật, đúng nhịp làm việc — không phải 7 ngày trôi từ hôm nay.
export function weekStart(dateStr) {
  const d = new Date((dateStr || todayStr()) + "T00:00:00");
  const offset = (d.getDay() + 6) % 7; // T2 = 0, CN = 6
  return shiftDate(dateStr || todayStr(), -offset);
}

export function monthStart(dateStr) {
  return `${(dateStr || todayStr()).slice(0, 7)}-01`;
}

// Cộng tháng phải đi qua Date chứ không cộng số: tháng 12 + 1 là năm sau, và 31/1 + 1 tháng
// nếu cộng thô sẽ nhảy sang 3/3. Luôn neo về ngày 1 nên không dính chuyện tháng thiếu ngày.
function addMonths(startStr, n) {
  const y = Number((startStr || todayStr()).slice(0, 4));
  const m = Number((startStr || todayStr()).slice(5, 7));
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

export function weekLabel(from, to) {
  const dm = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "");
  return `${dm(from)} – ${dm(to)}/${(to || "").slice(0, 4)}`;
}

// Mọi khác biệt giữa tuần và tháng gom hết vào một chỗ, để phần báo cáo bên dưới
// và cả trang hiển thị chỉ cần nói "kỳ" — thêm kỳ mới (quý?) chỉ là thêm một mục ở đây.
export const PERIODS = {
  week: {
    key: "week", label: "Tuần", noun: "tuần",
    prev: "Tuần trước", next: "Tuần sau", back: "Về tuần này", current: "Đang xem tuần hiện tại",
    vsPrev: "so với tuần trước", trendCount: 8, trendTitle: "8 tuần gần nhất",
    note: "Tuần tính từ Thứ 2 đến Chủ nhật.",
    empty: "Tuần này chưa đóng lệnh nào.",
  },
  month: {
    key: "month", label: "Tháng", noun: "tháng",
    prev: "Tháng trước", next: "Tháng sau", back: "Về tháng này", current: "Đang xem tháng hiện tại",
    vsPrev: "so với tháng trước", trendCount: 12, trendTitle: "12 tháng gần nhất",
    note: "Tháng tính theo lịch, từ ngày 1 đến ngày cuối tháng.",
    empty: "Tháng này chưa đóng lệnh nào.",
  },
};

export function periodOf(mode) { return PERIODS[mode] || PERIODS.week; }

export function periodStart(mode, dateStr) {
  return mode === "month" ? monthStart(dateStr) : weekStart(dateStr);
}

export function periodEnd(mode, start) {
  return mode === "month" ? shiftDate(addMonths(start, 1), -1) : shiftDate(start, 6);
}

export function shiftPeriod(mode, start, n) {
  return mode === "month" ? addMonths(start, n) : shiftDate(start, 7 * n);
}

export function periodLabel(mode, from, to) {
  if (mode === "month") return `Tháng ${Number((from || "").slice(5, 7))}/${(from || "").slice(0, 4)}`;
  return weekLabel(from, to);
}

// Nhãn trên trục biểu đồ: tuần thì ngày/tháng, tháng thì T9 — trong 12 tháng liền nhau
// mỗi số tháng chỉ xuất hiện đúng một lần nên không sợ lẫn năm.
export function periodTick(mode, from) {
  return mode === "month" ? `T${Number((from || "").slice(5, 7))}` : `${(from || "").slice(8, 10)}/${(from || "").slice(5, 7)}`;
}

// Các tuần nằm trong một tháng, đã CẮT về trong tháng — để tổng các tuần đúng bằng
// tổng tháng. Không cắt thì tuần đầu và tuần cuối thò sang tháng bên cạnh, cộng lại lệch.
export function weeksOfMonth(mStart) {
  const from0 = monthStart(mStart);
  const mEnd = periodEnd("month", from0);
  const out = [];
  let cur = weekStart(from0);
  while (cur <= mEnd) {
    const wEnd = shiftDate(cur, 6);
    const from = cur < from0 ? from0 : cur;
    const to = wEnd > mEnd ? mEnd : wEnd;
    out.push({ from, to, label: `${from.slice(8, 10)}/${from.slice(5, 7)} – ${to.slice(8, 10)}/${to.slice(5, 7)}` });
    cur = shiftDate(cur, 7);
  }
  return out;
}

// Tách R thắng và R thua chứ không chỉ R ròng: +2R có thể là "thắng 3R thua 1R" (ổn)
// hoặc "thắng 12R thua 10R" (đánh nhiều, giữ lại được ít) — hai chuyện hoàn toàn khác.
export function accountRTotals(items) {
  let rWin = 0, rLoss = 0, rCount = 0, wins = 0, losses = 0, be = 0, profit = 0;
  items.forEach((x) => {
    const rr = x.r.rr;
    if (rr !== null && Number.isFinite(rr)) {
      rCount += 1;
      if (rr > 0) rWin += rr; else rLoss += rr;
    }
    if (x.r.outcome === "win") wins += 1;
    else if (x.r.outcome === "loss") losses += 1;
    else be += 1;
    profit += x.r.profit || 0;
  });
  return {
    count: items.length, wins, losses, be, profit,
    rWin, rLoss, rNet: rWin + rLoss, rCount,
    // Cùng định nghĩa với Tổng quan, Kỳ vọng & R và tin tổng kết tuần: thắng ÷ MỌI lệnh đóng (kể cả hoà).
    winRate: items.length > 0 ? (wins / items.length) * 100 : null,
  };
}

// Lệnh thuộc về kỳ nào tính theo ngày ĐÓNG — đó là lúc kết quả thành hình.
export function periodAccountReport(trades, resources, from, to) {
  // Lệnh đã có kết quả mà quên điền ngày thoát: tính theo ngày vào (dateKey) như Tổng quan, không thì rớt khỏi báo cáo.
  const hasResult = (t) => t.profit !== "" && t.profit !== null && t.profit !== undefined;
  const inWeek = (trades || []).filter((t) => {
    const d = t && (t.exitDate || (hasResult(t) ? t.entryDate : ""));
    return d && d >= from && d <= to;
  });
  const names = new Set(((resources && resources.accounts) || []).map((a) => a.name).filter(Boolean));
  inWeek.forEach((t) => { if (t.account) names.add(t.account); });

  const rows = Array.from(names).map((name) => {
    const acc = ((resources && resources.accounts) || []).find((a) => a.name === name);
    const items = closedOf(inWeek.filter((t) => t.account === name));
    return { account: name, currency: (acc && acc.currency) || "USD", ...accountRTotals(items) };
  }).filter((r) => r.count > 0).sort((a, b) => b.rNet - a.rNet || b.count - a.count);

  // Tổng quy USD vì mỗi tài khoản một loại tiền; riêng R thì cộng thẳng được.
  const total = { ...accountRTotals(closedOfUSD(inWeek, resources)), accounts: rows.length };
  return { from, to, rows, total, opened: (trades || []).filter((t) => t.entryDate >= from && t.entryDate <= to).length };
}

// Vài kỳ gần nhất để nhìn xu hướng — một tuần dương giữa bốn tuần âm thì chưa phải tin vui.
export function periodRTrend(trades, resources, mode, endStart, count) {
  const n = count || periodOf(mode).trendCount;
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const from = shiftPeriod(mode, endStart, -i);
    const to = periodEnd(mode, from);
    const rep = periodAccountReport(trades, resources, from, to);
    out.push({ from, to, label: periodTick(mode, from), rNet: rep.total.rNet, count: rep.total.count });
  }
  return out;
}

// Chuỗi thua là "xui" hay có nguyên nhân? So tỷ lệ mắc từng lỗi ở các lệnh NẰM TRONG
// chuỗi thua dài với các lệnh còn lại. Lỗi nào vọt lên hẳn trong chuỗi thua thì chuỗi đó
// không phải xui — nó có một nguyên nhân lặp lại và sửa được.
// Mẫu số hai bên đều là số lệnh ĐÃ SOI LỖI, nếu không thì bên nào soi kỹ hơn sẽ trông tệ hơn.
export function streakErrorBreakdown(curve, errors, minLen) {
  const inIds = new Set();
  (curve.streaks || []).forEach((s) => {
    if (s.type === "loss" && s.length >= minLen) (s.items || []).forEach((x) => inIds.add(x.t.id));
  });
  const all = (curve.streaks || []).flatMap((s) => s.items || []);
  const inside = all.filter((x) => inIds.has(x.t.id));
  const outside = all.filter((x) => !inIds.has(x.t.id));
  const reviewed = (list) => list.filter((x) => tradeErrorState(x.t) !== "unreviewed");
  const revIn = reviewed(inside);
  const revOut = reviewed(outside);
  const share = (hit, base) => (base.length ? (hit / base.length) * 100 : null);
  const hits = (list, id) => list.filter((x) => (x.t.setupErrors || []).includes(id)).length;

  const rows = allSetupErrors(errors).map((e) => {
    const inHit = hits(revIn, e.id);
    const outHit = hits(revOut, e.id);
    const inShare = share(inHit, revIn);
    const outShare = share(outHit, revOut);
    return {
      ...e, inHit, outHit, inShare, outShare,
      lift: inShare === null || outShare === null ? null : inShare - outShare,
    };
  }).filter((r) => r.inHit > 0 || r.outHit > 0)
    .sort((a, b) => (b.lift === null ? -Infinity : b.lift) - (a.lift === null ? -Infinity : a.lift) || b.inHit - a.inHit);

  const cleanIn = revIn.filter((x) => tradeErrorState(x.t) === "clean").length;
  const cleanOut = revOut.filter((x) => tradeErrorState(x.t) === "clean").length;
  return {
    rows,
    inside: inside.length, outside: outside.length,
    reviewedIn: revIn.length, reviewedOut: revOut.length,
    clean: {
      inHit: cleanIn, outHit: cleanOut,
      inShare: share(cleanIn, revIn), outShare: share(cleanOut, revOut),
    },
  };
}

export function computeRiskAlerts(resources, trades, ledger) {
  const accounts = (resources && resources.accounts) || [];
  return accounts
    .map((a) => accountRiskAlert(a, ledger || [], trades || []))
    .filter((a) => a.triggered);
}

export function avgPillarScore(t) {
  const vals = [t.ratingRisk, t.ratingKnowledge, t.ratingSkill, t.ratingPsychology].filter((v) => v > 0);
  if (!vals.length) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

export function checklistProgress(t, resources) {
  const items = (resources && resources.checklistItems) || [];
  if (items.length === 0) return null;
  const checked = items.filter((item) => t.checklist && t.checklist[item]).length;
  return { checked, total: items.length };
}

// ---- Nhìn lại ---------------------------------------------------------------
// Đánh dấu những lệnh đặc biệt cần mở ra xem lại về sau — không phải bài học, không phải lỗi,
// chỉ đơn giản là "lệnh này đáng xem lại". Thường chỉ khoảng 15% số lệnh: đánh dấu ít thì
// mỗi lệnh trong danh sách mới đáng mở.
//
// Trước đây là "Nhìn lại sau 14 ngày" — có hạn ngày, một ô viết, tick "đã review xong". Giờ
// không còn hạn và không còn "xong": một lệnh hay có thể mở ra xem nhiều lần, mỗi lần một
// dòng nhật ký riêng (ngày + nhận xét + ảnh) thay vì viết chồng lên một ô duy nhất.
export const REVIEW_MAX_IMAGES = 4;
export const REVIEW_TARGET_SHARE = 15;
export const MISTAKE_MAX_IMAGES = 4;

// "Lỗi của setup" ở mục 3 chỉ tick được khi setup đó đã khai sẵn bộ lỗi, và chỉ nói được
// những lỗi thuộc về setup. Cái này là chỗ ghi tay mọi thứ đã sai trong CHÍNH lệnh này —
// vào sớm, dời dừng lỗ, bỏ kế hoạch — kể cả khi setup không có lỗi nào.
// ——— Vấn đề của lệnh (mục 8 → tab Vấn đề) ———
export const ISSUE_STATUS = [
  { id: "open", label: "Chưa xử lý" },
  { id: "doing", label: "Đang xử lý" },
  { id: "done", label: "Đã xử lý" },
];
export const ISSUE_MAX_IMAGES = 4;
export function emptyTradeIssue(date) {
  return { id: uid(), type: "", status: "open", foundDate: date || todayStr(), resolvedDate: "", what: "", fix: "", impact: "", images: [{ link: "", image: "" }] };
}
// Bỏ các dòng thêm vào rồi để trống hẳn — bấm "Thêm vấn đề" nhầm thì lưu lệnh không còn dòng rỗng.
export function tradeIssues(t) {
  return ((t && t.issues) || []).filter((x) => x && (x.type || String(x.what || "").trim() || String(x.fix || "").trim() || realImages(x.images).length));
}
export const openTradeIssues = (t) => tradeIssues(t).filter((x) => x.status !== "done");
export const issueStatusLabel = (id) => (ISSUE_STATUS.find((s) => s.id === id) || ISSUE_STATUS[0]).label;

export function hasMistake(t) {
  return !!(t && t.hasMistake);
}

export function mistakeImages(t) {
  return ((t && t.mistakeImages) || []).filter((x) => x && (x.link || x.image));
}

const realImages = (list) => (Array.isArray(list) ? list : []).filter((x) => x && (x.link || x.image));

export function emptyReviewEntry(date) {
  return { id: uid(), date: date || todayStr(), note: "", images: [{ link: "", image: "" }] };
}

// Các lần nhìn lại của một lệnh, cũ trước mới sau. Lệnh ghi theo kiểu cũ (một ô "Nhìn lại
// sau" + ảnh + ngày) được đọc thành đúng một lần nhìn lại — mở form lưu lại là thành dữ liệu mới.
export function reviewEntries(t) {
  if (!t) return [];
  if (Array.isArray(t.reviewLog)) {
    return t.reviewLog
      .filter((e) => e && (String(e.note || "").trim() || realImages(e.images).length))
      .slice()
      .sort((x, y) => String(x.date || "").localeCompare(String(y.date || "")));
  }
  const note = String(t.lateReviewNote || "");
  const images = realImages(t.lateReviewImages);
  if (!note.trim() && !images.length) return [];
  return [{ id: "legacy", date: t.lateReviewDate || "", note, images }];
}

// Chuyển lệnh kiểu cũ sang kiểu mới — gọi khi mở form, để lưu lại là sạch trường cũ.
export function migrateReviewFields(t) {
  if (!t) return t;
  // Lần nhìn lại bấm thêm mà bỏ trống thì mở form lần sau dọn đi.
  if (Array.isArray(t.reviewLog)) return { ...t, reviewLog: t.reviewLog.filter((e) => e && (String(e.note || "").trim() || realImages(e.images).length || e.date === todayStr())) };
  const { lateReviewNote, lateReviewImages, lateReviewDate, lateReviewDone, ...rest } = t; // eslint-disable-line no-unused-vars
  return { ...rest, reviewReason: t.reviewReason || "", reviewLog: reviewEntries(t).map((e) => ({ ...e, id: e.id === "legacy" ? uid() : e.id })) };
}

// null = lệnh không đánh dấu và chưa từng nhìn lại.
export function reviewState(t) {
  if (!t) return null;
  const entries = reviewEntries(t);
  const reason = String(t.reviewReason || "").trim();
  if (!t.needsReview && !entries.length) return null;
  const last = entries.length ? entries[entries.length - 1] : null;
  return { marked: !!t.needsReview, count: entries.length, lastDate: last ? last.date : "", reason, entries };
}

// Thứ tự cho cột "Nhìn lại": đánh dấu mà chưa xem lần nào lên đầu, rồi lệnh đánh dấu lâu nhất
// chưa xem lại, rồi lệnh đã gỡ dấu nhưng còn ghi chép. Không liên quan thì null — nằm cuối bảng.
export function reviewRank(t) {
  const s = reviewState(t);
  if (!s) return null;
  if (s.marked && !s.count) return -1e9;
  const d = Date.parse(`${s.lastDate || "1970-01-01"}T00:00:00`) / 86400000;
  return (s.marked ? 0 : 1e6) + (Number.isFinite(d) ? d : 0);
}

export function reviewShare(trades) {
  const list = (trades || []).filter((t) => t && t.entryDate);
  const marked = list.filter((t) => t.needsReview).length;
  return { marked, total: list.length, pct: list.length ? (marked / list.length) * 100 : 0 };
}

// Không tính vào % hoàn thành: Phiên, Bonus, Điểm cấu trúc (tùy chọn theo cặp/loại lệnh),
// Lý do (quản trị vốn), Lý do vào lệnh (kiến thức), Nhận xét/Review (đánh giá giao dịch) và Checklist
// — đây đều là các mục điền hoặc không tùy ý, không phản ánh mức độ điền đầy đủ của một lệnh.
// Lệnh đang chạy chỉ đếm phần vào lệnh: các ô dưới đây phải đợi lúc thoát mới điền được, đếm luôn thì điền đủ rồi vẫn đỏ ở 67%.
const EXIT_FIELDS_LATER = new Set(["exitDate", "profit", "exitVisual", "inTradeSkill", "exitSkill", "ratingSkill", "tradeGrade"]);
export const isExiting = (t) => !!(t.exitDate || t.exitImage || t.exitLink || computeResult(t).status === "closed");

export function tradeCompletionFields(t) {
  const filled = (v) => v !== "" && v !== null && v !== undefined && v !== 0;
  const all = [
    ["entryDate", !!t.entryDate],
    ["account", !!t.account],
    ["timeframe", !!t.timeframe],
    ["entryVisual", !!(t.entryImage || t.entryLink)],
    ["riskPercent", filled(t.riskPercent)],
    ["riskAmount", filled(t.riskAmount)],
    ["riskAction", !!t.riskAction],
    ["ratingRisk", !!t.ratingRisk],
    ["setup", !!t.setup],
    ["setupNote", !!t.setupNote],
    ["ratingKnowledge", !!t.ratingKnowledge],
    ["exitDate", !!t.exitDate],
    ["profit", filled(t.profit)],
    ["exitVisual", !!(t.exitImage || t.exitLink)],
    ["entrySkill", !!t.entrySkill],
    ["inTradeSkill", !!t.inTradeSkill],
    ["exitSkill", !!t.exitSkill],
    ["ratingSkill", !!t.ratingSkill],
    ["psychology", !!t.psychology],
    ["ratingPsychology", !!t.ratingPsychology],
    ["tradeGrade", !!t.tradeGrade],
  ];
  return isExiting(t) ? all : all.filter(([k]) => !EXIT_FIELDS_LATER.has(k));
}

export function tradeCompletion(t) {
  const items = tradeCompletionFields(t);
  const total = items.length;
  const done = items.filter(([, ok]) => ok).length;
  return { done, total, percent: total ? Math.round((done / total) * 100) : 0 };
}

export const COMPLETION_FIELD_LABELS = {
  entryDate: "Ngày entry",
  account: "Tài khoản",
  timeframe: "Khung thời gian",
  entryVisual: "Ảnh/link vào lệnh",
  riskPercent: "Rủi ro (%)",
  riskAmount: "Rủi ro (tiền)",
  riskAction: "Quản trị vốn",
  ratingRisk: "Chấm điểm quản trị vốn",
  setup: "Setup",
  setupNote: "Nhận xét Setup",
  ratingKnowledge: "Chấm điểm kiến thức",
  exitDate: "Ngày exit",
  profit: "Lợi nhuận",
  exitVisual: "Ảnh/link thoát lệnh",
  entrySkill: "Kỹ năng vào lệnh",
  inTradeSkill: "Kỹ năng trong lệnh",
  exitSkill: "Kỹ năng thoát lệnh",
  ratingSkill: "Chấm điểm kỹ năng",
  psychology: "Tâm lý",
  ratingPsychology: "Chấm điểm tâm lý",
  tradeGrade: "Đánh giá giao dịch",
};

// Mục lục của form nhập lệnh. Để cạnh tradeCompletionFields() vì hai thứ phải khớp nhau:
// thêm một mục vào danh sách tiến độ mà quên gắn vào section thì mục lục báo "đủ" trong khi
// thanh tiến độ vẫn thiếu. `fields` rỗng = section không có mục nào tính vào tiến độ.
export const TRADE_FORM_SECTIONS = [
  { id: "sec-1", num: "1", title: "Thông tin lệnh", fields: ["entryDate", "account", "timeframe", "entryVisual"] },
  { id: "sec-2", num: "2", title: "Quản trị vốn", fields: ["riskPercent", "riskAmount", "riskAction", "ratingRisk"] },
  { id: "sec-3", num: "3", title: "Kiến thức", fields: ["setup", "setupNote", "ratingKnowledge"] },
  { id: "sec-1a", num: "1A", title: "Trong khi lệnh chạy", fields: [], optional: true },
  { id: "sec-1b", num: "1B", title: "Thoát lệnh từng phần", fields: [], optional: true },
  { id: "sec-1c", num: "1C", title: "Đóng lệnh", fields: ["exitDate", "profit", "exitVisual"] },
  { id: "sec-4", num: "4", title: "Kỹ năng", fields: ["entrySkill", "inTradeSkill", "exitSkill", "ratingSkill"] },
  { id: "sec-5", num: "5", title: "Tâm lý", fields: ["psychology", "ratingPsychology"] },
  { id: "sec-6", num: "6", title: "Chấm điểm", fields: [] },
  { id: "sec-7", num: "7", title: "Đánh giá giao dịch", fields: ["tradeGrade"] },
  { id: "sec-8", num: "8", title: "Nhìn lại sau / Lỗi", fields: [] },
  // Checklist chỉ hiện khi Tài nguyên còn mục nào — mặc định đã rỗng. Form lọc theo
  // visibleFormSections() và mục lục dùng chính danh sách đã lọc, không thì bấm vào một
  // mục không được vẽ ra sẽ không nhảy đi đâu cả.
  { id: "sec-9", num: "9", title: "Checklist", fields: [], optional: true, needsChecklist: true },
];

// Danh sách mục thực sự được vẽ ra, dùng chung cho form và mục lục.
export function visibleFormSections(resources) {
  const hasChecklist = (((resources && resources.checklistItems) || []).length) > 0;
  return TRADE_FORM_SECTIONS.filter((sec) => !sec.needsChecklist || hasChecklist);
}

// Mỗi section còn thiếu mấy mục. Trả về Map id -> { missing, total } để mục lục vừa chấm dấu
// vừa nói được là thiếu bao nhiêu.
export function tradeSectionProgress(t) {
  const state = new Map(tradeCompletionFields(t));
  const out = new Map();
  TRADE_FORM_SECTIONS.forEach((sec) => {
    out.set(sec.id, {
      missing: sec.fields.filter((f) => state.get(f) === false).length,
      total: sec.fields.filter((f) => state.has(f)).length,
    });
  });
  return out;
}

export function missingCompletionFields(t) {
  return tradeCompletionFields(t).filter(([, ok]) => !ok).map(([key]) => COMPLETION_FIELD_LABELS[key] || key);
}

export function isFieldMissing(t, key) {
  const entry = tradeCompletionFields(t).find(([k]) => k === key);
  return entry ? !entry[1] : false;
}

// Đối chiếu sàn điền hộ lợi nhuận thì lệnh lập tức thành "đã đóng" — nó rời khỏi nhóm "đang
// mở", rời khỏi bảng "sàn đã có kết quả" vừa bấm, và trôi khỏi tầm mắt dù phần đánh giá còn
// trống nguyên. Dấu này giữ lệnh ở lại tầm mắt cho tới khi bạn mở ra lưu lại một lần.
export function brokerPending(t) {
  return !!(t && t.brokerFilled) && tradeCompletion(t).percent < 100;
}

// Lệnh đã đóng mà nhật ký chưa ghi đủ 100%, dù kết quả do sàn điền hộ hay bạn nhập tay. Cùng một cách đếm với trang Kiểm tra dữ liệu
// và tin nhắc trên Telegram (trước đây chỉ tính lệnh sàn báo về nên lệnh nhập tay còn thiếu thì không ai nhắc).
export function awaitingJournal(t) {
  return !!t && computeResult(t).status === "closed" && tradeCompletion(t).percent < 100;
}

// Lệnh máy vừa tạo từ sàn (dấu mt5Draft mất khi người dùng lưu lần đầu).
export const freshFromBroker = (t) => !!(t && t.mt5Draft) && computeResult(t).status === "open";
export const isWaitingTrade = (t) => freshFromBroker(t) || awaitingJournal(t);
// Các lệnh đang chờ người ghi, đúng thứ tự nên ghi: lệnh mới vào trước (còn nhớ vì sao vào), rồi tới lệnh đóng lâu nhất.
export function waitingTrades(trades) {
  return (trades || []).filter(isWaitingTrade)
    .sort((a, b) => (freshFromBroker(b) - freshFromBroker(a)) || String(dateKey(a) || a.entryDate).localeCompare(String(dateKey(b) || b.entryDate)));
}

// Mở lệnh ra lưu lại = đã tự soát, gỡ dấu. Lệnh điền đủ 100% cũng tự hết dấu qua brokerPending.
export function clearBrokerFilled(t) {
  if (!t || !t.brokerFilled) return t;
  const next = { ...t };
  delete next.brokerFilled;
  return next;
}

export function fmt(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function dateKey(t) { return t.exitDate || t.entryDate || ""; }

// Thứ tự đóng lệnh: ngày đóng, rồi giờ đóng, rồi lúc nhập. Chuỗi thua, Max DD và đường vốn đều phụ thuộc thứ tự này, nên chỗ nào
// cần xếp lệnh đã đóng thì gọi hàm này, tự xếp kiểu khác là hai trang ra hai số (bot có bản chép: capCloseKey trong sl-reminder).
// Lệnh chốt nhiều phần tính ở lần đóng cuối. Thiếu giờ thì coi như cuối ngày: mốc là "99:99", đừng đổi thành "~" vì
// localeCompare xếp dấu câu trước chữ số.
export function closeKey(t) {
  return `${dateKey(t)} ${t.exitTime || "99:99"} ${String(t.createdAt || 0).padStart(14, "0")}`;
}
export function byCloseOrder(a, b) { return closeKey(a).localeCompare(closeKey(b)); }

const FX_CURRENCIES = ["AUD", "CAD", "CHF", "EUR", "GBP", "JPY", "NZD", "USD", "XAU", "XAG"];

export function isForexSymbol(symbol) {
  if (!symbol) return false;
  // Chấp nhận cả 2 cách viết: "USDJPY" và "USD/JPY".
  const s = symbol.toUpperCase().replace(/\//g, "");
  if (s.length !== 6) return false;
  return FX_CURRENCIES.includes(s.slice(0, 3)) && FX_CURRENCIES.includes(s.slice(3, 6));
}

// Phiên theo giờ Việt Nam. London và New York đều mở 8h–17h giờ của họ: mùa hè là 14h–23h và 19h–4h, mùa đông trễ
// thêm 1 tiếng (15h–24h và 20h–5h). Không truyền ngày thì coi như mùa hè.
export function sessionFromTime(timeStr, dateStr) {
  if (!timeStr) return "";
  const [h, m] = timeStr.split(":").map(Number);
  if (Number.isNaN(h)) return "";
  const at = h + (Number.isNaN(m) ? 0 : m) / 60;
  const w = dateStr ? winterHours(dateStr) : { london: false, newYork: false };
  const london = w.london ? 15 : 14, newYork = w.newYork ? 20 : 19;
  if (at >= 7 && at < london) return "Á (Tokyo)";
  if (at >= london && at < london + 9) return at >= newYork ? "Âu-Mỹ chồng lấn" : "Âu (London)";
  return "Mỹ (New York)";
}

// Phiên để thống kê. Forex có giờ vào thì suy từ ngày + giờ; phiên bạn tự chọn khác với máy điền thì giữ theo bạn.
// Trước 23/12/2026 máy điền theo giờ mùa hè quanh năm, lệnh cũ mang giá trị đó được tính lại ở đây (không sửa dữ liệu).
export function sessionOf(t) {
  if (!t || !t.entryTime || !isForexSymbol(t.symbol)) return (t && t.session) || "";
  return !t.session || t.session === sessionFromTime(t.entryTime) ? sessionFromTime(t.entryTime, t.entryDate) : t.session;
}

export function holdHours(t) {
  if (!t.entryDate || !t.exitDate) return null;
  const entry = new Date(`${t.entryDate}T${t.entryTime || "00:00"}:00`);
  const exit = new Date(`${t.exitDate}T${t.exitTime || "00:00"}:00`);
  const diff = (exit - entry) / 3600000;
  return diff >= 0 ? diff : null;
}

export function monthKey(d) { return d ? d.slice(0, 7) : ""; }

export function yearKey(d) { return d ? d.slice(0, 4) : ""; }

export function weekdayIndex(d) {
  if (!d) return null;
  try { return new Date(d + "T00:00:00").getDay(); } catch (e) { return null; }
}

// Lọc ra một tập lệnh rồi thì câu hỏi tiếp theo luôn là "tập này ăn hay thua". Trả lời ngay
// tại chỗ chứ không bắt người dùng tự nhẩm qua từng dòng.
export function tradeSetSummary(list, resources) {
  const all = list || [];
  const res = resources && resources.accounts ? resources : { accounts: [] };
  const opens = all.filter((t) => computeResult(t).status === "open");
  // App coi "đã đóng" là ĐÃ ĐIỀN LỢI NHUẬN. Lệnh đã thoát ngoài sàn mà chưa điền số vẫn nằm
  // ở nhóm đang mở và kéo mọi con số bên dưới xuống — đếm riêng để biết còn thiếu chỗ nào.
  const awaitingProfit = opens.filter((t) => t.exitDate).length;
  const closed = closedOfUSD(all, res);
  const win = closed.filter((x) => x.r.outcome === "win").length;
  const loss = closed.filter((x) => x.r.outcome === "loss").length;
  const be = closed.filter((x) => x.r.outcome === "be").length;
  const rs = closed.map((x) => x.r.rr).filter((v) => v !== null && Number.isFinite(v));
  const sumR = rs.reduce((a, b) => a + b, 0);
  return {
    total: all.length,
    open: opens.length,
    closed: closed.length,
    awaitingProfit,
    win, loss, be,
    winRate: closed.length ? (win / closed.length) * 100 : null,
    rCount: rs.length,
    totalR: rs.length ? sumR : null,
    avgR: rs.length ? sumR / rs.length : null,
    profit: closed.length ? closed.reduce((sum, x) => sum + (x.r.profit || 0), 0) : null,
  };
}

// Hiệu quả một kỹ năng = tập lệnh CÓ dùng nó so với tập lệnh ĐÃ SOI mà KHÔNG dùng nó.
// So với "toàn bộ nhật ký" thì sai: phần lớn nhật ký chưa soi kỹ năng, đem so là so với
// một tập chưa biết gì về nó.
// Ngày sớm nhất có lệnh được tick kỹ năng. Lệnh trước mốc đó nằm ngoài thời kỳ bạn ghi kỹ năng,
// gộp vào nhóm "không dùng" là bơm hàng trăm lệnh không biết gì về kỹ năng vào mẫu so sánh.
export function firstSkillDate(trades) {
  const dates = (trades || [])
    .filter((t) => (t.skills || []).length > 0)
    .map((t) => dateKey(t))
    .filter(Boolean)
    .sort();
  return dates.length ? dates[0] : "";
}

export function skillEffectiveness(trades, skills, resources, fromDate) {
  const all = trades || [];
  const from = (fromDate || "").trim();
  const reviewed = from ? all.filter((t) => (dateKey(t) || "") >= from) : all;
  const rows = sortedByOrder((skills || []).filter((s) => s && s.name)).map((s) => {
    const used = reviewed.filter((t) => (t.skills || []).includes(s.id));
    const notUsed = reviewed.filter((t) => !(t.skills || []).includes(s.id));
    const a = tradeSetSummary(used, resources);
    const b = tradeSetSummary(notUsed, resources);
    return {
      id: s.id, name: s.name, label: skillLabel(s), level: s.level, setups: s.setups || [],
      used: a, notUsed: b,
      // Chênh lệch RR trung bình: dương nghĩa là lệnh có dùng kỹ năng này chạy tốt hơn.
      gapR: a.avgR === null || b.avgR === null ? null : a.avgR - b.avgR,
      gapWin: a.winRate === null || b.winRate === null ? null : a.winRate - b.winRate,
    };
  });
  return {
    total: all.length,
    inRange: reviewed.length,
    skipped: all.length - reviewed.length,
    none: reviewed.filter((t) => tradeSkillState(t) === "none").length,
    rows,
  };
}

// ---- Lỗi tốn bao nhiêu R: cách tính cũ, gập ở cuối trang ----
// Cách đang dùng thì cộng R của mọi lệnh mang thẻ Có lỗi (lib/mistakeStats.js). Cách này so với lệnh sạch:
// Tổng R của các lệnh có lỗi KHÔNG phải là cái giá của lỗi: lệnh có lỗi vẫn có thể thắng, và
// lệnh sạch cũng thua. Cái giá thật là phần chênh so với việc làm đúng:
//     (R trung bình lệnh sạch − R trung bình lệnh có lỗi) × số lệnh có lỗi
// tức là "nếu những lệnh này được làm như cách bạn làm lệnh sạch thì bạn có thêm bao nhiêu R".
//
// Cái bẫy nằm ở phía "lệnh sạch". Ô "lệnh có lỗi" ở mục 8 không có trạng thái "đã soi, không
// lỗi" — bỏ trống có thể là sạch, cũng có thể là chưa từng xem lại (mọi lệnh ghi trước khi có
// ô này đều bỏ trống). Trộn chúng vào nhóm sạch là so với một nhóm không có thật. Nên nhóm
// sạch chỉ lấy lệnh từ ngày bạn bắt đầu đánh dấu lỗi, và mặc định chỉ lấy lệnh đã chấm mục 7
// (đã xem lại thật). Lỗi setup ở mục 3 thì có sẵn "Không lỗi" rõ ràng, không cần đoán.
export const MISTAKE_BASES = [
  { id: "trade", label: "Lỗi trong lệnh (mục 8)" },
  { id: "setup", label: "Lỗi setup (mục 3)" },
  { id: "both", label: "Cả hai loại lỗi" },
];
export const MISTAKE_MIN_SAMPLE = 5;

export function isMistakeTrade(t, basis) {
  if (!t) return false;
  const marked = !!t.hasMistake;
  const setup = tradeErrorState(t) === "errors";
  if (basis === "setup") return setup;
  if (basis === "both") return marked || setup;
  return marked;
}

// Ngày ô "Lệnh này có lỗi" (mục 8) xuất hiện trong app. Lệnh trước ngày này KHÔNG THỂ được
// đánh dấu, nên để trống không nói lên là sạch.
export const MISTAKE_FLAG_SINCE = "2026-09-15";

export function firstMistakeDate(trades) {
  const days = (trades || []).filter((t) => t && t.hasMistake).map((t) => dateKey(t) || t.entryDate || "").filter(Boolean).sort();
  return days[0] || "";
}

// Mốc mặc định cho nhóm "lệnh sạch". KHÔNG lấy ngày của lệnh lỗi đầu tiên: thực tế luôn là bắt
// đầu dùng ô đánh dấu, vài lệnh sạch trôi qua, rồi mới mắc lỗi đầu tiên — lấy mốc đó là vứt đúng
// những lệnh sạch ấy và trang báo "chưa có lệnh sạch để so". Lấy ngày ô này ra đời; nếu bạn đã
// quay lại đánh dấu cả lệnh cũ hơn thì tức là đã xem lại tới đó, lùi mốc theo.
export function mistakeBaselineDate(trades) {
  const first = firstMistakeDate(trades);
  return first && first < MISTAKE_FLAG_SINCE ? first : MISTAKE_FLAG_SINCE;
}

function hasR(t) {
  const r = computeResult(t);
  return r.status === "closed" && r.rr !== null && Number.isFinite(r.rr);
}

export function mistakeCost(trades, opts, resources) {
  const o = opts || {};
  const basis = o.basis || "trade";
  const from = (o.from || "").trim();
  const reviewedOnly = o.reviewedOnly !== false;
  const all = (trades || []).filter(Boolean);
  const flagged = all.filter((t) => isMistakeTrade(t, basis));
  const rest = all.filter((t) => !isMistakeTrade(t, basis));

  // Chỉ đếm những lệnh bị loại mà LẼ RA tính được R — đếm cả lệnh đang mở thì con số loại trừ
  // phình ra, đọc tưởng bị bỏ sót nhiều hơn thật.
  const excluded = { beforeFrom: 0, unreviewed: 0 };
  const clean = rest.filter((t) => {
    if (basis === "setup") {
      if (tradeErrorState(t) === "clean") return true;
      if (hasR(t)) excluded.unreviewed += 1;
      return false;
    }
    if (from && (dateKey(t) || t.entryDate || "") < from) { if (hasR(t)) excluded.beforeFrom += 1; return false; }
    if (reviewedOnly && !t.tradeGrade) { if (hasR(t)) excluded.unreviewed += 1; return false; }
    return true;
  });

  const m = tradeSetSummary(flagged, resources);
  const c = tradeSetSummary(clean, resources);
  const gapR = m.avgR !== null && c.avgR !== null ? c.avgR - m.avgR : null;
  const cost = gapR !== null ? gapR * m.rCount : null;
  // Lệnh có lỗi đã đóng mà chưa điền rủi ro thì không ra R — nói ra để biết con số đang thiếu.
  const flaggedNoR = flagged.filter((t) => computeResult(t).status === "closed" && !hasR(t)).length;

  const byMonth = new Map();
  flagged.filter(hasR).forEach((t) => {
    const k = (dateKey(t) || t.entryDate || "").slice(0, 7) || "(chưa có ngày)";
    if (!byMonth.has(k)) byMonth.set(k, { month: k, count: 0, sumR: 0, cleanCount: 0 });
    const row = byMonth.get(k);
    row.count += 1;
    row.sumR += computeResult(t).rr;
  });
  clean.filter(hasR).forEach((t) => {
    const k = (dateKey(t) || t.entryDate || "").slice(0, 7) || "(chưa có ngày)";
    if (!byMonth.has(k)) byMonth.set(k, { month: k, count: 0, sumR: 0, cleanCount: 0 });
    byMonth.get(k).cleanCount += 1;
  });
  // Từng tháng so với R trung bình lệnh sạch của CẢ giai đoạn: lấy mốc của riêng tháng đó thì
  // tháng ít lệnh sạch sẽ nhảy lung tung, nhìn không ra xu hướng.
  const months = Array.from(byMonth.values())
    .map((r) => ({
      ...r,
      avgR: r.count ? r.sumR / r.count : null,
      share: r.count + r.cleanCount ? (r.count / (r.count + r.cleanCount)) * 100 : null,
      cost: r.count && c.avgR !== null ? (c.avgR - r.sumR / r.count) * r.count : null,
    }))
    .sort((a, b) => b.month.localeCompare(a.month));

  const total = m.rCount + c.rCount;
  return {
    basis, from, reviewedOnly,
    mistake: m, clean: c, gapR, cost,
    share: total ? (m.rCount / total) * 100 : null,
    smallSample: m.rCount < MISTAKE_MIN_SAMPLE || c.rCount < MISTAKE_MIN_SAMPLE,
    excluded, flaggedNoR, months,
  };
}

// ---- Kiểm tra sức khỏe nhật ký ----
// Mỗi mục là một cách dữ liệu tự mâu thuẫn, kèm đúng những lệnh dính phải. Nhắc "còn 13 lệnh
// chưa điền xong" mà không chỉ ra lệnh nào thiếu gì thì không ai đi sửa.
export const HEALTH_RR_TOLERANCE = 0.02;

// Những trường của lệnh trỏ vào một danh sách trong Tài nguyên. Xóa/đổi tên trong Tài nguyên
// mà lệnh cũ còn giữ tên cũ thì lệnh đó rơi khỏi mọi bộ lọc và thống kê theo chiều đó.
const HEALTH_REF_FIELDS = [
  { field: "account", key: "accounts", label: "Tài khoản" },
  { field: "setup", key: "setups", label: "Setup" },
  { field: "psychology", key: "psychologies", label: "Tâm lý" },
  { field: "timeframe", key: "timeframes", label: "Khung thời gian" },
];

function resourceValues(resources, key) {
  const list = (resources && resources[key]) || [];
  return new Set(list.map((v) => (v && typeof v === "object" ? v.name : v)).filter(Boolean));
}

// Mỗi mục: `short` ghép sau số lệnh để nói danh sách gửi sang Nhật ký ("3 lệnh thiếu rủi ro"). staleOpen: xem lib/staleOpen.js.
export function journalHealth(trades, resources, setupErrors, presets, skills, staleOpen = []) {
  const all = trades || [];
  const checks = [];
  const add = (c) => { if (c.ids.length || c.always) checks.push(c); };

  const closed = all.filter((t) => computeResult(t).status === "closed");
  const open = all.filter((t) => computeResult(t).status === "open");

  add({
    id: "exitedNoProfit", tone: "loss", short: "đã thoát, chưa điền lợi nhuận",
    label: "Đã thoát nhưng chưa điền lợi nhuận",
    hint: 'App chỉ coi lệnh là "đã đóng" khi có lợi nhuận. Những lệnh này vẫn bị đếm là đang mở và nằm ngoài winrate, tổng R, lãi/lỗ.',
    ids: open.filter((t) => t.exitDate).map((t) => t.id),
  });

  add({
    id: "staleOpen", tone: "loss", short: "ghi đang mở nhưng có vẻ đã đóng",
    label: "Lệnh ghi đang mở nhưng có vẻ đã đóng",
    hint: "Mở quá 30 ngày mà sàn không còn báo. Lệnh vẫn bị cộng vào rủi ro đang mở và nằm ngoài mọi thống kê. Bấm một lệnh để điền kết quả; nếu đúng là còn giữ thì cứ để nguyên.",
    ids: staleOpen.map((x) => x.id),
    notes: new Map(staleOpen.map((x) => [x.id, x.why])),
  });

  add({
    id: "closedNoRisk", tone: "loss", short: "thiếu rủi ro",
    label: "Lệnh đã đóng nhưng thiếu Rủi ro (số tiền)",
    hint: "Không có risk thì không tính được R. Những lệnh này biến mất khỏi tổng R, RR trung bình, SQN và báo cáo tuần.",
    ids: closed.filter((t) => !numOrNull(t.riskAmount)).map((t) => t.id),
  });

  add({
    id: "overStop", tone: "loss", short: "thua vượt mức −1R",
    label: "Lệnh thua vượt mức −1R",
    hint: "Thua quá mức đã định nghĩa là SL không giữ đúng — trượt giá, gap, hoặc đã nới/gỡ. Mỗi lệnh ở đây là phần lỗ ngoài kế hoạch.",
    ids: closed.filter((t) => { const r = computeResult(t).rr; return r !== null && Number.isFinite(r) && r < -1 - HEALTH_RR_TOLERANCE; }).map((t) => t.id),
  });

  const orphanIds = new Set();
  const orphanDetail = [];
  HEALTH_REF_FIELDS.forEach(({ field, key, label }) => {
    const known = resourceValues(resources, key);
    const bad = new Map();
    all.forEach((t) => {
      const v = t && t[field];
      if (!v || known.has(v)) return;
      orphanIds.add(t.id);
      if (!bad.has(v)) bad.set(v, 0);
      bad.set(v, bad.get(v) + 1);
    });
    bad.forEach((count, value) => orphanDetail.push(`${label} "${value}" (${count} lệnh)`));
  });
  add({
    id: "orphan", tone: "loss", short: "trỏ tới giá trị không còn trong Tài nguyên",
    label: "Lệnh trỏ tới giá trị không còn trong Tài nguyên",
    hint: `Giá trị đã bị xóa hoặc đổi tên: ${orphanDetail.join(" · ")}. Lệnh giữ tên cũ sẽ rơi khỏi bộ lọc và mọi thống kê theo chiều đó.`,
    ids: Array.from(orphanIds),
  });

  add({
    id: "brokerFilled", tone: "warn", short: "lấy kết quả từ file sàn, chưa soát",
    label: "Kết quả lấy từ file sàn, chưa mở lại soát",
    hint: 'Đối chiếu sàn đã điền hộ lợi nhuận nên lệnh chuyển sang "đã đóng" ngay và rời khỏi nhóm đang mở, nhưng phần bạn phải tự viết vẫn trống. Mở lệnh ra lưu lại một lần là hết dấu.',
    ids: all.filter(brokerPending).map((t) => t.id),
  });

  add({
    id: "incomplete", tone: "warn", short: "chưa điền xong",
    label: "Lệnh đã đóng chưa điền xong",
    hint: "Chưa đạt 100% các mục của lệnh. Không sai số liệu, nhưng những chiều còn trống thì không phân tích được. Lệnh đang mở không tính, vì chưa thoát thì chưa thể điền đủ.",
    ids: closed.filter((t) => tradeCompletion(t).percent < 100).map((t) => t.id),
  });

  add({
    id: "unreviewedErrors", tone: "warn", short: "chưa soi lỗi setup",
    label: "Lệnh đã đóng nhưng chưa soi lỗi setup",
    hint: "Chưa soi thì không vào được mẫu số của bảng Lỗi theo setup — càng nhiều lệnh chưa soi, con số ở đó càng mỏng.",
    ids: (setupErrors || []).length ? closed.filter((t) => tradeErrorState(t) === "unreviewed").map((t) => t.id) : [],
  });

  // Bộ lọc đã lưu trỏ tới thứ không còn tồn tại thì bấm vào ra danh sách rỗng mà không rõ vì sao.
  const errIds = new Set((setupErrors || []).map((e) => e && e.id));
  const skillIds = new Set((skills || []).map((s) => s && s.id));
  const stale = [];
  (presets || []).forEach((p) => {
    const f = cleanFilters(p.filters);
    const bad = [];
    if (f.setupError && !["clean", "any", "unreviewed"].includes(f.setupError) && !errIds.has(f.setupError)) bad.push("lỗi setup đã xóa");
    if (f.skill && !["any", "none"].includes(f.skill) && !skillIds.has(f.skill)) bad.push("kỹ năng đã xóa");
    HEALTH_REF_FIELDS.forEach(({ field, key, label }) => {
      const known = resourceValues(resources, key);
      toFilterList(f[field]).forEach((v) => { if (!known.has(v)) bad.push(`${label} "${v}" không còn`); });
    });
    if (bad.length) stale.push(`${p.name}: ${bad.join(", ")}`);
  });

  const fx = missingFxAccounts(resources, null);

  return {
    total: all.length,
    closed: closed.length,
    checks,
    stale,
    fx,
    problems: checks.reduce((n, c) => n + c.ids.length, 0) + stale.length + fx.length,
  };
}

export function closedOf(trades) {
  return trades
    .map((t) => ({ t, r: computeResult(t) }))
    .filter((x) => x.r.status === "closed" && x.r.profit !== null);
}

export function closedOfUSD(trades, resources) {
  return closedOf(trades).map((x) => {
    const acc = resources.accounts.find((a) => a.name === x.t.account);
    const currency = acc ? acc.currency : "USD";
    // Phí cũng phải quy đổi cùng tỷ giá với lãi lỗ, không thì gộp nhiều tài khoản sẽ ra
    // con số vô nghĩa: phí tài khoản cent cộng thẳng vào phí tài khoản USD.
    return { t: x.t, r: { ...x.r,
      profit: toUSD(x.r.profit, currency, resources.fxRates),
      fees: toUSD(x.r.fees || 0, currency, resources.fxRates) } };
  });
}

// Phí hoa hồng + qua đêm gộp lại. Tiền trước phí / sau phí cũng chỉ cộng của những lệnh ĐÃ điền phí: cộng lẫn lãi của lệnh
// chưa điền thì phí trông nhẹ đi mấy lần. count vẫn đếm hết để thấy còn bao nhiêu lệnh chưa điền.
export function feeStats(items) {
  const paid = (items || []).filter(({ t }) => numOrNull(t.fees) !== null);
  const fees = paid.reduce((s, { r }) => s + (r.fees || 0), 0);
  const net = paid.reduce((s, { r }) => s + (r.profit || 0), 0);
  return { fees, net, gross: net - fees, withFee: paid.length, count: (items || []).length, avg: paid.length ? fees / paid.length : null };
}

export function groupFeeStats(items, keyFn) {
  const by = new Map();
  (items || []).forEach((x) => {
    const key = keyFn(x.t) || "—";
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(x);
  });
  return [...by].map(([key, list]) => ({ key, ...feeStats(list) })).sort((a, b) => Math.abs(b.fees) - Math.abs(a.fees));
}

export function groupStats(items, keyFn) {
  const out = {};
  items.forEach(({ t, r }) => {
    const key = keyFn(t) || "—";
    if (!out[key]) out[key] = { count: 0, wins: 0, losses: 0, totalR: 0, pnl: 0 };
    out[key].count += 1;
    if (r.outcome === "win") out[key].wins += 1;
    if (r.outcome === "loss") out[key].losses += 1;
    out[key].totalR += r.rr || 0;
    out[key].pnl += r.profit || 0;
  });
  return out;
}

export function heatColor(value, max) {
  if (!value || !max) return "transparent";
  const alpha = Math.min(0.5, 0.12 + 0.38 * (Math.abs(value) / max)); // đậm hơn nữa thì chữ trên ô khó đọc
  const base = value >= 0 ? "76,175,125" : "224,97,90";
  return `rgba(${base},${alpha.toFixed(2)})`;
}

export function formatVN(n) {
  if (n === "" || n === null || n === undefined) return "";
  const num = Number(n);
  if (Number.isNaN(num)) return "";
  return num.toLocaleString("vi-VN", { maximumFractionDigits: 4 });
}

// Sổ nạp / rút chỉ có ngày nên đứng đầu ngày đó, rồi tới các lệnh theo giờ đóng.
const byEventOrder = (a, b) => (a.at || a.date || "").localeCompare(b.at || b.date || "");

export function buildBalanceCurve(account, ledger, trades, scope) {
  const sc = scope || ownScope(account);
  const events = [];
  ledger.forEach((e) => {
    const amt = Number(e.amount) || 0;
    if (sc.ids.has(e.accountId)) {
      const v = sc.convId(amt, e.accountId);
      if (e.type === "deposit") events.push({ date: e.date, delta: v });
      else if (e.type === "withdraw") events.push({ date: e.date, delta: -v });
      else if (e.type === "transfer") events.push({ date: e.date, delta: -v });
    }
    if (e.type === "transfer" && sc.ids.has(e.toAccountId)) events.push({ date: e.date, delta: sc.convId(amt, e.toAccountId) });
  });
  trades.forEach((t) => {
    if (!sc.names.has(t.account)) return;
    bankedEvents(t).forEach((ev) => events.push({ date: ev.date, at: ev.at, delta: sc.convName(ev.amount, t.account) }));
  });
  events.sort(byEventOrder);
  let bal = sc.initial;
  const points = [{ date: "Bắt đầu", balance: Number(bal.toFixed(2)) }];
  events.forEach((e) => { bal += e.delta; points.push({ date: e.date || "—", balance: Number(bal.toFixed(2)) }); });
  return points;
}

export function buildTWRCurve(account, ledger, trades, scope) {
  const sc = scope || ownScope(account);
  const events = [];
  ledger.forEach((e) => {
    const amt = Number(e.amount) || 0;
    if (sc.ids.has(e.accountId)) {
      const v = sc.convId(amt, e.accountId);
      if (e.type === "deposit") events.push({ date: e.date, cashflow: v });
      else if (e.type === "withdraw") events.push({ date: e.date, cashflow: -v });
      else if (e.type === "transfer") events.push({ date: e.date, cashflow: -v });
    }
    if (e.type === "transfer" && sc.ids.has(e.toAccountId)) events.push({ date: e.date, cashflow: sc.convId(amt, e.toAccountId) });
  });
  trades.forEach((t) => {
    if (!sc.names.has(t.account)) return;
    bankedEvents(t).forEach((ev) => events.push({ date: ev.date, at: ev.at, pnl: sc.convName(ev.amount, t.account) }));
  });
  events.sort(byEventOrder);

  let periodStartBalance = sc.initial;
  let periodStartIndex = 100;
  let runningBalance = periodStartBalance;
  const points = [{ date: "Bắt đầu", index: 100, balance: Number(runningBalance.toFixed(2)) }];

  events.forEach((e) => {
    if (e.pnl !== undefined) {
      runningBalance += e.pnl;
      const idx = periodStartBalance ? periodStartIndex * (runningBalance / periodStartBalance) : periodStartIndex;
      points.push({ date: e.date || "—", index: Number(idx.toFixed(2)), balance: Number(runningBalance.toFixed(2)) });
    } else {
      const idxBeforeFlow = periodStartBalance ? periodStartIndex * (runningBalance / periodStartBalance) : periodStartIndex;
      runningBalance += e.cashflow;
      periodStartBalance = runningBalance;
      periodStartIndex = idxBeforeFlow;
      points.push({ date: e.date || "—", index: Number(idxBeforeFlow.toFixed(2)), balance: Number(runningBalance.toFixed(2)) });
    }
  });
  return points;
}

export function buildGrowthSeries(curve, initialBalance, granularity) {
  const dated = curve.slice(1).filter((p) => p.date && p.date !== "—");
  if (!dated.length) return [];
  const byPeriod = {};
  dated.forEach((p) => {
    let key;
    if (granularity === "month") key = p.date.slice(0, 7);
    // weekStart() chứ không phải toISOString(): cái sau quy về UTC, nên ở múi giờ dương
    // (Việt Nam +7) nửa đêm Thứ 2 rơi về Chủ nhật và mọi nhãn tuần lệch một ngày.
    else if (granularity === "week") key = weekStart(p.date);
    else key = p.date;
    byPeriod[key] = p.balance;
  });
  const keys = Object.keys(byPeriod).sort();
  return keys.map((k) => ({ period: k, growth: initialBalance ? Number((((byPeriod[k] - initialBalance) / Math.abs(initialBalance)) * 100).toFixed(2)) : 0 }));
}

// Trả về giá trị dùng để so sánh khi sắp xếp bảng nhật ký. Trả null khi ô trống —
// những dòng này luôn bị đẩy xuống cuối, dù đang sắp xếp tăng hay giảm dần.
// Sắp theo mã lệnh: theo năm, mã tài khoản, số, đuôi vào lại — "H4-26-010" sau "H4-26-009".
function tradeCodeSortKey(code) {
  const p = parseTradeCode(code);
  return p ? `${p.yy}|${p.prefix}|${String(p.num).padStart(6, "0")}|${String(p.sub).padStart(3, "0")}` : null;
}

export function tradeSortValue(t, key, resources, tagsOf) {
  const num = (v) => (v === "" || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
  const str = (v) => (v ? String(v).toLowerCase() : null);
  const r = computeResult(t);
  switch (key) {
    case "entryDate": return t.entryDate || null;
    case "code": return tradeCodeSortKey(t.code);
    case "entryType": return str(t.entryType);
    case "slip": { const s = slipOf(t); return s ? s.pctR : null; }
    case "spread": { const raw = String(t.spreadPct ?? "").replace(",", ".").replace("%", "").trim(); const v = Number(raw); return raw && Number.isFinite(v) ? v : null; }
    case "account": return str(t.account);
    case "symbol": return str(t.symbol);
    case "direction": return t.direction === "buy" ? 0 : t.direction === "sell" ? 1 : null;
    case "setup": return str(t.setup);
    case "timeframe": return str(t.timeframe);
    case "asset": return assetGroupInfo(assetGroupOf(t, resources)).order;
    // Có lỗi → Home-run → Lỗ đủ → Thường → Chưa chấm; lệnh dính hai loại đứng ngay trước nhóm chỉ dính loại đầu.
    case "type": { const tags = tagsOf ? tagsOf(t) : []; return tags.length ? tags.map((x) => x.rank).join("").padEnd(3, "9") : null; }
    case "riskPercent": return num(t.riskPercent);
    // Quy đổi USD trước khi so sánh, nếu không lệnh VNĐ luôn nằm ở cực trị của cột này.
    case "profit": return tradeProfitUSD(t, resources);
    case "rr": return r.rr;
    // Lệnh đang mở luôn đứng thành một nhóm riêng để dễ soi "lệnh nào còn chạy".
    case "status": return r.status === "open" ? 0 : r.outcome === "win" ? 1 : r.outcome === "be" ? 2 : 3;
    case "score": return avgPillarScore(t);
    case "checklist": {
      const cp = checklistProgress(t, resources);
      return cp ? cp.checked / cp.total : null;
    }
    case "review": return reviewRank(t);
    case "grade": {
      const g = GRADE_OPTIONS.find((x) => x.id === gradeOf(t));
      return g ? (g.tone === "win" ? 0 : 1) : null;
    }
    case "completion": return tradeCompletion(t).percent;
    case "hasLesson": return t.hasLesson ? 0 : 1;
    default: return null;
  }
}

// Kiểu sắp xếp là một DANH SÁCH cấp: cấp 1 quyết định trước, hòa mới xét cấp 2...
// Dữ liệu cũ lưu một object {key, dir} nên bọc lại thành mảng cho tương thích.
export function normalizeSort(sort) {
  if (!sort) return [];
  const list = Array.isArray(sort) ? sort : [sort];
  const seen = new Set();
  return list
    .filter((s) => s && s.key && !seen.has(s.key) && seen.add(s.key) !== false)
    .map((s) => ({ key: s.key, dir: s.dir === "asc" ? "asc" : "desc" }));
}

export function sortTrades(trades, sort, resources, tagsOf) {
  const levels = normalizeSort(sort);
  if (!levels.length) return trades;
  return [...trades].sort((a, b) => {
    for (const { key, dir } of levels) {
      const mul = dir === "asc" ? 1 : -1;
      const av = tradeSortValue(a, key, resources, tagsOf);
      const bv = tradeSortValue(b, key, resources, tagsOf);
      if (av === null && bv === null) continue; // cùng trống thì để cấp sau phân định
      if (av === null) return 1; // ô trống luôn xuống cuối, bất kể chiều sắp xếp
      if (bv === null) return -1;
      if (av < bv) return -1 * mul;
      if (av > bv) return 1 * mul;
    }
    return (b.createdAt || 0) - (a.createdAt || 0); // hòa hết thì lệnh nhập sau lên trước
  });
}

const CSV_COLUMNS = [
  ["Mã lệnh", (t) => t.code],
  ["Ngày entry", (t) => t.entryDate],
  ["Giờ entry", (t) => t.entryTime],
  ["Tài khoản", (t) => t.account],
  ["Symbol", (t) => t.symbol],
  ["Hướng", (t) => (t.direction === "buy" ? "Buy" : "Sell")],
  ["Kiểu vào lệnh", (t) => entryTypeLabel(t.entryType)],
  ["Spread/SL (%)", (t) => { const v = spreadPctOf(t); return v === null ? "" : v; }],
  ["Trượt giá (% R)", (t) => { const s = slipOf(t); return s ? Number(s.pctR.toFixed(2)) : ""; }],
  ["Khung TG", (t) => t.timeframe],
  ["Phiên", (t) => sessionOf(t)],
  ["Setup", (t) => t.setup],
  ["Bonus", (t) => t.setupBonus],
  ["Nhận xét setup", (t) => t.setupNote],
  ["Điểm cấu trúc", (t) => t.structureScore],
  ["Gấp khúc lúc khớp", (t) => fxKinkText(t)],
  ["Điểm gấp khúc (+ ủng hộ lệnh)", (t) => fxKinkPoints(t)],
  ["Risk %", (t) => t.riskPercent],
  ["Risk tiền", (t) => t.riskAmount],
  ["Quản trị vốn", (t) => t.riskAction],
  ["Ngày exit", (t) => t.exitDate],
  ["Giờ exit", (t) => t.exitTime],
  ["Giờ giữ lệnh", (t) => { const h = holdHours(t); return h === null ? "" : h.toFixed(2); }],
  ["Phí (hoa hồng + qua đêm)", (t) => (t.fees === "" || t.fees === undefined || t.fees === null ? "" : t.fees)],
  ["Lãi/Lỗ (tổng)", (t) => { const { profit } = computeResult(t); return profit === null ? "" : profit; }],
  ["Số lần chốt bớt", (t) => partialExitsOf(t).length || ""],
  ["Lãi/Lỗ chốt bớt", (t) => { const st = partialExitStats(t); return st.filled ? st.profit : ""; }],
  ["% vị thế đã chốt bớt", (t) => { const st = partialExitStats(t); return st.count ? st.percent : ""; }],
  ["RR", (t) => { const { rr } = computeResult(t); return rr === null ? "" : rr.toFixed(2); }],
  ["Kết quả", (t) => { const { status, outcome } = computeResult(t); return status === "open" ? "Đang mở" : outcome === "win" ? "Thắng" : outcome === "loss" ? "Thua" : "Hòa"; }],
  ["Vào lệnh", (t) => t.entrySkill],
  ["Trong lệnh", (t) => t.inTradeSkill],
  ["Thoát lệnh", (t) => t.exitSkill],
  ["Tâm lý", (t) => t.psychology],
  ["Điểm TB", (t) => { const s = avgPillarScore(t); return s === null ? "" : s.toFixed(2); }],
  ["Đánh giá", (t) => (GRADE_OPTIONS.find((g) => g.id === gradeOf(t)) || {}).label || ""],
  ["Tiến độ %", (t) => tradeCompletion(t).percent],
  ["Biến thể setup", (t) => (t.setupVariant ? t.setupVariantNote || "Có" : "")],
  ["Home-run", (t) => (t.homeRun ? t.homeRunNote || "Có" : "")],
  ["Có bài học", (t) => (t.hasLesson ? "Có" : "")],
  ["Bài học", (t) => t.lessonNote],
  ["Lý do vào lệnh", (t) => t.entryReason],
  ["Cảm nghĩ trong lệnh", (t) => t.inTradeNote],
  ["Cảm nhận kỹ năng", (t) => t.skillNote],
  ["Cảm nghĩ tâm lý", (t) => t.psychologyNote],
  ["Nhận xét/Review", (t) => t.reviewNote],
  ["Cần nhìn lại", (t) => (t.needsReview ? "Có" : "")],
  ["Ghi chú nhìn lại", (t) => t.reviewReason || ""],
  ["Số lần nhìn lại", (t) => reviewEntries(t).length || ""],
  ["Các lần nhìn lại", (t) => reviewEntries(t).map((e) => `[${e.date || "?"}] ${String(e.note || "").trim()}`).join("\n")],
  ["Có lỗi", (t) => (t.hasMistake ? "Có" : "")],
  ["Lỗi đã ghi", (t) => t.mistakeNote || ""],
];

export function tradesToCsv(trades, tagsOf) {
  // Bọc mọi ô trong dấu nháy kép và nhân đôi nháy bên trong — an toàn với dấu phẩy, xuống dòng, tiếng Việt.
  const cell = (v) => `"${String(v === null || v === undefined ? "" : v).replace(/"/g, '""')}"`;
  const columns = [...CSV_COLUMNS, ["Loại lệnh", (t) => (tagsOf ? tagsOf(t) : []).map((x) => x.name).join(" + ")]];
  const lines = [columns.map(([label]) => cell(label)).join(",")];
  trades.forEach((t) => lines.push(columns.map(([, get]) => cell(get(t))).join(",")));
  // BOM để Excel nhận đúng UTF-8, nếu không tiếng Việt sẽ hiện thành ký tự lạ.
  return "﻿" + lines.join("\r\n");
}

// Lọc theo chất lượng lệnh: "good"/"bad" gộp cả thắng lẫn thua để soi riêng cách vào lệnh,
// còn 4 id trong GRADE_OPTIONS thì khớp đúng một ô.
export function gradeMatches(tradeGrade, want) {
  const g = tradeGrade || "";
  if (!want) return true;
  if (want === "none") return !g;
  const opt = GRADE_OPTIONS.find((x) => x.id === g);
  if (!opt) return false;
  if (want === "good") return opt.tone === "win";
  if (want === "bad") return opt.tone === "loss";
  return g === want;
}

// Khoảng RR: điền một đầu là mở về phía còn lại, điền cả hai thì thứ tự nào cũng được
// (gõ "-0.7 đến -1" cũng hiểu như "-1 đến -0.7"). Nới 1e-6 để lệnh đúng -1R không bị
// phép chia lẻ ra -1.0000000000000002 rồi rơi khỏi khoảng.
const RR_EPSILON = 1e-6;

export function rrInRange(rr, fromRaw, toRaw) {
  // Bàn phím tiếng Việt hay ra dấu phẩy thập phân — nhận cả "-0,7" lẫn "-0.7",
  // không thì ô lọc trông như đang có số mà thật ra không lọc gì.
  const rrNum = (v) => numOrNull(typeof v === "string" ? v.trim().replace(",", ".") : v);
  const a = rrNum(fromRaw);
  const b = rrNum(toRaw);
  if (a === null && b === null) return true;
  // Lệnh đang mở hoặc không ghi số tiền rủi ro thì không có RR để so — lọc RR là loại chúng ra.
  if (rr === null || !isFinite(rr)) return false;
  const lo = a !== null && b !== null ? Math.min(a, b) : a;
  const hi = a !== null && b !== null ? Math.max(a, b) : b;
  if (lo !== null && rr < lo - RR_EPSILON) return false;
  if (hi !== null && rr > hi + RR_EPSILON) return false;
  return true;
}

// ---- Bộ lọc đã lưu ở Nhật ký ----
// Chỉ giữ những mục thật sự đang lọc. Ô rỗng lẫn vào thì hai bộ lọc y hệt nhau lại so ra
// khác nhau, và chip "đang dùng" sẽ không bao giờ sáng lên.
export function cleanFilters(filters) {
  const out = {};
  Object.entries(filters || {}).forEach(([k, v]) => {
    if (v === "" || v === null || v === undefined) return;
    if (Array.isArray(v) && v.length === 0) return;
    out[k] = v;
  });
  return out;
}

// Ô lọc chọn nhiều giá trị lưu thành mảng, nhưng dữ liệu cũ (và bộ lọc đã lưu từ trước)
// vẫn là chuỗi đơn — phải nhận cả hai, không thì mọi bộ lọc cũ chết ngay khi mở app.
export function filterMatches(value, want) {
  if (want === "" || want === null || want === undefined) return true;
  if (Array.isArray(want)) return want.length === 0 || want.includes(value);
  return value === want;
}

// Chuẩn hóa về mảng đã sắp: ["BB","DD"] và ["DD","BB"] là cùng một bộ lọc, nếu không sắp
// thì dấu vân tay khác nhau và chip "đang dùng" không sáng lên.
export function toFilterList(want) {
  if (want === "" || want === null || want === undefined) return [];
  return (Array.isArray(want) ? want : [want]).filter(Boolean);
}

export function setFilterList(list) {
  const clean = Array.from(new Set((list || []).filter(Boolean))).sort();
  return clean.length ? clean : "";
}

export function filterFingerprint(filters) {
  const c = cleanFilters(filters);
  return JSON.stringify(Object.keys(c).sort().map((k) => [k, c[k]]));
}

export function countActiveFilters(filters) {
  return Object.keys(cleanFilters(filters)).length;
}

// Trùng tên thì ghi đè bộ lọc cũ. Cho phép hai bộ lọc cùng tên là tự chuốc lấy một danh sách
// chip không phân biệt nổi cái nào ra cái nào.
export function saveFilterPreset(presets, name, filters) {
  const clean = (name || "").trim();
  if (!clean) return { items: presets || [], saved: null, replaced: false };
  const list = presets || [];
  const existing = list.find((p) => (p.name || "").trim().toLowerCase() === clean.toLowerCase());
  const payload = { id: existing ? existing.id : uid(), name: clean, filters: cleanFilters(filters) };
  return {
    items: existing ? list.map((p) => (p.id === existing.id ? payload : p)) : [...list, payload],
    saved: payload,
    replaced: !!existing,
  };
}

// ---- Tài khoản tổng ----
// "Forex" là tài khoản gom H3/H8/D, không lệnh nào gắn thẳng vào nó. Lọc bằng cách so tên
// thì chọn "Forex" luôn ra rỗng — vô dụng. Nên nó phải nghĩa là "cả nhóm".
export function accountFamily(accounts, name) {
  const list = (accounts || []).filter((a) => a && a.name);
  const root = list.find((a) => a.name === name);
  if (!root) return new Set(name ? [name] : []);
  const out = new Set([root.name]);
  const ids = new Set([root.id]);
  // Lặp đến khi không thêm được ai nữa: nhóm có thể lồng nhiều cấp.
  let added = true;
  while (added) {
    added = false;
    list.forEach((a) => {
      if (a.parentId && ids.has(a.parentId) && !ids.has(a.id)) {
        ids.add(a.id); out.add(a.name); added = true;
      }
    });
  }
  return out;
}

// null = không lọc theo tài khoản. Gọi một lần trước vòng lặp thay vì mỗi lệnh một lần.
export function expandAccountFilter(want, accounts) {
  const names = toFilterList(want);
  if (!names.length) return null;
  const out = new Set();
  names.forEach((n) => accountFamily(accounts, n).forEach((x) => out.add(x)));
  return out;
}

// Danh sách cho ô chọn: cha trước, con ngay dưới, kèm độ sâu để thụt vào cho thấy quan hệ.
// Mỗi tài khoản một màu dùng khắp app (thẻ, bộ lọc, biểu đồ, nhật ký). Tự chọn ở trang Tài khoản
// (account.color); chưa chọn thì lấy theo thứ tự trong danh sách — cố định giữa các lần mở, và hai
// tài khoản cạnh nhau (Forex - Ngắn / Forex - Dài) không bao giờ trùng màu.
export const ACCOUNT_COLORS = ["#5b9cf5", "#e0a64e", "#4fc1a6", "#c879e0", "#e06a8f", "#9ccc65", "#4dd0e1", "#ff8a65", "#a3a9e8", "#d8c94a"];
export function accountColor(name, accounts) {
  const list = (accounts || []).filter((a) => a && a.name);
  const i = list.findIndex((a) => a.name === name);
  if (i >= 0) return /^#[0-9a-f]{6}$/i.test(list[i].color || "") ? list[i].color : ACCOUNT_COLORS[i % ACCOUNT_COLORS.length];
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return ACCOUNT_COLORS[h % ACCOUNT_COLORS.length];
}

export function accountOptions(accounts) {
  const list = (accounts || []).filter((a) => a && a.name);
  const out = [];
  // Chặn đệ quy vô hạn: tài khoản thiếu id thì walk(undefined) quay lại đúng tập gốc, còn
  // parentId trỏ vòng (A là con B, B là con A) thì đi mãi không hết. Cả hai đều làm tràn
  // ngăn xếp và trắng màn hình, mà dữ liệu nhập từ file cũ hoàn toàn có thể rơi vào.
  const seen = new Set();
  const walk = (parentId, depth) => {
    list.filter((a) => (a.parentId || "") === (parentId || "")).forEach((a) => {
      if (seen.has(a)) return;
      seen.add(a);
      const isGroup = !!a.id && list.some((x) => x.parentId === a.id);
      out.push({ value: a.name, depth, isGroup, color: accountColor(a.name, list) });
      if (a.id) walk(a.id, depth + 1);
    });
  };
  walk("", 0);
  // Tài khoản có cha đã bị xóa thì không nằm trong cây — vẫn phải hiện, không thì mất tăm.
  list.forEach((a) => { if (!out.some((o) => o.value === a.name)) out.push({ value: a.name, depth: 0, isGroup: false }); });
  return out;
}

// tagsOf: hàm lệnh → tag loại lệnh (useTradeTags), cần cho ô lọc "Loại lệnh".
export function applyFilters(trades, filters, resources, tagsOf) {
  const accountWanted = expandAccountFilter(filters.account, resources && resources.accounts);
  const q = filters.q ? symbolSearchKey(filters.q) : "";
  const codeQ = isCodeQuery(filters.q);
  const numQ = !codeQ && isNumberQuery(filters.q);
  return trades.filter((t) => {
    const r = computeResult(t);
    if (q && (codeQ ? !codeMatches(t.code, filters.q)
      : numQ ? !(codeMatches(t.code, filters.q) || symbolSearchKey(t.symbol).includes(q))
      : !symbolSearchKey(t.symbol).includes(q))) return false;
    if (accountWanted && !accountWanted.has(t.account)) return false;
    if (!filterMatches(yearKey(t.entryDate), filters.year)) return false;
    if (!filterMatches((t.entryDate || "").slice(5, 7), filters.month)) return false;
    if (!filterMatches(t.setup, filters.setup)) return false;
    if (!filterMatches(t.psychology, filters.psychology)) return false;
    if (filters.asset && toFilterList(filters.asset).length && !filterMatches(assetGroupInfo(assetGroupOf(t, resources)).label, toFilterList(filters.asset))) return false;
    if (filters.grade && !gradeMatches(gradeOf(t), filters.grade)) return false;
    if (filters.type && !(tagsOf ? tagsOf(t) : []).some((x) => x.id === filters.type)) return false;
    if (filters.setupError) {
      const state = tradeErrorState(t);
      if (filters.setupError === "clean" && state !== "clean") return false;
      if (filters.setupError === "any" && state !== "errors") return false;
      if (filters.setupError === "unreviewed" && state !== "unreviewed") return false;
      if (!["clean", "any", "unreviewed"].includes(filters.setupError) && !(t.setupErrors || []).includes(filters.setupError)) return false;
    }
    if (filters.mistake) {
      const marked = hasMistake(t);
      const written = !!String(t.mistakeNote || "").trim() || mistakeImages(t).length > 0;
      if (filters.mistake === "yes" && !marked) return false;
      // Đánh dấu có lỗi mà bỏ trống phần ghi thì vài tuần nữa mở ra chỉ còn đúng một chữ "có
      // lỗi" — không nhớ nổi lỗi gì. Lọc riêng ra để còn viết nốt.
      if (filters.mistake === "blank" && !(marked && !written)) return false;
      if (filters.mistake === "no" && marked) return false;
    }
    if (filters.skill) {
      const state = tradeSkillState(t);
      if (filters.skill === "any" && state !== "skills") return false;
      if (filters.skill === "none" && state !== "none") return false;
      if (!["any", "none"].includes(filters.skill) && !(t.skills || []).includes(filters.skill)) return false;
    }
    if (!rrInRange(r.rr, filters.rrFrom, filters.rrTo)) return false;
    if (filters.result) {
      if (filters.result === "open" && r.status !== "open") return false;
      if (filters.result === "closed" && r.status !== "closed") return false;
      if (["win", "loss", "be"].includes(filters.result) && r.outcome !== filters.result) return false;
    }
    if (filters.score) {
      const s = avgPillarScore(t);
      // "Chưa chấm" phải xét trước, không thì cái chốt chặn null bên dưới loại sạch đúng
      // những lệnh mà nó cần tìm.
      if (filters.score === "none") { if (s !== null) return false; }
      else if (s === null) return false;
      else if (filters.score === "under5" && s >= 5) return false;
      else if (filters.score === "low" && s > 2) return false;
      else if (filters.score === "mid" && (s <= 2 || s >= 4)) return false;
      else if (filters.score === "high" && s < 4) return false;
    }
    if (filters.review) {
      const rs = reviewState(t);
      // Bộ lọc đã lưu từ thời "nhìn lại sau 14 ngày": due/waiting ≈ chưa nhìn, done ≈ đã nhìn.
      const f = { due: "never", waiting: "never", done: "reviewed" }[filters.review] || filters.review;
      if (f === "marked" && !(rs && rs.marked)) return false;
      if (f === "never" && !(rs && rs.marked && !rs.count)) return false;
      if (f === "reviewed" && !(rs && rs.count)) return false;
      if (f === "none" && rs && rs.marked) return false;
    }
    if (filters.checklist) {
      const cp = checklistProgress(t, resources);
      if (cp === null) return false;
      if (filters.checklist === "complete" && cp.checked !== cp.total) return false;
      if (filters.checklist === "none" && cp.checked !== 0) return false;
      if (filters.checklist === "partial" && (cp.checked === 0 || cp.checked === cp.total)) return false;
    }
    if (filters.issue) {
      const all = tradeIssues(t).length, open = openTradeIssues(t).length;
      if (filters.issue === "open" && !open) return false;
      if (filters.issue === "any" && !all) return false;
      if (filters.issue === "done" && !(all && !open)) return false;
    }
    if (filters.homeRun === "yes" && !t.homeRun) return false;
    if (filters.homeRun === "no" && t.homeRun) return false;
    if (filters.variant === "yes" && !t.setupVariant) return false;
    if (filters.variant === "no" && t.setupVariant) return false;
    if (filters.hasLesson === "yes" && !t.hasLesson) return false;
    if (filters.hasLesson === "no" && t.hasLesson) return false;
    if (filters.completion) {
      const percent = tradeCompletion(t).percent;
      if (filters.completion === "under100" && percent >= 100) return false;
      if (filters.completion === "low" && percent >= 40) return false;
      if (filters.completion === "mid" && (percent < 40 || percent >= 80)) return false;
      if (filters.completion === "high" && (percent < 80 || percent >= 100)) return false;
      if (filters.completion === "full" && percent !== 100) return false;
      if (filters.completion === "brokerPending" && !brokerPending(t)) return false;
    }
    return true;
  });
}

export function inRange(dateStr, range, customFrom, customTo) {
  if (!range || !dateStr) return true;
  if (range === "custom") {
    if (customFrom && dateStr < customFrom) return false;
    if (customTo && dateStr > customTo) return false;
    return true;
  }
  const d = new Date(dateStr + "T00:00:00");
  const now = new Date();
  if (range === "7d") { const from = new Date(now); from.setDate(from.getDate() - 7); return d >= from; }
  if (range === "30d") { const from = new Date(now); from.setDate(from.getDate() - 30); return d >= from; }
  if (range === "90d") { const from = new Date(now); from.setDate(from.getDate() - 90); return d >= from; }
  if (range === "month") return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  if (range === "quarter") return d.getFullYear() === now.getFullYear() && Math.floor(d.getMonth() / 3) === Math.floor(now.getMonth() / 3);
  if (range === "year") return d.getFullYear() === now.getFullYear();
  return true;
}

export function keyForDim(t, dim) {
  if (dim === "symbol") return symbolStatKey(t.symbol) || "—";
  if (dim === "setup") return t.setup || "Chưa gắn setup";
  // Theo ngày mở lệnh (entryDate), không phải ngày đóng — winrate theo thứ phục vụ quyết định vào lệnh.
  if (dim === "weekday") { const wd = weekdayIndex(t.entryDate); return wd === null ? "—" : WEEKDAY_LABEL[wd]; }
  if (dim === "structure") return t.structureScore !== "" && t.structureScore !== undefined && t.structureScore !== null ? `ĐCT ${t.structureScore}` : "Chưa chấm";
  return "—";
}

// Thắng bao nhiêu % thì hoà vốn, với cỡ thắng / thua hiện có. Tô đỏ tỉ lệ thắng dưới 50% là sai: thắng to gấp đôi thua thì chỉ cần 33%.
export const breakEvenRate = (m) => (m && m.avgWin > 0 && m.avgLoss < 0 ? (-m.avgLoss / (m.avgWin - m.avgLoss)) * 100 : null);
export const breakEvenText = (m) => { const v = breakEvenRate(m); return v === null ? undefined : `cần ${v.toFixed(1)}% để hoà vốn (theo tiền)`; };

export function computeAdvancedMetrics(closed) {
  const sorted = sortedByCloseDate(closed);
  const withR = sorted.filter((x) => x.r.rr !== null && Number.isFinite(x.r.rr));
  const wins = sorted.filter((x) => x.r.outcome === "win");
  const losses = sorted.filter((x) => x.r.outcome === "loss");
  const winsR = wins.filter((x) => x.r.rr !== null && Number.isFinite(x.r.rr));
  const lossesR = losses.filter((x) => x.r.rr !== null && Number.isFinite(x.r.rr));

  const netProfit = sorted.reduce((s, x) => s + x.r.profit, 0);
  const netProfitR = withR.reduce((s, x) => s + x.r.rr, 0);
  const grossWin = wins.reduce((s, x) => s + x.r.profit, 0);
  const grossLoss = losses.reduce((s, x) => s + x.r.profit, 0);
  const profitFactor = grossLoss !== 0 ? grossWin / Math.abs(grossLoss) : (grossWin > 0 ? Infinity : 0);
  const avgWin = wins.length ? grossWin / wins.length : 0;
  const avgLoss = losses.length ? grossLoss / losses.length : 0;
  const avgWinR = winsR.length ? winsR.reduce((s, x) => s + x.r.rr, 0) / winsR.length : 0;
  const avgLossR = lossesR.length ? lossesR.reduce((s, x) => s + x.r.rr, 0) / lossesR.length : 0;
  const largestWin = wins.length ? Math.max(...wins.map((x) => x.r.profit)) : 0;
  const largestLoss = losses.length ? Math.min(...losses.map((x) => x.r.profit)) : 0;
  const largestWinR = winsR.length ? Math.max(...winsR.map((x) => x.r.rr)) : 0;
  const largestLossR = lossesR.length ? Math.min(...lossesR.map((x) => x.r.rr)) : 0;

  let cum = 0, peak = 0, maxDD = 0;
  sorted.forEach((x) => { cum += x.r.profit; if (cum > peak) peak = cum; const dd = peak - cum; if (dd > maxDD) maxDD = dd; });
  const maxDDR = maxDrawdownR(closed).r;

  let curWin = 0, maxWinStreak = 0, curLoss = 0, maxLossStreak = 0;
  sorted.forEach((x) => {
    if (x.r.outcome === "win") { curWin += 1; maxWinStreak = Math.max(maxWinStreak, curWin); curLoss = 0; }
    else if (x.r.outcome === "loss") { curLoss += 1; maxLossStreak = Math.max(maxLossStreak, curLoss); curWin = 0; }
    // Lệnh hoà không làm đứt chuỗi, cùng luật với trang Chuỗi (buildStreakCurve), không thì hai trang ra hai số.
  });

  const winHolds = wins.map((x) => holdHours(x.t)).filter((v) => v !== null);
  const lossHolds = losses.map((x) => holdHours(x.t)).filter((v) => v !== null);
  const avgHoldWin = winHolds.length ? winHolds.reduce((a, b) => a + b, 0) / winHolds.length : null;
  const avgHoldLoss = lossHolds.length ? lossHolds.reduce((a, b) => a + b, 0) / lossHolds.length : null;

  const longs = sorted.filter((x) => x.t.direction === "buy");
  const shorts = sorted.filter((x) => x.t.direction === "sell");
  const longWinrate = longs.length ? (longs.filter((x) => x.r.outcome === "win").length / longs.length) * 100 : null;
  const shortWinrate = shorts.length ? (shorts.filter((x) => x.r.outcome === "win").length / shorts.length) * 100 : null;
  const longsPnl = longs.reduce((s, x) => s + x.r.profit, 0);
  const shortsPnl = shorts.reduce((s, x) => s + x.r.profit, 0);
  const winRate = sorted.length ? (wins.length / sorted.length) * 100 : null;
  const rrRatioMoney = avgLoss ? avgWin / Math.abs(avgLoss) : null;
  const rrRatioR = avgLossR ? avgWinR / Math.abs(avgLossR) : null;
  const expectancyMoney = sorted.length ? netProfit / sorted.length : null;
  // Tổng R chỉ cộng lệnh CÓ ghi rủi ro nên cũng chia cho số lệnh đó — chia cho mọi lệnh đóng thì kỳ vọng bị kéo về 0.
  const expectancyR = withR.length ? netProfitR / withR.length : null;

  return {
    netProfit, netProfitR, profitFactor, grossWin, grossLoss, avgWin, avgLoss, avgWinR, avgLossR,
    largestWin, largestLoss, largestWinR, largestLossR, maxDD, maxDDR, maxWinStreak, maxLossStreak,
    avgHoldWin, avgHoldLoss, longsCount: longs.length, shortsCount: shorts.length, longWinrate, shortWinrate,
    longsPnl, shortsPnl, winRate, rrRatioMoney, rrRatioR, expectancyMoney, expectancyR,
  };
}

export function fmtR(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const s = v.toFixed(2);
  if (Number(s) === 0) return "0.00R"; // xét sau khi làm tròn, không thì ra "-0.00R" hay "+0.00R"
  return `${v > 0 ? "+" : ""}${s}R`;
}

// SQN (System Quality Number - Van Tharp): sqrt(n) * kỳ vọng(R) / độ lệch chuẩn(R).
// Cần R-multiple mỗi lệnh (profit / riskAmount), nên chỉ tính được trên các lệnh có điền riskAmount.
export function computeSystemQuality(closed) {
  const withR = closed.filter((x) => x.r.rr !== null && Number.isFinite(x.r.rr));
  const n = withR.length;
  if (n < 5) return null;
  const rs = withR.map((x) => x.r.rr);
  const mean = rs.reduce((a, b) => a + b, 0) / n;
  const variance = rs.reduce((s, r) => s + (r - mean) ** 2, 0) / (n - 1);
  const stdev = Math.sqrt(variance);
  const sqn = stdev ? (Math.sqrt(n) * mean) / stdev : null;
  // SQN100: chuẩn hóa về cỡ mẫu 100 lệnh (khuyến nghị của Van Tharp) để so sánh công bằng giữa các giai đoạn/hệ thống có số lệnh khác nhau.
  const sqn100 = stdev ? (10 * mean) / stdev : null;

  const wins = withR.filter((x) => x.r.outcome === "win");
  const losses = withR.filter((x) => x.r.outcome === "loss");
  const winRate = wins.length / n;
  const avgWinR = wins.length ? wins.reduce((s, x) => s + x.r.rr, 0) / wins.length : 0;
  const avgLossR = losses.length ? losses.reduce((s, x) => s + x.r.rr, 0) / losses.length : 0;
  const payoffRatio = avgLossR ? avgWinR / Math.abs(avgLossR) : null;

  // Kelly Criterion: f* = p - (1-p)/b, với p = winrate, b = tỷ lệ lãi TB / lỗ TB (theo R).
  let kellyFull = null;
  if (payoffRatio) kellyFull = winRate - (1 - winRate) / payoffRatio;

  // Hệ số "burn" cho xấp xỉ nguy cơ cháy tài khoản (Brownian motion có drift, xem hàm riskOfRuin bên dưới).
  const burnX = variance ? Math.exp((-2 * mean) / variance) : null;

  return { n, mean, stdev, variance, sqn, sqn100, winRate, avgWinR, avgLossR, payoffRatio, kellyFull, burnX };
}

export function sqnRating(sqn) {
  if (sqn === null || sqn === undefined || !Number.isFinite(sqn)) return "—";
  if (sqn < 1.0) return "Kém";
  if (sqn < 2.0) return "Dưới trung bình";
  if (sqn < 3.0) return "Trung bình";
  if (sqn < 5.0) return "Tốt";
  if (sqn < 7.0) return "Xuất sắc";
  if (sqn < 10.0) return "Tuyệt vời (hiếm)";
  return "Chén Thánh (nên kiểm tra lại dữ liệu)";
}

// Xấp xỉ nguy cơ cháy tài khoản (Risk of Ruin) theo mô hình random walk có drift:
// RoR ≈ burnX ^ U, với U = số "đơn vị vốn" chịu được trước khi cháy = 100 / % risk mỗi lệnh.
// Đây là công thức xấp xỉ liên tục (giả định lệnh độc lập, phân phối R ổn định) — chỉ mang tính tham khảo.
export function riskOfRuin(burnX, riskPercent) {
  if (burnX === null || burnX === undefined || !riskPercent || riskPercent <= 0) return null;
  if (burnX >= 1) return 1;
  const units = 100 / riskPercent;
  return Math.pow(burnX, units);
}

export function fmtHold(hours) {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return "—";
  // Làm tròn trước rồi mới tách ngày, kẻo ra "60 phút", "24.0 giờ", "4 ngày 24 giờ".
  if (Math.round(hours * 60) < 60) return `${Math.round(hours * 60)} phút`;
  if (hours < 23.95) return `${hours.toFixed(1)} giờ`;
  const days = Math.floor(Math.round(hours) / 24);
  const remHours = Math.round(hours) % 24;
  return remHours > 0 ? `${days} ngày ${remHours} giờ` : `${days} ngày`;
}

export function fmtMoney(value, currency) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const cur = currency || "USD";
  const neg = value < 0;
  const numStr = Math.abs(value).toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (cur === "USD") return `${neg ? "-" : ""}$${numStr}`;
  if (isVnd(cur)) return `${neg ? "-" : ""}${numStr}₫`;
  return `${neg ? "-" : ""}${numStr} ${cur}`;
}

// Ba trạng thái theo dõi. Tách "đã review xong" khỏi "còn phải xem" mới lọc ra được đúng
// đống việc cuối tuần — chứ cùng gắn cờ theo dõi thì cái đã xong vẫn nằm lẫn trong đó.
export function watchState(n) {
  if (!n || !n.watch) return "none";
  return n.watchDone ? "done" : "pending";
}

export function countPendingWatch(items) {
  return (items || []).filter((n) => watchState(n) === "pending").length;
}

export const WATCH_FILTERS = [
  { id: "pending", label: "Cần theo dõi — chưa review" },
  { id: "done", label: "Đã theo dõi xong" },
  { id: "any", label: "Có đánh dấu theo dõi" },
  { id: "none", label: "Không đánh dấu" },
];

export function applyMissSkipFilters(items, filters, dateField) {
  return items.filter((n) => {
    // "usdchf" tìm ra cả "USD/CHF" lẫn bản ghi cũ "USDCHF" — như ô tìm ở Nhật ký.
    if (filters.q && !symbolSearchKey(n.symbol).includes(symbolSearchKey(filters.q))) return false;
    if (filters.timeframe && n.timeframe !== filters.timeframe) return false;
    if (filters.setup && n.setup !== filters.setup) return false;
    if (filters.reason && n.reason !== filters.reason) return false;
    if (filters.homeRun && !n.homeRun) return false;
    if (filters.watch) {
      const st = watchState(n);
      if (filters.watch === "any" ? st === "none" : st !== filters.watch) return false;
    }
    if (filters.from && (n[dateField] || "") < filters.from) return false;
    if (filters.to && (n[dateField] || "") > filters.to) return false;
    return true;
  });
}

// Gom biến thể theo loại setup. Câu hỏi của mục này là "cùng một setup có mấy kiểu chạy",
// mà xếp theo ngày thì các biến thể của cùng một setup nằm rải rác khắp bảng, không đối
// chiếu được với nhau. Thứ tự nhóm theo đúng thứ tự setup bạn xếp ở Tài nguyên.
export function groupBySetup(items, setups, dateField) {
  const order = new Map((setups || []).map((s, i) => [s, i]));
  const groups = new Map();
  (items || []).forEach((n) => {
    const key = (n && n.setup) || "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(n);
  });
  const out = Array.from(groups.entries()).map(([setup, list]) => ({
    setup,
    list: list.slice().sort((a, b) => (b[dateField] || "").localeCompare(a[dateField] || "")),
  }));
  out.sort((a, b) => {
    // "Chưa gán setup" luôn xuống cuối, không thì nó chen lên đầu vì tên rỗng.
    if (!a.setup !== !b.setup) return a.setup ? -1 : 1;
    const ai = order.has(a.setup) ? order.get(a.setup) : 1e6;
    const bi = order.has(b.setup) ? order.get(b.setup) : 1e6;
    return ai - bi || a.setup.localeCompare(b.setup);
  });
  return out;
}

// Gom setup bị miss/skip theo LÝ DO chứ không theo ngày. Câu hỏi của mục này là "vì sao mình
// cứ bỏ lỡ" — xếp theo ngày thì 8 lần cùng một lý do nằm rải rác, đọc xong không rút ra gì.
// Nhóm đông nhất lên đầu: đó chính là thứ đáng sửa trước.
export function groupByReason(items, dateField) {
  const groups = new Map();
  (items || []).forEach((n) => {
    const key = (n && n.reason) || "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(n);
  });
  const out = Array.from(groups.entries()).map(([reason, list]) => ({
    reason,
    list: list.slice().sort((a, b) => (b[dateField] || "").localeCompare(a[dateField] || "")),
  }));
  out.sort((a, b) => {
    // "Chưa ghi lý do" luôn xuống cuối dù đông tới đâu — nó không phải một lý do để sửa.
    if (!a.reason !== !b.reason) return a.reason ? -1 : 1;
    return b.list.length - a.list.length || a.reason.localeCompare(b.reason);
  });
  return out;
}

// Gom theo tháng, cho câu hỏi "gần đây mình bỏ lỡ những gì". Tháng mới nhất lên đầu.
// Bản ghi chưa điền ngày gom về một nhóm riêng ở cuối chứ không bị vứt đi.
export function groupByMonth(items, dateField) {
  const groups = new Map();
  (items || []).forEach((n) => {
    const key = String((n && n[dateField]) || "").slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(n);
  });
  const out = Array.from(groups.entries()).map(([month, list]) => ({
    month,
    label: month ? `Tháng ${Number(month.slice(5, 7))}/${month.slice(0, 4)}` : "Chưa ghi ngày",
    list: list.slice().sort((a, b) => (b[dateField] || "").localeCompare(a[dateField] || "")),
  }));
  out.sort((a, b) => {
    if (!a.month !== !b.month) return a.month ? -1 : 1;
    return b.month.localeCompare(a.month);
  });
  return out;
}

// Setup nào bạn hay bỏ lỡ nhất, và setup đó thực tế đánh có ăn không? Hai câu hỏi đó nằm ở
// hai trang khác nhau nên chẳng ai ghép lại. Bỏ lỡ nhiều một setup đang lỗ thì không sao;
// bỏ lỡ nhiều đúng setup lời nhất mới là tiền mất thật.
export function missedVsPerformance(missed, skipped, trades, resources) {
  const bucket = new Map();
  const touch = (setup) => {
    const key = setup || "";
    if (!bucket.has(key)) bucket.set(key, { setup: key, miss: 0, skip: 0, rNet: 0, rCount: 0, closed: 0, wins: 0 });
    return bucket.get(key);
  };
  (missed || []).forEach((n) => { touch(n && n.setup).miss += 1; });
  (skipped || []).forEach((n) => { touch(n && n.setup).skip += 1; });
  (trades || []).forEach((t) => {
    if (!t || !t.setup) return;
    const r = computeResult(t);
    if (r.status !== "closed") return;
    const row = touch(t.setup);
    row.closed += 1;
    if (r.outcome === "win") row.wins += 1;
    if (r.rr !== null && Number.isFinite(r.rr)) { row.rNet += r.rr; row.rCount += 1; }
  });
  const rows = Array.from(bucket.values())
    .filter((r) => r.setup && (r.miss + r.skip) > 0)
    .map((r) => ({
      ...r,
      total: r.miss + r.skip,
      winRate: r.closed ? (r.wins / r.closed) * 100 : null,
      rPerTrade: r.rCount ? r.rNet / r.rCount : null,
    }));
  // Đắt nhất trước: bỏ lỡ nhiều × mỗi lệnh ăn được nhiều R. Setup chưa từng đánh (rPerTrade
  // null) thì chưa có bằng chứng gì, xếp sau những setup đã chứng minh là lời.
  rows.sort((a, b) => {
    const ca = (a.rPerTrade || 0) > 0 ? a.total * a.rPerTrade : -1;
    const cb = (b.rPerTrade || 0) > 0 ? b.total * b.rPerTrade : -1;
    return cb - ca || b.total - a.total;
  });
  return rows;
}

export function applyProblemLogFilters(items, filters) {
  return items.filter((n) => {
    if (filters.q) {
      const q = filters.q.toLowerCase();
      const hay = [n.problem, n.cause, n.solution, ...problemRounds(n).flatMap((r) => [r.idea, r.note, r.next])].join("\n").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (filters.status === "resolved" && !n.resolved) return false;
    if (filters.status === "unresolved" && n.resolved) return false;
    if (filters.status && PROBLEM_STAGES.some((st) => st.id === filters.status) && problemStage(n) !== filters.status) return false;
    if (filters.from && (n.date || "") < filters.from) return false;
    if (filters.to && (n.date || "") > filters.to) return false;
    return true;
  });
}

export function applyLessonFilters(items, filters, find = textFinder(filters.q, items.flatMap((n) => [n.title, n.content]))) {
  const k = find && symbolSearchKey(filters.q);
  return items.filter((n) => {
    if (find && !(k && symbolSearchKey(n.symbol).includes(k)) && find(n.content) < 0 && find(n.title) < 0) return false;
    if (filters.category && !(n.categories || []).includes(filters.category)) return false;
    if (filters.level) {
      const lv = lessonLevel(n);
      if (filters.level === "none" ? lv !== 0 : lv !== Number(filters.level)) return false;
    }
    if (filters.from && (n.date || "") < filters.from) return false;
    if (filters.to && (n.date || "") > filters.to) return false;
    return true;
  });
}

// Gom mọi ảnh của một lệnh theo đúng thứ tự diễn biến: vào lệnh → trong lệnh → thoát lệnh.
// Ảnh "trong lệnh" trước đây chỉ nằm trong form, ngoài bảng và ô chi tiết đều không thấy.
export function tradeImageShots(t) {
  const shots = [];
  if (t.entryImage || t.entryLink) shots.push({ key: "entry", label: "Vào lệnh", image: t.entryImage, link: t.entryLink });
  (t.inTradeImages || []).forEach((img, i) => {
    if (img && (img.image || img.link)) shots.push({ key: `in-${i}`, label: `Trong lệnh ${i + 1}`, image: img.image, link: img.link });
  });
  partialExitsOf(t).forEach((row, i) => {
    if (row.image || row.link) shots.push({ key: `part-${i}`, label: `Chốt bớt lần ${i + 1}`, image: row.image, link: row.link });
  });
  if (t.exitImage || t.exitLink) shots.push({ key: "exit", label: "Thoát lệnh", image: t.exitImage, link: t.exitLink });
  (t.mistakeImages || []).forEach((img, i) => {
    if (img && (img.image || img.link)) shots.push({ key: `mis-${i}`, label: `Lỗi ${i + 1}`, image: img.image, link: img.link });
  });
  reviewEntries(t).forEach((e, n) => {
    (e.images || []).forEach((img, i) => {
      if (img && (img.image || img.link)) shots.push({ key: `lr-${e.id}-${i}`, label: `Nhìn lại lần ${n + 1}${e.date ? ` · ${e.date}` : ""}`, image: img.image, link: img.link });
    });
  });
  tradeIssues(t).forEach((x, n) => {
    (x.images || []).forEach((img, i) => {
      if (img && (img.image || img.link)) shots.push({ key: `is-${x.id}-${i}`, label: `Vấn đề ${n + 1}${x.type ? ` · ${x.type}` : ""}`, image: img.image, link: img.link });
    });
  });
  return shots;
}

// ——— Đổi giờ mùa Mỹ: dời các giờ nhắc GÕ TAY theo nến ±1 tiếng ———
// Giờ tự tính theo nến đã tự đổi mùa; còn giờ gõ tay (kiểm tra setup, symbol theo dõi không chọn khung,
// dời SL không bật "theo nến", các mốc nhắc) là giờ VN cố định — sang mùa đông nến đóng muộn 1 tiếng
// thì nhắc sớm hơn nến. `settings.usSeasonHours` ghi mùa mà các giờ gõ tay đang khớp (thiếu = mùa hè).
// Việc định kỳ (tổng kết tuần, điền nốt lệnh…) không dính tới nến nên giữ nguyên.
function shiftHour(h, delta) {
  const m = ((toMinutes(h) + delta * 60) % 1440 + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function toMinutes(h) {
  return Number(String(h).slice(0, 2)) * 60 + Number(String(h).slice(3, 5));
}

// Mục được dời mặc định: chỉ symbol theo dõi — người dùng chọn vậy (VN stock không đổi giờ, kiểm tra setup
// giữ giờ cố định). Lần dời trước đã tick mục nào thì lần sau tick sẵn đúng mục đó (`usSeasonShiftKeys`).
// Nhóm symbol theo dõi chọn khung nến mà đang ở chế độ "chỉ nhắc ở các mốc" thì chính các mốc quyết định
// giờ nhắc — muốn nhóm đó nhắc muộn theo thì phải dời mốc, nên khi ấy tick sẵn cả mục mốc.
export function seasonShiftDefault(key, settings, watches) {
  const saved = settings && settings.usSeasonShiftKeys;
  if (Array.isArray(saved)) return saved.includes(key);
  if (key === "slots") return (watches || []).some((w) => w && w.enabled && watchIsAuto(w));
  return key.startsWith("w:");
}

// `picked(key)` quyết định mục nào thật sự dời; `changes` vẫn liệt kê mọi mục có giờ gõ tay để chọn.
export function seasonShiftPlan(settings, watches, accounts, delta, picked = () => true) {
  const st = settings || {};
  const changes = [];
  const accName = (id, fallback) => ((accounts || []).find((a) => a.id === id) || {}).name || fallback || "?";
  const move = (key, label, obj, on) => {
    const hours = (obj && obj.hours) || [];
    if (!hours.length) return obj;
    const next = hours.map((h) => shiftHour(h, delta));
    // Qua nửa đêm thì giờ đó rơi sang ngày khác — ngày chạy trong tuần không tự dời theo
    const wrapped = hours.some((h, i) => (delta > 0 ? next[i] < h : next[i] > h));
    changes.push({ key, label, from: [...hours].sort(), to: [...new Set(next)].sort(), wrapped, on });
    if (!picked(key)) return obj;
    const patch = { hours: [...new Set(next)].sort() };
    if (Array.isArray(obj.skip) && obj.skip.length) patch.skip = migrateSkipHours(obj.skip, hours, next);
    return { ...obj, ...patch };
  };
  const schedules = (st.schedules || []).map((sc) => (sc && !sc.auto
    ? move(`sl:${sc.accountId}~${sc.timeframe || ""}`, `Dời SL · ${accName(sc.accountId, sc.accountName)}${sc.timeframe ? ` · khung ${sc.timeframe}` : ""}`, sc, !!st.enabled && !!sc.enabled)
    : sc));
  const setupCheckSchedules = (st.setupCheckSchedules || []).map((sc) => (sc
    ? move(`sc:${sc.accountId}`, `Kiểm tra setup · ${accName(sc.accountId, sc.accountName)}`, sc, !!st.setupCheckEnabled && !!sc.enabled)
    : sc));
  const nextWatches = (watches || []).map((w) => (w && !watchIsAuto(w)
    ? move(`w:${w.id}`, `Symbol theo dõi · ${w.label || "Nhóm chưa đặt tên"}`, w, !!st.symbolWatchEnabled && !!w.enabled)
    : w));
  const slots = st.autoSlots && st.autoSlots.enabled ? move("slots", "Mốc nhắc theo nến", st.autoSlots, true) : st.autoSlots;
  return {
    changes,
    settings: { ...st, schedules, setupCheckSchedules, ...(st.autoSlots ? { autoSlots: slots } : {}) },
    watches: nextWatches,
  };
}
