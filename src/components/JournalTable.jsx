// Bảng lệnh dùng chung: trang Nhật ký và danh sách lệnh ở các trang phân tích.
// Máy tính: Mã + Symbol đứng yên bên trái khi kéo ngang, mỗi lượt vẽ 80 dòng, cuộn gần hết thì vẽ tiếp.
// Điện thoại: mỗi lệnh hai dòng, không phải kéo ngang.
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AlertCircle, ArrowUpDown, Pencil, StickyNote } from "lucide-react";
import { AccountTag, ConfirmButton, ImagePreviewStrip as Strip } from "./ui.jsx";
import { TypeTags, useTradeTags } from "./TypeTags.jsx";
import { assetGroupInfo, assetGroupOf } from "../lib/assetGroups.js";
import { chaseOf, entryTypeLabel, fmtSlip, fmtSpreadPct, slipOf, slipText, spreadPctOf, spreadTone, spreadToneClass } from "../lib/spreadLog.js";
import { GRADE_OPTIONS } from "../lib/constants.js";
import { isExiting, avgPillarScore, brokerPending, computeResult, fmtMoney, fmtR, missingCompletionFields, openTradeIssues, readLocalUi, reviewState, tradeCompletion, tradeCurrency, tradeImageShots, tradeProfitUSD, writeLocalUi } from "../lib/helpers.js";

// Ô trống trước đây là dấu gạch ngang đậm ngang chữ thật; giờ lùi hẳn ra sau để mắt bỏ qua.
export const EMPTY = <span className="cell-empty">·</span>;

// Các cột có thể bấm để sắp xếp — key khớp với tradeSortValue() ở helpers.js.
// `num` = căn phải + chữ số đều bề ngang để so sánh theo cột. `soft` = dữ liệu ngữ cảnh, làm mờ
// đi. `strong` = kết quả của lệnh, thứ mắt phải bắt được đầu tiên.
export const JOURNAL_COLUMNS = [
  { id: "code", key: "code", label: "Mã", soft: true },
  { id: "entryDate", key: "entryDate", label: "Ngày" },
  { id: "account", key: "account", label: "Tài khoản", soft: true },
  { id: "symbol", key: "symbol", label: "Symbol" },
  { id: "type", key: "type", label: "Loại lệnh" },
  { id: "asset", key: "asset", label: "Loại tài sản", soft: true },
  { id: "images", key: null, label: "Ảnh" },
  { id: "direction", key: "direction", label: "Hướng" },
  { id: "entryType", key: "entryType", label: "Vào bằng", soft: true },
  { id: "setup", key: "setup", label: "Setup" },
  { id: "timeframe", key: "timeframe", label: "TF", soft: true },
  { id: "riskPercent", key: "riskPercent", label: "%Risk", num: true, soft: true },
  { id: "spread", key: "spread", label: "Spread/SL", num: true, soft: true },
  { id: "slip", key: "slip", label: "Trượt giá", num: true, soft: true },
  { id: "profit", key: "profit", label: "Lãi/Lỗ", num: true, strong: true },
  { id: "rr", key: "rr", label: "RR", num: true, strong: true },
  { id: "status", key: "status", label: "Kết quả" },
  { id: "score", key: "score", label: "Chấm điểm", num: true, soft: true },
  { id: "review", key: "review", label: "Nhìn lại", soft: true },
  { id: "grade", key: "grade", label: "Đánh giá" },
  { id: "completion", key: "completion", label: "Tiến độ", num: true, soft: true },
  { id: "hasLesson", key: "hasLesson", label: "Bài học", soft: true },
];
export const JOURNAL_COLUMN_IDS = JOURNAL_COLUMNS.map((c) => c.id);
// Cột thêm sau này: bố cục cột đã lưu từ trước chưa có nó nên phải tự chèn vào, không thì không bao
// giờ hiện. Tắt nó đi thì lưu kèm dấu "!id" để lần sau không bị chèn lại.
const LATER_COLUMNS = ["asset", "code", "spread", "slip", "entryType", "type"];
export const withHiddenMarks = (ids) => [...ids, ...LATER_COLUMNS.filter((id) => !ids.includes(id)).map((id) => `!${id}`)];

