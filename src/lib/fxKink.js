// Gấp khúc lúc khớp lệnh — nhãn trên bảng "Cảnh báo gấp khúc" của chỉ báo Xu Hướng Tự Động · CS (23/12/2026).
//   🟡 Gấp ngược       đường sức mạnh của đồng đang đi theo Cấu trúc thì quay ngược lại
//   🎯 Tiếp xu hướng   đang hồi ngược Cấu trúc thì quay lại đi tiếp
// Máy Mac tính đúng phút khớp, theo khung của lệnh; số nằm trong trade.fxAuto (lib/fxAuto.js), không có ô điền tay. Lệnh không
// vào bằng MT5 thì không có số, trừ lệnh ghi tay trước 29/10/2026 đã được tính bù theo giờ vào: mọi hàm ở đây trả null / "".
import { autoOf, tfKey } from "./fxAuto.js";

const NAME = { "🟡": "gấp ngược", "🎯": "tiếp xu hướng" };

// [Base, Quote] mỗi đồng { code, tag: "🟡" | "🎯" | "", age: số nến từ đỉnh / đáy, push: +1 đẩy cặp theo chiều lệnh, −1 ngược chiều }
export function fxKink(t) {
  const a = autoOf(t);
  if (!a || a.b.length < 5 || a.tf !== tfKey(t.timeframe)) return null;
  const s = t.direction === "sell" ? -1 : 1;
  const coin = (code, [ct, , , dir, age], side) => ({ code, tag: !dir ? "" : dir === ct ? "🎯" : "🟡", age, push: dir ? dir * side : 0 });
  return [coin(a.pair.base, a.b, s), coin(a.pair.quote, a.q, -s)];
}

export function fxKinkText(t) {
  const k = fxKink(t);
  if (!k) return "";
  return k.filter((c) => c.tag).map((c) => `${c.code} ${c.tag} ${NAME[c.tag]} ${c.age} nến (${c.push > 0 ? "thuận" : "chống"} lệnh)`).join(" · ") || "không đồng nào";
}

// Hai cách gom lệnh cho trang "Gấp khúc (FX)"; thứ tự trong danh sách là thứ tự dòng trên bảng
const NONE = "Không gấp khúc";
export const KINK_KINDS = [NONE, "🟡 Gấp ngược, 1 đồng", "🟡 Gấp ngược, cả 2 đồng", "🎯 Tiếp xu hướng, 1 đồng", "🎯 Tiếp xu hướng, cả 2 đồng", "🟡 + 🎯 mỗi đồng một kiểu"];
export function kinkKindOf(t) {
  const k = fxKink(t);
  if (!k) return null;
  const n = (tag) => k.filter((c) => c.tag === tag).length;
  const back = n("🟡"), on = n("🎯");
  return KINK_KINDS[back && on ? 5 : back || (on ? on + 2 : 0)];
}

export const KINK_SIDES = [NONE, "Gấp chống lệnh", "Gấp thuận lệnh", "Hai đồng bù nhau"];
export function kinkSideOf(t) {
  const k = fxKink(t);
  if (!k) return null;
  const push = k[0].push + k[1].push;
  return KINK_SIDES[push < 0 ? 1 : push > 0 ? 2 : k[0].tag ? 3 : 0];
}
