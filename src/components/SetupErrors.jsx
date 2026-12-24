import { useEffect, useMemo, useRef, useState } from "react";
import { useNavTab } from "../lib/useBackNav.js";
import { ArrowDown, ArrowUp, Bug, Check, ClipboardPaste, Copy, CornerDownRight, GripVertical, Image as ImageIcon, Pencil, Plus, Undo2, X } from "lucide-react";
import { ConfirmButton, MultiImageOrLink, ShotGallery, StatCard } from "./ui.jsx";
import { emptySetupError, errorLabel, fmt, fmtR, moveSetupError, moveSetupErrorTo, nextOrder, SETUP_ERROR_MAX_IMAGES, setupErrorGroupKey, setupErrorImages, setupErrorStats, sortSetupErrors, stripSetupError, uid } from "../lib/helpers.js";

const SHARED = "__chung__";
const SHARED_LABEL = "Chung (mọi setup)";

// Setup nào cũng phải hiện ra, kể cả setup đã bị xóa khỏi Tài nguyên mà bộ lỗi còn treo lại —
// không thì cả bộ lỗi đó biến mất khỏi màn hình và không còn cách nào sửa.
function setupNames(resources, errors) {
  const set = new Set((resources.setups || []).filter(Boolean));
  (errors || []).forEach((e) => { if (e.setup) set.add(e.setup); });
  return Array.from(set);
}

function SetupPicker({ names, value, onChange }) {
  return (
    <div className="chip-group" style={{ marginBottom: 12 }}>
      <button type="button" className={`chip-btn ${value === "" ? "chip-active" : ""}`} onClick={() => onChange("")}>Tất cả setup</button>
      {names.map((n) => (
        <button key={n} type="button" className={`chip-btn ${value === n ? "chip-active" : ""}`} onClick={() => onChange(n)}>{n}</button>
      ))}
      <button type="button" className={`chip-btn ${value === SHARED ? "chip-active" : ""}`} onClick={() => onChange(SHARED)}>{SHARED_LABEL}</button>
    </div>
  );
}

// ───── Copy / dán lỗi giữa các setup (18/12/2026) ─────
// Bộ lỗi nhiều setup giống nhau: sửa xong một setup → "Copy cả bộ" (hoặc copy từng lỗi) → chọn setup khác → "Dán".
// Bản copy giữ trong localStorage (đổi setup, tải lại trang vẫn còn). Chỉ chép tên, mô tả, ảnh; mục con đi theo mục cha.
// Dán: lỗi trùng tên (không phân biệt hoa thường) đã có ở setup đích thì bỏ qua, nhưng mục con còn thiếu vẫn được thêm vào.
const CLIP_KEY = "setupErrorClipboard";
const readClip = () => { try { const c = JSON.parse(localStorage.getItem(CLIP_KEY) || "null"); return c && Array.isArray(c.items) && c.items.length ? c : null; } catch { return null; } };
const writeClip = (c) => { if (c && c.items.length) localStorage.setItem(CLIP_KEY, JSON.stringify(c)); else localStorage.removeItem(CLIP_KEY); };
const sameName = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
const bare = (e) => ({ name: e.name, note: e.note || "", ...(Array.isArray(e.images) && e.images.length ? { images: e.images } : {}) });

// Một lỗi (kèm các mục con) → dạng copy. Mục con copy lẻ thì nhớ tên mục cha để dán vào đúng chỗ.
function packError(all, e) {
  const parent = e.parentId ? all.find((x) => x && x.id === e.parentId) : null;
  if (parent) return { ...bare(parent), kids: [bare(e)], onlyKids: true };
  return { ...bare(e), kids: sortSetupErrors(all.filter((x) => x && x.parentId === e.id)).map(bare) };
}
function mergeClip(items, add) {
  const out = items.map((x) => ({ ...x, kids: [...(x.kids || [])] }));
  for (const a of add) {
    const hit = out.find((x) => sameName(x.name, a.name));
    if (!hit) { out.push({ ...a, kids: [...(a.kids || [])] }); continue; }
    if (hit.onlyKids && !a.onlyKids) Object.assign(hit, bare(a), { onlyKids: false });
    for (const k of a.kids || []) if (!hit.kids.some((x) => sameName(x.name, k.name))) hit.kids.push(k);
  }
  return out;
}
const clipCount = (c) => (c ? c.items.reduce((n, x) => n + (x.onlyKids ? 0 : 1) + (x.kids || []).length, 0) : 0);