export function normalizeJournalColumns(value) {
  if (!Array.isArray(value)) return JOURNAL_COLUMN_IDS;
  // Cột Checklist đã thành cột Cần review. Đổi tên tại chỗ chứ không bỏ đi: bỏ đi thì bố cục
  // cột đã lưu của bạn mất một cột, và cột mới không bao giờ tự hiện ra cho tới khi bạn vào
  // trình chọn cột bật tay.
  const known = value.map((id) => (id === "checklist" ? "review" : id))
    .filter((id, i, arr) => JOURNAL_COLUMN_IDS.includes(id) && arr.indexOf(id) === i);
  LATER_COLUMNS.forEach((id) => {
    if (known.includes(id) || value.includes(`!${id}`) || !known.length) return;
    // Chèn ngay sau cột đứng trước nó trong bảng gốc (cột Loại tài sản đứng sau Symbol).
    const prev = JOURNAL_COLUMN_IDS.slice(0, JOURNAL_COLUMN_IDS.indexOf(id)).reverse().find((x) => known.includes(x));
    known.splice(prev ? known.indexOf(prev) + 1 : 0, 0, id);
  });
  // Ẩn hết thì bảng thành một khối trống không cứu được bằng giao diện — quay về đủ cột.
  return known.length ? known : JOURNAL_COLUMN_IDS;
}

// Kết quả đứng ngay sau tên mã thì mở bảng là thấy, khỏi kéo ngang. Tắt được ở nút Cột; tệp CSV giữ thứ tự cũ.
const RESULT_FIRST = ["code", "symbol", "direction", "rr", "profit", "status"];
const FIRST_KEY = "journalResultFirst";
let resultFirst = String(readLocalUi(FIRST_KEY, true)) !== "false";
const firstSubs = new Set();
export const setResultFirst = (on) => { resultFirst = on; writeLocalUi(FIRST_KEY, on); firstSubs.forEach((f) => f()); };
export const useResultFirst = () => useSyncExternalStore((cb) => { firstSubs.add(cb); return () => firstSubs.delete(cb); }, () => resultFirst);

const narrowMq = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(max-width: 720px)") : null;
export const useNarrow = () => useSyncExternalStore(
  (cb) => { if (narrowMq) narrowMq.addEventListener("change", cb); return () => { if (narrowMq) narrowMq.removeEventListener("change", cb); }; },
  () => !!(narrowMq && narrowMq.matches)
);

// Chừa một chút dưới đáy để bảng không dán sát mép, và một sàn tối thiểu để màn hình thấp
// (hoặc bàn phím ảo che mất) không bóp bảng còn hai dòng.
const TABLE_BOTTOM_GAP = 20;
const MIN_TABLE_HEIGHT = 260;

