import { useEffect, useMemo, useState } from "react";
import { useKeptFilters, useNavTab } from "../lib/useBackNav.js";
import { LineChart as LineChartIcon } from "lucide-react";
import { AdvancedMetrics, DashboardFilters, RDistribution } from "./Dashboard.jsx";
import { PerfTable, signFlips, Verdict, VIEWS } from "./GroupPerf.jsx";
import { symbolStatKey, expandAccountFilter, toFilterList, closedOf, closedOfUSD, dateKey, feeStats, fmtMoney, fmtR, groupFeeStats, inRange } from "../lib/helpers.js";
import { useAssetFilter } from "../lib/assetGroups.js";
import { addLuck, perfRows, symbolNames, verdictOf } from "../lib/groupPerf.js";

const signTone = (v) => (v > 0 ? "win" : v < 0 ? "loss" : "");
const signText = (v) => (v ? `text-${signTone(v)}` : "");
// Từ 100 trở lên thì bỏ phần lẻ: tiền Việt chia trung bình ra "321,399.42 VNĐ" chỉ thêm rối.
const roundMoney = (v, currency) => fmtMoney(Math.abs(v) >= 100 ? Math.round(v) : v, currency);

// Phí nặng hay nhẹ là so với tiền kiếm được TRƯỚC phí. Đang lỗ sẵn thì không có phần lãi nào để tính %, nói thẳng bằng tiền.
function feeSay({ fees, gross }, currency) {
  const m = (v) => roundMoney(Math.abs(v), currency);
  if (fees >= 0) return fees ? `Tính ra sàn cộng thêm cho bạn ${m(fees)}` : "Các lệnh này không mất phí";
  if (Math.abs(gross) < 0.005) return `Trước phí hòa vốn, phí lấy mất ${m(fees)}`;
  if (gross < 0) return `Trước phí đã lỗ ${m(gross)}, phí lấy thêm ${m(fees)}`;
  if (gross + fees <= 0) return `Trước phí lãi ${m(gross)}, phí ${m(fees)} lấy hết`;
  return `Phí lấy mất ${((-fees / gross) * 100).toFixed(1)}% phần lãi`;
}

