// Trang "Spread & chi phí vào lệnh" (menu Phân tích): mã nào spread tệ nhất, khung giờ / khung nến nào spread bao nhiêu
// (từ MỌI lần bấm nút điền lệnh — sổ đo app_data "spreadLog", kể cả lần bị chặn / bấm rồi không vào), và chi phí thật
// của các lệnh đã vào: spread + sàn trượt giá + đuổi giá so với entry Fib. Tính toán ở lib/spreadLog.js.
import { useEffect, useMemo, useState } from "react";
import { Coins, X } from "lucide-react";
import { DashboardFilters } from "./Dashboard.jsx";
import { StatCard } from "./ui.jsx";
import { accountTimeframes, dateKey, expandAccountFilter, fmtR, inRange, safeGet } from "../lib/helpers.js";
import { assetGroupOfSymbol, useAssetFilter } from "../lib/assetGroups.js";
import { pctOf } from "../lib/edge.js";
import { COST_MIN_SAMPLE, entryCostBySymbol, entryCostStats, fmtSlip, fmtSpreadPct, mt5SpreadRows, slipBySize, SPREAD_LOG_KEY, spreadGroups, spreadMeasures, spreadTone, spreadToneClass } from "../lib/spreadLog.js";

const riskLevel = (t) => {
  const p = pctOf(t);
  if (p === null) return "Chưa ghi % rủi ro";
  return p <= 0.4 ? "≤ 0,4%" : p <= 0.7 ? "0,5 – 0,7%" : p <= 1 ? "0,8 – 1%" : "trên 1%";
};
const RISK_ORDER = ["≤ 0,4%", "0,5 – 0,7%", "0,8 – 1%", "trên 1%", "Chưa ghi % rủi ro"];
const TF_ORDER = ["M15", "M30", "H1", "H2", "H3", "H4", "H8", "D", "D1", "W"];
const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const isStock = (sym) => assetGroupOfSymbol(sym) === "us";
// Phiên theo giờ Việt Nam (giờ máy) — để đọc bảng giờ nhanh hơn
const sessionOf = (h) => (h >= 4 && h < 6 ? "Chuyển phiên (rollover)" : h >= 6 && h < 14 ? "Á" : h >= 14 && h < 19 ? "Âu" : h >= 19 ? "Âu + Mỹ" : "Mỹ muộn");
const px = (v) => (v === null || v === undefined ? "—" : String(+Number(v).toPrecision(3)));
const times = (v) => (v === null || v === undefined ? "—" : `×${v.toFixed(v < 10 ? 1 : 0)}`);
const ratioTone = (v) => (v === null || v === undefined ? "" : v >= 2 ? "text-loss" : v >= 1.5 ? "text-warn" : "");

