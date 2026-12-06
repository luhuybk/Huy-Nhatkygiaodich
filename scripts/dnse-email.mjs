#!/usr/bin/env node
// Email "DNSE_Báo cáo giao dịch khớp lệnh" (file Excel BC_khop_lenh_TK_…xlsx) → hộp chờ dnseInbox của nhật ký.
//
// DNSE Open API chặn IP nước ngoài nên Supabase không tự hỏi được. DNSE gửi email kèm file Excel ~16:10 các ngày
// có lệnh khớp; tác vụ Claude "dnse-email" (16:30 T2–T6) tải file đính kèm bằng connector Gmail rồi chạy:
//
//   node scripts/dnse-email.mjs <file.xlsx> [file2.xlsx …] [--dry] [--quiet]
//
// --dry: chỉ đọc file + hỏi máy chủ xem có bao nhiêu lệnh mới, không ghi. --quiet: ghi nhưng không nhắn Telegram
// (dùng khi lấy bù email cũ). Gửi lại cùng file không sao: máy chủ gộp theo tiểu khoản + ngày + mã + chiều.
//
// Mỗi dòng file: STT | Ngày GD | Loại lệnh (MUA/BÁN) | Mã | Số tiểu khoản | Khối lượng | Giá khớp | Giá trị khớp |
// Tỷ lệ phí | Phí trả sở | Phí DNSE | Thuế. Các lần khớp cùng ngày + mã + chiều gộp thành một (giá trung bình).
// Khoá: .alert-relay-key (gitignore). Mã dự án: supabase/.temp/project-ref.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const files = args.filter((a) => !a.startsWith("--"));
const DRY = args.includes("--dry");
const QUIET = args.includes("--quiet");
if (!files.length) {
  console.error("Cách dùng: node scripts/dnse-email.mjs <file.xlsx> [file2.xlsx …] [--dry] [--quiet]");
  process.exit(2);
}

// ── Đọc zip (xlsx) không cần thư viện ──
function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("không phải file xlsx (zip)");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nlen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + csize);
    out[name] = method === 0 ? data : method === 8 ? inflateRawSync(data) : null;
    p += 46 + nlen + elen + clen;
  }
  return out;
}

const unxml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/&amp;/g, "&");
const texts = (x) => unxml([...x.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(""));

// Bảng tính đầu tiên → mảng dòng, mỗi dòng { A: "…", B: "…" }
function sheetRows(buf) {
  const z = unzip(buf);
  const ss = z["xl/sharedStrings.xml"] ? [...z["xl/sharedStrings.xml"].toString("utf8").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1])) : [];
  const name = Object.keys(z).filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0];
  if (!name) throw new Error("file không có bảng tính");
  const xml = z[name].toString("utf8");
  return [...xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((rm) => {
    const row = {};
    for (const cm of rm[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = (cm[1].match(/r="([A-Z]+)\d+"/) || [])[1];
      if (!ref) continue;
      const t = (cm[1].match(/t="(\w+)"/) || [])[1];
      const inner = cm[2] || "";
      const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      row[ref] = t === "s" && v !== undefined ? ss[Number(v)] : t === "inlineStr" ? texts(inner) : v !== undefined ? unxml(v) : "";
    }
    return row;
  });
}

const norm = (s) => String(s || "").normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
const toNum = (s) => { const v = Number(String(s || "").replace(/,/g, "")); return Number.isFinite(v) ? v : 0; };

function parseReport(file) {
  const rows = sheetRows(readFileSync(file));
  // Cột theo tiêu đề (2 dòng tiêu đề, ô gộp) — không đoán theo vị trí
  const col = {};
  const want = { date: "ngày gd", side: "loại lệnh", symbol: "mã", acc: "số tiểu khoản", qty: "khối lượng", price: "giá khớp", fee1: "phí trả sở", fee2: "phí dnse", tax: "thuế" };
  rows.forEach((r) => Object.entries(r).forEach(([c, v]) => {
    const n = norm(v);
    Object.entries(want).forEach(([k, label]) => { if (n === label && !col[k]) col[k] = c; });
  }));
  const miss = ["date", "side", "symbol", "acc", "qty", "price"].filter((k) => !col[k]);
  if (miss.length) throw new Error(`${file}: không thấy cột ${miss.join(", ")}`);
  const fillsOut = [];
  rows.forEach((r, i) => {
    const d = String(r[col.date] || "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!d) return;
    const sideTxt = norm(r[col.side]);
    const side = sideTxt === "mua" ? "buy" : sideTxt === "bán" ? "sell" : "";
    const qty = toNum(r[col.qty]), price = toNum(r[col.price]);
    if (!side || !(qty > 0) || !(price > 0)) return;
    fillsOut.push({
      seq: i, date: `${d[3]}-${d[2]}-${d[1]}`, side, symbol: String(r[col.symbol] || "").trim().toUpperCase(),
      acc: String(r[col.acc] || "").replace(/\D/g, ""), qty, price,
      fee: toNum(col.fee1 && r[col.fee1]) + toNum(col.fee2 && r[col.fee2]), tax: toNum(col.tax && r[col.tax]),
    });
  });
  return fillsOut;
}

// Gộp các lần khớp cùng tiểu khoản + ngày + mã + chiều (một lệnh khớp nhiều lần = nhiều dòng)
const groups = new Map();
for (const f of files) {
  for (const x of parseReport(f)) {
    const k = `${x.acc}|${x.date}|${x.symbol}|${x.side}`;
    const g = groups.get(k);
    if (!g) { groups.set(k, { ...x, value: x.qty * x.price }); continue; }
    g.qty += x.qty; g.value += x.qty * x.price; g.fee += x.fee; g.tax += x.tax; g.seq = Math.min(g.seq, x.seq);
  }
}
const items = [...groups.values()].map(({ value, ...g }) => ({ ...g, price: Math.round((value / g.qty) * 100) / 100 }))
  .sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
const fmt = (n) => new Intl.NumberFormat("vi-VN").format(n);
items.forEach((x) => console.log(`  ${x.date} ${x.side === "buy" ? "MUA" : "BÁN"} ${x.symbol} ${fmt(x.qty)} @ ${fmt(x.price)} · phí ${fmt(x.fee)} · thuế ${fmt(x.tax)} · TK ${x.acc}`));
if (!items.length) { console.log("Không có lệnh khớp nào trong file."); process.exit(0); }

const key = readFileSync(join(ROOT, ".alert-relay-key"), "utf8").trim();
const ref = readFileSync(join(ROOT, "supabase/.temp/project-ref"), "utf8").trim();
const url = `https://${ref}.supabase.co/functions/v1/dnse-sync?key=${encodeURIComponent(key)}&push=1${DRY ? "&dry=1" : ""}${QUIET ? "&quiet=1" : ""}`;
const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items }) });
const out = await res.json().catch(() => ({}));
if (!res.ok || !out.ok) {
  console.log(`LỖI gửi lên máy chủ: ${res.status} ${out.error || JSON.stringify(out).slice(0, 200)}`);
  process.exit(1);
}
if (DRY) console.log(`(thử) đọc ${out.parsed} lệnh, mới ${out.fresh}; hộp chờ đang có ${out.inbox} (từ API cũ: ${out.inboxApi})`);
else {
  console.log(out.fresh ? `DNSE: ghi mới ${out.fresh} lệnh — ${(out.freshList || []).join("; ")}` : "DNSE: không có lệnh mới (đã có trong nhật ký)");
  if (out.fresh && out.telegram && out.telegram !== "skip") console.log(`Telegram: ${out.telegram}`);
}
