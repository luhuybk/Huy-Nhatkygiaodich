import { Fragment, createContext, useCallback, useContext, useId, useState, useEffect, useMemo, useRef } from "react";
import { Star, X, Trash2, ImagePlus, Link2, Check, ChevronDown, ChevronRight, Image as ImageIcon, AlertCircle, ShieldAlert, Pencil, Plus, SlidersHorizontal, Filter, History } from "lucide-react";
import { draftText } from "../lib/formDraft.js";
import { ACCENT, LOSS, WIN } from "../lib/constants.js";
import { tradeImageShots, canonicalSymbol, cleanFilters, fmtR, formatVN, looksTelexed, missingFxAccounts, readLocalUi, setFilterList, symbolStatKey, groupResourceOptions, toFilterList, writeLocalUi, accountColor } from "../lib/helpers.js";
export { accountColor };
import { uploadImageFile } from "../lib/storage.js";
import { imageFromLink } from "../lib/printTrades.js";
import { linkKey, linkUsedElsewhere } from "../lib/linkIndex.js";
import { chartFits, chartName, readShot, shotClock, shotEarly, shotOf, shotSince } from "../lib/shotInfo.js";
import { isRuleLine, parseItem } from "../lib/listContinue.js";

// State sống qua lúc component bị gỡ (rời trang sang form sửa lệnh rồi quay lại) nhưng mất khi
// tải lại trang. Dùng cho file đối chiếu đã nạp: không lưu đi đâu, chỉ khỏi phải nạp lại giữa chừng.
const sessionMemory = new Map();
export function useRemembered(key, initial) {
  const [value, setValue] = useState(() => {
    if (sessionMemory.has(key)) return sessionMemory.get(key);
    return typeof initial === "function" ? initial() : initial;
  });
  const set = (updater) => setValue((prev) => {
    const next = typeof updater === "function" ? updater(prev) : updater;
    sessionMemory.set(key, next);
    return next;
  });
  return [value, set];
}

// Nhớ trang/tab đang xem qua các lần tải lại. `allowed` để một giá trị cũ đã bị gỡ
// không làm màn hình trắng — rơi về fallback.
// Bấm một lần / bấm đúp trên một thẻ hay dòng danh sách: bấm đúp để sửa ngay. Bấm một lần phải đợi
// một nhịp (250ms) mới chạy — chạy ngay thì cú bấm thứ hai rơi vào thứ vừa mở (hộp chi tiết, trang
// con) hoặc gập lại phần vừa mở rộng. Một bộ đếm giờ chung là đủ: mỗi lúc chỉ có một chuỗi bấm.
const INTERACTIVE = "button, a, input, textarea, select, label, [role=checkbox], [data-no-dbledit]";
export const clearTextSelection = () => { if (window.getSelection) window.getSelection().removeAllRanges(); };
let clickTimer = 0;
export function clickOrDouble(e, single, double) {
  clearTimeout(clickTimer);
  if (e.detail >= 2) {
    if (e.target && e.target.closest && e.target.closest(INTERACTIVE)) return;
    clearTextSelection();
    double();
    return;
  }
  clickTimer = setTimeout(single, 250);
}
// Thẻ không có việc gì cho bấm một lần (log, nhắc việc, mục kế hoạch): chỉ bấm đúp để sửa. Bấm đúp
// trúng nút bên trong (VD hai lần bấm xác nhận xoá) thì bỏ qua.
export function editOnDouble(fn) {
  return (e) => {
    if (e.target && e.target.closest && e.target.closest(INTERACTIVE)) return;
    clearTextSelection();
    fn();
  };
}

export function useStickyTab(key, fallback, allowed) {
  const [value, setValue] = useState(() => {
    const saved = readLocalUi(key, fallback);
    return allowed && !allowed.includes(saved) ? fallback : saved;
  });
  useEffect(() => { writeLocalUi(key, value); }, [key, value]);
  return [value, setValue];
}

export function CellImagePreview({ image, link, title }) {
  const [hover, setHover] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [link]);
  if (!image && !link) return <span style={{ color: "var(--text-dim)" }}>—</span>;
  if (image) {
    return (
      <a href={image} target="_blank" rel="noopener noreferrer" title={title} onClick={(e) => e.stopPropagation()}>
        <img src={image} alt={title || ""} className="thumb-mini" />
      </a>
    );
  }
  return (
    <a className="link-preview-anchor" href={link} target="_blank" rel="noopener noreferrer" title={title} onClick={(e) => e.stopPropagation()}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <ImageIcon size={15} color="var(--accent)" />
      {hover ? (
        <div className="link-preview-popup">
          {failed ? <p className="link-preview-fallback">Không xem trước được — bấm để mở link.</p> : <img src={imageFromLink(link) || link} alt="" onError={() => setFailed(true)} />}
        </div>
      ) : null}
    </a>
  );
}

// Ảnh chart thật trong chi tiết lệnh, thay cho biểu tượng link. Link TradingView đổi sang PNG;
// `loading="lazy"` + chỉ hiện trong ô chi tiết nên mở lệnh nào mới tải ảnh lệnh đó (~0,2 MB/ảnh),
// danh sách Nhật ký không nặng thêm. Bấm ảnh để xem to; link gốc vẫn mở được.
export function ShotGallery({ shots, compact }) {
  const [open, setOpen] = useState(null);
  const [failed, setFailed] = useState(() => new Set());
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === "Escape") setOpen(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <>
      <div className={`shot-grid ${compact ? "shot-grid-compact" : ""}`}>
        {shots.map((s) => {
          const src = s.image || imageFromLink(s.link);
          const ok = src && !failed.has(s.key);
          return (
            <figure key={s.key} className="shot-card">
              {ok ? (
                <button type="button" className="shot-thumb" title={`Xem to: ${s.label}`} onClick={() => setOpen({ ...s, src })}>
                  <ImageIcon className="shot-wait" size={20} aria-hidden="true" />
                  <img src={src} alt={s.label} loading="lazy"
                    onError={() => setFailed((prev) => new Set(prev).add(s.key))} />
                </button>
              ) : (
                <a className="shot-thumb shot-thumb-link" href={s.link || s.image} target="_blank" rel="noopener noreferrer"
                  title="Link này không xem trước được — bấm để mở">
                  <ImageIcon size={18} /> <span>Mở link</span>
                </a>
              )}
              <figcaption>{s.label}</figcaption>
            </figure>
          );
        })}
      </div>
      {open ? (
        <div className="shot-lightbox" onClick={() => setOpen(null)}>
          <img src={open.src} alt={open.label} />
          <div className="shot-lightbox-bar" onClick={(e) => e.stopPropagation()}>
            <b>{open.label}</b>
            {open.link ? <a href={open.link} target="_blank" rel="noopener noreferrer">Mở link gốc ↗</a> : null}
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(null)}><X size={14} /> Đóng</button>
          </div>
        </div>
      ) : null}
    </>
  );
}

