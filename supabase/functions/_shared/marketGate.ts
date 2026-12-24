// Cổng thị trường chung tính sẵn theo từng phiên (24/12/2026) → app_data "marketGateLog".
// Web đọc sổ này để tự điền hai nút Trên / Dưới EMA21 và 2 món vĩ mô cho lệnh cổ phiếu — xem src/lib/gateAuto.js.
//
// Công thức chép từ Ghost Mode V3 bản 47 (tradingview/_cdp/bak_ghost_v47.pine), tính trên nến NGÀY ĐÃ ĐÓNG:
//   · Chỉ số trên / dưới EMA21 có vùng đệm 0,5%: chỉ đổi bên khi giá đóng cửa vượt hẳn EMA21 ±0,5%.
//   · Món vĩ mô: EMA21 hôm đó so với EMA21 của 12 phiên trước. Tín dụng (HYG/IEF) và S&P 500 dốc LÊN là thuận,
//     DXY dốc XUỐNG là thuận.
// Sửa công thức ở Ghost thì sửa cả ở đây. Nguồn giá: Yahoo (S&P 500, HYG, IEF, DXY), VNDirect rồi Entrade (VN-Index).
// Nến của phiên đang chạy bị bỏ: sổ chỉ chứa phiên đã chốt, nên lệnh vào hôm nay đọc phiên liền trước — không nhìn trước.
export const GATE_LOG_KEY = "marketGateLog";
const EMA_LEN = 21;
const LOOKBACK = 12;
const BUFFER = 0.005;
const WARMUP = 80; // số nến đầu bỏ đi cho EMA ổn định
const KEEP = 520; // ~2 năm phiên
const HEADERS = { "user-agent": "nhat-ky/1.0" };

export type Bar = { d: string; c: number };
// us["2026-12-23"] = [S&P trên EMA21, S&P EMA21 dốc lên, tín dụng dốc lên, DXY dốc xuống, S&P cách EMA21 (%)]
// vn["2026-12-23"] = [VN-Index trên EMA21, VN-Index cách EMA21 (%)]
export type GateLog = { v: 1; at: number; us: Record<string, number[]>; vn: Record<string, number[]> };

const dayOf = (sec: number, offsetSec: number) => new Date((sec + offsetSec) * 1000).toISOString().slice(0, 10);
const weekend = (d: string) => { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); return w === 0 || w === 6; };
const sorted = (m: Map<string, number>): Bar[] => [...m].map(([d, c]) => ({ d, c })).sort((a, b) => (a.d < b.d ? -1 : 1));

async function getJson(url: string) {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`${res.status} ${new URL(url).host}`);
  return await res.json();
}

async function yahoo(sym: string): Promise<Bar[]> {
  let err: unknown = new Error("chưa thử");
  for (const host of ["query1", "query2"]) {
    try {
      const j = await getJson(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=2y&interval=1d`);
      const r = j?.chart?.result?.[0];
      const ts: number[] = r?.timestamp || [];
      const cl: (number | null)[] = r?.indicators?.quote?.[0]?.close || [];
      const off = Number(r?.meta?.gmtoffset) || 0;
      const m = new Map<string, number>();
      ts.forEach((t, i) => { const c = cl[i]; const d = dayOf(t, off); if (typeof c === "number" && c > 0 && !weekend(d)) m.set(d, c); });
      if (m.size > WARMUP + 40) return sorted(m);
      err = new Error(`${sym}: chỉ có ${m.size} nến`);
    } catch (e) { err = e; }
  }
  throw err;
}

async function vnIndex(): Promise<Bar[]> {
  const to = Math.floor(Date.now() / 1000);
  const from = to - 86400 * 760;
  let err: unknown = new Error("chưa thử");
  for (const url of [
    `https://dchart-api.vndirect.com.vn/dchart/history?resolution=D&symbol=VNINDEX&from=${from}&to=${to}`,
    `https://services.entrade.com.vn/chart-api/v2/ohlcs/index?from=${from}&to=${to}&symbol=VNINDEX&resolution=1D`,
  ]) {
    try {
      const j = await getJson(url);
      const ts: number[] = j?.t || [];
      const cl: number[] = j?.c || [];
      const m = new Map<string, number>();
      ts.forEach((t, i) => { const c = Number(cl[i]); const d = dayOf(Number(t), 7 * 3600); if (c > 0 && !weekend(d)) m.set(d, c); });
      if (m.size > WARMUP + 40) return sorted(m);
      err = new Error(`VN-Index: chỉ có ${m.size} nến`);
    } catch (e) { err = e; }
  }
  throw err;
}

// Giờ đang là mấy giờ ở một múi: { day: "2026-12-24", hm: 1710 }
function clock(now: Date, timeZone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hm: Number(p.hour) * 100 + Number(p.minute) };
}
// Bỏ nến của phiên chưa chốt
const closedOnly = (bars: Bar[], c: { day: string; hm: number }, closeHm: number) => bars.filter((b) => b.d < c.day || (b.d === c.day && c.hm >= closeHm));

