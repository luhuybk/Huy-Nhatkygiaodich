import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Download, ImageOff, Printer, X } from "lucide-react";
import { gradeOf, accountRTotals, avgPillarScore, closedOfUSD, computeResult, fmtHold, fmtMoney, fmtR, holdHours, mistakeImages, partialExitsOf, partialExitStats, periodAccountReport, reviewEntries, skillLabel, tradeCurrency, sessionOf } from "../lib/helpers.js";
import { GRADE_OPTIONS } from "../lib/constants.js";
import { marketRegimesOf, regimeGroupsOf, riskBandText, riskFit, stateName, stateRiskBand, tradeRegime, tradeRiskBand, tradeState } from "../lib/marketRegime.js";
import { fxDetailText } from "./FxStrength.jsx";
import { errorFrequency, errorTradesToPrint, fmtDateVN, hasAnyError, homeRunTradesToPrint, printableImage, reviewTradesToPrint, setupErrorNames, tradesToPrint, weekdayVN } from "../lib/printTrades.js";
import { entriesInRange, logRangeLabel, moodMeta, normalizeJourneyLog } from "../lib/journeyLog.js";
import { ASSET_GROUPS, assetGroupOf } from "../lib/assetGroups.js";
import { NoteText } from "./ui.jsx";
import { exportPdf } from "../lib/exportPdf.js";
import { EquityPage } from "./PrintEquity.jsx";


// Ghi chú nhìn lại in dưới ảnh: tờ VÀO mang lý do đánh dấu, tờ THOÁT mang các lần đã nhìn lại.
function ReviewStrip({ trade, kind }) {
  if (kind === "entry") {
    const reason = String(trade.reviewReason || "").trim();
    return (
      <div className="print-review">
        <b>📌 Vì sao cần nhìn lại:</b> {reason || <i>chưa ghi lý do</i>}
      </div>
    );
  }
  const entries = reviewEntries(trade);
  return (
    <div className="print-review">
      <b>Đã nhìn lại {entries.length} lần{entries.length ? ":" : ""}</b>
      {entries.length ? entries.map((e, i) => (
        <span key={e.id || i} className="print-review-entry">
          <b>Lần {i + 1}{e.date ? ` · ${fmtDateVN(e.date)}` : ""}:</b> {String(e.note || "").trim() || <i>chỉ có ảnh</i>}
        </span>
      )) : <i> chưa lần nào — lần này ghi tay vào đây.</i>}
    </div>
  );
}

// Sổ lỗi: tờ VÀO mang lỗi setup đã tick, tờ THOÁT mang lỗi thực thi đã ghi (mục 8).
function ErrorStrip({ trade, kind, errors }) {
  if (kind === "entry") {
    const names = setupErrorNames(trade, errors);
    return (
      <div className="print-review">
        <b>⚠ Lỗi setup:</b> {names.length ? names.join(" · ") : <i>không tick lỗi setup nào</i>}
      </div>
    );
  }
  const note = String(trade.mistakeNote || "").trim();
  return (
    <div className="print-review">
      <b>⚠ Lỗi thực thi:</b> {trade.hasMistake ? (note || <i>đã đánh dấu có lỗi nhưng chưa ghi — viết tay vào đây.</i>) : <i>không đánh dấu</i>}
    </div>
  );
}

