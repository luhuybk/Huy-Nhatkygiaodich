import { useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, Link2, Search, X } from "lucide-react";
import { LinkUsedNote, useAutoFocus } from "./ui.jsx";
import { applyFilters, computeResult, dateKey, fmtR } from "../lib/helpers.js";
import { imageFromLink } from "../lib/printTrades.js";
import { missingShots, shotFromClipboard, shotLink, tradesMissingShots } from "../lib/shotSlots.js";
import { uploadImageFile } from "../lib/storage.js";

// Lệnh giờ tự vào nhật ký, việc còn lại nhiều nhất là dán ảnh chụp, mà ô dán nằm sâu trong form. Ở danh sách Nhật ký dán
// thẳng link (hay tấm ảnh) là hiện hộp "Ảnh này của lệnh nào?", bấm một lệnh là xong. Điện thoại không có phím dán thì
// bấm nút Gắn ảnh rồi dán vào ô.
const PASTE_KEY = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "") ? "⌘V" : "Ctrl+V";
const DIR = { buy: "Buy", sell: "Sell" };
const STEP = 30; // số dòng hiện mỗi lượt: nhập cả năm từ file sàn thì vài trăm lệnh cùng thiếu ảnh

// Con trỏ đang ở chỗ gõ chữ thì để trình duyệt dán như thường. Ô tick, ô chọn không gõ được gì nên không tính.
const canType = (el) => !!el && (el.isContentEditable || el.tagName === "TEXTAREA"
  || (el.tagName === "INPUT" && !/^(checkbox|radio|button|submit|reset|file|range|color)$/.test(el.type)));
const OTHER_BOX = ".modal-backdrop, .qj-backdrop, .shot-lightbox, .print-root";

const dayOf = (t) => {
  const d = dateKey(t);
  if (!/^\d{4}-\d\d-\d\d/.test(d)) return "chưa ghi ngày";
  const year = d.slice(0, 4) === String(new Date().getFullYear()) ? "" : `/${d.slice(2, 4)}`;
  return `${t.exitDate ? "đóng" : "vào"} ${d.slice(8, 10)}/${d.slice(5, 7)}${year}`;
};

