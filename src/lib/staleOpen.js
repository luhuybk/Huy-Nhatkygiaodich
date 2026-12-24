// Lệnh nhật ký ghi đang mở nhưng có vẻ đã đóng từ lâu: quên điền kết quả, hoặc sàn đó không tự báo về được. Trang Kiểm tra dữ
// liệu hỏi mọi nơi biết lệnh nào còn trên sàn: sổ SL của EA, bảng ThinkTrader, vị thế DNSE.
import { useEffect, useMemo, useState } from "react";
import { computeResult, safeGetMany, symbolStatKey } from "./helpers.js";
import { assetGroupOf } from "./assetGroups.js";
import { lastSlRow, slHistKey } from "./openSl.js";

const TT_KEY = "thinktraderSl"; // bảng lệnh ThinkTrader đang mở (components/EaSl.jsx)
const DNSE_KEY = "vnSlDnse";    // cổ phiếu DNSE đang giữ (supabase/functions/_shared/vnSl.ts)
const DAY = 86400;
const OLD_DAYS = 30;
// EA báo mỗi lệnh mỗi nến, bảng của sàn làm mới hằng ngày: im hai tuần (đã chừa cuối tuần, lễ) là không còn đáng tin.
const QUIET_DAYS = 14;

const entryAt = (t) => Date.parse(`${t.entryDate}T00:00:00Z`) / 1000;
const ddmm = (sec) => { const d = new Date((sec + 7 * 3600) * 1000).toISOString(); return `${d.slice(8, 10)}/${d.slice(5, 7)}`; };

export function oldOpenTrades(trades, now = Date.now() / 1000) {
  return (trades || []).filter((t) => t && !t.exitDate && now - entryAt(t) > OLD_DAYS * DAY && computeResult(t).status === "open");
}

// src: Map ô dữ liệu → giá trị. Trả các lệnh không còn nơi nào báo đang mở, kèm lý do để người đọc tự xét.
export function staleOpen(trades, resources, src, now = Date.now() / 1000) {
  const accounts = (resources && resources.accounts) || [];
  return oldOpenTrades(trades, now).map((t) => {
    const same = (x) => (t.ticket && String(x.ticket) === String(t.ticket)) || [x.symbol, x.ticker].some((s) => s && symbolStatKey(s) === symbolStatKey(t.symbol));
    const login = String((accounts.find((a) => a && a.name === t.account) || {}).mt5Login || "").replace(/\D/g, "");
    const h = src.get(slHistKey(t, accounts));
    const row = lastSlRow(h);
    const tt = src.get(TT_KEY);
    const dn = src.get(DNSE_KEY);
    const seen = [];
    if (row) seen.push(h.closedAt ? { at: h.closedAt, say: (d) => `EA báo đã đóng ${d}` } : { at: row.bar, on: true, say: (d) => `EA báo lần cuối ${d}` });
    if (tt && login && String(tt.login) === login) {
      const on = (tt.rows || []).some(same);
      seen.push({ at: tt.at, on, say: (d) => (on ? `ThinkTrader báo còn mở lần cuối ${d}` : `bảng ThinkTrader ngày ${d} không có lệnh này`) });
    }
    if (dn && assetGroupOf(t, resources) === "vn") {
      const on = (dn.positions || []).some(same);
      seen.push({ at: dn.at, on, say: (d) => (on ? `DNSE báo còn giữ lần cuối ${d}` : `DNSE ngày ${d} không còn giữ mã này`) });
    }
    // Bảng chụp trước lúc vào lệnh thì không nói gì về lệnh này.
    const facts = seen.filter((x) => x.at > entryAt(t));
    if (facts.some((x) => x.on && now - x.at < QUIET_DAYS * DAY)) return null;
    return { id: t.id, why: `mở ${Math.floor((now - entryAt(t)) / DAY)} ngày, ${facts.length ? facts[0].say(ddmm(facts[0].at)) : "không nơi nào của sàn báo còn mở"}` };
  }).filter(Boolean);
}

// rows: danh sách cho trang Kiểm tra. failed: số lệnh chưa đối chiếu được vì đọc lỗi (đọc lỗi thì không kết luận gì).
export function useStaleOpen(trades, resources) {
  const old = useMemo(() => oldOpenTrades(trades), [trades]);
  const keys = old.length ? [TT_KEY, DNSE_KEY, ...old.map((t) => slHistKey(t, resources.accounts)).filter(Boolean)].join("\n") : "";
  const [src, setSrc] = useState(undefined);
  useEffect(() => {
    if (!keys) return undefined;
    let alive = true;
    safeGetMany(keys.split("\n")).then((got) => { if (alive) setSrc(got); });
    return () => { alive = false; };
  }, [keys]);
  return useMemo(() => ({ rows: src ? staleOpen(old, resources, src) : [], failed: src === null ? old.length : 0 }), [old, resources, src]);
}
