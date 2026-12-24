// Gom lệnh đã đóng theo một chiều (mã, đồng tiền, setup, ĐCT, thứ, lựa chọn chấm lệnh…) cho các trang Hiệu suất, Phân
// tích và Phân tích lệnh. Mỗi nhóm phải trả lời được ba câu:
//   1. mang về bao nhiêu R;
//   2. có phải chỉ nhờ một lệnh lớn không (bỏ lệnh lớn nhất ra còn bao nhiêu);
//   3. khác mặt bằng chung thật, hay bốc đại cùng số lệnh cũng ra như vậy (addLuck).
// Đầu vào luôn là danh sách của closedOf / closedOfUSD: [{ t, r }].
import { structureScoreNumber } from "./constants.js";
import { byCloseOrder, closeKey, dateKey, symbolGroupKey, symbolStatKey } from "./helpers.js";

const MIN_TEST = 5; // dưới mức này không xét hên xui, ghi thẳng là ít lệnh
export const MIN_SURE = 20; // chưa đủ số này thì cao nhất chỉ là "có vẻ" — cùng mốc với trang Kỳ vọng & R
export const RECENT = 24;
const TRIES = 6000;

const sum = (a) => a.reduce((x, y) => x + y, 0);
export const hasR = (x) => x.r.rr !== null && Number.isFinite(x.r.rr);
const byCloseTime = (list) => [...(list || [])].sort((a, b) => byCloseOrder(a.t, b.t));

function perfRow(key, items) {
  const withR = items.filter(hasR);
  const rs = withR.map((x) => x.r.rr);
  const totalR = sum(rs);
  const top = withR.reduce((b, x) => (!b || x.r.rr > b.r.rr ? x : b), null);
  return {
    key, items, n: items.length, nR: rs.length,
    wins: items.filter((x) => x.r.outcome === "win").length,
    losses: items.filter((x) => x.r.outcome === "loss").length,
    totalR, avgR: rs.length ? totalR / rs.length : null, pnl: sum(items.map((x) => x.r.profit || 0)),
    top, rest: top ? totalR - top.r.rr : 0,
    recent: withR.slice(-RECENT),
  };
}

// Bỏ k lệnh lớn nhất ra thì còn bao nhiêu: nhóm chỉ sống nhờ vài lệnh thì chưa gọi là có lợi thế được. Bỏ xong mà còn quá ít
// lệnh thì con số đó không nói lên gì, trả null.
export function withoutTop(row, k = 3) {
  const rs = row.items.filter(hasR).map((x) => x.r.rr).sort((a, b) => b - a).slice(k);
  return rs.length >= MIN_TEST ? { totalR: sum(rs), avgR: sum(rs) / rs.length } : null;
}

// keysOf(t) trả một khoá, nhiều khoá (lệnh EUR/USD tính cho cả EUR lẫn USD) hoặc rỗng (bỏ qua lệnh này).
export function perfRows(closed, keysOf) {
  const m = new Map();
  byCloseTime(closed).forEach((x) => {
    [].concat(keysOf(x.t)).forEach((k) => {
      if (k === null || k === undefined || k === "") return;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(x);
    });
  });
  return [...m].map(([key, items]) => perfRow(key, items));
}

const poolOf = (rows) => [...new Set(rows.flatMap((r) => r.items))].filter(hasR);