// Một tờ A4: dải thông tin trên cùng, ảnh phủ phần còn lại. Chữ đen nền trắng bất kể giao diện
// đang sáng hay tối — in mực màu nền tối vừa tốn mực vừa khó đọc.
// kind: "entry" | "exit" | "mistake" (ảnh lỗi thứ `shot` của mục 8, chỉ in ở Sổ lỗi).
function Sheet({ trade, kind, shot, index, total, resources, onImage, book, errors }) {
  const r = computeResult(trade);
  const entry = kind === "entry";
  const mis = kind === "mistake" ? mistakeImages(trade)[shot] || {} : null;
  const src = mis ? printableImage(mis.image, mis.link) : entry ? printableImage(trade.entryImage, trade.entryLink) : printableImage(trade.exitImage, trade.exitLink);
  const link = mis ? mis.link : entry ? trade.entryLink : trade.exitLink;
  const imageKey = mis ? `${trade.id}-mistake-${shot}` : `${trade.id}-${kind}`;
  const [state, setState] = useState(src ? "loading" : "missing");
  useEffect(() => { onImage(imageKey, state); }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
  const dir = trade.direction === "sell" ? "SELL" : "BUY";
  return (
    <section className="print-sheet">
      <header className="print-head">
        <div className="print-head-main">
          <span className="print-symbol">{trade.symbol || "—"}</span>
          <span className={`print-dir ${dir === "SELL" ? "is-sell" : ""}`}>{dir}</span>
          <span className="print-kind">{mis ? `ẢNH LỖI ${shot + 1}/${mistakeImages(trade).length}` : entry ? "VÀO LỆNH" : "THOÁT LỆNH"}</span>
          {trade.needsReview && book !== "review" ? <span className="print-pin">📌 cần nhìn lại</span> : null}
          {hasAnyError(trade) && book !== "errors" ? <span className="print-pin">⚠ có lỗi</span> : null}
          {trade.homeRun && book !== "homerun" ? <span className="print-pin">🚀 home-run</span> : null}
          <span className="print-count">Lệnh {index + 1}/{total}</span>
        </div>
        <div className="print-head-meta">
          <span><b>Vào:</b> {fmtDateVN(trade.entryDate)} {trade.entryTime || ""}</span>
          {kind === "exit" ? <span><b>Thoát:</b> {trade.exitDate ? `${fmtDateVN(trade.exitDate)} ${trade.exitTime || ""}` : "đang mở"}</span> : null}
          <span><b>Setup:</b> {trade.setup || "—"}</span>
          <span><b>Khung:</b> {trade.timeframe || "—"}</span>
          <span className="print-rr"><b>RR:</b> {fmtR(r.rr)}</span>
          {r.profit !== null ? <span><b>Kết quả:</b> {fmtMoney(r.profit, tradeCurrency(trade, resources))}</span> : null}
          {trade.account ? <span className="print-dim">{trade.account}</span> : null}
        </div>
      </header>
      <div className="print-img">
        {src && state !== "failed" ? (
          <img src={src} alt="" onLoad={() => setState("ok")} onError={() => setState("failed")} />
        ) : (
          <div className="print-noimg">
            <ImageOff size={28} />
            <p>{state === "failed" ? "Không tải được ảnh từ link này" : link ? "Link này không phải ảnh — không in được" : "Lệnh chưa có ảnh"}</p>
            {link ? <p className="print-link">{link}</p> : null}
          </div>
        )}
      </div>
      {book === "review" && !mis ? <ReviewStrip trade={trade} kind={kind} /> : null}
      {book === "errors" && !mis ? <ErrorStrip trade={trade} kind={kind} errors={errors} /> : null}
      {book === "homerun" && !mis ? (
        <div className="print-review"><b>🚀 Vì sao chạy mạnh:</b> {String(trade.homeRunNote || "").trim() || <i>chưa ghi — viết tay vào đây.</i>}</div>
      ) : null}
    </section>
  );
}

export const stars = (n) => {
  const v = Math.max(0, Math.min(5, Math.round(Number(n) || 0)));
  return v ? `${"★".repeat(v)}${"☆".repeat(5 - v)}` : "—";
};
const filled = (v) => String(v === null || v === undefined ? "" : v).trim();

// Mọi thứ đáng in của một lệnh: số liệu (rows), ghi chú (notes), checklist đã tick, các lần chốt bớt.
// Tờ chi tiết ở đây và trang 1 của Bìa còng (PrintBinder.jsx) cùng lấy từ hàm này.
export function tradeSheetData(t, { resources, errors, skills }) {
  const r = computeResult(t);
  const cur = tradeCurrency(t, resources);
  const partial = partialExitStats(t);
  const partialRows = partialExitsOf(t);
  const grade = GRADE_OPTIONS.find((g) => g.id === gradeOf(t));
  const score = avgPillarScore(t);
  const regime = resources ? tradeRegime(t, marketRegimesOf(resources), resources.accounts) : null;
  const regimeState = regime ? tradeState(t, regime) : null;
  const band = regimeState && stateRiskBand(regimeState) ? tradeRiskBand(t, regimeState) : null;
  const fit = band ? riskFit(t, regimeState) : null;
  const errorNames = setupErrorNames(t, errors);
  const skillNames = (t.skills || []).map((id) => skillLabel((skills || []).find((x) => x.id === id))).filter(Boolean);
  const fx = fxDetailText(t);
  const hold = holdHours(t);
  const outcome = r.status === "open" ? "Đang mở" : r.outcome === "win" ? "Thắng" : r.outcome === "loss" ? "Thua" : "Hoà";
  const dt = (d, time) => (d ? `${weekdayVN(d)} ${fmtDateVN(d)}${time ? ` ${time}` : ""}` : "");

  const rows = [
    ["Tài khoản", t.account],
    ["Vào lệnh", dt(t.entryDate, t.entryTime)],
    ["Thoát lệnh", t.exitDate ? dt(t.exitDate, t.exitTime) : "đang mở"],
    ["Giữ lệnh", hold > 0 ? fmtHold(hold) : ""],
    ["Khung · Phiên", [t.timeframe, sessionOf(t)].filter(Boolean).join(" · ")],
    ["Setup", [t.setup, t.setupBonus ? `bonus: ${t.setupBonus}` : ""].filter(Boolean).join(" · ")],
    ["Điểm cấu trúc", t.structureScore],
    regime ? [`Thị trường chung (${regime.name})`, regimeState ? `${stateName(regimeState, regimeGroupsOf(resources))} · ${regimeState.label}` : "chưa ghi"] : null,
    band ? ["Khung vốn", `${riskBandText(band)}${fit ? ` — ${({ in: "đúng khung", over: "VƯỢT khung", under: "dưới khung" })[fit]}` : ""}`] : null,
    ["Rủi ro", [t.riskPercent ? `${t.riskPercent}%` : "", filled(t.riskAmount) ? fmtMoney(Number(t.riskAmount), cur) : ""].filter(Boolean).join(" · ")],
    ["Quản trị vốn", t.riskAction],
    partial.count ? ["Chốt từng phần", `${partial.count} lần · ${Number(partial.percent.toFixed(2))}% vị thế · ${fmtMoney(partial.profit, cur)}`] : null,
    filled(t.fees) ? ["Phí + thuế", fmtMoney(Number(t.fees), cur)] : null,
    ["Lãi / Lỗ", r.profit === null ? "" : fmtMoney(r.profit, cur)],
    ["Lỗi setup", (t.setupErrors || []).length ? errorNames.join(" · ") : t.setupClean ? "Không lỗi" : ""],
    ["Kỹ năng đã dùng", skillNames.join(" · ")],
    ["Vào · Trong · Thoát", [t.entrySkill, t.inTradeSkill, t.exitSkill].some(Boolean) ? [t.entrySkill || "—", t.inTradeSkill || "—", t.exitSkill || "—"].join(" · ") : ""],
    ["Tâm lý", t.psychology],
    ["Nhãn đánh giá", grade ? grade.label : ""],
  ].filter(Boolean);

  const notes = [
    ["Lý do vào lệnh", t.entryReason],
    ["Nhận xét setup", t.setupNote],
    ["Sức mạnh đồng tiền", fx],
    ["Lý do quản trị vốn", t.riskActionReason],
    ["Cảm nghĩ trong lệnh", t.inTradeNote],
    ["Cảm nhận kỹ năng", t.skillNote],
    ["Cảm nghĩ tâm lý", t.psychologyNote],
    [t.hasMistake ? "⚠ Lỗi trong lệnh" : "Lỗi đã ghi", t.mistakeNote || (t.hasMistake ? "đã đánh dấu có lỗi, chưa ghi chi tiết" : "")],
    ["Bài học", t.lessonNote],
    ["Nhận xét / Review", t.reviewNote],
    ["📌 Vì sao cần nhìn lại", t.needsReview ? t.reviewReason : ""],
  ].filter(([, v]) => filled(v));
  const checked = Object.entries(t.checklist || {}).filter(([, v]) => v).map(([k]) => k);
  return { r, cur, outcome, score, rows, notes, checked, partialRows };
}

// Tờ chi tiết, in TRƯỚC hai tờ ảnh của mỗi lệnh: bên trái là số liệu (vào/ra, vốn, kết quả,
// setup, thị trường chung, chấm điểm), bên phải là những gì đã ghi chú. Chỗ trống còn lại kẻ
// dòng để ghi tay lúc lật lại xem. Ghi chú dài thì tờ tự cao ra, sang trang sau chứ không cắt.
function DetailSheet({ trade: t, index, total, resources, book, errors, skills }) {
  const dir = t.direction === "sell" ? "SELL" : "BUY";
  const { r, cur, outcome, score, rows, notes, checked, partialRows } = tradeSheetData(t, { resources, errors, skills });

  return (
    <section className="print-sheet print-detail">
      <header className="print-head">
        <div className="print-head-main">
          <span className="print-symbol">{t.symbol || "—"}</span>
          <span className={`print-dir ${dir === "SELL" ? "is-sell" : ""}`}>{dir}</span>
          <span className="print-kind">CHI TIẾT LỆNH</span>
          {t.needsReview && book !== "review" ? <span className="print-pin">📌 cần nhìn lại</span> : null}
          {hasAnyError(t) && book !== "errors" ? <span className="print-pin">⚠ có lỗi</span> : null}
          {t.homeRun && book !== "homerun" ? <span className="print-pin">🚀 home-run</span> : null}
          <span className="print-count">Lệnh {index + 1}/{total}</span>
        </div>
      </header>
      <div className="print-detail-kpis">
        <div><span>RR thực</span><b>{fmtR(r.rr)}</b></div>
        <div><span>Kết quả</span><b>{outcome}</b></div>
        <div><span>Lãi / Lỗ</span><b>{r.profit === null ? "—" : fmtMoney(r.profit, cur)}</b></div>
        <div><span>Rủi ro</span><b>{t.riskPercent ? `${t.riskPercent}%` : "—"}</b></div>
        <div><span>Chấm điểm TB</span><b>{score === null ? "—" : `${score.toFixed(1)} / 5`}</b></div>
      </div>
      <div className="print-detail-body">
        <div className="print-detail-facts">
          <table className="print-table print-kv">
            <tbody>
              {rows.map(([k, v]) => (
                <tr key={k}><th>{k}</th><td>{filled(v) || <span className="print-dim">—</span>}</td></tr>
              ))}
            </tbody>
          </table>
          <table className="print-table print-kv print-pillars">
            <tbody>
              <tr><th>Kiến thức</th><td>{stars(t.ratingKnowledge)}</td><th>Kỹ năng</th><td>{stars(t.ratingSkill)}</td></tr>
              <tr><th>Quản trị vốn</th><td>{stars(t.ratingRisk)}</td><th>Tâm lý</th><td>{stars(t.ratingPsychology)}</td></tr>
            </tbody>
          </table>
          {partialRows.length ? (
            <table className="print-table print-partials">
              <thead><tr><th>Chốt bớt</th><th>% vị thế</th><th>Lãi/Lỗ</th><th>Ghi chú</th></tr></thead>
              <tbody>
                {partialRows.map((row, i) => (
                  <tr key={row.id || i}>
                    <td>Lần {i + 1}{row.date ? ` · ${fmtDateVN(row.date).slice(0, 5)}` : ""}{row.time ? ` ${row.time}` : ""}</td>
                    <td>{row.percent === "" ? "—" : `${row.percent}%`}</td>
                    <td>{row.profit === "" ? "—" : fmtMoney(Number(row.profit), cur)}</td>
                    <td className="print-small">{row.note || ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
        <div className="print-detail-notes">
          {notes.length ? notes.map(([k, v]) => (
            <div key={k} className="print-note">
              <b>{k}</b>
              <div className="print-note-text"><NoteText text={String(v).trim()} /></div>
            </div>
          )) : <p className="print-cover-empty">Lệnh này chưa có ghi chú nào.</p>}
          {checked.length ? (
            <div className="print-note">
              <b>Checklist đã tick ({checked.length})</b>
              <div className="print-note-text">{checked.map((c) => `☑ ${c}`).join("   ")}</div>
            </div>
          ) : null}
          <div className="print-handwrite"><span>Ghi tay</span></div>
        </div>
      </div>
    </section>
  );
}

function rCell(v, n) {
  return n ? fmtR(v) : "—";
}

// Ma trận Tài khoản × Nhóm tài sản của kỳ in (thay bảng "Từng tài khoản"): tài khoản đặt theo khung
// mà mỗi khung đánh cả FX lẫn hàng hóa, nên một dòng tổng của tài khoản giấu mất "FX thắng, vàng thua".
// Tiền quy USD để cộng được giữa các tài khoản; R cộng thẳng.
function PrintAssetMatrix({ trades, resources, from, to }) {
  const accounts = (resources && resources.accounts) || [];
  const data = useMemo(() => {
    const closed = closedOfUSD((trades || []).filter((t) => t && t.exitDate && t.exitDate >= from && t.exitDate <= to), resources)
      .map((x) => ({ ...x, g: assetGroupOf(x.t, resources) }));
    const order = accounts.map((a) => a.name);
    const present = [...new Set(closed.map((x) => x.t.account || "—"))];
    const rows = [...order.filter((n) => present.includes(n)), ...present.filter((n) => !order.includes(n))];
    const groups = ASSET_GROUPS.filter((g) => closed.some((x) => x.g === g.key));
    const cell = (row, g) => accountRTotals(closed.filter((x) => (!row || (x.t.account || "—") === row) && (!g || x.g === g)));
    return { rows, groups, cell, any: closed.length > 0 };
  }, [trades, resources, accounts, from, to]);
  if (!data.any) return <p className="print-cover-empty">Không có lệnh nào đóng trong kỳ này.</p>;
  const tone = (c) => (!c.rCount ? "" : c.rNet > 0 ? "is-up" : c.rNet < 0 ? "is-down" : "");
  const box = (c, total) => (!c.count ? <span className="print-dim">·</span> : (
    <>
      <b className={`pmx-r ${tone(c)}`}>{rCell(c.rNet, c.rCount)}</b>
      <span className="pmx-line">{c.count} lệnh · {c.wins}T/{c.losses}L{c.be ? `/${c.be}H` : ""}{c.winRate === null ? "" : ` · ${Math.round(c.winRate)}%`}</span>
      <span className="pmx-line">{c.profit >= 0 ? "+" : ""}{fmtMoney(Math.round(c.profit * 100) / 100, "USD")}</span>
      {total && c.rCount ? <span className="pmx-line print-dim">R thắng {fmtR(c.rWin)} · lỗ {fmtR(c.rLoss)}</span> : null}
    </>
  ));
  return (
    <table className="print-table pmx">
      <thead>
        <tr>
          <th>Tài khoản</th>
          {data.groups.map((g) => <th key={g.key}><i className="pmx-dot" style={{ background: g.color }} />{g.label}</th>)}
          <th className="pmx-total">Tổng</th>
        </tr>
      </thead>
      <tbody>
        {data.rows.map((row) => (
          <tr key={row}>
            <td><b>{row}</b></td>
            {data.groups.map((g) => { const c = data.cell(row, g.key); return <td key={g.key} className={`pmx-cell ${c.count ? tone(c) : ""}`}>{box(c)}</td>; })}
            <td className="pmx-cell pmx-total">{box(data.cell(row, ""), true)}</td>
          </tr>
        ))}
        {data.rows.length > 1 ? (
          <tr className="pmx-foot">
            <td><b>Tổng</b></td>
            {data.groups.map((g) => <td key={g.key} className="pmx-cell pmx-total">{box(data.cell("", g.key), true)}</td>)}
            <td className="pmx-cell pmx-total">{box(data.cell("", ""), true)}</td>
          </tr>
        ) : null}
      </tbody>
    </table>
  );
}

// Trang đầu Sổ lỗi: mắc bao nhiêu lệnh, mất bao nhiêu R vì chúng, và lỗi nào lặp lại nhiều nhất.
function ErrorSummary({ list, errors }) {
  const freq = errorFrequency(list, errors);
  let rSum = 0; let rN = 0; let losses = 0;
  list.forEach((t) => {
    const r = computeResult(t);
    if (r.rr !== null && Number.isFinite(r.rr)) { rSum += r.rr; rN += 1; }
    if (r.outcome === "loss") losses += 1;
  });
  return (
    <>
      <div className="print-cover-kpis">
        <div><span>Lệnh có lỗi</span><b>{list.length}</b></div>
        <div><span>Trong đó thua</span><b>{losses}</b></div>
        <div><span>R của các lệnh lỗi</span><b>{rN ? fmtR(rSum) : "—"}</b></div>
        <div><span>Lỗi thực thi</span><b>{freq.execution}</b></div>
        <div><span>Loại lỗi setup</span><b>{freq.rows.length}</b></div>
      </div>
      {freq.rows.length ? (
        <>
          <h3 className="print-cover-h">Lỗi setup lặp lại</h3>
          <table className="print-table">
            <thead><tr><th>Lỗi</th><th>Số lệnh</th></tr></thead>
            <tbody>{freq.rows.map((r) => <tr key={r.name}><td>{r.name}</td><td><b>{r.n}</b></td></tr>)}</tbody>
          </table>
        </>
      ) : null}
    </>
  );
}

// Trang tổng kết đầu tập: kỳ từ ngày nào đến ngày nào, từng tài khoản ra sao, vốn tuần sau,
// tuần đó đã nghĩ gì (Log hành trình), rồi mục lục các lệnh — số thứ tự khớp "Lệnh n/N" ở
// từng tờ để lật tìm nhanh. Không cố nhét vừa một tờ: dài thì tự sang tờ thứ hai.
// book: "closed" (tổng kết kỳ) | "review" (Sổ nhìn lại) | "errors" (Sổ lỗi). Hai sổ chỉ cần mục lục
// (và bảng lỗi lặp lại cho Sổ lỗi), không cần bảng tài khoản/vốn/log.
// "Hàng hóa" → "_Hang-hoa" cho tên file PDF.
const assetFileTag = (label) => (label ? `_${label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "")}` : "");

// Trang đầu Sổ home-run: các lệnh này đóng góp bao nhiêu R, và chúng hay rơi vào setup / khung / mã nào
function HomeRunSummary({ list }) {
  const rs = list.map((t) => computeResult(t).rr).filter((v) => v !== null && Number.isFinite(v));
  const sum = rs.reduce((a, b) => a + b, 0);
  const top = (key) => {
    const m = new Map();
    list.forEach((t) => { const k = t[key] || "—"; m.set(k, (m.get(k) || 0) + 1); });
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${k} (${n})`).join(" · ");
  };
  return (
    <>
      <div className="print-cover-kpis">
        <div><span>Lệnh home-run</span><b>{list.length}</b></div>
        <div><span>Tổng R</span><b>{rs.length ? fmtR(sum) : "—"}</b></div>
        <div><span>R trung bình</span><b>{rs.length ? fmtR(sum / rs.length) : "—"}</b></div>
        <div><span>R lớn nhất</span><b>{rs.length ? fmtR(Math.max(...rs)) : "—"}</b></div>
      </div>
      <p className="print-small"><b>Setup:</b> {top("setup")}</p>
      <p className="print-small"><b>Khung:</b> {top("timeframe")} · <b>Mã:</b> {top("symbol")}</p>
    </>
  );
}

function Cover({ title, from, to, list, trades, resources, journeyLog, book, allMarked, errors }) {
  const review = book !== "closed";
  const rep = useMemo(() => periodAccountReport(trades, resources, from, to), [trades, resources, from, to]);
  const jl = useMemo(() => normalizeJourneyLog(journeyLog), [journeyLog]);
  const logs = useMemo(() => entriesInRange(jl.entries, from, to)
    .sort((a, b) => String(a.date).localeCompare(String(b.date))), [jl, from, to]);
  const tagName = (id) => (jl.tags.find((t) => t.id === id) || {}).name || "";
  const t = rep.total;

  return (
    <section className="print-cover">
      <header className="print-cover-head">
        <div className="print-cover-title">{title}</div>
        <div className="print-cover-range">
          {review && allMarked
            ? `${book === "errors" ? "Tất cả lệnh có lỗi" : book === "homerun" ? "Tất cả lệnh home-run 🚀" : "Tất cả lệnh đã đánh dấu 📌"} · ${list.length} lệnh`
            : `${weekdayVN(from)} ${fmtDateVN(from)} → ${weekdayVN(to)} ${fmtDateVN(to)}`}
        </div>
      </header>

      {!review ? (
        <>
          <div className="print-cover-kpis">
            <div><span>Lệnh đóng</span><b>{t.count}</b></div>
            <div><span>Thắng / Thua / Hoà</span><b>{t.wins} / {t.losses} / {t.be}</b></div>
            <div><span>Tỷ lệ thắng</span><b>{t.winRate === null ? "—" : `${Math.round(t.winRate)}%`}</b></div>
            <div><span>R ròng</span><b>{rCell(t.rNet, t.rCount)}</b></div>
            <div><span>R thắng · R lỗ</span><b>{rCell(t.rWin, t.rCount)} · {rCell(t.rLoss, t.rCount)}</b></div>
          </div>

          <h3 className="print-cover-h">Từng tài khoản × nhóm tài sản <span className="print-dim">(R ròng · số lệnh, thắng/thua, tỷ lệ thắng · lãi lỗ quy USD)</span></h3>
          <PrintAssetMatrix trades={trades} resources={resources} from={from} to={to} />


          {logs.length ? (
            <>
              <h3 className="print-cover-h">Log hành trình trong kỳ ({logs.length})</h3>
              <div className="print-logs">
                {logs.map((e) => {
                  const mood = moodMeta(e.mood);
                  const tags = (e.tags || []).map(tagName).filter(Boolean);
                  return (
                    <div key={e.id} className="print-log">
                      <div className="print-log-head">
                        <b>{logRangeLabel(e)}</b>
                        {mood ? <span>{mood.icon} {mood.label}</span> : null}
                        {tags.length ? <span className="print-dim">{tags.join(" · ")}</span> : null}
                      </div>
                      {e.text ? <p><NoteText text={e.text} /></p> : null}
                      {e.cause ? <p><b>Nguyên nhân:</b> <NoteText text={e.cause} /></p> : null}
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </>
      ) : null}

      {book === "errors" ? <ErrorSummary list={list} errors={errors} /> : null}
      {book === "homerun" ? <HomeRunSummary list={list} /> : null}

      <h3 className="print-cover-h">{book === "review" ? "Các lệnh cần nhìn lại" : book === "errors" ? "Các lệnh có lỗi" : book === "homerun" ? "Các lệnh home-run" : "Các lệnh trong tập này"}</h3>
      {list.length ? (
        <table className="print-table">
          <thead>
            <tr><th>#</th><th>Mã</th><th>Tài khoản</th><th>Vào</th><th>Đóng</th><th>Setup</th><th>Khung</th><th>RR</th><th>{book === "review" ? "Vì sao cần nhìn lại" : book === "errors" ? "Lỗi" : book === "homerun" ? "Vì sao chạy mạnh" : ""}</th></tr>
          </thead>
          <tbody>
            {list.map((x, i) => (
              <tr key={x.id}>
                <td>{i + 1}</td>
                <td><b>{x.symbol}</b> {x.direction === "sell" ? "SELL" : "BUY"}</td>
                <td>{x.account || "—"}</td>
                <td>{fmtDateVN(x.entryDate).slice(0, 5)}</td>
                <td>{x.exitDate ? fmtDateVN(x.exitDate).slice(0, 5) : "mở"}</td>
                <td>{x.setup || "—"}</td>
                <td>{x.timeframe || "—"}</td>
                <td><b>{fmtR(computeResult(x).rr)}</b></td>
                <td className="print-small">
                  {book === "review" ? x.reviewReason || ""
                    : book === "errors" ? [...setupErrorNames(x, errors), x.hasMistake ? `thực thi${x.mistakeNote ? `: ${String(x.mistakeNote).trim().slice(0, 80)}` : ""}` : ""].filter(Boolean).join(" · ")
                    : book === "homerun" ? x.homeRunNote || ""
                    : [x.needsReview ? "📌" : "", hasAnyError(x) ? "⚠" : "", x.homeRun ? "🚀" : ""].join(" ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="print-cover-empty">Không có lệnh nào.</p>}
    </section>
  );
}

// Trang xem trước bản in, phủ toàn màn hình. Bấm In là gọi hộp thoại in của trình duyệt —
// chọn máy Canon ở đó; khổ A4 ngang và lề đã đặt sẵn bằng @page.
export function PrintTrades({ trades, assetLabel, resources, ledger, journeyLog, setupErrors, skills, mode, from, to, label, onClose }) {
  const [book, setBook] = useState("closed");
  // Trang đường cong vốn chỉ có nghĩa với tổng kết theo kỳ, không với Sổ nhìn lại / Sổ lỗi.
  const [withEquity, setWithEquity] = useState(true);
  const [allMarked, setAllMarked] = useState(false);
  const [withCover, setWithCover] = useState(true);
  const [withDetail, setWithDetail] = useState(true);
  const [withMistakeShots, setWithMistakeShots] = useState(true);
  const all = useMemo(() => {
    if (book === "review") return reviewTradesToPrint(trades, from, to, allMarked);
    if (book === "errors") return errorTradesToPrint(trades, from, to, allMarked);
    if (book === "homerun") return homeRunTradesToPrint(trades, from, to, allMarked);
    return tradesToPrint(trades, from, to);
  }, [book, trades, from, to, allMarked]);
  const [skip, setSkip] = useState(() => new Set());
  const [images, setImages] = useState({});
  const [exporting, setExporting] = useState(null);
  const [exported, setExported] = useState("");
  const pagesRef = useRef(null);
  const list = all.filter((t) => !skip.has(t.id));
  const onImage = (key, state) => setImages((prev) => (prev[key] === state ? prev : { ...prev, [key]: state }));

  useEffect(() => {
    document.body.classList.add("printing-trades");
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { document.body.classList.remove("printing-trades"); window.removeEventListener("keydown", onKey); };
  }, [onClose]);

  // Sổ lỗi in thêm mỗi ảnh lỗi (mục 8) một tờ — đó thường là chỗ thấy lỗi rõ nhất.
  const mistakeShots = (t) => (book === "errors" && withMistakeShots ? mistakeImages(t).map((_, n) => n) : []);
  const keys = list.flatMap((t) => [`${t.id}-entry`, `${t.id}-exit`, ...mistakeShots(t).map((n) => `${t.id}-mistake-${n}`)]);
  const loading = keys.filter((k) => images[k] === "loading").length;
  const bad = list.filter((t) => ["missing", "failed"].includes(images[`${t.id}-entry`]) || ["missing", "failed"].includes(images[`${t.id}-exit`]));
  const toggle = (id) => setSkip((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const noun = mode === "month" ? "THÁNG" : "TUẦN";
  // Đang lọc một nhóm tài sản thì bản in phải ghi rõ, để sau này xem lại không tưởng là số cả tài khoản.
  const only = assetLabel ? ` · CHỈ ${assetLabel.toUpperCase()}` : "";
  const title = (book === "review" ? "SỔ NHÌN LẠI" : book === "errors" ? "SỔ LỖI" : book === "homerun" ? "SỔ HOME-RUN" : `TỔNG KẾT ${noun}`) + only;
  const equityOn = book === "closed" && withEquity;
  const pages = list.reduce((n, t) => n + 2 + (withDetail ? 1 : 0) + mistakeShots(t).length, 0) + (withCover ? 1 : 0) + (equityOn ? 1 : 0);
  const filePrefix = book === "review" ? "So-nhin-lai" : book === "errors" ? "So-loi" : book === "homerun" ? "So-home-run" : mode === "month" ? "Tong-ket-thang" : "Tong-ket-tuan";
  const fileName = `${filePrefix}_${book !== "closed" && allMarked ? "tat-ca" : `${from}_${to}`}${assetFileTag(assetLabel)}.pdf`;
  const download = async () => {
    const nodes = pagesRef.current ? [...pagesRef.current.querySelectorAll(".print-cover, .print-sheet")] : [];
    if (!nodes.length) return;
    setExported("");
    try {
      const res = await exportPdf(nodes, fileName, (done, total) => setExporting({ done, total }));
      setExported(`Đã tải ${fileName} · ${res.pages} trang · ${(res.size / 1048576).toFixed(1)} MB`);
    } catch (err) {
      setExported(`Không tạo được PDF: ${(err && err.message) || err}. Dùng nút In → chọn "Lưu dưới dạng PDF" thay thế.`);
    } finally {
      setExporting(null);
    }
  };

  return createPortal(
    <div className="print-root">
      <div className="print-toolbar">
        <div className="print-toolbar-row">
          <div className="seg" style={{ maxWidth: 600 }}>
            <button type="button" className={`seg-btn ${book === "closed" ? "seg-active" : ""}`} onClick={() => setBook("closed")}>Lệnh đóng · {label}</button>
            <button type="button" className={`seg-btn ${book === "review" ? "seg-active" : ""}`} onClick={() => setBook("review")}>📌 Sổ nhìn lại</button>
            <button type="button" className={`seg-btn ${book === "errors" ? "seg-active" : ""}`} onClick={() => setBook("errors")}>⚠ Sổ lỗi</button>
            <button type="button" className={`seg-btn ${book === "homerun" ? "seg-active" : ""}`} onClick={() => setBook("homerun")}>🚀 Sổ home-run</button>
          </div>
          {book !== "closed" ? (
            <label className="print-opt"><input type="checkbox" checked={allMarked} onChange={(e) => setAllMarked(e.target.checked)} /> {book === "errors" ? "Mọi lệnh có lỗi" : book === "homerun" ? "Mọi lệnh home-run" : "Mọi lệnh đã đánh dấu"} (không chỉ {label})</label>
          ) : null}
          {book === "errors" ? (
            <label className="print-opt"><input type="checkbox" checked={withMistakeShots} onChange={(e) => setWithMistakeShots(e.target.checked)} /> Kèm ảnh lỗi</label>
          ) : null}
          {book === "closed" ? (
            <label className="print-opt" title="Trang đầu: R cộng dồn theo ngày, đường cong vốn từng tài khoản, diễn biến từng ngày">
              <input type="checkbox" checked={withEquity} onChange={(e) => setWithEquity(e.target.checked)} /> Kèm trang đường cong vốn
            </label>
          ) : null}
          <label className="print-opt"><input type="checkbox" checked={withCover} onChange={(e) => setWithCover(e.target.checked)} /> Kèm trang tổng kết</label>
          <label className="print-opt" title="Mỗi lệnh thêm một tờ ghi đủ số liệu và ghi chú, đứng trước hai tờ ảnh">
            <input type="checkbox" checked={withDetail} onChange={(e) => setWithDetail(e.target.checked)} /> Kèm trang chi tiết mỗi lệnh
          </label>
          <span className="field-hint" style={{ margin: 0 }}>{list.length} lệnh · khoảng {pages} tờ A4 ngang</span>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" disabled={!list.length || loading > 0 || !!exporting} onClick={download}
            title="Tải về file PDF (A4 ngang) để lưu lên Google Drive">
            <Download size={14} /> {exporting ? `Đang tạo trang ${exporting.done}/${exporting.total}…` : "Tải PDF"}
          </button>
          <button type="button" className="btn btn-primary" disabled={!list.length || loading > 0 || !!exporting} onClick={() => window.print()}>
            <Printer size={14} /> {loading ? `Đang tải ảnh (${loading})…` : "In"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}><X size={14} /> Đóng</button>
        </div>
        {all.length ? (
          <div className="print-picks">
            {all.map((t) => (
              <label key={t.id} className={`print-pick ${skip.has(t.id) ? "is-off" : ""}`}>
                <input type="checkbox" checked={!skip.has(t.id)} onChange={() => toggle(t.id)} />
                {t.symbol} · {fmtDateVN(t.exitDate || t.entryDate).slice(0, 5)} · {fmtR(computeResult(t).rr)}
              </label>
            ))}
          </div>
        ) : null}
        {bad.length ? (
          <p className="print-warn">
            <AlertTriangle size={13} /> {bad.length} lệnh thiếu ảnh ({bad.map((t) => t.symbol).join(", ")}) — tờ đó vẫn in phần thông tin.
            Link TradingView (tradingview.com/x/…) và link ảnh trực tiếp thì in được; link loại khác thì không.
          </p>
        ) : null}
        {exported ? <p className="field-hint" style={{ margin: "6px 0 0", color: exported.startsWith("Đã") ? "var(--win)" : "var(--loss)" }}>{exported}</p> : null}
        <p className="field-hint" style={{ margin: "6px 0 0" }}>
          "Tải PDF" lưu file vào thư mục Tải về — kéo thả lên Google Drive là xong. Trong hộp thoại in: chọn máy Canon, khổ A4, hướng <b>Ngang</b>, bỏ tick "Đầu trang và chân trang" để tờ sạch.
        </p>
      </div>
      <div className="print-pages" ref={pagesRef}>
        {equityOn ? (
          <EquityPage title={`ĐƯỜNG CONG VỐN ${noun}${only}`} from={from} to={to} monthly={mode === "month"} trades={trades} resources={resources} ledger={ledger} />
        ) : null}
        {withCover ? (
          <Cover title={title} from={from} to={to} list={list} trades={trades} resources={resources}
            journeyLog={journeyLog} book={book} allMarked={allMarked} errors={setupErrors} />
        ) : null}
        {list.length ? list.map((t, i) => (
          <Fragment key={t.id}>
            {withDetail ? <DetailSheet trade={t} index={i} total={list.length} resources={resources} book={book} errors={setupErrors} skills={skills} /> : null}
            <Sheet trade={t} kind="entry" index={i} total={list.length} resources={resources} onImage={onImage} book={book} errors={setupErrors} />
            <Sheet trade={t} kind="exit" index={i} total={list.length} resources={resources} onImage={onImage} book={book} errors={setupErrors} />
            {mistakeShots(t).map((n) => (
              <Sheet key={`m${n}`} trade={t} kind="mistake" shot={n} index={i} total={list.length} resources={resources} onImage={onImage} book={book} errors={setupErrors} />
            ))}
          </Fragment>
        )) : (
          <p className="empty-note" style={{ padding: 24 }}>
            {book === "review" ? `Không có lệnh nào đánh dấu 📌 ${allMarked ? "" : `trong ${label}`}.`
              : book === "errors" ? `Không có lệnh nào có lỗi ${allMarked ? "" : `trong ${label}`}.`
              : book === "homerun" ? `Không có lệnh home-run 🚀 nào ${allMarked ? "" : `trong ${label}`} — tick ở mục Đóng lệnh của lệnh.`
              : `Không có lệnh nào đóng trong ${label}.`}
          </p>
        )}
      </div>
    </div>,
    document.body
  );
}
