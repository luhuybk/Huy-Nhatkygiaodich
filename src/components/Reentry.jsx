// Khối "Vào lại có đáng không" của trang Kỳ vọng & R. Máy tự ghép cặp (lib/reentry.js), khỏi phải nối tay từng lệnh. Cặp nào ghép
// sai thì bấm "Không phải vào lại": chỉ nhớ id lệnh ở uiSettings.notReentry (có đồng bộ), không đụng vào lệnh hay mã lệnh.
import { useEffect, useMemo, useState } from "react";
import { dmy, PerfTable, TradeList } from "./GroupPerf.jsx";
import { Fold } from "./Overview.jsx";
import { closedOf, computeResult, dateKey, fmtR, safeList } from "../lib/helpers.js";
import { addLuck, perfRows, verdictOf, withoutTop } from "../lib/groupPerf.js";
import { priceGains, reentryPairs } from "../lib/reentry.js";

const GROUPS = [["re", "Vào lại sau khi bị quét", "cùng mã, cùng chiều, trong 5 ngày"], ["other", "Các lệnh khác", ""]];
const tone = (v) => (v > 0 ? "text-win" : v < 0 ? "text-loss" : "");

// Trả lời thẳng câu hỏi ở tiêu đề. Nhãn so với các lệnh khác, nên phải xem thêm nhóm này đang lãi hay lỗ thật.
function answer(row) {
  const gain = row.avgR > 0;
  if (row.verdict === "few") return `Mới có ${row.n} lệnh vào lại đã đóng, chưa nói được gì.`;
  if (row.verdict === "oneBig") return "Chưa chắc: phần lãi nằm ở một lệnh lớn.";
  if (row.verdict === "luck") return "Chưa nói được: vào lại chưa khác gì các lệnh khác.";
  if (row.good) return !gain ? "Đỡ hơn các lệnh khác, nhưng vẫn lỗ." : row.verdict === "sureGood" ? "Đáng: vào lại ăn hơn hẳn các lệnh khác." : "Có vẻ đáng, nhưng chưa chắc.";
  return gain ? "Có lãi, nhưng kém các lệnh khác." : row.verdict === "sureBad" ? "Không đáng: vào lại thua hẳn các lệnh khác." : "Có vẻ không đáng.";
}

const Code = ({ t, onOpen }) => (
  <button type="button" className="link-btn mono" title="Mở chi tiết lệnh này" onClick={() => onOpen(t)}>{t.code || t.symbol || "Mở lệnh"}</button>
);

function resultText(t) {
  const r = computeResult(t);
  return r.status !== "closed" ? "đang mở" : r.rr === null ? "chưa ghi rủi ro" : fmtR(r.rr);
}

