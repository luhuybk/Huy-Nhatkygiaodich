// ⏳ Lệnh chờ trên trang SL hiện tại (EA): lệnh đặt rồi mà chưa khớp — SL đang ở đâu, khớp mà thua thì mất mấy R, mấy giờ EA xét tiếp.
// Phần tính và luật của EA: lib/pendOrders.js. Tải danh sách: useEaData trong EaSl.jsx.
import { useEffect, useRef, useState } from "react";
import { EyeOff } from "lucide-react";
import { safeGet } from "../lib/helpers.js";
import { pendAccounts, pendRow } from "../lib/pendOrders.js";
import { SPREAD_LOG_KEY } from "../lib/spreadLog.js";
import { vnTime } from "../../supabase/functions/_shared/alertRecheck.ts";
import { shortSymbol } from "../../supabase/functions/_shared/mt5Fill.ts";
import { PLAN_KEY } from "../../supabase/functions/_shared/mt5Plan.ts";
import { leftText, mt5AccountName, tfLabel } from "./EaSl.jsx";

const KIND = { buy_limit: "Buy Limit", sell_limit: "Sell Limit", buy_stop: "Buy Stop", sell_stop: "Sell Stop", buy_stop_limit: "Buy Stop Limit", sell_stop_limit: "Sell Stop Limit" };
// 0.22 → "0,22" · 36.0 → "36"
const vn = (v, d) => String(Number(v.toFixed(d))).replace(".", ",");

function Gap({ g }) {
  if (g.away <= 0) return <>giá đã tới mức chờ</>;
  return <>giá còn cách <b>{g.pips !== null ? `${vn(g.pips, g.pips < 100 ? 1 : 0)} pip` : `${vn(g.pct, g.pct < 1 ? 2 : 1)}%`}</b></>;
}

function PendRow({ o, now }) {
  const px = (v) => Number(v).toFixed(o.digits || 5);
  const lose = <> · khớp mà thua thì mất <b>{vn(o.left || 0, 2)}R</b></>;
  const what = !o.hasSl ? <>CHƯA CÓ SL, EA không theo dõi lệnh này</>
    : !o.limit ? <>lệnh Stop: EA không dời SL, không tự huỷ</>
      : o.moved ? <><span className="text-win">đã dời</span> từ {px(o.first)}{lose}</>
        : o.wider ? <>đang xa hơn lúc đặt ({px(o.first)}){lose}</>
          : o.first ? <>SL như lúc đặt{lose}</> : null;
  const tip = [`${shortSymbol(o.symbol)} ${KIND[o.type] || o.type} #${o.ticket}`, `${o.lot} lot`, o.setup > 0 ? `đặt lúc ${vnTime(o.setup * 1000, now)}` : "", o.tp > 0 ? `TP ${px(o.tp)}` : "",
    o.gap ? `giá lúc EA báo ${px(o.gap.px)}` : "", o.managed && !o.first ? "không rõ SL lúc đặt (đặt trên điện thoại hoặc đã sửa giá chờ) nên không tính được mấy R" : ""].filter(Boolean).join(" · ");
  return (
    <div className={`easl-row pend-row ${o.hasSl ? "" : "easl-row-warn"}`} title={tip}>
      <span className="easl-icon">{!o.hasSl ? "⚠️" : o.moved ? "🛡" : "⏳"}</span>
      <span className="easl-no mono">{tfLabel(o.tf)}</span>
      <span className="easl-sym"><b>{shortSymbol(o.symbol)}</b> {KIND[o.type] || o.type}</span>
      <span className="easl-sl mono">{px(o.price)} · SL {o.hasSl ? px(o.sl) : "—"}</span>
      <span className="easl-what">
        {what}{what && o.gap ? " · " : ""}{o.gap ? <Gap g={o.gap} /> : null}
        {o.plan ? <small> · từ lệnh hẹn</small> : null}{o.exp > 0 ? <small> · hết hạn {vnTime(o.exp * 1000, now)}</small> : null}
      </span>
      {o.next ? (
        <span className="easl-next" title={o.next.skip ? `Nến đang chạy là nến lúc đặt lệnh, EA để yên. Nến đó đóng ${vnTime(o.next.skip, now)}, nến sau đóng thì EA mới xét SL lần đầu.`
          : `Giờ đóng nến ${tfLabel(o.tf)} kế tiếp: EA xét lại SL theo 2 nến gần nhất, tốt hơn thì dời, đã qua giá chờ thì huỷ lệnh.`}>
          ⏭ <b className="mono">{vnTime(o.next.at, now)}</b> <small>{leftText(o.next.at - now)}{o.next.skip ? " · bỏ nến lúc đặt" : ""}</small>
        </span>
      ) : <span className="easl-next field-hint" title={o.managed ? "Không tính trước được giờ nến của lệnh này." : undefined}>{o.managed ? "—" : ""}</span>}
    </div>
  );
}

