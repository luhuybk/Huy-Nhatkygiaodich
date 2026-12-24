// Bot chạy mất vài giây tới cả phút (gửi từng tin một). Trong lúc đó web hoặc một nút Telegram có thể vừa ghi vào đúng ô mà bot
// sắp ghi; ghi cả khối đọc lúc đầu lượt là xoá phần của họ. Hàm này đọc lại ngay trước khi ghi, để `change` đắp riêng phần của
// bot lên bản mới nhất, và chỉ ghi khi chưa ai chen vào giữa; có người chen thì đọc lại rồi làm lại.
// `change` có thể được gọi mấy lần. Trả true khi máy chủ đã nhận.
// deno-lint-ignore no-explicit-any
export async function patchRow(supabase: any, userId: string, key: string, change: (cur: any) => unknown): Promise<boolean> {
  for (let i = 0; i < 5; i++) {
    const { data, error } = await supabase.from("app_data").select("value, updated_at").eq("user_id", userId).eq("key", key).maybeSingle();
    if (!error) {
      const row = { value: change(data?.value), updated_at: new Date().toISOString() };
      const table = supabase.from("app_data");
      const done = data
        ? await table.update(row).eq("user_id", userId).eq("key", key).eq("updated_at", data.updated_at).select("key")
        : await table.upsert({ user_id: userId, key, ...row }, { onConflict: "user_id,key", ignoreDuplicates: true }).select("key");
      if (!done.error && (done.data || []).length) return true;
    }
    await new Promise((r) => setTimeout(r, 200 * (i + 1)));
  }
  console.error("patchRow: chưa ghi được", key);
  return false;
}
