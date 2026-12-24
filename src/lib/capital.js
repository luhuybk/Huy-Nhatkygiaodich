// Bảng phân bổ vốn: một quỹ vốn tổng chia ra nhiều mảng (US Stock, VN Stock, FX...). Mỗi mảng
// có vài mức rủi ro — mức thấp cho lúc thị trường bất lợi, mức cao cho lúc thuận lợi — và mỗi
// cuối tuần chọn một mức cho tuần sau. Rủi ro tính theo % vốn của MẢNG, rồi quy ngược về % vốn
// tổng để các mảng so được với nhau trên cùng một thước.
//
// Lưu ở khoá `capitalPlan`. Bot Telegram (sl-reminder) đọc khoá này để nhắc chọn mức tuần sau —
// sửa cách tính sụt vốn ở đây thì sửa luôn bên đó, không thì tin nhắn và app nói hai con số.
import { accountColor, accountFamily, byCloseOrder, computeResult, dateKey, shiftDate, todayStr, uid, weekStart } from "./helpers.js";
import { ASSET_GROUPS, assetGroupOfSymbol, isAssetGroupKey } from "./assetGroups.js";
import { isVnd, sameCurrency } from "../../supabase/functions/_shared/currency.ts";

export const DD_WARN_DEFAULT = 8;
export const DD_CUT_DEFAULT = 12;

// Luật gợi ý theo R (cộng dồn, tính theo ngày đóng lệnh):
//   downW1 / downW2: 1 tuần / 2 tuần ≤ ngưỡng → hạ 1 bậc mỗi điều kiện chạm.
//   holdM: 4 tuần ≤ ngưỡng → về mốc cầm chừng.
//   upW1 + upM: 1 tuần ≥ upW1 VÀ 4 tuần ≥ upM → tăng 1 bậc (mỗi tuần tối đa 1 bậc).
//   minUp: 1 tuần phải có ít nhất chừng này lệnh mới được tăng — 1 lệnh ăn 3R chưa nói lên gì.
// LUẬT THEO TUẦN (rRule.weekly = true, chốt 21/12/2026 cho cổ phiếu): bỏ hết các ngưỡng trên —
//   tuần lãi (R các lệnh đóng trong tuần > 0) → lên 1 mốc · tuần lỗ → xuống 1 mốc ·
//   cả tuần không có lệnh nào (không đóng, không giữ) → về mốc thấp nhất để thử nước lại.
//   Kiểm 90 mã Exness 2007–2026: sau tuần lãi lệnh +0,08R, sau tuần lỗ +0,016R; ngưỡng ±1R / ±2R hay "tối thiểu 2 lệnh"
//   không cho kết quả tốt hơn "cứ lãi lên, cứ lỗ xuống". Sụt vốn chạm ngưỡng giảm hẳn vẫn kéo về cầm chừng.
export const R_RULE_DEFAULT = { downW1: -2, downW2: -3, holdM: -5, upW1: 2, upM: 0, minUp: 2 };
export const R_RULE_FIELDS = ["downW1", "downW2", "holdM", "upW1", "upM", "minUp"];

const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export function emptyCapitalMarket() {
  return {
    id: uid(), name: "", currency: "USD", rate: 1, allocated: 0, deposited: 0,
    tiers: [0.6, 1.2, 1.8], defaultTier: 1.2, accountIds: [],
    // Mốc cầm chừng: mức thấp nhất, dùng khi setup vẫn hợp lệ nhưng đang sụt sâu hoặc thua
    // liên tiếp. Tách riêng khỏi `tiers` để app biết mà gợi ý đúng nó lúc chạm ngưỡng.
    holdTier: null,
    // Tài khoản phụ (crypto, hàng hóa...): vốn ước lượng, trade nhẹ — không tính vào hệ số
    // cấp của quỹ chính và không bị nhắc chọn mức mỗi tuần.
    side: false,
    // Luật gợi ý mức tuần sau theo phong độ R — mỗi mảng một bộ riêng.
    rRule: { ...R_RULE_DEFAULT },
    // Màu nhận diện của mảng (viền trái + chấm cạnh tên) — rỗng là không tô.
    color: "",
    // Chỉ tính những nhóm tài sản này (VD hàng hóa + crypto) — rỗng là mọi lệnh của tài khoản.
    // Hàng hóa đánh chung tài khoản FX cùng khung mà đi vốn nhỏ hơn: một mảng "Hàng hóa" gắn cả
    // ba tài khoản, chỉ nhận nhóm Hàng hóa / Crypto; mảng FX của từng tài khoản tự nhả các lệnh đó.
    assetGroups: [],
    // Bậc vốn tự tăng (null = tắt): vốn tính rủi ro lên một bậc mỗi khi vốn thật vượt +20%, hạ
    // bậc khi thủng mốc dưới. Bật thì "Vốn phân chia" do app tự đặt — xem ladderState.
    ladder: null,
  };
}

// Bảng màu cho mảng — cùng bộ với nhóm tình trạng thị trường để cả app một tông.
export const MARKET_COLORS = ["#5b9cf5", "#2fb5a3", "#4caf7d", "#d8c94a", "#e0a64e", "#ff8a65", "#e0615a", "#c879e0", "#a3a9e8", "#8d9198"];
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const ASSET_GROUP_KEYS = new Set(ASSET_GROUPS.map((g) => g.key));

// Màu của mảng: chọn riêng thì dùng màu đó, không thì lấy màu của tài khoản đầu tiên gắn vào
// mảng (màu đặt ở tab Tài khoản) — để US Stock ở Nhật ký, Báo cáo tuần và Phân bổ vốn cùng một màu
// mà không phải chọn hai nơi. Chưa gắn tài khoản nào thì không tô.
export function marketColor(m, accounts) {
  if (!m) return "";
  if (m.color) return m.color;
  // Mảng chỉ nhận vài nhóm tài sản (Hàng hóa) thường gắn chung tài khoản với mảng FX — lấy màu tài
  // khoản thì hai mảng trùng màu, nên để trống cho người dùng tự chọn.
  if ((m.assetGroups || []).length) return "";
  const acc = (accounts || []).find((a) => a && (m.accountIds || []).includes(a.id));
  return acc ? accountColor(acc.name, accounts) : "";
}

// Style gắn vào thẻ / ô của mảng: CSS đọc biến --mk, không có màu thì không đặt gì.
export function marketColorStyle(m, accounts) {
  const c = marketColor(m, accounts);
  return c ? { "--mk": c } : undefined;
}

// Dời mảng sang trái / phải (dir = -1 / 1) — chỉ đổi chỗ với mảng kề bên CÙNG nhóm (chính / phụ),
// vì hai nhóm hiện ở hai lưới riêng.
export function moveMarket(plan, id, dir) {
  const list = [...plan.markets];
  const i = list.findIndex((m) => m.id === id);
  if (i < 0) return plan;
  let j = i + dir;
  while (j >= 0 && j < list.length && !!list[j].side !== !!list[i].side) j += dir;
  if (j < 0 || j >= list.length) return plan;
  [list[i], list[j]] = [list[j], list[i]];
  return { ...plan, markets: list };
}

// Bảng mẫu dựng đúng theo sheet đang dùng — mở tab lần đầu là thấy ngay con số quen, chỉ còn
// việc gắn tài khoản. Chưa sửa gì thì chưa lưu.
export function defaultCapitalPlan() {
  return {
    totalCapital: 50000,
    startDate: todayStr(),
    ddWarnPct: DD_WARN_DEFAULT,
    ddCutPct: DD_CUT_DEFAULT,
    markets: [
      { ...emptyCapitalMarket(), id: "us-stock", name: "US Stock", allocated: 20000, deposited: 4800, holdTier: 0.6 },
      { ...emptyCapitalMarket(), id: "vn-stock", name: "VN Stock", currency: "VND", rate: 25000, allocated: 20000, deposited: 500000000, holdTier: 0.6 },
      // FX là 3 tài khoản riêng biệt, mỗi tài khoản một mảng — tuần này tài khoản này tệ, tài
      // khoản kia tốt thì đi vốn khác nhau.
      ...[1, 2, 3].map((i) => ({ ...emptyCapitalMarket(), id: `fx-${i}`, name: `FX ${i}`, allocated: 12500, deposited: 1000, tiers: [0.6, 1.2, 1.4, 1.8], holdTier: 0.3 })),
    ],
    picks: {},
  };
}

