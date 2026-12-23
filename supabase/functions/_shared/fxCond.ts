// Xu hướng Base / Quote + Điểm cấu trúc tự điền cho lệnh FX (23/12/2026).
// Máy Mac (tradingview/_cdp/fx_xu_huong.mjs) hỏi "fx_need" → các lệnh FX đã khớp mà chưa có nhận định; nó tính lại chỉ báo
// "Xu Hướng Tự Động · CS" theo giá OANDA đúng phút khớp rồi gửi "fx_cond" → app_data "fxCondLog". App điền vào ô CÒN TRỐNG
// của lệnh (src/lib/fxAuto.js) và giữ số gấp khúc để thống kê (src/lib/fxKink.js). Function chỉ cất số, không đụng "trades".

export const FX_LOG_KEY = "fxCondLog";
const KEEP = 400; // ~4 tháng lệnh FX
const CUR = ["USD", "AUD", "EUR", "GBP", "NZD", "CAD", "CHF", "JPY"];
const TFS = ["H3", "H4", "H8", "D"];

// Cấu trúc, Ngắn hạn (1 / 0 / −1), dấu ⚠️ (1 / 0), hướng gấp khúc còn nhãn (1 lên / −1 xuống / 0 không), số nến từ đỉnh / đáy
export type FxSide = [number, number, number, number, number];
export type FxRow = { id: string; sym: string; at: number; v: number; tf: Record<string, { b: FxSide; q: FxSide }> };

// "EURUSDm" → "EURUSD". Không phải cặp của hai trong 8 đồng (vàng, chỉ số, cổ phiếu…) → ""
export function fxPair(symbol: unknown): string {
  const s = String(symbol ?? "").toUpperCase().replace(/[^A-Z]/g, "");
  const b = s.slice(0, 3), q = s.slice(3, 6);
  return s.length <= 8 && b !== q && CUR.includes(b) && CUR.includes(q) ? b + q : "";
}

// Lệnh FX trong hộp chờ khớp từ `since` (giây) mà sổ chưa có, hoặc có rồi nhưng thiếu số gấp khúc (dòng ghi trước khi máy Mac
// biết tính). Lỡ mất gói khớp thì gói đóng cũng mang giờ khớp.
export function fxNeed(inbox: unknown, log: unknown, since: number) {
  const have = new Set((Array.isArray(log) ? log as FxRow[] : [])
    .filter((r) => r?.tf && Object.values(r.tf).every((x) => x?.b?.length === 5 && x?.q?.length === 5)).map((r) => r.id));
  const out = new Map<string, { id: string; sym: string; at: number }>();
  for (const x of Array.isArray(inbox) ? inbox : []) {
    const id = `${x?.login}-${x?.ticket}`, sym = fxPair(x?.symbol), at = Math.round(Number(x?.time));
    if (sym && at > 0 && at >= since && !have.has(id) && !out.has(id)) out.set(id, { id, sym, at });
  }
  return [...out.values()].sort((a, b) => a.at - b.at).slice(-200);
}

// Chỉ giữ các ô đã biết; dòng nào sai kiểu thì bỏ cả dòng
export function parseFxRows(raw: unknown): FxRow[] {
  const tri = (v: unknown) => v === 1 || v === 0 || v === -1;
  const side = (v: unknown) => (Array.isArray(v) && v.length === 5 && tri(v[0]) && tri(v[1]) && (v[2] === 0 || v[2] === 1)
    && tri(v[3]) && Number.isInteger(v[4]) && v[4] >= 0 && v[4] < 1000 ? v as FxSide : null);
  return (Array.isArray(raw) ? raw : []).slice(0, 200).flatMap((r) => {
    const id = String(r?.id ?? ""), sym = fxPair(r?.sym), at = Math.round(Number(r?.at));
    if (!/^\d{1,20}-\d{1,20}$/.test(id) || !sym || !(at > 0)) return [];
    const tf: FxRow["tf"] = {};
    for (const k of TFS) {
      const b = side(r.tf?.[k]?.b), q = side(r.tf?.[k]?.q);
      if (b && q) tf[k] = { b, q };
    }
    return Object.keys(tf).length ? [{ id, sym, at, v: Math.round(Number(r.v)) || 0, tf }] : [];
  });
}

export function mergeFx(log: unknown, rows: FxRow[]): FxRow[] {
  const ids = new Set(rows.map((r) => r.id));
  return [...(Array.isArray(log) ? log as FxRow[] : []).filter((x) => x && !ids.has(x.id)), ...rows]
    .sort((a, b) => a.at - b.at).slice(-KEEP);
}
