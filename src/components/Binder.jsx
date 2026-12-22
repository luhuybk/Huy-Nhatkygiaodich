import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, ListOrdered, Printer, Settings2, X } from "lucide-react";
import { computeResult, fmtR, readLocalUi, todayStr, writeLocalUi } from "../lib/helpers.js";
import { fmtDateVN } from "../lib/printTrades.js";
import {
  BINDER_IDS, binderInfo, binderReport, closedBefore, dropSheet, keepSheet, markPrinted, nextBatch, prefixSlots, requiredBinders, setSkip, undoBatch, unitKey,
} from "../lib/binder.js";
import { DangerConfirmButton, Section, useRemembered } from "./ui.jsx";
import { PrintBinder, PrintIndex, gridCells } from "./PrintBinder.jsx";

const PENDING = "binderPending"; // lượt đã bấm In mà chưa trả lời "giấy ra đủ chưa" (đóng tab, mất điện…)
const readPending = () => { try { const v = JSON.parse(readLocalUi(PENDING, "")); return v && Array.isArray(v.keys) ? v : null; } catch { return null; } };
const STATUS_TEXT = {
  done: "đã in", stale: "đã in, web sửa thêm sau đó", move: "đã in, cần chuyển bìa", extra: "có tờ dư", wait: "chờ in",
  blocked: "chưa nên in", skip: "không in", open: "lệnh đang mở", gap: "số bỏ trống (lệnh đã xoá)",
};
const codeOf = (t) => t.code || t.symbol || "?";
// "đã in 22/12/2026 (lần 2), cần chuyển sang bìa D"
const unitText = (u) => (u.log
  ? `đã in ${fmtDateVN(u.log.at)}${u.log.n > 1 ? ` (lần ${u.log.n})` : ""}${{ stale: `, web sửa thêm sau đó: ${u.changes.join(", ")}`, move: `, cần chuyển sang bìa ${u.b}`, extra: ", tờ dư" }[u.status] || ""}`
  : STATUS_TEXT[u.status]);