export function normalizeRRule(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const out = {};
  R_RULE_FIELDS.forEach((k) => { out[k] = num(r[k], R_RULE_DEFAULT[k]); });
  out.minUp = Math.max(0, Math.round(out.minUp));
  out.weekly = !!r.weekly;
  return out;
}

export function sortTiers(list) {
  return [...new Set((list || []).map((x) => num(x, null)).filter((x) => x !== null && x > 0))].sort((a, b) => a - b);
}

export const LADDER_STEP_DEFAULT = 20;
export const LADDER_DOWN_DEFAULT = 5;

export function normalizeLadder(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    on: !!raw.on,
    // Bot Telegram báo khi số dư chạm mốc bậc kế / khi lên / hạ bậc. Mặc định bật.
    alert: raw.alert !== false,
    capital: Math.max(0, num(raw.capital, 0)),
    from: typeof raw.from === "string" ? raw.from : "",
    stepPct: num(raw.stepPct, LADDER_STEP_DEFAULT) > 0 ? num(raw.stepPct, LADDER_STEP_DEFAULT) : LADDER_STEP_DEFAULT,
    downPct: Math.max(0, num(raw.downPct, LADDER_DOWN_DEFAULT)),
    // Nạp thêm (số âm = rút ra): cộng thẳng vào vốn, vào vốn tính rủi ro và vào sàn của bậc.
    deposits: Array.isArray(raw.deposits)
      ? raw.deposits.filter((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(d.date || "") && num(d.amount, 0) !== 0)
        .map((d) => ({ id: d.id || uid(), date: d.date, amount: num(d.amount, 0) })).sort((a, b) => a.date.localeCompare(b.date))
      : [],
    // Két: chỉ giữ `keepR` R (1R = vốn bậc × mức chuẩn) trên sàn, phần dư chuyển về két. 0 = không dùng két.
    keepR: Math.max(0, num(raw.keepR, 0)),
    // Chuyển về két (số âm = lấy từ két về sàn): CHỈ đổi chỗ để tiền — vẫn là vốn của mảng, không đụng
    // tới bậc / vốn tính rủi ro / lộ trình (khác "Rút" ở trên là tiền ra khỏi mảng thật).
    vault: Array.isArray(raw.vault)
      ? raw.vault.filter((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(d.date || "") && num(d.amount, 0) !== 0)
        .map((d) => ({ id: d.id || uid(), date: d.date, amount: num(d.amount, 0) })).sort((a, b) => a.date.localeCompare(b.date))
      : [],
    // Lộ trình tới mục tiêu — chỉ để dự phóng / theo dõi, không đụng tới cách tính bậc.
    plan: normalizeRoadmap(raw.plan, raw),
  };
}

// Lộ trình: mục tiêu (1 lệnh ở mức `pct`% đạt `targetRisk`), kế hoạch nạp (mỗi tháng hoặc mỗi năm
// vào tháng `depMonth`), R/tháng dự tính, hạn muốn đạt (YYYY-MM). `snapshot` = lộ trình đã chốt để so
// tiến độ thật với kế hoạch. Dữ liệu cũ (yearlyDeposit / monthlyR / targetRisk) tự chuyển sang.
export function normalizeRoadmap(raw, legacy = {}) {
  const r = raw && typeof raw === "object" ? raw : {};
  const ym = (v) => (typeof v === "string" && /^\d{4}-\d{2}$/.test(v) ? v : "");
  const snap = r.snapshot && typeof r.snapshot === "object" && /^\d{4}-\d{2}-\d{2}$/.test(r.snapshot.date || "") ? {
    date: r.snapshot.date,
    equity: num(r.snapshot.equity, 0), base: num(r.snapshot.base, 0),
    monthlyR: num(r.snapshot.monthlyR, 0), pct: num(r.snapshot.pct, 0),
    depAmount: Math.max(0, num(r.snapshot.depAmount, 0)), depEvery: r.snapshot.depEvery === "month" ? "month" : "year",
    depMonth: Math.min(12, Math.max(1, Math.round(num(r.snapshot.depMonth, 1)))),
    targetRisk: Math.max(0, num(r.snapshot.targetRisk, 0)), deadline: ym(r.snapshot.deadline),
    reachYm: ym(r.snapshot.reachYm),
  } : null;
  const legacyDep = Math.max(0, num(legacy.yearlyDeposit, 0));
  return {
    // "milestone": chưa có kế hoạch nạp / R — chỉ theo dõi và báo khi chạm mốc. Mặc định là lộ trình đầy đủ.
    mode: r.mode === "milestone" ? "milestone" : "plan",
    targetRisk: Math.max(0, num(r.targetRisk, num(legacy.targetRisk, 0))),
    pct: Math.max(0, num(r.pct, 0)),
    monthlyR: num(r.monthlyR, num(legacy.monthlyR, 0)),
    depAmount: Math.max(0, num(r.depAmount, legacyDep)),
    depEvery: r.depEvery === "month" ? "month" : "year",
    depMonth: Math.min(12, Math.max(1, Math.round(num(r.depMonth, 1)))),
    deadline: ym(r.deadline),
    snapshot: snap,
  };
}

// Mức rủi ro "chuẩn" của mảng bật bậc: mức chọn ở Lộ trình, không có thì mức mặc định, rồi mức giữa.
// 1R chuẩn = vốn tính rủi ro của bậc lúc đó × mức này — lệnh đi nhỏ hơn (VD 0,6%) chỉ được phần tương ứng.
export function ladderStdPct(m) {
  const rp = (m && m.ladder && m.ladder.plan) || {};
  const tiers = ((m && m.tiers) || []).filter((x) => x > 0);
  return num(rp.pct, 0) || num(m && m.defaultTier, 0) || tiers[Math.floor((tiers.length - 1) / 2)] || 1;
}

export const ladderOn = (m) => !!(m && m.ladder && m.ladder.on && m.ladder.capital > 0 && m.ladder.from);

export function normalizeCapitalPlan(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.markets)) return null;
  return {
    totalCapital: num(raw.totalCapital, 0),
    startDate: typeof raw.startDate === "string" ? raw.startDate : "",
    ddWarnPct: num(raw.ddWarnPct, DD_WARN_DEFAULT),
    ddCutPct: num(raw.ddCutPct, DD_CUT_DEFAULT),
    markets: raw.markets.filter((m) => m && m.id).map((m) => ({
      ...emptyCapitalMarket(),
      ...m,
      rate: m.currency === "USD" ? 1 : num(m.rate, 1) || 1,
      allocated: num(m.allocated, 0),
      // Chỉ còn ở dữ liệu cũ (FX 37.500 "× 3 tài khoản"); splitMultiAccountMarkets tách nó ra.
      accountCount: Math.max(1, Math.round(num(m.accountCount, 1))),
      deposited: num(m.deposited, 0),
      tiers: sortTiers(m.tiers),
      accountIds: Array.isArray(m.accountIds) ? m.accountIds : [],
      holdTier: num(m.holdTier, 0) > 0 ? num(m.holdTier, 0) : null,
      side: !!m.side,
      rRule: normalizeRRule(m.rRule),
      color: HEX_COLOR.test(m.color || "") ? m.color : "",
      assetGroups: Array.isArray(m.assetGroups) ? m.assetGroups.filter((g) => ASSET_GROUP_KEYS.has(g)) : [],
      ladder: normalizeLadder(m.ladder),
    })),
    picks: raw.picks && typeof raw.picks === "object" && !Array.isArray(raw.picks) ? raw.picks : {},
  };
}

