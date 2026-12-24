// Gấp khúc lúc khớp lệnh — nhãn trên bảng "Cảnh báo gấp khúc" của chỉ báo Xu Hướng Tự Động · CS (23/12/2026).
//   🟡 Gấp ngược   đường sức mạnh của đồng đang đi theo Cấu trúc thì quay ngược lại
//   🎯 Gấp thuận   đang hồi ngược Cấu trúc thì quay lại đi tiếp (chỉ báo ghi "Tiếp xu hướng")
// Máy Mac tính đúng phút khớp, theo khung của lệnh; số nằm trong trade.fxAuto (lib/fxAuto.js). Từ 24/12/2026 bấm được ngay ở
// mục 1 của form: chọn khác máy, hoặc lệnh không có số máy, thì ghi ở fxCond.b.gk / fxCond.q.gk (−1 ngược, 1 thuận, 0 không
// gấp). Không ghi gì = theo máy.
//
// ĐIỂM: mỗi đồng ±2 như chữ chìm của chỉ báo, nhưng quy về lệnh (+ ủng hộ, − chống), và tính theo CHIỀU đồng đó vừa quay chứ
// không theo tên nhãn. Buy mà Base và Quote cùng Tăng, Quote gấp ngược tức là Quote yếu đi → cặp dễ lên → +2.
// Điểm này đứng riêng, KHÔNG cộng vào Điểm cấu trúc (ĐCT) của lệnh.
import { autoOf, tfKey } from "./fxAuto.js";
import { fxCondOf, fxPairOf, fxScore, signed } from "./fxStrength.js";
import { structureScoreNumber } from "./constants.js";

export const KINK_POINT = 2;
export const KINK_MARKS = [{ v: 0, label: "Không" }, { v: -1, label: "🟡 Gấp ngược" }, { v: 1, label: "🎯 Gấp thuận" }];
const isMark = (v) => v === 1 || v === 0 || v === -1;
const TAG = { "-1": "🟡", 0: "", 1: "🎯" };
const NAME = { "-1": "gấp ngược", 0: "không gấp", 1: "gấp thuận" };
export const sideName = (t) => (t.direction === "sell" ? "Sell" : "Buy");

// [Base, Quote], mỗi đồng:
//   kind   −1 gấp ngược · 1 gấp thuận · 0 không gấp · null chưa biết (không có số máy, bạn cũng chưa bấm)
//   dir    đồng đó vừa quay lên 1 / xuống −1; 0 = không gấp, hoặc có gấp mà chưa chọn Cấu trúc nên chưa biết chiều
//   points điểm quy về lệnh · age số nến từ đỉnh / đáy (chỉ khi theo số máy) · auto nhãn máy đọc, null = máy không có số
//   hand   true = bạn tự bấm
// Trả null khi cả hai đồng đều chưa biết.
export function fxKink(t) {
  const pair = fxPairOf(t && t.symbol);
  if (!pair) return null;
  const a = autoOf(t);
  const m = a && a.b.length >= 5 && a.q.length >= 5 && a.tf === tfKey(t.timeframe) ? a : null;
  const fc = fxCondOf(t) || {};
  const s = t.direction === "sell" ? -1 : 1;
  const coins = [["b", pair.base, s], ["q", pair.quote, -s]].map(([key, code, side]) => {
    const box = fc[key] || {};
    const [mct, , , mdir, mage] = m ? m[key] : [0, 0, 0, 0, 0];
    const ct = box.ct || mct; // "ngược / thuận" là so với Cấu trúc đang hiện cùng dòng; để trống hay Ngang thì lấy của máy
    const auto = !m ? null : !mdir ? 0 : mdir === ct ? 1 : -1;
    const hand = isMark(box.gk);
    const kind = hand ? box.gk : auto;
    const dir = !kind ? 0 : hand && kind !== auto ? kind * (ct || 0) : mdir;
    return { key, code, kind, tag: TAG[kind] || "", dir, points: dir * side * KINK_POINT, age: kind && kind === auto ? mage : 0, auto, hand };
  });
  return coins.some((c) => c.kind !== null) ? coins : null;
}

