// Nhãn cho các ô lọc của Nhật ký. Để riêng ra vì cả bảng lọc lẫn bảng so sánh đều cần —
// để trong Journal.jsx thì hai file phải import chéo nhau.
import { GRADE_OPTIONS, RESULT_FILTERS } from "./constants.js";
import { cleanFilters, skillLabel, toFilterList } from "./helpers.js";
import { TYPE_INFO } from "./tradeTypes.js";

// Các ô chọn và phần mô tả bộ lọc đã lưu dùng chung một nguồn nhãn. Tách đôi thì sớm muộn
// cũng lệch nhau, và cái chip hiện tên bộ lọc sẽ mô tả sai thứ nó đang lọc.
export const GRADE_FILTERS = [
  { id: "good", label: "Giao dịch Tốt (cả thắng & thua)", short: "Giao dịch Tốt" },
  { id: "bad", label: "Giao dịch Tồi (cả thắng & thua)", short: "Giao dịch Tồi" },
  ...GRADE_OPTIONS.map((g) => ({ id: g.id, label: g.label, short: g.label })),
  { id: "none", label: "Chưa chấm", short: "Chưa chấm" },
];
// Loại lệnh theo tag (lib/tradeTypes.js). Lệnh dính hai loại thì lọc loại nào cũng ra.
export const TYPE_FILTERS = ["D", "B", "C", "A", "X"].map((id) => ({ id, label: TYPE_INFO[id].name }));
export const SKILL_FILTERS = [
  { id: "any", label: "Có dùng kỹ năng (bất kỳ)" },
  { id: "none", label: "Không dùng kỹ năng nào" },
];
export const ERROR_FILTERS = [
  { id: "clean", label: "Không lỗi (đã soi)" },
  { id: "any", label: "Có lỗi (bất kỳ)" },
  { id: "unreviewed", label: "Chưa soi lỗi" },
];
// Khác ERROR_FILTERS ở trên: cái kia lọc theo bộ lỗi khai sẵn của setup, cái này lọc theo
// dấu "lệnh này có lỗi" bạn tự bật ở mục 8. Nhãn phải nói rõ để không chọn nhầm.
export const MISTAKE_FILTERS = [
  { id: "yes", label: "Có lỗi (tự đánh dấu)", short: "có lỗi" },
  { id: "blank", label: "Có lỗi nhưng chưa ghi gì", short: "có lỗi, chưa ghi" },
  { id: "no", label: "Không đánh dấu lỗi", short: "không đánh dấu lỗi" },
];
export const SCORE_FILTERS = [
  { id: "under5", label: "Chưa đạt 5 sao" },
  { id: "low", label: "Thấp (≤ 2 sao)" },
  { id: "mid", label: "Trung bình (2-4 sao)" },
  { id: "high", label: "Cao (≥ 4 sao)" },
  { id: "none", label: "Chưa chấm điểm" },
];
export const CHECKLIST_FILTERS = [
  { id: "complete", label: "Đã hoàn thành đủ" },
  { id: "partial", label: "Đang làm dở" },
  { id: "none", label: "Chưa làm gì" },
];
export const REVIEW_FILTERS = [
  { id: "marked", label: "Đang đánh dấu nhìn lại" },
  { id: "never", label: "Đánh dấu, chưa nhìn lần nào" },
  { id: "reviewed", label: "Đã nhìn lại ít nhất 1 lần" },
  { id: "none", label: "Không đánh dấu" },
  // Id cũ — chỉ để bộ lọc đã lưu vẫn hiện được nhãn.
  { id: "due", label: "Đánh dấu, chưa nhìn lần nào", hidden: true },
  { id: "waiting", label: "Đánh dấu, chưa nhìn lần nào", hidden: true },
  { id: "done", label: "Đã nhìn lại ít nhất 1 lần", hidden: true },
];
export const ISSUE_FILTERS = [
  { id: "open", label: "Vấn đề chưa xử lý xong", short: "vấn đề chưa xử lý" },
  { id: "any", label: "Có vấn đề (bất kỳ)", short: "có vấn đề" },
  { id: "done", label: "Vấn đề đã xử lý hết", short: "vấn đề đã xử lý" },
];
export const VARIANT_FILTERS = [
  { id: "yes", label: "Chỉ lệnh biến thể setup" },
  { id: "no", label: "Bỏ lệnh biến thể setup" },
];
export const HOMERUN_FILTERS = [
  { id: "yes", label: "🚀 Chỉ lệnh home-run" },
  { id: "no", label: "Bỏ lệnh home-run" },
];
export const LESSON_FILTERS = [
  { id: "yes", label: "Có bài học" },
  { id: "no", label: "Không có bài học" },
];
export const COMPLETION_FILTERS = [
  { id: "under100", label: "Chưa xong (< 100%)" },
  { id: "low", label: "Thấp (< 40%)" },
  { id: "mid", label: "Trung bình (40-79%)" },
  { id: "high", label: "Sắp xong (80-99%)" },
  { id: "full", label: "Đã hoàn thành đủ (100%)" },
  { id: "brokerPending", label: "Kết quả từ sàn, chưa soát", short: "từ sàn chưa soát" },
];
const pick = (list, id) => { const x = list.find((o) => o.id === id); return x ? (x.short || x.label) : id; };