// Bảng dính tiêu đề phải tự cuộn dọc, nên chiều cao của nó quyết định mọi thứ: đặt cứng
// bằng calc(100vh - 250px) là đoán mò — bộ lọc mở ra hay thanh "đã chọn N lệnh" hiện lên là
// đáy bảng tụt xuống dưới màn hình, trang bắt đầu cuộn, và tiêu đề dính trôi đi mất cùng cả
// bảng. Đo vị trí thật rồi kéo đáy bảng đúng tới mép dưới màn hình: trang hết chỗ để cuộn,
// mọi thao tác cuộn rơi vào trong bảng, tiêu đề đứng yên.
function useFitToViewport(ref, on) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !on) return undefined;
    const body = el.closest(".body");
    // Cộng phần trang đã cuộn: tính lại lúc trang đang cuộn xuống mà không cộng thì bảng cứ dài thêm mỗi lần.
    const fit = () => {
      el.style.maxHeight = `${Math.max(MIN_TABLE_HEIGHT, window.innerHeight - el.getBoundingClientRect().top - (body ? body.scrollTop : 0) - TABLE_BOTTOM_GAP)}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    // Đổi chiều cao khối phía trên (mở bộ lọc, hiện thanh chọn) không sinh sự kiện nào —
    // theo dõi chính khung cuộn của trang để tính lại.
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    if (ro && body) ro.observe(body);
    return () => { window.removeEventListener("resize", fit); if (ro) ro.disconnect(); };
  });
}

// Vẽ dần: 400 lệnh × 22 cột là hơn 26.000 phần tử, vẽ hết một lượt thì mở trang và gõ ô tìm đều khựng.
// `keep`: bảng chính nhớ số dòng đã vẽ, để sửa một lệnh ở giữa bảng rồi quay lại thì chỗ đó vẫn còn mà cuộn tới.
const STEP = 80;
let kept = { sig: "", n: STEP };
function useGrowingRows(total, sig, keep) {
  const [state, setState] = useState(() => (keep && kept.sig === sig ? kept : { sig, n: STEP }));
  const cur = state.sig === sig ? state : { sig, n: STEP };
  if (keep) kept = cur;
  const more = useRef(null);
  useEffect(() => {
    if (!more.current) return undefined;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setState({ sig, n: cur.n + STEP }); });
    io.observe(more.current);
    return () => io.disconnect();
  }, [sig, cur.n, total]);
  return [Math.min(cur.n, total), more];
}

const NO_RES = { checklistItems: [] };

// Mỗi cột trả { v: nội dung, cls, title, style, stop }. Chỉ tính những cột đang hiện.
const CELL = {
  code: (t) => ({ v: t.code ? <span className={`trade-code ${t.reentryOf ? "is-re" : ""}`} title={t.reentryOf ? "Lệnh vào lại (re-entry)" : "Mã lệnh"}>{t.code}</span> : EMPTY, cls: "mono" }),
  entryDate: (t) => ({ v: t.entryDate || EMPTY, cls: "mono" }),
  account: (t, x) => ({
    v: t.account ? <AccountTag name={t.account} accounts={x.res.accounts} />
      : t.mt5Login ? <span className="text-warn mono" title={`Lệnh đi từ MT5 #${t.mt5Login}${t.mt5Name ? ` (${t.mt5Name})` : ""} — số này chưa khai ở tài khoản nào. Điền "Số MT5" = ${t.mt5Login} cho đúng tài khoản ở trang Tài khoản thì lệnh tự nhận, hoặc mở lệnh chọn tài khoản tay.`}>MT5 #{t.mt5Login}</span>
        : EMPTY,
  }),
  symbol: (t) => ({ v: <>{t.symbol}{t.homeRun ? <span className="homerun-tag" title={t.homeRunNote || "Lệnh home-run"}>🚀</span> : null}</>, style: { fontWeight: 600 } }),
  type: (t, x) => { const tags = x.tagsOf(t); return { v: tags.length ? <TypeTags tags={tags} /> : EMPTY }; },
  asset: (t, x) => { const g = assetGroupInfo(assetGroupOf(t, x.res)); return { v: <span className="asset-tag" style={{ "--ag": g.color }}>{g.label}</span> }; },
  images: (t) => ({ v: <Strip items={tradeImageShots(t)} empty={false} />, stop: true }),
  direction: (t) => ({ v: <span className={`dir-pill ${t.direction}`}>{t.direction === "buy" ? "Buy" : "Sell"}</span> }),
  entryType: (t) => ({ v: t.entryType ? <span title={`${entryTypeLabel(t.entryType)}${t.entryTypeAuto ? " — tự ghi từ nút điền lệnh" : ""}`}>{entryTypeLabel(t.entryType, true)}</span> : EMPTY }),
  setup: (t) => ({ v: t.setup || t.setupVariant ? <>{t.setup || EMPTY}{t.setupVariant ? <span className="variant-tag" title={t.setupVariantNote || "Biến thể của setup"}>biến thể</span> : null}</> : EMPTY }),
  timeframe: (t) => ({ v: t.timeframe || EMPTY, cls: "mono" }),
  riskPercent: (t) => ({ v: t.riskPercent === "" || t.riskPercent === null || t.riskPercent === undefined ? EMPTY : `${t.riskPercent}%`, cls: "mono" }),
  spread: (t, x) => {
    const v = spreadPctOf(t);
    if (v === null) return { v: EMPTY, cls: "mono" };
    const tn = spreadTone(v, assetGroupOf(t, x.res) === "us");
    const sp = t.spreadInfo;
    return {
      v: <span className={tn === "win" ? "" : spreadToneClass(tn)} title={sp ? `Spread ${sp.spread} lúc bấm nút ${sp.broker === "think" ? "ThinkTrader" : "Exness"}${sp.pend ? " (lệnh chờ)" : ""} — chiếm ${fmtSpreadPct(v)} khoảng entry→SL ≈ mất ${fmtSpreadPct(v)} R` : t.spreadSrc === "ea" ? "EA đo lúc lệnh khớp (lệnh không qua nút điền lệnh): spread ÷ khoảng giá khớp→SL" : "Spread chiếm % khoảng entry→SL"}>{fmtSpreadPct(v)}</span>,
      cls: "mono",
    };
  },
  slip: (t) => {
    const s = slipOf(t);
    if (!s) {
      const c = chaseOf(t);
      return { v: c === null ? EMPTY : <span className="text-dim" title={`Chưa có giá khớp. So với entry kế hoạch: ${c > 0.05 ? "đuổi giá" : c < -0.05 ? "vào tốt hơn kế hoạch" : "đúng kế hoạch"} ${fmtSlip(c)}`}>…</span>, cls: "mono" };
    }
    return { v: <span className={s.odd ? "text-dim" : s.pctR > 5 ? "text-loss" : s.pctR < -0.05 ? "text-win" : ""} title={slipText(t)}>{fmtSlip(s.pctR)}{s.odd ? " ?" : s.via === "press" ? " ~" : ""}</span>, cls: "mono" };
  },
  profit: (t, x) => {
    const m = moneyOf(t, x);
    return {
      v: <>{m.value === null ? EMPTY : fmtMoney(m.value, tradeCurrency(t, x.res))}{x.r.partialCount ? <span className="partial-badge" title={`Đã chốt bớt ${x.r.partialCount} lần`}>×{x.r.partialCount}</span> : null}</>,
      cls: `mono ${m.cls}`,
      title: m.value === null ? "" : m.settled ? `Quy đổi: ${fmtMoney(tradeProfitUSD(t, x.res), "USD")}` : "Đã chốt bớt một phần — lệnh chưa đóng hẳn",
    };
  },
  rr: (t, x) => ({ v: x.r.rr === null ? EMPTY : fmtR(x.r.rr), cls: `mono ${rTone(x.r.rr)}` }),
  status: (t, x) => ({
    v: (
      <>
        {statusPill(x.r)}
        <IssueFlag trade={t} />
        {brokerPending(t) ? <span className="broker-dot" title="Kết quả do file sàn điền hộ, bạn chưa mở lệnh ra soát — phần đánh giá còn trống">sàn</span> : null}
      </>
    ),
  }),
  score: (t) => { const s = avgPillarScore(t); return { v: s === null ? EMPTY : `${s.toFixed(1)}★`, cls: `mono ${s === null ? "" : s >= 4 ? "text-win" : s <= 2 ? "text-loss" : ""}` }; },
  review: (t) => {
    const rv = reviewState(t);
    return {
      v: !rv ? EMPTY : (
        <span className={`review-tag ${rv.marked ? (rv.count ? "review-tag-marked" : "review-tag-due") : ""}`}
          title={`${rv.marked ? "Đang đánh dấu cần nhìn lại" : "Đã gỡ dấu"}${rv.count ? ` · ${rv.count} lần, gần nhất ${rv.lastDate || "—"}` : " · chưa nhìn lần nào"}${rv.reason ? `\n${rv.reason}` : ""}`}>
          {rv.marked ? "📌 " : ""}{rv.count ? `${rv.count} lần` : "chưa xem"}
        </span>
      ),
    };
  },
  grade: (t) => ({ v: t.tradeGrade ? <span className="grade-tag">{GRADE_OPTIONS.find((g) => g.id === t.tradeGrade)?.tone === "win" ? "👍" : "☠️"}</span> : EMPTY }),
  completion: (t) => {
    const c = tradeCompletion(t);
    const running = !isExiting(t);
    return {
      v: <>{c.percent < 100 ? <AlertCircle size={11} style={{ verticalAlign: -1, marginRight: 3 }} color="var(--loss)" /> : null}{running && c.percent === 100 ? "đủ" : `${c.percent}%`}</>,
      cls: `mono ${c.percent >= 80 ? "text-win" : c.percent < 40 ? "text-loss" : ""}`,
      title: c.percent < 100 ? `${c.done}/${c.total} mục${running ? " phần vào lệnh" : ""} — Còn thiếu: ${missingCompletionFields(t).join(", ")}`
        : running ? "Đủ phần vào lệnh. Phần thoát điền khi đóng lệnh." : `${c.done}/${c.total} mục — Đã hoàn thành đủ`,
    };
  },
  hasLesson: (t) => ({ v: t.hasLesson ? <StickyNote size={16} className="lesson-icon" /> : EMPTY, title: t.lessonNote || "" }),
};