export function fxKinkPoints(t) {
  const k = fxKink(t);
  return k ? k[0].points + k[1].points : null;
}

export const kinkName = (c) => `${c.tag} ${NAME[c.kind]}`;
const leanText = (n, t) => (n > 0 ? `ủng hộ lệnh ${sideName(t)}` : `chống lệnh ${sideName(t)}`);
// "Quay xuống từ 3 nến trước → ủng hộ lệnh Buy"
export function kinkWhy(c, t) {
  if (!c.kind) return "";
  if (!c.dir) return "Cần Cấu trúc Tăng hoặc Giảm ở trên thì mới tính được điểm";
  return `Quay ${c.dir > 0 ? "lên" : "xuống"}${c.age ? ` từ ${c.age} nến trước` : ""} → ${leanText(c.points, t)}`;
}

// Câu cộng lại: { points, text, total } — total = ĐCT tính cả gấp khúc (số ở chữ chìm trên chart), null nếu lệnh đi ngược điểm cặp.
export function kinkSum(t) {
  const k = fxKink(t);
  const on = k ? k.filter((c) => c.kind && c.dir) : [];
  if (!on.length) return null;
  const points = fxKinkPoints(t);
  const sc = fxScore(t);
  const dct = structureScoreNumber(t.structureScore);
  return {
    points,
    text: points ? leanText(points, t) : "hai đồng bù nhau",
    dct, total: points && dct !== null && sc && (sc.aligned.pair > 0 || dct === 0) ? dct + points : null,
  };
}

// Một dòng cho tệp CSV và tờ in: "EUR 🟡 gấp ngược 3 nến −2 · GBP 🟡 gấp ngược 3 nến +2 → 0, hai đồng bù nhau"
export function fxKinkText(t) {
  const k = fxKink(t);
  if (!k) return "";
  const on = k.filter((c) => c.kind);
  if (!on.length) return "không đồng nào";
  const sum = kinkSum(t);
  const each = on.map((c) => `${c.code} ${kinkName(c)}${c.age ? ` ${c.age} nến` : ""}${on.length > 1 && c.dir ? ` ${signed(c.points)}` : ""}`).join(" · ");
  return sum ? `${each} → ${signed(sum.points)}, ${sum.text}` : each;
}

// Hai cách gom lệnh cho trang "Gấp khúc (FX)"; thứ tự trong danh sách là thứ tự dòng trên bảng
const NONE = "Không gấp khúc";
export const KINK_KINDS = [NONE, "🟡 Gấp ngược, 1 đồng", "🟡 Gấp ngược, cả 2 đồng", "🎯 Gấp thuận, 1 đồng", "🎯 Gấp thuận, cả 2 đồng", "🟡 + 🎯 mỗi đồng một kiểu"];
export function kinkKindOf(t) {
  const k = fxKink(t);
  if (!k) return null;
  const n = (kind) => k.filter((c) => c.kind === kind).length;
  const back = n(-1), on = n(1);
  return KINK_KINDS[back && on ? 5 : back || (on ? on + 2 : 0)];
}

export const KINK_SIDES = [NONE, "Điểm trừ: chống lệnh", "Điểm cộng: ủng hộ lệnh", "Hai đồng bù nhau"];
export function kinkSideOf(t) {
  const k = fxKink(t);
  if (!k) return null;
  if (k.some((c) => c.kind && !c.dir)) return null; // có gấp mà chưa chọn Cấu trúc: chưa biết cộng hay trừ
  const sum = kinkSum(t);
  return KINK_SIDES[!sum ? 0 : sum.points < 0 ? 1 : sum.points > 0 ? 2 : 3];
}