// Phí hoa hồng + qua đêm: với lệnh giữ vài ngày thì đây là khoản ăn thẳng vào kết quả, và
// nó chỉ hiện ra khi gom lại — từng lệnh nhìn thì chỉ vài đô, cả tháng lại là một con số khác.
function FeeBreakdown({ closed, currency }) {
  const stats = feeStats(closed);
  const symName = symbolNames(closed.map((x) => x.t));
  const bySymbol = groupFeeStats(closed, (t) => { const k = symbolStatKey(t.symbol); return symName.has(k) ? symName.get(k).label : k; });
  const byAccount = groupFeeStats(closed, (t) => t.account);
  const money = (v) => <td className={signText(v)}>{fmtMoney(v, currency)}</td>;

  const table = (title, rows, label) => (
    <>
      <h4 className="perf-h">{title}</h4>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>{label}</th><th>Lệnh có phí</th><th>Tổng phí</th><th>Phí/lệnh</th><th>Trước phí</th><th>Sau phí</th></tr>
          </thead>
          <tbody>
            {rows.filter((g) => g.withFee).map((g) => (
              <tr key={g.key}>
                <td><b>{g.key}</b></td>
                <td>{g.withFee} / {g.count}</td>
                {money(g.fees)}
                <td>{roundMoney(g.avg, currency)}</td>
                {money(g.gross)}
                {money(g.net)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );

  return (
    <div>
      {!stats.withFee ? (
        <p className="empty-note">
          Chưa lệnh nào điền phí. Điền ở mục 1C của từng lệnh, hoặc nhanh hơn: vào Nhật ký → Đối chiếu Exness,
          thả file CSV vào rồi bấm "Điền phí" — nó lấy đúng số hoa hồng + qua đêm sàn đã tính.
        </p>
      ) : (
        <>
          <div className="streak-now">
            <div className={`streak-now-card ${signTone(stats.fees)}`}>
              <span className="streak-now-label">Tổng phí</span>
              <span className={`streak-now-value ${signText(stats.fees)}`}>{fmtMoney(stats.fees, currency)}</span>
              <span className="streak-now-sub"><b>{stats.withFee} / {stats.count}</b> lệnh đã điền phí · trung bình <b>{roundMoney(stats.avg, currency)}</b> mỗi lệnh</span>
            </div>
            <div className={`streak-now-card ${signTone(stats.net)}`}>
              <span className="streak-now-label">Trước phí → sau phí</span>
              <span className="streak-now-value"><span className={signText(stats.gross)}>{fmtMoney(stats.gross, currency)}</span> → <span className={signText(stats.net)}>{fmtMoney(stats.net, currency)}</span></span>
              <span className="streak-now-sub"><b>{feeSay(stats, currency)}.</b></span>
            </div>
          </div>
          <p className="field-hint">
            {stats.count > stats.withFee
              ? `Mọi số ở đây chỉ tính ${stats.withFee} lệnh đã điền phí, nên khác lãi/lỗ của cả nhật ký. Còn ${stats.count - stats.withFee} lệnh chưa điền.`
              : "Mọi lệnh trong khoảng đang xem đều đã điền phí."}
          </p>
          {table("Theo symbol", bySymbol, "Symbol")}
          {byAccount.filter((g) => g.withFee).length > 1 ? table("Theo tài khoản", byAccount, "Tài khoản") : null}
        </>
      )}
    </div>
  );
}

// Nhãn đáng tin tính một lần cho cả hộp tóm tắt lẫn bảng Top / Cuối bảng, nên hai chỗ không thể nói ngược nhau. Cách gom lấy
// đúng của trang Hiệu suất để bấm vào là mở ra đúng nhóm đó.
const SCAN = [["setup", "side"], ["setup", "setup"], ["symbol", "symbol"], ["weekday", "weekday"]];
function scanGroups(closed) {
  const names = symbolNames(closed.map((x) => x.t));
  return Object.fromEntries(SCAN.map(([dim, id]) => [id, addLuck(perfRows(closed, VIEWS[dim].find((v) => v.id === id).key)).map((r) => ({
    ...r, dim, view: id, verdict: verdictOf(r),
    label: id === "symbol" && names.has(r.key) ? names.get(r.key).label : id === "side" ? `Lệnh ${r.key}` : r.key,
  }))]));
}

// Chỉ nêu nhóm có nhãn tốt / tệ. Khen chê một setup mà bảng ngay dưới ghi "Chưa nói lên gì" thì thà không nói.
const SURE = ["sureGood", "sureBad"];
const LEAN = ["leanGood", "leanBad"];
function AutoBox({ groups, currency, onOpenGroup }) {
  const all = Object.values(groups).flat().filter((r) => r.key !== "—");
  const found = [SURE, LEAN].flatMap((set) => all.filter((r) => set.includes(r.verdict)).sort((a, b) => Math.abs(b.totalR) - Math.abs(a.totalR))).slice(0, 6);
  if (!found.length) return null;
  return (
    <div className="insight-box">
      <span className="insight-title">🤖 Phân tích tự động</span>
      <div className="insight-rows">
        {found.map((r) => (
          <button type="button" key={`${r.view}|${r.key}`} className="insight-row" onClick={() => onOpenGroup(r.dim, r.key, r.view)}>
            <b>{r.label}</b> <Verdict row={r} />
            <small>{fmtR(r.totalR)} · {r.n} lệnh · {fmtMoney(r.pnl, currency)}</small>
          </button>
        ))}
      </div>
      <p className="insight-note">
        Tốt hay tệ là so với mặt bằng đang xem, {fmtR(found[0].base)} mỗi lệnh. "Rõ" là rất khó do may, "có vẻ" là vẫn có thể do may. Bấm để mở nhóm đó.
        {signFlips(found).map((f) => <span key={f.head}> <b>{f.head}</b> ({f.names}): {f.why}</span>)}
      </p>
    </div>
  );
}

// Hai đầu bảng xếp hạng của setup và mã, cùng một bảng với trang Hiệu suất. Trước đây "Top 5 tốt nhất" cứ lấy đủ 5 dòng nên
// setup đang lỗ vẫn nằm trong danh sách tốt nhất.
function TopBottom({ setups, symbols, currency, onOpenGroup }) {
  return (
    <div>
      <h4 className="perf-h">Setup, từ tốt nhất xuống tệ nhất</h4>
      <PerfTable rows={setups} noun="setup" currency={currency} limit={5} hide={["recent"]} onPick={(k) => onOpenGroup("setup", k, "setup")} />
      <h4 className="perf-h">Mã, từ tốt nhất xuống tệ nhất</h4>
      <PerfTable rows={symbols} noun="mã" currency={currency} limit={5} hide={["recent"]} onPick={(k) => onOpenGroup("symbol", k)} />
      <p className="field-hint" style={{ marginTop: 8 }}>
        Bấm một dòng để mở riêng nhóm đó. "Đáng tin chưa?": bốc đại cùng số lệnh mà hay ra kết quả cỡ này thì ghi "Chưa nói lên gì".
      </p>
    </div>
  );
}

export function Analysis({ trades, resources, onViewTrade, onOpenGroup }) {
  const [tab, setTab] = useNavTab("analysisTab", "topbottom");
  const [was, keep] = useKeptFilters("analysisScope");
  const [scope, setScope] = useState(was[0] || "");
  const [range, setRange] = useState(was[1] || "");
  const [rangeFrom, setRangeFrom] = useState(was[2] || "");
  const [rangeTo, setRangeTo] = useState(was[3] || "");
  const asset = useAssetFilter(trades, resources, was[4] || "");
  useEffect(() => keep([scope, range, rangeFrom, rangeTo, asset.asset]), [keep, scope, range, rangeFrom, rangeTo, asset.asset]);
  const inScope = useMemo(() => expandAccountFilter(scope, resources.accounts), [resources.accounts, scope]);
  // Chọn đúng một tài khoản thì giữ nguyên đơn vị tiền của nó; chọn nhiều thì phải quy USD
  // trước khi cộng, không thì một lệnh VNĐ áp đảo cả bảng.
  const picked = toFilterList(scope);
  const singleAccount = picked.length === 1 ? resources.accounts.find((a) => a.name === picked[0]) : null;
  const currency = (singleAccount && singleAccount.currency) || "USD";
  const closed = useMemo(() => {
    const scoped = trades.filter((t) => asset.match(t) && (!inScope || inScope.has(t.account)) && inRange(dateKey(t) || t.entryDate, range, rangeFrom, rangeTo));
    return singleAccount ? closedOf(scoped) : closedOfUSD(scoped, resources);
  }, [trades, asset.match, inScope, range, rangeFrom, rangeTo, singleAccount, resources]);
  const groups = useMemo(() => scanGroups(closed), [closed]);
  const openGroup = (dim, key, viewId) => onOpenGroup(dim, key, viewId, [scope, range, rangeFrom, rangeTo, asset.asset]);
  const scopeBar = <DashboardFilters asset={asset} multi resources={resources} account={scope} onAccount={setScope} range={range} onRange={setRange} rangeFrom={rangeFrom} rangeTo={rangeTo} onRangeFrom={setRangeFrom} onRangeTo={setRangeTo} />;
  if (closed.length === 0) {
    return (
      <div>
        {scopeBar}
        <div className="empty-state">
          <LineChartIcon size={28} color="var(--text-dim)" />
          <p>Chưa có lệnh đã đóng để phân tích.</p>
        </div>
      </div>
    );
  }
  return (
    <div>
      {scopeBar}
      <p className="field-hint" style={{ marginBottom: 12 }}>
        {singleAccount
          ? `Số liệu hiển thị theo đơn vị tiền tệ của tài khoản "${singleAccount.name}": ${currency}.`
          : `Đang gộp ${picked.length ? `${picked.length} tài khoản (${picked.join(", ")})` : "mọi tài khoản"} — số tiền được quy đổi về USD theo tỷ giá cấu hình ở Tài khoản.`}
      </p>
      <AutoBox groups={groups} currency={currency} onOpenGroup={openGroup} />
      <div className="subtabs">
        <button className={`subtab ${tab === "topbottom" ? "subtab-active" : ""}`} onClick={() => setTab("topbottom")}>Top / Cuối bảng</button>
        <button className={`subtab ${tab === "rdist" ? "subtab-active" : ""}`} onClick={() => setTab("rdist")}>Phân bố R-multiple</button>
        <button className={`subtab ${tab === "metrics" ? "subtab-active" : ""}`} onClick={() => setTab("metrics")}>Chỉ số nâng cao</button>
        <button className={`subtab ${tab === "fees" ? "subtab-active" : ""}`} onClick={() => setTab("fees")}>Phí</button>
      </div>
      {tab === "topbottom" ? <TopBottom setups={groups.setup} symbols={groups.symbol} currency={currency} onOpenGroup={openGroup} /> :
        tab === "rdist" ? <RDistribution closed={closed} resources={resources} onViewTrade={onViewTrade} /> :
        tab === "fees" ? <FeeBreakdown closed={closed} currency={currency} /> :
        <AdvancedMetrics closed={closed} currency={currency} />}
    </div>
  );
}
