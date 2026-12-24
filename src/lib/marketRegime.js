// Điều kiện thị trường chung: mỗi loại thị trường có một chỉ số làm "nhiệt kế" — S&P 500 cho
// US Stock, VN-Index cho VN Stock. Cùng một setup, vào lệnh lúc chỉ số đang khoẻ thường thắng
// nhiều hơn lúc chỉ số yếu — nhưng phải ghi lại từng lệnh thì mới biết "thường" là bao nhiêu.
// Hàng hoá, forex... không có chỉ số chung thì để tài khoản đó không gắn chỉ số nào.
//
// Mỗi chỉ số có một danh sách TRẠNG THÁI loại trừ nhau ("Trên EMA9, EMA9 trên EMA21, dốc lên",
// "Trên EMA9 nhưng dưới EMA21"...). Mỗi lệnh tick đúng một trạng thái. Không chấm điểm từng
// điều kiện rời: "trên EMA9 dưới EMA21" và "dưới EMA9 trên EMA21" cùng là 2/3 nhưng là hai
// thị trường khác hẳn nhau.
//
// Cấu hình ở resources.marketRegimes = [{ id, name, accountIds, states: [{ id, label, tone, note }] }].
// note: ghi chú tự do (VD khuyến nghị đi vốn), hiện khi rê chuột vào trạng thái trong form lệnh.
// riskMin / riskMax: khung đi vốn (% rủi ro mỗi lệnh) cho trạng thái đó — để trống là không đặt khung,
// riskMax = 0 là "đứng ngoài". Có khung thì form lệnh báo khi đi vốn lệch, trang thống kê so kết quả
// lệnh đi đúng khung với lệnh vượt khung.
// Lệnh ghi ở trade.marketCond = { regimeId, stateId }; regimeId = "none" là "không áp dụng".
// TỪ 24/12/2026 form lệnh chỉ còn hai lựa chọn Trên / Dưới EMA21 (stateId = "ema-above" | "ema-below", xem EMA_STATES):
// luật cổng không cần biết range hay EMA9. Danh sách trạng thái tự đặt vẫn giữ cho lệnh cũ, và mỗi dòng cũ tự
// xếp được vào Trên / Dưới EMA21 (stateSide) nên bảng luật cổng đếm cả lệnh cũ.
// Vĩ mô 2 món ngoài trạng thái (US / VN) ở trade.macroCond — xem MACRO_KINDS bên dưới.
// Trạng thái khoá theo id, không theo chữ: sửa chữ không mất dữ liệu cũ.
import { closedOfUSD, uid } from "./helpers.js";

export const REGIME_NONE = "none";
// So hai bên thì mỗi bên phải đủ mức này mới tô màu và kết luận: ít hơn thì một lệnh thắng lớn là đảo ngược cả kết quả.
export const REGIME_MIN_SAMPLE = 10;
// Một ô / một dòng của bảng thì chỉ cần từng này lệnh là có màu, ít hơn để xám.
export const REGIME_MIN_CELL = 5;

// Ba nhóm cố định (id good / neutral / bad — thống kê gộp theo đây), tên và màu thì người dùng tự đặt,
// lưu ở resources.regimeGroups = { good: { label, color }, ... }, dùng chung cho mọi chỉ số.
// icon khác nhau theo nhóm để không phải dựa hẳn vào màu.
export const REGIME_TONES = [
  { id: "good", label: "Tích cực", color: "#4caf7d", icon: "▲" },
  { id: "neutral", label: "Trung tính", color: "#e0a64e", icon: "●" },
  { id: "bad", label: "Tiêu cực", color: "#e0615a", icon: "▼" },
];
export const GROUP_COLORS = ["#4caf7d", "#2fb5a3", "#5b9cf5", "#a3a9e8", "#c879e0", "#e0a64e", "#d8c94a", "#8d9198", "#ff8a65", "#e0615a"];
const HEX = /^#[0-9a-f]{6}$/i;

