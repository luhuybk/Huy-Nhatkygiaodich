// Phép gộp ba bên cho các mục lưu nguyên khối (danh sách lệnh, ghi chú, tài khoản, cài đặt…): bản lúc bắt đầu sửa, bản mình
// vừa sửa, bản nơi khác vừa ghi. Việc đọc, gửi và khi nào phải gộp nằm ở keySync.js.

// Dấu thời gian: thêm 3 chữ số micro giây ngẫu nhiên để hai máy lưu cùng một mili giây vẫn khác dấu.
// Máy chủ trả dạng "…:07.537123+00:00" (bỏ số 0 cuối) — so theo giây + 6 chữ số lẻ.
export function newStamp() {
  return new Date().toISOString().replace("Z", `${String(Math.floor(Math.random() * 1000)).padStart(3, "0")}Z`);
}
function stampKey(v) {
  const m = String(v || "").match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?/);
  return m ? `${m[1]}.${(m[2] || "").padEnd(6, "0").slice(0, 6)}` : String(v || "");
}
export const sameStamp = (a, b) => stampKey(a) === stampKey(b);
export const stampTime = (v) => Date.parse(`${stampKey(v).slice(0, 23)}Z`) || 0;

// Giống nhau về nội dung. Không so chuỗi JSON: máy chủ (jsonb) trả các ô theo thứ tự khác lúc gửi lên, so chuỗi thì bản của
// chính mình cũng bị coi là "nơi khác vừa sửa".
export function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  return Object.keys(a).every((k) => a[k] === undefined || same(a[k], b[k])) && Object.keys(b).every((k) => b[k] === undefined || a[k] !== undefined);
}

function byId(list) {
  const m = new Map();
  (list || []).forEach((t) => { if (t && t.id) m.set(t.id, t); });
  return m;
}

// Một lệnh: ô nào mình sửa (khác bản gốc) thì lấy của mình, còn lại lấy bản trên máy chủ
export function mergeTrade(base, ours, theirs) {
  if (same(ours, base)) return theirs;
  if (same(theirs, base)) return ours;
  const out = { ...theirs };
  new Set([...Object.keys(ours), ...Object.keys(base)]).forEach((k) => {
    if (same(ours[k], base[k]) || untyped(base[k], ours[k], theirs[k])) return;
    if (ours[k] === undefined) delete out[k];
    else out[k] = k === "fxCond" ? joinCond(base[k], ours[k], theirs[k]) : ours[k];
  });
  return out;
}

// Bảng Sức mạnh đồng tiền là sáu ô nhỏ trong một khối: bên này mới bấm ô gấp khúc, bên kia máy vừa điền xu hướng thì giữ cả hai.
const samePair = (a, b) => plain(a) && plain(b) && a.base === b.base && a.quote === b.quote;
const joinCond = (base, ours, theirs) => (samePair(ours, theirs) ? mergeValue(samePair(base, ours) ? base : undefined, ours, theirs) : ours);

// Hai máy cùng TẠO một thứ mang cùng mã (điện thoại và máy tính cùng nhận một lệnh sàn): giữ một, ô nào bên này trống thì lấy
// bên kia. Một bên đã mở ra ghi (hết cờ mt5Draft) mà bên kia còn nguyên bản máy tạo thì lấy bản đã ghi làm chính.
const blank = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
// Bản gốc chưa có ô này, bên này để trống: là ô trống lúc mới tạo chứ không phải mình vừa xoá chữ → nơi khác có ghi thì giữ của họ.
const untyped = (base, ours, theirs) => base === undefined && blank(ours) && !blank(theirs);
function joinNew(ours, theirs) {
  if (!plain(ours) || !plain(theirs) || same(ours, theirs)) return ours;
  const [main, side] = ours.mt5Draft && !theirs.mt5Draft ? [theirs, ours] : [ours, theirs];
  const out = { ...side, ...main };
  Object.keys(side).forEach((k) => { if (blank(main[k]) && !blank(side[k])) out[k] = side[k]; });
  if (main.fxCond && side.fxCond) out.fxCond = joinCond(undefined, main.fxCond, side.fxCond);
  if (!main.mt5Draft) delete out.mt5Draft;
  return out;
}

