// Gắn ảnh chụp vào lệnh ngay ở trang Nhật ký, khỏi mở form (hộp chọn lệnh: components/ShotPaste.jsx).
// Mỗi lệnh có hai ô ảnh: lúc vào và lúc thoát. Một ô có link (entryLink / exitLink) hoặc ảnh tải lên (entryImage /
// exitImage) là đủ, đếm y như thanh tiến độ của form (tradeCompletionFields).
import { computeResult, dateKey, isFieldMissing } from "./helpers.js";
import { imageFromLink } from "./printTrades.js";

const SLOTS = [
  { id: "entry", label: "Ảnh lúc vào", missing: (t) => isFieldMissing(t, "entryVisual") },
  // Lệnh còn chạy thì chưa có gì để chụp lúc thoát.
  { id: "exit", label: "Ảnh lúc thoát", missing: (t) => isFieldMissing(t, "exitVisual") && (!!t.exitDate || computeResult(t).status === "closed") },
];
export const missingShots = (t) => SLOTS.filter((s) => s.missing(t));

// Lệnh còn thiếu ảnh, mới nhất ở trên: vừa chụp xong thì gần như luôn là lệnh vừa đóng hay vừa vào.
export function tradesMissingShots(trades) {
  const at = (t) => `${dateKey(t)} ${(t.exitDate ? t.exitTime : t.entryTime) || ""}`;
  return (trades || []).filter((t) => t && t.id && missingShots(t).length)
    .sort((a, b) => at(b).localeCompare(at(a)) || (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
}

// Chỉ nhận khi cả đoạn chữ là đúng một link ảnh: dán chữ khác ở trang Nhật ký thì không được bật hộp lên.
export function shotLink(text) {
  const s = String(text || "").trim();
  return /^https?:\/\/\S+$/i.test(s) && imageFromLink(s) ? s : "";
}
// Thứ vừa dán: { link } hoặc { file } (chụp màn hình rồi dán thẳng), không phải ảnh thì null.
export function shotFromClipboard(data) {
  if (!data) return null;
  const link = shotLink(data.getData("text/plain"));
  if (link) return { link };
  const file = [...(data.files || [])].find((f) => /^image\//.test(f.type));
  return file ? { file } : null;
}

// Tên ô sẽ điền. Ô đã có ảnh thì trả "": không bao giờ đè ảnh có sẵn.
export const shotField = (t, slot, shot) => (t && missingShots(t).some((s) => s.id === slot) ? `${slot}${shot.link ? "Link" : "Image"}` : "");
