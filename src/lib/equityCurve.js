// Đường cong vốn quy về mốc 100 của từng tài khoản (hoặc cả nhóm): chỉ số cuối mỗi ngày có chốt lệnh, các đợt sụt tính
// theo % từ đỉnh, và lãi lỗ từng tháng. Nạp / rút không làm chỉ số nhảy (time-weighted — buildTWRCurve).
import { buildTWRCurve, familyScope, isAccountClosed, todayStr } from "./helpers.js";
import { tsOf } from "./groupPerf.js";

const DAY = 864e5;
const nextMonth = (key) => { const [y, m] = key.split("-").map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; };

// null = chưa có lệnh nào chốt. noCapital = có lệnh nhưng chưa ghi Vốn ban đầu nên không tính được phần trăm.
export function equityOf(account, resources, ledger, trades, today = todayStr()) {
  // Phải truyền phạm vi cả nhóm: tài khoản tổng (Forex) không có lệnh đứng tên nó, thiếu phạm vi là đường nằm im ở 100.
  const scope = familyScope(account, resources.accounts, resources.fxRates);
  const byDay = new Map(); // ngày → chỉ số sau lệnh chốt cuối cùng của ngày
  buildTWRCurve(account, ledger, trades, scope).slice(1).forEach((p) => { if (p.date && p.date !== "—") byDay.set(p.date, p.index); });
  const dates = [...byDay.keys()].sort();
  if (!dates.length) return null;
  const closed = isAccountClosed(account);
  const base = { account, isGroup: scope.isGroup, members: scope.members.map((a) => a.name), closed, from: dates[0], last: dates[dates.length - 1] };
  if (!(scope.initial > 0) && dates.every((d) => byDay.get(d) === 100)) return { ...base, noCapital: true };

  const start = tsOf(dates[0]) - DAY;
  const days = [{ ts: start, date: "", index: 100, peak: 100, dd: 0 }];
  const episodes = [];
  let peak = 100, peakDate = "", ep = null;
  dates.forEach((date) => {
    const ts = tsOf(date);
    const index = byDay.get(date);
    if (index >= peak - 1e-9) {
      if (ep) { ep.back = date; ep.backTs = ts; ep = null; }
      peak = Math.max(peak, index); peakDate = date;
    } else {
      if (!ep) {
        ep = { peak, peakDate, peakTs: peakDate ? tsOf(peakDate) : start, depth: 0, low: date, lowTs: ts, lowIndex: index, back: "", backTs: null };
        episodes.push(ep);
      }
      const dd = (index / peak - 1) * 100;
      if (dd < ep.depth) { ep.depth = dd; ep.low = date; ep.lowTs = ts; ep.lowIndex = index; }
    }
    days.push({ ts, date, index, peak, dd: Math.min(0, (index / peak - 1) * 100) });
  });
  const last = days[days.length - 1];
  // Tài khoản còn chạy thì kéo đường tới hôm nay, để thấy đã nằm im bao lâu và các tài khoản dừng cùng một mốc.
  if (!closed && last.date < today) days.push({ ...last, ts: tsOf(today), date: today, idle: true });

  const months = [];
  let prev = 100;
  const end = (closed ? last.date : today).slice(0, 7);
  for (let key = dates[0].slice(0, 7), k = 0; key <= end && k < 600; key = nextMonth(key), k += 1) {
    const inMonth = dates.filter((d) => d.startsWith(key));
    const close = inMonth.length ? byDay.get(inMonth[inMonth.length - 1]) : prev;
    months.push({ key, ret: inMonth.length ? (close / prev - 1) * 100 : null });
    prev = close;
  }
  return {
    ...base, days, episodes, months,
    now: last.index, total: last.index - 100, peak, peakDate, dd: last.dd,
    open: ep, deepest: episodes.reduce((b, e) => (!b || e.depth < b.depth ? e : b), null),
  };
}

// Mọi tài khoản trên cùng một trục thời gian: [{ ts, [id]: chỉ số }]. Trước ngày bắt đầu và sau khi đóng thì để trống.
export function compareLines(list) {
  const stamps = [...new Set(list.flatMap((e) => e.days.map((d) => d.ts)))].sort((a, b) => a - b);
  const walk = list.map((e) => ({ id: e.account.id, days: e.days, i: -1 }));
  return stamps.map((ts) => {
    const row = { ts };
    walk.forEach((w) => {
      while (w.i + 1 < w.days.length && w.days[w.i + 1].ts <= ts) w.i += 1;
      if (w.i >= 0 && ts <= w.days[w.days.length - 1].ts) row[w.id] = w.days[w.i].index;
    });
    return row;
  });
}