function pasteErrors(all, target, clip) {
  const next = [...all];
  const ids = new Set(next.map((e) => e && e.id));
  const roots = () => next.filter((e) => (e.setup || "") === target && (!e.parentId || !ids.has(e.parentId)));
  let added = 0, skipped = 0;
  for (const it of clip.items) {
    let parent = roots().find((e) => sameName(e.name, it.name));
    if (!parent) {
      parent = { ...emptySetupError(target), ...bare(it), id: uid(), order: nextOrder(roots()) };
      next.push(parent); ids.add(parent.id); added++;
    } else if (!it.onlyKids) skipped++;
    for (const k of it.kids || []) {
      const kids = next.filter((e) => e.parentId === parent.id);
      if (kids.some((e) => sameName(e.name, k.name))) { skipped++; continue; }
      next.push({ ...emptySetupError(target, parent.id), ...bare(k), id: uid(), order: nextOrder(kids) });
      added++;
    }
  }
  return { items: next, added, skipped };
}

function ClipBar({ clip, target, targetLabel, canPaste, ownCount, onCopyAll, onPaste, onClear, undo, onUndo, msg }) {
  const n = clipCount(clip);
  return (
    <div className="err-clip">
      {canPaste ? (
        <button type="button" className="btn btn-ghost btn-xs" onClick={onCopyAll} disabled={!ownCount}
          title="Chép mọi lỗi (kèm mục con, mô tả, ảnh) của setup này để dán sang setup khác">
          <Copy size={12} /> Copy cả bộ lỗi ({ownCount})
        </button>
      ) : null}
      {clip ? (
        <span className="err-clip-held">
          📋 Đang giữ <b>{n} lỗi</b>{clip.from ? <> từ <b>{clip.from}</b></> : null}
          <span className="err-clip-names">{clip.items.map((x) => x.name).join(" · ")}</span>
        </span>
      ) : <span className="field-hint" style={{ margin: 0 }}>Bấm <Copy size={11} style={{ verticalAlign: -1 }} /> ở từng lỗi hoặc "Copy cả bộ", rồi sang setup khác bấm Dán.</span>}
      <span style={{ flex: 1 }} />
      {clip && canPaste ? (
        <button type="button" className="btn btn-primary btn-xs" onClick={onPaste} title={`Dán vào ${targetLabel} — lỗi trùng tên đã có thì bỏ qua`}>
          <ClipboardPaste size={12} /> Dán vào {targetLabel}
        </button>
      ) : null}
      {clip ? <button type="button" className="btn btn-ghost btn-xs" onClick={onClear}><X size={12} /> Bỏ bản copy</button> : null}
      {msg ? <span className="err-clip-msg">{msg}</span> : null}
      {undo && undo.target === target ? <button type="button" className="btn btn-ghost btn-xs" onClick={onUndo}><Undo2 size={12} /> Hoàn tác lần dán</button> : null}
    </div>
  );
}

// Kéo thả dùng chung cho cả danh sách: mục đang kéo + mục đang rê qua. Chỉ thả được trong cùng nhóm
// (cùng setup, cùng mục cha) — kéo mục con sang mục cha khác thì không làm gì.
export function errorShots(item) {
  return setupErrorImages(item).map((x, i) => ({ key: `${item.id}-${i}`, label: item.name, link: x.link || "", image: x.image || "" }));
}

