import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { AlertTriangle, Check, Download, ImageOff, Printer, RotateCw, X } from "lucide-react";
import { computeResult, fmtHold, fmtMoney, fmtR, holdHours, mistakeImages, reviewEntries, tradeCurrency, todayStr } from "../lib/helpers.js";
import { fmtDateVN, printableImage, weekdayVN } from "../lib/printTrades.js";
import { NOTE_FIELDS, binderInfo, filing, pageName, pageTotal, samePicture, sheetCount, tally, unitKey } from "../lib/binder.js";
import { TYPE_INFO } from "../lib/tradeTypes.js";
import { entryTypeLabel, fmtSlip, fmtSpreadPct, slipOf, spreadPctOf } from "../lib/spreadLog.js";
import { exportPdf } from "../lib/exportPdf.js";
import { fxDetailText } from "./FxStrength.jsx";
import { stars, tradeSheetData } from "./PrintTrades.jsx";
import { NoteText } from "./ui.jsx";

// Khổ in A4 NGANG, lề 0: tờ tự chừa lề (cạnh dài phía trên 17 mm để đục lỗ). Lề 0 thì trình duyệt cũng không in thêm
// dòng ngày giờ / địa chỉ web. Đặt bằng thẻ <style> lúc trang in đang mở vì các trang in khác của app chừa lề 7 mm
// (styles.css) — đóng lại là trả về như cũ.
const PAGE_SHEET = "@media print { @page { size: A4 landscape; margin: 0; } }";
const PAGE_INDEX = "@media print { @page { size: A4 landscape; margin: 17mm 8mm 7mm; } }";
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