export function regimeGroupsOf(resources) {
  const saved = (resources && resources.regimeGroups) || {};
  return REGIME_TONES.map((g) => {
    const x = saved[g.id] || {};
    return { ...g, label: String(x.label || "").trim() || g.label, color: HEX.test(x.color || "") ? x.color : g.color };
  });
}
export const groupOf = (groups, tone) => (groups || REGIME_TONES).find((g) => g.id === tone) || (groups || REGIME_TONES)[1];
export const toneLabel = (id, groups) => groupOf(groups, id).label;

// Biến CSS màu nhóm: --tone cho chữ / viền, --tone-rgb cho nền mờ.
export function toneVars(group) {
  const c = (group && group.color) || "#8d9198";
  const n = parseInt(c.slice(1), 16);
  return { "--tone": c, "--tone-rgb": `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}` };
}

// Tên nhóm của trạng thái ("Tích cực").
export const stateName = (s, groups) => (s ? toneLabel(s.tone || "neutral", groups) : "");

// Id cố định để bộ mặc định (chưa lưu lần nào) vẫn khớp với những lệnh đã ghi theo nó.
const defaultStates = (prefix) => [
  { id: `${prefix}-up`, label: "Trên EMA9 · EMA9 trên EMA21 · dốc lên", tone: "good" },
  { id: `${prefix}-pullback`, label: "Dưới EMA9 · vẫn trên EMA21 (điều chỉnh)", tone: "neutral" },
  { id: `${prefix}-recover`, label: "Trên EMA9 · nhưng dưới EMA21 (hồi phục)", tone: "neutral" },
  { id: `${prefix}-side`, label: "Đi ngang · EMA9 và EMA21 đan xen", tone: "neutral" },
  { id: `${prefix}-down`, label: "Dưới EMA9 · EMA9 dưới EMA21 · dốc xuống", tone: "bad" },
];

// Gắn sẵn tài khoản theo tên: "US Stock" → S&P 500, "VN Stock" → VN-Index.
export function defaultRegimes(accounts) {
  const list = (accounts || []).filter((a) => a && a.id && a.name);
  const match = (re) => list.filter((a) => re.test(a.name)).map((a) => a.id);
  return [
    { id: "sp500", name: "S&P 500", accountIds: match(/\bUS\b|Mỹ/i), states: defaultStates("sp500") },
    { id: "vnindex", name: "VN-Index", accountIds: match(/\bVN\b|Việt/i), states: defaultStates("vnindex") },
  ];
}

export function marketRegimesOf(resources) {
  const saved = resources && resources.marketRegimes;
  const list = Array.isArray(saved) ? saved.filter((r) => r && r.id) : defaultRegimes(resources && resources.accounts);
  // Bản lưu từ phiên bản chấm điểm từng điều kiện chưa có `states` — cấp bộ mặc định.
  return list.map((r) => (Array.isArray(r.states) ? r : { ...r, states: defaultStates(r.id) }));
}

export function emptyState(tone = "neutral") {
  return { id: uid(), label: "", tone, note: "", riskMin: "", riskMax: "" };
}

// Chép toàn bộ trạng thái của chỉ số nguồn sang chỉ số đích (thay hẳn). Trạng thái mặc định giữ đúng
// "đuôi" id ("sp500-up" → "vnindex-up") để lệnh của chỉ số đích đã tick theo bộ mặc định vẫn khớp;
// trạng thái tự thêm thì nhận id mới.
export function cloneStates(source, target) {
  const pre = `${source.id}-`;
  return activeStates(source).map((s) => ({ ...s, id: s.id.startsWith(pre) ? `${target.id}-${s.id.slice(pre.length)}` : uid() }));
}

export function emptyRegime() {
  return { id: uid(), name: "", accountIds: [], states: [emptyState()] };
}

// Trạng thái vừa bấm "Thêm" mà chưa đặt tên thì coi như chưa có.
export function activeStates(regime) {
  return ((regime && regime.states) || []).filter((s) => s && s.id && String(s.label || "").trim());
}