// Hệ số cấp = tổng vốn đã chia / vốn tổng. Lớn hơn 1 là đang chia vượt vốn thật — có chủ ý,
// vì không phải lúc nào mọi mảng cũng chịu rủi ro cùng lúc.
export function capitalScale(plan) {
  const sum = (list) => list.reduce((s, m) => s + num(m.allocated, 0), 0);
  const markets = plan.markets || [];
  const allocated = sum(markets.filter((m) => !m.side));
  return { allocated, side: sum(markets.filter((m) => m.side)), factor: plan.totalCapital ? allocated / plan.totalCapital : null };
}

// Mọi mức chọn được của một mảng, mốc cầm chừng đứng đầu. Cầm chừng trùng một mức thường thì
// chỉ giữ một, gắn nhãn cầm chừng — không hiện hai nút cùng một con số.
export function marketTierList(m) {
  const hold = num(m.holdTier, 0) > 0 ? num(m.holdTier, 0) : null;
  const list = (m.tiers || []).map((pct) => ({ pct, hold: pct === hold }));
  if (hold !== null && !list.some((x) => x.hold)) list.unshift({ pct: hold, hold: true });
  return list.sort((a, b) => a.pct - b.pct);
}

// Chạm ngưỡng "giảm risk hẳn" thì gợi ý về mốc cầm chừng; chưa đặt mốc đó thì về mức thấp nhất.
export function safestTier(m) {
  const list = marketTierList(m);
  return list.length ? list[0].pct : null;
}

// Vốn tính rủi ro của mảng, theo tiền của mảng. (Chia cho accountCount chỉ để dữ liệu cũ chưa kịp
// tách vẫn ra đúng số; sau khi tách thì luôn là 1.)
export function marketUnitBase(m) {
  return (num(m.allocated, 0) * (m.currency === "USD" ? 1 : num(m.rate, 1))) / Math.max(1, num(m.accountCount, 1));
}

export function roundMoney(v, currency) {
  if (!Number.isFinite(v)) return 0;
  return isVnd(currency) ? Math.round(v) : Math.round(v * 100) / 100;
}

export function tierMoney(m, pct) {
  return roundMoney((marketUnitBase(m) * num(pct, 0)) / 100, m.currency);
}

// Một lệnh ở mức này chiếm bao nhiêu % vốn tổng — cột "Quy ra trên vốn tổng" trong sheet.
export function tierShareOfTotal(plan, m, pct) {
  if (!plan.totalCapital) return null;
  return (num(pct, 0) * (num(m.allocated, 0) / Math.max(1, num(m.accountCount, 1)))) / plan.totalCapital;
}

export function thisWeekKey(dateStr) { return weekStart(dateStr || todayStr()); }
export function nextWeekKey(dateStr) { return shiftDate(thisWeekKey(dateStr), 7); }

// Mức đang áp cho một tuần: lần chọn gần nhất tính tới tuần đó. Tuần mới mà chưa chọn thì giữ
// mức tuần trước — quên chọn không có nghĩa là muốn quay về mặc định.
export function pickedTier(plan, marketId, week) {
  const m = (plan.markets || []).find((x) => x.id === marketId);
  const keys = Object.keys(plan.picks || {}).filter((k) => k <= week).sort();
  for (let i = keys.length - 1; i >= 0; i--) {
    const v = (plan.picks[keys[i]] || {})[marketId];
    if (has(v)) return { pct: num(v, 0), from: keys[i], explicit: keys[i] === week };
  }
  const tiers = m ? m.tiers : [];
  const fallback = m && tiers.includes(num(m.defaultTier, NaN)) ? num(m.defaultTier, 0) : tiers[Math.floor((tiers.length - 1) / 2)];
  return { pct: fallback === undefined ? null : fallback, from: "", explicit: false };
}

const has = (v) => v !== undefined && v !== null && v !== "";

export function setPick(plan, week, marketId, pct) {
  const cur = { ...((plan.picks || {})[week] || {}) };
  if (pct === null || pct === undefined) delete cur[marketId];
  else cur[marketId] = pct;
  const picks = { ...(plan.picks || {}) };
  if (Object.keys(cur).length) picks[week] = cur;
  else delete picks[week];
  return { ...plan, picks };
}

// Cuối tuần (T7, CN) mà còn mảng chưa chọn mức cho tuần sau.
export function marketsMissingNextPick(plan, dateStr) {
  const next = nextWeekKey(dateStr);
  return (plan.markets || []).filter((m) => !m.side && !pickedTier(plan, m.id, next).explicit);
}

export function isWeekend(dateStr) {
  const d = new Date((dateStr || todayStr()) + "T00:00:00").getDay();
  return d === 0 || d === 6;
}

function isGroup(accounts, a) {
  return (accounts || []).some((x) => x.parentId === a.id);
}

// Tài khoản gắn với mảng, kể cả tài khoản con khi gắn cả một nhóm.
export function marketAccountNames(m, accounts) {
  const out = new Set();
  (m.accountIds || []).forEach((id) => {
    const a = (accounts || []).find((x) => x.id === id);
    if (a) accountFamily(accounts, a.name).forEach((n) => out.add(n));
  });
  return out;
}

// Tài khoản lá của một mảng dữ liệu cũ kiểu "FX × 3 tài khoản" — dùng khi tách mảng đó ra.
export function marketUnits(m, accounts) {
  if (!m || num(m.accountCount, 1) <= 1) return [];
  const names = marketAccountNames(m, accounts);
  const leaves = (accounts || []).filter((a) => a && names.has(a.name) && !isGroup(accounts, a));
  return leaves.length >= 2 ? leaves : [];
}

// Tên ngắn của tài khoản con, bỏ phần chung của cả nhóm: "Forex - H3", "Forex - H8",
// "Forex - D" → "H3", "H8", "D". Chỉ cắt tới dấu phân cách (cách, -, _, ·, :, /, |, .) để không
// cắt đôi một chữ — "H3" với "H8" chung chữ "H" nhưng không được thành "3" với "8".
export function unitLabel(m, account, siblings) {
  const name = (account && account.name) || "";
  const names = (siblings || []).map((a) => (a && a.name) || "").filter(Boolean);
  if (names.length >= 2 && names.includes(name)) {
    let common = names[0];
    names.forEach((n) => { while (common && !n.startsWith(common)) common = common.slice(0, -1); });
    const hit = /^(.*[\s\-_·:/|.])/.exec(common);
    const cut = hit ? hit[1].length : 0;
    if (cut && names.every((n) => n.slice(cut).trim())) return name.slice(cut).trim();
  }
  const prefix = `${(m && m.name) || ""} `.toLowerCase();
  return prefix.trim() && name.toLowerCase().startsWith(prefix) && name.length > prefix.length ? name.slice(prefix.length) : name;
}