export function ema(vals: number[], len = EMA_LEN): number[] {
  const k = 2 / (len + 1);
  let e = vals[0];
  return vals.map((v, i) => (i ? (e = e + k * (v - e)) : e));
}
// Trên / dưới EMA21 có vùng đệm — giống `var bool above_slow = true` của Ghost
export function sideSeries(bars: Bar[]): { d: string; above: boolean; gap: number }[] {
  const e = ema(bars.map((b) => b.c));
  let above = true;
  return bars.map((b, i) => {
    if (b.c > e[i] * (1 + BUFFER)) above = true;
    else if (b.c < e[i] * (1 - BUFFER)) above = false;
    return { d: b.d, above, gap: Math.round((b.c / e[i] - 1) * 1000) / 10 };
  });
}
// EMA21 so với 12 phiên trước: 1 = cao hơn, -1 = thấp hơn, 0 = chưa đủ nến / bằng
export function slopeSeries(bars: Bar[]): { d: string; dir: number }[] {
  const e = ema(bars.map((b) => b.c));
  return bars.map((b, i) => ({ d: b.d, dir: i < LOOKBACK ? 0 : e[i] > e[i - LOOKBACK] ? 1 : e[i] < e[i - LOOKBACK] ? -1 : 0 }));
}
// Giá trị của phiên gần nhất không sau ngày d (lịch nghỉ của hai sàn lệch nhau vài hôm)
function atOrBefore<T extends { d: string }>(rows: T[], d: string): T | null {
  let lo = 0, hi = rows.length - 1, hit = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (rows[mid].d <= d) { hit = mid; lo = mid + 1; } else hi = mid - 1; }
  return hit < 0 ? null : rows[hit];
}

export function computeGateLog(src: { spx: Bar[]; hyg: Bar[]; ief: Bar[]; dxy: Bar[]; vn: Bar[] }, at: number): GateLog {
  const ief = new Map(src.ief.map((b) => [b.d, b.c]));
  const ratio = src.hyg.filter((b) => ief.has(b.d)).map((b) => ({ d: b.d, c: b.c / (ief.get(b.d) as number) }));
  const spxSide = sideSeries(src.spx);
  const spxUp = slopeSeries(src.spx);
  const credit = slopeSeries(ratio);
  const dxy = slopeSeries(src.dxy);
  const us: Record<string, number[]> = {};
  spxSide.slice(WARMUP).slice(-KEEP).forEach((s) => {
    const up = atOrBefore(spxUp, s.d), cr = atOrBefore(credit.slice(WARMUP), s.d), dx = atOrBefore(dxy.slice(WARMUP), s.d);
    if (!up || !cr || !dx) return;
    us[s.d] = [s.above ? 1 : 0, up.dir > 0 ? 1 : 0, cr.dir > 0 ? 1 : 0, dx.dir < 0 ? 1 : 0, s.gap];
  });
  const vn: Record<string, number[]> = {};
  sideSeries(src.vn).slice(WARMUP).slice(-KEEP).forEach((s) => { vn[s.d] = [s.above ? 1 : 0, s.gap]; });
  return { v: 1, at, us, vn };
}

export async function buildGateLog(now = new Date()): Promise<GateLog> {
  const [spx, hyg, ief, dxy, vn] = await Promise.all([yahoo("^GSPC"), yahoo("HYG"), yahoo("IEF"), yahoo("DX-Y.NYB"), vnIndex()]);
  const ny = clock(now, "America/New_York");
  const hn = clock(now, "Asia/Ho_Chi_Minh");
  // Cổ phiếu Mỹ đóng 16:00, nến ngày của DXY chốt 17:00 giờ New York; VN-Index chốt 14:45, chờ tới 15:10 cho giá đóng cửa ổn.
  return computeGateLog({
    spx: closedOnly(spx, ny, 1710), hyg: closedOnly(hyg, ny, 1710), ief: closedOnly(ief, ny, 1710), dxy: closedOnly(dxy, ny, 1710),
    vn: closedOnly(vn, hn, 1510),
  }, now.getTime());
}

// Gọi mỗi lượt chạy của bot; chỉ tính lại khi sổ đã cũ quá `maxAgeMin` phút. Lỗi mạng thì giữ sổ cũ, lượt sau thử lại.
// deno-lint-ignore no-explicit-any
export async function refreshMarketGate(supabase: any, userIds: string[], maxAgeMin = 55): Promise<number> {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return 0;
  const { data, error } = await supabase.from("app_data").select("user_id, updated_at").eq("key", GATE_LOG_KEY).in("user_id", ids);
  if (error) return 0;
  const seen = new Map<string, number>((data || []).map((r: { user_id: string; updated_at: string }) => [r.user_id, Date.parse(r.updated_at)] as [string, number]));
  const due = ids.filter((id) => !(Date.now() - (seen.get(id) || 0) < maxAgeMin * 60000));
  if (!due.length) return 0;
  const log = await buildGateLog();
  if (!Object.keys(log.us).length || !Object.keys(log.vn).length) return 0;
  let done = 0;
  for (const id of due) {
    const res = await supabase.from("app_data").upsert({ user_id: id, key: GATE_LOG_KEY, value: log, updated_at: new Date().toISOString() }, { onConflict: "user_id,key" });
    if (!res.error) done++;
  }
  return done;
}