function SpreadTable({ first, rows, keyLabel, extra, onPick, picked, minN = 3 }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>{first}</th>{extra ? <th>{extra.label}</th> : null}<th className="num">Lần đo</th><th className="num">Spread / SL TB</th><th className="num">Cao nhất</th><th className="num">Từ mốc cam</th><th className="num">Bị chặn</th><th className="num">Giãn TB</th><th className="num">Giãn nhất</th></tr></thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.key} className={`${x.n < minN ? "edge-few" : ""} ${onPick ? "row-click" : ""}`} onClick={onPick ? () => onPick(x.key) : undefined}
              title={x.n < minN ? `Dưới ${minN} lần đo — chưa đủ để kết luận` : onPick ? "Bấm để xem riêng mã này ở các bảng dưới" : ""}>
              <td style={{ fontWeight: 600 }}>{keyLabel ? keyLabel(x) : x.key}{picked === x.key ? " ◀" : ""}</td>
              {extra ? <td className="cell-soft">{extra.value(x)}</td> : null}
              <td className="num mono">{x.n}</td>
              <td className={`num mono ${spreadToneClass(spreadTone(x.pctAvg, x.stock)).replace("text-win", "")}`}><b>{fmtSpreadPct(x.pctAvg)}</b></td>
              <td className={`num mono ${spreadToneClass(spreadTone(x.pctMax, x.stock)).replace("text-win", "")}`}>{fmtSpreadPct(x.pctMax)}</td>
              <td className={`num mono ${x.over ? "text-warn" : ""}`}>{x.over || "—"}</td>
              <td className={`num mono ${x.blocked ? "text-loss" : ""}`}>{x.blocked || "—"}</td>
              <td className={`num mono ${ratioTone(x.ratioAvg)}`}>{times(x.ratioAvg)}</td>
              <td className={`num mono ${ratioTone(x.ratioMax)}`}>{times(x.ratioMax)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EntryCostPage({ trades, resources }) {
  const [scope, setScope] = useState("");
  const [range, setRange] = useState("");
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const [sym, setSym] = useState("");
  const asset = useAssetFilter(trades, resources);
  const inScope = useMemo(() => expandAccountFilter(scope, resources.accounts), [resources.accounts, scope]);
  const costTrades = useMemo(() => trades.filter((t) => asset.match(t) && (!inScope || inScope.has(t.account))
    && inRange(dateKey(t) || t.entryDate, range, rangeFrom, rangeTo)), [trades, asset.match, inScope, range, rangeFrom, rangeTo]);
  const cost = useMemo(() => entryCostStats(costTrades), [costTrades]);
  const sizeRows = useMemo(() => slipBySize(costTrades, riskLevel).sort((a, b) => RISK_ORDER.indexOf(a.key) - RISK_ORDER.indexOf(b.key)), [costTrades]);

  // Sổ đo lúc bấm nút — mọi lần bấm, kể cả bị chặn / không vào
  const [spreadLog, setSpreadLog] = useState(null);
  useEffect(() => { let alive = true; safeGet(SPREAD_LOG_KEY, []).then((v) => { if (alive) setSpreadLog(Array.isArray(v) ? v : []); }); return () => { alive = false; }; }, []);
  // Số MT5 → tài khoản; lần đo → khung nến (khung của tài khoản, không có thì khung của lệnh đã gắn số đo đó)
  const accByLogin = useMemo(() => new Map((resources.accounts || []).filter((a) => a && a.mt5Login).map((a) => [String(a.mt5Login).replace(/\D/g, ""), a])), [resources.accounts]);
  const tfById = useMemo(() => new Map(trades.filter((t) => t && t.spreadInfo && t.spreadInfo.id && t.timeframe).map((t) => [t.spreadInfo.id, t.timeframe])), [trades]);
  // Sổ đo từ nút + các lần EA đo cho lệnh đặt trên điện thoại (lệnh đã có số đo từ nút thì không tính hai lần)
  const logInRange = useMemo(() => [...(spreadLog || []), ...mt5SpreadRows(trades)].filter((x) => x && Number(x.at) > 0 && inRange(dayOf(Number(x.at)), range, rangeFrom, rangeTo)), [spreadLog, trades, range, rangeFrom, rangeTo]);
  const measures = useMemo(() => spreadMeasures(logInRange).map((m) => {
    const acc = accByLogin.get(m.tk) || null;
    const tf = (acc ? accountTimeframes(acc, trades).list[0] : "") || tfById.get(m.id) || "";
    return { ...m, account: acc ? acc.name : "", tf: String(tf || "").toUpperCase() };
  }).filter((m) => (!inScope || (m.account && inScope.has(m.account))) && asset.match({ symbol: m.sym, account: m.account })),
  [logInRange, accByLogin, tfById, trades, inScope, asset.match]);
  const bySym = useMemo(() => spreadGroups(measures, (m) => m.sym, isStock).sort((a, b) => b.pctAvg - a.pctAvg), [measures]);
  const picked = sym && bySym.some((x) => x.key === sym) ? sym : "";
  const shown = useMemo(() => (picked ? measures.filter((m) => m.sym === picked) : measures), [measures, picked]);
  const byHour = useMemo(() => spreadGroups(shown, (m) => new Date(m.at).getHours(), isStock).sort((a, b) => a.key - b.key), [shown]);
  const byTf = useMemo(() => spreadGroups(shown, (m) => m.tf || "Chưa rõ khung", isStock)
    .sort((a, b) => (TF_ORDER.indexOf(a.key) + 99) % 100 - (TF_ORDER.indexOf(b.key) + 99) % 100), [shown]);
  const costRows = useMemo(() => entryCostBySymbol(costTrades, logInRange), [costTrades, logInRange]);
  const worstHour = byHour.filter((x) => x.n >= 3 && x.ratioAvg !== null).sort((a, b) => b.ratioAvg - a.ratioAvg)[0];

  const scopeBar = <DashboardFilters asset={asset} multi resources={resources} account={scope} onAccount={setScope} range={range} onRange={setRange} rangeFrom={rangeFrom} rangeTo={rangeTo} onRangeFrom={setRangeFrom} onRangeTo={setRangeTo} />;
  if (spreadLog !== null && !measures.length && !cost.n && !costRows.length) {
    return (
      <div>
        {scopeBar}
        <div className="empty-state"><Coins size={28} color="var(--text-dim)" /><p>Chưa có số đo spread nào trong phạm vi này. Số đo tự có mỗi lần bấm nút điền lệnh (Exness / ThinkTrader).</p></div>
      </div>
    );
  }
  const pickChip = picked ? <button type="button" className="chip-btn" onClick={() => setSym("")} title="Bỏ lọc mã">Đang xem riêng {picked} <X size={12} /></button> : null;

  return (
    <div>
      {scopeBar}
      <p className="field-hint" style={{ marginBottom: 12 }}>
        {measures.length} lần đo (bấm nút điền lệnh + lệnh đặt trên điện thoại do EA đo lúc khớp){measures.length ? ` · từ ${dayOf(Math.min(...measures.map((m) => m.at))).split("-").reverse().join("/")}` : ""} (sổ giữ 900 lần gần nhất).
        {" "}<b>Spread / SL</b> = spread chiếm bao nhiêu % khoảng entry→SL ≈ mất bấy nhiêu % R mỗi lệnh. <b>Giãn</b> = spread lần đó ÷ spread thường (trung vị) của chính mã đó.
      </p>

      {bySym.length ? (
        <>
          <h3 className="block-title">Mã nào spread tệ nhất</h3>
          <SpreadTable first="Mã" rows={bySym} onPick={(k) => setSym(k === picked ? "" : k)} picked={picked}
            extra={{ label: "Spread thường", value: (x) => px(x.spreadMed) }} />
          <p className="field-hint">Xếp theo Spread / SL trung bình, mã tệ nhất ở trên. "Từ mốc cam" = số lần spread từ 5% SL trở lên (cổ phiếu Mỹ từ 7%); "Bị chặn" = vượt 7% (cổ phiếu 12%). Bấm một mã để xem riêng mã đó theo giờ và theo khung ở dưới. Dòng mờ = dưới 3 lần đo.</p>

          <h3 className="block-title">Khung giờ nào spread bao nhiêu {pickChip}</h3>
          <SpreadTable first="Giờ (VN)" rows={byHour} keyLabel={(x) => `${String(x.key).padStart(2, "0")}:00 – ${String((x.key + 1) % 24).padStart(2, "0")}:00`}
            extra={{ label: "Phiên", value: (x) => sessionOf(x.key) }} />
          <p className="field-hint">
            Giờ theo đồng hồ máy (giờ Việt Nam). Cột <b>Giãn TB</b> là cột nên nhìn: nó so mỗi lần đo với spread thường của chính mã đó, nên không bị lệch vì giờ đó bạn hay đánh mã nào.
            {worstHour && worstHour.ratioAvg >= 1.3 ? <> Giờ giãn nhất hiện tại: <b>{String(worstHour.key).padStart(2, "0")}:00</b> (TB {times(worstHour.ratioAvg)} mức thường, {worstHour.n} lần đo).</> : null}
            {" "}Dòng mờ = dưới 3 lần đo.
          </p>

          <h3 className="block-title">Khung nến nào spread bao nhiêu {pickChip}</h3>
          <SpreadTable first="Khung" rows={byTf} />
          <p className="field-hint">Khung lấy theo tài khoản đặt lệnh (ô Khung ở trang Tài khoản). Khung càng lớn thì SL càng xa nên cùng một spread chiếm ít % SL hơn — đây là chỗ thấy rõ một mã spread cao nên đánh ở khung nào.</p>
        </>
      ) : spreadLog === null ? <p className="field-hint">Đang tải sổ đo…</p> : null}

      {cost.n || costRows.length ? (
        <>
          <h3 className="block-title">Chi phí vào lệnh (spread + trượt giá)</h3>
          {cost.n ? (
          <div className="stat-grid">
            <StatCard label="Spread TB" value={`−${fmtSpreadPct(cost.spreadAvg)} R`} sub={`${cost.n} lệnh có số đo lúc bấm nút`} />
            <StatCard label="Sàn trượt TB · lệnh thị trường" value={cost.marketN ? fmtSlip(cost.marketAvg) : "—"} tone={cost.marketAvg > 0 ? "loss" : undefined}
              sub={cost.marketN ? `${cost.marketN} lệnh · ${cost.marketClickN} đo đúng lúc bấm xác nhận${cost.marketN > cost.marketClickN ? `, ${cost.marketN - cost.marketClickN} gồm cả lúc chần chừ` : ""}` : "chưa có giá khớp"} />
            <StatCard label="Sàn trượt TB · lệnh chờ" value={cost.pendN ? fmtSlip(cost.pendAvg) : "—"} sub={cost.pendN ? `${cost.pendN} lệnh · so với giá chờ` : "chưa có giá khớp"} tone={cost.pendAvg > 0 ? "loss" : undefined} />
            <StatCard label="Đuổi giá TB so với entry Fib" value={cost.chaseN ? fmtSlip(cost.chaseAvg) : "—"} tone={cost.chaseAvg > 0 ? "loss" : cost.chaseAvg < 0 ? "win" : undefined}
              sub={cost.chaseN ? `${cost.chaseN} lệnh thị trường · ${cost.chaseLate} đuổi giá, ${cost.chaseBetter} vào tốt hơn kế hoạch` : "lệnh thị trường vào từ Fib mới có"} />
            <StatCard label="Tổng R đã mất vào chi phí" value={fmtR(-cost.totalR)} tone="loss"
              sub={`spread ${cost.n} lệnh + trượt ${cost.slipN} lệnh${cost.slipMoney !== null ? ` (trượt ≈ ${cost.slipMoney > 0 ? "−" : "+"}${Math.abs(cost.slipMoney).toFixed(2)} tiền TK)` : ""}${cost.odd ? ` · bỏ ${cost.odd} lệnh lệch lạ` : ""}`} />
          </div>
          ) : <p className="field-hint">Chưa có lệnh nào trong phạm vi này có số đo spread — bảng dưới là các lần bấm nút điền lệnh.</p>}
          <p className="field-hint">
            <b>Sàn trượt</b> = giá khớp thật so với giá sàn đúng lúc bấm nút xác nhận đặt lệnh (lệnh chờ: so với giá chờ); dương = khớp tệ hơn (Mua cao hơn / Bán thấp hơn).
            {" "}<b>Đuổi giá</b> = giá lúc vào so với entry kế hoạch trên Fib; âm = vào được giá tốt hơn kế hoạch — không cộng vào chi phí.
            {" "}Lệnh lệch quá 50% R (chắc đã sửa giá / SL sau khi bấm) không tính trung bình. Giá khớp Exness có sau khi EA báo SL lần đầu.
          </p>
          {sizeRows.length ? (
            <>
              <h3 className="block-title">Lệnh lớn có bị sàn khớp tệ hơn không</h3>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Mức vốn của lệnh</th><th className="num">Lệnh có giá khớp</th><th className="num">Sàn trượt TB</th><th className="num">Tệ nhất</th><th className="num">Trượt TB (lần spread)</th><th className="num">Lot TB</th><th className="num">Trượt quy ra tiền</th></tr></thead>
                  <tbody>
                    {sizeRows.map((x) => (
                      <tr key={x.key} className={x.n < COST_MIN_SAMPLE ? "edge-few" : ""}>
                        <td>{x.key}</td><td className="num mono">{x.n}</td>
                        <td className={`num mono ${x.slipAvg > 0 ? "text-loss" : x.slipAvg < 0 ? "text-win" : ""}`}><b>{fmtSlip(x.slipAvg)}</b></td>
                        <td className="num mono">{fmtSlip(x.worst)}</td>
                        <td className="num mono">{x.spreadsAvg === null ? "—" : `${x.spreadsAvg > 0 ? "+" : ""}${x.spreadsAvg.toFixed(1)}`}</td>
                        <td className="num mono">{x.lotAvg === null ? "—" : x.lotAvg.toFixed(2)}</td>
                        <td className={`num mono ${x.money > 0 ? "text-loss" : ""}`}>{x.money === null ? "—" : `${x.money > 0 ? "−" : "+"}${Math.abs(x.money).toFixed(2)}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="field-hint">Nếu sàn khớp lệnh lớn tệ hơn thì "Sàn trượt TB" (tính bằng % R nên đã chia theo cỡ lệnh) và "lần spread" sẽ tăng dần theo mức vốn. Bằng nhau giữa các mức = cỡ lệnh hiện tại chưa làm sàn khớp tệ đi. Dòng mờ = dưới {COST_MIN_SAMPLE} lệnh.</p>
            </>
          ) : null}
          {costRows.length ? (
            <>
              <h3 className="block-title">Mã nào tốn chi phí nhất</h3>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Mã</th><th className="num">Lệnh</th><th className="num">Spread TB</th><th className="num">Trượt TB</th><th className="num">Chi phí / lệnh</th><th className="num">Tổng R mất</th><th className="num">Lần bấm nút</th><th className="num">Spread lúc bấm</th><th className="num">Bị chặn</th></tr></thead>
                  <tbody>
                    {costRows.map((x) => (
                      <tr key={x.key} className={x.n < COST_MIN_SAMPLE ? "edge-few" : ""} title={x.n < COST_MIN_SAMPLE ? `Dưới ${COST_MIN_SAMPLE} lệnh — chưa đủ để kết luận` : ""}>
                        <td style={{ fontWeight: 600 }}>{x.symbol}</td>
                        <td className="num mono">{x.n || "—"}</td>
                        <td className="num mono">{x.spreadAvg === null ? "—" : `${fmtSpreadPct(x.spreadAvg)} R`}</td>
                        <td className={`num mono ${x.slipAvg > 0 ? "text-loss" : x.slipAvg < 0 ? "text-win" : ""}`} title={x.slipN ? `${x.slipN} lệnh có giá khớp${x.odd ? ` · bỏ ${x.odd} lệnh lệch lạ` : ""}` : "chưa có giá khớp"}>{x.slipN ? fmtSlip(x.slipAvg) : "—"}</td>
                        <td className="num mono"><b>{x.costAvg === null ? "—" : `−${fmtSpreadPct(Math.max(0, x.costAvg))} R`}</b></td>
                        <td className={`num mono ${x.totalR > 0 ? "text-loss" : ""}`}>{x.n ? fmtR(-x.totalR) : "—"}</td>
                        <td className="num mono">{x.pressN || "—"}</td>
                        <td className="num mono">{x.pressAvg === null ? "—" : fmtSpreadPct(x.pressAvg)}</td>
                        <td className={`num mono ${x.blocked ? "text-warn" : ""}`}>{x.blocked || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="field-hint">Xếp theo chi phí trung bình mỗi lệnh (spread + trượt), mã tốn nhất ở trên; dòng mờ = dưới {COST_MIN_SAMPLE} lệnh. "Lần bấm nút / Spread lúc bấm / Bị chặn" tính mọi lần bấm nút điền lệnh của mã đó (kể cả bấm rồi không vào) — mã hay bị chặn hoặc spread lúc bấm cao là mã nên vào bằng lệnh chờ hoặc tránh giờ spread giãn.</p>
            </>
          ) : null}
        </>
      ) : null}

    </div>
  );
}