const rTone = (v) => (v > 0 ? "text-win" : v < 0 ? "text-loss" : "");
// Lệnh chưa đóng hẳn nhưng đã chốt bớt thì vẫn cho thấy số tiền đã bỏ túi, để mờ đi vì chưa phải kết quả cuối của lệnh.
function moneyOf(t, x) {
  const settled = x.r.profit !== null;
  const value = settled ? x.r.profit : x.r.partialFilled ? x.r.partialProfit : null;
  return { settled, value, cls: value === null ? "" : settled ? rTone(value) : "partial-pending" };
}
const statusPill = (r) => (r.status === "open"
  ? <span className="status-pill open">Đang mở</span>
  : <span className={`status-pill ${r.outcome}`}>{r.outcome === "win" ? "Thắng" : r.outcome === "loss" ? "Thua" : "Hòa"}</span>);
function IssueFlag({ trade }) {
  const list = openTradeIssues(trade);
  return list.length ? <span className="issue-flag" title={list.map((i) => `${i.type || "Vấn đề"}: ${i.what || "chưa ghi"}`).join("\n")}>⚠ {list.length}</span> : null;
}

const Row = memo(function Row({ t, res, tagsOf, cols, pins, checked, act, can }) {
  const x = { res, tagsOf, r: computeResult(t) };
  return (
    <tr data-open={can.open ? "" : undefined} data-trade={t.id} onClick={can.open ? (e) => act.current.click(t, e) : undefined} className={t.hasLesson ? "row-has-lesson" : ""}
      style={can.open ? undefined : { cursor: "default" }} title={can.both ? "Bấm để xem chi tiết · bấm đúp để sửa" : undefined}>
      {can.select ? (
        <td className="jt-pin jt-check" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={checked} onChange={() => act.current.toggle(t.id)} aria-label="Chọn lệnh" />
        </td>
      ) : null}
      {cols.map((col) => {
        const c = CELL[col.id](t, x);
        return (
          <td key={col.id} title={c.title} onClick={c.stop ? (e) => e.stopPropagation() : undefined} style={{ ...c.style, ...pins[col.id] }}
            className={`${pins[col.id] ? "jt-pin" : ""} ${c.cls || ""} ${col.num ? "cell-num" : ""} ${col.soft ? "cell-soft" : ""} ${col.strong ? "cell-strong" : ""}`.trim()}>
            {c.v}
          </td>
        );
      })}
      <td onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", gap: 2 }}>
          {can.open ? <button type="button" className="row-btn" onClick={() => act.current.edit(t)} title={can.edit ? "Sửa lệnh" : "Xem lệnh"}><Pencil size={13} /></button> : null}
          {can.del ? <ConfirmButton onConfirm={() => act.current.del(t.id)} /> : null}
        </div>
      </td>
    </tr>
  );
});

