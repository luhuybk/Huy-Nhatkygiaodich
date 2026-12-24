import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn(
    "Thiếu VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. " +
    "Tạo file .env (xem .env.example) trước khi chạy app."
  );
}

// Máy ngủ dậy mà mạng chưa có: không làm mới được phiên đăng nhập thì thư viện vẫn hỏi máy chủ với tư cách KHÁCH chừng một phút, và
// máy chủ trả "không có dòng nào". Hiểu nhầm là chưa có dữ liệu thì lần lưu sau đè khối rỗng lên khối thật, nên coi luôn là lỗi.
const guest = `Bearer ${supabaseAnonKey}`;
const ask = (url, init) => (String(url.url || url).includes("/rest/v1/") && new Headers(init && init.headers).get("Authorization") === guest
  ? Promise.resolve(new Response('{"message":"mất phiên đăng nhập"}', { status: 401, headers: { "content-type": "application/json" } }))
  : fetch(url, init));

export const supabase = createClient(supabaseUrl || "", supabaseAnonKey || "", { global: { fetch: ask } });
