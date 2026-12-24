// Gom lệnh có lỗi cho trang Lỗi tốn bao nhiêu R và khối Lỗi ở Báo cáo tuần / tháng. Lệnh nào có lỗi, lỗi gì thì hỏi đúng
// thẻ "Có lỗi" của Nhật ký (lib/tradeTypes.js), để mọi trang ra cùng một số.
import { dateKey, monthKey, periodEnd, shiftPeriod } from "./helpers.js";
import { hasR, perfRows } from "./groupPerf.js";

export const sumR = (items) => items.reduce((s, x) => s + (hasR(x) ? x.r.rr : 0), 0);
export const hasKind = (x, key) => x.kinds.some((k) => k.key === key);
export const onlySelf = (x) => x.kinds.length > 0 && x.kinds.every((k) => k.self);

// closed = [{ t, r }] của closedOf, tagsOf = hàm của useTradeTags. Thêm kinds vào từng lệnh, rỗng là không có lỗi.
export const markMistakes = (closed, tagsOf) => closed.map((x) => ({ ...x, kinds: (tagsOf(x.t).find((g) => g.id === "D") || {}).kinds || [] }));

// Mỗi loại lỗi một dòng, tốn nhất đứng đầu. Lệnh dính hai lỗi thì nằm ở cả hai dòng.
export function kindRows(marked) {
  const of = new Map(marked.map((x) => [x.t, x.kinds]));
  const info = new Map(marked.flatMap((x) => x.kinds.map((k) => [k.key, k])));
  return perfRows(marked, (t) => of.get(t).map((k) => k.key))
    .map((r) => ({ ...r, ...info.get(r.key) }))
    .sort((a, b) => a.totalR - b.totalR || b.n - a.n);
}

// Từng tháng: all = mọi lệnh đã đóng, items = lệnh có lỗi. Mới nhất trước, lệnh không ghi ngày nào nằm cuối.
export function mistakeMonths(marked) {
  const m = new Map();
  marked.forEach((x) => {
    const key = monthKey(dateKey(x.t));
    if (!m.has(key)) m.set(key, { key, all: 0, items: [] });
    m.get(key).all += 1;
    if (x.kinds.length) m.get(key).items.push(x);
  });
  return [...m.values()].map((r) => ({ ...r, totalR: sumR(r.items), nR: r.items.filter(hasR).length })).sort((a, b) => b.key.localeCompare(a.key));
}

export const BACK = 3; // so với mấy kỳ trước
// Lỗi của một tuần / tháng đặt cạnh các kỳ liền trước. seen = dính ở mấy kỳ, tính cả kỳ này. Lệnh mới tự chấm thấp mà chưa ghi
// sai ở đâu thì gom một dòng cuối, không xé ra từng trụ sao.
export function periodMistakes(marked, mode, from) {
  const spans = Array.from({ length: BACK + 1 }, (_, i) => { const a = shiftPeriod(mode, from, -i); return [a, periodEnd(mode, a)]; });
  const parts = spans.map(([a, b]) => marked.filter((x) => { const d = dateKey(x.t); return d && d >= a && d <= b; }));
  const row = (base, test) => {
    const hits = parts.map((p) => p.filter(test));
    return { ...base, items: hits[0], nR: hits[0].filter(hasR).length, totalR: sumR(hits[0]), before: hits.slice(1).flat(), seen: hits.filter((h) => h.length).length };
  };
  const rows = kindRows(parts[0].map((x) => ({ ...x, kinds: x.kinds.filter((k) => !k.self) }))).map((r) => row(r, (x) => hasKind(x, r.key)));
  const self = row({ key: "self", self: true, name: "Tự chấm thấp, chưa ghi sai ở đâu" }, onlySelf);
  return { all: parts[0], bad: parts[0].filter((x) => x.kinds.length), rows: self.items.length ? [...rows, self] : rows };
}