const dayMonth = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : "");
const Card = memo(function Card({ t, res, act, can }) {
  const x = { res, r: computeResult(t) };
  const m = moneyOf(t, x);
  return (
    <div className={`jcard ${t.hasLesson ? "row-has-lesson" : ""}`} data-trade={t.id} role={can.open ? "button" : undefined} tabIndex={can.open ? 0 : undefined}
      onClick={can.open ? () => act.current.open(t) : undefined} onKeyDown={can.open ? (e) => { if (e.key === "Enter") act.current.open(t); } : undefined}>
      <div className="jcard-line">
        <b>{t.symbol || "—"}</b>
        <span className={`dir-pill ${t.direction}`}>{t.direction === "buy" ? "Buy" : "Sell"}</span>
        {t.homeRun ? <span className="homerun-tag">🚀</span> : null}
        <IssueFlag trade={t} />
        {x.r.status === "open" ? <span className="jcard-end">{statusPill(x.r)}</span> : <b className={`jcard-end mono ${rTone(x.r.rr)}`}>{x.r.rr === null ? "—" : fmtR(x.r.rr)}</b>}
      </div>
      <div className="jcard-line jcard-sub">
        <span className="mono">{dayMonth(t.entryDate)}</span>
        {t.account ? <AccountTag name={t.account} accounts={res.accounts} /> : null}
        <span className="mono">{t.code}</span>
        <span className={`jcard-end mono ${m.cls}`}>{m.value === null ? "" : fmtMoney(m.value, tradeCurrency(t, res))}</span>
      </div>
    </div>
  );
});