function ErrorRow({ item, usedCount, inUse = usedCount, showSetup, rank, canUp, canDown, onMove, onSave, onRemove, onAddChild, child, label, drag, onCopy, copied }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(item.name);
  const [note, setNote] = useState(item.note || "");
  const [images, setImages] = useState(item.images || []);
  const [showShots, setShowShots] = useState(false);
  const shots = errorShots(item);
  const start = () => { setName(item.name); setNote(item.note || ""); setImages(item.images || []); setEditing(true); };
  const save = () => {
    const v = name.trim();
    if (v) {
      const imgs = (images || []).filter((x) => x && (x.link || x.image));
      const next = { ...item, name: v, note: note.trim() };
      if (imgs.length) next.images = imgs; else delete next.images;
      const was = (item.images || []).filter((x) => x && (x.link || x.image));
      if (v !== item.name || next.note !== (item.note || "") || JSON.stringify(imgs) !== JSON.stringify(was)) onSave(next);
    }
    setEditing(false);
  };
  // Đang sửa mà bấm sang setup khác hay trang khác thì lưu luôn, như mọi ô khác trong app. Bấm Huỷ thì thôi.
  const onLeave = useRef(null);
  onLeave.current = editing ? save : null;
  useEffect(() => () => { if (onLeave.current) onLeave.current(); }, []);

  if (editing) {
    return (
      <div className={`err-edit-box ${child ? "err-child" : ""}`}>
        <div className="resource-item err-item-edit">
          <input className="input input-inline" value={name} autoFocus onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()} placeholder="Tên lỗi" />
          <input className="input input-inline" value={note} onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()} placeholder="Mô tả ngắn (không bắt buộc)" />
          <span style={{ display: "flex", gap: 4 }}>
            <button type="button" className="row-btn" onClick={save} aria-label="Lưu"><Check size={13} /></button>
            <button type="button" className="row-btn" onClick={() => setEditing(false)} aria-label="Hủy"><X size={13} /></button>
          </span>
        </div>
        <div className="err-edit-imgs">
          <span className="field-hint" style={{ margin: 0 }}>Ảnh / link minh hoạ — chụp đúng chỗ bị lỗi để lần sau nhìn là nhận ra (link TradingView tự hiện ảnh).</span>
          <MultiImageOrLink items={images} onChange={setImages} label={`err-${item.id}`} max={SETUP_ERROR_MAX_IMAGES} />
          <span className="err-edit-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(false)}>Huỷ</button>
            <button type="button" className="btn btn-primary" onClick={save}><Check size={13} /> Lưu</button>
          </span>
        </div>
      </div>
    );
  }
  const groupKey = setupErrorGroupKey(item);
  const canDrag = !!(drag && onMove);
  const over = canDrag && drag.over === item.id && drag.dragging && drag.dragging.id !== item.id && drag.dragging.group === groupKey;
  return (
    <>
      <div className={`resource-item ${child ? "err-child" : ""} ${canDrag ? "resource-item-draggable" : ""} ${over ? "resource-item-dragover" : ""} ${drag && drag.dragging && drag.dragging.id === item.id ? "is-dragging" : ""}`}
        draggable={canDrag}
        onDragStart={canDrag ? (e) => { e.stopPropagation(); e.dataTransfer.effectAllowed = "move"; drag.start({ id: item.id, group: groupKey }); } : undefined}
        onDragOver={canDrag ? (e) => { if (drag.dragging && drag.dragging.group === groupKey) { e.preventDefault(); e.stopPropagation(); if (drag.over !== item.id) drag.setOver(item.id); } } : undefined}
        onDragLeave={canDrag ? () => { if (drag.over === item.id) drag.setOver(null); } : undefined}
        onDrop={canDrag ? (e) => { e.preventDefault(); e.stopPropagation(); drag.drop(item.id); } : undefined}
        onDragEnd={canDrag ? () => drag.end() : undefined}>
        {canDrag ? <span className="drag-handle" title="Kéo để đổi thứ tự"><GripVertical size={14} /></span> : null}
        <span className="err-rank">{child ? <CornerDownRight size={12} /> : rank}</span>
        <span style={{ flex: 1, cursor: "text", minWidth: 0 }} onClick={start}>
          <b>{label || item.name}</b>
          {showSetup ? <span className="err-note"> · {item.setup || "chung"}</span> : null}
          {item.note ? <span className="err-note"> — {item.note}</span> : null}
        </span>
        {shots.length ? (
          <button type="button" className={`row-btn err-img-btn ${showShots ? "is-on" : ""}`} onClick={() => setShowShots((v) => !v)} title="Xem ảnh minh hoạ">
            <ImageIcon size={13} /> {shots.length}
          </button>
        ) : null}
        <span className="err-used">{usedCount ? `${usedCount} lệnh` : "chưa dùng"}</span>
        <span style={{ display: "flex", gap: 4 }}>
          {onMove ? (
            <>
              <button type="button" className="row-btn" disabled={!canUp} onClick={() => onMove(item.id, -1)}
                title="Đưa lên trên" aria-label="Đưa lên trên"><ArrowUp size={13} /></button>
              <button type="button" className="row-btn" disabled={!canDown} onClick={() => onMove(item.id, 1)}
                title="Đưa xuống dưới" aria-label="Đưa xuống dưới"><ArrowDown size={13} /></button>
            </>
          ) : null}
          {onAddChild ? (
            <button type="button" className="row-btn" onClick={() => onAddChild(item)} title="Thêm mục con (VD Sai xu hướng › Ngược D1)" aria-label="Thêm mục con"><Plus size={13} /></button>
          ) : null}
          {onCopy ? (
            <button type="button" className={`row-btn ${copied ? "is-on" : ""}`} onClick={() => onCopy(item)}
              title={copied ? "Đã có trong bản copy" : child ? "Copy mục con này (dán vào đúng mục cha cùng tên)" : "Copy lỗi này (kèm mục con) để dán sang setup khác"}
              aria-label="Copy lỗi">{copied ? <Check size={13} /> : <Copy size={13} />}</button>
          ) : null}
          <button type="button" className="row-btn" onClick={start} title="Sửa tên, mô tả, ảnh minh hoạ" aria-label="Sửa"><Pencil size={13} /></button>
          <ConfirmButton onConfirm={() => onRemove(item)} warn={inUse ? `Xoá và gỡ khỏi ${inUse} lệnh` : ""} />
        </span>
      </div>
      {showShots && shots.length ? <div className={`err-shots ${child ? "err-child-shots" : ""}`}><ShotGallery shots={shots} compact /></div> : null}
    </>
  );
}

