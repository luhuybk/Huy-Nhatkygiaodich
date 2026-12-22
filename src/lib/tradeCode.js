// Mã lệnh: <mã tài khoản>-<2 số cuối năm>-<số thứ tự 3 chữ số>, VD "H4-26-001". Sang năm mới đếm lại
// từ 001 (năm theo NGÀY VÀO LỆNH). Lệnh vào lại (re-entry) mượn mã lệnh gốc + đuôi: "H4-26-001.2", ".3"…
// Mã cấp một lần rồi giữ nguyên (đổi tài khoản / sửa ngày cũng không tự đổi — bấm "Cấp lại mã" ở form
// nếu muốn). Số giữa danh sách bị xoá thì bỏ trống; chỉ xoá đúng lệnh có số lớn nhất mới được dùng lại.
// Cấp ở App mỗi lần lưu danh sách lệnh (ensureTradeCodes) — lệnh MT5 / DNSE / ThinkTrader vào qua hộp
// thư cũng được cấp lúc đó. Hai máy cùng cấp trùng một số thì lần lưu sau tự cấp lại cho lệnh tạo sau.

const CODE_RE = /^([A-Z0-9]+)-(\d{2})-(\d{3,})(?:\.(\d+))?$/;

export function parseTradeCode(code) {
  const m = CODE_RE.exec(String(code || "").trim().toUpperCase());
  if (!m) return null;
  return { prefix: m[1], yy: m[2], num: Number(m[3]), sub: m[4] ? Number(m[4]) : 0, base: `${m[1]}-${m[2]}-${m[3]}` };
}

const cleanPrefix = (s) => String(s || "").toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/Đ/g, "D").replace(/[^A-Z0-9]/g, "").slice(0, 6);

// Mã tài khoản: ô "Mã trong số lệnh" của tài khoản; trống thì tự đoán — tài khoản DNSE → VN, tài khoản
// chỉ một khung → tên khung (H4, D…), tên có chữ US / VN / H4 / D… → lấy chữ đó, còn lại → chữ đầu các từ.
export function accountCodePrefix(account) {
  if (!account) return "TK";
  const own = cleanPrefix(account.codePrefix);
  if (own) return own;
  if (account.dnseAccount) return "VN";
  const tfs = (account.timeframes || []).filter(Boolean);
  if (tfs.length === 1 && cleanPrefix(tfs[0])) return cleanPrefix(tfs[0]);
  const name = String(account.name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "D");
  // So trên tên đã bỏ dấu và chỉ tách theo khoảng trắng / dấu câu — "Dài" không bị đọc thành khung D.
  const tok = name.toUpperCase().split(/[^A-Z0-9]+/).find((w) => /^(US|VN|M\d{1,2}|H\d{1,2}|D|W)$/.test(w));
  if (tok) return tok;
  const initials = cleanPrefix(name.split(/\s+/).filter(Boolean).map((w) => w[0]).join(""));
  return initials || "TK";
}

const yearOf = (t) => {
  const m = /^(\d{4})-/.exec(String((t && t.entryDate) || ""));
  if (m) return m[1].slice(2);
  const d = new Date(Number(t && t.createdAt) || Date.now());
  return String(d.getFullYear()).slice(2);
};
const orderKey = (t) => `${t.entryDate || "9999"} ${t.entryTime || "99:99"} ${String(Number(t.createdAt) || 0).padStart(15, "0")}`;
const created = (t) => Number(t && t.createdAt) || 0;