// onHide(login) = ẩn tài khoản; shown = tài khoản đã có khung lệnh đang mở phía trên (khung đó có sẵn nút Ẩn)
export function PendingSection({ data, resources, trades, hide, shown, onHide, now }) {
  // Sổ số đo lúc đặt + lệnh hẹn: chỉ để biết SL ban đầu. Sổ khá nặng nên chỉ tải khi có lệnh còn thiếu, mỗi lệnh thử tối đa 3 lượt.
  const [known, setKnown] = useState({ log: null, plans: null });
  const tries = useRef({});
  const accounts = pendAccounts(data.pend, hide, data.pendAt);
  const ctx = { ...known, slRows: data.rows, accounts: resources && resources.accounts, trades, now };
  const busy = accounts.filter((a) => a.orders.length).map((a) => ({
    ...a, name: mt5AccountName(a.login, resources, a.accountName),
    rows: a.orders.map((o) => pendRow(o, a.login, ctx)).sort((x, y) => (x.gap ? Math.abs(x.gap.pct) : 99) - (y.gap ? Math.abs(y.gap.pct) : 99)),
  })).sort((a, b) => a.name.localeCompare(b.name));
  // Tài khoản không có lệnh chờ mà EA im quá 3 ngày: coi như thôi dùng, không nhắc tới nữa
  const idle = accounts.filter((a) => !a.orders.length && now - a.at < 3 * 86400000).map((a) => ({ ...a, name: mt5AccountName(a.login, resources, a.accountName) })).sort((a, b) => a.name.localeCompare(b.name));
  useEffect(() => {
    const need = busy.flatMap((a) => a.rows).filter((o) => !o.first && (tries.current[o.ticket] || 0) < 3);
    if (!need.length) return;
    for (const o of need) tries.current[o.ticket] = (tries.current[o.ticket] || 0) + 1;
    Promise.all([safeGet(SPREAD_LOG_KEY, null), safeGet(PLAN_KEY, null)])
      .then(([log, plans]) => setKnown((k) => ({ log: Array.isArray(log) ? log : k.log, plans: Array.isArray(plans) ? plans : k.plans })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.at]);
  if (!busy.length && !idle.length) return null;
  const old = (a) => (a.stale ? <span className="easl-warn"> ⚠️ EA chưa gửi lại từ {vnTime(a.at, now)}, danh sách có thể đã cũ</span> : null);
  return (
    <section className="easl-tt">
      <h3 className="easl-tt-title">⏳ Lệnh chờ <small>chưa khớp mà EA vẫn dời SL theo nến; SL qua giá chờ thì tự huỷ lệnh</small></h3>
      {data.at > data.pendAt ? <p className="field-hint">⚠️ Mạng lỗi nên chưa tải lại được, danh sách này tải lúc {vnTime(data.pendAt, now)}.</p> : null}
      {busy.map((a) => (
        <div key={a.login} className="easl-acc">
          <div className="easl-head">
            <b>{a.name}</b>
            <span className="easl-meta">{a.orders.length} lệnh chờ · EA báo lúc {vnTime(a.at, now)}</span>
            {old(a)}
            {shown.includes(a.login) ? null : (
              <button type="button" className="easl-mute easl-push" onClick={() => onHide(a.login)} title="Ẩn tài khoản này (test, demo…): không hiện ở trang này, không lên tin sáng, không canh">
                <EyeOff size={12} /> Ẩn
              </button>
            )}
          </div>
          <div className="easl-rows">{a.rows.map((o) => <PendRow key={o.ticket} o={o} now={now} />)}</div>
        </div>
      ))}
      {idle.length ? <p className="field-hint pend-idle">Không có lệnh chờ: {idle.map((a, i) => <span key={a.login}>{i ? " · " : ""}{a.name}{old(a)}</span>)}</p> : null}
    </section>
  );
}