// Dữ liệu cũ: một mảng "FX 37.500 × 3 tài khoản" dùng chung mức và bắt chọn mức theo tài khoản
// con. Giờ mỗi tài khoản là một mảng riêng biệt, nên tách nó thành 3 mảng 12.500, mỗi mảng gắn
// đúng một tài khoản. Mức đã chọn riêng cho tài khoản con (khoá "fx/<id>") theo sang mảng mới;
// tuần nào chỉ có mức chung thì mảng mới nhận mức chung đó. Tiền đã nạp chia đều.
// Chưa gắn đủ tài khoản con thì vẫn tách theo số tài khoản, đặt tên 1, 2, 3 và để trống tài khoản.
export function splitMultiAccountMarkets(plan, accounts) {
  if (!plan || !(plan.markets || []).some((m) => num(m.accountCount, 1) > 1)) return { plan, changed: false };
  const picks = {};
  Object.entries(plan.picks || {}).forEach(([k, row]) => { picks[k] = { ...(row || {}) }; });
  const markets = [];
  plan.markets.forEach((m) => {
    const n = Math.max(1, Math.round(num(m.accountCount, 1)));
    if (n <= 1) { markets.push(m); return; }
    const units = marketUnits(m, accounts);
    const parts = units.length
      ? units.map((a) => ({ acc: a, label: unitLabel(m, a, units) }))
      : Array.from({ length: n }, (_, i) => ({ acc: null, label: String(i + 1) }));
    const taken = new Set(plan.markets.map((x) => x.id));
    parts.forEach(({ acc, label }, i) => {
      let id = `${m.id}-${acc ? acc.id : i + 1}`;
      while (taken.has(id)) id += "x";
      taken.add(id);
      markets.push({
        ...m, id, name: `${m.name} ${label}`.trim(), accountCount: 1,
        allocated: num(m.allocated, 0) / n,
        deposited: roundMoney(num(m.deposited, 0) / parts.length, m.currency),
        accountIds: acc ? [acc.id] : [],
      });
      Object.values(picks).forEach((row) => {
        const own = acc ? row[`${m.id}/${acc.id}`] : undefined;
        const v = has(own) ? own : row[m.id];
        if (has(v)) row[id] = v;
      });
    });
    Object.values(picks).forEach((row) => {
      delete row[m.id];
      Object.keys(row).forEach((k) => { if (k.startsWith(`${m.id}/`)) delete row[k]; });
    });
  });
  Object.keys(picks).forEach((k) => { if (!Object.keys(picks[k]).length) delete picks[k]; });
  return { plan: { ...plan, markets, picks }, changed: true };
}

// Mảng của một lệnh: trong các mảng gắn tài khoản của lệnh, mảng ghi đúng nhóm tài sản của lệnh
// được ưu tiên; không có thì tới mảng không giới hạn nhóm. Lệnh XAU ở "Trading - Ngắn" vào mảng
// Hàng hóa, lệnh EUR/USD cùng tài khoản vào mảng FX Ngắn.
export function marketResolver(plan, accounts) {
  const markets = ((plan && plan.markets) || []).map((m) => ({ m, names: marketAccountNames(m, accounts), groups: m.assetGroups || [] }));
  const currency = new Map((accounts || []).filter((a) => a && a.name).map((a) => [a.name, a.currency]));
  // `group`: loại tài sản chọn tay ở lệnh — có thì dùng luôn, không đoán theo mã.
  return (accountName, symbol, group = "") => {
    if (!accountName) return null;
    const cands = markets.filter((x) => x.names.has(accountName));
    if (!cands.length) return null;
    if (cands.some((x) => x.groups.length)) {
      const g = isAssetGroupKey(group) ? group : assetGroupOfSymbol(symbol, currency.get(accountName));
      const hit = cands.find((x) => x.groups.includes(g));
      if (hit) return hit.m;
    }
    const open = cands.find((x) => !x.groups.length);
    return open ? open.m : null;
  };
}

export function marketForAccount(plan, accountName, accounts, symbol = "", group = "") {
  if (!plan || !accountName) return null;
  return marketResolver(plan, accounts)(accountName, symbol, group);
}

// Nhóm tài sản đã có mảng riêng trên cùng tài khoản với `m` — tách thêm lần nữa thì hai mảng giành
// nhau một lệnh, nên nút Tách không cho chọn lại. Trả về { nhóm: tên mảng đang giữ }.
export function claimedAssetGroups(plan, m, accounts) {
  const mine = marketAccountNames(m, accounts);
  const out = {};
  ((plan && plan.markets) || []).forEach((x) => {
    if (x.id === m.id || !(x.assetGroups || []).length) return;
    if (![...marketAccountNames(x, accounts)].some((n) => mine.has(n))) return;
    x.assetGroups.forEach((g) => { if (!out[g]) out[g] = x.name; });
  });
  return out;
}

// Gom mảng theo tài khoản: mảng chỉ nhận vài nhóm (Hàng hóa + Crypto) mà mọi tài khoản của nó đều
// thuộc một mảng chung (không chọn nhóm) là "mảng con" của mảng chung đó — hai mảng chia nhau đúng một
// tài khoản sàn. Mảng Hàng hóa gắn cả ba tài khoản thì không thuộc mảng nào, đứng riêng.
export function marketFamilies(plan, accounts) {
  const markets = (plan && plan.markets) || [];
  const open = markets.filter((m) => !(m.assetGroups || []).length && (m.accountIds || []).length);
  const parentOf = new Map();
  markets.forEach((m) => {
    if (!(m.assetGroups || []).length || !(m.accountIds || []).length) return;
    const p = open.find((o) => m.accountIds.every((id) => o.accountIds.includes(id)));
    if (p) parentOf.set(m.id, p.id);
  });
  const families = open
    .map((p) => ({ parent: p, children: markets.filter((m) => parentOf.get(m.id) === p.id) }))
    .filter((f) => f.children.length)
    .map((f) => ({ ...f, accounts: (accounts || []).filter((a) => f.parent.accountIds.includes(a.id)) }));
  const inFamily = new Set(families.flatMap((f) => [f.parent.id, ...f.children.map((c) => c.id)]));
  return { families, loose: markets.filter((m) => !inFamily.has(m.id)), parentOf };
}

// Thứ tự hiện ở bảng tóm tắt / phong độ R: mảng chính trước, tài khoản phụ sau, mảng con đứng ngay
// sau mảng chung của nó (dù mảng con để ở tài khoản phụ).
export function marketDisplayOrder(plan, accounts) {
  const markets = (plan && plan.markets) || [];
  const { parentOf } = marketFamilies(plan, accounts);
  const tops = [...markets.filter((m) => !m.side && !parentOf.has(m.id)), ...markets.filter((m) => m.side && !parentOf.has(m.id))];
  return tops.flatMap((m) => [m, ...markets.filter((c) => parentOf.get(c.id) === m.id)])
    .map((m) => ({ m, parentId: parentOf.get(m.id) || "" }));
}

// Tách vài nhóm tài sản của mảng `sourceId` ra một mảng mới cùng tài khoản (VD "Trading - H4 ·
// Hàng hóa") để đi vốn riêng. Mảng gốc giữ nguyên — nó không chọn nhóm nên tự nhả các lệnh thuộc
// nhóm vừa tách. Vốn mặc định 10% mảng gốc, mức risk nhỏ; người dùng sửa ngay sau khi tạo.
export function splitMarketByAssets(plan, sourceId, groups, side, accounts) {
  const src = (plan.markets || []).find((x) => x.id === sourceId);
  if (!src || !(groups || []).length) return { plan, id: null };
  const linked = (accounts || []).filter((a) => (src.accountIds || []).includes(a.id));
  const base = linked.length === 1 ? linked[0].name : src.name;
  const labels = ASSET_GROUPS.filter((g) => groups.includes(g.key)).map((g) => g.label).join(" + ");
  const m = {
    ...emptyCapitalMarket(),
    name: `${base} · ${labels}`,
    currency: src.currency, rate: src.rate,
    allocated: Math.round((num(src.allocated, 0) * 0.1) / 100) * 100 || 1000,
    tiers: [0.5, 1], defaultTier: 0.5,
    accountIds: [...(src.accountIds || [])],
    assetGroups: [...groups], side: !!side,
    rRule: { ...normalizeRRule(src.rRule) },
  };
  const markets = [...plan.markets];
  markets.splice(markets.findIndex((x) => x.id === sourceId) + 1, 0, m);
  return { plan: { ...plan, markets }, id: m.id };
}

// Lệnh thuộc mảng `m`. Không có `plan` (lời gọi cũ) thì chỉ xét tài khoản như trước.
function marketTradeFilter(plan, m, accounts) {
  if (!plan) {
    const names = marketAccountNames(m, accounts);
    return (t) => names.has(t.account);
  }
  const resolve = marketResolver(plan, accounts);
  return (t) => { const hit = resolve(t.account, t.symbol, t.assetGroup); return !!hit && hit.id === m.id; };
}

