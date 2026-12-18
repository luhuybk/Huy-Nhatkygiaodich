// Tab "Hộp thư" của trang Thông báo: mọi thông báo (tin bot Telegram, lệnh khớp / đóng, EA dời SL) chia theo loại.
// Loại "Tin tức" có thêm khung tin lớn sắp tới tính thẳng từ lịch tin. Xem src/lib/notifyFeed.js.
import { useEffect, useMemo, useState } from "react";
import { RefreshCw, CheckCheck, ChevronDown, ChevronRight } from "lucide-react";
import { safeGet } from "../lib/helpers.js";
import { NOTIFY_CATS, NOTIFY_CAT, getSeenAt, loadNotifyFeed, markSeen } from "../lib/notifyFeed.js";
import { useNavTab } from "../lib/useBackNav.js";
import { NEWS_KEY, guardOf, newsEvents, newsTimeVn, newsWhen, TIER_ICON } from "../../supabase/functions/_shared/newsCalendar.ts";

const SRC_LABEL = { "sl-reminder": "Bot", mt5: "MT5", ea: "EA", dnse: "DNSE" };
const vnDay = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
const hhmm = (ms) => new Date(ms).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" });

function dayLabel(day) {
  const today = vnDay(Date.now());
  const yest = vnDay(Date.now() - 86400000);
  if (day === today) return "Hôm nay";
  if (day === yest) return "Hôm qua";
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

// Nội dung tin bot: bỏ dòng trống đầu (ký tự ⠀) và dòng tiêu đề đã hiện ở trên
function bodyOf(it) {
  const lines = String(it.text || "").split("\n");
  const rest = [];
  let skipped = false;
  for (const l of lines) {
    const t = l.replace(/^[\s⠀]+/, "").trim();
    if (!skipped && (!t || t === it.title)) { if (t) skipped = true; continue; }
    skipped = true;
    rest.push(l.replace(/^⠀/, ""));
  }
  return rest.join("\n").trim();
}

function NewsAhead({ settings }) {
  const [store, setStore] = useState(undefined);
  useEffect(() => { safeGet(NEWS_KEY, null).then((v) => setStore(v || {})); }, []);
  const now = Date.now();
  const g = guardOf(settings?.newsGuard);
  const list = useMemo(
    () => (store === undefined ? [] : newsEvents(store).filter((e) => e.tier >= 1 && e.t >= now - g.after * 60000 && e.t <= now + 3 * 86400000)),
    [store, Math.floor(now / 60000)],
  );
  if (store === undefined) return null;
  return (
    <div className="notify-news">
      <div className="notify-news-head">📰 Tin lớn 3 ngày tới <span className="text-dim">· cấm vào lệnh {g.before} phút trước → {g.after} phút sau tin 🔴🟠 của đồng có trong mã</span></div>
      {list.length ? list.map((e) => {
        const inWin = now >= e.t - g.before * 60000 && now <= e.t + g.after * 60000;
        return (
          <div key={`${e.cur}-${e.name}-${e.t}`} className={`notify-news-row ${inWin && e.tier >= 2 ? "is-hot" : ""}`}>
            <span>{TIER_ICON[e.tier]}</span>
            <b>{e.name} {e.cur}</b>
            <span className="mono">{newsTimeVn(e.t, true)}</span>
            <span className="text-dim">{newsWhen(e, now)}</span>
            <span className={e.tier >= 2 ? "text-loss" : "text-dim"}>{inWin ? (e.tier >= 2 ? "⛔ ĐANG CẤM VÀO LỆNH" : "⚠️ cẩn thận") : e.tier >= 2 ? "⛔ không vào lệnh" : "⚠️ cẩn thận"}</span>
          </div>
        );
      }) : <div className="text-dim" style={{ fontSize: 12.5 }}>Không có tin 🔴🟠🟡 nào trong 3 ngày tới.</div>}
    </div>
  );
}

// Một dòng thông báo. withDay: hiện cả ngày (trong nhóm theo tài khoản không chia theo ngày); withAcc: tag tài khoản.
function NotifyRow({ it, seenBefore, open, setOpen, withDay, withAcc }) {
  const body = bodyOf(it);
  // Tin bot dài (tin sáng, bảng dời SL…) thì gập, bấm mới mở; lệnh / SL ngắn thì hiện luôn
  const fold = it.src === "sl-reminder" && !!body;
  const isOpen = !fold || !!open[it.id];
  const c = NOTIFY_CAT[it.cat] || NOTIFY_CAT.he;
  const day = withDay ? dayLabel(vnDay(it.at)) : "";
  return (
    <div className={`notify-item cat-${it.cat} ${it.at > seenBefore ? "is-new" : ""}`}>
      <button type="button" className="notify-item-head" onClick={() => fold && setOpen((o) => ({ ...o, [it.id]: !o[it.id] }))}>
        <span className="notify-item-time mono">{day && day !== "Hôm nay" ? <small>{day} </small> : null}{it.allDay ? <small>cả ngày</small> : hhmm(it.at)}</span>
        {it.kind ? (
          <span className={`notify-kind kind-${it.kind}`}>{it.kind === "in" ? "📥 VÀO" : "📤 RA"}</span>
        ) : <span className="notify-item-cat" title={c.label}>{c.icon}</span>}
        {withAcc && it.acc ? <span className="notify-acc">{it.acc}</span> : null}
        <span className="notify-item-title">{it.title}</span>
        {it.kind === "out" && Number.isFinite(it.pnl) ? <span className={`mono ${it.pnl >= 0 ? "text-win" : "text-loss"}`}>{it.pnl >= 0 ? "Lãi" : "Lỗ"}</span> : null}
        <span className="notify-item-src">{SRC_LABEL[it.src] || it.src}</span>
        {fold ? (isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />) : <span style={{ width: 13 }} />}
      </button>
      {body && isOpen ? <pre className="notify-item-body">{body}</pre> : null}
    </div>
  );
}

// Dời SL và Lệnh vào / đóng: chia theo NGÀY trước, trong mỗi ngày chia theo TÀI KHOẢN. Ngày và tài khoản đều thu gọn /
// thả ra được; mặc định ngày mới nhất mở, ngày cũ gập. Bấm tay thì nhớ (localStorage, 30 ngày).
const CLOSED_KEY = "notifyClosedGroups";
const readClosed = () => { try { return JSON.parse(localStorage.getItem(CLOSED_KEY) || "{}") || {}; } catch { return {}; } };

function DayAccountGroups({ cat, list, seenBefore, open, setOpen }) {
  const [closed, setClosed] = useState(readClosed);
  const save = (next) => {
    const cut = vnDay(Date.now() - 30 * 86400000);
    const kept = Object.fromEntries(Object.entries(next).filter(([k]) => (k.split("|")[1] || "") >= cut));
    setClosed(kept);
    localStorage.setItem(CLOSED_KEY, JSON.stringify(kept));
  };
  const days = useMemo(() => {
    const m = new Map();
    for (const it of list) {
      const d = vnDay(it.at);
      if (!m.has(d)) m.set(d, new Map());
      const acc = it.acc || "Không rõ tài khoản";
      const g = m.get(d);
      if (!g.has(acc)) g.set(acc, []);
      g.get(acc).push(it);
    }
    return [...m.entries()].map(([d, g]) => [d, [...g.entries()].sort((a, b) => b[1][0].at - a[1][0].at)]);
  }, [list]);
  const firstDay = days[0]?.[0];
  const dayKey = (d) => `${cat}|${d}`;
  const accKey = (d, acc) => `${cat}|${d}|${acc}`;
  const isClosed = (k, d) => (k in closed ? closed[k] : d !== firstDay);
  const allKeys = days.flatMap(([d, g]) => [[dayKey(d), d], ...g.map(([acc]) => [accKey(d, acc), d])]);
  const allClosed = days.every(([d]) => isClosed(dayKey(d), d));
  const setAll = (v) => save({ ...closed, ...Object.fromEntries(allKeys.map(([k]) => [k, v])) });
  const summary = (items) => {
    const nIn = items.filter((x) => x.kind === "in").length, nOut = items.filter((x) => x.kind === "out").length;
    const pnl = items.reduce((t, x) => t + (x.kind === "out" && Number.isFinite(x.pnl) ? x.pnl : 0), 0);
    const hasPnl = items.some((x) => x.kind === "out" && Number.isFinite(x.pnl));
    return cat === "lenh" ? (
      <span className="text-dim">
        <span className="text-win">{nIn} vào</span> · {nOut} ra
        {hasPnl ? <> · <span className={pnl >= 0 ? "text-win" : "text-loss"}>{pnl >= 0 ? "+" : "−"}{Math.abs(Math.round(pnl * 100) / 100).toLocaleString("vi-VN")}</span></> : null}
      </span>
    ) : <span className="text-dim">{items.length} tin</span>;
  };
  const fresh = (items) => items.filter((x) => x.at > seenBefore).length;
  return (
    <>
      <div className="notify-group-tools">
        <span className="text-dim">{days.length} ngày · bấm ngày hoặc tài khoản để thu gọn / thả ra</span>
        <button type="button" className="btn btn-ghost btn-xs" onClick={() => setAll(!allClosed)}>
          {allClosed ? <><ChevronDown size={12} /> Thả ra hết</> : <><ChevronRight size={12} /> Thu gọn hết</>}
        </button>
      </div>
      {days.map(([d, groups]) => {
        const all = groups.flatMap(([, x]) => x);
        const dClosed = isClosed(dayKey(d), d);
        const nf = fresh(all);
        return (
          <div key={d} className="notify-day">
            <button type="button" className="notify-day-head notify-day-btn" onClick={() => save({ ...closed, [dayKey(d)]: !dClosed })}>
              {dClosed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
              <span>{dayLabel(d)}</span>
              <span className="notify-day-meta">{groups.length} tài khoản · {summary(all)}</span>
              {nf ? <span className="notify-chip-new">{nf} mới</span> : null}
            </button>
            {dClosed ? null : groups.map(([acc, items]) => {
              const k = accKey(d, acc);
              const aClosed = k in closed ? closed[k] : false;
              const nfa = fresh(items);
              return (
                <div key={acc} className={`notify-group ${aClosed ? "is-closed" : ""}`}>
                  <button type="button" className="notify-group-head" onClick={() => save({ ...closed, [k]: !aClosed })}>
                    {aClosed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    <b>{acc}</b>
                    {summary(items)}
                    {nfa ? <span className="notify-chip-new">{nfa} mới</span> : null}
                    <span style={{ flex: 1 }} />
                    <span className="text-dim mono" style={{ fontSize: 11.5 }}>{items[0].allDay ? "cả ngày" : `gần nhất ${hhmm(items[0].at)}`}</span>
                  </button>
                  {aClosed ? null : (
                    <div className="notify-group-body">
                      {items.map((it) => <NotifyRow key={it.id} it={it} seenBefore={seenBefore} open={open} setOpen={setOpen} />)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </>
  );
}

export function NotifyInbox({ accounts, settings }) {
  const [cat, setCat] = useNavTab("notifyCat", "all", { sticky: true, allowed: ["all", ...NOTIFY_CATS.map((c) => c.id)] });
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState({});
  const [dir, setDir] = useNavTab("notifyLenhDir", "all", { sticky: true, allowed: ["all", "in", "out"] }); // Lệnh: tất cả / vào / ra
  // Dấu "mới" theo lần xem trước — mở hộp thư là tính đã xem, nhưng chấm vẫn giữ tới khi rời trang
  const [seenBefore] = useState(() => getSeenAt());

  const load = async () => {
    setBusy(true);
    const r = await loadNotifyFeed(accounts);
    setData(r);
    setBusy(false);
  };
  useEffect(() => {
    load().then(() => markSeen());
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const items = data?.items || [];
  const counts = useMemo(() => {
    const c = {};
    for (const it of items) {
      c[it.cat] = c[it.cat] || { n: 0, fresh: 0 };
      c[it.cat].n++;
      if (it.at > seenBefore) c[it.cat].fresh++;
    }
    return c;
  }, [items, seenBefore]);
  const shown = (cat === "all" ? items : items.filter((x) => x.cat === cat))
    .filter((x) => cat !== "lenh" || dir === "all" || x.kind === dir);
  const byAccount = cat === "sl" || cat === "lenh";
  const groups = useMemo(() => {
    const m = new Map();
    for (const it of shown.slice(0, 300)) {
      const d = vnDay(it.at);
      if (!m.has(d)) m.set(d, []);
      m.get(d).push(it);
    }
    return [...m.entries()];
  }, [shown]);
  const freshAll = items.filter((x) => x.at > seenBefore).length;

  const Chip = ({ id, icon, label }) => {
    const c = id === "all" ? { n: items.length, fresh: freshAll } : counts[id] || { n: 0, fresh: 0 };
    return (
      <button type="button" className={`notify-chip ${cat === id ? "is-on" : ""}`} onClick={() => setCat(id)} title={NOTIFY_CAT[id]?.hint || "Mọi loại"}>
        {icon ? <span>{icon}</span> : null} {label}
        <span className="notify-chip-n">{c.n}</span>
        {c.fresh ? <span className="notify-chip-new">{c.fresh} mới</span> : null}
      </button>
    );
  };

  return (
    <div className="notify-inbox">
      <p className="plan-hint" style={{ marginTop: 4 }}>
        Mọi tin bot đã gửi Telegram (giữ 30 ngày) + lệnh khớp / đóng và các lần EA dời SL, chia theo loại. Tin bot chỉ có từ khi bản này chạy (18/12);
        lệnh và SL lấy từ dữ liệu EA sẵn có (SL giữ 3 ngày).
      </p>
      <div className="notify-chips">
        <Chip id="all" label="Tất cả" />
        {NOTIFY_CATS.map((c) => <Chip key={c.id} id={c.id} icon={c.icon} label={c.label} />)}
        <span style={{ flex: 1 }} />
        <button type="button" className="btn btn-ghost btn-xs" onClick={load} disabled={busy}><RefreshCw size={12} className={busy ? "spin" : ""} /> Tải lại</button>
        <button type="button" className="btn btn-ghost btn-xs" onClick={() => markSeen()}><CheckCheck size={12} /> Đã xem hết</button>
      </div>
      {cat === "tin" ? <NewsAhead settings={settings} /> : null}
      {cat !== "all" && NOTIFY_CAT[cat] ? <p className="plan-hint" style={{ margin: "6px 0 10px" }}>{NOTIFY_CAT[cat].hint}.</p> : null}
      {cat === "lenh" ? (
        <div className="notify-chips" style={{ marginTop: 0 }}>
          {[["all", "Cả vào và ra"], ["in", "📥 Chỉ lệnh vào"], ["out", "📤 Chỉ lệnh đóng"]].map(([id, label]) => (
            <button key={id} type="button" className={`notify-chip ${dir === id ? "is-on" : ""}`} onClick={() => setDir(id)}>
              {label} <span className="notify-chip-n">{items.filter((x) => x.cat === "lenh" && (id === "all" || x.kind === id)).length}</span>
            </button>
          ))}
        </div>
      ) : null}
      {data === null ? <div className="text-dim" style={{ padding: 16 }}>Đang tải…</div> : !shown.length ? (
        <div className="text-dim" style={{ padding: 16 }}>Chưa có thông báo nào{cat !== "all" ? " loại này" : ""} trong 14 ngày qua.</div>
      ) : byAccount ? (
        <DayAccountGroups cat={cat} list={shown} seenBefore={seenBefore} open={open} setOpen={setOpen} />
      ) : groups.map(([day, list]) => (
        <div key={day} className="notify-day">
          <div className="notify-day-head">{dayLabel(day)} <span className="text-dim">· {list.length}</span></div>
          {list.map((it) => <NotifyRow key={it.id} it={it} seenBefore={seenBefore} open={open} setOpen={setOpen} withAcc={!!it.acc && it.src !== "sl-reminder"} />)}
        </div>
      ))}
    </div>
  );
}
