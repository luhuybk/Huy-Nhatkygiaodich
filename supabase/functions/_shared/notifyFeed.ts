// Hộp thông báo trên web (trang "Thông báo" → tab Hộp thông báo, 18/12/2026): mỗi tin bot gửi Telegram thành công
// được chép thêm một bản vào app_data "notifyFeed:<nguồn>" (mỗi hàm một key riêng để hai hàm chạy cùng lúc không
// ghi đè nhau). Web đọc mọi key "notifyFeed:%", gộp, chia theo loại (cat) — xem src/lib/notifyFeed.js.
//
// Loại (cat): von = tài khoản · vốn · rủi ro, sl = dời SL, tin = tin tức · tránh vào lệnh, lenh = lệnh vào / đóng,
// canhbao = cảnh báo giá · setup, viec = nhắc việc · nhật ký, he = hệ thống (sao lưu, lỗi…).

export const NOTIFY_PREFIX = "notifyFeed:";
const KEEP_DAYS = 30;
const KEEP_MAX = 400;

export type NotifyItem = { id: string; at: number; cat: string; title: string; text: string; src: string };

// Nhận loại từ dòng tiêu đề của tin (các tin của bot đều có dạng "<icon> TIÊU ĐỀ" ở 1–2 dòng đầu).
const RULES: [RegExp, string][] = [
  [/BẬC VỐN|MỨC ĐI VỐN|SỤT VỐN|RỦI RO|DRAWDOWN|KÉT/i, "von"],
  [/KHÔNG VÀO LỆNH|TIN LỚN|EARNINGS|⛔|📰/i, "tin"],
  [/DỜI SL|CHƯA BÁO SL|BÁO LẠI SL|CHƯA CÓ SL|KÉO SL|\bSL\b.*(HOÀ VỐN|THEO NẾN)|KIỂM CP VN/i, "sl"],
  [/📥|📤|VÀO LỆNH|ĐÓNG LỆNH|KHỚP|LỆNH MỚI|DNSE/i, "lenh"],
  [/KIỂM TRA SETUP|SYMBOL THEO DÕI|CẢNH BÁO|ALERT|📈|📉|🔔 .*GIÁ/i, "canhbao"],
  [/NHẮC NHỞ|CHƯA ĐIỀN|ĐỐI CHIẾU|TỔNG KẾT|TIN SÁNG|NHẬT KÝ/i, "viec"],
  [/SAO LƯU|LỖI|EA IM|MẤT KẾT NỐI/i, "he"],
];

export function notifyTitle(text: string) {
  const lines = String(text || "").split("\n").map((l) => l.replace(/^[\s⠀]+/, "").trim()).filter(Boolean);
  return (lines[0] || "").slice(0, 120);
}

export function notifyCat(text: string, fallback = "he") {
  const head = String(text || "").split("\n").filter((l) => l.replace(/[\s⠀]/g, "")).slice(0, 2).join(" ");
  for (const [re, cat] of RULES) if (re.test(head)) return cat;
  return fallback;
}

// Gom tin trong một lượt chạy rồi ghi một lần. `cat` để trống thì tự nhận theo tiêu đề.
export function notifyBuffer(src: string, fallback = "he") {
  const items: NotifyItem[] = [];
  return {
    items,
    add(text: string, cat?: string) {
      if (!text) return;
      const at = Date.now();
      items.push({
        id: `${src}-${at}-${Math.random().toString(36).slice(2, 7)}`, at, src,
        cat: cat || notifyCat(text, fallback), title: notifyTitle(text), text: String(text).slice(0, 3500),
      });
    },
  };
}

// deno-lint-ignore no-explicit-any
export async function notifyFlush(supabase: any, userId: string, src: string, items: NotifyItem[]) {
  if (!userId || !items.length) return;
  try {
    const key = `${NOTIFY_PREFIX}${src}`;
    const { data, error } = await supabase.from("app_data").select("value").eq("user_id", userId).eq("key", key).maybeSingle();
    // Đọc lỗi mà vẫn ghi thì hộp thư 30 ngày chỉ còn tin của lượt này — thà mất tin lượt này trong hộp thư (Telegram vẫn có).
    if (error) { console.error("notifyFlush: đọc lỗi, không ghi", key, error); return; }
    const old = Array.isArray(data?.value) ? (data.value as NotifyItem[]) : [];
    const cut = Date.now() - KEEP_DAYS * 86400000;
    const value = [...old, ...items].filter((x) => x && x.at >= cut).slice(-KEEP_MAX);
    await supabase.from("app_data").upsert(
      { user_id: userId, key, value, updated_at: new Date().toISOString() },
      { onConflict: "user_id,key" },
    );
  } catch (e) {
    console.error("notifyFlush", e);
  }
}