// Nhiều ảnh trên một dòng, ngăn nhau bằng dấu "|" để nhìn ra ngay có mấy tấm.
// `empty` = false khi ô trống thì không cần hiện dấu "—" (các thẻ ghi chú).
// Khung bộ lọc dùng chung. Xếp dọc trên điện thoại, bảy ô lọc cao 414px — hơn nửa màn hình
// 812px trôi qua trước khi thấy bản ghi đầu tiên. Trang Nhật ký đã thu gọn kiểu này từ lâu;
// đây là mang đúng cách đó sang những trang còn lại.
// Ô tìm kiếm ở lại ngoài vì đó là thứ được dùng nhiều nhất và gõ là thấy kết quả ngay.
// Đang lọc dở thì mở sẵn — giấu mất thứ đang cắt bớt danh sách là cách nhanh nhất để
// người dùng tưởng dữ liệu bị mất.
export function FilterShell({ filters, onClear, search, before, children }) {
  const activeCount = Object.keys(cleanFilters(filters)).length;
  const [open, setOpen] = useState(() => activeCount > 0);
  return (
    <div className="filter-panel">
      {before}
      <div className="filter-bar">
        {search}
        <button type="button" className={`btn btn-ghost ${activeCount ? "filter-toggle-on" : ""}`}
          onClick={() => setOpen((v) => !v)}>
          <SlidersHorizontal size={13} /> Bộ lọc{activeCount ? ` (${activeCount})` : ""}
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        {activeCount ? (
          <button type="button" className="btn btn-ghost" onClick={onClear}><Filter size={13} /> Xóa lọc</button>
        ) : null}
      </div>
      {open ? <div className="filter-grid">{children}</div> : null}
    </div>
  );
}

export function ImagePreviewStrip({ items, empty = true }) {
  const shots = (items || []).filter((s) => s && (s.image || s.link));
  if (!shots.length) return empty ? <span style={{ color: "var(--text-dim)" }}>—</span> : null;
  return (
    <div className="cell-img-row">
      {shots.map((s, i) => (
        <Fragment key={s.key || i}>
          {i > 0 ? <span className="cell-img-sep">|</span> : null}
          <CellImagePreview image={s.image} link={s.link} title={s.label || `Ảnh ${i + 1}`} />
        </Fragment>
      ))}
    </div>
  );
}

// Công tắc bật/tắt gọn — thay cho nút to "🔔 Đang bật …" ở đầu mỗi mục.
export function AccountTag({ name, accounts }) {
  if (!name) return null;
  return <span className="acct-tag" style={{ "--acct": accountColor(name, accounts) }}>{name}</span>;
}

export function Switch({ checked, onChange, title, label }) {
  return (
    <button type="button" role="switch" aria-checked={!!checked} title={title}
      className={`sw ${checked ? "sw-on" : ""}`}
      onClick={(e) => { e.stopPropagation(); onChange(!checked); }}>
      <i />{label ? <span>{label}</span> : null}
    </button>
  );
}

// warn: câu ngắn hiện ở lần bấm đầu khi việc này kéo theo chỗ khác ("gỡ khỏi 4 lệnh").
export function ConfirmButton({ onConfirm, icon: Icon = Trash2, className = "row-btn", label, warn = "" }) {
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), warn ? 5000 : 2500);
    return () => clearTimeout(t);
  }, [confirming]); // eslint-disable-line react-hooks/exhaustive-deps
  if (confirming) {
    return (
      <button type="button" className={`${className} confirm-active ${warn ? "confirm-warn" : ""}`}
        onClick={(e) => { e.stopPropagation(); onConfirm(); setConfirming(false); }}
        aria-label="Xác nhận xóa" title="Bấm lần nữa để xác nhận xóa">
        <Check size={13} />{warn ? ` ${warn}` : null}
      </button>
    );
  }
  return (
    <button type="button" className={className}
      onClick={(e) => { e.stopPropagation(); setConfirming(true); }} aria-label={label || "Xóa"}>
      <Icon size={13} />
    </button>
  );
}

export function DangerConfirmButton({ label, confirmLabel, onConfirm, disabled }) {
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 3000);
    return () => clearTimeout(t);
  }, [confirming]);
  return (
    <button type="button" className={`btn ${confirming ? "btn-danger" : "btn-ghost"}`} disabled={disabled}
      onClick={() => { if (confirming) { onConfirm(); setConfirming(false); } else setConfirming(true); }}>
      {confirming ? confirmLabel : label}
    </button>
  );
}

// Form thêm / sửa gập sẵn để danh sách không bị đẩy xuống. Mở khi bấm nút, khi đang sửa (`editKey`) hoặc khi chưa có mục nào
// (`always`); `count` đổi (vừa thêm hay xoá xong) thì gập lại. openFold(tên) mở từ trang khác, VD nút + cạnh ô chọn tài khoản.
let foldWanted = "";
export const openFold = (name) => { foldWanted = name; window.dispatchEvent(new CustomEvent("tj-fold", { detail: name })); };
export function FoldForm({ name, label, editKey, always, count, children }) {
  const [open, setOpen] = useState(() => foldWanted === name);
  const box = useRef(null);
  useEffect(() => {
    foldWanted = "";
    const onAsk = (e) => { if (e.detail === name) { foldWanted = ""; setOpen(true); } };
    window.addEventListener("tj-fold", onAsk);
    return () => window.removeEventListener("tj-fold", onAsk);
  }, [name]);
  const was = useRef(count);
  useEffect(() => { if (was.current !== count) { was.current = count; setOpen(false); } }, [count]);
  useEffect(() => { if ((open || editKey) && box.current) box.current.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [open, editKey]);
  if (!open && !editKey && !always) return <button type="button" className="btn btn-ghost fold-open" onClick={() => setOpen(true)}><Plus size={14} /> {label}</button>;
  return (
    <div className="account-form" ref={box}>
      {children}
      {!editKey && !always ? <button type="button" className="row-btn fold-x" onClick={() => setOpen(false)} title="Gập lại" aria-label="Gập lại"><X size={16} /></button> : null}
    </div>
  );
}

// Khối gập cuối trang, nhớ đang mở hay gập theo `id` trên thiết bị này.
export function Fold({ id, title, hint, children }) {
  const [open, setOpen] = useState(() => readLocalUi(`ovFold:${id}`, "0") === "1");
  const toggle = () => { const next = !open; setOpen(next); writeLocalUi(`ovFold:${id}`, next ? "1" : "0"); };
  return (
    <div className="ov-fold">
      <button type="button" className="ov-fold-btn" onClick={toggle} aria-expanded={open}>
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}<b>{title}</b><span>{hint}</span>
      </button>
      {open ? children : null}
    </div>
  );
}