// Lãi/lỗ quy về tiền của mảng. Tài khoản cùng loại tiền thì giữ nguyên; khác thì qua USD theo
// tỷ giá ở tab Tài khoản rồi nhân tỷ giá cố định của mảng.
function toMarketCurrency(amount, accCurrency, m, fxRates) {
  const cur = accCurrency || "USD";
  if (sameCurrency(cur, m.currency)) return amount;
  const r = cur === "USD" ? 1 : num(fxRates && fxRates[cur], 0);
  const usd = r > 0 ? amount / r : amount;
  return usd * (m.currency === "USD" ? 1 : num(m.rate, 1));
}

// Lệnh hoà không làm đứt chuỗi, cùng luật với trang Chuỗi thắng / thua (bot có bản chép: streakOf).
function lossStreakOf(closed) {
  let n = 0;
  for (let i = closed.length - 1; i >= 0 && closed[i].r.profit <= 0; i--) if (closed[i].r.profit < 0) n++;
  return n;
}

function curveDrawdown(events, base) {
  let equity = base;
  let peak = base;
  events.forEach((p) => { equity += p; if (equity > peak) peak = equity; });
  return { peak, current: equity, pct: peak > 0 ? Math.max(0, ((peak - equity) / peak) * 100) : 0 };
}

// Ngưỡng 0 / trống (ô bị xoá trắng) không phải là "sụt 0% thì cắt" — coi như chưa đặt, dùng mặc định như bot.
const posOr = (v, fallback) => { const n = num(v, fallback); return n > 0 ? n : fallback; };
export function drawdownLevel(plan, pct) {
  if (pct >= posOr(plan.ddCutPct, DD_CUT_DEFAULT)) return "cut";
  if (pct >= posOr(plan.ddWarnPct, DD_WARN_DEFAULT)) return "warn";
  return "ok";
}

// Lệnh đã đóng của mảng từ ngày `from`, lãi/lỗ quy về tiền của mảng, cũ trước mới sau.
function marketClosedPnl(plan, m, trades, resources, from) {
  const accounts = (resources && resources.accounts) || [];
  const fxRates = (resources && resources.fxRates) || {};
  const owns = marketTradeFilter(plan, m, accounts);
  const currencyOf = (name) => { const a = accounts.find((x) => x.name === name); return a ? a.currency : "USD"; };
  return (trades || [])
    .filter((t) => t && owns(t) && (!from || (dateKey(t) || "") >= from))
    .map((t) => ({ t, r: computeResult(t) }))
    .filter((x) => x.r.status === "closed" && x.r.profit !== null)
    .sort((a, b) => byCloseOrder(a.t, b.t))
    .map((x) => ({ ...x, date: dateKey(x.t) || "", pnl: toMarketCurrency(x.r.profit, currencyOf(x.t.account), m, fxRates) }));
}

// Sụt vốn từ đỉnh, tính trên VỐN PHÂN CHIA (không phải tiền đã nạp) cộng lãi/lỗ các lệnh đã đóng
// kể từ ngày bắt đầu. Gắn nhiều tài khoản vào một mảng (VD hai sàn chứng khoán) thì chúng dùng
// chung vốn nên chung một đường. Mảng bật bậc vốn thì "vốn phân chia" đã được nâng theo lãi, cộng
// lãi thêm lần nữa là đếm hai lần — nên tính trên vốn gốc của bậc + tiền nạp + lãi/lỗ từ ngày của bậc.
export function marketDrawdown(plan, m, trades, resources) {
  const accounts = (resources && resources.accounts) || [];
  const names = marketAccountNames(m, accounts);
  const lad = ladderOn(m) ? m.ladder : null;
  const rate = m.currency === "USD" ? 1 : num(m.rate, 1);
  const closed = marketClosedPnl(plan, m, trades, resources, lad ? lad.from : plan.startDate || "");
  const base = lad ? lad.capital * rate : marketUnitBase(m);
  const events = lad
    ? [...lad.deposits.filter((d) => d.date >= lad.from && d.date <= todayStr()).map((d) => ({ date: d.date, k: 0, v: d.amount * rate })), ...closed.map((x) => ({ date: x.date, k: 1, v: x.pnl }))]
      .sort((a, b) => a.date.localeCompare(b.date) || a.k - b.k).map((e) => e.v)
    : closed.map((x) => x.pnl);
  const c = curveDrawdown(events, base);
  return {
    pct: c.pct, level: drawdownLevel(plan, c.pct), current: c.current, peak: c.peak,
    tradeCount: closed.length, linked: names.size > 0,
    // Chuỗi thua đang chạy — lý do thứ hai để về mốc cầm chừng, bên cạnh sụt vốn.
    lossStreak: lossStreakOf(closed),
  };
}

// ——— Bậc vốn tự tăng ———
// Vốn tính rủi ro = mốc gần nhất đã vượt, không phải số dư từng ngày: tiền rủi ro chỉ đổi khi
// chạm mốc. Đi lại đường vốn từ ngày của bậc (mọi thứ tính bằng USD):
//   • Lên bậc: chỉ xét lúc CHỐT TUẦN — vốn cuối tuần ≥ vốn tính rủi ro × (1 + bước) thì từ THỨ 7
//     vốn tính rủi ro nhân thêm một bước (lãi đột biến thì lên nhiều bậc một lúc). Trước 20/12/2026 xét
//     lúc 0h thứ 2 — người dùng đổi sang thứ 7 vì sáng thứ 2 đã vào lệnh, cần số mới từ cuối tuần.
//   • Hạ bậc: xét NGAY sau mỗi lệnh — vốn thủng mốc của bậc dưới thêm `downPct`% thì về bậc dưới.
//     Không hạ dưới vốn gốc: lỗ sâu hơn đã có mức cầm chừng / luật sụt vốn lo.
//   • Nạp thêm: CHỈ cộng vào vốn thật. Vốn tính rủi ro vẫn nằm trên các mốc cố định vốn gốc × 1,2ⁿ —
//     tiền rủi ro chỉ đổi khi đổi bậc. Nạp làm vốn vượt mốc thì lên bậc NGAY, không chờ chốt tuần:
//     chờ tuần là để lãi một lệnh ăn đậm không kéo rủi ro lên, còn tiền nạp là tiền chắc chắn.
//     Rút ra làm thủng mốc thì hạ bậc ngay như lỗ.
// Không lưu trạng thái: cùng dữ liệu lệnh thì luôn ra cùng một bậc, máy nào mở cũng như nhau.
// Mốc chốt tuần của bậc vốn: THỨ 7 gần nhất (≤ ngày đó). Lãi tới hết thứ 6 được xét lên bậc từ thứ 7.
export function ladderCloseDay(date) {
  const sat = shiftDate(weekStart(date), 5);
  return date >= sat ? sat : shiftDate(sat, -7);
}

