// Hình chụp TradingView là chart của mã nào, chụp lúc nào: web nhật ký hỏi ngay lúc dán link để báo nếu dán nhầm hình của mã khác.
// Tên mã nằm ở tiêu đề trang tradingview.com/x/<mã hình>/ ("SAXO:EURAUD Chart Image by …"), trang này không cho web khác đọc nên hàm đọc hộ.
// Giờ chụp là Last-Modified của tệp ảnh.
//   POST { ids: ["D3DJw7v8", …] } → { shots: { D3DJw7v8: { sym: "SAXO:EURAUD", at: 1789053813000 } } }
//   { gone: true } = link đó không có hình. Mã hình vắng mặt trong câu trả lời = lần này chưa đọc được, web im chứ không báo bừa.
// Chỉ nhận người đã đăng nhập (hàm tự kiểm nên deploy kèm --no-verify-jwt như các hàm khác). Không đọc, không ghi gì trong nhật ký.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const MAX_IDS = 30;
const WAIT_MS = 8000;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-allow-methods": "POST, OPTIONS",
};
type Shot = { sym: string; at: number } | { gone: true };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...CORS } });
const get = (url: string, init: RequestInit = {}) => fetch(url, { ...init, signal: AbortSignal.timeout(WAIT_MS) });

// Khoá công khai của web (không phải phiên đăng nhập của ai) thì máy chủ đăng nhập trả lỗi, nên cũng bị từ chối ở đây.
async function signedIn(req: Request): Promise<boolean> {
  const authorization = req.headers.get("authorization") || "";
  if (!/^Bearer \S+$/i.test(authorization)) return false;
  const res = await get(`${SUPABASE_URL}/auth/v1/user`, { headers: { authorization, apikey: ANON_KEY } });
  await res.body?.cancel();
  return res.ok;
}

// Tiêu đề nằm ngay đầu trang: đọc tới đó là dừng, khỏi tải hết 65 KB.
async function headOf(res: Response): Promise<string> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let s = "";
  while (s.length < 65536 && !s.includes("</title>")) {
    const { done, value } = await reader.read();
    if (done) break;
    s += dec.decode(value, { stream: true });
  }
  reader.cancel().catch(() => {});
  return s;
}

async function readShot(id: string): Promise<Shot | null> {
  const [page, file] = await Promise.all([
    get(`https://www.tradingview.com/x/${id}/`, { headers: { "user-agent": UA } }).then(async (r) => ({ status: r.status, head: await headOf(r) })),
    get(`https://s3.tradingview.com/snapshots/${id[0].toLowerCase()}/${id}.png`, { method: "HEAD" })
      .then((r) => ({ status: r.status, at: Date.parse(r.headers.get("last-modified") || "") || 0 }), () => ({ status: 0, at: 0 })),
  ]);
  if (page.status === 404 && (file.status === 403 || file.status === 404)) return { gone: true };
  const sym = (/<title>\s*(\S+) Chart Image by /.exec(page.head) || [])[1];
  if (!sym) console.warn(`${id}: trang hình trả ${page.status}, không thấy tên mã`);
  return sym ? { sym: sym.replace(/&amp;/g, "&"), at: file.at } : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Chỉ nhận POST" }, 405);
  if (!await signedIn(req).catch(() => false)) return json({ error: "Cần đăng nhập" }, 401);
  const body = await req.json().catch(() => null) as { ids?: unknown } | null;
  const ids = [...new Set(Array.isArray(body?.ids) ? body.ids : [])].filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9]{6,12}$/.test(x)).slice(0, MAX_IDS);
  if (!ids.length) return json({ error: "Thiếu mã hình" }, 400);
  const shots: Record<string, Shot> = {};
  await Promise.all(ids.map(async (id) => {
    const s = await readShot(id).catch((e) => { console.warn(`${id}: ${e}`); return null; });
    if (s) shots[id] = s;
  }));
  return json({ shots });
});