// sticky: chỉ bật cho bảng nhật ký chính. Mấy bảng con vài dòng nằm trong thẻ biểu đồ thì
// thêm một thanh cuộn nữa là thừa.
// `onDelete`, `onEdit` / `onEditForm` đều tuỳ chọn: bảng con chỉ để xem thì đừng truyền — nút thùng rác /
// bút chì tự ẩn và dòng không bấm được. Truyền hàm rỗng là nút vẫn hiện, bấm xác nhận xong không xoá gì.
// `resetKey`: đổi (bộ lọc, kiểu sắp xếp) thì danh sách về đầu và vẽ lại từ 80 dòng.
export function JournalTable({ trades, resources, onEdit, onEditForm, onDelete, selected, onToggleOne, onToggleAll, sort, onSortChange, columns, sticky, resetKey }) {
  const res = resources || NO_RES;
  const tagsOf = useTradeTags();
  const narrow = useNarrow();
  const first = useResultFirst();
  const wrapRef = useRef(null);
  useFitToViewport(wrapRef, sticky && !narrow && trades.length > 0);
  const sig = resetKey || `${trades.length}|${trades.length ? trades[0].id : ""}|${JSON.stringify(sort || "")}`;
  const [n, moreRef] = useGrowingRows(trades.length, sig, sticky);
  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current && wrapRef.current) wrapRef.current.scrollTop = 0;
    mounted.current = true;
  }, [sig]);

  const selectable = !!selected && !!onToggleOne;
  const can = useMemo(() => ({ open: !!(onEdit || onEditForm), both: !!(onEdit && onEditForm), edit: !!onEditForm, del: !!onDelete, select: selectable }),
    [!!onEdit, !!onEditForm, !!onDelete, selectable]); // eslint-disable-line react-hooks/exhaustive-deps
  // Bấm một lần = xem chi tiết, bấm đúp = vào thẳng form sửa. Phải đợi một nhịp mới mở chi tiết:
  // mở ngay thì cú bấm thứ hai rơi vào nền mờ của hộp chi tiết và đóng nó lại.
  const clickTimer = useRef(null);
  useEffect(() => () => clearTimeout(clickTimer.current), []);
  const act = useRef({});
  act.current = {
    open: (t) => (onEdit || onEditForm)(t, trades), // kèm danh sách đang xem để hộp chi tiết lướt được lệnh trước / sau
    edit: (t) => (onEditForm || onEdit)(t),
    del: (id) => onDelete(id),
    toggle: (id) => onToggleOne(id),
    click: (t, e) => {
      clearTimeout(clickTimer.current);
      if (!onEdit) { if (onEditForm && e.detail >= 2) onEditForm(t); return; }
      if (!onEditForm) { onEdit(t, trades); return; }
      if (e.detail >= 2) {
        if (window.getSelection) window.getSelection().removeAllRanges();
        onEditForm(t);
        return;
      }
      clickTimer.current = setTimeout(() => onEdit(t, trades), 250);
    },
  };

  const cols = useMemo(() => {
    const visible = normalizeJournalColumns(columns);
    const ids = first ? [...RESULT_FIRST, ...JOURNAL_COLUMN_IDS.filter((id) => !RESULT_FIRST.includes(id))] : JOURNAL_COLUMN_IDS;
    return ids.filter((id) => visible.includes(id)).map((id) => JOURNAL_COLUMNS.find((c) => c.id === id));
  }, [columns, first]);
  // Các cột đứng yên bên trái: ô tick, Mã, Symbol (chỉ khi chúng nằm liền nhau ở đầu bảng).
  const pins = useMemo(() => {
    const out = {};
    let left = selectable ? 38 : 0;
    for (const c of cols) {
      if (c.id !== "code" && c.id !== "symbol") break;
      out[c.id] = c.id === "code" ? { left, width: 108, minWidth: 108, maxWidth: 108 } : { left };
      left += 108;
    }
    return out;
  }, [cols, selectable]);

  if (trades.length === 0) return <p className="empty-note" style={{ padding: "24px 0" }}>Không có giao dịch nào khớp bộ lọc.</p>;
  const rows = trades.slice(0, n);
  const left = trades.length - n;
  if (narrow) {
    return (
      <div className="jcards">
        {rows.map((t) => <Card key={t.id} t={t} res={res} act={act} can={can} />)}
        {left ? <div className="jt-more">Còn {left} lệnh, vuốt xuống để xem tiếp<i ref={moreRef} /></div> : null}
      </div>
    );
  }
  const allSelected = selectable && trades.every((t) => selected.has(t.id));
  const sortable = !!onSortChange;
  const levels = sort || [];
  // Bấm thường: chỉ sắp xếp theo cột đó (bấm lại để đảo chiều).
  // Giữ Shift: thêm cột đó thành cấp phụ, để vừa gom theo tài khoản vừa xếp theo ngày.
  const clickHeader = (key, shiftKey) => {
    if (!sortable || !key) return;
    const at = levels.findIndex((l) => l.key === key);
    const flipped = at >= 0 ? { key, dir: levels[at].dir === "desc" ? "asc" : "desc" } : { key, dir: "desc" };
    if (!shiftKey) {
      onSortChange([at === 0 && levels.length === 1 ? flipped : { key, dir: at >= 0 ? levels[at].dir : "desc" }]);
      return;
    }
    onSortChange(at >= 0 ? levels.map((l, i) => (i === at ? flipped : l)) : [...levels, { key, dir: "desc" }]);
  };
  return (
    <div ref={wrapRef} className={`table-wrap ${sticky ? "table-wrap-sticky" : ""}`}>
      <table className="table jt">
        <thead>
          <tr>
            {selectable ? (
              <th className="jt-pin jt-check">
                <input type="checkbox" checked={allSelected} onChange={() => onToggleAll(trades.map((t) => t.id))} aria-label="Chọn tất cả" />
              </th>
            ) : null}
            {cols.map((col) => {
              const at = sortable && col.key ? levels.findIndex((l) => l.key === col.key) : -1;
              return (
                <th key={col.id} style={pins[col.id]}
                  className={`${pins[col.id] ? "jt-pin" : ""} ${sortable && col.key ? `th-sortable ${at >= 0 ? "th-sorted" : ""}` : ""} ${col.num ? "cell-num" : ""}`}
                  onClick={(e) => clickHeader(col.key, e.shiftKey)}
                  title={sortable && col.key ? `Sắp xếp theo ${col.label} — giữ Shift để thêm làm cấp phụ` : undefined}>
                  {col.label}
                  {at >= 0 ? (
                    <>
                      <ArrowUpDown size={11} className={levels[at].dir === "asc" ? "th-sort-asc" : ""} style={{ marginLeft: 4, verticalAlign: -1 }} />
                      {levels.length > 1 ? <span className="th-sort-order">{at + 1}</span> : null}
                    </>
                  ) : null}
                </th>
              );
            })}
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => <Row key={t.id} t={t} res={res} tagsOf={tagsOf} cols={cols} pins={pins} checked={selectable && selected.has(t.id)} act={act} can={can} />)}
          {left ? <tr className="jt-more-row"><td colSpan={cols.length + 2}><span className="jt-more">Còn {left} lệnh, cuộn xuống để xem tiếp<i ref={moreRef} /></span></td></tr> : null}
        </tbody>
      </table>
    </div>
  );
}
