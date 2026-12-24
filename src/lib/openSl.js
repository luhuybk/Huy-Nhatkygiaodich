// Rủi ro CÒN LẠI của lệnh đang mở, tính theo SL mà EA đang giữ trên sàn. EA kéo SL lại gần sau mỗi nến nên con số ghi lúc vào
// lệnh cứ cao hơn sự thật; SL đã qua giá vào thì không còn gì để mất.
// Nguồn: sổ SL `slHist:<login>:<ticket>` (supabase/functions/_shared/eaWatch.ts). Lệnh không có trong sổ (ThinkTrader, DNSE, ghi
// tay) thì nơi dùng giữ số lúc vào.
import { useEffect, useMemo, useState } from "react";
import { computeResult, readLocalUi, safeGetMany, writeLocalUi } from "./helpers.js";
import { tradePrices } from "./reentry.js";
import { slAfter } from "../../supabase/functions/_shared/slBoard.ts";
import { SL_HIST_PREFIX } from "../../supabase/functions/_shared/eaWatch.ts";

const CACHE = "openSl";
const EVERY_MS = 5 * 60000; // EA chỉ kéo SL lúc đóng nến, hỏi dày hơn cũng không có gì mới
const AGAIN_MS = 60000;     // vừa hỏi xong mà chuyển qua chuyển lại tab thì thôi

// Ô sổ SL của một lệnh, "" khi lệnh không có số lệnh của sàn hoặc tài khoản không có số MT5.
export function slHistKey(t, accounts) {
  const acc = t && t.ticket ? (accounts || []).find((a) => a && a.name === t.account) : null;
  const login = String((acc && acc.mt5Login) || "").replace(/\D/g, "");
  return login ? `${SL_HIST_PREFIX}${login}:${t.ticket}` : "";
}

export function lastSlRow(h) {
  const rows = ((h && h.entries) || []).filter((e) => e && e.bar > 0);
  return rows.length ? rows.reduce((a, b) => (b.bar >= a.bar ? b : a)) : null;
}

// Phần rủi ro lúc vào còn lại: 1 = còn nguyên, 0 = SL đã qua giá vào, null = không đủ số để tính.
export function riskLeft(t, h) {
  const last = lastSlRow(h);
  if (!last) return null;
  const sl = slAfter(last);
  // Chiều lấy theo sàn: nhật ký ghi thiếu / nhầm mua bán thì SL đang lỗ đọc thành SL đang lãi.
  const sell = h.side === "sell";
  const p = tradePrices({ ...t, direction: sell ? "sell" : "buy" }, new Map([[String(t.ticket), h]]));
  const entry = p ? p.entry : Number(h.open) || 0;
  if (!(sl > 0) || !(entry > 0)) return null;
  const gap = sell ? sl - entry : entry - sl;
  if (gap <= 0) return 0;
  return p ? gap / p.dist : null;
}

const readCache = () => {
  try { return JSON.parse(readLocalUi(CACHE, "{}")) || {}; } catch (e) { return {}; }
};

// Map id lệnh → phần rủi ro còn lại, cho mọi lệnh đang mở mà EA có báo SL. Chỉ hỏi sổ SL của các lệnh đang mở.
export function useHeldSl(trades, accounts, ready) {
  const open = useMemo(
    () => (ready ? (trades || []).filter((t) => t && t.ticket && computeResult(t).status === "open")
      .map((t) => ({ t, key: slHistKey(t, accounts) })).filter((x) => x.key) : []),
    [trades, accounts, ready]
  );
  const keys = [...new Set(open.map((x) => x.key))].sort().join("\n");
  // Lần đọc gần nhất nhớ ở máy: mở app là thấy ngay số còn lại, không nháy từ số lúc vào sang.
  const [book, setBook] = useState(readCache);

  useEffect(() => {
    if (!keys) return undefined;
    let alive = true;
    let at = 0;
    const load = async () => {
      at = Date.now();
      const got = await safeGetMany(keys.split("\n"));
      if (!alive) return;
      // Hỏi lỗi thì giữ số cũ, quay lại tab là hỏi lại ngay.
      if (!got) { at = 0; return; }
      const next = Object.fromEntries(got);
      const text = JSON.stringify(next);
      setBook((prev) => (JSON.stringify(prev) === text ? prev : next)); // không đổi gì thì khỏi vẽ lại cả app
      writeLocalUi(CACHE, text);
    };
    load();
    const onShow = () => { if (!document.hidden && Date.now() - at > AGAIN_MS) load(); };
    const timer = setInterval(() => { if (!document.hidden) load(); }, EVERY_MS);
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
    };
  }, [keys]);

  return useMemo(() => new Map(open.map(({ t, key }) => [t.id, riskLeft(t, book[key])]).filter(([, v]) => v !== null)), [open, book]);
}

// "lúc vào 3.76%" (kèm lý do nếu why) khi khác số đang hiện. So ở đúng 2 số lẻ người dùng nhìn thấy: lệch chỗ không ai thấy thì
// đừng nói.
export function entryRiskNote(risk, why) {
  const was = (risk.entryPct || 0).toFixed(2);
  if (was === (risk.pct || 0).toFixed(2)) return "";
  return `lúc vào ${was}%${!why ? "" : risk.pct < risk.entryPct ? ", EA đã kéo SL lại gần" : ", SL đang xa hơn lúc đó"}`;
}