export function ladderState(plan, m, trades, resources, today = todayStr()) {
  if (!ladderOn(m)) return null;
  const lad = m.ladder;
  const rate = m.currency === "USD" ? 1 : num(m.rate, 1) || 1;
  const up = 1 + lad.stepPct / 100;
  const cut = 1 - lad.downPct / 100;
  // Lần nạp ghi trước cho ngày sau này thì chưa tính.
  const closed = marketClosedPnl(plan, m, trades, resources, lad.from).filter((x) => x.date <= today);
  const events = [
    ...lad.deposits.filter((d) => d.date >= lad.from && d.date <= today).map((d) => ({ date: d.date, k: 0, v: d.amount, id: d.id })),
    ...closed.map((x) => ({ date: x.date, k: 1, v: x.pnl / rate, raw: x.r.rr !== null && Number.isFinite(x.r.rr) ? x.r.rr : null })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.k - b.k);
  let equity = lad.capital;
  let base = lad.capital;
  const floor = lad.capital;
  let peakBase = base;
  const history = [];
  const upCheck = (date) => {
    while (equity >= base * up - 0.005) {
      const to = Math.round(base * up * 100) / 100;
      history.push({ date, kind: "up", from: base, to, equity });
      base = to;
    }
    peakBase = Math.max(peakBase, base);
  };
  const downCheck = (date) => {
    while (base > floor + 0.005 && equity < (base / up) * cut) {
      const to = Math.max(floor, Math.round((base / up) * 100) / 100);
      history.push({ date, kind: "down", from: base, to, equity });
      base = to;
    }
  };
  const stdPct = ladderStdPct(m);
  // R chuẩn của từng lệnh = lãi/lỗ ÷ (vốn tính rủi ro của bậc LÚC ĐÓ × mức chuẩn). Lệnh đi 0,6% thắng
  // 3R (R của lệnh) chỉ là 1,5R chuẩn khi mức chuẩn 1,2% — đúng phần nó góp vào vốn và vào mốc bậc.
  const stdR = [];
  let week = ladderCloseDay(lad.from);
  events.forEach((e) => {
    const wk = ladderCloseDay(e.date);
    // Chốt ở thứ 7 ĐẦU TIÊN sau lệnh làm vốn vượt mốc (vốn không đổi giữa hai sự kiện) — ghi theo thứ 7 của sự kiện
    // kế tiếp thì ngày lên bậc trôi dần mỗi tuần không có lệnh đóng: gợi ý chuyển két hiện lại, bot báo lại.
    if (wk > week) { upCheck(shiftDate(week, 7)); week = wk; }
    if (e.k === 0) {
      history.push({ date: e.date, kind: "deposit", from: base, to: base, equity: equity + e.v, amount: e.v, depositId: e.id });
      equity += e.v;
      if (e.v > 0) upCheck(e.date); else downCheck(e.date);
    } else {
      const unit = (base * stdPct) / 100;
      stdR.push({ date: e.date, r: unit > 0 ? e.v / unit : 0, raw: e.raw });
      equity += e.v;
      downCheck(e.date);
    }
  });
  const thisWeek = ladderCloseDay(today);
  if (thisWeek > week) upCheck(shiftDate(week, 7));
  const next = Math.round(base * up * 100) / 100;
  const downAt = base > floor + 0.005 ? (base / up) * cut : null;
  // Mọi số R của bậc / lộ trình đều là R CHUẨN (xem trên) — lộ trình giả định mỗi R = vốn bậc × mức
  // chuẩn, nên đếm R của lệnh (đi 0,6% vẫn ghi 3R) sẽ thổi phồng tiến độ. Lệnh chưa ghi rủi ro vẫn tính được.
  const days = (new Date(`${today}T00:00:00`) - new Date(`${lad.from}T00:00:00`)) / 86400000;
  const sumStd = stdR.reduce((t, x) => t + x.r, 0);
  // R theo từng tuần (ngày đóng): r = R chuẩn, raw = cộng R của lệnh (lệnh có ghi rủi ro), small = số lệnh đi nhỏ hơn 1R chuẩn.
  const weekR = {};
  stdR.forEach((x) => {
    const k = weekStart(x.date);
    const w = weekR[k] || (weekR[k] = { r: 0, n: 0, raw: 0, small: 0 });
    w.r += x.r; w.n += 1;
    if (x.raw !== null) { w.raw += x.raw; if (Math.abs(x.raw) > 0.05 && Math.abs(x.r) < Math.abs(x.raw) * 0.85) w.small += 1; }
  });
  // Két: tiền trên sàn = vốn − tiền đã chuyển về két. Mức giữ trên sàn = keepR × 1R chuẩn của bậc hiện tại;
  // két ban đầu ghi vào ngày bắt đầu bậc. Thiếu thì không nhắc nạp (FX đòn bẩy lớn).
  const vaultList = (lad.vault || []).filter((d) => d.date <= today);
  const vault = vaultList.reduce((t, d) => t + d.amount, 0);
  const unitR = (base * stdPct) / 100;
  const keep = lad.keepR > 0 ? lad.keepR * unitR : 0;
  const onBroker = equity - vault;
  const excess = keep > 0 ? onBroker - keep : 0;
  // CHỈ gợi ý rút về két khi vừa LÊN BẬC (lần lên bậc sau lần ghi két gần nhất): dư = trên sàn − mức giữ theo
  // bậc mới. Vốn đã chạm mốc mà tuần chưa chốt thì báo trước số sẽ rút theo bậc kế (nextToVault).
  const lastUp = [...history].reverse().find((h) => h.kind === "up") || null;
  const lastVault = vaultList.length ? vaultList[vaultList.length - 1].date : "";
  const upPending = !!(lastUp && lastUp.date > lastVault);
  const toVault = keep > 0 && upPending && excess >= 100 ? Math.floor(excess / 100) * 100 : 0;
  const nextKeep = lad.keepR > 0 ? (lad.keepR * next * stdPct) / 100 : 0;
  const nextToVault = nextKeep > 0 && equity >= next - 0.005 && onBroker - nextKeep >= 100 ? Math.floor((onBroker - nextKeep) / 100) * 100 : 0;
  return {
    vault, vaultList, onBroker, keep, keepR: lad.keepR || 0, unitR, excess, toVault, upAt: upPending ? lastUp.date : "", nextKeep, nextToVault,
    weekR, stdPct,
    // Kỳ vọng mỗi lệnh và số lệnh/tuần thực tế từ ngày của bậc — quy R/tuần cần ra số lệnh cần đánh.
    perTrade: stdR.length ? sumStd / stdR.length : null,
    rTrades: stdR.length,
    tradesPerWeek: days >= 7 ? stdR.length / (days / 7) : null,
    rPerMonth: days >= 28 && stdR.length ? sumStd / (days / 30.44) : null,
    base, equity, floor, next, downAt, history, tradeCount: closed.length, rate,
    level: base > 0 && floor > 0 ? Math.max(0, Math.round(Math.log(base / floor) / Math.log(up))) : 0,
    // Vốn đã đủ mốc nhưng tuần chưa chốt: sẽ lên bậc thứ 7 tới.
    pendingUp: equity >= next - 0.005,
    toNext: equity > 0 ? next / equity - 1 : null,
  };
}

// Vốn tính rủi ro mà mỗi mảng bật bậc nên có ngay lúc này — App dùng để tự đặt lại "Vốn phân
// chia" (form vào lệnh, tin MT5, bot Telegram đều đọc ô đó). Trả về null khi không có gì đổi.
export function syncLadderBases(plan, trades, resources, today = todayStr()) {
  if (!plan || !(plan.markets || []).some(ladderOn)) return null;
  let changed = false;
  const markets = plan.markets.map((m) => {
    const st = ladderState(plan, m, trades, resources, today);
    if (!st) return m;
    const target = Math.round(st.base * 100) / 100;
    if (Math.abs(num(m.allocated, 0) - target) < 0.01) return m;
    changed = true;
    return { ...m, allocated: target };
  });
  return changed ? { ...plan, markets } : null;
}

// ——— Lộ trình vốn ———
// Mô phỏng theo tháng từ tháng sau tháng `fromYm`: đầu tháng nạp (nếu kế hoạch có), trong tháng ra
// đều `monthlyR` R (R tính trên vốn tính rủi ro hiện tại × `pct`%), cuối tháng xét lên bậc. Nạp chỉ
// cộng vào vốn — đúng luật bậc thật. Dừng khi 1 lệnh đạt `targetRisk`.
export const ymAdd = (ym, n) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
export const ymDiff = (a, b) => { const [ya, ma] = a.split("-").map(Number); const [yb, mb] = b.split("-").map(Number); return (yb - ya) * 12 + (mb - ma); };
export const depositIn = (plan, ym) => {
  if (!plan || !(plan.depAmount > 0)) return 0;
  return plan.depEvery === "month" || Number(ym.slice(5, 7)) === Number(plan.depMonth) ? plan.depAmount : 0;
};

export function simulateRoadmap({ equity, base, stepPct, pct, monthlyR, plan, targetRisk, fromYm, maxMonths = 600, full = false }) {
  const up = 1 + num(stepPct, LADDER_STEP_DEFAULT) / 100;
  const p = num(pct, 0) / 100;
  let E = num(equity, 0);
  let B = num(base, 0);
  const path = [{ i: 0, ym: fromYm, equity: E, base: B }];
  const events = [];
  if (!(p > 0)) return { months: null, path, events };
  const reached = () => targetRisk > 0 && B * p >= targetRisk - 0.005;
  if (reached() && !full) return { months: 0, path, events, base: B, equity: E };
  let months = reached() ? 0 : null;
  for (let i = 1; i <= maxMonths; i++) {
    const ym = ymAdd(fromYm, i);
    const dep = depositIn(plan, ym);
    if (dep) { E += dep; events.push({ i, ym, kind: "deposit", amount: dep, base: B, equity: E }); }
    E += num(monthlyR, 0) * p * B;
    while (E >= B * up - 0.005) { B *= up; events.push({ i, ym, kind: "step", base: B, equity: E }); }
    path.push({ i, ym, equity: E, base: B });
    if (E <= 0) break;
    if (months === null && reached()) { months = i; if (!full) break; }
    if (full && months !== null && i >= months + 1) break;
  }
  return { months, path, events, base: B, equity: E };
}

// R/tháng tối thiểu để kịp hạn (tìm nhị phân). Chỉ nạp thôi đã kịp thì 0; 30R/tháng vẫn không kịp thì null.
export function requiredMonthlyR(opts, monthsLimit) {
  if (!(monthsLimit > 0)) return null;
  const ok = (r) => { const x = simulateRoadmap({ ...opts, monthlyR: r, maxMonths: monthsLimit }); return x.months !== null && x.months <= monthsLimit; };
  if (ok(0)) return 0;
  if (!ok(30)) return null;
  let lo = 0, hi = 30;
  for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (ok(mid)) hi = mid; else lo = mid; }
  return hi;
}