// Số ngẫu nhiên cố định theo hạt giống: mở lại trang thì nhãn không được đổi.
function seeded(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Bốc đại n lệnh từ cả rổ nhiều lần, đếm bao nhiêu lần ra trung bình tốt bằng / tệ bằng nhóm này (một phía).
function drawChance(rs, n, avg) {
  const N = rs.length;
  const total = sum(rs);
  const k = Math.min(n, N - n); // nhóm to hơn nửa rổ thì bốc phần còn lại cho nhanh, kết quả như nhau
  if (k <= 0) return 1;
  const a = rs.slice();
  const rnd = seeded(20261222 + n);
  const good = avg >= total / N;
  let hit = 0;
  for (let d = 0; d < TRIES; d += 1) {
    let s = 0;
    for (let i = 0; i < k; i += 1) {
      const j = i + Math.floor(rnd() * (N - i));
      const v = a[j]; a[j] = a[i]; a[i] = v;
      s += v;
    }
    const m = (k === n ? s : total - s) / n;
    if (good ? m >= avg - 1e-9 : m <= avg + 1e-9) hit += 1;
  }
  return (hit + 1) / (TRIES + 1);
}

// Thêm vào mỗi dòng: good (hơn hay kém mặt bằng), chance (tỉ lệ bốc đại cũng được thế), odds (đã tính tới việc đang soi
// nhiều nhóm cùng lúc: soi 40 mã thì kiểu gì cũng có vài mã trông rất đẹp chỉ nhờ may).
export function addLuck(rows) {
  const pool = poolOf(rows).map((x) => x.r.rr);
  const base = pool.length ? sum(pool) / pool.length : 0;
  const tested = rows.filter((r) => r.nR >= MIN_TEST).length;
  return rows.map((r) => {
    if (r.nR < MIN_TEST) return { ...r, base, good: r.avgR !== null && r.avgR >= base, chance: null, odds: null };
    const chance = drawChance(pool, r.nR, r.avgR);
    return { ...r, base, good: r.avgR >= base, chance, odds: 1 - (1 - Math.min(1, 2 * chance)) ** tested };
  });
}

export const VERDICTS = {
  sureGood: { label: "Tốt rõ", tone: "ok" },
  sureBad: { label: "Tệ rõ", tone: "bad" },
  leanGood: { label: "Có vẻ tốt", tone: "ok" },
  leanBad: { label: "Có vẻ tệ", tone: "bad" },
  oneBig: { label: "Nhờ 1 lệnh lớn", tone: "warn" },
  luck: { label: "Chưa nói lên gì", tone: "" },
  few: { label: "Ít lệnh quá", tone: "" },
  noR: { label: "Chưa ghi rủi ro", tone: "" },
};

export function verdictOf(row) {
  if (!row.nR) return "noR";
  if (row.nR < MIN_TEST) return "few";
  const sure = row.odds < 0.05 && row.nR >= MIN_SURE;
  const lean = row.odds < 0.35;
  // Trông tốt mà bỏ lệnh lớn nhất ra là hết lãi, hoặc chỉ còn ngang mặt bằng, thì công của một lệnh chứ không phải của nhóm.
  if (row.totalR > 0 && (row.rest <= 0 || (row.good && lean && row.rest / (row.nR - 1) <= row.base))) return "oneBig";
  if (sure) return row.good ? "sureGood" : "sureBad";
  if (lean) return row.good ? "leanGood" : "leanBad";
  return "luck";
}

export function chanceText(row) {
  if (row.chance === null) return `Mới ${row.nR} lệnh, thêm vài lệnh nữa là con số này có thể đảo ngược.`;
  const per100 = Math.round(row.chance * 100);
  return `Bốc đại ${row.nR} lệnh bất kỳ thì cứ 100 lần có ${per100 < 1 ? "chưa tới 1" : `khoảng ${per100}`} lần ${row.good ? "tốt" : "tệ"} cỡ này.`;
}

// ——— Các chiều ———

// Tên hiện của một mã đã gộp = cách ghi ở lệnh gần nhất; các cách ghi khác kèm theo để biết đã cộng chung những gì.
export function symbolNames(trades) {
  const m = new Map();
  (trades || []).forEach((t) => {
    const key = symbolStatKey(t.symbol);
    if (!key) return;
    const name = symbolGroupKey(t.symbol);
    const at = `${t.entryDate || ""} ${t.entryTime || ""}`;
    if (!m.has(key)) m.set(key, { label: name, at, all: new Set() });
    const g = m.get(key);
    g.all.add(name);
    if (at >= g.at) { g.at = at; g.label = name; }
  });
  return new Map([...m].map(([key, g]) => [key, { label: g.label, aka: [...g.all].filter((x) => x !== g.label).sort() }]));
}

const FX_PAIR = /^([A-Z]{3})\/([A-Z]{3})$/;
export const currenciesOf = (t) => {
  const m = symbolStatKey(t.symbol).match(FX_PAIR);
  return m ? [m[1], m[2]] : [];
};

// Buổi vào lệnh theo giờ ghi ở lệnh (giờ Việt Nam).
export const DAY_PARTS = ["Sáng (6–11h)", "Trưa (11–14h)", "Chiều (14–18h)", "Tối (18–22h)", "Khuya (22–6h)"];
export function dayPartOf(t) {
  const m = /^(\d{1,2}):/.exec(t.entryTime || "");
  if (!m) return null;
  const h = Number(m[1]);
  return h >= 22 || h < 6 ? DAY_PARTS[4] : h < 11 ? DAY_PARTS[0] : h < 14 ? DAY_PARTS[1] : h < 18 ? DAY_PARTS[2] : DAY_PARTS[3];
}

// Chuỗi đang có lúc bấm vào lệnh (bảng "Ngưỡng tâm lý" ở trang Chuỗi). Giữ nhiều lệnh cùng lúc thì lệnh đứng ngay trước trong sổ
// thường đóng SAU khi lệnh này đã vào, lúc đó chưa ai biết nó thắng hay thua. Nên mỗi lệnh chỉ đếm những lệnh đã đóng trước phút
// vào của nó. Lệnh không đủ giờ vào, giờ ra thì không xếp được: bỏ ra và trả kèm trong `skipped`.
const RUN_CAP = 3; // từ 3 lệnh liền trở lên gom một dòng, tách nữa thì mỗi dòng quá ít lệnh
const runLabel = (k) => (k ? `Sau ${Math.abs(k)}${Math.abs(k) >= RUN_CAP ? "+" : ""} lệnh ${k > 0 ? "thắng" : "thua"}` : "Lệnh mở đầu");
export function entryRuns(closed) {
  const done = byCloseTime(closed);
  const enter = (x) => `${x.t.entryDate} ${x.t.entryTime}`;
  const timed = done.filter((x) => x.t.entryDate && x.t.entryTime && x.t.exitDate && x.t.exitTime && closeKey(x.t) > enter(x));
  const at = new Map();
  let run = 0, i = 0;
  [...timed].sort((a, b) => enter(a).localeCompare(enter(b))).forEach((x) => {
    for (; i < done.length && closeKey(done[i].t) < enter(x); i += 1) {
      const o = done[i].r.outcome;
      if (o === "win") run = Math.max(run, 0) + 1; else if (o === "loss") run = Math.min(run, 0) - 1; // hoà không làm đứt chuỗi
    }
    at.set(x.t, Math.max(-RUN_CAP, Math.min(RUN_CAP, run)));
  });
  // Lúc đang thua lên đầu vì đó là câu hỏi của bảng, rồi tới lúc đang thắng.
  const rank = (k) => (k < 0 ? -k : k ? 10 + k : 99);
  const rows = addLuck(perfRows(timed, (t) => at.get(t))).map((r) => ({ ...r, verdict: verdictOf(r), label: runLabel(r.key) }));
  return { rows: rows.sort((a, b) => rank(a.key) - rank(b.key)), skipped: done.filter((x) => !at.has(x.t)) };
}

const scoreOf = (t) => structureScoreNumber(t.structureScore);
export const UNSCORED = "Chưa chấm";
// Thang của chỉ báo Xu Hướng Tự Động · CS: số nguyên 0 → 6 (lệnh chấm theo thang cũ đã được tính lại, xem lib/fxAuto.js)
export const SCORE_BANDS = ["Thấp (0–3)", "Vừa (4)", "Cao (5–6)"];
export function scoreBandOf(t) {
  const v = scoreOf(t);
  return v === null ? UNSCORED : v < 3.5 ? SCORE_BANDS[0] : v < 5 ? SCORE_BANDS[1] : SCORE_BANDS[2];
}

// Điểm cấu trúc cao hơn có đi kèm R cao hơn không: tương quan hạng (Spearman), không bị vài lệnh +10R kéo lệch.
export function scoreTrend(closed) {
  const pts = closed.filter((x) => hasR(x) && scoreOf(x.t) !== null).map((x) => [scoreOf(x.t), x.r.rr]);
  const n = pts.length;
  if (n < MIN_SURE) return { n, rho: null, z: null };
  const ranks = (vals) => {
    const idx = vals.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const out = new Array(n);
    for (let i = 0; i < n;) {
      let j = i;
      while (j + 1 < n && idx[j + 1][0] === idx[i][0]) j += 1;
      for (let k = i; k <= j; k += 1) out[idx[k][1]] = (i + j) / 2;
      i = j + 1;
    }
    return out;
  };
  const a = ranks(pts.map((p) => p[0]));
  const b = ranks(pts.map((p) => p[1]));
  const mid = (n - 1) / 2;
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i += 1) { ab += (a[i] - mid) * (b[i] - mid); aa += (a[i] - mid) ** 2; bb += (b[i] - mid) ** 2; }
  const rho = aa && bb ? ab / Math.sqrt(aa * bb) : 0;
  return { n, rho, z: rho * Math.sqrt(n - 1) };
}

