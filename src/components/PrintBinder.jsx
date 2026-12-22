import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, Download, ImageOff, Printer, X } from "lucide-react";
import { computeResult, fmtHold, fmtMoney, fmtR, holdHours, tradeCurrency, todayStr } from "../lib/helpers.js";
import { GRADE_OPTIONS } from "../lib/constants.js";
import { fmtDateVN, printableImage, weekdayVN } from "../lib/printTrades.js";
import { BINDER_IDS, NOTE_FIELDS, binderInfo, unitKey } from "../lib/binder.js";
import { parseTradeCode } from "../lib/tradeCode.js";
import { exportPdf } from "../lib/exportPdf.js";

// Khổ in A4 DỌC, lề 0: tờ tự chừa lề (trái 20 mm để đục lỗ). Lề 0 thì trình duyệt cũng không in thêm dòng
// ngày giờ / địa chỉ web ở đầu và chân trang. Đặt bằng thẻ <style> lúc trang in đang mở vì các trang in khác
// của app dùng A4 ngang (styles.css) — đóng lại là trả về như cũ.
const PAGE_SHEET = "@media print { @page { size: A4 portrait; margin: 0; } }";
const PAGE_INDEX = "@media print { @page { size: A4 portrait; margin: 9mm 9mm 9mm 20mm; } }";
function usePrintPage(css, onClose) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const el = document.createElement("style");
    el.textContent = css;
    document.head.appendChild(el);
    document.body.classList.add("printing-trades");
    const onKey = (e) => { if (e.key === "Escape") close.current(); };
    window.addEventListener("keydown", onKey);
    return () => { el.remove(); document.body.classList.remove("printing-trades"); window.removeEventListener("keydown", onKey); };
  }, [css]);
}