// Tài khoản con chưa gắn riêng thì đi theo nhóm cha: gắn "US Stock" là mọi tài khoản trong
// nhóm đó đều dùng S&P 500. Gắn riêng cho tài khoản con thì cái gần nhất thắng.
export function regimeForAccount(regimes, accountName, accounts) {
  const list = accounts || [];
  let acc = list.find((a) => a && a.name === accountName);
  const seen = new Set();
  while (acc && !seen.has(acc.id)) {
    seen.add(acc.id);
    const hit = regimes.find((r) => (r.accountIds || []).includes(acc.id));
    if (hit) return hit;
    acc = acc.parentId ? list.find((a) => a.id === acc.parentId) : null;
  }
  return null;
}

// Chỉ số mà lệnh này thuộc về: ưu tiên cái đã ghi trên lệnh, không có thì suy từ tài khoản.
export function tradeRegime(t, regimes, accounts) {
  const picked = t && t.marketCond && t.marketCond.regimeId;
  if (picked === REGIME_NONE) return null;
  if (picked) {
    const hit = regimes.find((r) => r.id === picked);
    if (hit) return hit;
  }
  return regimeForAccount(regimes, t && t.account, accounts);
}

// ── HAI LỰA CHỌN: TRÊN / DƯỚI EMA21 (từ 24/12/2026) ───────────────────────────────────────────────────────
// Luật cổng chỉ cần biết chỉ số đang trên hay dưới EMA21 ngày (đã tính đệm 0,5%), nên form lệnh chỉ còn hai nút.
// Hai lựa chọn này có id CỐ ĐỊNH, không nằm trong regime.states — danh sách trạng thái tự đặt (8 dòng cũ) vẫn
// giữ nguyên ở Cài đặt để lệnh cũ đọc được. Mọi nơi đang gọi tradeState() nhận về một trạng thái như thường.
export const EMA_ABOVE = "ema-above";
export const EMA_BELOW = "ema-below";
export const EMA_STATES = [
  { id: EMA_ABOVE, ema: "above", label: "Trên EMA21", tone: "good", note: "", riskMin: 0.6, riskMax: 1.8 },
  { id: EMA_BELOW, ema: "below", label: "Dưới EMA21", tone: "bad", note: "", riskMin: 0, riskMax: 0 },
];
export const isEmaState = (id) => id === EMA_ABOVE || id === EMA_BELOW;

// Trạng thái (kiểu mới hay một trong các dòng cũ) nằm phía nào của EMA21: "above" | "below" | null (không biết).
// Dòng cũ: ưu tiên ô chọn tay ở Cài đặt (state.ema), rồi tới chữ trong tên ("Trên EMA21…", "Dưới EMA21…" — chữ nào
// đứng trước thì theo chữ đó), rồi khung vốn (đứng ngoài = dưới), cuối cùng là nhóm Tích cực / Tiêu cực.
export function stateSide(state) {
  if (!state) return null;
  if (state.ema === "above" || state.ema === "below") return state.ema;
  const label = String(state.label || "").normalize("NFC").toLowerCase();
  const up = label.search(/trên\s*ema\s*21/);
  const down = label.search(/dưới\s*ema\s*21/);
  if (up >= 0 && (down < 0 || up < down)) return "above";
  if (down >= 0) return "below";
  const band = stateRiskBand(state);
  if (band) return band.max === 0 ? "below" : "above";
  if (state.tone === "good") return "above";
  if (state.tone === "bad") return "below";
  return null;
}

// Trạng thái đã tick (chỉ khi lệnh ghi đúng theo chỉ số này và trạng thái đó còn tồn tại).
export function tradeState(t, regime) {
  const mc = t && t.marketCond;
  if (!regime || !mc || mc.regimeId !== regime.id || !mc.stateId) return null;
  if (isEmaState(mc.stateId)) return EMA_STATES.find((s) => s.id === mc.stateId);
  return activeStates(regime).find((s) => s.id === mc.stateId) || null;
}

// Lệnh khác cùng ngày vào, cùng chỉ số, đã tick trạng thái — để bấm một cái là chép sang.
export function sameDayState(trades, t, regime) {
  if (!t || !t.entryDate || !regime) return null;
  const hit = (trades || []).find((x) => x && x.id !== t.id && x.entryDate === t.entryDate && tradeState(x, regime));
  return hit ? { trade: hit, state: tradeState(hit, regime) } : null;
}

