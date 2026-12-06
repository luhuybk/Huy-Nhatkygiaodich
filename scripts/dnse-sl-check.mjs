#!/usr/bin/env node
// Kiểm SL cổ phiếu VN trên DNSE: đọc lệnh điều kiện (cắt lỗ) đang đặt → so với SL hiện tại trong nhật ký.
//
// DNSE Open API chặn IP nước ngoài: Supabase không gọi được, máy Mac gọi được khi TẮT VPN. Tác vụ Claude "dnse-email"
// (buổi tối T2–T6) chạy script này sau bước email:
//
//   node scripts/dnse-sl-check.mjs [--once] [--retry=21:30] [--dry] [--probe]
//
// --once        hôm nay đã kiểm xong thì bỏ qua (tác vụ chạy 2 lần: lần 2 chỉ để bù khi lần 1 vướng VPN)
// --retry=HH:MM không vào được DNSE → nhắn Telegram "tắt VPN, thử lại lúc HH:MM" (không có = "hôm nay bỏ qua")
// --dry         gửi lên máy chủ nhưng không nhắn, không ghi — xem kết quả so khớp
// --probe       in sổ lệnh từng kiểu orderCategory + tên trường (dò xem API có trả lệnh điều kiện không)
//
// Khoá: file .dnse-key (gitignore) do NGƯỜI DÙNG tự tạo, 2 dòng DNSE_API_KEY=… / DNSE_API_SECRET=… — script đọc lúc
// chạy, không in ra. Chỉ ĐỌC (GET), không đặt / sửa / huỷ lệnh. Ký như supabase/functions/dnse-sync (SDK dnse-py).
// Kết quả → alert-relay ?vnsl=1&dnse=1 → tin "🔎 KIỂM SL TRÊN DNSE" + app_data vnSlDnse (trang SL hiện tại hiện ✅/⚠️).
import { createHmac, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const DRY = has("--dry"), PROBE = has("--probe"), ONCE = has("--once");
// --retry chỉ có nghĩa khi giờ đó chưa tới (lượt bù chạy cùng lệnh, đã qua giờ → "hôm nay bỏ qua")
const RETRY0 = (args.find((a) => a.startsWith("--retry=")) || "").slice(8);
const vnHm = new Date(Date.now() + 7 * 3600000).toISOString().slice(11, 16);
const RETRY = /^\d{1,2}:\d{2}$/.test(RETRY0) && RETRY0.padStart(5, "0") > vnHm ? RETRY0 : "";
const STATE_FILE = join(ROOT, ".dnse-sl-state.json");
const BASE = "https://openapi.dnse.com.vn";
// Tài liệu chỉ ghi orderCategory "Phân loại lệnh thường, lệnh điều kiện (mặc định NORMAL)" — chưa ghi tên kiểu điều kiện
const CANDIDATES = ["CONDITIONAL", "CONDITION", "STOP", "STOP_ORDER", "CONDITIONAL_ORDER", "TRIGGER"];

const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
const saveState = (patch) => writeFileSync(STATE_FILE, JSON.stringify({ ...state, ...patch }, null, 2));
if (ONCE && !PROBE && state.doneDay === today) { console.log(`Hôm nay (${today}) đã kiểm SL DNSE rồi — bỏ qua.`); process.exit(0); }

// ── Khoá ──
const keyFile = join(ROOT, ".dnse-key");
if (!existsSync(keyFile)) {
  console.log("THIẾU .dnse-key — người dùng cần tự tạo file khoá (xem đầu script). Không kiểm được SL DNSE.");
  process.exit(2);
}
const kv = Object.fromEntries(readFileSync(keyFile, "utf8").split(/\r?\n/).map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]));
const API_KEY = kv.DNSE_API_KEY || "", API_SECRET = kv.DNSE_API_SECRET || "";
if (!API_KEY || !API_SECRET) { console.log(".dnse-key thiếu DNSE_API_KEY hoặc DNSE_API_SECRET."); process.exit(2); }

// ── Ký + gọi DNSE ──
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const p2 = (n) => String(n).padStart(2, "0");
const rfc2822 = (d = new Date()) => `${DAYS[d.getUTCDay()]}, ${p2(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())} +0000`;
class NetErr extends Error {}
async function dnseGet(path, query = {}) {
  const date = rfc2822();
  const nonce = randomUUID().replace(/-/g, "");
  const sig = encodeURIComponent(createHmac("sha256", API_SECRET).update(`(request-target): get ${path}\nx-aux-date: ${date}\nnonce: ${nonce}`).digest("base64"));
  const qs = new URLSearchParams(query).toString();
  let res;
  try {
    res = await fetch(`${BASE}${path}${qs ? `?${qs}` : ""}`, {
      signal: AbortSignal.timeout(15000),
      headers: {
        Accept: "application/json", "x-api-key": API_KEY, "x-aux-date": date,
        "X-Signature": `Signature keyId="${API_KEY}",algorithm="hmac-sha256",headers="(request-target) x-aux-date",signature="${sig}",nonce="${nonce}"`,
      },
    });
  } catch (e) { throw new NetErr(String(e?.cause?.code || e?.name || e)); }
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text.replace(/"metadata":\s*"\{.*?\}"/gs, '"metadata": null')); } catch { /* không phải JSON */ }
  return { status: res.status, data, text };
}