// Ảnh chart TradingView rộng ~5000 px: 30 tờ × 2 ảnh để nguyên tốn cỡ 3 GB bộ nhớ, trình duyệt đứng lúc in.
// Thu về 2200 px (hơn 300 điểm/inch trên giấy) rồi mới đặt vào tờ. Không đọc được thì dùng thẳng ảnh gốc.
const MAX_PX = 2200;
async function slimImage(src) {
  const res = await fetch(src);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob());
  if (bmp.width <= MAX_PX) { bmp.close(); return src; }
  const canvas = document.createElement("canvas");
  canvas.width = MAX_PX;
  canvas.height = Math.round((bmp.height * MAX_PX) / bmp.width);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.92));
  return blob ? URL.createObjectURL(blob) : src;
}
function useSlimImages(urls) {
  const [ready, setReady] = useState({});
  const key = urls.join("\n");
  useEffect(() => {
    let live = true;
    const made = [];
    const queue = [...new Set(urls)];
    const work = async () => {
      while (live && queue.length) {
        const src = queue.shift();
        let out = src;
        try { out = await slimImage(src); } catch { /* để thẻ <img> tự thử với ảnh gốc */ }
        if (out !== src) made.push(out);
        if (!live) { if (out !== src) URL.revokeObjectURL(out); return; }
        setReady((prev) => ({ ...prev, [src]: out }));
      }
    };
    for (let i = 0; i < 4; i += 1) work();
    return () => { live = false; made.forEach((u) => URL.revokeObjectURL(u)); setReady({}); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return ready;
}

const starText = (n) => {
  const v = Math.max(0, Math.min(5, Math.round(Number(n) || 0)));
  return v ? `${"★".repeat(v)}${"☆".repeat(5 - v)}` : "—";
};
const filled = (v) => String(v === null || v === undefined ? "" : v).trim();
const dayTime = (d, time) => (d ? `${weekdayVN(d)} ${fmtDateVN(d)}${time ? ` ${time}` : ""}` : "—");

// Câu hỏi in sẵn cạnh chỗ ghi tay — mỗi bìa một câu, để lúc lật lại biết cần soi cái gì.
const PROMPT = {
  A: "Xem lại rút ra gì?",
  B: "Dấu hiệu nào thấy được TRƯỚC khi vào lệnh?",
  C: "Khác gì lệnh Home-run cùng setup?",
  D: "Lần sau làm gì để không lặp lại?",
};

function ChartBox({ title, right, src, link, img, onState }) {
  const [state, setState] = useState(src ? "loading" : "missing");
  const [ratio, setRatio] = useState(2.07); // rộng / cao của ảnh chart; lấy theo ảnh thật để khung không thừa khoảng trắng
  useEffect(() => { onState(state); }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
  const loaded = (e) => { const { naturalWidth: w, naturalHeight: h } = e.currentTarget; if (w && h) setRatio(w / h); setState("ok"); };
  return (
    <div className="bd-chart">
      <div className="bd-chart-head"><b>{title}</b><span>{right}</span></div>
      <div className="bd-chart-img" style={{ aspectRatio: String(Math.max(1.75, ratio)) }}>
        {!src || state === "failed" ? (
          <div className="print-noimg">
            <ImageOff size={24} />
            <p>{state === "failed" ? "Không tải được ảnh" : link ? "Link này không phải ảnh" : "Chưa có ảnh"}</p>
            {link ? <p className="print-link">{link}</p> : null}
          </div>
        ) : img ? <img src={img} alt="" onLoad={loaded} onError={() => setState("failed")} /> : <div className="bd-chart-wait">Đang tải ảnh…</div>}
      </div>
    </div>
  );
}

// Một lệnh = một tờ A4 dọc in một mặt. Mã lệnh nằm góc trên bên phải (mép ngoài) để lật tìm nhanh; tai màu ở
// mép phải nằm cao thấp theo tài khoản, nhìn cạnh xấp giấy là thấy chỗ bắt đầu từng tài khoản.
export function BinderSheet({ unit, cfg, resources, slot = 0, images = {}, onImage = () => {} }) {
  const { t, b, why } = unit;
  const info = binderInfo(b, cfg);
  const r = computeResult(t);
  const cur = tradeCurrency(t, resources);
  const sell = t.direction === "sell";
  const hold = holdHours(t);
  const grade = GRADE_OPTIONS.find((g) => g.id === t.tradeGrade);
  const prefix = (parseTradeCode(t.code) || {}).prefix || "";
  const entrySrc = printableImage(t.entryImage, t.entryLink);
  const exitSrc = printableImage(t.exitImage, t.exitLink);
  // "Đúng setup" / "Đúng Setup - Nhưng không Đẹp" là ô chọn sẵn, nằm ở hàng thông tin; chỉ khi gõ dài mới thành ghi chú.
  const setupMark = filled(t.setupNote).length <= 40 ? filled(t.setupNote) : "";
  const notes = NOTE_FIELDS.map(([f, label]) => [label, f === "setupNote" && setupMark ? "" : filled(t[f])]).filter(([, v]) => v);
  // Ghi chú quá dài thì cắt ở cuối khung để lệnh nào cũng gọn đúng một tờ — báo ngay trên giấy là còn chữ trên web.
  const notesRef = useRef(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => { const el = notesRef.current; if (el) setCut(el.scrollHeight > el.clientHeight + 2); }, [t]);
  const outcome = r.outcome === "win" ? "Thắng" : r.outcome === "loss" ? "Thua" : "Hoà";
  const facts = [
    ["Rủi ro", [t.riskPercent ? `${t.riskPercent}%` : "", filled(t.riskAmount) ? fmtMoney(Number(t.riskAmount), cur) : ""].filter(Boolean).join(" · ")],
    ["Giữ lệnh", hold > 0 ? fmtHold(hold) : ""],
    ["Phiên", t.session],
    ["Điểm cấu trúc", filled(t.structureScore)],
    ["Setup", setupMark],
    ["Tâm lý", t.psychology],
    ["Vào · Giữ · Thoát", [t.entrySkill, t.inTradeSkill, t.exitSkill].filter(Boolean).join(" · ")],
    ["Đánh giá", grade ? grade.label : ""],
  ].filter(([, v]) => filled(v));
  return (
    <section className="bd-sheet" style={{ "--bd": info.color }} data-code={t.code || ""} data-binder={b}>
      <i className="bd-punch" aria-hidden="true" />
      <span className="bd-tab" style={{ top: `${26 + (slot % 8) * 31}mm` }}>{prefix || "?"}</span>
      <header className="bd-head">
        <div className="bd-head-left">
          <div className="bd-title">
            <span className="bd-symbol">{t.symbol || "—"}</span>
            <span className={`print-dir ${sell ? "is-sell" : ""}`}>{sell ? "SELL" : "BUY"}</span>
            <span className="bd-rr">{fmtR(r.rr)}</span>
            <span className="bd-outcome">{outcome}{r.profit === null ? "" : ` · ${fmtMoney(r.profit, cur)}`}</span>
          </div>
          <div className="bd-sub">{[t.setup, t.timeframe, t.account].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="bd-head-right">
          <span className="bd-code">{t.code || "chưa có mã"}</span>
          <span className="bd-binder">BÌA {b} · {info.name.toUpperCase()}</span>
        </div>
      </header>
      {why.length ? <p className="bd-why"><b>Vì sao ở bìa này:</b> {why.join(" · ")}</p> : null}
      <div className="bd-stars">
        <span>Kiến thức <b>{starText(t.ratingKnowledge)}</b></span>
        <span>Kỹ năng <b>{starText(t.ratingSkill)}</b></span>
        <span>Quản trị vốn <b>{starText(t.ratingRisk)}</b></span>
        <span>Tâm lý <b>{starText(t.ratingPsychology)}</b></span>
      </div>
      <ChartBox title="VÀO LỆNH" right={dayTime(t.entryDate, t.entryTime)} src={entrySrc} link={t.entryLink}
        img={images[entrySrc]} onState={(s) => onImage(`${t.id}-entry`, s)} />
      <ChartBox title="THOÁT LỆNH" right={dayTime(t.exitDate, t.exitTime)} src={exitSrc} link={t.exitLink}
        img={images[exitSrc]} onState={(s) => onImage(`${t.id}-exit`, s)} />
      <div className="bd-facts">{facts.map(([k, v]) => <span key={k}>{k}: <b>{v}</b></span>)}</div>
      {notes.length ? <div className="bd-notes" ref={notesRef}>{notes.map(([k, v]) => <p key={k}><b>{k}:</b> {v}</p>)}</div> : null}
      {cut ? <p className="bd-cut">… ghi chú còn dài, xem tiếp trên web ở lệnh {t.code}</p> : null}
      <div className="bd-hand"><span>Xem lại ngày ____ / ____. {PROMPT[b]}</span>{Array.from({ length: 12 }, (_, i) => <i key={i} />)}</div>
    </section>
  );
}

const binderCount = (rows) => BINDER_IDS.map((b) => [b, rows.filter((u) => u.b === b).length]).filter(([, n]) => n);

// Trang xem trước + in + hỏi lại sau khi in. Trình duyệt không cho biết người dùng bấm In hay Huỷ, giấy có kẹt
// không — nên in xong luôn hỏi, và chỉ những tờ được xác nhận mới được ghi nhớ là đã in.
export function PrintBinder({ units, cfg, resources, slotOf, onPrintStart, onConfirm, onClose }) {
  usePrintPage(PAGE_SHEET, onClose);
  const [phase, setPhase] = useState("preview"); // preview | ask | pick
  const [bad, setBad] = useState(() => new Set());
  const [states, setStates] = useState({});
  const [exporting, setExporting] = useState(null);
  const [msg, setMsg] = useState("");
  const pagesRef = useRef(null);
  const urls = useMemo(() => units.flatMap((u) => [printableImage(u.t.entryImage, u.t.entryLink), printableImage(u.t.exitImage, u.t.exitLink)]).filter(Boolean), [units]);
  const images = useSlimImages(urls);
  const onImage = (key, state) => setStates((prev) => (prev[key] === state ? prev : { ...prev, [key]: state }));
  const loading = units.flatMap((u) => [`${u.t.id}-entry`, `${u.t.id}-exit`]).filter((k) => (states[k] || "loading") === "loading").length;
  const broken = units.filter((u) => ["entry", "exit"].some((k) => ["missing", "failed"].includes(states[`${u.t.id}-${k}`])));
  const good = units.filter((u) => !bad.has(unitKey(u)));
  const counts = binderCount(units);

  const print = () => {
    onPrintStart(units);
    window.print();
    setPhase("ask");
  };
  const download = async () => {
    const nodes = pagesRef.current ? [...pagesRef.current.querySelectorAll(".bd-sheet")] : [];
    if (!nodes.length) return;
    setMsg("");
    const name = `Bia-cong_${todayStr()}_${units.length}-to.pdf`;
    try {
      const res = await exportPdf(nodes, name, (done, total) => setExporting({ done, total }), { portrait: true });
      setMsg(`Đã tải ${name} · ${res.pages} trang · ${(res.size / 1048576).toFixed(1)} MB. Tải PDF chưa tính là đã in.`);
    } catch (err) {
      setMsg(`Không tạo được PDF: ${(err && err.message) || err}. Dùng nút In → chọn "Lưu dưới dạng PDF" thay thế.`);
    } finally {
      setExporting(null);
    }
  };
  const toggleBad = (k) => setBad((prev) => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return createPortal(
    <div className="print-root">
      <div className="print-toolbar">
        {phase === "preview" ? (
          <>
            <div className="print-toolbar-row">
              <b className="bd-bar-title">{units.length} tờ A4 dọc</b>
              {counts.map(([b, n]) => {
                const i = binderInfo(b, cfg);
                return <span key={b} className="bd-chip" style={{ "--bd": i.color }}>{b} · {i.name} {n}</span>;
              })}
              <span style={{ flex: 1 }} />
              <button type="button" className="btn" disabled={loading > 0 || !!exporting} onClick={download}>
                <Download size={14} /> {exporting ? `Đang tạo trang ${exporting.done}/${exporting.total}…` : "Tải PDF"}
              </button>
              <button type="button" className="btn btn-primary" disabled={loading > 0 || !!exporting} onClick={print}>
                <Printer size={14} /> {loading ? `Đang tải ảnh (còn ${loading})…` : `In ${units.length} tờ`}
              </button>
              <button type="button" className="btn btn-ghost" onClick={onClose}><X size={14} /> Đóng</button>
            </div>
            {broken.length ? <p className="print-warn"><AlertTriangle size={13} /> {broken.length} tờ thiếu ảnh: {broken.map((u) => u.t.code || u.t.symbol).join(", ")}</p> : null}
            {msg ? <p className="field-hint bd-bar-msg">{msg}</p> : null}
            <p className="field-hint bd-bar-msg">Trong hộp thoại in: khổ A4, in một mặt, tỷ lệ 100% (Mặc định). Hướng giấy và lề đã đặt sẵn. In xong web sẽ hỏi lại rồi mới ghi nhớ.</p>
          </>
        ) : null}
        {phase === "ask" ? (
          <div className="print-toolbar-row bd-ask" role="alert">
            <b className="bd-bar-title">Giấy đã ra đủ {units.length} tờ chưa?</b>
            <button type="button" className="btn btn-primary" onClick={() => onConfirm(units)}><Check size={14} /> Đủ cả {units.length} tờ</button>
            <button type="button" className="btn" onClick={() => setPhase("pick")}>Có tờ hỏng / thiếu</button>
            <button type="button" className="btn btn-ghost" onClick={() => onConfirm([])}>Chưa in tờ nào</button>
            <button type="button" className="btn btn-ghost" onClick={print}><Printer size={14} /> Mở lại hộp thoại in</button>
          </div>
        ) : null}
        {phase === "pick" ? (
          <>
            <div className="print-toolbar-row bd-ask">
              <b className="bd-bar-title">Bấm vào các tờ bị hỏng hoặc thiếu</b>
              <span style={{ flex: 1 }} />
              <button type="button" className="btn btn-primary" disabled={!bad.size} onClick={() => onConfirm(good)}>
                <Check size={14} /> Ghi nhớ {good.length} tờ, {bad.size} tờ về lại hàng chờ
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setPhase("ask")}>Quay lại</button>
            </div>
            <div className="print-picks bd-picks">
              {units.map((u) => {
                const k = unitKey(u);
                return (
                  <button type="button" key={k} className={`bd-pick ${bad.has(k) ? "is-bad" : ""}`} aria-pressed={bad.has(k)} onClick={() => toggleBad(k)}
                    style={{ "--bd": binderInfo(u.b, cfg).color }}>
                    <i>{u.b}</i> {u.t.code || u.t.symbol}{bad.has(k) ? " · hỏng" : ""}
                  </button>
                );
              })}
            </div>
          </>
        ) : null}
      </div>
      <div className="print-pages bd-pages" ref={pagesRef}>
        {units.map((u) => (
          <BinderSheet key={unitKey(u)} unit={u} cfg={cfg} resources={resources} slot={slotOf(u.t)} images={images} onImage={onImage} />
        ))}
      </div>
    </div>,
    document.body
  );
}

// Mục lục để kẹp đầu bìa A: mỗi mã lệnh nằm ở bìa nào, tờ nào chưa in. Cầm tờ này soát giấy là biết thiếu tờ nào.
export function PrintIndex({ report, cfg, onClose }) {
  usePrintPage(PAGE_INDEX, onClose);
  return createPortal(
    <div className="print-root">
      <div className="print-toolbar">
        <div className="print-toolbar-row">
          <b className="bd-bar-title">Mục lục bìa còng</b>
          <span className="field-hint" style={{ margin: 0 }}>Kẹp đầu bìa A. Cầm tờ này soát từng mã với giấy trong bìa.</span>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-primary" onClick={() => window.print()}><Printer size={14} /> In</button>
          <button type="button" className="btn btn-ghost" onClick={onClose}><X size={14} /> Đóng</button>
        </div>
      </div>
      <div className="print-pages bd-pages">
        <section className="bd-index">
          <header className="print-cover-head">
            <div className="print-cover-title">MỤC LỤC BÌA CÒNG</div>
            <div className="print-cover-range">{fmtDateVN(todayStr())}</div>
          </header>
          <p className="bd-index-legend">
            {report.binders.map((b) => <span key={b.id} style={{ "--bd": b.color }}><i>{b.id}</i> {b.name} ({b.printed} tờ)</span>)}
            <span><i className="is-none">○</i> chưa in</span><span><i className="is-none">–</i> không in</span><span><i className="is-none">×</i> số bỏ trống</span><span><i className="is-none">để trắng</i> đang mở</span>
          </p>
          {report.groups.map((g) => (
            <div key={g.key} className="bd-index-group">
              <h3>{g.key} <span>{g.accounts.join(" + ")} · {g.printed} / {g.closed} lệnh đã in{g.open ? ` · ${g.open} đang mở` : ""}</span></h3>
              <div className="bd-index-grid">
                {gridCells(g).map((c) => {
                  const on = c.units.filter((u) => u.log);
                  return (
                    <span key={c.key} style={on.length ? { "--bd": binderInfo(on[on.length - 1].from || on[on.length - 1].b, cfg).color } : undefined}>
                      {c.label} {on.length ? on.map((u) => <i key={u.b}>{u.from || u.b}</i>) : <i className="is-none">{c.status === "gap" ? "×" : c.status === "skip" ? "–" : c.status === "open" ? "" : "○"}</i>}
                    </span>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      </div>
    </div>,
    document.body
  );
}

// Trải một nhóm mã (H4-26) thành dãy ô 001…N, kể cả số không có lệnh nào — chỗ trống phải thấy được.
export function gridCells(group) {
  const out = [];
  for (let n = 1; n <= group.max; n += 1) {
    const list = group.by.get(n);
    const no = String(n).padStart(3, "0");
    if (!list) { out.push({ key: `${group.key}-${no}`, label: no, status: "gap", binder: "", t: null, units: [] }); continue; }
    [...list].sort((a, b) => a.sub - b.sub).forEach((c) => out.push({ key: c.t.id, label: c.sub ? `${no}.${c.sub}` : no, status: c.status, binder: c.binder, t: c.t, units: c.units }));
  }
  (group.by.get(1e9) || []).forEach((c) => out.push({ key: c.t.id, label: c.t.symbol || "?", status: c.status, binder: c.binder, t: c.t, units: c.units }));
  return out;
}