// Vốn đáng lẽ phải có ở ngày `dateStr` theo lộ trình đã chốt, kèm phần tiền NẠP theo kế hoạch tính tới
// ngày đó (để so tiến độ giao dịch thì trừ nạp ra hai bên).
// Mô phỏng bỏ qua phần còn lại của tháng chốt (R bắt đầu cộng từ tháng sau) và path[k] là CUỐI tháng
// fromYm+k — nên trong tháng chốt kế hoạch đứng yên, còn tháng M = fromYm+k đi từ path[k-1] tới path[k].
// (Bản cũ nội suy path[k] → path[k+1]: kế hoạch chạy trước thực tế cả tháng, và tháng chốt dồn cả tháng
// R vào vài ngày còn lại — chốt xong hai hôm đã báo chậm.)
export function snapshotPlanAt(snap, stepPct, dateStr) {
  if (!snap) return null;
  const fromYm = snap.date.slice(0, 7);
  const ym = dateStr.slice(0, 7);
  const months = Math.max(0, ymDiff(fromYm, ym));
  if (months === 0 || dateStr <= snap.date) return { equity: snap.equity, deposits: 0 };
  const sim = simulateRoadmap({ equity: snap.equity, base: snap.base, stepPct, pct: snap.pct, monthlyR: snap.monthlyR, plan: snap, targetRisk: 0, fromYm, maxMonths: months, full: true });
  const last = sim.path[sim.path.length - 1];
  const a = sim.path[months - 1] || last;
  const b = sim.path[months] || last;
  let deposits = 0;
  for (let i = 1; i <= months; i++) deposits += depositIn(snap, ymAdd(fromYm, i));
  // Nạp theo kế hoạch rơi vào đầu tháng; phần R thì rải đều theo ngày trong tháng.
  const dep = depositIn(snap, ym);
  const dim = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate();
  const f = Math.min(1, Number(dateStr.slice(8, 10)) / dim);
  return { equity: a.equity + dep + (b.equity - a.equity - dep) * f, deposits };
}
export function snapshotEquityAt(snap, stepPct, dateStr) {
  const x = snapshotPlanAt(snap, stepPct, dateStr);
  return x ? x.equity : null;
}

// Gợi ý cho form nhập lệnh: tài khoản này thuộc mảng nào, tuần của lệnh đang ở mức nào, và tiền
// rủi ro của từng mức. Tuần tính theo ngày vào lệnh, để sửa lệnh cũ vẫn thấy đúng mức lúc đó.
export function riskTierOptions(plan, accountName, dateStr, accounts, symbol = "", group = "") {
  const m = marketForAccount(plan, accountName, accounts, symbol, group);
  if (!m || !marketTierList(m).length) return null;
  const week = thisWeekKey(dateStr || todayStr());
  const picked = pickedTier(plan, m.id, week);
  return {
    market: m,
    week,
    picked,
    currency: m.currency,
    tiers: marketTierList(m).map(({ pct, hold }) => ({ pct, hold, money: tierMoney(m, pct), share: tierShareOfTotal(plan, m, pct), isPicked: pct === picked.pct })),
  };
}

// Số % viết kiểu Việt: 1.2 → "1,2%", 0.48 → "0,48%".
export function fmtPctVN(v, digits = 2) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const s = Number(v.toFixed(digits)).toString().replace(".", ",");
  return `${s}%`;
}

// ——— Phong độ R → gợi ý mức tuần sau ———
// Ba khung cộng dồn, cùng kết thúc ở cuối tuần này (tuần đang chạy là tuần sát tuần sau nhất):
// 1 tuần = tuần này, 2 tuần = tuần này + tuần trước, 4 tuần ≈ 1 tháng. Giữa tuần thì tuần này
// chưa xong — gợi ý vẫn tính được nhưng chỉ chốt lúc cuối tuần.
// Lệnh tính theo NGÀY ĐÓNG: R thật sự xảy ra lúc đóng, không phải lúc vào.
export const R_WINDOWS = [
  { key: "w1", weeks: 1, label: "1 tuần" },
  { key: "w2", weeks: 2, label: "2 tuần" },
  { key: "w4", weeks: 4, label: "4 tuần" },
];

export function rWindowRanges(dateStr) {
  const now = thisWeekKey(dateStr);
  const to = shiftDate(now, 6);
  return R_WINDOWS.map((w) => ({ ...w, from: shiftDate(now, -7 * (w.weeks - 1)), to }));
}

export function marketRStats(m, trades, accounts, dateStr, plan = null) {
  const names = marketAccountNames(m, accounts);
  const owns = marketTradeFilter(plan, m, accounts);
  const ranges = rWindowRanges(dateStr);
  const oldest = ranges[ranges.length - 1].from;
  const to = ranges[0].to;
  const closed = (trades || [])
    // dateKey: lệnh đã có kết quả mà quên điền ngày thoát thì tính theo ngày vào — như Tổng quan và bậc vốn, khỏi lệch số.
    .filter((t) => t && owns(t) && dateKey(t) && dateKey(t) >= oldest && dateKey(t) <= to)
    .map((t) => ({ d: dateKey(t), r: computeResult(t) }))
    .filter((x) => x.r.status === "closed");
  const windows = {};
  ranges.forEach((w) => {
    const list = closed.filter((x) => x.d >= w.from);
    const withR = list.filter((x) => x.r.rr !== null && Number.isFinite(x.r.rr));
    const r = withR.reduce((s, x) => s + x.r.rr, 0);
    windows[w.key] = {
      ...w, r, n: withR.length, wins: withR.filter((x) => x.r.rr > 0).length,
      avg: withR.length ? r / withR.length : null,
      // Lệnh đã đóng mà thiếu tiền rủi ro thì không ra R — báo ra để biết số R đang thiếu lệnh nào.
      missing: list.length - withR.length,
    };
  });
  // Tuần này mảng có lệnh nào "sống" không: đóng trong tuần, hoặc đang giữ. Không có thì luật theo tuần cho thử nước lại.
  const w1From = ranges[0].from;
  const active = (trades || []).some((t) => {
    if (!t || !owns(t)) return false;
    if (computeResult(t).status === "closed") { const d = dateKey(t); return !!d && d >= w1From && d <= to; }
    return !!t.entryDate && t.entryDate <= to;
  });
  return { linked: names.size > 0, windows, active };
}

