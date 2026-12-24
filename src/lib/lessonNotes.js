// Trang Bài học đọc thẳng các ghi chú đã viết trong lệnh: câu bài học chưa có bài riêng (nhóm "Ghi trong lệnh") và tìm chữ trong
// mọi ghi chú của lệnh. Chỉ đọc, không chép gì khi mở trang: bài học chỉ ra đời khi bấm "Thành bài học".
import { NOTE_FIELDS } from "./binder.js";
import { dateKey, emptyLesson, foldText, LESSON_MAX_IMAGES, partialExitsOf, reviewEntries, tradeImageShots, tradeIssues, uid } from "./helpers.js";

// Nhận xét setup là lựa chọn có sẵn, không phải chữ tự viết. Ba ô có nút tick thì bỏ tick rồi mở lệnh ra không còn thấy chữ, nên
// cũng không tìm trong đó.
const FIELDS = NOTE_FIELDS.filter(([f]) => f !== "setupNote").map(([f, label]) => [f, label.replace(/^[^\p{L}]+/u, "")]);
const SHOWN_IF = { lessonNote: "hasLesson", homeRunNote: "homeRun", setupVariantNote: "setupVariant" };

const BULLET = /^\s*(?:[•*–—☐☑-]+\s+)*/; // phải có khoảng trắng theo sau, không thì "-1R" mất dấu trừ
const isBare = (line) => /^[\s•*–—☐☑-]*$/.test(line);

// Bỏ các dòng trống hoặc chỉ có dấu đầu dòng ở hai đầu, chữ bên trong giữ nguyên. Cả ghi chú chỉ có một dòng thì bỏ luôn dấu đầu dòng.
export function tidyNote(text) {
  const lines = String(text || "").split("\n");
  while (lines.length && isBare(lines[0])) lines.shift();
  while (lines.length && isBare(lines[lines.length - 1])) lines.pop();
  return (lines.length === 1 ? lines[0].replace(BULLET, "") : lines.join("\n")).trimEnd();
}

export function tradeNotes(t) {
  return [
    ...FIELDS.filter(([f]) => !SHOWN_IF[f] || t[SHOWN_IF[f]]).map(([f, label]) => [label, t[f]]),
    ...partialExitsOf(t).map((x) => ["Chốt bớt", x.note]),
    ...tradeIssues(t).flatMap((x) => [["Vấn đề", x.what], ["Cách xử lý", x.fix]]),
    ...reviewEntries(t).map((x) => ["Nhìn lại", x.note]),
  ].map(([label, text]) => ({ label, text: tidyNote(text) })).filter((x) => x.text);
}

// Dòng đầu tiên có chữ tìm, cắt gọn quanh chỗ đó: [phần trước, đúng chữ đó trong câu gốc, phần sau].
function around(text, find, len) {
  for (const raw of text.split("\n")) {
    const line = raw.normalize("NFC").replace(BULLET, "").trimEnd();
    const i = find(line);
    if (i < 0) continue;
    if (foldText(line).length !== line.length) return [line, "", ""]; // có ký tự lạ làm lệch vị trí thì thôi tô đậm
    const a = line.slice(0, i), b = line.slice(i + len);
    return [
      a.length > 80 ? `…${a.slice(-70).replace(/^\S*\s/, "")}` : a,
      line.slice(i, i + len),
      b.length > 160 ? `${b.slice(0, 150).replace(/\s\S*$/, "")}…` : b,
    ];
  }
  return null;
}

// index = [{ t, notes: tradeNotes(t) }]. Trả [{ t, hits: [{ label, parts }] }], lệnh mới nhất trước; null = chưa gõ gì đáng tìm.
export function searchNotes(index, q, find) {
  const len = foldText(q).trim().length;
  if (len < 2) return null;
  return index
    .map(({ t, notes }) => ({ t, hits: notes.map((n) => ({ label: n.label, parts: around(n.text, find, len) })).filter((h) => h.parts) }))
    .filter((x) => x.hits.length)
    .sort((a, b) => dateKey(b.t).localeCompare(dateKey(a.t)));
}

// Câu bài học viết trong lệnh mà chưa bài nào gắn với lệnh đó. Cùng tên trường với bài học để lọc chung một hàm với trang.
export function pendingNotes(trades, lessons) {
  const done = new Set((lessons || []).map((n) => n && n.tradeId).filter(Boolean));
  return (trades || []).filter((t) => t && t.hasLesson && !done.has(t.id))
    .map((t) => ({ t, setup: t.setup || "", symbol: t.symbol, date: dateKey(t), title: t.code || "", content: tidyNote(t.lessonNote) }))
    .filter((x) => x.content);
}

// Bài gắn với lệnh, điền sẵn chữ và ảnh. Nhiều dòng thì dòng đầu làm tiêu đề, phần còn lại làm nội dung; chỉ có một dòng thì để
// trống tiêu đề (thẻ và bản in tự lấy từ nội dung), khỏi hiện lặp đúng câu vừa đọc.
export function lessonFromTrade(t, level) {
  const note = tidyNote(t.lessonNote);
  const [head, ...rest] = note.split("\n");
  let title = rest.length ? head.replace(BULLET, "").trim() : "";
  let content = rest.length ? tidyNote(rest.join("\n")) : note;
  if (title.length > 90) { // dòng đầu quá dài: tiêu đề chỉ lấy một khúc nên nội dung phải giữ cả câu
    const end = title.lastIndexOf(" ", 88);
    title = `${title.slice(0, end > 40 ? end : 88).replace(/[\s.,;:-]+$/, "")}…`;
    content = note;
  }
  // Vào và thoát chung một ảnh thì lấy một lần. Quá số ảnh cho phép thì bỏ bớt ảnh giữa đường, giữ ảnh vào và ảnh thoát.
  const shots = tradeImageShots(t).filter((s, i, all) => all.findIndex((x) => x.image === s.image && x.link === s.link) === i);
  const main = shots.filter((s) => s.key === "entry" || s.key === "exit");
  const keep = [...main, ...shots.filter((s) => !main.includes(s))].slice(0, LESSON_MAX_IMAGES);
  return {
    ...emptyLesson(dateKey(t)), id: uid(), symbol: t.symbol || "", tradeId: t.id, level, title, content,
    images: shots.filter((s) => keep.includes(s)).map((s) => ({ link: s.link || "", image: s.image || "" })),
  };
}
