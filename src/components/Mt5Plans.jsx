// Lệnh hẹn (hẹn lệnh thứ 2) trên trang SL hiện tại (EA): xem trạng thái + huỷ — cùng dữ liệu với nút ❌ trên Telegram.
// Dữ liệu: app_data "mt5Plans" (supabase/functions/_shared/mt5Plan.ts). Nút Fib bấm lúc chợ đóng → mt5-journal "plan_add";
// EA KeoSLDuoiNen v2.99 hỏi danh sách và tự làm lúc mở cửa + 30 phút, báo lại bằng "plan_status".
// Huỷ ở đây dùng đúng cancelPlan như nút Telegram: chưa đặt → huỷ luôn; đã đặt Limit → cancelReq, EA xoá ở lượt hỏi kế (≤1–2 phút).
import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { editRow, failedLoads, safeGet } from "../lib/helpers.js";
import { vnTime } from "../../supabase/functions/_shared/alertRecheck.ts";
import { cancelPlan, isActive, PLAN_KEY } from "../../supabase/functions/_shared/mt5Plan.ts";
import { mt5AccountName } from "./EaSl.jsx";

const ICON = { wait: "🗓", limit: "📌", market: "⚡", filled: "✅", cancel_sl: "❌", cancelled: "🗑", gone: "🚫", error: "⚠️" };
const money = (x) => `${Math.round(Number(x) * 100) / 100}$`;

function stateText(p) {
  const lot = p.lot ? ` · ${p.lot} lot` : "";
  switch (p.state) {
    case "wait": return <>chờ mở cửa — EA xét lúc <b>mở cửa + 30 phút</b></>;
    case "limit": return p.cancelReq ? <b>⏳ đang huỷ — EA xoá trong 1–2 phút</b>
      : <>Limit đang chờ khớp{p.ticket ? ` #${p.ticket}` : ""}{lot}{p.price ? ` · giá lúc đặt ${p.price}` : ""}</>;
    case "market": return <>đã vào ngay giá {p.price || "?"}{lot} (giá qua entry){p.msg ? ` · ${p.msg}` : ""}</>;
    case "filled": return <>Limit đã khớp{p.ticket ? ` #${p.ticket}` : ""}{lot}</>;
    case "cancel_sl": return <>huỷ — giá chạm SL sau mở cửa{p.msg ? ` · ${p.msg}` : ""}</>;
    case "cancelled": return <>đã huỷ{p.msg ? ` · ${p.msg}` : ""}</>;
    case "gone": return <>lệnh chờ đã bị xoá trên sàn</>;
    case "error": return <b className="text-loss">lỗi: {p.msg || "không rõ"} — vào tay nếu còn muốn</b>;
    default: return p.state;
  }
}