// Trả về MẢNG MỚI nếu có lệnh được cấp / sửa mã, còn không trả lại đúng mảng cũ (để khỏi lưu thừa).
export function ensureTradeCodes(trades, accounts) {
  if (!Array.isArray(trades) || !trades.length) return trades;
  const accByName = new Map((accounts || []).filter((a) => a && a.name).map((a) => [a.name, a]));
  const byId = new Map(trades.filter((t) => t && t.id).map((t) => [t.id, t]));
  const out = trades.slice();
  const idx = new Map(out.map((t, i) => [t && t.id, i]));
  let changed = false;
  const setCode = (t, code) => {
    const i = idx.get(t.id);
    if (i === undefined || out[i].code === code) return;
    out[i] = { ...out[i], code };
    changed = true;
  };
  const cur = (t) => out[idx.get(t.id)];

  // Lệnh gốc của chuỗi vào lại (lệnh vào lại của một lệnh vào lại → về tận gốc). Gốc mất / vòng lặp → null.
  const rootOf = (t) => {
    let p = t, guard = 0;
    while (p && p.reentryOf && guard++ < 20) {
      const next = byId.get(p.reentryOf);
      if (!next || next.id === t.id) return p === t ? null : p;
      p = next;
    }
    return p && p !== t ? p : null;
  };

  // 1. Lệnh thường: giữ mã hợp lệ, trùng thì lệnh tạo trước giữ.
  const max = new Map();
  const seen = new Set();
  const need = [];
  const normal = trades.filter((t) => t && t.id && !rootOf(t)).sort((a, b) => created(a) - created(b));
  for (const t of normal) {
    const p = parseTradeCode(t.code);
    if (p && !p.sub && !seen.has(p.base)) {
      seen.add(p.base);
      const k = `${p.prefix}-${p.yy}`;
      max.set(k, Math.max(max.get(k) || 0, p.num));
    } else need.push(t);
  }
  need.sort((a, b) => orderKey(a).localeCompare(orderKey(b)));
  for (const t of need) {
    const k = `${accountCodePrefix(accByName.get(t.account))}-${yearOf(t)}`;
    const n = (max.get(k) || 0) + 1;
    max.set(k, n);
    setCode(t, `${k}-${String(n).padStart(3, "0")}`);
  }

  // 2. Lệnh vào lại: mã gốc + ".2", ".3"… (giữ đuôi đã cấp nếu vẫn đúng gốc và không trùng).
  const subMax = new Map();
  const subSeen = new Set();
  const re = trades.filter((t) => t && t.id && rootOf(t)).sort((a, b) => created(a) - created(b));
  const reNeed = [];
  for (const t of re) {
    const base = (parseTradeCode(cur(rootOf(t)).code) || {}).base;
    const p = parseTradeCode(t.code);
    if (base && p && p.sub >= 2 && p.base === base && !subSeen.has(t.code.toUpperCase())) {
      subSeen.add(t.code.toUpperCase());
      subMax.set(base, Math.max(subMax.get(base) || 1, p.sub));
    } else reNeed.push(t);
  }
  reNeed.sort((a, b) => orderKey(a).localeCompare(orderKey(b)));
  for (const t of reNeed) {
    const base = (parseTradeCode(cur(rootOf(t)).code) || {}).base;
    if (!base) continue;
    const n = Math.max(subMax.get(base) || 1, 1) + 1;
    subMax.set(base, n);
    setCode(t, `${base}.${n}`);
  }
  return changed ? out : trades;
}

// Đổi mã cho riêng một tài khoản, sau khi sửa ô "Mã trong số lệnh" (US Stock - M: D → UM). Chỉ lệnh còn mang mã khác mới
// được cấp lại, theo thứ tự ngày vào; lệnh vào lại (.2, .3) đổi theo lệnh gốc. Trả về cả các cặp [mã cũ, mã mới] để xem trước.
export function recodeAccount(trades, account, accounts) {
  const want = accountCodePrefix(account);
  const list = ensureTradeCodes(trades || [], accounts);
  const next = ensureTradeCodes(list.map((t) => {
    const p = t && t.account === account.name ? parseTradeCode(t.code) : null;
    return p && !p.sub && p.prefix !== want ? { ...t, code: "" } : t;
  }), accounts);
  const moved = next.map((t, i) => [t && list[i].code, t && t.code]).filter(([a, b]) => a !== b);
  return { trades: next, moved: moved.sort((a, b) => a[1].localeCompare(b[1])) };
}

// Mã lệnh này SẼ có khi lưu (cho form lệnh mới / vừa đổi re-entry).
export function previewTradeCode(trade, trades, accounts) {
  if (!trade) return "";
  const others = (trades || []).filter((x) => x && x.id !== trade.id);
  const list = ensureTradeCodes([...others, { ...trade, id: trade.id || "__new__", createdAt: trade.createdAt || Date.now() }], accounts);
  const me = list.find((x) => x && x.id === (trade.id || "__new__"));
  return (me && me.code) || "";
}

// Ô tìm: "h4-26-01", "H4-26-001.2" → khớp theo đầu mã (không phân biệt hoa thường). Chỉ coi là tìm
// theo mã khi có dạng <chữ/số>-<số> để gõ tên mã giao dịch ("US", "AUD") không ra hàng loạt lệnh.
export function isCodeQuery(q) {
  return /^[a-z0-9]+-\d/i.test(String(q || "").trim());
}
// Chỉ gõ số ("147", "47", "147.2") → tìm theo SỐ THỨ TỰ: khớp mọi mã có số đuôi kết thúc bằng số đó
// (H4-26-147, D-25-147, H4-26-147.2…), "147.2" thì đúng lệnh vào lại .2. Vẫn khớp cả symbol có số (US30).
export function isNumberQuery(q) {
  return /^\d{1,6}(\.\d+)?$/.test(String(q || "").trim());
}
export function codeMatches(code, q) {
  const c = String(code || "").toUpperCase();
  const s = String(q || "").trim().toUpperCase();
  if (!c || !s) return false;
  if (isNumberQuery(s)) {
    const p = parseTradeCode(c);
    if (!p) return false;
    const [n, sub] = s.split(".");
    const num = String(p.num).padStart(3, "0");
    return num.endsWith(n) && (sub === undefined || Number(sub) === p.sub);
  }
  return c.startsWith(s);
}