const two = (n) => String(n).padStart(2, "0");
const stamp = (at) => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())} ngày ${two(d.getDate())}/${two(d.getMonth() + 1)}`; };

// Ô số chỉ lưu khi gõ xong (rời ô / Enter): lưu theo từng phím thì gõ "0.8" mới tới "0" đã xếp lại hết bìa.
function LimitInput({ label, value, min, max, step, onSave }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const save = () => {
    const n = Number(String(text).replace(",", "."));
    if (Number.isFinite(n) && n >= min && n <= max) { if (n !== value) onSave(n); } else setText(String(value));
  };
  return (
    <label className="bd-inline bd-limit">{label}
      <input className="input" type="number" min={min} max={max} step={step} value={text} onChange={(e) => setText(e.target.value)}
        onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
    </label>
  );
}

function BinderLetter({ id, cfg }) {
  const i = binderInfo(id, cfg);
  return <span className="bd-letter" style={{ "--bd": i.color }} title={`Bìa ${id} · ${i.name}`}>{id}</span>;
}

// Bốn bìa: bao nhiêu tờ phải có, đã in bao nhiêu. Bấm một bìa thì hàng chờ và bảng soát chỉ còn bìa đó.
function BinderCards({ binders, focus, onFocus }) {
  return (
    <div className="bd-cards">
      {binders.map((b) => {
        const need = b.total - b.skip;
        const have = b.printed + b.move;
        return (
          <button key={b.id} type="button" className={`bd-card ${focus === b.id ? "is-on" : ""}`} style={{ "--bd": b.color }}
            aria-pressed={focus === b.id} onClick={() => onFocus(focus === b.id ? "" : b.id)}>
            <span className="bd-card-top"><i>{b.id}</i><b>{b.name}</b></span>
            <span className="bd-card-num">{have}<small> / {need} tờ đã in</small></span>
            <span className="bd-card-bar"><i style={{ width: `${need ? Math.min(100, (have / need) * 100) : 0}%` }} /></span>
            <span className="bd-card-rule">{b.rule}</span>
          </button>
        );
      })}
    </div>
  );
}

// Một dòng việc với giấy đã in: rút, chuyển bìa, in lại…
function TodoRow({ unit, cfg, text, onOpen, children }) {
  return (
    <div className="bd-todo">
      <BinderLetter id={unit.from || unit.b} cfg={cfg} />
      <button type="button" className="link-btn mono" onClick={() => onOpen(unit.t)}>{codeOf(unit.t)}</button>
      <span className="bd-todo-text">{unit.t.symbol} · {text}</span>
      <span className="bd-todo-act">{children}</span>
    </div>
  );
}

// Bỏ bớt lệnh cũ khỏi hàng chờ: chọn ngày + bìa. Không xoá gì, cho in lại lúc nào cũng được.
function OldTrades({ report, cfg, onSkip, onUnskip, first }) {
  const [day, setDay] = useState(() => `${todayStr().slice(0, 7)}-01`);
  // Mặc định giữ Home-run và Lỗi từ đầu — hai bìa đáng đọc lại nhất — chỉ bỏ Thường và Lỗ đủ cũ.
  const [ids, setIds] = useState(() => new Set(["A", "C"]));
  const pool = [...report.wait, ...report.blocked];
  const hit = closedBefore(pool, day).filter((u) => ids.has(u.b));
  const toggle = (id) => setIds((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="bd-old">
      {first ? <p className="bd-old-lead">Bạn có <b>{report.closed} lệnh đóng từ trước</b>. In hết cũng được. Muốn đỡ giấy thì bỏ bớt Thường và Lỗ đủ cũ, giữ Home-run và Lỗi vì hai bìa đó đáng đọc lại nhất.</p> : null}
      <div className="bd-old-row">
        <span>Không in lệnh đóng trước ngày</span>
        <input type="date" className="input" value={day} max={todayStr()} onChange={(e) => setDay(e.target.value)} aria-label="Không in lệnh đóng trước ngày" />
        <span>ở bìa</span>
        <span className="bd-old-ids">
          {BINDER_IDS.map((id) => (
            <button key={id} type="button" className={`bd-toggle ${ids.has(id) ? "is-on" : ""}`} aria-pressed={ids.has(id)}
              style={{ "--bd": binderInfo(id, cfg).color }} onClick={() => toggle(id)}>{id} · {binderInfo(id, cfg).name}</button>
          ))}
        </span>
        <button type="button" className="btn" disabled={!hit.length} onClick={() => onSkip(hit)}>Bỏ {hit.length} tờ, còn {pool.length - hit.length} tờ</button>
      </div>
      {report.skip.length ? (
        <p className="field-hint bd-old-skip">Đang bỏ không in {report.skip.length} tờ. <button type="button" className="link-btn" onClick={() => onUnskip(report.skip)}>Cho tất cả vào lại hàng chờ</button></p>
      ) : null}
    </div>
  );
}

// Bảng soát: mỗi số thứ tự một ô, đủ từ 001. Ô tô đặc = giấy phải có trong bìa; ô viền = chưa in.
function CodeGrid({ report, focus, picked, onPick }) {
  return (
    <div className="bd-grids">
      <p className="bd-legend">
        <span><i className="bd-cell is-done" style={{ "--bd": "#64748b" }}>A</i> đã in, giấy ở bìa A</span>
        <span><i className="bd-cell is-wait" style={{ "--bd": "#64748b" }}>A</i> chờ in</span>
        <span><i className="bd-cell is-blocked" style={{ "--bd": "#64748b" }}>A</i> chưa nên in</span>
        <span><i className="bd-cell is-skip">–</i> không in</span>
        <span><i className="bd-cell is-open">·</i> đang mở</span>
        <span><i className="bd-cell is-gap">×</i> số bỏ trống</span>
      </p>
      {report.groups.map((g) => (
        <div key={g.key} className="bd-group">
          <h4><span className="mono">{g.key}</span> <small>{g.accounts.join(" + ")} · đã in {g.printed} / {g.closed} lệnh đóng{g.open ? ` · ${g.open} đang mở` : ""}</small></h4>
          <div className="bd-grid">
            {gridCells(g).map((c) => {
              const main = c.units.find((u) => u.b === c.binder) || c.units[0];
              const at = main && main.from ? main.from : c.binder;
              const paper = c.units.some((u) => u.log);
              const faded = focus && !c.units.some((u) => (u.from || u.b) === focus);
              const cls = paper ? `is-done ${c.status !== "done" ? "is-flag" : ""}` : `is-${c.status}`;
              return (
                <button key={c.key} type="button" disabled={!c.t} onClick={() => onPick(c)}
                  className={`bd-cell ${cls} ${faded ? "is-faded" : ""} ${picked && picked.key === c.key ? "is-picked" : ""}`}
                  style={at ? { "--bd": binderInfo(at).color } : undefined}
                  title={`${g.key}-${c.label}${c.t ? ` · ${c.t.symbol} ${fmtR(computeResult(c.t).rr)}` : ""}${at ? ` · bìa ${at}` : ""} · ${STATUS_TEXT[c.status]}`}>
                  {c.label}<i>{c.status === "gap" ? "×" : c.status === "open" ? "·" : at || ""}</i>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function BinderPage({ trades, resources, setupErrors, binder, onChange, onOpenTrade }) {
  const cfg = binder.cfg;
  const report = useMemo(() => binderReport({ trades, state: binder, accounts: resources.accounts, errors: setupErrors }), [trades, binder, resources.accounts, setupErrors]);
  const slotOf = useMemo(() => prefixSlots(resources.accounts), [resources.accounts]);
  const [focus, setFocus] = useState("");
  const [acct, setAcct] = useState("");
  const [size, setSize] = useRemembered("binderBatch", 25);
  const [printing, setPrinting] = useState(null);
  const [indexOpen, setIndexOpen] = useState(false);
  const [pickedKey, setPickedKey] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(readPending);

  const prefixes = useMemo(() => [...new Set(report.groups.map((g) => g.prefix))], [report]);
  const inScope = (u) => (!focus || u.b === focus) && (!acct || String(u.t.code || "").startsWith(`${acct}-`));
  const queue = report.wait.filter(inScope);
  const batch = nextBatch(queue, Number(size) || 25, report.cmp);
  const first = !report.printed && !report.skip.length && report.wait.length > 30;
  const paperJobs = report.move.length + report.stale.length + report.extra.length + report.ghosts.length;
  const cells = useMemo(() => new Map(report.groups.flatMap((g) => gridCells(g)).map((c) => [c.key, c])), [report]);
  const picked = cells.get(pickedKey) || null;
  const totals = useMemo(() => {
    const closed = trades.filter((t) => computeResult(t).status === "closed");
    const count = (copies) => closed.reduce((n, t) => n + requiredBinders(t, { ...cfg, copies }, setupErrors).length, 0);
    return { one: count("one"), all: count("all") };
  }, [trades, cfg, setupErrors]);

  const clearPending = () => { writeLocalUi(PENDING, ""); setPending(null); };
  const remember = (units) => {
    clearPending();
    setPrinting(null);
    if (!units.length) { setNote("Chưa ghi nhớ tờ nào — các lệnh vẫn nằm trong hàng chờ."); return; }
    onChange(markPrinted(binder, units));
    const by = BINDER_IDS.map((b) => [b, units.filter((u) => u.b === b).length]).filter(([, n]) => n).map(([b, n]) => `bìa ${b} ${n} tờ`).join(" · ");
    const pulled = units.filter((u) => u.status === "move" || u.status === "stale").length;
    setNote(`Đã ghi nhớ ${units.length} tờ. Cất giấy: ${by}.${pulled ? ` Nhớ bỏ ${pulled} tờ cũ.` : ""}`);
  };
  const open = (units) => { setNote(""); setPrinting(units); };
  const started = (units) => { const v = { at: Date.now(), keys: units.map(unitKey) }; writeLocalUi(PENDING, JSON.stringify(v)); setPending(v); };
  const pendingUnits = pending ? report.units.filter((u) => pending.keys.includes(unitKey(u)) && u.status !== "done") : [];
  // Lượt treo mà các tờ đó đã được ghi nhớ từ máy khác thì thôi hỏi.
  useEffect(() => { if (pending && !printing && !pendingUnits.length) clearPending(); }); // eslint-disable-line react-hooks/exhaustive-deps
  const skipOld = (list) => { onChange(setSkip(binder, list, true)); setNote(`Đã bỏ ${list.length} tờ khỏi hàng chờ. Đổi ý thì mở "Cài đặt bìa" ở cuối trang, hoặc bấm từng ô ở bảng soát.`); };
  const setCfg = (patch) => onChange({ ...binder, cfg: { ...cfg, ...patch } });

  if (!report.closed) return <div className="empty-state"><Printer size={28} color="var(--text-dim)" /><p>Chưa có lệnh nào đóng để in.</p></div>;

  return (
    <div className="bd-page">
      {pendingUnits.length && !printing ? (
        <div className="bd-pending" role="alert">
          <AlertTriangle size={16} />
          <span>Lượt in lúc {stamp(pending.at)} ({pendingUnits.length} tờ) chưa trả lời: giấy đã ra đủ chưa?</span>
          <button type="button" className="btn btn-primary" onClick={() => remember(pendingUnits)}>Đã ra đủ</button>
          <button type="button" className="btn" onClick={() => remember([])}>Chưa, để in lại</button>
        </div>
      ) : null}
      {note ? <p className="bd-note" role="status"><Check size={14} /> {note}</p> : null}

      <BinderCards binders={report.binders} focus={focus} onFocus={setFocus} />

      <h3 className="block-title">Hàng chờ in</h3>
      <div className="bd-queue">
        <div className="bd-queue-row">
          <span className="bd-queue-num">{queue.length}<small> tờ chờ in{focus ? ` ở bìa ${focus}` : ""}{acct ? ` của ${acct}` : ""}</small></span>
          <label className="bd-inline">Mã tài khoản
            <select className="input" value={acct} onChange={(e) => setAcct(e.target.value)}>
              <option value="">Tất cả</option>
              {prefixes.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label className="bd-inline">Mỗi lượt
            <select className="input" value={size} onChange={(e) => setSize(Number(e.target.value))}>
              {[10, 25, 50].map((n) => <option key={n} value={n}>{n} tờ</option>)}
            </select>
          </label>
          <button type="button" className="btn btn-primary" disabled={!batch.length || pendingUnits.length > 0} onClick={() => open(batch)}
            title={pendingUnits.length ? "Trả lời lượt in trước đã" : "Mở trang xem trước rồi in"}>
            <Printer size={14} /> {batch.length ? `Xem và in ${batch.length} tờ` : "Không còn tờ nào chờ in"}
          </button>
        </div>
        {batch.length ? (
          <div className="bd-chips">
            {batch.map((u) => (
              <button key={unitKey(u)} type="button" className="bd-code-chip" onClick={() => onOpenTrade(u.t)} title={u.why.join(" · ") || "Mở lệnh"}>
                <BinderLetter id={u.b} cfg={cfg} /> {codeOf(u.t)}
              </button>
            ))}
          </div>
        ) : null}
        {first ? <OldTrades report={report} cfg={cfg} first onSkip={skipOld} onUnskip={(l) => onChange(setSkip(binder, l, false))} /> : null}
      </div>

      {report.blocked.length ? (
        <>
          <h3 className="block-title">Chưa nên in ({report.blocked.length})</h3>
          <p className="field-hint">Điền nốt rồi in một lần, khỏi phải in lại.</p>
          <div className="bd-list">
            {report.blocked.map((u) => (
              <TodoRow key={unitKey(u)} unit={u} cfg={cfg} text={`thiếu ${u.lacks.join(", ")}`} onOpen={onOpenTrade}>
                <button type="button" className="btn btn-ghost" onClick={() => open([u])}>Vẫn in</button>
                <button type="button" className="btn btn-ghost" onClick={() => onChange(setSkip(binder, [u], true))}>Không in</button>
              </TodoRow>
            ))}
          </div>
        </>
      ) : null}

      {paperJobs ? (
        <>
          <h3 className="block-title">Giấy đã in cần xử lý ({paperJobs})</h3>
          <div className="bd-list">
            {report.move.map((u) => (
              <TodoRow key={unitKey(u)} unit={u} cfg={cfg} onOpen={onOpenTrade}
                text={<>rút khỏi bìa {u.from}, sang <b>bìa {u.b} · {binderInfo(u.b, cfg).name}</b>{u.why.length ? ` (${u.why.join(" · ")})` : ""}</>}>
                <button type="button" className="btn btn-ghost" onClick={() => open([u])}>In tờ mới</button>
                <button type="button" className="btn btn-ghost" title="Dùng tờ cũ: sửa chữ bìa ở góc giấy bằng bút rồi cất sang bìa mới" onClick={() => onChange(keepSheet(binder, u))}>Đã chuyển tay</button>
              </TodoRow>
            ))}
            {report.stale.map((u) => (
              <TodoRow key={unitKey(u)} unit={u} cfg={cfg} onOpen={onOpenTrade} text={`web đã sửa sau khi in: ${u.changes.join(", ")}`}>
                <button type="button" className="btn btn-ghost" onClick={() => open([u])}>In tờ mới</button>
                <button type="button" className="btn btn-ghost" onClick={() => onChange(keepSheet(binder, u))}>Giữ tờ cũ</button>
              </TodoRow>
            ))}
            {report.extra.map((u) => (
              <TodoRow key={unitKey(u)} unit={u} cfg={cfg} onOpen={onOpenTrade} text={`tờ dư ở bìa ${u.b}, rút ra bỏ`}>
                <button type="button" className="btn btn-ghost" onClick={() => onChange(dropSheet(binder, u.t.id, u.b))}>Đã rút</button>
              </TodoRow>
            ))}
            {report.ghosts.map((g) => (
              <div key={`${g.id}:${g.b}`} className="bd-todo">
                <BinderLetter id={g.b} cfg={cfg} />
                <span className="mono">{g.code}</span>
                <span className="bd-todo-text">lệnh đã xoá khỏi nhật ký, rút tờ này ra bỏ</span>
                <span className="bd-todo-act"><button type="button" className="btn btn-ghost" onClick={() => onChange(dropSheet(binder, g.id, g.b))}>Đã rút</button></span>
              </div>
            ))}
          </div>
          {report.stale.length + report.move.length > 1 ? (
            <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => open([...report.move, ...report.stale].slice(0, 50))}>
              <Printer size={14} /> In mới {Math.min(50, report.stale.length + report.move.length)} tờ này một lượt
            </button>
          ) : null}
        </>
      ) : null}

      <div className="bd-head-row">
        <h3 className="block-title">Bảng soát mã</h3>
        <button type="button" className="btn btn-ghost" onClick={() => setIndexOpen(true)}><ListOrdered size={14} /> In mục lục kẹp bìa</button>
      </div>
      <p className="field-hint">Mã lệnh chạy liền số, nên bìa thiếu số nào là sót tờ đó. Bấm một ô để xem, in lại tờ bị mất, hoặc bỏ không in.</p>
      <div className="bd-check">
      <CodeGrid report={report} focus={focus} picked={picked} onPick={(c) => setPickedKey(c.key === pickedKey ? "" : c.key)} />
      {picked && picked.t ? (
        <div className="bd-pickbar" role="status">
          <b className="mono">{codeOf(picked.t)}</b>
          <span>{picked.t.symbol} · {fmtR(computeResult(picked.t).rr)}</span>
          <span className="bd-pickbar-info">
            {picked.units.length ? picked.units.map((u) => (
              <span key={u.b}><BinderLetter id={u.from || u.b} cfg={cfg} /> {unitText(u)}</span>
            )) : STATUS_TEXT[picked.status]}
          </span>
          <button type="button" className="btn btn-ghost" onClick={() => onOpenTrade(picked.t)}>Mở lệnh</button>
          {picked.units.some((u) => u.status !== "extra") ? (
            <button type="button" className="btn btn-ghost" disabled={pendingUnits.length > 0} onClick={() => open(picked.units.filter((u) => u.status !== "extra"))}>{picked.units.some((u) => u.log) ? "In lại tờ này" : "In tờ này"}</button>
          ) : null}
          {picked.units.some((u) => ["wait", "blocked"].includes(u.status)) ? <button type="button" className="btn btn-ghost" onClick={() => onChange(setSkip(binder, picked.units, true))}>Không in</button> : null}
          {picked.units.some((u) => u.status === "skip") ? <button type="button" className="btn btn-ghost" onClick={() => onChange(setSkip(binder, picked.units, false))}>Cho vào hàng chờ</button> : null}
          <button type="button" className="row-btn" aria-label="Đóng thanh này" onClick={() => setPickedKey("")}><X size={16} /></button>
        </div>
      ) : null}
      </div>

      {binder.batches.length ? (
        <>
          <h3 className="block-title">Các lượt in gần đây</h3>
          <div className="bd-list">
            {binder.batches.map((b) => (
              <div key={b.id} className="bd-todo">
                <span>{stamp(b.at)}</span>
                <span className="bd-todo-text">{b.n} tờ ({Object.entries(b.by || {}).sort().map(([k, n]) => `${k} ${n}`).join(" · ")})</span>
                <span className="bd-todo-act">
                  <DangerConfirmButton label="Bấm nhầm, huỷ ghi nhớ" confirmLabel="Bấm lần nữa để huỷ"
                    onConfirm={() => { onChange(undoBatch(binder, b.id)); setNote(`Đã huỷ ghi nhớ lượt ${b.n} tờ. Các lệnh về lại như trước lượt in.`); }} />
                </span>
              </div>
            ))}
          </div>
        </>
      ) : null}

      <Section num={<Settings2 size={14} />} title="Cài đặt bìa" collapsible defaultOpen={false}>
        <div className="bd-modes" role="group" aria-label="Cách xếp">
          {[["one", "Mỗi lệnh một tờ, ở đúng một bìa", `${totals.one} tờ. Không bao giờ có hai tờ của cùng một lệnh.`],
            ["all", "Bìa A có đủ mọi lệnh", `${totals.all} tờ. Lệnh thuộc B, C, D in thêm một tờ cho bìa đó.`]].map(([id, title, sub]) => (
              <button key={id} type="button" className={`bd-mode ${cfg.copies === id ? "is-on" : ""}`} aria-pressed={cfg.copies === id} onClick={() => setCfg({ copies: id })}>
                <b>{title}</b><span>{sub}</span>
              </button>
          ))}
        </div>
        <div className="bd-limits">
          <LimitInput label="Home-run từ (R)" value={cfg.hrR} min={0.5} max={50} step={0.5} onSave={(v) => setCfg({ hrR: v })} />
          <LimitInput label="Lỗ đủ từ (R)" value={cfg.lossR} min={0.1} max={5} step={0.1} onSave={(v) => setCfg({ lossR: v })} />
          <LimitInput label="Tính là lỗi khi một trụ từ (sao) trở xuống" value={cfg.starMax} min={1} max={4} step={1} onSave={(v) => setCfg({ starMax: v })} />
        </div>
        <p className="field-hint">Lệnh dính nhiều bìa thì xét theo thứ tự: Lỗi, Home-run, Lỗ đủ, rồi Thường. Đổi ngưỡng sau khi đã in thì web liệt kê tờ nào cần chuyển bìa.</p>
        {!first ? <OldTrades report={report} cfg={cfg} onSkip={skipOld} onUnskip={(l) => onChange(setSkip(binder, l, false))} /> : null}
      </Section>

      {printing ? <PrintBinder units={printing} cfg={cfg} resources={resources} slotOf={slotOf} onPrintStart={started} onConfirm={remember} onClose={() => setPrinting(null)} /> : null}
      {indexOpen ? <PrintIndex report={report} cfg={cfg} onClose={() => setIndexOpen(false)} /> : null}
    </div>
  );
}