// Lot làm tròn nên tiền rủi ro thật luôn lệch mức vài đô. Lệch trong 15% thì coi là đúng mức, cả lúc tạo lệnh từ MT5 lẫn lúc báo vượt.
export const RISK_SLACK = 0.15;

const fmtRShort = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Number(Math.abs(v).toFixed(1)).toString().replace(".", ",")}R`;
export { fmtRShort as fmtRVN };

// Gợi ý mức cho tuần sau, tính từ mức tuần này. Xấu thì được hạ nhiều bậc một lúc, tốt thì chỉ
// tăng 1 bậc. Sụt vốn chạm ngưỡng "giảm risk hẳn" cũng kéo về cầm chừng như luật 4 tuần; đang ở
// ngưỡng cảnh báo thì không tăng.
export function suggestNextTier(plan, m, stats, dd, dateStr) {
  const rule = normalizeRRule(m.rRule);
  const list = marketTierList(m).map((x) => x.pct);
  const base = pickedTier(plan, m.id, thisWeekKey(dateStr)).pct;
  if (!list.length || base === null) return null;
  let idx = -1;
  list.forEach((p, i) => { if (p <= base) idx = i; });
  if (idx < 0) idx = 0;
  const reasons = [];
  if (!stats.linked) return { base, pct: base, action: "none", reasons: ["Chưa gắn tài khoản"], rule, hits: {}, steps: 0 };
  // Không luật nào chạm thì giữ đúng mức đang đi. Mức đó đã bị gỡ khỏi danh sách (VD bỏ mốc 0,3% cho cổ phiếu) thì về
  // mốc thấp nhất, giữ nữa là kẹt mãi ở mức không còn dùng. Bot chép y như vậy ở capSuggest (sl-reminder).
  const land = (fired, target) => {
    const dropped = !list.includes(base);
    const pct = fired ? list[target] : dropped ? list[0] : base;
    const action = pct > base ? "up" : pct < base ? "down" : "same";
    // Luật bảo xuống mà ra số cao hơn mức cũ thì lý do thật cũng là mức cũ đã bỏ.
    if (dropped && (!fired || (target === 0 && action === "up"))) reasons.splice(0, reasons.length, `mức ${fmtPctVN(base)} đã bỏ, về mốc thấp nhất`);
    return { pct, action };
  };
  // Khung nào chạm ngưỡng — để giao diện tô đúng ô đó.
  const hits = {};
  const { w1, w2, w4 } = stats.windows;
  if (rule.weekly) {
    // Luật theo tuần: mỗi tuần tối đa 1 mốc, lên hay xuống theo dấu của R tuần này.
    const cur = list[idx] === base ? idx : idx + 0.5; // mức đang đi đã bị gỡ khỏi danh sách: nằm giữa hai mốc
    let target = idx;
    let fired = false;
    if (dd && dd.level === "cut") { target = 0; fired = true; hits.dd = "hold"; reasons.push(`sụt vốn ${fmtPctVN(dd.pct, 1)}`); }
    else if (!stats.active) { target = 0; fired = true; reasons.push("Cả tuần không có lệnh, tuần sau thử nước lại"); }
    else if (w1.n && w1.r > 0) {
      if (dd && dd.level === "warn") reasons.push(`tuần lãi ${fmtRShort(w1.r)} nhưng đang cảnh báo sụt vốn ${fmtPctVN(dd.pct, 1)}, chưa lên`);
      else { target = Math.min(list.length - 1, Math.floor(cur) + 1); fired = true; hits.w1 = "up"; reasons.push(`tuần lãi ${fmtRShort(w1.r)} → lên 1 mốc`); }
    } else if (w1.n && w1.r < 0) { target = Math.max(0, Math.ceil(cur) - 1); fired = true; hits.w1 = "down"; reasons.push(`tuần lỗ ${fmtRShort(w1.r)} → xuống 1 mốc`); }
    else reasons.push(w1.n ? "Tuần hoà, giữ mốc" : "Tuần này chưa đóng lệnh nào, giữ mốc");
    const { pct, action } = land(fired, target);
    if (action === "same" && fired && target === 0) reasons.push("đã ở mốc thấp nhất");
    if (action === "same" && fired && hits.w1 === "up") reasons.push("đã ở mốc cao nhất");
    const steps = Math.max(1, Math.abs(list.indexOf(pct) - (list.includes(base) ? list.indexOf(base) : idx)));
    return { base, pct, action, reasons, rule, hold: action === "down" && pct === m.holdTier, hits, steps: action === "same" ? 0 : steps };
  }
  let target = idx;
  let fired = false;
  let toHold = false;
  if (w4.r <= rule.holdM && w4.n) { toHold = true; hits.w4 = "hold"; reasons.push(`4 tuần ${fmtRShort(w4.r)} ≤ ${fmtRShort(rule.holdM)}`); }
  if (dd && dd.level === "cut") { toHold = true; hits.dd = "hold"; reasons.push(`sụt vốn ${fmtPctVN(dd.pct, 1)}`); }
  let down = 0;
  if (w1.r <= rule.downW1 && w1.n) { down++; hits.w1 = "down"; reasons.push(`1 tuần ${fmtRShort(w1.r)} ≤ ${fmtRShort(rule.downW1)}`); }
  if (w2.r <= rule.downW2 && w2.n) { down++; hits.w2 = "down"; reasons.push(`2 tuần ${fmtRShort(w2.r)} ≤ ${fmtRShort(rule.downW2)}`); }
  if (toHold) { target = 0; fired = true; } else if (down) { target = Math.max(0, (list[idx] === base ? idx : idx + 1) - down); fired = true; }
  else if (w1.r >= rule.upW1 && w4.r >= rule.upM) {
    if (w1.n < rule.minUp) reasons.push(`1 tuần mới ${w1.n} lệnh, cần ${rule.minUp} lệnh mới tăng`);
    else if (dd && dd.level === "warn") reasons.push(`đang cảnh báo sụt vốn ${fmtPctVN(dd.pct, 1)}, chưa tăng`);
    else { target = Math.min(list.length - 1, idx + 1); fired = true; hits.w1 = "up"; hits.w4 = "up"; reasons.push(`1 tuần ${fmtRShort(w1.r)} ≥ ${fmtRShort(rule.upW1)}, 4 tuần ${fmtRShort(w4.r)}`); }
  }
  const { pct, action } = land(fired, target);
  if (action === "same" && !reasons.length) reasons.push(w1.n || w4.n ? "Chưa chạm ngưỡng nào" : "Chưa có lệnh đóng trong 4 tuần");
  if (action === "same" && (toHold || down)) reasons.push("đã ở mức thấp nhất");
  const steps = Math.abs(list.indexOf(pct) - (list.includes(base) ? list.indexOf(base) : idx + (action === "down" ? 1 : 0)));
  return { base, pct, action, reasons, rule, hold: pct === m.holdTier, hits, steps };
}

// Mảng cổ phiếu (CP Mỹ, CP Việt Nam): luật mốc theo tuần chốt cho nhóm này. Mảng có chọn nhóm tài sản thì nhìn nhóm đã
// chọn, không thì nhìn các lệnh của mảng; chưa có lệnh nào nhận ra được thì đoán theo tên.
export function isStockMarket(plan, m, trades, accounts) {
  const owns = marketTradeFilter(plan, m, accounts);
  const groups = (m.assetGroups || []).length ? m.assetGroups
    : trades.filter((t) => t && owns(t)).map((t) => (isAssetGroupKey(t.assetGroup) ? t.assetGroup : assetGroupOfSymbol(t.symbol, m.currency))).filter((g) => g !== "other");
  const stock = groups.filter((g) => g === "us" || g === "vn").length;
  return groups.length ? stock * 2 > groups.length : /stock|cổ phiếu/i.test(m.name || "");
}