// pend = danh sách lệnh chờ EA gửi (useEaData): hẹn đã thành Limit thì SL EA dời tới đâu ghi tới đó
export function Mt5PlansSection({ resources, pend, now }) {
  const [list, setList] = useState(null);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [showDone, setShowDone] = useState(false);
  const load = useCallback(async () => {
    const v = await safeGet(PLAN_KEY, []);
    if (!failedLoads.has(PLAN_KEY)) setList(Array.isArray(v) ? v : []); // mạng lỗi thì giữ danh sách đang hiện
  }, []);
  useEffect(() => {
    load();
    const id = setInterval(() => { if (!document.hidden) load(); }, 30000);
    return () => clearInterval(id);
  }, [load]);

  const onCancel = async (p) => {
    if (busy) return; // một lần huỷ một lúc: hai lần ghi chồng nhau thì lần sau đè mất lần trước
    const label = p.state === "wait" ? "huỷ hẹn" : "huỷ lệnh Limit đang chờ";
    if (!window.confirm(`${label[0].toUpperCase()}${label.slice(1)} ${p.exSym} ${p.side === "sell" ? "SELL" : "BUY"} · entry ${p.entry}?`)) return;
    setBusy(p.id);
    setNote("");
    // Sửa trên bản mới nhất: EA (qua máy chủ) có thể vừa đổi trạng thái
    let r = null;
    const row = await editRow(PLAN_KEY, (cur) => {
      const all = Array.isArray(cur) ? cur : [];
      const plan = all.find((x) => x && x.id === p.id);
      r = plan ? cancelPlan(plan) : null;
      return r && r.plan !== plan ? all.map((x) => (x === plan ? r.plan : x)) : undefined;
    });
    setBusy("");
    if (!row) { setNote("Chưa huỷ được vì mạng lỗi — thử lại."); return; }
    setList(Array.isArray(row.value) ? row.value : []);
    setNote(r ? r.notice : "Không còn thấy lệnh hẹn này.");
  };

  if (list === null) return null;
  const active = list.filter(isActive).sort((a, b) => b.createdAt - a.createdAt);
  const done = list.filter((p) => !isActive(p) && (p.doneAt || p.createdAt) * 1000 > now - 7 * 86400 * 1000)
    .sort((a, b) => (b.doneAt || b.createdAt) - (a.doneAt || a.createdAt));
  if (!active.length && !done.length) return null;

  const slOf = new Map((pend || []).flatMap((a) => ((a && a.orders) || []).map((o) => [String(o.ticket), o.sl > 0 ? Number(o.sl).toFixed(o.digits || 5) : ""])));
  const row = (p) => {
    const cur = p.state === "limit" && p.ticket ? slOf.get(String(p.ticket)) : undefined; // SL đang đặt trên sàn ("" = không có, undefined = EA chưa báo)
    const left = cur ? Math.abs(p.entry - cur) / Math.abs(p.entry - p.sl) : 1, moved = Math.abs(left - 1) > 0.01; // còn mấy phần rủi ro lúc hẹn (lot giữ nguyên)
    const warn = p.state === "error" || (p.state === "limit" && !p.cancelReq && p.remindN);
    return (
      <div key={p.id} className={`easl-row ${warn ? "easl-row-warn" : ""}`}
        title={`${p.sym || p.exSym} · tạo ${vnTime(p.createdAt * 1000, now)} · cập nhật ${vnTime(Date.parse(p.updatedAt), now)}`}>
        <span className="easl-icon">{ICON[p.state] || "•"}</span>
        <span className="easl-no mono">{p.tf === "D" ? "D" : p.tf}</span>
        <span className="easl-sym"><b>{p.exSym}</b> {p.side === "sell" ? "Sell" : "Buy"} <small className="field-hint">{mt5AccountName(p.login, resources, p.tk)}</small></span>
        <span className="easl-sl mono" title={moved ? `SL lúc hẹn ${p.sl}, EA đã dời` : undefined}>{p.entry} · SL {cur === "" ? "—" : moved ? cur : p.sl}</span>
        <span className="easl-be" title={moved ? `Lúc hẹn ${money(p.risk)}` : undefined}>{moved ? `~${Math.round(p.risk * left)}$` : money(p.risk)}</span>
        <span className="easl-what">
          {stateText(p)}
          {p.state === "limit" && p.remindN ? <small> · đã nhắc {p.remindN} lần</small> : null}
        </span>
        <span className="easl-next field-hint">
          {isActive(p) && !p.cancelReq ? (
            <button type="button" className="btn btn-ghost btn-xs plan-cancel" disabled={!!busy} onClick={() => onCancel(p)}>
              ❌ {p.state === "wait" ? "Huỷ hẹn" : "Huỷ lệnh chờ"}
            </button>
          ) : vnTime(((p.doneAt || 0) * 1000) || Date.parse(p.updatedAt), now)}
        </span>
      </div>
    );
  };

  return (
    <section className="easl-tt">
      <h3 className="easl-tt-title">🗓 Lệnh hẹn <small>bấm Fib lúc chợ đóng → EA tự làm lúc mở cửa + 30 phút</small></h3>
      <div className="easl-acc">
        <div className="easl-head">
          <span className="easl-meta">
            {active.length ? `${active.length} đang chạy` : "Không có hẹn đang chạy"} · chạm SL trong 30 phút đầu → huỷ · giá còn phía entry → Limit · đã qua entry → vào ngay
          </span>
          <button type="button" className="btn btn-ghost btn-xs" style={{ marginLeft: "auto" }} onClick={load}><RefreshCw size={12} /> Tải lại</button>
        </div>
        {note ? <p className="field-hint" style={{ margin: "2px 0 6px" }}>{note}</p> : null}
        {active.length ? <div className="easl-rows">{active.map(row)}</div> : null}
        {done.length ? (
          <>
            <button type="button" className="plan-link" style={{ fontSize: 12, marginTop: 4 }} onClick={() => setShowDone(!showDone)}>
              {showDone ? "Ẩn" : "Xem"} {done.length} hẹn đã xong (7 ngày)
            </button>
            {showDone ? <div className="easl-rows plan-done">{done.map(row)}</div> : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
