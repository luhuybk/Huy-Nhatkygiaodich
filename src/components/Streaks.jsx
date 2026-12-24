import { useMemo, useRef, useState } from "react";
import { Activity } from "lucide-react";
import { ResponsiveContainer, ComposedChart, Area, Bar, Cell, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceArea, ReferenceLine } from "recharts";
import { DashboardFilters } from "./Dashboard.jsx";
import { SignedBar, TradeList, Verdict } from "./GroupPerf.jsx"; // hai tệp dùng khuôn của nhau, chỉ gọi lúc vẽ nên không vướng vòng import
import { ChartLegend, StatCard } from "./ui.jsx";
import { ACCENT, GRID, LOSS, MUTED, WIN, tooltipStyle } from "../lib/constants.js";
import { expandAccountFilter, toFilterList, buildRiskCurve, buildStreakCurve, byCloseOrder, closedOf, closedOfUSD, dateKey, fmt, fmtR, gradeMatches, inRange, streakErrorBreakdown, streakExpectation } from "../lib/helpers.js";
import { entryRuns } from "../lib/groupPerf.js";
import { useAssetFilter } from "../lib/assetGroups.js";

const THRESHOLDS = [2, 3, 4, 5];

export const ddDate = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(2, 4)}` : "");
export const ddRange = (a, b) => (a && b && a !== b ? `${ddDate(a)} → ${ddDate(b)}` : ddDate(b || a));
export const daysBetween = (a, b) => (a && b ? Math.max(0, Math.round((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 864e5)) : null);
const typeWord = (t) => (t === "win" ? "thắng" : "thua");
const OUTCOME_COLOR = { win: WIN, loss: LOSS, be: MUTED };
// Ba biểu đồ xếp chồng dùng chung lề + bề rộng trục để từng lệnh thẳng cột với nhau.
const CHART_MARGIN = { top: 8, right: 30, bottom: 0, left: 0 };
const Y_WIDTH = 50;

export function TipBox({ children }) {
  return <div style={{ ...tooltipStyle, padding: "8px 10px", lineHeight: 1.6 }}>{children}</div>;
}

function tipPoint(active, payload) {
  if (!active || !payload || !payload.length) return null;
  const p = payload[0].payload;
  return p && p.date ? p : null;
}

function EquityTooltip({ active, payload }) {
  const p = tipPoint(active, payload);
  if (!p) return null;
  return (
    <TipBox>
      <div style={{ color: MUTED }}>Lệnh {p.i} · {ddDate(p.date)} · {p.symbol}</div>
      <div>Lệnh này: <b style={{ color: OUTCOME_COLOR[p.outcome] }}>{p.rr === null ? (p.outcome === "be" ? "hoà" : `${typeWord(p.outcome)} (chưa ghi rủi ro)`) : fmtR(p.rr)}</b></div>
      <div>R cộng dồn: <b>{fmtR(p.cumR)}</b></div>
      <div style={{ color: p.dd < -0.005 ? LOSS : WIN }}>{p.dd < -0.005 ? `Cách đỉnh ${fmtR(p.dd)} (đỉnh ${fmtR(p.peak)})` : "Đang ở đỉnh"}</div>
      {p.run ? <div style={{ color: OUTCOME_COLOR[p.runType] }}>{p.run} lệnh {typeWord(p.runType)} liền</div> : null}
    </TipBox>
  );
}

// "20 lệnh gần nhất": mỗi ô một lệnh, cũ bên trái — nhìn là thấy đang thắng thua xen kẽ hay dồn cục.
function RecentStrip({ points, count = 30 }) {
  const list = points.slice(1).slice(-count);
  if (!list.length) return null;
  return (
    <>
      <div className="streak-strip">
        {list.map((p) => (
          <i key={p.i} style={{ background: OUTCOME_COLOR[p.outcome], opacity: p.outcome === "be" ? 0.45 : 1 }}
            title={`${ddDate(p.date)} · ${p.symbol} · ${p.rr === null ? (p.outcome === "be" ? "hoà" : typeWord(p.outcome)) : fmtR(p.rr)}`} />
        ))}
      </div>
      <div className="streak-meter-cap"><span>{list.length} lệnh gần nhất (cũ → mới)</span><span>xanh thắng · đỏ thua · xám hoà</span></div>
    </>
  );
}

export function Meter({ ratio, tone }) {
  const w = Math.max(0, Math.min(1, ratio || 0)) * 100;
  return <div className="streak-meter"><span style={{ width: `${w}%`, background: tone === "win" ? WIN : tone === "warn" ? ACCENT : LOSS }} /></div>;
}

export function NowPanel({ curve, risk }) {
  const cur = curve.current;
  const record = cur ? (cur.type === "win" ? curve.longestWin : curve.longestLoss) : null;
  const atRecord = cur && record && cur.length >= record.length;
  const deepest = risk.deepest;
  const open = risk.open;
  const dd = risk.currentDD;
  const ddRatio = deepest && deepest.depth > 0 ? dd / deepest.depth : 0;
  const ddTone = !open || dd < 0.005 ? "win" : ddRatio >= 0.5 ? "loss" : "warn";
  const since = open ? risk.total - open.peakI : 0;
  return (
    <div className="streak-now">
      <div className={`streak-now-card ${cur ? cur.type : ""}`}>
        <span className="streak-now-label">Chuỗi hiện tại</span>
        <span className={`streak-now-value ${cur ? (cur.type === "win" ? "text-win" : "text-loss") : ""}`}>
          {cur ? `${cur.type === "win" ? "Thắng" : "Thua"} ${cur.length} lệnh liền` : "—"}
        </span>
        <span className="streak-now-sub">
          {cur ? <>{cur.rCount ? <b>{fmtR(cur.r)}</b> : "chưa ghi rủi ro"} · từ {ddDate(cur.from)}</> : null}
        </span>
        {cur && record ? (
          <>
            <Meter ratio={cur.length / record.length} tone={cur.type === "win" ? "win" : "loss"} />
            <div className="streak-meter-cap">
              <span>{atRecord ? "Đang ngang kỷ lục" : `${cur.length} / ${record.length} lệnh`}</span>
              <span>Kỷ lục {typeWord(cur.type)} liền: <b>{record.length} lệnh</b>{record.rCount ? ` (${fmtR(record.r)})` : ""}</span>
            </div>
          </>
        ) : null}
        <RecentStrip points={risk.points} />
      </div>

      <div className={`streak-now-card ${ddTone}`}>
        <span className="streak-now-label">Sụt giảm hiện tại (cách đỉnh R)</span>
        {risk.rCovered === 0 ? (
          <>
            <span className="streak-now-value">—</span>
            <span className="streak-now-sub">Chưa lệnh nào ghi Rủi ro (số tiền) nên chưa tính được R.</span>
          </>
        ) : open && dd >= 0.005 ? (
          <>
            <span className={`streak-now-value ${ddTone === "loss" ? "text-loss" : "text-warn"}`}>{fmtR(-dd)}</span>
            <span className="streak-now-sub">
              Đỉnh <b>{fmtR(open.peak)}</b>{open.peakDate ? ` ngày ${ddDate(open.peakDate)}` : ""} · đã {since} lệnh chưa lên đỉnh mới · cần <b>{fmtR(dd)}</b> để gỡ
            </span>
            <Meter ratio={ddRatio} tone={ddTone} />
            <div className="streak-meter-cap">
              <span>{ddRatio >= 0.995 ? "Đang là đợt sụt sâu nhất" : `${Math.round(ddRatio * 100)}% của đợt sâu nhất`}</span>
              <span>Sụt sâu nhất từng có: <b>{fmtR(-deepest.depth)}</b></span>
            </div>
            {open.depth - dd > 0.005 ? <div className="streak-now-note">Đáy đợt này là {fmtR(-open.depth)} ({ddDate(open.troughDate)}) — đã hồi được {fmtR(open.depth - dd)}.</div> : null}
          </>
        ) : (
          <>
            <span className="streak-now-value text-win">Đang ở đỉnh</span>
            <span className="streak-now-sub">R cộng dồn <b>{fmtR(risk.cumR)}</b> — không có khoản sụt nào đang phải gỡ.</span>
            {deepest ? (
              <div className="streak-meter-cap" style={{ marginTop: 10 }}>
                <span />
                <span>Sụt sâu nhất từng có: <b>{fmtR(-deepest.depth)}</b> ({ddRange(deepest.startDate, deepest.troughDate)})</span>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

// Nhãn của vùng tô: canh theo vị trí vùng trên trục để chữ không tràn ra ngoài khung khi vùng nằm sát mép.
// Nhãn "đang sụt" đặt ở đáy vùng: trên màn hẹp hai nhãn cùng nằm trên đỉnh sẽ đè lên nhau.
export function areaLabel(text, color, ratio, bottom) {
  return ({ viewBox }) => {
    if (!viewBox) return null;
    const anchor = ratio > 0.78 ? "end" : ratio < 0.22 ? "start" : "middle";
    const x = anchor === "end" ? viewBox.x + viewBox.width - 4 : anchor === "start" ? viewBox.x + 4 : viewBox.x + viewBox.width / 2;
    return <text x={x} y={bottom ? viewBox.y + viewBox.height - 7 : viewBox.y + 14} textAnchor={anchor} fill={color} fontSize={11} fontWeight={600}>{text}</text>;
  };
}

export function RiskCharts({ risk, minLen }) {
  const pts = risk.points;
  const deepest = risk.deepest;
  const open = risk.open && risk.currentDD >= 0.005 ? risk.open : null;
  const showR = risk.rCovered > 0;
  const bars = useMemo(() => pts.map((p) => ({
    ...p,
    // Lệnh chưa ghi rủi ro vẫn có một cột ±1 (nhạt) để chuỗi không bị hở.
    bar: p.rr !== null ? p.rr : p.outcome === "win" ? 1 : p.outcome === "loss" ? -1 : 0,
  })), [pts]);
  const bands = risk.runs.filter((r) => r.length >= minLen);
  const dateTick = (i) => ddDate((pts[i] || {}).date);
  const axis = { tick: { fontSize: 10, fill: MUTED }, width: Y_WIDTH };
  const hiddenX = <XAxis dataKey="i" scale="band" tick={false} axisLine={false} tickLine={false} height={4} />;

  return (
    <div className="chart-card">
      {showR ? (
        <>
          <div className="chart-head">
            <span className="chart-title">Đường R cộng dồn và các đợt sụt</span>
            <span className="chart-sub">
              Tính trên {risk.rCovered}/{risk.total} lệnh có ghi Rủi ro (số tiền). Khoảng hở giữa đường vàng và đường đỉnh chính là khoản đang sụt.
            </span>
          </div>
          <div style={{ width: "100%", height: 280 }}>
            <ResponsiveContainer>
              <ComposedChart data={pts} margin={CHART_MARGIN} syncId="streak-risk">
                <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
                {hiddenX}
                <YAxis {...axis} tickFormatter={(v) => `${v}R`} domain={["auto", "auto"]} />
                <ReferenceLine y={0} stroke={MUTED} strokeDasharray="4 4" />
                {deepest ? (
                  <ReferenceArea x1={deepest.peakI} x2={deepest.troughI} fill={LOSS} fillOpacity={0.13} stroke={LOSS} strokeOpacity={0.35}
                    label={areaLabel(`Sụt sâu nhất ${fmtR(-deepest.depth)}`, LOSS, (deepest.peakI + deepest.troughI) / 2 / Math.max(1, pts.length - 1))} />
                ) : null}
                {open && open !== deepest ? (
                  <ReferenceArea x1={open.peakI} x2={pts.length - 1} fill={ACCENT} fillOpacity={0.1} stroke={ACCENT} strokeOpacity={0.3}
                    label={areaLabel(`Đang sụt ${fmtR(-risk.currentDD)}`, ACCENT, 1, true)} />
                ) : null}
                <Tooltip content={<EquityTooltip />} cursor={{ stroke: MUTED, strokeWidth: 1, strokeDasharray: "3 3" }} />
                <Line type="stepAfter" dataKey="peak" stroke={MUTED} strokeWidth={1} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
                <Line type="linear" dataKey="cumR" stroke={ACCENT} strokeWidth={2} dot={false} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          <div className="streak-chart-block">
            <span className="streak-chart-title">Cách đỉnh bao nhiêu R — càng sâu là càng sụt, chạm vạch 0 là đã gỡ xong</span>
            <div style={{ width: "100%", height: 130 }}>
              <ResponsiveContainer>
                <ComposedChart data={pts} margin={CHART_MARGIN} syncId="streak-risk">
                  <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
                  {hiddenX}
                  <YAxis {...axis} tickFormatter={(v) => `${v}R`} domain={[(min) => Math.floor(min), 0]} />
                  <Tooltip content={() => null} cursor={{ stroke: MUTED, strokeWidth: 1, strokeDasharray: "3 3" }} />
                  <Area type="linear" dataKey="dd" stroke={LOSS} strokeWidth={1.5} fill={LOSS} fillOpacity={0.22} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      ) : (
        <div className="chart-head">
          <span className="chart-title">Từng lệnh thắng / thua</span>
          <span className="chart-sub">Chưa lệnh nào ghi Rủi ro (số tiền) nên chưa vẽ được đường R và các đợt sụt — điền ô Rủi ro khi nhập lệnh.</span>
        </div>
      )}

      <div className={showR ? "streak-chart-block" : ""}>
        <span className="streak-chart-title">
          Từng lệnh (R) — dải màu là chuỗi từ {minLen} lệnh liền, số ở trên là độ dài chuỗi
        </span>
        <div style={{ width: "100%", height: 190 }}>
          <ResponsiveContainer>
            <ComposedChart data={bars} margin={{ ...CHART_MARGIN, top: 18 }} syncId="streak-risk">
              <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="i" scale="band" tick={{ fontSize: 10, fill: MUTED }} tickFormatter={dateTick} minTickGap={44} interval="preserveStartEnd" />
              <YAxis {...axis} tickFormatter={(v) => `${v}R`} />
              {bands.map((r) => (
                <ReferenceArea key={r.startI} x1={r.startI} x2={r.endI} fill={r.type === "win" ? WIN : LOSS} fillOpacity={0.13}
                  label={{ value: r.length, position: "insideTop", offset: -13, fill: r.type === "win" ? WIN : LOSS, fontSize: 11, fontWeight: 700 }} />
              ))}
              <ReferenceLine y={0} stroke={MUTED} />
              <Tooltip content={showR ? () => null : <EquityTooltip />} cursor={{ fill: "rgba(255,255,255,0.06)" }} />
              <Bar dataKey="bar" isAnimationActive={false} maxBarSize={14}>
                {bars.map((p) => <Cell key={p.i} fill={OUTCOME_COLOR[p.outcome] || MUTED} fillOpacity={p.rr === null ? 0.4 : 1} />)}
              </Bar>
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      <ChartLegend items={[
        ...(showR ? [
          { color: "var(--accent)", label: "R cộng dồn" },
          { color: "var(--text-dim)", label: "Đỉnh cũ (nét đứt)" },
          { color: "var(--loss)", label: "Vùng đỏ: đợt sụt sâu nhất" },
          ...(open && open !== deepest ? [{ color: "var(--accent)", label: "Vùng vàng: đợt đang sụt" }] : []),
        ] : []),
        { color: "var(--win)", label: "Lệnh thắng" },
        { color: "var(--loss)", label: "Lệnh thua" },
      ]} />
    </div>
  );
}

function EpisodeTable({ risk }) {
  const rows = [...risk.episodes].filter((e) => e.depth >= 0.005).sort((a, b) => b.depth - a.depth).slice(0, 6);
  if (!rows.length) return <p className="empty-note">Chưa có đợt sụt nào trong khoảng đang xem.</p>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr><th>Đợt sụt</th><th>Sâu</th><th>Từ đỉnh</th><th>Tới đáy</th><th>Lệnh trên đường xuống</th><th>Gỡ lại đỉnh</th><th>Cả đợt</th></tr>
        </thead>
        <tbody>
          {rows.map((e, i) => {
            const ongoing = e.recoveredI === null;
            const down = e.troughI - e.peakI;
            const whole = risk.span(e);
            const days = daysBetween(e.startDate, ongoing ? risk.points[e.endI].date : e.recoveredDate);
            const left = ongoing ? e.peak - risk.cumR : 0;
            return (
              <tr key={e.peakI} className={ongoing ? "streak-row-open" : ""}>
                <td><b>#{i + 1}</b>{ongoing ? <span className="rec-chip rec-chip-warn" style={{ marginLeft: 6 }}>đang diễn ra</span> : null}</td>
                <td className="text-loss"><b>{fmtR(-e.depth)}</b></td>
                <td>{e.peakDate ? ddDate(e.peakDate) : "đầu kỳ"} <span className="err-note">({fmtR(e.peak)})</span></td>
                <td>{ddDate(e.troughDate)} <span className="err-note">({fmtR(e.trough)})</span></td>
                <td>{down} lệnh <span className="err-note">({e.losses} thua{e.wins ? `, ${e.wins} thắng` : ""}{e.be ? `, ${e.be} hoà` : ""})</span></td>
                <td>
                  {ongoing
                    ? <span className="text-loss">Chưa gỡ — còn cách đỉnh {fmtR(-left)}</span>
                    : <>{ddDate(e.recoveredDate)} <span className="err-note">(sau {e.recoveredI - e.troughI} lệnh)</span></>}
                </td>
                <td>{whole} lệnh{days !== null ? <span className="err-note"> · {days} ngày</span> : null}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ExpectTable({ data }) {
  if (!data || !data.rows.length) return <p className="empty-note">Cần có cả lệnh thắng lẫn lệnh thua mới ước lượng được.</p>;
  const verdict = data.longest > data.expectedLongest * 1.4 + 1
    ? <>dài hơn hẳn mức xác suất — xem bảng <b>Ngưỡng tâm lý</b> và <b>Lỗi setup trong chuỗi thua</b> bên dưới để biết có phải càng thua càng đánh tệ.</>
    : <>nằm trong mức bình thường của xác suất — đây là giá phải trả của hệ thống, không phải dấu hiệu bạn đánh sai.</>;
  return (
    <>
      <p className="field-hint" style={{ marginBottom: 10 }}>
        Tỷ lệ thắng <b>{data.winRate.toFixed(0)}%</b> trên {data.n} lệnh thì riêng xác suất đã cho ra chuỗi thua dài nhất khoảng <b>{data.expectedLongest} lệnh</b>.
        Dài nhất của bạn là <b>{data.longest} lệnh</b> — {verdict}
      </p>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Chuỗi thua dài</th><th>Bạn đã gặp</th><th>Theo xác suất</th><th>Nhịp gặp</th><th>Nhận xét</th></tr>
          </thead>
          <tbody>
            {data.rows.map((r) => {
              const heavy = r.actual > r.expected * 1.5 + 1;
              const light = r.expected >= 2 && r.actual < r.expected * 0.5;
              return (
                <tr key={r.k}>
                  <td><b>từ {r.k} lệnh liền</b></td>
                  <td>{r.actual} lần</td>
                  <td>~{r.expected >= 10 ? r.expected.toFixed(0) : r.expected.toFixed(1)} lần</td>
                  <td>cứ ~{Math.round(r.every)} lệnh một lần</td>
                  <td className={heavy ? "text-loss" : light ? "text-win" : "err-note"}>
                    {heavy ? "Dày hơn ngẫu nhiên" : light ? "Thưa hơn ngẫu nhiên" : r.actual === 0 ? "Chưa gặp — rồi sẽ gặp" : "Bình thường"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="field-hint" style={{ marginTop: 8 }}>
        "Theo xác suất" coi mỗi lệnh độc lập với lệnh trước. Dùng cột "Nhịp gặp" để chọn mức rủi ro: chuỗi thua nào cứ vài chục lệnh gặp một lần thì tài khoản phải chịu được.
      </p>
    </>
  );
}

function StreakTable({ streaks, currency }) {
  const sorted = [...streaks].sort((a, b) => b.length - a.length || a.r - b.r).slice(0, 12);
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr><th>Chuỗi</th><th>Số lệnh</th><th>Tổng R</th><th>R mỗi lệnh</th><th>Lãi/lỗ</th><th>Từ ngày</th><th>Đến ngày</th></tr>
        </thead>
        <tbody>
          {sorted.map((s, i) => (
            <tr key={i}>
              <td><b className={s.type === "win" ? "text-win" : "text-loss"}>{s.type === "win" ? "Thắng" : "Thua"}</b></td>
              <td>{s.length}</td>
              <td className={s.r > 0 ? "text-win" : s.r < 0 ? "text-loss" : ""}>
                {s.rCount ? fmtR(s.r) : "—"}
                {s.rCount && s.rCount < s.length ? <span className="err-note"> ({s.rCount}/{s.length} lệnh)</span> : null}
              </td>
              <td>{s.rCount ? fmtR(s.r / s.rCount) : "—"}</td>
              <td className={s.profit > 0 ? "text-win" : s.profit < 0 ? "text-loss" : ""}>{fmt(s.profit)}{currency ? "" : " USD"}</td>
              <td>{s.from || "—"}</td>
              <td>{s.to || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Sao tâm lý trung bình và tỷ lệ giao dịch Tồi mà bạn tự chấm cho các lệnh đó.
function selfScore(items) {
  const stars = items.map((x) => Number(x.t.ratingPsychology) || 0).filter((v) => v > 0);
  const graded = items.filter((x) => x.t.tradeGrade);
  const bad = graded.filter((x) => gradeMatches(x.t.tradeGrade, "bad")).length;
  return `${stars.length ? `${(stars.reduce((a, b) => a + b, 0) / stars.length).toFixed(1)}★` : "—"} · ${graded.length ? pct((bad / graded.length) * 100) : "—"}`;
}

// Lời khuyên đi theo nhãn "Đáng tin chưa?": chênh nhau cỡ may rủi thì nói thẳng là chưa thấy ngưỡng nào.
function RunAdvice({ rows }) {
  const low = (r) => r.label.toLowerCase();
  const by = (verdict) => rows.filter((r) => r.key && r.verdict === verdict);
  const sure = by("sureBad");
  const bad = sure.length ? sure : by("leanBad");
  const losing = rows.filter((r) => r.key < 0 && r.chance !== null);
  const first = losing[0], last = losing[losing.length - 1];
  const base = `Tính chung cả bảng là ${fmtR(rows[0].base)} mỗi lệnh.`;
  if (bad.length) {
    return (
      <p className="streak-now-note perf-foot">
        <b>{bad.map((r, i) => `${i ? low(r) : r.label} (${fmtR(r.avgR)} mỗi lệnh, thắng ${pct((r.wins / r.n) * 100)})`).join(" và ")} thì {sure.length ? "đánh tệ rõ" : "có vẻ đánh tệ hơn"}.</b>{" "}
        {base} {sure.length ? "Chênh cỡ này khó mà do may rủi: gặp lúc đó thì nghỉ một nhịp rồi hãy vào tiếp." : "Chưa chắc hẳn, nhưng gặp lúc đó thì nên đi vốn nhỏ lại hoặc nghỉ một nhịp."}
      </p>
    );
  }
  if (!losing.length) return <p className="streak-now-note perf-foot"><b>Chưa đủ lệnh để nói.</b> Cần ít nhất 5 lệnh có ghi Rủi ro và vào đúng lúc đang thua thì mới so được.</p>;
  return (
    <p className="streak-now-note perf-foot">
      <b>Chưa thấy ngưỡng nào.</b> {base} Các dòng có chênh so với mức đó, nhưng cỡ này thì bốc đại cũng hay ra.
      {first !== last && last.avgR >= first.avgR ? ` Thua thêm cũng không tệ hơn: ${low(first)} là ${fmtR(first.avgR)}, ${low(last)} là ${fmtR(last.avgR)}.` : ""}
      {" "}Muốn có luật dừng tay thì dựa vào mức sụt vốn ở trang Phân bổ vốn, đừng dựa vào bảng này.
    </p>
  );
}

// So bằng R MỖI LỆNH chứ không phải tổng R: số lệnh giữa các dòng chênh nhau cả chục lần.
function EntryRuns({ closed, resources, onViewTrade }) {
  const { rows, skipped } = useMemo(() => entryRuns(closed), [closed]);
  const [pick, setPick] = useState(null);
  const listRef = useRef(null);
  const open = (key) => { setPick(key); setTimeout(() => { if (listRef.current) listRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60); };
  const picked = pick === "skipped" ? { label: "Thiếu giờ vào hoặc giờ ra", items: skipped } : rows.find((r) => r.key === pick);
  const min = Math.min(0, ...rows.map((r) => r.avgR || 0));
  const max = Math.max(0, ...rows.map((r) => r.avgR || 0));
  return (
    <>
      <p className="field-hint" style={{ marginBottom: 10 }}>
        Mỗi lệnh được xếp theo chuỗi đang có lúc bấm vào lệnh, chỉ đếm những lệnh đã đóng trước phút đó. Bấm một dòng để xem các lệnh đó.
        {skipped.length ? <> Bỏ ra <button type="button" className="link-btn" onClick={() => open("skipped")}>{skipped.length} lệnh</button> thiếu giờ vào hoặc giờ ra (cộng lại {fmtR(skipped.reduce((s, x) => s + (x.r.rr || 0), 0))}), nên số ở bảng này khác số chung của trang.</> : null}
      </p>
      {rows.length ? (
        <>
          <div className="table-wrap perf-wrap">
            <table className="table perf-table">
              <thead><tr><th>Lúc vào lệnh</th><th>R mỗi lệnh</th><th>Số lệnh</th><th>Thắng</th><th>Sao tâm lý · % Tồi</th><th>Đáng tin chưa?</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr data-open key={r.key} onClick={() => open(r.key)} className={r.verdict === "few" || r.verdict === "noR" ? "perf-dim" : ""}>
                    <td className="perf-name">
                      <button type="button" onClick={(e) => { e.stopPropagation(); open(r.key); }}>{r.label}</button>
                      {r.verdict === "oneBig" ? <small>bỏ lệnh lớn nhất ra: {fmtR(r.rest / (r.nR - 1))}</small> : null}
                    </td>
                    <td>{r.nR ? <SignedBar value={r.avgR} min={min} max={max} /> : "—"}</td>
                    <td className="mono">{r.n}</td>
                    <td className="mono">{pct((r.wins / r.n) * 100)}</td>
                    <td className="mono">{selfScore(r.items)}</td>
                    <td><Verdict row={r} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <RunAdvice rows={rows} />
        </>
      ) : <p className="empty-note">Chưa lệnh nào ghi đủ giờ vào, giờ ra nên chưa xếp được.</p>}
      <div ref={listRef}>
        {picked && picked.items.length ? (
          <>
            <h4 className="perf-h">
              {picked.label} ({picked.items.length} lệnh)
              <button type="button" className="chip-btn perf-sub" onClick={() => setPick(null)}>Đóng danh sách</button>
            </h4>
            <TradeList key={pick} trades={[...picked.items].sort((a, b) => byCloseOrder(b.t, a.t)).map((x) => x.t)} resources={resources} onOpen={onViewTrade} />
          </>
        ) : null}
      </div>
    </>
  );
}

function pct(v) {
  return v === null ? "—" : `${v.toFixed(0)}%`;
}

function ErrorInStreakTable({ data, minLen, hasCatalog }) {
  if (!hasCatalog) {
    return <p className="empty-note">Chưa khai lỗi nào cho setup — sang tab "Lỗi theo setup" để thêm, rồi tick lỗi khi soi lại lệnh.</p>;
  }
  if (data.inside === 0) {
    return <p className="empty-note">Chưa có chuỗi thua nào dài từ {minLen} lệnh trong khoảng đang xem.</p>;
  }
  if (data.reviewedIn === 0) {
    return <p className="empty-note">{data.inside} lệnh nằm trong chuỗi thua từ {minLen} lệnh, nhưng chưa lệnh nào được soi lỗi — lọc "Chưa soi lỗi" ở tab Nhật ký để soi trước.</p>;
  }
  const top = data.rows.find((r) => r.lift !== null && r.lift > 0 && r.inHit > 0);
  return (
    <>
      <p className="field-hint" style={{ marginBottom: 10 }}>
        {data.inside} lệnh nằm trong chuỗi thua từ {minLen} lệnh, đã soi {data.reviewedIn}.
        So với {data.reviewedOut} lệnh đã soi ở ngoài chuỗi.
        {top ? <> Nổi nhất: <b>{top.name}</b> — {pct(top.inShare)} trong chuỗi so với {pct(top.outShare)} ngoài chuỗi.</> : null}
      </p>
      <div className="table-wrap">
        <table className="table cot-dai">
          <thead>
            <tr><th>Lỗi</th><th>Setup</th><th>Trong chuỗi thua</th><th>Ngoài chuỗi</th><th>Chênh lệch</th></tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.id}>
                <td><b>{r.name}</b>{r.note ? <span className="err-note"> — {r.note}</span> : null}</td>
                <td>{r.setup || "Chung"}</td>
                <td>{r.inHit}/{data.reviewedIn} <span className="err-note">({pct(r.inShare)})</span></td>
                <td>{r.outHit}/{data.reviewedOut} <span className="err-note">({pct(r.outShare)})</span></td>
                <td className={r.lift > 0 ? "text-loss" : r.lift < 0 ? "text-win" : ""}>
                  {r.lift === null ? "—" : `${r.lift > 0 ? "+" : ""}${r.lift.toFixed(0)} điểm %`}
                </td>
              </tr>
            ))}
            <tr className="week-total-row">
              <td><b>Không mắc lỗi nào</b></td>
              <td>—</td>
              <td>{data.clean.inHit}/{data.reviewedIn} <span className="err-note">({pct(data.clean.inShare)})</span></td>
              <td>{data.clean.outHit}/{data.reviewedOut} <span className="err-note">({pct(data.clean.outShare)})</span></td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <p className="field-hint" style={{ marginTop: 8 }}>
        Dòng "Không mắc lỗi nào" là phép thử ngược: nếu phần lớn lệnh trong chuỗi thua đều sạch lỗi thì
        chuỗi đó không phải do bạn làm sai — đừng sửa cái đang đúng.
      </p>
    </>
  );
}

export function StreakPage({ trades, resources, setupErrors, onViewTrade }) {
  const [scope, setScope] = useState("");
  const [range, setRange] = useState("");
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const asset = useAssetFilter(trades, resources);
  const [minLen, setMinLen] = useState(3);

  const inScope = useMemo(() => expandAccountFilter(scope, resources.accounts), [resources.accounts, scope]);
  const scoped = trades.filter((t) => asset.match(t) && (!inScope || inScope.has(t.account)) && inRange(dateKey(t) || t.entryDate, range, rangeFrom, rangeTo));
  // Chọn đúng một tài khoản thì giữ nguyên đơn vị tiền của nó; chọn nhiều thì phải quy USD
  // trước khi cộng, không thì một lệnh VNĐ áp đảo cả bảng.
  const picked = toFilterList(scope);
  const singleAccount = picked.length === 1 ? resources.accounts.find((a) => a.name === picked[0]) : null;
  const closed = singleAccount ? closedOf(scoped) : closedOfUSD(scoped, resources);
  const curve = useMemo(() => buildStreakCurve(closed), [closed]);
  const risk = useMemo(() => buildRiskCurve(closed), [closed]);
  const expect = useMemo(() => streakExpectation(curve), [curve]);
  const errorSplit = useMemo(() => streakErrorBreakdown(curve, setupErrors, minLen), [curve, setupErrors, minLen]);

  const scopeBar = (
    <DashboardFilters asset={asset} multi resources={resources} account={scope} onAccount={setScope} range={range} onRange={setRange}
      rangeFrom={rangeFrom} rangeTo={rangeTo} onRangeFrom={setRangeFrom} onRangeTo={setRangeTo} />
  );

  if (curve.total === 0) {
    return (
      <div>
        {scopeBar}
        <div className="empty-state">
          <Activity size={28} color="var(--text-dim)" />
          <p>Chưa có lệnh thắng/thua nào đã đóng để dựng chuỗi.</p>
        </div>
      </div>
    );
  }

  const deepest = risk.deepest;
  const slowest = risk.slowest;
  const slowDays = slowest ? daysBetween(slowest.startDate, slowest.recoveredI === null ? risk.points[slowest.endI].date : slowest.recoveredDate) : null;

  return (
    <div>
      {scopeBar}

      <NowPanel curve={curve} risk={risk} />

      <h4 className="rec-title" style={{ marginTop: 4 }}>Kỷ lục trong khoảng đang xem</h4>
      <div className="stat-grid stat-grid-5" style={{ marginBottom: 8 }}>
        <StatCard label="Chuỗi thắng dài nhất"
          value={curve.longestWin ? `${curve.longestWin.length} lệnh` : "—"} tone="win"
          sub={curve.longestWin ? `${curve.longestWin.rCount ? `${fmtR(curve.longestWin.r)} · ` : ""}${ddRange(curve.longestWin.from, curve.longestWin.to)}` : ""} />
        <StatCard label="Chuỗi thua dài nhất"
          value={curve.longestLoss ? `${curve.longestLoss.length} lệnh` : "—"} tone="loss"
          sub={curve.longestLoss ? `${curve.longestLoss.rCount ? `${fmtR(curve.longestLoss.r)} · ` : ""}${ddRange(curve.longestLoss.from, curve.longestLoss.to)}` : ""} />
        <StatCard label="Chuỗi thua tốn nhất"
          value={curve.costliestLoss ? fmtR(curve.costliestLoss.r) : "—"} tone="loss"
          sub={curve.costliestLoss ? `${curve.costliestLoss.length} lệnh thua liền · ${ddDate(curve.costliestLoss.to)}` : "chưa lệnh nào ghi rủi ro"} />
        <StatCard label="Sụt sâu nhất (Max DD)"
          value={deepest ? fmtR(-deepest.depth) : "—"} tone="loss"
          sub={deepest
            ? `${deepest.troughI - deepest.peakI} lệnh: ${deepest.losses} thua${deepest.wins ? `, ${deepest.wins} thắng` : ""}${deepest.be ? `, ${deepest.be} hoà` : ""} · ${ddRange(deepest.startDate, deepest.troughDate)}`
            : (risk.rCovered ? "chưa từng sụt" : "chưa lệnh nào ghi rủi ro")} />
        <StatCard label="Lâu gỡ nhất"
          value={slowest ? `${risk.span(slowest)} lệnh` : "—"} tone={slowest && slowest.recoveredI === null ? "loss" : "warn"}
          sub={slowest ? `${slowDays !== null ? `${slowDays} ngày · ` : ""}${slowest.recoveredI === null ? "chưa gỡ lại đỉnh" : `gỡ xong ${ddDate(slowest.recoveredDate)}`}` : ""} />
      </div>
      <p className="field-hint" style={{ marginBottom: 14 }}>
        <b>Chuỗi thua</b> chỉ đếm các lệnh thua LIỀN nhau (có 1 lệnh thắng là đứt). <b>Đợt sụt</b> tính từ đỉnh R xuống đáy, lệnh thắng xen giữa vẫn tính chung —
        nên Max DD luôn ≥ chuỗi thua tốn nhất, và trùng số Max Drawdown (R) ở Tổng quan khi cùng bộ lọc.
        {curve.beCount ? ` Lệnh hoà (${curve.beCount}) không làm đứt chuỗi.` : ""}
      </p>

      <div className="scope-bar" style={{ marginTop: 0 }}>
        <span className="field-label" style={{ marginRight: 4 }}>Tô chuỗi từ:</span>
        {THRESHOLDS.map((n) => (
          <button key={n} type="button" className={`chip-btn ${minLen === n ? "chip-active" : ""}`} onClick={() => setMinLen(n)}>
            {n} lệnh
          </button>
        ))}
        <span className="field-hint" style={{ margin: "0 0 0 6px" }}>Dùng cho dải màu ở biểu đồ từng lệnh và bảng lỗi bên dưới.</span>
      </div>

      <RiskCharts risk={risk} minLen={minLen} />

      <h4 className="rec-title" style={{ marginTop: 18 }}>Các đợt sụt sâu nhất</h4>
      <EpisodeTable risk={risk} />

      <h4 className="rec-title" style={{ marginTop: 18 }}>Chuỗi thua dài cỡ nào là bình thường?</h4>
      <ExpectTable data={expect} />

      <h4 className="rec-title" style={{ marginTop: 18 }}>Ngưỡng tâm lý: thua mấy lệnh thì nên dừng tay?</h4>
      <EntryRuns closed={closed} resources={resources} onViewTrade={onViewTrade} />

      <h4 className="rec-title" style={{ marginTop: 18 }}>Lỗi setup trong chuỗi thua</h4>
      <ErrorInStreakTable data={errorSplit} minLen={minLen} hasCatalog={(setupErrors || []).some((e) => e && e.name)} />

      <h4 className="rec-title" style={{ marginTop: 18 }}>Các chuỗi dài nhất</h4>
      <StreakTable streaks={curve.streaks} currency={singleAccount ? singleAccount.currency : ""} />
    </div>
  );
}
