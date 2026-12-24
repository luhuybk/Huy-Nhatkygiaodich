import { useEffect, useMemo, useState } from "react";
import { useNavTab } from "../lib/useBackNav.js";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Dumbbell, Gauge, Pencil, Plus } from "lucide-react";
import { ChecklistEditor, ConfirmButton, DangerConfirmButton, Field, FilterShell, FormModal, ImagePreviewStrip as Strip, MultiChipSelect, MultiImageOrLink, ResourceSelect, StatCard, NoteText, clickOrDouble } from "./ui.jsx";
import { applySkillFilters, emptySkill, firstSkillDate, fmt, fmtR, moveSkill, nextOrder, skillAttachments, skillEffectiveness, skillLevel, skillStats, sortedByOrder, stripSkill, SKILL_LEVELS, SKILL_MAX_IMAGES, uid } from "../lib/helpers.js";
import { useFormDraft } from "../lib/formDraft.js";
import { usePutItem } from "../lib/putItem.js";

function LevelBadge({ id }) {
  const lv = skillLevel(id);
  return <span className={`skill-level skill-level-${lv.id}`}>{lv.label}</span>;
}

function SkillsFilterPanel({ filters, setFilters, resources }) {
  const set = (k) => (v) => setFilters((p) => ({ ...p, [k]: v }));
  return (
    <FilterShell filters={filters} onClear={() => setFilters({})}
      search={<input className="input filter-q" placeholder="Tìm theo tên / nội dung / bước..." value={filters.q || ""} onChange={(e) => set("q")(e.target.value)} />}>
      <select className="input" value={filters.level || ""} onChange={(e) => set("level")(e.target.value)}>
        <option value="">Mọi mức thành thạo</option>
        {SKILL_LEVELS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
      </select>
      <ResourceSelect value={filters.setup || ""} onChange={set("setup")} options={resources.setups} groups={resources.setupGroups} placeholder="Áp dụng cho setup" />
    </FilterShell>
  );
}

export function SkillsSection({ items, resources, onChange }) {
  const [form, setForm] = useState(emptySkill());
  const [error, setError] = useState("");
  const [filters, setFilters] = useState({});
  const [modalOpen, setModalOpen] = useState(false);
  const [expanded, setExpanded] = useState(() => new Set());
  const setF = (k) => (v) => setForm((p) => ({ ...p, [k]: v }));
  const toggleExpand = (id) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const openNew = () => { setForm({ ...emptySkill(), order: nextOrder(items) }); setError(""); setModalOpen(true); };
  const openEdit = (s) => {
    setForm({ ...emptySkill(), ...s, images: skillAttachments(s).length ? skillAttachments(s) : [{ link: "", image: "" }] });
    setError(""); setModalOpen(true);
  };
  const draft = useFormDraft(`skill:${form.id || "new"}`, form, setForm, modalOpen);
  const put = usePutItem(items, form.id);
  const closeModal = () => { setModalOpen(false); setForm(emptySkill()); setError(""); };
  const save = () => {
    if (!form.name.trim()) { setError("Đặt tên cho kỹ năng trước đã."); return; }
    setError("");
    const payload = {
      ...form,
      name: form.name.trim(),
      id: form.id || uid(),
      images: (form.images || []).filter((it) => (it.link && it.link.trim()) || it.image),
    };
    draft.saved(onChange(put(payload)));
    closeModal();
  };
  const remove = (id) => { onChange((items || []).filter((s) => s.id !== id)); if (form.id === id) closeModal(); };
  const move = (id, delta) => {
    const r = moveSkill(items, id, delta);
    if (r.changed) onChange(r.items);
  };

  const stats = useMemo(() => skillStats(items), [items]);
  const ordered = useMemo(() => sortedByOrder(items), [items]);
  const shown = useMemo(() => applySkillFilters(ordered, filters), [ordered, filters]);
  // Nút lên/xuống đổi chỗ trong DANH SÁCH ĐẦY ĐỦ, nên vị trí phải lấy ở đó. Lấy theo danh sách
  // đang lọc thì bấm một cái là kỹ năng nhảy qua mấy mục đang bị ẩn, trông như lỗi.
  const posById = useMemo(() => new Map(ordered.map((s, i) => [s.id, i])), [ordered]);
  const filtering = Object.values(filters).some(Boolean);

  return (
    <div>
      <div className="skills-head">
        <p className="field-hint" style={{ margin: 0 }}>
          Những gì bạn rút ra được và luyện thành kỹ năng thực thi — Bóp StopLoss, Re-entry... Mỗi kỹ năng gồm phần diễn giải,
          các bước làm và ảnh minh họa, để lúc cần là mở ra làm theo chứ không phải nhớ lại.
        </p>
        <button type="button" className="btn btn-primary" onClick={openNew}><Plus size={15} /> Thêm kỹ năng</button>
      </div>

      {stats.total ? (
        <div className="stat-grid" style={{ marginBottom: 16 }}>
          <StatCard label="Tổng kỹ năng" value={stats.total} />
          <StatCard label="Thành thạo" value={stats.solid} tone={stats.solid ? "win" : ""} />
          <StatCard label="Đang luyện" value={stats.practicing} />
          <StatCard label="Chưa ghi bước làm" value={stats.noSteps} tone={stats.noSteps ? "loss" : ""} sub={stats.noSteps ? "mới là ý định, chưa thực thi được" : "kỹ năng nào cũng có bước làm"} />
        </div>
      ) : null}

      {modalOpen ? (
        <FormModal title={form.id ? "Sửa kỹ năng" : "Thêm kỹ năng"} onClose={closeModal} draft={draft}>
          <Field label="Tên kỹ năng" required hint="Viết cho đủ ý — đây là tên bạn đọc lại ở trang này">
            <input className="input" data-autocap value={form.name} autoFocus onChange={(e) => setF("name")(e.target.value)} placeholder="VD: Bóp StopLoss khi giá quét thanh khoản rồi đóng nến ngoài vùng" />
          </Field>
          <Field label="Tên ngắn" hint="Hiện trên chip trong nhật ký giao dịch — để trống thì lấy tên đầy đủ. Tên đầy đủ vẫn thấy khi rê chuột.">
            <input className="input" value={form.shortName || ""} onChange={(e) => setF("shortName")(e.target.value)} placeholder="VD: Bóp SL | LQS" />
          </Field>
          <div className="grid-2">
            <Field label="Mức thành thạo">
              <select className="input" value={form.level || "learning"} onChange={(e) => setF("level")(e.target.value)}>
                {SKILL_LEVELS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
              </select>
            </Field>
            <Field label="Áp dụng cho setup" hint="Để trống nghĩa là dùng được cho mọi setup">
              <MultiChipSelect value={form.setups} onChange={setF("setups")} options={resources.setups} />
            </Field>
          </div>
          <Field label="Diễn giải" hint="Kỹ năng này là gì, vì sao nó ăn tiền, dùng trong tình huống nào">
            <textarea className="input textarea" style={{ minHeight: 100 }} value={form.summary} onChange={(e) => setF("summary")(e.target.value)}
              placeholder="VD: Sau khi giá xác nhận hướng, kéo SL về sát cấu trúc gần nhất để giảm rủi ro mà không cắt mất dư địa chạy..." />
          </Field>
          <Field label="Cách thức thực thi" hint="Từng bước một, theo đúng thứ tự sẽ làm — đây là thứ bạn mở ra đọc lúc đang có lệnh chạy">
            <ChecklistEditor items={form.steps} onChange={setF("steps")} placeholder="Thêm một bước..." />
          </Field>
          <Field label="Dễ sai ở đâu" hint="Không bắt buộc — nhưng ghi ra thì lần sau đỡ vấp lại">
            <textarea className="input textarea" value={form.watchOut} onChange={(e) => setF("watchOut")(e.target.value)}
              placeholder="VD: Bóp quá sớm khi giá chưa rời khỏi vùng vào lệnh — dễ bị quét..." />
          </Field>
          <Field label={`Hình minh họa (tối đa ${SKILL_MAX_IMAGES})`} hint="Càng nhiều ví dụ thật càng dễ nhận ra tình huống ngoài thị trường">
            <MultiImageOrLink items={form.images} onChange={setF("images")} label="skill" max={SKILL_MAX_IMAGES} />
          </Field>
          {error ? <p className="error-text">{error}</p> : null}
          <div className="form-actions" style={{ marginTop: 4 }}>
            {form.id ? <DangerConfirmButton label="Xóa" confirmLabel="Bấm lần nữa để xóa" onConfirm={() => remove(form.id)} /> : null}
            <button type="button" className="btn btn-ghost" onClick={closeModal}>Hủy</button>
            <button type="button" className="btn btn-primary" onClick={save}>{form.id ? "Cập nhật kỹ năng" : "Lưu kỹ năng"}</button>
          </div>
        </FormModal>
      ) : null}

      <SkillsFilterPanel filters={filters} setFilters={setFilters} resources={resources} />

      <div className="resource-list" style={{ marginTop: 16 }}>
        {(items || []).length === 0 ? (
          <p className="empty-note" style={{ padding: "24px 0" }}>Chưa có kỹ năng nào. Bắt đầu từ một thứ bạn đã làm được vài lần và muốn làm lại cho đúng.</p>
        ) : shown.length === 0 ? (
          <p className="empty-note" style={{ padding: "24px 0" }}>Không có kỹ năng nào khớp bộ lọc.</p>
        ) : null}
        {shown.map((s) => {
          const isOpen = expanded.has(s.id);
          const at = posById.get(s.id);
          const shots = skillAttachments(s);
          const steps = s.steps || [];
          return (
            <div key={s.id} className="note-card" title="Bấm để mở rộng · bấm đúp để sửa" onClick={(e) => clickOrDouble(e, () => toggleExpand(s.id), () => openEdit(s))}>
              <div className="note-head">
                {isOpen ? <ChevronDown size={13} color="var(--text-dim)" /> : <ChevronRight size={13} color="var(--text-dim)" />}
                <span className="note-content" style={{ fontWeight: 600, flex: 1 }}>
                  {s.name}
                  {(s.shortName || "").trim() ? <span className="skill-short">{s.shortName.trim()}</span> : null}
                </span>
                <LevelBadge id={s.level} />
                <span onClick={(e) => e.stopPropagation()} style={{ display: "flex", gap: 4 }}>
                  <button type="button" className="row-btn" disabled={filtering || at === 0} onClick={() => move(s.id, -1)}
                    title={filtering ? "Xóa lọc để đổi thứ tự" : "Đưa lên trên"} aria-label="Đưa lên trên"><ArrowUp size={13} /></button>
                  <button type="button" className="row-btn" disabled={filtering || at === ordered.length - 1} onClick={() => move(s.id, 1)}
                    title={filtering ? "Xóa lọc để đổi thứ tự" : "Đưa xuống dưới"} aria-label="Đưa xuống dưới"><ArrowDown size={13} /></button>
                  <button type="button" className="row-btn" onClick={() => openEdit(s)} aria-label="Sửa"><Pencil size={13} /></button>
                  <ConfirmButton onConfirm={() => remove(s.id)} />
                </span>
              </div>
              <div className="note-head" style={{ marginTop: 2, flexWrap: "wrap" }}>
                {(s.setups || []).map((n) => <span key={n} className="note-type">{n}</span>)}
                <span className="mono" style={{ color: "var(--text-dim)", fontSize: 11.5 }}>
                  {steps.length ? `${steps.length} bước` : "chưa có bước làm"}
                </span>
                {shots.length ? (
                  <span onClick={(e) => e.stopPropagation()} style={{ minWidth: 0, maxWidth: "100%" }}><Strip items={shots} empty={false} /></span>
                ) : null}
              </div>
              {isOpen ? (
                <div onClick={(e) => e.stopPropagation()} style={{ cursor: "default" }}>
                  {s.summary ? <p className="note-content" style={{ color: "var(--text-dim)", marginTop: 6 }}><NoteText text={s.summary} /></p> : null}
                  {steps.length ? (
                    <>
                      <h4 className="rec-title" style={{ marginTop: 10 }}>Cách thực thi</h4>
                      <ol className="skill-steps">{steps.map((st, i) => <li key={i}>{st}</li>)}</ol>
                    </>
                  ) : (
                    <p className="field-hint" style={{ marginTop: 8 }}>Chưa ghi bước thực thi — bấm sửa để thêm, kỹ năng chỉ dùng được khi có các bước cụ thể.</p>
                  )}
                  {s.watchOut ? (
                    <div className="skill-watch">
                      <span className="skill-watch-label">Dễ sai</span>
                      <span><NoteText text={s.watchOut} /></span>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const gapTone = (v) => (v > 0 ? "text-win" : v < 0 ? "text-loss" : "");
const pct = (v) => (v === null ? "—" : `${v.toFixed(0)}%`);
const signedPct = (v) => (v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(0)} điểm %`);

function EffectivenessTab({ items, trades, resources }) {
  // Mặc định lấy mốc là ngày đầu tiên bạn bắt đầu tick kỹ năng. Không có mốc này thì toàn bộ
  // lịch sử cũ — hàng trăm lệnh ghi từ trước khi có tính năng — bị xếp vào nhóm "không dùng"
  // và dìm mọi so sánh xuống.
  const auto = useMemo(() => firstSkillDate(trades), [trades]);
  const [from, setFrom] = useState(auto);
  useEffect(() => { setFrom(auto); }, [auto]);
  const data = useMemo(() => skillEffectiveness(trades, items, resources, from), [trades, items, resources, from]);
  const rows = data.rows.filter((r) => r.used.total > 0);
  const top = [...rows].sort((a, b) => (b.gapR === null ? -Infinity : b.gapR) - (a.gapR === null ? -Infinity : a.gapR))[0];

  if (!(items || []).length) {
    return <p className="empty-note" style={{ padding: "24px 0" }}>Chưa khai kỹ năng nào — sang tab "Danh sách" để thêm.</p>;
  }
  if (data.inRange === 0 || !auto) {
    return (
      <p className="empty-note" style={{ padding: "24px 0" }}>
        Chưa lệnh nào được tick kỹ năng. Mở một lệnh ở Nhật ký, tới mục 4 "Kỹ năng" và tick những kỹ năng bạn đã dùng.
      </p>
    );
  }

  return (
    <div>
      <div className="skill-range">
        <span className="filter-foot-label">Chỉ tính lệnh từ ngày:</span>
        <input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
        {from !== auto ? <button type="button" className="btn btn-ghost" onClick={() => setFrom(auto)}>Về mặc định</button> : null}
      </div>
      <p className="field-hint" style={{ margin: "0 0 12px" }}>
        Đang tính trên <b>{data.inRange}</b> / {data.total} lệnh
        {data.skipped ? ` · bỏ qua ${data.skipped} lệnh trước mốc (ghi từ khi chưa có mục kỹ năng nên không tick gì)` : ""}
        {data.none ? ` · trong đó ${data.none} lệnh không dùng kỹ năng nào` : ""}.
      </p>

      {top && top.gapR !== null ? (
        <p className="field-hint" style={{ margin: "0 0 12px" }}>
          Chênh lệch lớn nhất: <b>{top.name}</b> — lệnh có dùng đạt {fmtR(top.used.avgR)}/lệnh so với {fmtR(top.notUsed.avgR)} khi không dùng.
        </p>
      ) : null}

      {rows.length === 0 ? (
        <p className="empty-note">Có {data.inRange} lệnh trong khoảng này nhưng chưa lệnh nào tick một kỹ năng cụ thể.</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Kỹ năng</th>
                  <th>Lệnh có dùng</th>
                  <th>Winrate</th>
                  <th>R mỗi lệnh</th>
                  <th>Tổng R</th>
                  <th>Lãi/lỗ (USD)</th>
                  <th>So với khi không dùng</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <b title={r.name}>{r.label}</b>
                      {r.label !== r.name ? <span className="err-note"> — {r.name}</span> : null}
                      {r.used.closed > 0 && r.used.closed < 10 ? <span className="cmp-thin">mẫu nhỏ</span> : null}
                    </td>
                    <td>{r.used.total}{r.used.closed !== r.used.total ? <span className="err-note"> ({r.used.closed} đã đóng)</span> : null}</td>
                    <td>{pct(r.used.winRate)}</td>
                    <td className={gapTone(r.used.avgR)}>{fmtR(r.used.avgR)}</td>
                    <td className={gapTone(r.used.totalR)}>{fmtR(r.used.totalR)}</td>
                    <td className={gapTone(r.used.profit)}>{r.used.profit === null ? "—" : fmt(r.used.profit)}</td>
                    <td className={gapTone(r.gapR)}>
                      {r.gapR === null ? "—" : `${r.gapR > 0 ? "+" : ""}${r.gapR.toFixed(2)}R/lệnh`}
                      <span className="err-note"> · winrate {signedPct(r.gapWin)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="field-hint" style={{ marginTop: 10 }}>
            Cột cuối so với chính các lệnh <b>trong cùng khoảng thời gian mà không dùng</b> kỹ năng đó.
            Mốc ngày ở trên quan trọng: lệnh ghi từ trước khi bạn bắt đầu tick kỹ năng đều trống, gộp vào
            sẽ thổi phồng nhóm "không dùng" bằng những lệnh chẳng nói lên điều gì.
          </p>
          <p className="field-hint" style={{ marginTop: 4, color: "var(--loss)" }}>
            Đọc bảng này như một manh mối, không phải bằng chứng: bạn chọn dùng kỹ năng ở những lệnh nhất định
            chứ không bốc thăm, nên một phần chênh lệch đến từ việc lệnh đó vốn đã đẹp sẵn. Bóp SL thường chỉ
            bóp khi lệnh đang chạy đúng hướng — nó ăn theo lệnh tốt chứ chưa chắc tạo ra lệnh tốt.
          </p>
        </>
      )}
    </div>
  );
}

export function SkillsPage({ items, trades, resources, onChange, onTradesChange }) {
  const [tab, setTab] = useNavTab("skillsTab", "list");
  // Xóa kỹ năng thì gỡ khỏi mọi lệnh đã tick, không thì lệnh treo một id không còn tồn tại.
  const handleChange = (next) => {
    const gone = (items || []).filter((s) => !(next || []).some((x) => x.id === s.id));
    onChange(next);
    let cur = trades;
    let changed = false;
    gone.forEach((s) => { const r = stripSkill(cur, s.id); if (r.changed) { cur = r.items; changed = true; } });
    if (changed) onTradesChange(cur);
  };
  return (
    <div>
      <div className="subtabs">
        <button className={`subtab ${tab === "list" ? "subtab-active" : ""}`} onClick={() => setTab("list")}>
          <Dumbbell size={13} style={{ marginRight: 5, verticalAlign: -2 }} />Danh sách
        </button>
        <button className={`subtab ${tab === "perf" ? "subtab-active" : ""}`} onClick={() => setTab("perf")}>
          <Gauge size={13} style={{ marginRight: 5, verticalAlign: -2 }} />Hiệu quả
        </button>
      </div>
      {tab === "list"
        ? <SkillsSection items={items} resources={resources} onChange={handleChange} />
        : <EffectivenessTab items={items} trades={trades} resources={resources} />}
    </div>
  );
}
