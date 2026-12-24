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

// Tick mục con là tự tick luôn mục cha, nên gom về mục cha, không thì một lỗi thành hai loại. Trùng tên ở hai setup là một loại.
function setupKinds(t, errors) {
  const byId = new Map((errors || []).filter((e) => e && e.id && e.name).map((e) => [e.id, e]));
  return (t.setupErrors || []).map((id) => byId.get(id)).filter(Boolean).map((e) => String((byId.get(e.parentId) || e).name).trim());
}

// Mọi lý do khiến lệnh bị coi là có lỗi. text = câu ghi ở tag và trên giấy in. kinds = loại lỗi để gom lại đếm (trang Lỗi tốn
// bao nhiêu R, Báo cáo tuần): "Lỗi setup: A, B" là một câu mà hai loại, "Kiến thức 2★" và "Kiến thức 3★" là hai câu mà một
// loại. self = mới tự chấm thấp, chưa nói sai ở đâu. errors = bộ lỗi setup, để đổi id thành tên.
function mistakesOf(t, cfg, errors) {
  const out = [];
  const add = (text, from, names, self = false) => out.push({ text, kinds: [].concat(names).map((name) => ({ key: `${from}|${name.toLowerCase()}`, name, from, self })) });
  if (hasAnyError(t)) {
    const names = setupErrorNames(t, errors);
    if (names.length) add(`Lỗi setup: ${names.join(", ")}`, "Lỗi setup", setupKinds(t, errors));
    else if ((t.setupErrors || []).length) add("Có lỗi setup", "Lỗi setup", "Lỗi đã xóa khỏi bộ lỗi");
    if (t.hasMistake) add("Lỗi thực thi", "Mục 8: Lệnh này có lỗi", "Lỗi thực thi");
  }
  const note = String(t.setupNote || "").trim();
  if (/^sai/i.test(note)) add(note, "Nhận xét setup", note);
  const mind = String(t.psychology || "").trim();
  if (mind && !CLEAN_MIND.test(mind)) add(`Tâm lý: ${mind}`, "Tâm lý", mind);
  [["Vào", t.entrySkill, "Vào lệnh"], ["Trong lệnh", t.inTradeSkill, "Trong lệnh"], ["Thoát", t.exitSkill, "Thoát lệnh"]].forEach(([k, v, from]) => { const s = String(v || "").trim(); if (s && BAD_MOVE.test(s)) add(`${k}: ${s}`, from, s); });
  PILLARS.forEach(([k, label]) => { const v = Number(t[k]) || 0; if (v > 0 && v <= cfg.starMax) add(`${label} ${v}★`, "Chấm sao", `${label} ${cfg.starMax > 1 ? `từ ${cfg.starMax}★ trở xuống` : "1★"}`, true); });
  if (String(t.tradeGrade || "").startsWith("toi")) add("Giao dịch Tồi", "Tốt / Tồi", "Giao dịch Tồi", true);
  return out;
}

// Các loại của một lệnh, loại đứng đầu quyết định bìa: [{ id, why }], luôn có ít nhất một. Riêng Có lỗi kèm kinds.
export function tradeTypes(t, cfg, errors) {
  const c = { ...TYPE_CFG, ...(cfg || {}) };
  const raw = computeResult(t).rr;
  const rr = raw === null ? null : Math.round(raw * 100) / 100; // so với đúng con số đang hiện: +2,00R là Home-run
  const found = mistakesOf(t, c, errors);
  const why = found.map((m) => m.text);
  const out = [];
  if (why.length) out.push({ id: "D", why, kinds: [...new Map(found.flatMap((m) => m.kinds).map((k) => [k.key, k])).values()] });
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