const SORT_MODES = [
  { id: "manual", label: "Thứ tự của bạn", hint: "Bạn tự xếp — thứ tự này cũng là thứ tự chip lỗi hiện ra khi ghi lệnh." },
  { id: "count", label: "Hay mắc nhất", hint: "Xếp theo số lệnh đã dính lỗi. Đây là thực tế đo được, không phải cảm nhận." },
  { id: "loss", label: "Lỗ nhiều nhất", hint: "Xếp theo tiền mất ở các lệnh dính lỗi (quy đổi USD). Lỗi ít gặp mà mỗi lần mất to vẫn lên đầu." },
];

function CatalogTab({ errors, trades, resources, setup, onSetup, onChange, onMove, onRemove }) {
  const names = setupNames(resources, errors);
  const showAll = setup === "";
  const target = setup === SHARED ? "" : setup;
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState("manual");

  const all = errors || [];
  const ids = new Set(all.map((e) => e && e.id));
  const isRoot = (e) => !e.parentId || !ids.has(e.parentId);
  const kidsOf = (id) => sortSetupErrors(all.filter((e) => e && e.parentId === id));
  const scoped = showAll ? all : all.filter((e) => (e.setup || "") === target);
  // Chế độ "thứ tự của bạn" xếp cây: mục cha, các mục con lùi vào dưới. Hai chế độ xếp theo số liệu thì phẳng.
  const own = mode === "manual" ? scoped.filter(isRoot) : scoped;
  const shared = showAll || !target ? [] : all.filter((e) => !e.setup && isRoot(e));
  const [dragging, setDragging] = useState(null);
  const [overId, setOverId] = useState(null);
  const drag = {
    dragging, over: overId, setOver: setOverId,
    start: (d) => setDragging(d),
    end: () => { setDragging(null); setOverId(null); },
    drop: (targetId) => {
      if (dragging) { const r = moveSetupErrorTo(errors, dragging.id, targetId); if (r.changed) onChange(r.items); }
      setDragging(null); setOverId(null);
    },
  };
  const [childOf, setChildOf] = useState(null);
  const [childDraft, setChildDraft] = useState("");
  const addChild = () => {
    const v = childDraft.trim();
    if (!v || !childOf) return;
    const kids = kidsOf(childOf.id);
    if (!kids.some((k) => k.name.toLowerCase() === v.toLowerCase())) {
      onChange([...all, { ...emptySetupError(childOf.setup || "", childOf.id), id: uid(), name: v, order: nextOrder(kids) }]);
    }
    setChildDraft("");
  };
  const usage = useMemo(() => {
    const map = {};
    (trades || []).forEach((t) => (t.setupErrors || []).forEach((id) => { map[id] = (map[id] || 0) + 1; }));
    return map;
  }, [trades]);
  // Xoá mục cha là xoá cả mục con, nên đếm mọi lệnh dính một trong các mục đó.
  const inUseOf = (e) => {
    const ids = new Set([e.id, ...all.filter((x) => x.parentId === e.id).map((x) => x.id)]);
    return (trades || []).filter((t) => [...(t.setupErrors || []), ...(t.noGoHits || [])].some((id) => ids.has(id))).length;
  };
  // Xếp theo "hay mắc" / "lỗ nhiều" thì lấy đúng con số của tab Thống kê, không đếm lại một kiểu khác.
  const perf = useMemo(() => {
    const rows = setupErrorStats(trades, errors, showAll || setup === SHARED ? "" : target, resources).rows;
    return new Map(rows.map((r) => [r.id, r]));
  }, [trades, errors, resources, setup, showAll, target]);

  // Thứ tự thủ công là thứ tự TRONG TỪNG SETUP, nên ở chế độ "Xem tất cả" phải chia thành
  // từng khối có tên setup. Đổ chung một danh sách thì số thứ tự nhảy 1, 1, 2, 3, 1 — trông như lỗi.
  const sections = useMemo(() => {
    const stat = (e) => perf.get(e.id) || { count: 0, profit: 0 };
    if (mode === "count") return [{ key: "flat", label: "", items: [...own].sort((a, b) => stat(b).count - stat(a).count || a.name.localeCompare(b.name)) }];
    if (mode === "loss") return [{ key: "flat", label: "", items: [...own].sort((a, b) => stat(a).profit - stat(b).profit || stat(b).count - stat(a).count) }];
    if (!showAll) return [{ key: "flat", label: "", items: sortSetupErrors(own) }];
    const groups = new Map();
    own.forEach((e) => {
      const k = e.setup || "";
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    });
    return [...groups.keys()]
      .sort((a, b) => (a === "" ? 1 : 0) - (b === "" ? 1 : 0) || a.localeCompare(b))
      .map((k) => ({ key: k || SHARED, label: k || SHARED_LABEL, items: sortSetupErrors(groups.get(k)) }));
  }, [own, perf, mode, showAll]);

  const count = sections.reduce((n, sec) => n + sec.items.length, 0);
  const grouped = sections.length > 1 || (sections[0] && sections[0].label);

  const add = () => {
    const v = draft.trim();
    if (!v) return;
    if (own.some((e) => e.name.toLowerCase() === v.toLowerCase())) { setDraft(""); return; }
    // Lỗi mới xuống cuối bộ lỗi của setup đó, không chen lên trên thứ tự người dùng đã xếp.
    const group = (errors || []).filter((e) => (e.setup || "") === target && isRoot(e));
    onChange([...(errors || []), { ...emptySetupError(target), id: uid(), name: v, order: nextOrder(group) }]);
    setDraft("");
  };
  // Đọc danh sách MỚI NHẤT: dòng đang sửa bị gỡ khỏi trang (vì vừa xoá mục cha) cũng gọi vào đây, danh sách cũ sẽ làm nó sống lại.
  const latest = useRef(errors);
  latest.current = errors;
  const save = (item) => {
    const list = latest.current || [];
    if (list.some((e) => e.id === item.id)) onChange(list.map((e) => (e.id === item.id ? item : e)));
  };

  const [clip, setClipState] = useState(readClip);
  const [undo, setUndo] = useState(null);
  const [clipMsg, setClipMsg] = useState("");
  const setClip = (c) => { setClipState(c); writeClip(c); };
  const targetLabel = setup === SHARED ? SHARED_LABEL : target;
  const ownRoots = all.filter((e) => (e.setup || "") === target && isRoot(e));
  const ownCount = all.filter((e) => (e.setup || "") === target).length;
  const copyAll = () => {
    setClip({ from: targetLabel, items: sortSetupErrors(ownRoots).map((e) => packError(all, e)) });
    setClipMsg(`Đã copy ${ownCount} lỗi — chọn setup khác rồi bấm Dán.`);
  };
  const copyOne = (e) => {
    const base = clip && clip.from === targetLabel ? clip.items : [];
    setClip({ from: targetLabel, items: mergeClip(base, [packError(all, e)]) });
    setClipMsg("");
  };
  const inClip = (e) => {
    if (!clip || clip.from !== targetLabel) return false;
    const parent = e.parentId ? all.find((x) => x.id === e.parentId) : null;
    const hit = clip.items.find((x) => sameName(x.name, parent ? parent.name : e.name));
    return !!hit && (parent ? (hit.kids || []).some((k) => sameName(k.name, e.name)) : !hit.onlyKids);
  };
  const paste = () => {
    if (!clip) return;
    const r = pasteErrors(all, target, clip);
    const had = new Set(all.map((e) => e.id)); // hoàn tác chỉ bỏ các lỗi vừa dán: lỗi thêm tay hay thêm ở máy khác sau đó vẫn còn
    if (r.added) { setUndo({ target, ids: new Set(r.items.map((e) => e.id).filter((id) => !had.has(id))) }); onChange(r.items); } else setUndo(null);
    setClipMsg(r.added ? `Đã dán ${r.added} lỗi vào ${targetLabel}${r.skipped ? ` · bỏ ${r.skipped} lỗi trùng tên đã có` : ""}.` : `Không thêm gì — ${targetLabel} đã có đủ các lỗi này.`);
  };
  const doUndo = () => { if (undo) { onChange(all.filter((e) => !undo.ids.has(e.id) && !undo.ids.has(e.parentId))); setUndo(null); setClipMsg("Đã hoàn tác lần dán."); } };
  const modeDef = SORT_MODES.find((m) => m.id === mode) || SORT_MODES[0];

  return (
    <div>
      <p className="field-hint" style={{ marginBottom: 12 }}>
        Mỗi setup một checklist <b>lỗi / đừng vào</b>: những thứ dính vào là lỗi — lần sau thấy thì đừng vào lệnh. Ở form lệnh (mục 3) chúng hiện thành ô tick.
        Mục nào cần chia nhỏ thì bấm <Plus size={12} style={{ verticalAlign: -2 }} /> để thêm mục con (VD "Sai xu hướng" › "Ngược D1", "Ngược W1").
        Mục nào setup nào cũng có thì để ở "{SHARED_LABEL}".
      </p>
      <SetupPicker names={names} value={setup} onChange={onSetup} />

      {showAll ? (
        <p className="field-hint" style={{ marginBottom: 12 }}>Đang xem toàn bộ bộ lỗi. Chọn một setup ở trên để thêm lỗi mới.</p>
      ) : (
        <div className="resource-add">
          <input className="input" value={draft} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
            placeholder={target ? `Thêm lỗi cho setup ${target}...` : "Thêm lỗi dùng chung..."} />
          <button type="button" className="btn btn-primary" onClick={add}><Plus size={14} /> Thêm</button>
        </div>
      )}

      <ClipBar clip={clip} target={target} targetLabel={targetLabel} canPaste={!showAll} ownCount={ownCount}
        onCopyAll={copyAll} onPaste={paste} onClear={() => { setClip(null); setClipMsg(""); }} undo={undo} onUndo={doUndo} msg={clipMsg} />

      <div className="err-sort">
        <span className="err-sort-label">Xếp theo:</span>
        <div className="chip-group">
          {SORT_MODES.map((m) => (
            <button key={m.id} type="button" className={`chip-btn ${mode === m.id ? "chip-active" : ""}`} onClick={() => setMode(m.id)}>{m.label}</button>
          ))}
        </div>
      </div>
      <p className="field-hint" style={{ margin: "0 0 12px" }}>{modeDef.hint}</p>

      {count === 0 ? <p className="empty-note">Chưa có lỗi nào cho mục này.</p> : null}
      {sections.map((sec) => (
        <div key={sec.key} className="resource-list" style={{ marginBottom: grouped ? 14 : 0 }}>
          {sec.label ? <h4 className="err-group">{sec.label}</h4> : null}
          {sec.items.map((e, i) => {
            const kids = mode === "manual" ? kidsOf(e.id) : [];
            return (
              <div key={e.id} className="err-tree">
                <ErrorRow item={e} usedCount={usage[e.id] || 0} inUse={inUseOf(e)} showSetup={showAll && !grouped}
                  rank={`${i + 1}.`} label={mode === "manual" ? null : errorLabel(all, e)}
                  canUp={i > 0} canDown={i < sec.items.length - 1}
                  onMove={mode === "manual" ? onMove : null}
                  onSave={save} onRemove={onRemove}
                  onAddChild={mode === "manual" && isRoot(e) ? (it) => { setChildOf(it); setChildDraft(""); } : null}
                  drag={mode === "manual" ? drag : null}
                  onCopy={showAll ? null : copyOne} copied={inClip(e)} />
                {kids.map((k, ki) => (
                  <ErrorRow key={k.id} child item={k} usedCount={usage[k.id] || 0} rank=""
                    canUp={ki > 0} canDown={ki < kids.length - 1} onMove={onMove} onSave={save} onRemove={onRemove} drag={drag}
                    onCopy={showAll ? null : copyOne} copied={inClip(k)} />
                ))}
                {childOf && childOf.id === e.id ? (
                  <div className="resource-add err-child-add">
                    <input className="input" autoFocus value={childDraft} onChange={(ev) => setChildDraft(ev.target.value)}
                      onKeyDown={(ev) => { if (ev.key === "Enter") addChild(); if (ev.key === "Escape") setChildOf(null); }}
                      placeholder={`Mục con của "${e.name}"…`} />
                    <button type="button" className="btn btn-primary" onClick={addChild}><Plus size={14} /> Thêm</button>
                    <button type="button" className="row-btn" onClick={() => setChildOf(null)} aria-label="Đóng"><X size={13} /></button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ))}

      {shared.length ? (
        <div style={{ marginTop: 16 }}>
          <h4 className="rec-title">Kèm theo bộ lỗi dùng chung</h4>
          <p className="field-hint" style={{ marginBottom: 8 }}>Những lỗi này cũng hiện khi ghi lệnh {target}. Sửa chúng ở mục "{SHARED_LABEL}".</p>
          <div className="chip-group">
            {sortSetupErrors(shared).map((e) => <span key={e.id} className="err-chip-static">{e.name}</span>)}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function perfSub(p) {
  const parts = [];
  parts.push(p.winRate === null ? "chưa có lệnh đóng" : `Winrate ${p.winRate.toFixed(0)}%`);
  if (p.avgRR !== null) parts.push(`mỗi lệnh ${fmtR(p.avgRR)}`);
  return parts.join(" · ");
}

function StatsTab({ errors, trades, resources, setup, onSetup }) {
  const names = setupNames(resources, errors);
  // "Chung" không phải một setup nên không lọc được lệnh theo nó — vẫn tính trên mọi lệnh,
  // chỉ thu bảng lại còn các lỗi dùng chung.
  const stats = useMemo(() => {
    const base = setupErrorStats(trades, errors, setup === SHARED ? "" : setup, resources);
    return setup === SHARED ? { ...base, rows: base.rows.filter((r) => !r.setup) } : base;
  }, [trades, errors, setup, resources]);
  const top = stats.rows[0];
  const setupOf = (id) => { const e = (errors || []).find((x) => x.id === id); return e && e.setup ? e.setup : "Chung"; };

  return (
    <div>
      <SetupPicker names={names} value={setup} onChange={onSetup} />

      {stats.total === 0 ? <p className="empty-note">Chưa có lệnh nào cho setup này.</p> : (
        <>
          <p className="field-hint" style={{ marginBottom: 12 }}>
            Đã soi lỗi <b>{stats.reviewed}</b> / {stats.total} lệnh
            {stats.unreviewed ? ` · còn ${stats.unreviewed} lệnh chưa soi (chưa tính vào tỷ trọng bên dưới)` : ""}.
          </p>

          <div className="stat-grid">
            <StatCard label="Lệnh không lỗi" value={stats.clean.count} tone="win" sub={perfSub(stats.clean)} />
            <StatCard label="Lệnh có lỗi" value={stats.dirty.count} tone={stats.dirty.count ? "loss" : ""} sub={perfSub(stats.dirty)} />
            <StatCard label="Lãi/lỗ khi không lỗi" value={fmt(stats.clean.profit)} tone={stats.clean.profit > 0 ? "win" : stats.clean.profit < 0 ? "loss" : ""} sub="quy đổi USD" />
            <StatCard label="Lãi/lỗ khi có lỗi" value={fmt(stats.dirty.profit)} tone={stats.dirty.profit > 0 ? "win" : stats.dirty.profit < 0 ? "loss" : ""} sub="quy đổi USD" />
          </div>

          {top && top.count ? (
            <p className="field-hint" style={{ margin: "12px 0" }}>
              Lỗi hay gặp nhất{setup && setup !== SHARED ? ` của ${setup}` : ""}: <b>{errorLabel(errors, top)}</b> — {top.count} lệnh
              {top.share === null ? "" : ` (${top.share.toFixed(0)}% số lệnh đã soi)`}.
            </p>
          ) : null}

          {stats.rows.length === 0 ? (
            <p className="empty-note">Chưa khai lỗi nào cho mục này — sang tab "Bộ lỗi" để thêm.</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Lỗi</th>
                    {setup && setup !== SHARED ? null : <th>Setup</th>}
                    <th>Số lệnh</th>
                    <th>Tỷ trọng</th>
                    <th>Winrate</th>
                    <th>R mỗi lệnh</th>
                    <th>Lãi/lỗ (USD)</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.rows.map((r) => (
                    <tr key={r.id}>
                      <td><b>{errorLabel(errors, r)}</b>{r.note ? <span className="err-note"> — {r.note}</span> : null}</td>
                      {setup && setup !== SHARED ? null : <td>{setupOf(r.id)}</td>}
                      <td>{r.count}</td>
                      <td>
                        {r.share === null ? "—" : (
                          <span className="err-share">
                            <span className="err-share-bar"><span style={{ width: `${Math.min(100, r.share)}%` }} /></span>
                            {r.share.toFixed(0)}%
                          </span>
                        )}
                      </td>
                      <td>{r.winRate === null ? "—" : `${r.winRate.toFixed(0)}%`}</td>
                      <td className={r.avgRR > 0 ? "text-win" : r.avgRR < 0 ? "text-loss" : ""}>{fmtR(r.avgRR)}</td>
                      <td className={r.profit > 0 ? "text-win" : r.profit < 0 ? "text-loss" : ""}>{fmt(r.profit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function SetupErrorsPage({ errors, trades, resources, onChange, onTradesChange, onUndoable }) {
  const [tab, setTab] = useNavTab("setupErrorsTab", "catalog");
  // Setup đang chọn dùng chung cho cả hai tab: xem thống kê của DD rồi bấm sang "Bộ lỗi"
  // là sửa đúng bộ lỗi của DD, không phải mò chọn lại.
  const [setup, setSetup] = useState("");
  // Xóa lỗi thì gỡ luôn khỏi các lệnh đã tick — bỏ sót là lệnh đó kẹt ở nhóm "có lỗi" mà rỗng.
  const removeError = (item) => {
    const gone = new Set([item.id, ...(errors || []).filter((e) => e && e.parentId === item.id).map((e) => e.id)]);
    onChange((errors || []).filter((e) => !gone.has(e.id)));
    let list = trades;
    let changed = false;
    gone.forEach((id) => { const r = stripSetupError(list, id); if (r.changed) { list = r.items; changed = true; } });
    if (changed) onTradesChange(list);
    // Nhớ vị trí lỗi trong danh sách và các ô tick cũ để hoàn tác được trong 10 giây.
    const ticks = trades.filter((t, i) => t !== list[i]).map((t) => ({ id: t.id, setupErrors: t.setupErrors || [], noGoHits: t.noGoHits || [] }));
    onUndoable?.({ errors: (errors || []).flatMap((e, at) => (gone.has(e.id) ? [{ e, at }] : [])), ticks },
      `Đã xoá lỗi "${item.name}"${ticks.length ? `, gỡ khỏi ${ticks.length} lệnh` : ""}`);
  };
  const moveError = (id, delta) => {
    const r = moveSetupError(errors, id, delta);
    if (r.changed) onChange(r.items);
  };

  return (
    <div>
      <div className="subtabs">
        <button className={`subtab ${tab === "catalog" ? "subtab-active" : ""}`} onClick={() => setTab("catalog")}>
          <Bug size={13} style={{ marginRight: 5, verticalAlign: -2 }} />Checklist lỗi / đừng vào
        </button>
        <button className={`subtab ${tab === "stats" ? "subtab-active" : ""}`} onClick={() => setTab("stats")}>Thống kê</button>
      </div>
      {tab === "catalog"
        ? <CatalogTab errors={errors} trades={trades} resources={resources} setup={setup} onSetup={setSetup} onChange={onChange} onMove={moveError} onRemove={removeError} />
        : <StatsTab errors={errors} trades={trades} resources={resources} setup={setup} onSetup={setSetup} />}
    </div>
  );
}