// Đường R cộng dồn của từng nhóm theo ngày đóng lệnh: [{ ts, date, "SB": 1.2, … }], bắt đầu ở 0.
const DAY = 864e5;
export const tsOf = (date) => new Date(`${date}T00:00:00`).getTime();
export function perfLines(rows) {
  const days = [...new Set(rows.flatMap((r) => r.items.filter(hasR).map((x) => dateKey(x.t)).filter(Boolean)))].sort();
  if (!days.length) return [];
  const byDay = rows.map((r) => {
    const m = new Map();
    r.items.filter(hasR).forEach((x) => { const d = dateKey(x.t); if (d) m.set(d, (m.get(d) || 0) + x.r.rr); });
    return { key: r.key, m, cum: 0 };
  });
  const start = { ts: tsOf(days[0]) - DAY, date: "" };
  byDay.forEach((g) => { start[g.key] = 0; });
  return [start, ...days.map((date) => {
    const p = { ts: tsOf(date), date };
    byDay.forEach((g) => { g.cum += g.m.get(date) || 0; p[g.key] = Number(g.cum.toFixed(2)); });
    return p;
  })];
}

// Vạch cho trục thời gian thật (khoảng trống giữa hai lệnh cách nhau 3 tuần phải dài hơn cách 1 ngày): đầu mỗi tháng.
// Khoảng đang xem chưa có hai đầu tháng thì chia theo ngày, không thì trục chỉ ghi "T11 T11 T11".
export function monthTicks(from, to) {
  const out = [];
  const d = new Date(from);
  d.setHours(0, 0, 0, 0);
  const day = new Date(d);
  d.setDate(1);
  d.setMonth(d.getMonth() + 1);
  while (d.getTime() <= to) { out.push(d.getTime()); d.setMonth(d.getMonth() + 1); }
  if (out.length > 1) return out;
  const step = Math.max(1, Math.ceil((to - from) / 864e5 / 6));
  const days = [];
  for (; day.getTime() <= to; day.setDate(day.getDate() + step)) days.push(Math.max(from, day.getTime()));
  return days;
}
export const monthTickLabel = (ts) => {
  const d = new Date(ts);
  if (d.getDate() !== 1) return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
  return `T${d.getMonth() + 1}${d.getMonth() === 0 ? `/${String(d.getFullYear()).slice(2)}` : ""}`;
};
