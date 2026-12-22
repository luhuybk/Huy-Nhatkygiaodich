// Loại lệnh: Có lỗi · Home-run · Lỗ đủ · Thường. Một luật cho cả ba chỗ: tag trên web, tag trên giấy in, và lệnh nằm ở
// bìa còng nào (lib/binder.js). Ngưỡng chỉnh ở trang Bìa còng → Cài đặt bìa.
//   D  Có lỗi    đã ghi lỗi (setup, tâm lý, vào / giữ / thoát lệnh), xếp "Giao dịch Tồi", hoặc một trụ chấm thấp
//   B  Home-run  từ +2R, hoặc đã tick 🚀
//   C  Lỗ đủ     từ −0,8R trở xuống
//   A  Thường    không dính loại nào ở trên (thắng nhỏ, thua nhỏ, hoà)
// Một lệnh dính được nhiều loại (lỗ đủ VÌ có lỗi, thắng lớn mà đánh sai): tag ghi đủ, còn giấy nằm ở bìa của loại đứng
// TRƯỚC. Có lỗi đứng đầu: lệnh thắng lớn mà đánh sai luật là lệnh nguy hiểm nhất, phải nằm ở bìa Lỗi.
import { avgPillarScore, computeResult } from "./helpers.js";
import { hasAnyError, setupErrorNames } from "./printTrades.js";

export const TYPE_CFG = { hrR: 2, lossR: 0.8, starMax: 3 };
export const TYPE_INFO = {
  D: { name: "Có lỗi", color: "#c0392b", rank: 1 },
  B: { name: "Home-run", color: "#2e8b57", rank: 2 },
  C: { name: "Lỗ đủ", color: "#b45309", rank: 3 },
  A: { name: "Thường", color: "#64748b", rank: 4 },
  X: { name: "Chưa chấm", color: "", rank: 5 }, // chỉ có trên web, xem tradeTags
};

export const PILLARS = [["ratingKnowledge", "Kiến thức"], ["ratingSkill", "Kỹ năng"], ["ratingRisk", "Quản trị vốn"], ["ratingPsychology", "Tâm lý"]];
// Các ô chọn sẵn cũng là lời tự nhận lỗi: Tâm lý chọn gì khác "Không lỗi" là có lỗi; Vào / Giữ / Thoát chọn
// "Bốc đồng", "Quá muộn", "Thoát chậm"… là có lỗi. Danh sách do người dùng tự sửa ở Tài nguyên nên dò theo chữ;
// mục tự thêm mà không có chữ nào dưới đây thì coi là không lỗi.
const CLEAN_MIND = /^(không lỗi|không có|không|tốt|ổn|bình thường|bình tĩnh)/i;
const BAD_MOVE = /quá sớm|quá muộn|bốc đồng|ra xa|muốn thoát|cảm tính|sợ|chậm|sai|đuổi giá|fomo/i;

// Mọi lý do khiến lệnh bị coi là có lỗi, bằng chữ. errors = bộ lỗi setup, để đổi id thành tên.
function mistakesOf(t, cfg, errors) {
  const why = [];
  if (hasAnyError(t)) {
    const names = setupErrorNames(t, errors);
    if (names.length) why.push(`Lỗi setup: ${names.join(", ")}`);
    else if ((t.setupErrors || []).length) why.push("Có lỗi setup");
    if (t.hasMistake) why.push("Lỗi thực thi");
  }
  if (/^sai/i.test(String(t.setupNote || "").trim())) why.push(String(t.setupNote).trim());
  const mind = String(t.psychology || "").trim();
  if (mind && !CLEAN_MIND.test(mind)) why.push(`Tâm lý: ${mind}`);
  [["Vào", t.entrySkill], ["Trong lệnh", t.inTradeSkill], ["Thoát", t.exitSkill]].forEach(([k, v]) => { const s = String(v || "").trim(); if (s && BAD_MOVE.test(s)) why.push(`${k}: ${s}`); });
  PILLARS.forEach(([k, label]) => { const v = Number(t[k]) || 0; if (v > 0 && v <= cfg.starMax) why.push(`${label} ${v}★`); });
  if (String(t.tradeGrade || "").startsWith("toi")) why.push("Giao dịch Tồi");
  return why;
}

// Các loại của một lệnh, loại đứng đầu quyết định bìa: [{ id, why }], luôn có ít nhất một.
export function tradeTypes(t, cfg, errors) {
  const c = { ...TYPE_CFG, ...(cfg || {}) };
  const raw = computeResult(t).rr;
  const rr = raw === null ? null : Math.round(raw * 100) / 100; // so với đúng con số đang hiện: +2,00R là Home-run
  const why = mistakesOf(t, c, errors);
  const out = [];
  if (why.length) out.push({ id: "D", why });
  if (rr !== null && rr >= c.hrR) out.push({ id: "B", why: [] });
  else if (t.homeRun) out.push({ id: "B", why: ["Đã tick 🚀 home-run"] });
  if (rr !== null && rr <= -c.lossR) out.push({ id: "C", why: why.length ? [] : ["Lỗ đủ mà không ghi lỗi nào"] });
  return out.length ? out : [{ id: "A", why: [] }];
}

// Tag hiện trên web. Lệnh đang mở chưa xếp loại được nên không có tag. Lệnh đã đóng mà chưa chấm sao thì chưa biết có lỗi
// hay không: ghi "Chưa chấm" chứ không ghi "Thường", kẻo đọc thành "đã soi, không lỗi".
export function tradeTags(t, cfg, errors) {
  if (computeResult(t).status !== "closed") return [];
  let list = tradeTypes(t, cfg, errors);
  if (list[0].id !== "D" && avgPillarScore(t) === null && !t.tradeGrade) {
    list = [...list.filter((x) => x.id !== "A"), { id: "X", why: ["Chưa chấm sao nên chưa biết có lỗi hay không"] }];
  }
  return list.map((x) => ({ ...TYPE_INFO[x.id], ...x }));
}