const plain = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const numbers = (list) => list.some((x) => typeof x === "number"); // dãy số (các mức đi vốn) là một ô, không gộp từng số
const canon = (v) => {
  if (Array.isArray(v)) return `[${v.map(canon).join()}]`;
  if (plain(v)) return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join()}}`;
  return JSON.stringify(v) || "null";
};
// Nhận ra "cùng một dòng" giữa hai bản của một danh sách: theo mã; không có mã thì theo thứ nó nói về (lệnh đã tắt nhắc, lịch
// nhắc của tài khoản + khung, lượt kiểm tra setup của tài khoản + ngày + giờ); còn lại (chữ, ảnh) thì theo chính nội dung.
const rowKey = (x) => {
  if (!plain(x)) return canon(x);
  if (x.id) return `id ${x.id}`;
  if (x.tradeId) return `lệnh ${x.tradeId}`;
  if (x.accountId) return ["tk", x.accountId, x.timeframe, x.date, x.hour].map((v) => v || "").join("|");
  return canon(x);
};
const keyed = (list) => {
  const m = new Map();
  (list || []).forEach((x) => { let k = rowKey(x); while (m.has(k)) k += "+"; m.set(k, x); }); // hai dòng y hệt nhau vẫn là hai dòng
  return m;
};

// base = bản mà `ours` được sửa ra từ đó; theirs = bản đang nằm trên máy chủ; one = cách gộp một dòng hai bên cùng có;
// still(o, b) = dòng này mình chưa sửa gì so với bản gốc.
// Dòng nơi khác thêm → giữ; dòng mình xoá → bỏ; dòng nơi khác xoá mà mình không sửa → bỏ.
function mergeList(base, ours, theirs, one, first, still = same) {
  const [B, O, T] = [base, ours, theirs].map(keyed);
  const keep = new Map();
  O.forEach((o, k) => {
    const b = B.get(k), t = T.get(k);
    if (t !== undefined) keep.set(k, b !== undefined ? one(b, o, t) : first ? joinNew(t, o) : joinNew(o, t));
    else if (b === undefined || !still(o, b)) keep.set(k, o); // mình thêm, hoặc nơi khác xoá mà mình vừa sửa
  });
  T.forEach((t, k) => { if (!O.has(k) && !B.has(k)) keep.set(k, t); });
  // Thứ tự: mình không đổi chỗ dòng nào thì theo bản trên máy chủ (nơi khác có thể vừa kéo thả), không thì theo của mình.
  // Dòng chỉ một bên có thì đứng sau dòng liền trước nó ở bên đó.
  const common = (m) => [...m.keys()].filter((k) => B.has(k) && O.has(k) && T.has(k));
  const was = common(B);
  const [lead, side] = common(O).every((k, i) => k === was[i]) ? [T, O] : [O, T];
  const out = [...lead.keys()].filter((k) => keep.has(k));
  const placed = new Set(out);
  let before = null;
  side.forEach((_, k) => {
    if (!keep.has(k)) return;
    if (!placed.has(k)) { out.splice(before === null ? 0 : out.indexOf(before) + 1, 0, k); placed.add(k); }
    before = k;
  });
  return out.map((k) => keep.get(k));
}

// Danh sách lệnh: gộp theo từng lệnh, trong một lệnh thì theo từng ô (cả ô chốt bớt là MỘT ô — hai máy cùng ghi một lần chốt
// của sàn thì mỗi máy sinh một mã, gộp từng dòng là thành hai lần chốt).
export function mergeTrades(base, ours, theirs) {
  if (!Array.isArray(theirs) || !Array.isArray(base) || theirs === base || theirs === ours) return ours;
  return ours === base ? theirs : mergeList(base, ours, theirs, mergeTrade, false, onlyCode);
}
// Mã lệnh do app tự cấp: nơi khác xoá lệnh mà bên này chỉ mới đổi mã của nó thì vẫn là xoá.
const onlyCode = (o, b) => same(o.code === b.code ? o : { ...o, code: b.code }, b);

// Cùng luật với mergeTrades cho các mục khác (ghi chú, tài khoản, cài đặt…): khối ô thì gộp từng ô, danh sách thì gộp từng
// dòng. Cả hai nơi sửa cùng một ô thì lấy của mình.
// first = lần đầu đọc được mục này, trước đó màn hình chỉ hiện giá trị mặc định: dòng hai bên cùng có (lịch nhắc của một tài
// khoản) thì tin dòng trên máy chủ, vì dòng bên này dựng từ mặc định.
export function mergeValue(base, ours, theirs, first) {
  if (theirs === undefined || same(theirs, base)) return ours;
  if (same(ours, base) || untyped(base, ours, theirs)) return theirs;
  if (Array.isArray(ours) && Array.isArray(theirs)) {
    if (numbers(ours) || numbers(theirs)) return ours;
    return mergeList(Array.isArray(base) ? base : [], ours, theirs, (b, o, t) => mergeValue(b, o, t), first);
  }
  if (!plain(ours) || !plain(theirs)) return ours;
  const b = plain(base) ? base : {};
  const out = { ...theirs };
  new Set([...Object.keys(ours), ...Object.keys(b)]).forEach((k) => {
    const v = k in theirs || !same(ours[k], b[k]) ? mergeValue(b[k], ours[k], theirs[k], first) : undefined;
    if (v === undefined) delete out[k]; else out[k] = v;
  });
  return out;
}

// Lần gửi tưởng hỏng (mạng đứt lúc chờ trả lời) có khi máy chủ đã nhận. `maybe` = các bản gửi như vậy (value, gửi lúc at), sửa
// ra từ `base`. Trả `base` cộng những thay đổi đã thấy có trên máy chủ, để thay đổi tiếp theo tính từ đó: không thì thứ vừa
// thêm rồi xoá bị hiểu là "nơi khác thêm" và sống lại.
// Bản trên máy chủ ghi SAU lúc mình gửi (late) mà khác hẳn ở đúng ô đó thì lần sửa sau cùng thắng: lưu trên điện thoại rồi khoá
// máy ngay (đã tới nơi mà không kịp nghe trả lời), sang máy tính sửa tiếp, mở lại điện thoại thì chữ cũ đừng đè lên chữ mới.
export const landed = (base, maybe, theirs, wrote) => maybe.reduce((b, m) => arrived(b, m.value, theirs, wrote > m.at), base);
function arrived(base, v, theirs, late) {
  if (same(v, base)) return base;
  if (same(v, theirs)) return v;
  if (plain(v) && plain(theirs)) {
    const out = plain(base) ? { ...base } : {};
    new Set([...Object.keys(v), ...Object.keys(out)]).forEach((k) => {
      const x = arrived(out[k], v[k], theirs[k], late);
      if (x === undefined) delete out[k]; else out[k] = x;
    });
    return out;
  }
  if (!Array.isArray(v) || !Array.isArray(theirs) || numbers(v) || numbers(theirs)) return late && !same(theirs, base) ? v : base;
  const [B, V, T] = [Array.isArray(base) ? base : [], v, theirs].map(keyed);
  const out = [];
  V.forEach((x, k) => {
    if (T.has(k) && !B.has(k) && plain(x) && x.id) {
      // Dòng mới tạo trong bản gửi mà máy chủ cũng có. Cùng giờ tạo là bản gửi đã tới nơi; khác giờ là máy kia tự tạo lệnh sàn đó
      // (mã cố định): coi như hai bên cùng tạo, để joinNew ghép.
      if (same(x.createdAt, T.get(k).createdAt)) out.push(x);
    } else if (T.has(k)) out.push(arrived(B.get(k), x, T.get(k), late));
    else if (B.has(k)) out.push(late ? x : B.get(k)); // nơi khác xoá sau lúc mình gửi thì thôi, đừng dựng lại
  });
  B.forEach((x, k) => { if (!V.has(k) && T.has(k)) out.push(x); }); // đã xoá ở bản gửi mà máy chủ còn: bản gửi chưa tới
  return out;
}

// Máy vừa tính xong `ours` từ `base`; trong lúc chờ mạng danh sách đang có đã thành `now` → đắp phần máy điền lên bản mới nhất.
// Lệnh vừa bị xoá trong lúc đó thì thôi, không sống lại chỉ vì máy có điền thêm vào nó.
export function rebaseTrades(base, ours, now) {
  if (now === base) return ours;
  const left = byId(now);
  const had = byId(base);
  return mergeTrades(base, ours, now).filter((t) => !t || !t.id || left.has(t.id) || !had.has(t.id));
}
