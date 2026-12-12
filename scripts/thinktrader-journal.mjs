#!/usr/bin/env node
// Lệnh ThinkTrader → nhật ký, qua function mt5-journal sẵn có (cùng hộp chờ mt5Inbox với EA MT5).
//
// Máy chủ MCP của ThinkTrader (mcp.thinktrader.com) chặn mọi kết nối không đi qua nền tảng AI (Cloudflare 403),
// nên không gọi thẳng được từ đây. Tác vụ định kỳ của Claude đọc lệnh bằng connector Thinktrader MCP (chỉ đọc),
// ghi gọn ra file JSON, rồi chạy script này để gửi lên:
//
//   node scripts/thinktrader-journal.mjs <file.json> [--dry] [--test] [--test-fill]
//
// File JSON: { "accountId": "43370560", "open": [ ... ], "closed": [ ... ] } — mỗi lệnh giữ nguyên các ô của
// get_open_positions / get_close_positions: orderId, positionSide, units, openTime (ms), price, stopLoss, pl,
// commission, interest, dividend, closeTime (ms), symbol, marketItem.exchangeTicker (hoặc ô "ticker").
//
// - ticket = openTime (ms): cùng một lệnh thì giờ mở giống nhau ở cả danh sách đang mở lẫn đã đóng, còn orderId
//   của lệnh đã đóng có lúc là mã lệnh SL/lệnh đóng chứ không phải mã lệnh mở.
// - Gói khớp: rủi ro = |giá vào − SL| × số CP (SL lúc tác vụ thấy lệnh lần đầu; SL đã qua giá vào thì bỏ trống).
// - Gói đóng: chỉ khi không còn phần nào của lệnh đang mở (chốt bớt thì chờ đóng hẳn); mỗi bản ghi đóng một dòng.
//   Chỉ lấy lệnh mở từ START trở đi, để lệnh cũ bạn đã ghi tay không bị đẻ lại.
// - Gửi trùng thì function trả dup, không thêm lần hai → script không cần nhớ gì giữa các lần chạy.
//
// Khoá: .alert-relay-key (gitignore). Mã dự án: supabase/.temp/project-ref.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const START = Date.parse("2026-12-04T00:00:00+07:00"); // bắt đầu tự ghi từ ngày này (giờ VN)
const ACCOUNT_NAME = "ThinkTrader";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const DRY = args.includes("--dry");
const TEST = args.includes("--test") ? true : args.includes("--test-fill") ? "fill" : false;
if (!file) {
  console.error("Cách dùng: node scripts/thinktrader-journal.mjs <file.json> [--dry] [--test] [--test-fill]");
  process.exit(2);
}

const data = JSON.parse(readFileSync(file, "utf8"));
const login = String(data.accountId || "").replace(/\D/g, "");
if (!login) throw new Error("thiếu accountId");
const open = Array.isArray(data.open) ? data.open : [];
const closed = Array.isArray(data.closed) ? data.closed : [];

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = (v) => Math.round(v * 100) / 100;
const ticker = (p) => String(p.ticker || p.marketItem?.exchangeTicker || p.symbol || "").trim().toUpperCase();
const side = (p) => (String(p.positionSide || p.side || "").toLowerCase() === "sell" ? "sell" : "buy");
const ticketOf = (p) => String(Math.round(num(p.openTime)));

function fillPacket(p) {
  const pkt = { login, accountName: ACCOUNT_NAME, ticket: ticketOf(p), symbol: ticker(p), side: side(p), time: Math.round(num(p.openTime) / 1000) };
  const price = num(p.price), sl = num(p.stopLoss), units = num(p.units);
  if (price > 0) pkt.price = String(p.price); // giá khớp thật → nhật ký đo trượt giá so với lúc bấm nút
  // Rủi ro chỉ khi SL còn bên lỗ (Buy: SL dưới giá vào; Sell: SL trên giá vào)
  if (price > 0 && sl > 0 && units > 0 && (pkt.side === "buy" ? sl < price : sl > price)) {
    pkt.risk = r2(Math.abs(price - sl) * units);
    pkt.currency = "USD";
  }
  return pkt;
}

function closePacket(parts) {
  const first = parts[0];
  const pkt = fillPacket(first);
  delete pkt.risk; delete pkt.currency; delete pkt.price; // SL ở lệnh đã đóng là SL cuối, không phải SL ban đầu
  pkt.event = "close";
  pkt.volume = r2(parts.reduce((s, p) => s + num(p.units), 0) * 10) / 10;
  // Phí = hoa hồng + qua đêm (+ cổ tức nếu có, số dương), như cột phí của MT5
  pkt.fees = r2(parts.reduce((s, p) => s + num(p.commission) + num(p.interest) + num(p.dividend), 0));
  pkt.closes = parts
    .map((p) => ({ time: Math.round(num(p.closeTime) / 1000), lots: num(p.units), profit: r2(num(p.pl)) }))
    .sort((a, b) => a.time - b.time);
  return pkt;
}

const packets = [];
for (const p of open) if (num(p.openTime) > 0 && ticker(p)) packets.push(fillPacket(p));
const openTickets = new Set(open.map(ticketOf));
const groups = new Map();
for (const p of closed) {
  if (!(num(p.openTime) >= START) || !(num(p.closeTime) > 0) || !ticker(p)) continue;
  const t = ticketOf(p);
  if (openTickets.has(t)) continue; // mới chốt bớt, phần còn lại đang mở
  groups.set(t, [...(groups.get(t) || []), p]);
}
for (const parts of groups.values()) {
  // Lệnh đóng hẳn: gửi cả gói khớp trước (lỡ tác vụ không kịp thấy lúc còn mở thì nhật ký vẫn có lệnh)
  packets.push(fillPacket(parts[0]));
  packets.push(closePacket(parts));
}

const key = readFileSync(join(ROOT, ".alert-relay-key"), "utf8").trim();
const ref = readFileSync(join(ROOT, "supabase/.temp/project-ref"), "utf8").trim();
const url = `https://${ref}.supabase.co/functions/v1/mt5-journal?key=${encodeURIComponent(key)}`;

const out = [];
for (const pkt of packets) {
  const tag = `${pkt.event === "close" ? "ĐÓNG" : "KHỚP"} ${pkt.symbol} ${pkt.side} #${pkt.ticket}`;
  if (DRY) { out.push(`${tag} (thử khô) ${JSON.stringify(pkt)}`); continue; }
  const body = TEST ? { ...pkt, test: TEST } : pkt;
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    const what = !j.ok ? `LỖI ${res.status} ${j.error || ""}`
      : j.dup ? "đã có"
      : j.test === true ? "khoá + dữ liệu OK (không ghi)"
      : j.test === "fill" ? `thử tin: ${j.fill} · tài khoản ${j.account ? `"${j.account}"` : "CHƯA KHỚP (điền Số MT5 = " + login + " ở Tài khoản)"}`
      : `ghi mới${j.fill ? ` · tin ${JSON.stringify(j.fill)}` : ""}`;
    out.push(`${tag}: ${what}`);
  } catch (e) {
    out.push(`${tag}: LỖI mạng ${e.message}`);
  }
}
console.log(`ThinkTrader ${login}: ${open.length} lệnh mở, ${groups.size} lệnh đóng hẳn (mở từ 04/12/2026), ${packets.length} gói`);
for (const l of out) console.log("  " + l);