// ── Gửi lên máy chủ ──
async function relay(body) {
  const key = readFileSync(join(ROOT, ".alert-relay-key"), "utf8").trim();
  const ref = readFileSync(join(ROOT, "supabase/.temp/project-ref"), "utf8").trim();
  const res = await fetch(`https://${ref}.supabase.co/functions/v1/alert-relay?key=${encodeURIComponent(key)}&vnsl=1&dnse=1${DRY ? "&dry=1" : ""}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || !out.ok) throw new Error(`máy chủ ${res.status} ${out.error || ""}`);
  return out;
}

// ── Đọc lệnh điều kiện ──
const listOf = (d) => (Array.isArray(d) ? d : d?.orders || d?.data || d?.content || d?.items || []);
const pick = (o, ...ks) => { for (const k of ks) { const v = k.split(".").reduce((x, p) => (x == null ? x : x[p]), o); if (v !== undefined && v !== null && v !== "") return v; } return undefined; };
const toK = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? (n >= 1000 ? n / 1000 : n) : 0; }; // đồng → nghìn đồng
const DEAD = /CANCEL|EXPIRE|REJECT|FAIL|FILLED|ACTIVATED|TRIGGERED|DONE|COMPLETE/i;
function condOf(o, acc) {
  const side = String(pick(o, "side", "targetOrder.side", "orderSide") || "").toUpperCase();
  const status = String(pick(o, "status", "orderStatus", "conditionStatus") || "");
  let stop = toK(pick(o, "stopPrice", "triggerPrice", "props.stopPrice", "conditionPrice", "activePrice"));
  if (!stop) { const m = String(pick(o, "condition") || "").match(/([\d.]+)/); if (m) stop = toK(m[1]); }
  return {
    acc, id: String(pick(o, "id", "orderId") || ""), symbol: String(pick(o, "symbol", "targetOrder.symbol") || "").toUpperCase(),
    side, status, stop, qty: Number(pick(o, "quantity", "orderQuantity", "targetOrder.quantity", "qty")) || 0,
  };
}

async function main() {
  let accs;
  try {
    const r = await dnseGet("/accounts");
    if (r.status === 401 || r.status === 403) throw new Error(`DNSE từ chối khoá (${r.status}) — kiểm lại .dnse-key`);
    if (r.status !== 200) throw new Error(`DNSE ${r.status}: ${r.text.slice(0, 200)}`);
    accs = (r.data?.accounts || []).map((a) => String(a.id || "").trim()).filter(Boolean);
  } catch (e) {
    if (e instanceof NetErr) {
      console.log(`Không vào được DNSE (${e.message}) — có thể đang bật VPN.`);
      if (!PROBE) await relay({ vpn: true, retry: RETRY || "" }).catch((x) => console.log(`(không nhắn được: ${x.message})`));
      process.exit(3);
    }
    throw e;
  }
  if (!accs.length) throw new Error("DNSE không trả tiểu khoản nào");

  if (PROBE) {
    for (const acc of accs) for (const cat of ["NORMAL", ...CANDIDATES]) {
      const r = await dnseGet(`/accounts/${acc}/orders`, { marketType: "STOCK", orderCategory: cat });
      const l = listOf(r.data);
      console.log(`TK …${acc.slice(-4)} ${cat.padEnd(18)} → ${r.status} · ${Array.isArray(l) ? `${l.length} lệnh` : "?"}${r.status !== 200 ? ` · ${r.text.slice(0, 160)}` : ""}`);
      if (Array.isArray(l) && l[0]) console.log(`   trường: ${Object.keys(l[0]).join(", ")}\n   mẫu: ${JSON.stringify(condOf(l[0], acc))}`);
    }
    return;
  }

  // Dò 06/12/2026: DNSE BỎ QUA orderCategory (giá trị bừa cũng trả y hệt) và lệnh trả về không có giá kích hoạt.
  // Nên hỏi sổ lệnh hôm nay một lần, lệnh có giá kích hoạt (stopPrice / triggerPrice / condition…) = lệnh điều kiện.
  // Chưa từng thấy lệnh như vậy = CHƯA XÁC NHẬN API đọc được lệnh điều kiện → máy chủ không so giá SL / không báo 🚨
  // "chưa có SL", chỉ nhắc đặt đủ khối lượng + đúng gói. Lần đầu thấy được thì nhớ confirmed.
  const fmt = (n) => Math.round(n).toLocaleString("vi-VN");
  const pkgNames = { ...(state.pkgNames || {}) };
  const nameOf = async (acc, symbol, id) => {
    if (!id) return "";
    if (!pkgNames[id]) {
      const r = await dnseGet(`/accounts/${acc}/loan-packages`, { marketType: "STOCK", symbol });
      for (const g of r.data?.loanPackages || []) pkgNames[g.id] = String(g.name || "").trim();
    }
    return pkgNames[id] || "";
  };
  const orders = [], positions = [], pending = [];
  for (const acc of accs) {
    // Vị thế theo gói vay (tiền mặt / ký quỹ): khối lượng mở, bán được (đã về T+2), giá vốn, giá hoà vốn DNSE
    const rp = await dnseGet(`/accounts/${acc}/positions`, { marketType: "STOCK" });
    if (rp.status !== 200) throw new Error(`DNSE ${rp.status} khi đọc vị thế: ${rp.text.slice(0, 200)}`);
    for (const p of rp.data?.positions || []) {
      const qty = Number(p.openQuantity) || 0;
      if (!(qty > 0) || /CLOSE/i.test(String(p.status || ""))) continue;
      const symbol = String(p.symbol || "").toUpperCase();
      positions.push({
        acc, symbol, qty, tradeQty: Number(p.tradeQuantity ?? qty) || 0, cost: toK(p.costPrice), be: toK(p.breakEvenPrice),
        pkg: Number(p.loanPackageId) || undefined, pkgName: await nameOf(acc, symbol, p.loanPackageId),
      });
    }
    // Sổ lệnh hôm nay: lệnh điều kiện (nếu API trả) + lệnh BÁN còn chờ khớp — kiểm gói vay
    const r = await dnseGet(`/accounts/${acc}/orders`, { marketType: "STOCK", orderCategory: "CONDITIONAL" });
    if (r.status !== 200) throw new Error(`DNSE ${r.status} khi đọc sổ lệnh: ${r.text.slice(0, 200)}`);
    for (const o of listOf(r.data)) {
      const c = condOf(o, acc);
      const pkg = Number(pick(o, "loanPackageId", "targetOrder.loanPackageId")) || undefined;
      const pkgName = await nameOf(acc, c.symbol, pkg);
      if (c.stop > 0) { orders.push({ ...c, pkg, pkgName }); continue; }
      const left = Number(pick(o, "leaveQuantity")) ?? 0;
      const sell = /^(NS|S|SELL)$/.test(c.side);
      if (sell && left > 0 && !DEAD.test(c.status)) pending.push({ acc, symbol: c.symbol, qty: left, pkg, pkgName, price: toK(o.price), cond: false });
    }
  }
  const live = orders.filter((o) => o.symbol && !DEAD.test(o.status) && !/^(NB|B|BUY)$/.test(o.side));
  const confirmed = !!state.confirmed || orders.length > 0;
  positions.forEach((p) => console.log(`  giữ ${p.symbol} ${fmt(p.qty)} CP (bán được ${fmt(p.tradeQty)}) · ${p.pkgName || `gói #${p.pkg}`} · giá vốn ${fmt(p.cost * 1000)} · hoà vốn DNSE ${fmt(p.be * 1000)}`));
  live.forEach((o) => console.log(`  SL ${o.symbol} · kích hoạt ${fmt(o.stop * 1000)} · ${fmt(o.qty)} CP · ${o.pkgName || o.pkg || "?"} · ${o.status || "?"}`));
  pending.forEach((o) => console.log(`  bán chờ ${o.symbol} ${fmt(o.qty)} CP · ${o.pkgName || o.pkg || "?"}`));
  if (!confirmed) console.log("(chưa xác nhận API đọc được lệnh điều kiện — không so giá SL, chỉ kiểm khối lượng + gói vay)");
  const out = await relay({ orders: live, positions, pending, confirmed });
  console.log(out.text || "Không có CP nào đang giữ / đang mở trong nhật ký — không nhắn.");
  if (!DRY) saveState({ confirmed, pkgNames, doneDay: today, at: Date.now() });
}

main().catch(async (e) => {
  console.log(`LỖI: ${e.message}`);
  if (!PROBE && !DRY) await relay({ err: e.message }).catch(() => {});
  process.exit(1);
});