// Chưa có ảnh (mở bằng nút): dán link hoặc chọn ảnh trong máy.
function AskShot({ count, onShot }) {
  const ref = useRef(null);
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  useAutoFocus(ref);
  // Gõ tay từng chữ thì link dở dang đã giống link thật, nên chỉ nhận ngay khi chữ vào một lượt (dán); gõ thì chờ Enter.
  const take = (v) => {
    const link = shotLink((v.match(/https?:\/\/\S+/i) || [""])[0]);
    if (link) onShot({ link });
    else setBad(!!v.trim());
  };
  const change = (v) => {
    setText(v);
    setBad(false);
    if (v.length - text.length > 2) take(v);
  };
  return (
    <div className="modal-body shot-ask" ref={ref}>
      <div className="imglink-row">
        <Link2 size={14} color="var(--text-dim)" />
        <input className="input input-inline" placeholder="Dán link ảnh chụp TradingView" aria-label="Link ảnh chụp" value={text}
          onChange={(e) => change(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") take(text); }} />
      </div>
      {bad ? <span className="error-text">Link này không phải ảnh chụp. Link đúng có dạng tradingview.com/x/…</span> : null}
      <label className="upload-btn">
        <ImagePlus size={14} /><span>Hoặc chọn ảnh trong máy</span>
        <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { if (e.target.files[0]) onShot({ file: e.target.files[0] }); }} />
      </label>
      <p className="field-hint">{count} lệnh đang thiếu ảnh. Có ảnh rồi thì chọn lệnh.</p>
    </div>
  );
}

function PickTrade({ shot, list, resources, onShot, onAttach, onDone }) {
  const ref = useRef(null);
  const [q, setQ] = useState("");
  const [max, setMax] = useState(STEP);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [broken, setBroken] = useState(false);
  const [fileUrl, setFileUrl] = useState("");
  useAutoFocus(ref);
  useEffect(() => { setErr(""); setBroken(false); }, [shot]);
  useEffect(() => {
    if (!shot.file) return undefined;
    const url = URL.createObjectURL(shot.file);
    setFileUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [shot.file]);
  const found = useMemo(() => (q.trim() ? applyFilters(list, { q }, resources) : list), [list, q, resources]);
  const src = shot.link ? imageFromLink(shot.link) : fileUrl;

  // Tải ảnh lên mất vài giây: xong thì gọi onAttach của lần vẽ mới nhất (lệnh có thể vừa đổi), hộp đã đóng thì thôi hẳn.
  const live = useRef({});
  live.current.attach = onAttach;
  useEffect(() => { live.current.on = true; return () => { live.current.on = false; }; }, []);
  const attach = async (t, slot) => {
    let got = { link: shot.link };
    if (shot.file) {
      setErr("");
      setBusy(true);
      const res = await uploadImageFile(shot.file);
      if (!live.current.on) return;
      setBusy(false);
      if (res.error) { setErr(res.error); return; }
      got = { image: res.url };
    }
    if (live.current.attach(t.id, slot, got)) onDone();
    else setErr("Ô này vừa có ảnh từ nơi khác nên không gắn đè.");
  };

  return (
    <div className="modal-body shot-pick" ref={ref}>
      <div className="shot-see">
        {broken ? <p className="empty-note">Không xem trước được ảnh này, nhưng vẫn gắn được.</p> : src ? (
          <a href={shot.link || src} target="_blank" rel="noopener noreferrer" title="Mở ảnh to ở tab mới">
            <img src={src} alt="Ảnh vừa dán" onError={() => setBroken(true)} />
          </a>
        ) : null}
        <button type="button" className="btn shot-redo" disabled={busy} onClick={() => onShot({})}>Đổi ảnh</button>
      </div>
      <LinkUsedNote link={shot.link} />
      {err ? <span className="error-text">{err}</span> : null}
      {list.length ? (
        <>
          <div className="shot-find">
            <label className="search-box"><Search size={14} />
              <input className="input input-inline" placeholder="Tìm mã hoặc mã lệnh" value={q} onChange={(e) => { setQ(e.target.value); setMax(STEP); }} />
            </label>
            <span className="field-hint">{busy ? "Đang tải ảnh lên…" : q.trim() ? `${found.length}/${list.length} lệnh` : `${list.length} lệnh thiếu ảnh`}</span>
          </div>
          <ul className="shot-list">
            {found.slice(0, max).map((t) => {
              const r = computeResult(t);
              const name = [t.symbol, t.code].filter(Boolean).join(" ");
              return (
                <li key={t.id}>
                  <span className="shot-name"><b>{t.symbol || "Chưa có mã"}</b>{DIR[t.direction] ? <span className={`dir-pill ${t.direction}`}>{DIR[t.direction]}</span> : null}<small className="mono">{t.code}</small></span>
                  <span className="shot-day">{dayOf(t)}</span>
                  {r.status === "closed" ? <b className={`shot-r mono ${r.outcome === "win" ? "text-win" : r.outcome === "loss" ? "text-loss" : ""}`}>{fmtR(r.rr)}</b> : <span className="shot-r">đang mở</span>}
                  <span className="shot-slots">
                    {missingShots(t).map((s) => (
                      <button key={s.id} type="button" className="btn btn-ghost" disabled={busy} onClick={() => attach(t, s.id)} title={`Gắn làm ${s.label.toLowerCase()} của ${name || "lệnh này"}`}>{s.label}</button>
                    ))}
                  </span>
                </li>
              );
            })}
          </ul>
          {!found.length ? <p className="empty-note">Không có lệnh nào khớp "{q.trim()}" mà đang thiếu ảnh.</p> : null}
          {found.length > max ? <button type="button" className="btn btn-ghost shot-more" onClick={() => setMax(max + STEP)}>Xem thêm {Math.min(STEP, found.length - max)} lệnh cũ hơn</button> : null}
        </>
      ) : <p className="empty-note">Lệnh nào cũng đủ ảnh rồi. Lệnh đang mở thì đóng xong mới cần ảnh lúc thoát.</p>}
    </div>
  );
}

// onAttach(id lệnh, "entry" | "exit", { link } | { image }) lưu lệnh, trả false nếu ô đó đã có ảnh.
export function ShotPaste({ trades, resources, onAttach }) {
  const list = useMemo(() => tradesMissingShots(trades), [trades]);
  const [shot, setShot] = useState(null); // null: hộp đóng · {}: hộp mở, chờ ảnh · { link } / { file }: có ảnh, chờ chọn lệnh
  const open = !!shot;
  useEffect(() => {
    const onPaste = (e) => {
      if (!open && (canType(document.activeElement) || document.querySelector(OTHER_BOX))) return;
      const got = shotFromClipboard(e.clipboardData);
      if (!got) return;
      e.preventDefault();
      setShot(got);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === "Escape" && !e.defaultPrevented) setShot(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const close = () => setShot(null);
  const ready = open && !!(shot.link || shot.file);
  return (
    <>
      {list.length ? (
        <div className="shot-open">
          <span className="field-hint">Dán link ảnh chụp ({PASTE_KEY}) ngay ở trang này để gắn vào lệnh.</span>
          <button type="button" className="btn btn-ghost" onClick={() => setShot({})} title={`Dán thẳng (${PASTE_KEY}) ở trang này cũng được`}><ImagePlus size={13} /> Gắn ảnh</button>
        </div>
      ) : null}
      {open ? (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div className="modal-panel shot-box" role="dialog" aria-modal="true" aria-label="Gắn ảnh vào lệnh">
            <div className="modal-header">
              <h3 style={{ margin: 0 }}>{ready ? "Ảnh này của lệnh nào?" : "Gắn ảnh vào lệnh"}</h3>
              <button type="button" className="row-btn" onClick={close} aria-label="Đóng"><X size={18} /></button>
            </div>
            {ready ? <PickTrade shot={shot} list={list} resources={resources} onShot={setShot} onAttach={onAttach} onDone={() => setShot((cur) => (cur === shot ? null : cur))} />
              : <AskShot count={list.length} onShot={setShot} />}
          </div>
        </div>
      ) : null}
    </>
  );
}
