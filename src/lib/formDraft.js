// Chữ đang gõ trong các hộp (bài học, kế hoạch, log hành trình…) được cất tạm ở trình duyệt này. Lỡ bấm sang trang khác, tải
// lại hay bấm nhầm Hủy thì mở lại hộp vẫn lấy lại được. Form nhập lệnh có bộ nháp riêng (tradeDraft.js).
//   const draft = useFormDraft("lesson:new", form, setForm, open);
//   <FormModal draft={draft}>  hoặc  <DraftStrip draft={draft} />   → hiện "Có bản viết dở… Lấy lại / Bỏ"
//   Lưu: draft.saved(onChange(next))   → máy chủ báo đã nhận mới xoá nháp
// Ô luôn mở sẵn trên trang (Ghi chú) thì truyền thêm `session` = id của mục đang viết, để lưu xong là bắt đầu lượt mới.
import { useCallback, useEffect, useRef, useState } from "react";

const PREFIX = "tj-form-draft:";
const KEEP_MS = 14 * 86400000;
const KEEP_N = 3; // mỗi hộp giữ tối đa 3 bản viết dở: bản mới không đè mất bản cũ chưa kịp chọn
const MIN_TEXT = 10; // chọn mã, chọn ngày mà chưa viết gì thì không đáng giữ

const load = (name) => {
  try {
    const list = JSON.parse(localStorage.getItem(PREFIX + name) || "[]");
    return Array.isArray(list) ? list.filter((d) => d && d.form && Date.now() - d.at < KEEP_MS) : [];
  } catch { return []; }
};
const store = (name, list) => {
  try {
    if (list.length) localStorage.setItem(PREFIX + name, JSON.stringify(list.slice(0, KEEP_N)));
    else localStorage.removeItem(PREFIX + name);
  } catch { /* hết chỗ hoặc trình duyệt chặn: thôi */ }
};

// Đoạn chữ dài nhất trong form — vừa để biết có đáng giữ không, vừa để hiện cho người dùng nhận ra.
export function draftText(form) {
  let best = "";
  const walk = (v) => {
    if (typeof v === "string") { if (v.length > best.length && !/^(https?:|data:)/.test(v)) best = v; } else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(form);
  return best.trim();
}

export function useFormDraft(name, form, setForm, open = true, session = "") {
  const [found, setFound] = useState(null);
  const s = useRef({ id: "", start: "", done: true, name: "", form: null, timer: 0 });
  s.current.form = form;

  const write = useCallback(() => {
    const x = s.current;
    clearTimeout(x.timer);
    x.timer = 0;
    if (x.done || JSON.stringify(x.form) === x.start || draftText(x.form).length < MIN_TEXT) return;
    store(x.name, [{ id: x.id, at: Date.now(), form: x.form }, ...load(x.name).filter((d) => d.id !== x.id)]);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const x = s.current;
    Object.assign(x, { id: `${Date.now()}`, start: JSON.stringify(x.form), done: false, name });
    setFound(load(name).find((d) => JSON.stringify(d.form) !== x.start) || null);
    window.addEventListener("pagehide", write);
    return () => { window.removeEventListener("pagehide", write); write(); x.done = true; setFound(null); };
  }, [name, open, session, write]);

  useEffect(() => {
    if (open && !s.current.timer) s.current.timer = setTimeout(write, 400);
  }, [form, open, write]);

  const drop = () => {
    store(name, load(name).filter((d) => d.id !== found.id));
    setFound(load(name).find((d) => d.id !== s.current.id) || null);
  };
  return {
    found,
    restore: () => { setForm(found.form); drop(); },
    drop,
    saved: (result) => {
      const x = s.current;
      const { id, name: at } = x;
      x.done = true;
      return Promise.resolve(result).then((ok) => { if (ok !== false) store(at, load(at).filter((d) => d.id !== id)); return ok; });
    },
  };
}