// Ảnh chart TradingView rộng ~5000 px, dạng PNG: để nguyên vài chục tấm thì trình duyệt phải giải nén hết lúc in, tốn
// hàng GB bộ nhớ. Thu về 4000 px dạng JPEG (360 điểm/inch trên giấy, chữ trên chart vẫn sắc) thì trình duyệt chuyển
// thẳng file ảnh sang máy in. Trình duyệt đời cũ không có luồng riêng thì dùng ảnh gốc.
const MAX_PX = 4000;
function useSlimImages(urls, round) {
  const [ready, setReady] = useState({});
  const key = `${round}\n${urls.join("\n")}`;
  useEffect(() => {
    let live = true;
    const made = [];
    const workers = [];
    const queue = [...new Set(urls)];
    const put = (src, out) => { if (live) setReady((prev) => ({ ...prev, [src]: out })); };
    const useOriginals = (...srcs) => [...srcs, ...queue.splice(0)].filter(Boolean).forEach((src) => put(src, src));
    const open = () => {
      const w = new Worker(new URL("../lib/slimImage.worker.js", import.meta.url), { type: "module" });
      let busy = "";
      const next = () => { busy = queue.shift() || ""; if (busy) w.postMessage({ src: busy, width: MAX_PX }); else w.terminate(); };
      w.onmessage = ({ data }) => {
        if (data.blob) { const url = URL.createObjectURL(data.blob); made.push(url); put(data.src, url); } else put(data.src, data.src);
        next();
      };
      w.onerror = () => { w.terminate(); useOriginals(busy); };
      workers.push(w);
      next();
    };
    try { for (let i = Math.min(4, queue.length); i > 0; i -= 1) open(); } catch { useOriginals(); }
    return () => { live = false; workers.forEach((w) => w.terminate()); made.forEach((u) => URL.revokeObjectURL(u)); setReady({}); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return ready;
}

// Chữ to nhất mà vẫn vừa khung: tràn thì xuống một cỡ (0 → max), cỡ nào trông ra sao do CSS .fit-0, .fit-1… quyết định.
function useFit(max, dep) {
  const ref = useRef(null);
  const [level, setLevel] = useState(0);
  useLayoutEffect(() => { setLevel(0); }, [dep]);
  useLayoutEffect(() => { const el = ref.current; if (el && level < max && el.scrollHeight > el.clientHeight + 2) setLevel(level + 1); }, [dep, level, max]);
  return [ref, level];
}

const filled = (v) => String(v === null || v === undefined ? "" : v).trim();
const dayTime = (d, time) => (d ? `${weekdayVN(d)} ${fmtDateVN(d)}${time ? ` ${time}` : ""}` : "—");
const pictureOf = (t, p) => (p === 3 ? printableImage(t.exitImage, t.exitLink) : printableImage(t.entryImage, t.entryLink)) || "";

// Câu hỏi in sẵn cạnh chỗ ghi tay — mỗi bìa một câu, để lúc lật lại biết cần soi cái gì.
const PROMPT = {
  A: "Xem lại rút ra gì?",
  B: "Dấu hiệu nào thấy được TRƯỚC khi vào lệnh?",
  C: "Khác gì lệnh Home-run cùng setup?",
  D: "Lần sau làm gì để không lặp lại?",
};

// Khung chung của cả ba trang. Lỗ đục ở cạnh dài phía trên: cất vào bìa thì xoay ngang bìa, lật lên như lịch để bàn.
// Tai ghi mã lệnh nằm ở cạnh dưới, sát góc phải, chữ xoay dọc: khi bìa dựng đứng trên kệ thì đó chính là góc trên bên
// phải của tờ giấy và chữ nằm ngang, lật mép là tìm ra lệnh. Trang 1 mang màu của bìa, trang 2 và 3 màu trung tính: lật
// mép thấy tai có màu là biết sang lệnh khác.
function Sheet({ t, page, color, title, chip, children }) {
  return (
    <section className={`bd-sheet ${page === 1 ? "is-info" : "is-pic"}`} style={{ "--bd": color }} data-code={t.code || ""} data-page={page}>
      <i className="bd-punch" aria-hidden="true" />
      <header className="bd-head">
        <div className="bd-title">{title}</div>
        <div className="bd-head-right">
          {chip}
          <span className="bd-no">trang {page === 3 && samePicture(t) ? 2 : page}/{pageTotal(t)}</span>
          <span className="bd-code">{t.code || "chưa có mã"}</span>
        </div>
      </header>
      {children}
      <span className="bd-tab">{t.code || t.symbol || "?"}</span>
    </section>
  );
}

// Tag loại lệnh, có trên cả ba trang: lật tới trang nào cũng biết đang xem lệnh gì.
const Types = ({ ids }) => ids.map((id) => <span key={id} className="bd-type" style={{ "--tg": TYPE_INFO[id].color }}>{TYPE_INFO[id].name.toUpperCase()}</span>);
const Side = ({ t }) => <span className={`print-dir ${t.direction === "sell" ? "is-sell" : ""}`}>{t.direction === "sell" ? "SELL" : "BUY"}</span>;
const Hand = ({ children, lines = 12 }) => <div className="bd-hand"><span>{children}</span>{Array.from({ length: lines }, (_, i) => <i key={i} />)}</div>;

// Trang 1: mọi thông tin và ghi chú của lệnh, chỗ trống còn lại kẻ dòng để ghi tay.
const IN_HEAD = new Set(["Tài khoản", "Lãi / Lỗ"]); // đã nằm ở đầu trang
function InfoPage({ unit, cfg, resources, setupErrors, skills }) {
  const { t, b, why } = unit;
  const info = binderInfo(b, cfg);
  const { r, cur, outcome, rows, checked, partialRows } = tradeSheetData(t, { resources, errors: setupErrors, skills });
  const slip = slipOf(t);
  // "Đúng setup" / "Đúng Setup - Nhưng không Đẹp" là ô chọn sẵn, nằm ở bảng bên trái; gõ dài mới thành ghi chú.
  const setupMark = filled(t.setupNote).length <= 40 ? filled(t.setupNote) : "";
  const facts = [
    ...rows.filter(([k, v]) => !IN_HEAD.has(k) && v !== "chưa ghi"),
    ["Nhận xét setup", setupMark],
    ["Vào bằng", entryTypeLabel(t.entryType)],
    ["Spread / SL", fmtSpreadPct(spreadPctOf(t))],
    ["Trượt giá", slip ? fmtSlip(slip.pctR) : ""],
  ].filter(([, v]) => filled(v));
  const more = [[(t.inTradeImages || []).filter((x) => x && (x.link || x.image)).length, "ảnh trong lệnh"], [mistakeImages(t).length, "ảnh minh họa lỗi"]].filter(([n]) => n).map(([n, what]) => `${n} ${what}`);
  const notes = [
    ...NOTE_FIELDS.map(([f, label]) => [label, f === "setupNote" && setupMark ? "" : filled(t[f])]),
    ["Sức mạnh đồng tiền", fxDetailText(t)],
    ...reviewEntries(t).map((e) => [`Nhìn lại${e.date ? ` ${fmtDateVN(e.date)}` : ""}`, filled(e.note)]),
  ].filter(([, v]) => v);
  // Dài thì thu nhỏ chữ, ghi chú xuống cỡ nhỏ nhất vẫn không vừa mới cắt ở cuối khung: lệnh nào cũng gọn đúng một tờ, và
  // báo ngay trên giấy là còn chữ trên web.
  const [factsRef, factsFit] = useFit(2, t);
  const [notesRef, notesFit] = useFit(3, t);
  return (
    <Sheet t={t} page={1} color={info.color}
      chip={<span className="bd-binder">{(t.account || "—").toUpperCase()} · BÌA {info.no}</span>}
      title={<>
        <span className="bd-symbol">{t.symbol || "—"}</span><Side t={t} /><span className="bd-rr">{fmtR(r.rr)}</span><Types ids={unit.types} />
        <span className="bd-outcome">{outcome}{r.profit === null ? "" : ` · ${fmtMoney(r.profit, cur)}`}</span>
      </>}>
      {why.length ? <p className="bd-why"><b>Vì sao ở bìa này:</b> {why.join(" · ")}</p> : null}
      <div className="bd-body">
        <div className={`bd-left fit-${factsFit}`} ref={factsRef}>
          <table className="bd-kv"><tbody>{facts.map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody></table>
          <table className="bd-kv bd-stars"><tbody>
            <tr><th>Kiến thức</th><td>{stars(t.ratingKnowledge)}</td><th>Kỹ năng</th><td>{stars(t.ratingSkill)}</td></tr>
            <tr><th>Quản trị vốn</th><td>{stars(t.ratingRisk)}</td><th>Tâm lý</th><td>{stars(t.ratingPsychology)}</td></tr>
          </tbody></table>
          {partialRows.length ? (
            <table className="bd-kv bd-partial">
              <thead><tr><th>Chốt bớt</th><th>% vị thế</th><th>Lãi / lỗ</th><th>Ghi chú</th></tr></thead>
              <tbody>{partialRows.map((x, i) => (
                <tr key={x.id || i}>
                  <td>Lần {i + 1}{x.date ? ` · ${fmtDateVN(x.date).slice(0, 5)}` : ""}{x.time ? ` ${x.time}` : ""}</td>
                  <td>{x.percent === "" ? "—" : `${x.percent}%`}</td>
                  <td>{x.profit === "" ? "—" : fmtMoney(Number(x.profit), cur)}</td>
                  <td>{x.note || ""}</td>
                </tr>
              ))}</tbody>
            </table>
          ) : null}
          {more.length ? <p className="bd-more">Trên web còn {more.join(", ")}.</p> : null}
        </div>
        <div className="bd-right">
          {notes.length || checked.length ? (
            <div className={`bd-notes fit-${notesFit}`} ref={notesRef}>
              {notes.map(([k, v]) => <div key={k} className="bd-note-item"><b>{k}</b><div><NoteText text={v} /></div></div>)}
              {checked.length ? <div className="bd-note-item is-minor"><b>Checklist đã tick</b><div>{checked.map((c) => `☑ ${c}`).join("   ")}</div></div> : null}
            </div>
          ) : null}
          {notesFit === 3 ? <p className="bd-cut">… ghi chú còn dài, xem tiếp trên web ở lệnh {t.code}</p> : null}
          <Hand lines={20}>Xem lại ngày ____ / ____ / ____. {PROMPT[b]}</Hand>
        </div>
      </div>
    </Sheet>
  );
}

// Trang 2, 3: một ảnh chart chiếm hết bề ngang tờ giấy. Chỉ ghi những gì ít khi sửa (mã, loại lệnh, ngày giờ, R) để sửa
// ghi chú trên web thì không phải in lại hai trang tốn mực này.
function ChartPage({ unit, page, resources, image, state, onState }) {
  const { t } = unit;
  const both = samePicture(t);
  const src = pictureOf(t, page);
  const [ratio, setRatio] = useState(2.07); // rộng / cao của ảnh; lấy theo ảnh thật để khung không thừa khoảng trắng
  const loaded = (e) => { const { naturalWidth: w, naturalHeight: h } = e.currentTarget; if (w && h) setRatio(w / h); onState("ok"); };
  const r = computeResult(t);
  const hold = holdHours(t);
  const out = page === 3 || both;
  const at = [
    page === 2 ? `${both ? "vào " : ""}${dayTime(t.entryDate, t.entryTime)}` : "",
    out ? `${both ? "thoát " : ""}${dayTime(t.exitDate, t.exitTime)}` : "",
    out && hold > 0 ? `giữ ${fmtHold(hold)}` : "",
  ].filter(Boolean);
  return (
    <Sheet t={t} page={page} color="#333"
      chip={<span className="bd-acc">{t.account}</span>}
      title={<>
        <span className="bd-kind">{pageName(t, page).toUpperCase()}</span>
        <span className="bd-symbol">{t.symbol || "—"}</span><Side t={t} />
        {out ? <span className="bd-rr">{fmtR(r.rr)}</span> : null}
        <Types ids={unit.types} />
        <span className="bd-when">{at.join(" · ")}</span>
      </>}>
      <div className="bd-chart-img" style={{ aspectRatio: String(Math.max(1.4, ratio)) }}>
        {state === "failed" ? <div className="print-noimg"><ImageOff size={28} /><p>Không tải được ảnh, tờ này sẽ không in</p><p className="print-link">{src}</p></div>
          : image ? <img src={image} alt="" onLoad={loaded} onError={() => onState("failed")} />
            : <div className="bd-chart-wait">Đang tải ảnh…</div>}
      </div>
      <Hand lines={5}>{both ? "Nhìn lại thấy gì?" : page === 2 ? "Điểm vào: nhìn lại thấy gì?" : "Điểm thoát: nhìn lại thấy gì?"}</Hand>
    </Sheet>
  );
}

const FilingChips = ({ units, cfg }) => filing(units, cfg).map((a) => (
  <span key={a.acc} className="bd-file">{a.acc}
    {a.binders.map((b) => <i key={b.id} style={{ "--bd": b.color }} title={b.label}>bìa {b.no} · {b.n} lệnh</i>)}
  </span>
));

// Trang xem trước + in + hỏi lại sau khi in. Trình duyệt không cho biết người dùng bấm In hay Huỷ, giấy có kẹt không —
// nên in xong luôn hỏi, và chỉ những tờ được xác nhận mới được ghi nhớ là đã in.
// units: bộ giấy cần in, mỗi bộ có pages = các trang in lần này. start = "pick" khi trả lời lại một lượt in còn treo.
export function PrintBinder({ units, cfg, resources, setupErrors, skills, start = "preview", onPrintStart, onConfirm, onClose }) {
  usePrintPage(PAGE_SHEET, onClose);
  const [phase, setPhase] = useState(start); // preview | ask | pick
  const [bad, setBad] = useState({}); // { "idLệnh:bìa": [trang hỏng] }
  const [states, setStates] = useState({});
  const [round, setRound] = useState(0);
  const [exporting, setExporting] = useState(null);
  const [msg, setMsg] = useState("");
  const pagesRef = useRef(null);
  const sheets = useMemo(() => units.flatMap((u) => u.pages.map((p) => ({ u, p, key: `${unitKey(u)}:${p}`, src: p === 1 ? "" : pictureOf(u.t, p) }))), [units]);
  const urls = useMemo(() => sheets.map((s) => s.src).filter(Boolean), [sheets]);
  const images = useSlimImages(urls, round);
  const onState = (key, state) => setStates((prev) => (prev[key] === state ? prev : { ...prev, [key]: state }));
  const loading = sheets.filter((s) => s.src && !states[s.key]).length;
  // Tờ không tải được ảnh thì không in, tự về lại hàng chờ. Trả lời lượt cũ thì ảnh lúc này không liên quan.
  const failed = start === "pick" ? [] : sheets.filter((s) => states[s.key] === "failed");
  const count = sheets.length - failed.length;
  const badOf = (u) => { const k = unitKey(u); return u.pages.filter((p) => (bad[k] || []).includes(p) || failed.some((s) => s.key === `${k}:${p}`)); };
  const badCount = units.reduce((n, u) => n + badOf(u).length, 0);
  const lone = (list) => list.map((s) => `${s.u.t.code || s.u.t.symbol} trang ${s.p}`).join(", ");

  const print = () => {
    onPrintStart(units);
    flushSync(() => setPhase("ask")); // vẽ lại xong mới mở hộp thoại in: tờ không có ảnh phải ra khỏi xấp giấy trước đã
    window.print();
  };
  const download = async () => {
    const nodes = pagesRef.current ? [...pagesRef.current.querySelectorAll(".bd-sheet")] : [];
    if (!nodes.length) return;
    flushSync(() => { setMsg(""); setExporting({ done: 0, total: nodes.length }); }); // tắt chữ nhắc đục lỗ rồi mới chụp
    const name = `Bia-cong_${todayStr()}_${units.length}-lenh.pdf`;
    try {
      const res = await exportPdf(nodes, name, (done, total) => setExporting({ done, total }), { width: 3400 });
      setMsg(`Đã tải ${name} · ${res.pages} trang · ${(res.size / 1048576).toFixed(1)} MB. Tải PDF chưa tính là đã in.`);
    } catch (err) {
      setMsg(`Không tạo được PDF: ${(err && err.message) || err}. Dùng nút In → chọn "Lưu dưới dạng PDF" thay thế.`);
    } finally {
      setExporting(null);
    }
  };
  const toggle = (u, pages) => setBad((prev) => {
    const k = unitKey(u);
    const cur = prev[k] || [];
    const all = pages.every((p) => cur.includes(p));
    return { ...prev, [k]: all ? cur.filter((p) => !pages.includes(p)) : [...new Set([...cur, ...pages])] };
  });
  const confirm = () => onConfirm(units.map((u) => ({ ...u, bad: badOf(u) })));

  return createPortal(
    <div className={`print-root ${exporting ? "is-exporting" : ""}`}>
      <div className="print-toolbar">
        {phase === "preview" ? (
          <>
            <div className="print-toolbar-row">
              <b className="bd-bar-title">{units.length} lệnh · {count} tờ A4 ngang</b>
              <FilingChips units={units} cfg={cfg} />
              <span style={{ flex: 1 }} />
              <button type="button" className="btn" disabled={loading > 0 || !!exporting} onClick={download}>
                <Download size={14} /> {exporting ? `Đang tạo trang ${exporting.done}/${exporting.total}…` : "Tải PDF"}
              </button>
              <button type="button" className="btn btn-primary" disabled={loading > 0 || !!exporting || !count} onClick={print}>
                <Printer size={14} /> {loading ? `Đang tải ảnh (còn ${loading})…` : `In ${count} tờ`}
              </button>
              <button type="button" className="btn btn-ghost" onClick={onClose}><X size={14} /> Đóng</button>
            </div>
            {failed.length && !loading ? (
              <p className="print-warn"><AlertTriangle size={13} /> Không tải được ảnh nên bỏ ra khỏi lượt này: {lone(failed)}.
                <button type="button" className="link-btn" onClick={() => { setStates({}); setRound(round + 1); }}><RotateCw size={12} /> Tải lại ảnh</button></p>
            ) : null}
            {msg ? <p className="field-hint bd-bar-msg">{msg}</p> : null}
            <p className="field-hint bd-bar-msg">Trong hộp thoại in: khổ A4, in một mặt, tỷ lệ 100% (Mặc định). In xong web sẽ hỏi lại rồi mới ghi nhớ. Đục lỗ ở cạnh dài phía trên, canh giữa máy đục vào vạch nhỏ.</p>
          </>
        ) : null}
        {phase === "ask" ? (
          <div className="print-toolbar-row bd-ask" role="alert">
            <b className="bd-bar-title">Giấy đã ra đủ {count} tờ chưa?</b>
            <button type="button" className="btn btn-primary" onClick={confirm}><Check size={14} /> Đủ cả {count} tờ</button>
            <button type="button" className="btn" onClick={() => setPhase("pick")}>Có tờ hỏng / thiếu</button>
            <button type="button" className="btn btn-ghost" onClick={() => onConfirm([])}>Chưa in tờ nào</button>
            <button type="button" className="btn btn-ghost" onClick={print}><Printer size={14} /> Mở lại hộp thoại in</button>
          </div>
        ) : null}
        {phase === "pick" ? (
          <>
            <div className="print-toolbar-row bd-ask">
              <b className="bd-bar-title">Bấm vào các tờ bị hỏng hoặc thiếu</b>
              <span className="field-hint" style={{ margin: 0 }}>Bấm mã lệnh để chọn cả bộ.</span>
              <span style={{ flex: 1 }} />
              <button type="button" className="btn btn-primary" disabled={!badCount} onClick={confirm}>
                <Check size={14} /> Ghi nhớ {sheets.length - badCount} tờ, {badCount} tờ về lại hàng chờ
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => (start === "pick" ? onClose() : setPhase("ask"))}>Quay lại</button>
            </div>
            <div className="print-picks bd-picks">
              {units.map((u) => {
                const off = badOf(u);
                const i = binderInfo(u.b, cfg);
                return (
                  <span key={unitKey(u)} className="bd-pick" style={{ "--bd": i.color }}>
                    <button type="button" className="bd-pick-code" onClick={() => toggle(u, u.pages)} title={`${u.acc} · ${i.label}`}>{u.t.code || u.t.symbol}</button>
                    {u.pages.map((p) => (
                      <button type="button" key={p} className={off.includes(p) ? "is-bad" : ""} aria-pressed={off.includes(p)} aria-label={`${u.t.code} trang ${p}: hỏng hoặc thiếu`}
                        title={`Trang ${p}: ${pageName(u.t, p)}`} onClick={() => toggle(u, [p])}>{p}</button>
                    ))}
                  </span>
                );
              })}
            </div>
          </>
        ) : null}
      </div>
      <div className="print-pages bd-pages" ref={pagesRef}>
        {sheets.filter((s) => phase === "preview" || !failed.includes(s)).map(({ u, p, key, src }) => (p === 1
          ? <InfoPage key={key} unit={u} cfg={cfg} resources={resources} setupErrors={setupErrors} skills={skills} />
          : <ChartPage key={`${key}:${round}`} unit={u} page={p} resources={resources} image={images[src]} state={states[key]} onState={(s) => onState(key, s)} />
        ))}
      </div>
    </div>,
    document.body
  );
}

// Mục lục kẹp đầu mỗi bộ bìa: mỗi tài khoản một tờ, mã nào nằm bìa nào, mã nào chưa in. Cầm tờ này soát giấy trong bìa
// là biết thiếu lệnh nào.
export function PrintIndex({ report, cfg, acc, onClose }) {
  usePrintPage(PAGE_INDEX, onClose);
  const groups = report.groups.filter((g) => !acc || g.acc === acc);
  const accs = [...new Set(groups.map((g) => g.acc))];
  return createPortal(
    <div className="print-root">
      <div className="print-toolbar">
        <div className="print-toolbar-row">
          <b className="bd-bar-title">Mục lục bìa còng · {acc || `${accs.length} tài khoản`}</b>
          <span className="field-hint" style={{ margin: 0 }}>Kẹp đầu bìa 1 của từng tài khoản. Cầm tờ này soát từng mã với giấy trong bìa.</span>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-primary" onClick={() => window.print()}><Printer size={14} /> In</button>
          <button type="button" className="btn btn-ghost" onClick={onClose}><X size={14} /> Đóng</button>
        </div>
      </div>
      <div className="print-pages bd-pages">
        {accs.map((name) => (
          <section key={name} className="bd-index">
            <header className="print-cover-head">
              <div className="print-cover-title">MỤC LỤC · {name.toUpperCase()}</div>
              <div className="print-cover-range">{fmtDateVN(todayStr())}</div>
            </header>
            <p className="bd-index-legend">
              {tally(report.units.filter((u) => u.acc === name), cfg).map((b) => <span key={b.id} style={{ "--bd": b.color }}><i>{b.no}</i> Bìa {b.no} {b.name}: đã in {b.have} / {b.need} lệnh</span>)}
              <span><i className="is-none">◐</i> thiếu trang</span><span><i className="is-none">○</i> chưa in</span><span><i className="is-none">–</i> không in</span><span><i className="is-none">×</i> số bỏ trống</span><span><i className="is-none">để trắng</i> đang mở</span>
            </p>
            {groups.filter((g) => g.acc === name).map((g) => (
              <div key={g.key} className="bd-index-group">
                <h3>{g.series} <span>đã in {g.printed} / {g.closed} lệnh{g.open ? ` · ${g.open} đang mở` : ""}{g.shared.length ? ` · dãy số dùng chung với ${g.shared.join(", ")} nên không liền nhau` : ""}</span></h3>
                <div className="bd-index-grid">
                  {gridCells(g).map((c) => {
                    const on = c.units.filter((u) => u.log);
                    const mark = { gap: "×", skip: "–", open: "", part: "◐" }[c.status];
                    return (
                      <span key={c.key}>
                        {c.label} {on.length && c.status !== "part" ? on.map((u) => { const i = binderInfo(u.from || u.b, cfg); return <i key={u.b} style={{ "--bd": i.color }}>{i.no}</i>; }) : <i className="is-none">{mark === undefined ? "○" : mark}</i>}
                      </span>
                    );
                  })}
                </div>
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>,
    document.body
  );
}

// Trải một dãy mã (H4-26 của một tài khoản) thành các ô 001…N, kể cả số không có lệnh nào — chỗ trống phải thấy được.
// Dãy số dùng chung cho hai tài khoản thì chỉ hiện số của tài khoản này, số còn lại nằm ở tài khoản kia.
export function gridCells(group) {
  const out = [];
  for (let n = 1; n <= group.max; n += 1) {
    const list = group.by.get(n);
    const no = String(n).padStart(3, "0");
    if (!list) { if (!group.shared.length) out.push({ key: `${group.key}-${no}`, label: no, status: "gap", binder: "", t: null, units: [] }); continue; }
    [...list].sort((a, b) => a.sub - b.sub).forEach((c) => out.push({ key: c.t.id, label: c.sub ? `${no}.${c.sub}` : no, status: c.status, binder: c.binder, t: c.t, units: c.units }));
  }
  (group.by.get(1e9) || []).forEach((c) => out.push({ key: c.t.id, label: c.t.symbol || "?", status: c.status, binder: c.binder, t: c.t, units: c.units }));
  return out;
}
