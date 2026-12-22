import { useMemo, useState } from "react";
import { useNavTab } from "../lib/useBackNav.js";
import { LineChart as LineChartIcon } from "lucide-react";
import { AdvancedMetrics, DashboardFilters, RDistribution } from "./Dashboard.jsx";
import { PerfTable } from "./GroupPerf.jsx";
import { StatCard } from "./ui.jsx";
import { symbolStatKey, expandAccountFilter, toFilterList, buildInsights, closedOf, closedOfUSD, dateKey, feeStats, fmt, groupFeeStats, inRange } from "../lib/helpers.js";
import { useAssetFilter } from "../lib/assetGroups.js";
import { addLuck, perfRows, symbolNames, verdictOf } from "../lib/groupPerf.js";

// Phí hoa hồng + qua đêm: với lệnh giữ vài ngày thì đây là khoản ăn thẳng vào kết quả, và
// nó chỉ hiện ra khi gom lại — từng lệnh nhìn thì chỉ vài đô, cả tháng lại là một con số khác.
function FeeBreakdown({ closed }) {
  const stats = feeStats(closed);
  const symName = symbolNames(closed.map((x) => x.t));
  const bySymbol = groupFeeStats(closed, (t) => { const k = symbolStatKey(t.symbol); return symName.has(k) ? symName.get(k).label : k; });
  const byAccount = groupFeeStats(closed, (t) => t.account);
  const filled = stats.withFee > 0;

  const table = (title, rows, label) => (
    <>
      <h4 className="rec-title">{title}</h4>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>{label}</th><th>Lệnh có phí</th><th>Tổng phí</th><th>Phí/lệnh</th><th>Lãi gộp</th><th>Sau phí</th></tr>
          </thead>
          <tbody>
            {rows.filter((g) => g.fees).map((g) => (
              <tr key={g.key}>
                <td><b>{g.key}</b></td>
                <td>{g.withFee} / {g.count}</td>
                <td className="text-loss">{fmt(g.fees)}</td>
                <td>{fmt(g.fees / g.withFee)}</td>
                <td className={g.gross > 0 ? "text-win" : g.gross < 0 ? "text-loss" : ""}>{fmt(g.gross)}</td>
                <td className={g.net > 0 ? "text-win" : g.net < 0 ? "text-loss" : ""}>{fmt(g.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );

  return (
    <div>
      {!filled ? (
        <p className="empty-note">
          Chưa lệnh nào điền phí. Điền ở mục 1C của từng lệnh, hoặc nhanh hơn: vào Nhật ký → Đối chiếu Exness,
          thả file CSV vào rồi bấm "Điền phí" — nó lấy đúng số hoa hồng + qua đêm sàn đã tính.
        </p>
      ) : (
        <>
          <div className="stat-grid">
            <StatCard label="Tổng phí" value={fmt(stats.fees)} tone={stats.fees < 0 ? "loss" : ""}
              sub={`${stats.withFee} / ${stats.count} lệnh đã điền phí`} />
            <StatCard label="Phí trung bình mỗi lệnh" value={stats.avg === null ? "—" : fmt(stats.avg)} />
            <StatCard label="Lãi gộp (trước phí)" value={fmt(stats.gross)} tone={stats.gross > 0 ? "win" : stats.gross < 0 ? "loss" : ""} />
            <StatCard label="Sau phí" value={fmt(stats.net)} tone={stats.net > 0 ? "win" : stats.net < 0 ? "loss" : ""}
              sub={stats.share === null ? "Lãi gộp âm nên không tính tỷ lệ" : `Phí ăn mất ${(stats.share * 100).toFixed(1)}% lãi gộp`} />
          </div>
          <p className="field-hint">
            Chỉ gom những lệnh đã điền phí — {stats.count - stats.withFee > 0
              ? `còn ${stats.count - stats.withFee} lệnh chưa điền nên chưa vào đây.`
              : "toàn bộ lệnh trong khoảng đang xem đều đã có."}
          </p>
          {table("Theo symbol", bySymbol, "Symbol")}
          {byAccount.filter((g) => g.fees).length > 1 ? table("Theo tài khoản", byAccount, "Tài khoản") : null}
        </>
      )}
    </div>
  );
}

// Hai đầu bảng xếp hạng của setup và mã, cùng một bảng với trang Hiệu suất. Trước đây "Top 5 tốt nhất" cứ lấy đủ 5 dòng nên
// setup đang lỗ vẫn nằm trong danh sách tốt nhất.
function TopBottom({ closed, currency, onOpenGroup }) {
  const build = (keyOf) => addLuck(perfRows(closed, keyOf)).map((r) => ({ ...r, verdict: verdictOf(r) }));
  const setups = useMemo(() => build((t) => t.setup || "Chưa gắn setup"), [closed]); // eslint-disable-line react-hooks/exhaustive-deps
  const symbols = useMemo(() => {
    const names = symbolNames(closed.map((x) => x.t));
    return build((t) => symbolStatKey(t.symbol)).map((r) => ({ ...r, label: names.has(r.key) ? names.get(r.key).label : r.key }));
  }, [closed]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div>
      <h4 className="perf-h">Setup, từ tốt nhất xuống tệ nhất</h4>
      <PerfTable rows={setups} noun="setup" currency={currency} limit={5} hide={["recent"]} onPick={(k) => onOpenGroup("setup", k)} />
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
  const [scope, setScope] = useState("");
  const [range, setRange] = useState("");
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const asset = useAssetFilter(trades, resources);
  const inScope = useMemo(() => expandAccountFilter(scope, resources.accounts), [resources.accounts, scope]);
  const scoped = trades.filter((t) => asset.match(t) && (!inScope || inScope.has(t.account)) && inRange(dateKey(t) || t.entryDate, range, rangeFrom, rangeTo));
  // Chọn đúng một tài khoản thì giữ nguyên đơn vị tiền của nó; chọn nhiều thì phải quy USD
  // trước khi cộng, không thì một lệnh VNĐ áp đảo cả bảng.
  const picked = toFilterList(scope);
  const singleAccount = picked.length === 1 ? resources.accounts.find((a) => a.name === picked[0]) : null;
  const closed = singleAccount ? closedOf(scoped) : closedOfUSD(scoped, resources);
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
  const insights = buildInsights(closed);
  return (
    <div>
      {scopeBar}
      <p className="field-hint" style={{ marginBottom: 12 }}>
        {singleAccount
          ? `Số liệu hiển thị theo đơn vị tiền tệ của tài khoản "${singleAccount.name}": ${singleAccount.currency}.`
          : `Đang gộp ${picked.length ? `${picked.length} tài khoản (${picked.join(", ")})` : "mọi tài khoản"} — số tiền được quy đổi về USD theo tỷ giá cấu hình ở Tài khoản.`}
      </p>
      <div className="insight-box">
        <span className="insight-title">🤖 Phân tích tự động</span>
        <ul className="insight-list">{insights.map((s, i) => <li key={i}>{s}</li>)}</ul>
      </div>
      <div className="subtabs">
        <button className={`subtab ${tab === "topbottom" ? "subtab-active" : ""}`} onClick={() => setTab("topbottom")}>Top / Cuối bảng</button>
        <button className={`subtab ${tab === "rdist" ? "subtab-active" : ""}`} onClick={() => setTab("rdist")}>Phân bố R-multiple</button>
        <button className={`subtab ${tab === "metrics" ? "subtab-active" : ""}`} onClick={() => setTab("metrics")}>Chỉ số nâng cao</button>
        <button className={`subtab ${tab === "fees" ? "subtab-active" : ""}`} onClick={() => setTab("fees")}>Phí</button>
      </div>
      {tab === "topbottom" ? <TopBottom closed={closed} currency={singleAccount ? singleAccount.currency : "USD"} onOpenGroup={onOpenGroup} /> :
        tab === "rdist" ? <RDistribution closed={closed} resources={resources} onViewTrade={onViewTrade} /> :
        tab === "fees" ? <FeeBreakdown closed={closed} /> :
        <AdvancedMetrics closed={closed} currency={singleAccount ? singleAccount.currency : "USD"} />}
    </div>
  );
}