const pctOrNull = (v) => {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

// Khung đi vốn của một trạng thái, hoặc null nếu chưa đặt. Nhập ngược (từ > đến) thì đảo lại.
export function stateRiskBand(state) {
  if (!state) return null;
  let min = pctOrNull(state.riskMin);
  let max = pctOrNull(state.riskMax);
  if (min === null && max === null) return null;
  if (min !== null && max !== null && min > max) [min, max] = [max, min];
  return { min, max };
}

const fmtNum = (n) => String(Math.round(n * 100) / 100);
export function riskBandText(band) {
  if (!band) return "";
  if (band.max === 0) return "Đứng ngoài";
  if (band.min !== null && band.max !== null) return band.min === band.max ? `${fmtNum(band.min)}%` : `${fmtNum(band.min)}–${fmtNum(band.max)}%`;
  if (band.max !== null) return `≤ ${fmtNum(band.max)}%`;
  return `≥ ${fmtNum(band.min)}%`;
}

// Lệnh đi vốn so với khung: "in" | "over" | "under" — null khi trạng thái chưa có khung hoặc lệnh
// chưa ghi % rủi ro. Làm tròn 2 chữ số để 1.2000001 không bị tính là vượt 1.2.
export const RISK_FIT = [
  { id: "in", label: "Đúng khung" },
  { id: "over", label: "Vượt khung" },
  { id: "under", label: "Dưới khung" },
];
// ── Vĩ mô 2 món ngoài Ghost ─────────────────────────────────────────────────────────────────
// Trạng thái Ghost (giá chỉ số so với EMA21, range, EMA9) quyết định KHUNG; hai món vĩ mô bên ngoài
// quyết định có được dùng đủ khung không. US: Nhiệt kế tín dụng (HYG/IEF) EMA21 dốc lên + DXY EMA21
// dốc xuống. VN: S&P 500 EMA21 dốc lên + DXY EMA21 dốc xuống. Dốc = EMA21 ngày so với 12 phiên trước.
// Kiểm 2007–2026: Ghost "dốc lên" mà 0 xác nhận ≈ −0,15%/tháng ở cả hai thị trường; VN chỉ 1 xác nhận
// −0,44%, đủ 2 thì +1,66% — nên VN chặt hơn US (xem Sổ tay Vĩ Mô 3 Món, mục "Luật gộp Ghost + Vĩ mô").
// Lệnh ghi ở trade.macroCond = { regimeId, kind, <id món>: true | false }; thiếu một món là "chưa ghi".
export const MACRO_KINDS = {
  us: {
    label: "US",
    items: [
      { id: "credit", label: "Nhiệt kế tín dụng (HYG/IEF)", want: "EMA21 dốc lên" },
      { id: "dxy", label: "DXY", want: "EMA21 dốc xuống" },
    ],
  },
  vn: {
    label: "VN",
    items: [
      { id: "spx", label: "S&P 500 xu hướng", want: "EMA21 dốc lên" },
      { id: "dxy", label: "DXY", want: "EMA21 dốc xuống" },
    ],
  },
};

// Chỉ số này dùng luật vĩ mô nào: đặt tay ở Cài đặt (regime.macro = "us" | "vn" | "off"), không thì đoán.
export function regimeMacro(regime) {
  if (!regime) return null;
  if (regime.macro === "off") return null;
  if (MACRO_KINDS[regime.macro]) return regime.macro;
  const id = String(regime.id || "");
  const name = String(regime.name || "");
  if (id === "sp500" || /S&P|SPX|SP500|Nasdaq|\bUS\b/i.test(name)) return "us";
  if (id === "vnindex" || /VN|Việt/i.test(name)) return "vn";
  return null;
}

// { kind, n, items } khi lệnh đã tick đủ hai món cho đúng chỉ số đang ghi trạng thái; còn lại null.
export function tradeMacro(t) {
  const m = t && t.macroCond;
  const mc = t && t.marketCond;
  if (!m || !mc || m.regimeId !== mc.regimeId || !MACRO_KINDS[m.kind]) return null;
  const items = MACRO_KINDS[m.kind].items;
  if (items.some((x) => typeof m[x.id] !== "boolean")) return null;
  return { kind: m.kind, n: items.filter((x) => m[x.id]).length, items: items.map((x) => ({ ...x, ok: m[x.id] })) };
}

// Bậc khung Ghost: 4 = 1.2–1.8%, 3 = 0.6–1.2%, 2 = 0.6%, 1 = 0.3%, 0 = đứng ngoài.
export const MACRO_LADDER = [
  { min: 0, max: 0 },
  { min: 0.3, max: 0.3 },
  { min: 0.6, max: 0.6 },
  { min: 0.6, max: 1.2 },
  { min: 1.2, max: 1.8 },
];
export function bandLevel(band) {
  if (!band) return null;
  const top = band.max !== null ? band.max : band.min;
  if (!top) return 0;
  if (top >= 1.5) return 4;
  if (top >= 1) return 3;
  if (top >= 0.5) return 2;
  return 1;
}

// BẢNG GỘP CŨ — chỉ còn dùng cho lệnh vào trước GATE_RULE_FROM (xem LUẬT CỔNG bên dưới).
// Bảng gộp (chốt lại 06/12/2026 — đi MỘT con số, không đi khoảng). Mỗi hàng = bậc khung Ghost,
// mỗi mảng = [0 xác nhận, 1 xác nhận, 2 xác nhận]. 0 = đứng ngoài.
// 20/12/2026: BỎ MỐC 0,3% cho cổ phiếu (người dùng chốt) — mọi ô 0,3 thành đứng ngoài, không làm tròn lên 0,6.
// Bậc cổ phiếu còn lại: 0 · 0,6 · 1,2 · 1,8.
//            US 2 · US 1       · US 0       | VN 2 · VN 1       · VN 0
// 1.2–1.8%:  1.8  · 1.2        · đứng ngoài | 1.8  · đứng ngoài · đứng ngoài
// 0.6–1.2%:  1.2  · 0.6        · đứng ngoài | 1.2  · đứng ngoài · đứng ngoài
// 0.6%:      0.6  · đứng ngoài · đứng ngoài | 0.6  · đứng ngoài · đứng ngoài
// 0.3%:      đứng ngoài hẳn (Ghost đã xấu tới mức này thì không vào)
// Kiểm SPX 2007–2026 (phá range ≈ vừa lập đỉnh 20 phiên): hàng đầu 2/2 +0,88%/tháng, 1/2 +0,82% (gần như nhau
// → 1/2 vẫn đi 1.2), 0/2 −0,48% (ô tệ nhất → trước đi 0.3, nay đứng ngoài). VN 2018–2026: hàng đầu 1/2 −0,32%,
// hàng hai 1/2 −0,51% → VN chỉ vào khi 2/2.
const MACRO_PCT = {
  us: { 4: [0, 1.2, 1.8], 3: [0, 0.6, 1.2], 2: [0, 0, 0.6], 1: [0, 0, 0], 0: [0, 0, 0] },
  vn: { 4: [0, 0, 1.8], 3: [0, 0, 1.2], 2: [0, 0, 0.6], 1: [0, 0, 0], 0: [0, 0, 0] },
};
export function macroPct(level, kind, n) {
  const row = MACRO_PCT[kind] && MACRO_PCT[kind][level];
  if (!row || n === null || n === undefined) return null;
  return row[Math.max(0, Math.min(2, n))];
}
// Khung cuối = một con số; không bao giờ vượt mức trên của khung Ghost (khung tự đặt lạ, VD ≤ 1%).
export function macroAdjustBand(band, kind, n) {
  const p = macroPct(bandLevel(band), kind, n);
  if (!band || p === null) return band;
  const v = band.max !== null ? Math.min(p, band.max) : p;
  return { min: v, max: v };
}

// ── LUẬT CỔNG (từ 21/12/2026 — người dùng chốt, thay bảng gộp Ghost × Vĩ mô) ───────────────────────────────
// Thị trường chung chỉ còn trả lời "được trade hay đứng ngoài":
//   cổng MỞ  = trạng thái không phải "đứng ngoài" (chỉ số trên EMA21) VÀ vĩ mô đủ (US ≥ 1/2, VN = 2/2)
//   cổng ĐÓNG = đứng ngoài.
// Cổng mở thì đi theo MỐC TUẦN ở Phân bổ vốn (0,6 → 1,2 → 1,8: tuần lãi lên 1 mốc, tuần lỗ xuống 1 mốc, cả tuần
// không có lệnh thì thử nước lại ở mốc thấp nhất) — range / EMA9 / độ dốc không còn quyết định vốn.
// Kiểm 90 mã Exness 2007–2026: bỏ vĩ mô 0/2 là phần tạo khác biệt, chia mức theo khung Ghost không thêm lãi
// (xem Sổ tay bài học "Đi vốn theo đường cong vốn tuần trước"). Ghost V3 bản 18 dùng đúng luật này.
// Lệnh vào TRƯỚC ngày này vẫn chấm theo bảng gộp cũ, để thống kê "đúng khung / vượt khung" của quá khứ không đổi.
export const GATE_RULE_FROM = "2026-12-21";
export const GATE_BAND = { min: 0.6, max: 1.8 };
export const gateRule = (t) => !t || !t.entryDate || String(t.entryDate) >= GATE_RULE_FROM;
export const macroGate = (kind, n) => (kind === "vn" ? n === 2 : n >= 1);
// Lệnh ghi bằng hai nút Trên / Dưới EMA21 thì luôn chấm theo luật cổng, kể cả lệnh cũ điền bù sau này.
export const gateFor = (t, state) => gateRule(t) || !!(state && isEmaState(state.id));

// Cổng của một lệnh: { side, open, n, why }.
//   side = "above" | "below"; open = true (mở) | false (đóng) | null (trên EMA21 nhưng chưa ghi đủ vĩ mô).
//   why  = "below" (chỉ số dưới EMA21) | "macro" (vĩ mô không đủ) | "nomacro" (chưa ghi) | "".
// Trả null khi lệnh chưa ghi trạng thái, hoặc trạng thái cũ không nói được trên hay dưới.
export function tradeGate(t, regime) {
  const side = stateSide(tradeState(t, regime));
  if (!side) return null;
  const kind = regimeMacro(regime);
  const m = kind ? tradeMacro(t) : null;
  const n = m && m.kind === kind ? m.n : null;
  if (side === "below") return { side, open: false, n, why: "below" };
  if (!kind) return { side, open: true, n: null, why: "" };
  if (n === null) return { side, open: null, n, why: "nomacro" };
  const open = macroGate(kind, n);
  return { side, open, n, why: open ? "" : "macro" };
}

// Mức vốn lệnh đã đi rơi vào mốc nào (0,6 / 1,2 / 1,8): lệch trong 15% vẫn tính là mốc đó (lot làm tròn).
export const GATE_TIERS = [0.6, 1.2, 1.8];
const TIER_SLACK = 0.15;
export function riskTierOf(t) {
  const pct = pctOrNull(t && t.riskPercent);
  if (pct === null || pct === 0) return null;
  const hit = GATE_TIERS.find((x) => Math.abs(pct - x) <= x * TIER_SLACK);
  return hit === undefined ? "other" : hit;
}
// So với mốc của tuần vào lệnh: "in" | "over" | "under" — null khi không biết mốc tuần hoặc lệnh chưa ghi %.
export function weekFit(t, weekPct) {
  const pct = pctOrNull(t && t.riskPercent);
  if (pct === null || !(weekPct > 0)) return null;
  if (pct > weekPct * (1 + TIER_SLACK)) return "over";
  if (pct < weekPct * (1 - TIER_SLACK)) return "under";
  return "in";
}

// Khung vốn cuối của lệnh. Luật cổng: đứng ngoài, hoặc cả dải mốc tuần (0,6–1,8%). Lệnh cũ: một con số theo bảng
// gộp (khung Ghost × số xác nhận vĩ mô) khi đã tick đủ hai món; chưa tick thì là khung Ghost.
export function tradeRiskBand(t, state) {
  const band = stateRiskBand(state);
  const m = tradeMacro(t);
  if (!gateFor(t, state)) return m ? macroAdjustBand(band, m.kind, m.n) : band;
  if (!band) return band;
  if (band.max === 0 || (m && !macroGate(m.kind, m.n))) return { min: 0, max: 0 };
  return { ...GATE_BAND };
}

export function riskFit(t, state) {
  const band = tradeRiskBand(t, state);
  const pct = pctOrNull(t && t.riskPercent);
  if (!band || pct === null) return null;
  const v = Math.round(pct * 100) / 100;
  if (band.max === 0) return v > 0 ? "over" : "in";
  if (band.max !== null && v > band.max) return "over";
  // Khung một con số (VD 1.8%): lệnh làm tròn khối lượng xuống nên hụt chút — thiếu ≤ 10% vẫn tính đúng khung.
  const floor = band.min !== null && band.min === band.max ? band.min * 0.9 : band.min;
  if (floor !== null && v < Math.round(floor * 100) / 100) return "under";
  return "in";
}

function emptyBucket() {
  return { count: 0, wins: 0, losses: 0, rCount: 0, totalR: 0 };
}
function addTo(b, r) {
  b.count += 1;
  if (r.outcome === "win") b.wins += 1;
  if (r.outcome === "loss") b.losses += 1;
  if (r.rr !== null && r.rr !== undefined && Number.isFinite(r.rr)) { b.rCount += 1; b.totalR += r.rr; }
}
function finish(b) {
  return { ...b, winRate: b.count ? (b.wins / b.count) * 100 : null, avgR: b.rCount ? b.totalR / b.rCount : null };
}

// Thống kê lệnh ĐÃ ĐÓNG của một chỉ số: theo từng trạng thái (xếp theo nhóm, giữ thứ tự), theo
// nhóm, nhóm Tích cực so với phần còn lại, và những lệnh chưa tick.
export function regimeStats(trades, regime, resources, opts = {}) {
  const regimes = marketRegimesOf(resources);
  const accounts = (resources && resources.accounts) || [];
  const groups = regimeGroupsOf(resources);
  const rank = (s) => REGIME_TONES.findIndex((g) => g.id === (s.tone || "neutral"));
  const states = activeStates(regime)
    .map((s, i) => ({ id: s.id, label: s.label, tone: s.tone || "neutral", note: s.note || "", order: i, ...emptyBucket() }))
    .sort((a, b) => rank(a) - rank(b) || a.order - b.order);
  const tones = groups.map((x) => ({ id: x.id, label: x.label, ...emptyBucket() }));
  const good = emptyBucket();
  const rest = emptyBucket();
  const missing = emptyBucket();
  const missingTrades = [];
  const fit = RISK_FIT.map((x) => ({ id: x.id, label: x.label, ...emptyBucket() }));
  const fitTrades = { over: [], under: [] };
  let noBand = 0;
  let noRisk = 0;
  // Ô bảng gộp: [bậc khung Ghost][số xác nhận 2/1/0 | 3 = chưa ghi vĩ mô].
  const kind = regimeMacro(regime);
  const macro = MACRO_LADDER.map(() => [0, 1, 2, 3].map(() => emptyBucket()));
  // Phần luật cổng — gộp cả lệnh ghi kiểu mới lẫn lệnh cũ (xếp theo stateSide).
  const side = { above: emptyBucket(), below: emptyBucket() };
  const gate = { open: emptyBucket(), closed: emptyBucket(), unknown: emptyBucket() };
  // Dòng của bảng cổng: trên EMA21 chia theo số món vĩ mô (2 / 1 / 0 / chưa ghi), và dưới EMA21.
  const gateRows = [
    { id: "a2", side: "above", n: 2 }, { id: "a1", side: "above", n: 1 }, { id: "a0", side: "above", n: 0 },
    { id: "an", side: "above", n: null }, { id: "below", side: "below", n: null },
  ].map((x) => ({ ...x, open: x.side === "below" ? false : !kind ? true : x.n === null ? null : macroGate(kind, x.n), ...emptyBucket() }));
  const closedTrades = [];
  const tiers = [...GATE_TIERS, "other", "none"].map((id) => ({ id, ...emptyBucket(), weekIn: 0, weekOver: 0, weekUnder: 0 }));
  let tierUnknownMacro = 0;
  let noSide = 0;
  let oldCount = 0;

  closedOfUSD(trades || [], resources).forEach(({ t, r }) => {
    if (opts.direction && t.direction !== opts.direction) return;
    const reg = tradeRegime(t, regimes, accounts);
    if (!reg || reg.id !== regime.id) return;
    const st = tradeState(t, regime);
    if (!st) { addTo(missing, r); missingTrades.push(t); return; }
    const g = tradeGate(t, regime);
    if (!g) noSide += 1;
    else {
      addTo(side[g.side], r);
      addTo(gate[g.open === true ? "open" : g.open === false ? "closed" : "unknown"], r);
      addTo(gateRows.find((x) => (g.side === "below" ? x.id === "below" : x.side === "above" && (kind ? x.n === g.n : x.id === "a2"))), r);
      if (g.open === false) closedTrades.push({ t, gate: g, state: st });
      // Bảng mốc vốn: lệnh vào khi cổng không đóng (mở, hoặc trên EMA21 mà lệnh cũ chưa ghi vĩ mô).
      else {
        const tier = riskTierOf(t);
        const row = tiers.find((x) => x.id === (tier === null ? "none" : tier));
        addTo(row, r);
        if (g.open === null) tierUnknownMacro += 1;
        const wf = opts.weekPct && gateFor(t, st) && t.entryDate ? weekFit(t, opts.weekPct(t)) : null;
        if (wf === "in") row.weekIn += 1; else if (wf === "over") row.weekOver += 1; else if (wf === "under") row.weekUnder += 1;
      }
    }
    // Từ đây xuống là các bảng cũ (8 trạng thái, Ghost × vĩ mô, kỷ luật khung) — chỉ đếm lệnh ghi kiểu cũ.
    if (isEmaState(st.id)) return;
    oldCount += 1;
    addTo(states.find((s) => s.id === st.id), r);
    const tone = REGIME_TONES.some((x) => x.id === st.tone) ? st.tone : "neutral";
    addTo(tones.find((x) => x.id === tone), r);
    addTo(tone === "good" ? good : rest, r);
    const lv = bandLevel(stateRiskBand(st));
    if (kind && lv !== null) {
      const m = tradeMacro(t);
      addTo(macro[lv][m && m.kind === kind ? 2 - m.n : 3], r);
    }
    const f = riskFit(t, st);
    if (f) {
      addTo(fit.find((x) => x.id === f), r);
      if (fitTrades[f]) fitTrades[f].push({ t, state: st });
    } else if (!stateRiskBand(st)) noBand += 1;
    else noRisk += 1;
  });

  return {
    states: states.map((s) => ({ ...finish(s), id: s.id, label: s.label, tone: s.tone, note: s.note })),
    tones: tones.map((x) => ({ ...finish(x), id: x.id, label: x.label })),
    good: finish(good),
    rest: finish(rest),
    missing: finish(missing),
    missingTrades,
    fit: fit.map((x) => ({ ...finish(x), id: x.id, label: x.label })),
    fitTrades,
    noBand,
    noRisk,
    macroKind: kind,
    macro: macro.map((row) => row.map(finish)),
    side: { above: finish(side.above), below: finish(side.below) },
    gate: { open: finish(gate.open), closed: finish(gate.closed), unknown: finish(gate.unknown) },
    gateRows: gateRows.map((x) => ({ ...finish(x) })),
    closedTrades,
    tiers: tiers.map((x) => ({ ...finish(x) })),
    tierUnknownMacro,
    noSide,
    oldCount,
    recorded: side.above.count + side.below.count + noSide,
  };
}