// Bộ lọc đã lưu chỉ hiện cái tên do bạn đặt. Vài tuần sau "Cần soi lại" nghĩa là gì thì
// không ai nhớ, nên rê chuột vào chip là thấy đúng những gì nó đang lọc.
export function describeFilters(filters, resources, setupErrors, skills) {
  const f = cleanFilters(filters);
  const errName = (id) => {
    const e = (setupErrors || []).find((x) => x.id === id);
    return e ? `Lỗi "${e.name}"` : "Lỗi setup đã xóa";
  };
  const many = (v) => toFilterList(v).join(", ");
  const parts = [];
  if (f.q) parts.push(/^[a-z0-9]+-\d/i.test(String(f.q).trim()) ? `Mã lệnh "${String(f.q).trim().toUpperCase()}…"`
    : /^\d{1,6}(\.\d+)?$/.test(String(f.q).trim()) ? `Số lệnh đuôi "${String(f.q).trim()}"` : `Symbol chứa "${f.q}"`);
  if (f.account) parts.push(`Tài khoản ${many(f.account)}`);
  if (f.year) parts.push(`Năm ${many(f.year)}`);
  if (f.month) parts.push(`Tháng ${many(f.month)}`);
  if (f.setup) parts.push(`Setup ${many(f.setup)}`);
  if (f.psychology) parts.push(`Tâm lý ${many(f.psychology)}`);
  if (f.asset) parts.push(`Loại tài sản ${many(f.asset)}`);
  if (f.result) parts.push(pick(RESULT_FILTERS, f.result));
  if (f.type) parts.push(`Loại lệnh ${pick(TYPE_FILTERS, f.type)}`);
  if (f.grade) parts.push(pick(GRADE_FILTERS, f.grade));
  if (f.setupError) parts.push(ERROR_FILTERS.some((o) => o.id === f.setupError) ? pick(ERROR_FILTERS, f.setupError) : errName(f.setupError));
  if (f.skill) {
    const s = (skills || []).find((x) => x.id === f.skill);
    parts.push(SKILL_FILTERS.some((o) => o.id === f.skill) ? pick(SKILL_FILTERS, f.skill) : s ? `Kỹ năng "${skillLabel(s)}"` : "Kỹ năng đã xóa");
  }
  if (f.rrFrom || f.rrTo) parts.push(`RR ${f.rrFrom || "…"} → ${f.rrTo || "…"}`);
  if (f.score) parts.push(`Điểm ${pick(SCORE_FILTERS, f.score)}`);
  if (f.review) parts.push(`Nhìn lại: ${pick(REVIEW_FILTERS, f.review)}`);
  if (f.mistake) parts.push(`Lỗi: ${pick(MISTAKE_FILTERS, f.mistake)}`);
  if (f.checklist) parts.push(`Checklist ${pick(CHECKLIST_FILTERS, f.checklist)}`);
  if (f.variant) parts.push(pick(VARIANT_FILTERS, f.variant));
  if (f.homeRun) parts.push(pick(HOMERUN_FILTERS, f.homeRun));
  if (f.hasLesson) parts.push(pick(LESSON_FILTERS, f.hasLesson));
  if (f.issue) parts.push(pick(ISSUE_FILTERS, f.issue));
  if (f.completion) parts.push(`Tiến độ ${pick(COMPLETION_FILTERS, f.completion)}`);
  return parts.length ? parts.join(" · ") : "Không lọc gì — hiện mọi lệnh";
}

