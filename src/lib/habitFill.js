// Điền một chạm phần tự chấm. Trong 50 lệnh ghi đủ gần nhất, mỗi ô dưới đây có 43–50 lệnh chọn y hệt nhau, mà lệnh nào cũng
// phải bấm khoảng 16 lần. Ở đây tìm giá trị QUEN của từng ô để điền một lượt khi người dùng bấm nút.
//  - Chỉ điền ô còn trống. Ô không đủ "quen" (dưới 80% lệnh chọn giống nhau) thì để người dùng tự chọn.
//  - Lệnh đang mở chỉ điền phần vào lệnh; phần giữ / thoát / đánh giá chờ đóng lệnh.
//  - Đã có dấu hiệu lạ ở nhóm nào thì không chấm sao hộ nhóm đó, và không chấm hộ "Giao dịch Tốt / Tồi" (lỗ quá 1R cũng là dấu hiệu lạ).
import { computeResult, dateKey, gradeOf, tradeCompletion } from "./helpers.js";
import { GRADE_OPTIONS } from "./constants.js";

const WINDOW = 50;
const MIN_TRADES = 20;
const MIN_SHARE = 0.8;
const ENTRY_FIELDS = ["ratingRisk", "setupNote", "setupClean", "ratingKnowledge", "entrySkill", "psychology", "ratingPsychology"];
const EXIT_FIELDS = ["inTradeSkill", "exitSkill", "ratingSkill", "tradeGrade"];
const ALL_FIELDS = [...ENTRY_FIELDS, ...EXIT_FIELDS];
// Sao của nhóm phụ thuộc các ô này: ô nào khác thường thì sao để người dùng tự chấm.
const STAR_OF = { ratingKnowledge: ["setupNote"], ratingSkill: ["entrySkill", "inTradeSkill", "exitSkill"], ratingPsychology: ["psychology"] };

const hasErrors = (t) => ((t && t.setupErrors) || []).length > 0;
const isBlank = (t, f) => (f === "setupClean" ? !t.setupClean && !hasErrors(t) : t[f] === "" || t[f] === null || t[f] === undefined || t[f] === 0);

// Giá trị nhiều lệnh chọn nhất, nếu đủ áp đảo.
function common(values) {
  const count = new Map();
  values.forEach((v) => count.set(v, (count.get(v) || 0) + 1));
  const top = [...count].sort((a, b) => b[1] - a[1])[0];
  return top && top[1] >= MIN_SHARE * values.length ? top[0] : undefined;
}

export function habitsOf(trades) {
  const recent = (trades || [])
    .filter((t) => t && computeResult(t).status === "closed" && tradeCompletion(t).percent === 100)
    .sort((a, b) => dateKey(b).localeCompare(dateKey(a)))
    .slice(0, WINDOW);
  if (recent.length < MIN_TRADES) return null;
  const value = {};
  ALL_FIELDS.forEach((f) => {
    if (f === "tradeGrade") return;
    const v = common(recent.map((t) => (f === "setupClean" ? !!t.setupClean : t[f])));
    if (v !== undefined && v !== false) value[f] = v;
  });
  const grade = {};
  ["win", "loss"].forEach((o) => {
    const same = recent.filter((t) => computeResult(t).outcome === o).map(gradeOf);
    if (same.length >= 5) grade[o] = common(same);
  });
  return { value, grade };
}

// → { ô: giá trị sẽ điền } hoặc null khi không còn gì để điền hộ.
export function habitPatch(habits, t) {
  if (!habits || !t) return null;
  const { status, outcome, rr } = computeResult(t);
  const fields = status === "closed" ? ALL_FIELDS : ENTRY_FIELDS;
  const odd = (f) => habits.value[f] !== undefined && !isBlank(t, f) && t[f] !== habits.value[f];
  const strange = hasErrors(t) || t.hasMistake || (rr !== null && rr < -1.1) || ALL_FIELDS.some((f) => f !== "tradeGrade" && f !== "setupClean" && odd(f));
  const patch = {};
  fields.forEach((f) => {
    if (!isBlank(t, f)) return;
    if (f === "tradeGrade") { if (!strange && habits.grade[outcome]) patch[f] = habits.grade[outcome]; return; }
    if ((STAR_OF[f] || []).some(odd) || (f === "ratingKnowledge" && hasErrors(t))) return;
    if (habits.value[f] !== undefined) patch[f] = habits.value[f];
  });
  return Object.keys(patch).length ? patch : null;
}

// "4 ô sao: 5 · Đúng setup · Không lỗi setup · …" — để biết trước khi bấm và soát lại sau khi bấm.
export function habitText(patch) {
  const stars = Object.keys(patch).filter((f) => f.startsWith("rating"));
  const same = stars.length && stars.every((f) => patch[f] === patch[stars[0]]);
  const rest = ALL_FIELDS.filter((f) => f in patch && !f.startsWith("rating")).map((f) => {
    if (f === "setupClean") return "Không lỗi setup";
    if (f === "psychology" && patch[f] === "Không lỗi") return "Tâm lý không lỗi";
    if (f === "tradeGrade") return (GRADE_OPTIONS.find((g) => g.id === patch[f]) || { label: patch[f] }).label;
    return patch[f];
  });
  return [same ? `${stars.length} ô sao: ${patch[stars[0]]}★` : stars.map((f) => `${patch[f]}★`).join(" "), ...rest].filter(Boolean).join(" · ");
}