export const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(2, 4)}` : "");

// Thanh ngang tính từ vạch 0, mọi dòng chung một thước nên so độ dài là so được R.
export function SignedBar({ value, min, max }) {
  const span = max - min || 1;
  const zero = (-min / span) * 100;
  const w = (Math.abs(value) / span) * 100;
  const neg = value < 0;
  const at = { "--l": `${neg ? zero - w : zero}%`, "--w": `${w}%`, "--z": `${zero}%` };
  return (
    <span className="perf-bar" style={at}>
      <span className="perf-bar-in">
        <i className={neg ? "neg" : "pos"} />
        <b className={neg ? "neg" : "pos"}>{fmtR(value)}</b>
      </span>
    </span>
  );
}

export function Meter({ ratio, tone }) {
  const w = Math.max(0, Math.min(1, ratio || 0)) * 100;
  return <div className="streak-meter"><span style={{ width: `${w}%`, background: tone === "win" ? WIN : tone === "warn" ? ACCENT : LOSS }} /></div>;
}

// Không truyền onChange = chỉ để xem (hộp chi tiết lệnh): rê chuột hay bấm không làm sao nhấp nháy.
export function StarRating({ value, onChange, size = 18 }) {
  const [hover, setHover] = useState(0);
  if (!onChange) {
    return (
      <span className="stars-view" role="img" aria-label={`${value || 0} trên 5 sao`}>
        {[1, 2, 3, 4, 5].map((n) => <Star key={n} size={size} color={value >= n ? "var(--accent)" : "var(--border)"} fill={value >= n ? "var(--accent)" : "none"} strokeWidth={1.5} />)}
      </span>
    );
  }
  return (
    <div style={{ display: "flex", gap: 4 }}>
      {[1, 2, 3, 4, 5].map((n) => {
        const filled = (hover || value) >= n;
        return (
          <button key={n} type="button" onClick={() => onChange(value === n ? 0 : n)}
            onMouseEnter={() => setHover(n)} onMouseLeave={() => setHover(0)}
            style={{ background: "none", border: "none", cursor: "pointer", padding: 2, lineHeight: 0 }}
            aria-label={`${n} sao`}>
            <Star size={size} color={filled ? "var(--accent)" : "var(--border)"} fill={filled ? "var(--accent)" : "none"} strokeWidth={1.5} />
          </button>
        );
      })}
    </div>
  );
}

// Ô gồm nhiều nút (Buy / Sell, sao, nhãn chọn): bấm vào CHỮ bên cạnh thì trình duyệt tự bấm hộ nút đầu tiên — đổi số liệu
// mà không hay (lệnh Sell thành Buy, 4 sao còn 1). Nhãn con bên trong (nút "Tải ảnh lên") thì để nguyên.
const noStrayPress = (e) => {
  const first = e.currentTarget.control;
  if (first && first.tagName === "BUTTON" && !e.target.closest("button, input, select, textarea, a") && e.target.closest("label") === e.currentTarget) e.preventDefault();
};

// Ô chữ lưu khi rời ô. Nơi khác vừa đổi thì ô hiện theo (trừ lúc đang gõ dở); không gõ gì mà rời ô thì không ghi lại chữ cũ.
export function BlurInput({ value, onSave, ...rest }) {
  const [text, setText] = useState(null); // null = không gõ dở
  const leave = () => { if (text !== null && text !== (value || "")) onSave(text); setText(null); };
  return <input {...rest} value={text === null ? value || "" : text} onChange={(e) => setText(e.target.value)} onBlur={leave} />;
}

export function Field({ label, children, hint, required, incomplete, flow }) {
  return (
    <label className="field" data-flow={flow} onClick={noStrayPress}>
      <span className="field-label">
        {label}{required ? <span className="req">*</span> : null}
        {incomplete ? <AlertCircle size={11} className="field-missing-icon" title="Chưa điền — đang ảnh hưởng tiến độ hoàn thành" /> : null}
      </span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

// Mọi chỗ hiện số "quy đổi USD" phải kèm cái này. Thiếu tỷ giá thì app quy 1:1 — 5 triệu VND
// cộng vào như 5 triệu USD mà không một dòng cảnh báo nào; đó là cách một báo cáo nói dối.
export function FxWarning({ resources, trades, what = "Con số quy đổi USD" }) {
  const missing = missingFxAccounts(resources, trades);
  if (!missing.length) return null;
  return (
    <p className="fx-warning">
      <ShieldAlert size={13} />
      <span>
        {what} bên dưới <b>chưa đáng tin</b>: {missing.map((m) => `${m.currency} (${m.accounts.join(", ")})`).join(" · ")}
        {" "}chưa có tỷ giá nên đang bị cộng thẳng như USD. Điền tỷ giá ở tab <b>Tài khoản</b>.
      </span>
    </p>
  );
}

// `groups` (tùy chọn) = { tên mục: tên nhóm } — có nhóm thì tách thành từng khối có tiêu đề.
export function ResourceSelect({ value, onChange, options, placeholder, groups }) {
  // Giá trị đã bị gỡ khỏi Tài nguyên vẫn nằm nguyên trong lệnh cũ. Không có option nào khớp thì
  // <select> hiện dòng đầu ("Chọn...") trong khi lệnh vẫn đang mang giá trị kia — nhìn như chưa
  // chọn, bấm lưu lại vẫn giữ nguyên. Hiện nó ra kèm ghi chú để thấy đúng thứ đang được lưu.
  const has = value !== "" && value !== null && value !== undefined;
  const stale = has && !(options || []).some((o) => String(o) === String(value));
  return (
    <select className="input" value={has ? value : ""} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder || "— Chọn —"}</option>
      {stale ? <option value={value}>{value} (đã gỡ khỏi Tài nguyên)</option> : null}
      {(() => {
        const g = groups ? groupResourceOptions(options, groups) : null;
        if (!g || !g.groups.length) return (options || []).map((o) => <option key={o} value={o}>{o}</option>);
        return [
          ...g.loose.map((o) => <option key={o} value={o}>{o}</option>),
          ...g.groups.map((grp) => (
            <optgroup key={`g:${grp.name}`} label={`── ${grp.name} ──`}>
              {grp.items.map((o) => <option key={o} value={o}>{o}</option>)}
            </optgroup>
          )),
        ];
      })()}
    </select>
  );
}

// Ô lọc chọn nhiều giá trị. Không dùng chip như các nơi khác vì hàng lọc có 13 ô — bung chip
// ra là vỡ hết lưới; nút thu gọn rồi mở bảng chọn ra mới giữ được đúng một dòng.
export function MultiFilterSelect({ value, onChange, options, placeholder, open: openProp, onOpenChange }) {
  // Đóng/mở do bên ngoài giữ khi có `onOpenChange`: hàng lọc có năm ô kiểu này, mỗi ô tự giữ
  // trạng thái thì mở được cả năm bảng chọn cùng lúc, chồng lên nhau.
  const [openSelf, setOpenSelf] = useState(false);
  const controlled = typeof onOpenChange === "function";
  const open = controlled ? !!openProp : openSelf;
  const setOpen = (v) => (controlled ? onOpenChange(v) : setOpenSelf(v));
  const ref = useRef(null);
  const selected = toFilterList(value);
  // Nhận cả mảng chuỗi lẫn mảng { value, depth, isGroup } để ô Tài khoản vẽ được cây nhóm.
  const list = (options || []).map((o) => (typeof o === "string" ? { value: o, depth: 0 } : o)).filter((o) => o && o.value);

  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  const toggle = (o) => onChange(setFilterList(selected.includes(o) ? selected.filter((x) => x !== o) : [...selected, o]));
  // Chọn hết cũng bằng không lọc gì — trả về rỗng để bộ lọc không bị tính là "đang lọc".
  const label = selected.length === 0 ? placeholder
    : selected.length === 1 ? selected[0]
    : `${placeholder}: ${selected.length} mục`;

  return (
    <div className="msel" ref={ref}>
      <button type="button" className={`input msel-btn ${selected.length ? "msel-on" : ""}`} onClick={() => setOpen(!open)}
        title={selected.length > 1 ? selected.join(", ") : undefined}>
        {selected.length === 1 && (list.find((o) => o.value === selected[0]) || {}).color
          ? <span className="acct-dot" style={{ background: list.find((o) => o.value === selected[0]).color }} /> : null}
        <span className="msel-label">{label}</span>
        <ChevronDown size={13} />
      </button>
      {open ? (
        <div className="msel-pop">
          {list.length === 0 ? <p className="empty-note" style={{ margin: 0 }}>Chưa có tùy chọn nào.</p> : null}
          {list.map((o) => (
            <button key={o.value} type="button" className={`msel-opt ${selected.includes(o.value) ? "msel-opt-on" : ""}`}
              style={o.depth ? { paddingLeft: 8 + o.depth * 14 } : undefined}
              title={o.isGroup ? `Nhóm tổng — chọn là lấy cả các tài khoản bên dưới` : undefined}
              onClick={() => toggle(o.value)}>
              <span className="msel-box">{selected.includes(o.value) ? <Check size={11} /> : null}</span>
              {o.color ? <span className="acct-dot" style={{ background: o.color }} /> : null}
              <span className="msel-opt-label">{o.value}</span>
              {o.isGroup ? <span className="msel-group-tag">nhóm</span> : null}
            </button>
          ))}
          {selected.length ? (
            <button type="button" className="msel-clear" onClick={() => onChange("")}>Bỏ chọn tất cả</button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function ChipSelect({ value, onChange, options, allowClear = true }) {
  if (!options || options.length === 0) return <p className="empty-note">Chưa có tùy chọn nào — thêm ở tab Tài nguyên.</p>;
  return (
    <div className="chip-group">
      {options.map((o) => {
        const active = value === o;
        return (
          <button
            key={o}
            type="button"
            className={`chip-btn ${active ? "chip-active" : ""}`}
            onClick={() => onChange(active && allowClear ? "" : o)}
          >
            {o}
          </button>
        );
      })}
    </div>
  );
}

export function MultiChipSelect({ value, onChange, options }) {
  const selected = value || [];
  const toggle = (o) => onChange(selected.includes(o) ? selected.filter((x) => x !== o) : [...selected, o]);
  if (!options || options.length === 0) return <p className="empty-note">Chưa có tùy chọn nào — thêm ở tab Tài nguyên.</p>;
  return (
    <div className="chip-group">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          className={`chip-btn ${selected.includes(o) ? "chip-active" : ""}`}
          onClick={() => toggle(o)}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

export function IdSelect({ value, onChange, items, placeholder }) {
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder || "— Chọn —"}</option>
      {items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
    </select>
  );
}

// Đọc số tiền gõ tay theo thói quen Việt — dùng chung cho mọi ô tiền (MoneyInput, Bậc vốn). Ô hiện
// "5.000.000" nên người dùng gõ lại đúng như thế; coi dấu chấm là thập phân thì "5.000.000" ra NaN,
// "2.400" ra 2,4. Luật:
// - có cả chấm lẫn phẩy → dấu đứng SAU CÙNG là thập phân ("1.234,5", "1,234.5" → 1234.5);
// - một loại dấu lặp lại → ngăn hàng nghìn ("5.000.000", "1,250,000");
// - một dấu duy nhất + đúng 3 chữ số sau nó, phía trước là 1–3 chữ số khác 0 → hàng nghìn
//   ("2.400", "25.400", "12,500"); còn lại là phần lẻ ("2,5", "0.5", "0.125", "1234.567").
// Trả null khi trống hoặc không phải số.
export function parseMoney(text) {
  let t = String(text ?? "").trim().replace(/[\s$₫+]/g, "");
  if (!t) return null;
  const neg = t.startsWith("-");
  if (neg) t = t.slice(1);
  if (!/^[\d.,]+$/.test(t) || !/\d/.test(t)) return null;
  const last = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
  if (last >= 0) {
    const sep = t[last];
    const head = t.slice(0, last);
    const tail = t.slice(last + 1);
    const mixed = head.includes(sep === "." ? "," : ".");
    const repeated = head.includes(sep);
    const headDigits = head.replace(/[.,]/g, "");
    const thousands = !mixed && tail.length === 3
      && (repeated || (/^\d{1,3}$/.test(head) && Number(head) > 0));
    t = thousands ? headDigits + tail : `${headDigits}.${tail}`;
  }
  const n = Number(t);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}
// Chữ hiện ra lúc bấm vào ô để sửa. Số đang lưu có đúng 3 chữ số lẻ ("2.125") mà hiện y nguyên thì
// gõ thêm một phím là bị đọc lại thành 2125 — thêm một số 0 ("2.1250") cho hết nhập nhằng.
export function moneyEditText(value) {
  if (value === "" || value === null || value === undefined) return "";
  const s = String(value);
  const n = Number(s);
  if (!Number.isFinite(n)) return s;
  return parseMoney(s) === n ? s : `${s}0`;
}

// Ô TIỀN (vốn, nạp/rút, lãi lỗ, phí, tỷ giá) — không dùng cho ô giá / khối lượng: "1.085" ở đây là 1085.
// Lúc đang gõ giữ nguyên chữ người dùng gõ (nháp), còn `onChange` luôn nhận chuỗi số chuẩn
// ("5000000", "1234.5") hoặc "" khi trống / chưa ra số — bên ngoài cứ Number() là đúng.
export function MoneyInput({ value, onChange, placeholder, className }) {
  const [text, setText] = useState(null); // null = không gõ, hiện số đã định dạng
  const sent = useRef("");
  // Giá trị bị đổi từ bên ngoài giữa lúc đang gõ (form nạp bản ghi khác, tự điền) → theo giá trị mới.
  useEffect(() => {
    if (text !== null && String(value ?? "") !== sent.current) { sent.current = String(value ?? ""); setText(moneyEditText(value)); }
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input
      type="text"
      inputMode="decimal"
      className={className || "input mono"}
      placeholder={placeholder}
      value={text !== null ? text : formatVN(value)}
      onFocus={() => { sent.current = String(value ?? ""); setText(moneyEditText(value)); }}
      onBlur={() => setText(null)}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^0-9.,-]/g, "");
        const n = parseMoney(raw);
        const out = n === null ? "" : String(n);
        setText(raw);
        if (out === String(value ?? "")) return;
        sent.current = out;
        onChange(out);
      }}
    />
  );
}

// Báo link ảnh dán trùng. App cấp chỉ mục mọi link đã lưu (LinkIndexProvider); mỗi form bọc trong
// LinkScope để (1) không tự báo trùng với chính bản ghi đang sửa và (2) bắt được hai ô trong cùng
// form dán cùng một link ngay cả khi chưa lưu.
// Form lệnh truyền thêm `symbol`: ảnh là chart của mã khác (đọc tên mã từ chính ảnh, xem lib/shotInfo.js) hay đang thuộc lệnh của
// mã khác thì báo đỏ, còn hai ô của chính lệnh đó chung một ảnh thì không báo (lệnh vào ra trong ngày hay chụp một tấm cho cả hai).
const LinkIndexContext = createContext(null);
export const LinkIndexProvider = LinkIndexContext.Provider;
const LinkScopeContext = createContext(null);
export function LinkScope({ owner, symbol, children }) {
  const slots = useRef(new Map());
  const [ver, setVer] = useState(0);
  const set = useCallback((id, key) => {
    const m = slots.current;
    if ((m.get(id) || "") === key) return;
    if (key) m.set(id, key); else m.delete(id);
    setVer((v) => v + 1);
  }, []);
  const owners = Array.isArray(owner) ? owner.join("|") : owner || "";
  const sym = symbol === undefined ? null : symbolStatKey(symbol);
  const value = useMemo(() => ({ owners: owners.split("|").filter(Boolean), sym, symbol, slots: slots.current, set, ver }), [owners, sym, symbol, set, ver]);
  return <LinkScopeContext.Provider value={value}>{children}</LinkScopeContext.Provider>;
}
function useLinkDup(link) {
  const index = useContext(LinkIndexContext);
  const scope = useContext(LinkScopeContext);
  const id = useId();
  const key = linkKey(link);
  const set = scope ? scope.set : null;
  useEffect(() => { if (set) set(id, key); }, [set, id, key]);
  useEffect(() => () => { if (set) set(id, ""); }, [set, id]);
  if (!key) return null;
  const inForm = scope && scope.sym === null ? [...scope.slots.entries()].some(([k, v]) => k !== id && v === key) : false;
  // Không có LinkScope thì không biết bản ghi nào đang sửa — báo trùng lúc đó dễ báo nhầm với chính nó.
  const others = scope ? linkUsedElsewhere(index, key, scope.owners) : [];
  const wrong = scope && scope.sym ? others.filter((e) => e.sym && e.sym !== scope.sym) : [];
  // Chính lệnh này (hoặc một lệnh cùng mã) đã lưu sẵn ảnh đó thì chưa biết bên nào nhầm, đừng khẳng định là của lệnh kia.
  const unsure = wrong.length > 0 && index.get(key).some((e) => e.sym === scope.sym || scope.owners.includes(e.owner));
  return inForm || others.length ? { inForm, others, wrong, unsure } : null;
}
// Ảnh đang dán là chart của mã nào (chỉ hỏi trong form lệnh). fits: true = đúng mã của lệnh, false = mã khác, null = chưa biết.
function useShot(link) {
  const scope = useContext(LinkScopeContext);
  const asked = scope && scope.sym !== null ? link : "";
  const [, redraw] = useState(0);
  useEffect(() => {
    const going = readShot(asked);
    if (!going) return undefined;
    let live = true;
    going.then(() => { if (live) redraw((n) => n + 1); });
    return () => { live = false; };
  }, [asked]);
  const shot = shotOf(asked);
  return { shot, symbol: scope ? scope.symbol : "", name: chartName(shot), fits: chartFits(scope && scope.symbol, shot) };
}
// Ảnh VỪA dán trong form lệnh (before = bản lúc mở form; ảnh nằm sẵn từ trước thì không hỏi nữa). Ô vào và ô thoát so theo từng ô:
// chép ảnh vào sang ô thoát cũng là vừa dán.
export function freshShots(t, before) {
  const was = before || {};
  const old = new Set(tradeImageShots(was).map((s) => linkKey(s.link)));
  return tradeImageShots(t).map((s) => ({ ...s, id: linkKey(s.link) }))
    .filter((s) => s.id && (s.key === "entry" || s.key === "exit" ? s.id !== linkKey(was[`${s.key}Link`]) : !old.has(s.id)));
}
const tooEarly = (slot) => (slot === "exit" ? "lúc đó chưa đóng lệnh" : "trước khi vào lệnh khá lâu");
// Ảnh vừa dán mà không hợp với lệnh, mỗi ảnh một câu: chart của mã khác, đang thuộc lệnh của mã khác, chụp lúc chưa đóng lệnh…
export function useOddShots() {
  const index = useContext(LinkIndexContext);
  return (t, before) => freshShots(t, before).flatMap((s) => {
    const shot = shotOf(s.link);
    const fits = chartFits(t.symbol, shot);
    const sym = symbolStatKey(t.symbol);
    const used = fits === null && sym ? linkUsedElsewhere(index, s.id, [`trade:${t.id}`]).find((e) => e.sym && e.sym !== sym) : null;
    const why = shot && shot.gone ? "không có trên TradingView"
      : fits === false ? `là chart ${chartName(shot)}, không phải ${canonicalSymbol(t.symbol)}`
      : used ? `đang là ảnh của ${used.symbol}, lệnh ${used.code}`
      : (s.key === "entry" || s.key === "exit") && shotEarly(shot, shotSince(t, s.key)) ? `chụp lúc ${shotClock(shot.at)}, ${tooEarly(s.key)}`
      : "";
    return why ? [{ id: s.id, say: `Ảnh "${s.label}" ${why}` }] : [];
  });
}
const MAX_DUP_SHOWN = 2;
const codesOf = (list) => [...new Set(list.map((e) => e.code))].map((c, i) => <Fragment key={c}>{i ? ", " : ""}<b>{c}</b></Fragment>);
function ImgNote({ bad, children }) {
  return <span className={`imglink-dup${bad ? " imglink-wrong" : ""}`}><AlertCircle size={13} /><span>{children}</span></span>;
}
function LinkDupNote({ dup, fits }) {
  if (dup.wrong.length) {
    const { symbol, sym } = dup.wrong[0];
    const codes = codesOf(dup.wrong.filter((e) => e.sym === sym));
    if (fits) return <ImgNote>Ảnh này đúng mã. Lệnh {codes} ({symbol}) cũng đang dán ảnh này, bên đó dán nhầm.</ImgNote>;
    return <ImgNote bad>Ảnh này {dup.unsure ? "cũng là ảnh" : "là"} của {symbol}, lệnh {codes}{dup.unsure ? ". Một bên dán nhầm." : ""}</ImgNote>;
  }
  const shown = dup.others.slice(0, MAX_DUP_SHOWN);
  const more = dup.others.length - shown.length;
  return (
    <ImgNote>
      {dup.inForm ? <b>Trùng với một ô ảnh khác ngay trong form này. </b> : null}
      {shown.length ? (
        <>Link này đã có ở {shown.map((e, i) => <Fragment key={`${e.owner}|${e.part}`}>{i ? ", " : ""}<b>{e.place}</b> ({e.part})</Fragment>)}{more ? ` và ${more} chỗ khác` : ""}. </>
      ) : null}
      Kiểm tra lại nếu không cố ý.
    </ImgNote>
  );
}
function ShotNotes({ look, dup, slot, since }) {
  const { shot, symbol, name, fits } = look;
  if (fits === false) {
    const home = dup ? dup.others.filter((e) => e.sym && chartFits(e.symbol, shot)) : [];
    return <ImgNote bad>Ảnh này là chart <b>{name}</b>, không phải <b>{canonicalSymbol(symbol)}</b>.{home.length ? <> Đang là ảnh của lệnh {codesOf(home)}.</> : null}</ImgNote>;
  }
  return (
    <>
      {shot && shot.gone ? <ImgNote bad>Link này không có ảnh trên TradingView.</ImgNote> : null}
      {shotEarly(shot, since) ? <ImgNote>Ảnh này chụp lúc <b>{shotClock(shot.at)}</b>, {tooEarly(slot)}.</ImgNote> : null}
      {dup ? <LinkDupNote dup={dup} fits={fits} /> : null}
    </>
  );
}

// since: ảnh chụp trước mốc này thì nhiều khả năng là ảnh khác (chỉ ô vào / ô thoát của lệnh, xem shotSince)
export function ImageOrLink({ link, image, onLinkChange, onImageChange, label, since }) {
  const dup = useLinkDup(link);
  const look = useShot(link);
  const [err, setErr] = useState("");
  const [linkPreviewFailed, setLinkPreviewFailed] = useState(false);
  const [hoverPreview, setHoverPreview] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [uploading, setUploading] = useState(false);
  // Tải ảnh mất vài giây; trong lúc chờ người dùng vẫn gõ / thêm ô khác nên form đã vẽ lại nhiều lần.
  // Gọi `onImageChange` của lúc BẮT ĐẦU tải là ghi đè bằng bản cũ — luôn gọi bản của lần vẽ mới nhất.
  const onImageChangeRef = useRef(onImageChange);
  onImageChangeRef.current = onImageChange;
  useEffect(() => setLinkPreviewFailed(false), [link]);
  useEffect(() => {
    if (!confirmDelete) return;
    const t = setTimeout(() => setConfirmDelete(false), 2000);
    return () => clearTimeout(t);
  }, [confirmDelete]);
  const handleFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    setErr("");
    setUploading(true);
    const res = await uploadImageFile(file);
    setUploading(false);
    if (res.error) { setErr(res.error); return; }
    onImageChangeRef.current(res.url);
  };
  const isUrl = link && /^https?:\/\//i.test(link.trim());
  const notLink = link && link.trim() && !isUrl && !/^data:image\//i.test(link.trim());
  return (
    <div className="imglink">
      <div className="imglink-row">
        <Link2 size={14} color="var(--text-dim)" />
        <input className="input input-inline" placeholder="Dán link TradingView / ảnh chụp màn hình"
          value={link} onChange={(e) => onLinkChange(e.target.value)} />
        {look.name ? (
          <span className={`shot-name${look.fits === false ? " shot-name-bad" : ""}`} title="Tên mã đọc từ chính ảnh này">
            {look.fits ? <Check size={12} /> : null}{look.name}
          </span>
        ) : null}
        {isUrl ? (
          <a className="link-preview-anchor" href={link} target="_blank" rel="noopener noreferrer"
            onMouseEnter={() => setHoverPreview(true)} onMouseLeave={() => setHoverPreview(false)}>
            <ImageIcon size={15} color="var(--accent)" />
            {hoverPreview ? (
              <div className="link-preview-popup">
                {linkPreviewFailed ? (
                  <p className="link-preview-fallback">Không xem trước được ảnh này (trang có thể chặn nhúng ảnh) — bấm để mở link gốc.</p>
                ) : (
                  <img src={imageFromLink(link) || link} alt={label} onError={() => setLinkPreviewFailed(true)} />
                )}
              </div>
            ) : null}
          </a>
        ) : null}
      </div>
      <div className="imglink-row">
        <label className={`upload-btn ${uploading ? "upload-btn-busy" : ""}`}>
          <ImagePlus size={14} /><span>{uploading ? "Đang tải lên..." : image ? "Đổi ảnh" : "Tải ảnh lên"}</span>
          <input type="file" accept="image/*" style={{ display: "none" }} disabled={uploading} onChange={handleFile} />
        </label>
        {image ? (
          <div className="thumb-wrap">
            <a href={image} target="_blank" rel="noopener noreferrer"><img src={image} alt={label} className="thumb" /></a>
            <button type="button" className={`thumb-x ${confirmDelete ? "confirm-active" : ""}`}
              onClick={() => { if (confirmDelete) { onImageChange(""); setConfirmDelete(false); } else setConfirmDelete(true); }}
              title={confirmDelete ? "Bấm lần nữa để xóa" : "Xóa ảnh"}>
              {confirmDelete ? <Check size={12} /> : <X size={12} />}
            </button>
          </div>
        ) : null}
      </div>
      {notLink ? <span className="error-text">"{link.trim().slice(0, 40)}" không phải link ảnh. Link phải bắt đầu bằng https://</span> : null}
      <ShotNotes look={look} dup={dup} slot={label} since={since} />
      {err ? <span className="error-text">{err}</span> : null}
    </div>
  );
}

// Ô Symbol dùng chung cho mọi form ngoài form lệnh (miss, skip, biến thể, bài học): rời ô là tự
// chuẩn hoá y như ô Symbol của lệnh — "usdchf" → "USD/CHF", gõ Telex thì dịch ngược, mã đã từng
// dùng thì theo đúng cách viết cũ. Không sửa lúc đang gõ: bộ gõ tiếng Việt còn giữ chữ trong bộ nhớ.
export function SymbolInput({ value, onChange, known, listId, placeholder = "VD: XAUUSD, HPG..." }) {
  const knownSet = useMemo(() => new Set((known || []).filter(Boolean).map((x) => String(x).toUpperCase())), [known]);
  // Gợi ý theo cách viết chuẩn: bản ghi cũ "USDCHF" không được mọc thêm một gợi ý thứ hai cạnh "USD/CHF".
  const options = useMemo(() => [...new Set([...knownSet].map((x) => canonicalSymbol(x, knownSet)).filter(Boolean))].sort(), [knownSet]);
  const fix = () => canonicalSymbol(value, knownSet);
  return (
    <>
      <input className="input" list={listId} value={value || ""} placeholder={placeholder}
        onChange={(e) => onChange(e.target.value.toUpperCase())}
        onBlur={() => { const c = fix(); if (c !== value) onChange(c); }} />
      {looksTelexed(value) ? (
        <span className="field-hint telex-note">
          Bộ gõ tiếng Việt đang bật — rời ô này sẽ tự sửa thành <b className="mono">{fix()}</b>.
        </span>
      ) : null}
      <datalist id={listId}>{options.map((x) => <option key={x} value={x} />)}</datalist>
    </>
  );
}

export function MultiImageOrLink({ items, onChange, label, max = 4 }) {
  const list = items && items.length ? items : [{ link: "", image: "" }];
  // Ảnh tải xong phải đắp vào danh sách MỚI NHẤT, không phải danh sách của lúc bắt đầu tải — không
  // thì ô vừa thêm / link vừa dán ở ô khác trong lúc chờ bị mất.
  const latest = useRef({ list, onChange });
  latest.current = { list, onChange };
  const setItem = (i, patch) => latest.current.onChange(latest.current.list.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));
  const addSlot = () => { if (list.length < max) onChange([...list, { link: "", image: "" }]); };
  const removeSlot = (i) => { const next = list.filter((_, idx) => idx !== i); onChange(next.length ? next : [{ link: "", image: "" }]); };
  return (
    <div className="multi-imglink">
      {list.map((it, i) => (
        <div key={i} className="multi-imglink-slot">
          <div className="multi-imglink-slot-head">
            <span className="field-hint" style={{ margin: 0 }}>Ảnh/link {i + 1}</span>
            {list.length > 1 ? (
              <ConfirmButton onConfirm={() => removeSlot(i)} icon={X} label="Xóa ảnh/link này" />
            ) : null}
          </div>
          <ImageOrLink
            link={it.link}
            image={it.image}
            onLinkChange={(v) => setItem(i, { link: v })}
            onImageChange={(v) => setItem(i, { image: v })}
            label={`${label}-${i}`}
          />
        </div>
      ))}
      {list.length < max ? (
        <button type="button" className="btn btn-ghost multi-imglink-add" onClick={addSlot}>
          <ImagePlus size={14} /> Thêm ảnh/link ({list.length}/{max})
        </button>
      ) : (
        <p className="field-hint" style={{ margin: 0 }}>Đã đạt tối đa {max} ảnh/link.</p>
      )}
    </div>
  );
}

export function ChecklistEditor({ items, onChange, placeholder }) {
  const list = items || [];
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (!v) return;
    onChange([...list, v]);
    setDraft("");
  };
  const removeAt = (i) => onChange(list.filter((_, idx) => idx !== i));
  const updateAt = (i, v) => onChange(list.map((it, idx) => (idx === i ? v : it)));
  return (
    <div className="checklist-editor">
      {list.map((it, i) => (
        <div key={i} className="checklist-editor-row">
          <span className="mono" style={{ color: "var(--text-dim)", fontSize: 11.5, minWidth: 16 }}>{i + 1}.</span>
          <input className="input input-inline" value={it} onChange={(e) => updateAt(i, e.target.value)} />
          <button type="button" className="row-btn" onClick={() => removeAt(i)} aria-label="Xóa mục checklist"><X size={13} /></button>
        </div>
      ))}
      <div className="checklist-editor-row">
        <span className="mono" style={{ color: "var(--text-dim)", fontSize: 11.5, minWidth: 16 }}>{list.length + 1}.</span>
        <input className="input input-inline" value={draft} placeholder={placeholder || "Thêm mục checklist..."}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <button type="button" className="row-btn" onClick={add} aria-label="Thêm mục checklist"><Plus size={13} /></button>
      </div>
    </div>
  );
}

// `collapsible` dành cho các mục không bắt buộc: form đã dài nên mặc định gấp lại,
// nhưng lệnh nào đã có dữ liệu trong đó thì mở sẵn để không giấu mất thứ đã điền.
export function Section({ id, num, title, subtitle, children, optional, collapsible, defaultOpen, badge }) {
  const [open, setOpen] = useState(!collapsible || !!defaultOpen);
  const shown = !collapsible || open;
  const Head = collapsible ? "button" : "div";
  return (
    <div id={id} className={`section ${optional ? "section-optional" : ""} ${collapsible && !open ? "section-closed" : ""}`}>
      <Head type={collapsible ? "button" : undefined} className="section-head"
        onClick={collapsible ? () => setOpen((v) => !v) : undefined}
        aria-expanded={collapsible ? open : undefined}>
        <span className="section-num">{num}</span>
        <span className="section-titles">
          <span className="section-title">{title}{optional ? <span className="section-optional-tag">Không bắt buộc</span> : null}</span>
          {subtitle ? <span className="section-sub">{subtitle}</span> : null}
        </span>
        {collapsible && !open && badge ? <span className="section-badge">{badge}</span> : null}
        {collapsible ? <ChevronDown size={16} className={`section-caret ${open ? "section-caret-open" : ""}`} /> : null}
      </Head>
      {shown ? <div className="section-body">{children}</div> : null}
    </div>
  );
}

export function StatCard({ label, value, tone, sub }) {
  return (
    <div className="stat-card">
      <span className="stat-label">{label}</span>
      <span className={`stat-value ${tone || ""}`}>{value}</span>
      {sub ? <span className="stat-sub">{sub}</span> : null}
    </div>
  );
}

export function ChartCard({ title, subtitle, children, height = 220, legend }) {
  return (
    <div className="chart-card">
      <div className="chart-head">
        <span className="chart-title">{title}</span>
        {subtitle ? <span className="chart-sub">{subtitle}</span> : null}
      </div>
      <div style={{ width: "100%", height }}>{children}</div>
      {legend ? <ChartLegend items={legend} /> : null}
    </div>
  );
}

export function ChartLegend({ items }) {
  return (
    <div className="chart-legend">
      {items.map((it, i) => (
        <span className="chart-legend-item" key={i}>
          <span className="chart-legend-dot" style={{ background: it.color }} />
          {it.label}
        </span>
      ))}
    </div>
  );
}

// `prose` cho các ô bạn gõ thành đoạn: nhận xét, lý do vào lệnh, cảm nghĩ. Kiểu một dòng
// Ghi chú có danh sách "1." / "•" / "-": mỗi mục một hàng, dòng dài tự canh thẳng dưới chữ (không chạy
// về sát mép), mục con lùi đúng cấp; "---" thành đường kẻ. Không có gì như vậy thì trả nguyên chữ —
// chỗ đang hiện gì vẫn y vậy. Có `onChange` thì ô tích ☐/☑ bấm được và lưu luôn.
export function NoteText({ text, onChange }) {
  const s = text === null || text === undefined ? "" : String(text);
  const lines = s.split("\n");
  if (!lines.some((l) => parseItem(l) || isRuleLine(l))) return s;
  const toggle = (k, it) => {
    const next = [...lines];
    next[k] = next[k].replace(/[☐☑]/, it.mark === "☑" ? "☐" : "☑");
    onChange(next.join("\n"));
  };
  const out = [];
  let stack = [];
  let level = -1; // cấp của mục gần nhất; -1 = đang ngoài danh sách
  lines.forEach((line, k) => {
    const it = parseItem(line);
    if (it) {
      const d = it.indent.length;
      if (level < 0) stack = [];
      while (stack.length && stack[stack.length - 1] > d) stack.pop();
      if (!stack.length || stack[stack.length - 1] < d) stack.push(d);
      level = stack.length - 1;
      const check = it.mark === "☐" || it.mark === "☑";
      const mark = it.num !== null ? `${it.num}${it.sep}` : it.mark === "*" ? "•" : it.mark;
      out.push(
        <span key={k} className={`nt-li ${it.mark === "☑" ? "nt-done" : ""}`} style={{ "--lvl": level }}>
          {check && onChange ? (
            <button type="button" className="nt-mark nt-check" title={it.mark === "☑" ? "Bỏ tích" : "Tích xong"}
              onClick={(e) => { e.stopPropagation(); toggle(k, it); }}>{mark}</button>
          ) : (
            <span className={`nt-mark ${it.num === null ? "nt-dot" : ""} ${check ? "nt-check" : ""}`}>{mark}</span>
          )}
          <span className="nt-body">{it.text}</span>
        </span>
      );
    } else if (isRuleLine(line)) {
      level = -1;
      out.push(<span key={k} className="nt-hr" role="separator" />);
    } else if (level >= 0 && /^\s+\S/.test(line)) {
      out.push(<span key={k} className="nt-cont" style={{ "--lvl": level }}>{line.trim()}</span>);
    } else {
      if (!line.trim() || !/^\s/.test(line)) level = -1;
      out.push(<span key={k} className="nt-line">{line || "\u200b"}</span>);
    }
  });
  return <>{out}</>;
}

// canh phải + font mono là dành cho SỐ — với văn xuôi nó nuốt luôn dấu xuống dòng, ép chữ
// vào nửa bề rộng và đọc như bảng tính. Ô trống vẫn về kiểu một dòng cho gọn.
export function DetailRow({ label, value, tone, prose, onChange }) {
  const empty = value === "" || value === null || value === undefined;
  if (prose && !empty) {
    return (
      <div className="detail-row detail-row-prose">
        <span>{label}</span>
        <span className={`detail-prose ${tone || ""}`}>{typeof value === "string" ? <NoteText text={value} onChange={onChange} /> : value}</span>
      </div>
    );
  }
  return (
    <div className="detail-row">
      <span>{label}</span>
      <span className={`mono ${tone || ""}`}>{empty ? "—" : value}</span>
    </div>
  );
}

export function DetailGroup({ title, children, className }) {
  return (
    <div className={`detail-group ${className || ""}`}>
      <h4 className="detail-group-title">{title}</h4>
      <div className="detail-rows">{children}</div>
    </div>
  );
}

export function CompletionBar({ done, total, percent, label = "Tiến độ hoàn thành", missing, sticky, action }) {
  const tone = percent >= 80 ? "high" : percent >= 40 ? "mid" : "low";
  return (
    <div className={`completion-bar completion-${tone} ${sticky ? "completion-bar-sticky" : ""}`}>
      <div className="completion-bar-head">
        <span className="completion-bar-label">{label}</span>
        {action}
        <span className="completion-bar-value mono">{percent}%{typeof total === "number" ? ` · ${done}/${total} mục` : ""}</span>
      </div>
      <div className="completion-bar-track">
        <div className="completion-bar-fill" style={{ width: `${percent}%` }} />
      </div>
      {missing && missing.length > 0 ? (
        <div className="completion-missing">
          {missing.map((m) => (
            <span key={m} className="completion-missing-chip"><AlertCircle size={11} /> {m}</span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function RiskAlertBanner({ alerts }) {
  if (!alerts || alerts.length === 0) return null;
  return (
    <div className="risk-alert-banner">
      <ShieldAlert size={18} />
      <div className="risk-alert-body">
        <span className="risk-alert-title">Cảnh báo giảm risk — {alerts.length} tài khoản cần chú ý</span>
        {alerts.map((a) => (
          <p key={a.accountName} className="risk-alert-line">
            <strong>{a.accountName}:</strong> {a.reasons.join(" · ")}. Cân nhắc giảm khối lượng/risk cho các lệnh tiếp theo.
          </p>
        ))}
      </div>
    </div>
  );
}

export function SloganBar({ slogan, onChange, onNavigate }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(slogan || "");
  const startEdit = (e) => { e.stopPropagation(); setDraft(slogan || ""); setEditing(true); };
  const save = () => { onChange(draft.trim()); setEditing(false); };
  if (editing) {
    return (
      <div className="slogan-bar slogan-bar-edit">
        <input
          className="input"
          value={draft}
          autoFocus
          placeholder="Nhập phương châm giao dịch của bạn..."
          onChange={(e) => setDraft(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setEditing(false); }}
        />
        <button type="button" className="row-btn slogan-save-btn" onClick={(e) => { e.stopPropagation(); save(); }}><Check size={14} /></button>
      </div>
    );
  }
  return (
    <button type="button" className="slogan-bar" onClick={onNavigate} title="Bấm để xem Nguyên tắc giao dịch">
      <span>{slogan ? slogan : "Bấm để thêm phương châm giao dịch của bạn..."}</span>
      <span className="slogan-edit-btn" onClick={startEdit} title="Sửa phương châm"><Pencil size={13} /></span>
    </button>
  );
}

// Mở form thêm mới là gõ được ngay, khỏi phải rê chuột bấm vào ô đầu tiên. Chỉ đặt con trỏ khi ô
// chữ ĐẦU TIÊN còn trống — tức là form thêm mới; mở form sửa thì ô đó đã có chữ nên để yên, không
// vô tình gõ đè. Ô có `data-autofocus` thì được ưu tiên. Bỏ qua trên điện thoại / máy tính bảng:
// bật bàn phím ảo lên che nửa form khi mới chỉ định xem là khó chịu.
const TEXT_FIELDS = "input:not([type]), input[type=text], input[type=search], input[type=number], input[type=url], textarea";
export function focusFirstField(root) {
  if (!root) return;
  if (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) return;
  const active = document.activeElement;
  if (active && active !== document.body && root.contains(active)) return;
  const usable = (el) => el && !el.disabled && !el.readOnly && el.offsetParent !== null;
  const el = [...root.querySelectorAll("[data-autofocus]")].find(usable)
    || [...root.querySelectorAll(TEXT_FIELDS)].find(usable);
  if (el && !el.value) el.focus({ preventScroll: true });
}
export function useAutoFocus(ref) {
  useEffect(() => {
    const t = setTimeout(() => focusFirstField(ref.current), 0);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

// Hộp form nào đang có chữ gõ dở (chưa lưu). Bên ngoài (nút Back) hỏi `formModalDirty()` trước khi
// đóng hộp thay người dùng; hộp đóng lại (lưu xong / bỏ) là tự gỡ khỏi đây.
const dirtyModals = new Set();
export function formModalDirty() { return dirtyModals.size > 0; }

// Có bản viết dở từ lần trước (lib/formDraft.js): mời lấy lại, không tự ý đổ vào ô.
export function DraftStrip({ draft }) {
  if (!draft || !draft.found) return null;
  const at = new Date(draft.found.at);
  const text = draftText(draft.found.form).replace(/\s+/g, " ");
  return (
    <div className="draft-banner">
      <History size={16} />
      <span>
        Có <b>bản viết dở</b> lúc {at.toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}: “{text.length > 90 ? `${text.slice(0, 90)}…` : text}”
      </span>
      <button type="button" className="btn btn-primary" onClick={draft.restore}>Lấy lại</button>
      <button type="button" className="btn btn-ghost" onClick={draft.drop}>Bỏ</button>
    </div>
  );
}

// `linkOwner`: bản ghi form đang sửa (VD "missed:<id>") — để ô dán link không báo trùng với chính nó.
export function FormModal({ title, onClose, children, linkOwner, draft }) {
  const bodyRef = useRef(null);
  useAutoFocus(bodyRef);
  // Đã gõ / chọn / tải ảnh trong hộp mà bấm X là mất hết, không hỏi một câu. Bắt mọi sự kiện gõ nổi
  // lên từ các ô bên trong; đã gõ thì X phải bấm hai lần. Nút Lưu / Hủy của form gọi thẳng hàm đóng
  // của trang nên không bị hỏi.
  const token = useRef({});
  const [asking, setAsking] = useState(false);
  const markDirty = () => { dirtyModals.add(token.current); };
  useEffect(() => { const t = token.current; return () => { dirtyModals.delete(t); }; }, []);
  useEffect(() => {
    if (!asking) return;
    const t = setTimeout(() => setAsking(false), 3000);
    return () => clearTimeout(t);
  }, [asking]);
  const close = () => {
    if (dirtyModals.has(token.current) && !asking) { setAsking(true); return; }
    onClose();
  };
  return (
    <div className="modal-backdrop">
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 style={{ margin: 0 }}>{title}</h3>
          {asking ? (
            <button type="button" className="btn btn-danger modal-close-ask" onClick={close} title="Phần đang gõ chưa được lưu">Bấm lần nữa để bỏ phần đang gõ</button>
          ) : (
            <button type="button" className="row-btn" onClick={close} aria-label="Đóng"><X size={18} /></button>
          )}
        </div>
        {draft && draft.found ? <div className="modal-draft"><DraftStrip draft={draft} /></div> : null}
        <div className="modal-body" ref={bodyRef} onInput={markDirty} onChange={markDirty}>{linkOwner ? <LinkScope owner={linkOwner}>{children}</LinkScope> : children}</div>
      </div>
    </div>
  );
}