function PairTable({ pairs, onOff, onOpenTrade }) {
  return (
    <div className="perf-trades re-pairs">
      <div className="table-wrap">
        <table className="table re-list">
          <thead><tr><th>Lệnh vào lại</th><th>Kết quả</th><th>Lệnh trước</th><th /></tr></thead>
          <tbody>
            {pairs.map(({ cur, prev, gap, manual, on }) => (
              <tr key={cur.id} className={on ? "" : "re-off"}>
                <td><Code t={cur} onOpen={onOpenTrade} /><small>{cur.symbol} {cur.direction === "sell" ? "Sell" : "Buy"} · {dmy(cur.entryDate)}</small></td>
                <td className={computeResult(cur).rr === null ? "text-dim" : `mono ${tone(computeResult(cur).rr)}`}>{resultText(cur)}</td>
                <td>
                  {prev ? <Code t={prev} onOpen={onOpenTrade} /> : null}
                  <small>{prev ? `${resultText(prev)}${gap >= 0 ? ` · ${gap ? `${gap} ngày trước` : "cùng ngày"}` : ""}` : "đã bị xóa"}</small>
                </td>
                <td>
                  {manual
                    ? <span className="perf-tag" title="Bạn đã chọn “Vào lại của” ở form lệnh. Muốn bỏ thì mở lệnh, sửa ở ô đó.">Bạn đã nối</span>
                    : <button type="button" className="btn btn-ghost btn-xs" onClick={() => onOff(cur.id, on)}>{on ? "Không phải vào lại" : "Tính là vào lại"}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Lịch sử SL của EA chỉ tải khi mở phần này ra.
function PriceTable({ pairs, onOpenTrade }) {
  const [hist, setHist] = useState(null);
  useEffect(() => {
    let alive = true;
    safeList("slHist:").then((l) => { if (alive) setHist(new Map((l || []).map((x) => x && x.value).filter((v) => v && v.ticket).map((v) => [String(v.ticket), v]))); });
    return () => { alive = false; };
  }, []);
  const rows = useMemo(() => (hist ? priceGains(pairs, hist) : []), [pairs, hist]);
  if (!rows.length) return <p className="field-hint re-note">{hist ? "Chưa cặp nào có đủ giá vào và SL của cả hai lệnh." : "Đang tải giá vào và SL..."}</p>;
  const total = rows.reduce((s, x) => s + x.gain, 0);
  return (
    <>
      <p className="re-say">
        Vào lại có lợi hơn giá cũ ở <b>{rows.filter((x) => x.gain > 0.005).length} trong {rows.length}</b> cặp có đủ giá vào và SL, cộng cả {rows.length} cặp là <b>{fmtR(total)}</b>.
        {" "}Lệnh cũ đã bị quét rồi nên đây không phải tiền thật, chỉ cho biết lần vào lại đắt hay rẻ hơn lần trước.
      </p>
      <p className="field-hint re-note">
        "Nếu giữ giá cũ": cùng điểm thoát đó nhưng tính theo giá vào và SL của lệnh trước. "Hệ số R" ×2: SL ngắn bằng một nửa lệnh trước nên cùng một đoạn giá chạy được gấp đôi R, dưới ×1 là SL rộng hơn.
      </p>
      <div className="perf-trades re-pairs">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Lệnh vào lại</th><th>Kết quả</th><th>Nếu giữ giá cũ</th><th>Chênh</th><th>Hệ số R</th></tr></thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.cur.id}>
                  <td><Code t={x.cur} onOpen={onOpenTrade} /><small>{x.cur.symbol}</small></td>
                  <td className="mono">{fmtR(x.rr)}</td>
                  <td className="mono">{fmtR(x.ifOld)}</td>
                  <td className={`mono ${tone(x.gain)}`}>{fmtR(x.gain)}</td>
                  <td className="mono">×{x.ratio.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

// closed: các lệnh đã đóng có R của trang (cùng phạm vi đang lọc), nên hai dòng của bảng cộng lại đúng bằng số ở đầu trang.
export function ReentryBlock({ trades, closed, inScope, resources, uiSettings, onUiSettingsChange, onOpenTrade }) {
  const [pick, setPick] = useState("");
  const off = useMemo(() => (Array.isArray(uiSettings.notReentry) ? uiSettings.notReentry : []), [uiSettings.notReentry]);
  const pairs = useMemo(() => reentryPairs(trades, off, inScope), [trades, off, inScope]);
  const on = useMemo(() => pairs.filter((p) => p.on), [pairs]);
  const rows = useMemo(() => {
    const ids = new Set(on.map((p) => p.cur.id));
    const list = addLuck(perfRows(closedOf(closed.map((x) => x.t)), (t) => (ids.has(t.id) ? "re" : "other")));
    return GROUPS.flatMap(([key, label, note]) => list.filter((r) => r.key === key).map((r) => ({ ...r, label, note, verdict: verdictOf(r) })));
  }, [on, closed]);
  if (!pairs.length) return null;

  const re = rows.find((r) => r.key === "re");
  const other = rows.find((r) => r.key === "other");
  const picked = rows.find((r) => r.key === pick);
  const cut = re ? withoutTop(re) : null;
  const cutOther = cut && other ? withoutTop(other) : null;
  const open = on.filter((p) => computeResult(p.cur).status !== "closed").length;
  const noR = on.length - open - (re ? re.n : 0);
  const count = [
    re ? `${re.n} cặp đã tính ở bảng trên` : "", open ? `${open} lệnh đang mở` : "", noR ? `${noR} lệnh chưa ghi rủi ro` : "",
    pairs.length - on.length ? `${pairs.length - on.length} cặp bạn đã loại` : "",
  ].filter(Boolean).join(", ");
  const setOff = (id, out) => onUiSettingsChange({ ...uiSettings, notReentry: out ? [...off, id] : off.filter((x) => x !== id) });

  return (
    <section className="re-block">
      <h3 className="block-title re-title">Vào lại có đáng không</h3>
      {re ? (
        <>
          <p className="re-say">
            <b>{answer(re)}</b>
            {cut ? (
              <>
                {" "}Bỏ 3 lệnh lớn nhất của mỗi nhóm ra thì vào lại còn <b>{fmtR(cut.avgR)}</b> mỗi lệnh{re.totalR > 0 && cut.totalR < re.totalR * 0.1 ? " (gần hết phần lãi nằm ở 3 lệnh đó)" : ""}
                {cutOther ? <>, các lệnh khác còn <b>{fmtR(cutOther.avgR)}</b></> : null}.
              </>
            ) : null}
          </p>
          <PerfTable rows={rows} noun="nhóm" natural hide={["recent", "rest", "pnl"]} onPick={(k) => setPick(k === pick ? "" : k)} />
          {picked ? (
            <>
              <h4 className="perf-h">
                {picked.label} ({picked.n} lệnh)
                <button type="button" className="chip-btn perf-sub" onClick={() => setPick("")}>Đóng danh sách</button>
              </h4>
              <TradeList key={pick} trades={picked.items.map((x) => x.t).sort((a, b) => dateKey(b).localeCompare(dateKey(a)))} resources={resources} onOpen={onOpenTrade} />
            </>
          ) : null}
        </>
      ) : <p className="re-say">Trong phạm vi đang xem chưa có lệnh vào lại nào đã đóng để so.</p>}
      <Fold id="rePairs" title={`Danh sách ${on.length} cặp`} hint={count}>
        <p className="field-hint re-note">
          Máy ghép khi hai lệnh cùng tài khoản, cùng mã, cùng chiều, lệnh trước lỗ, hoà hoặc lãi không quá 0.3R, và lệnh sau vào trong 5 ngày.
          Ghép sai thì bấm "Không phải vào lại": cặp đó thôi tính, còn lệnh và mã lệnh giữ nguyên.
        </p>
        <PairTable pairs={pairs} onOff={setOff} onOpenTrade={onOpenTrade} />
      </Fold>
      <Fold id="rePrice" title="Vào lại có được giá tốt hơn không" hint="so giá vào và SL của hai lệnh trong cặp">
        <PriceTable pairs={on} onOpenTrade={onOpenTrade} />
      </Fold>
    </section>
  );
}
