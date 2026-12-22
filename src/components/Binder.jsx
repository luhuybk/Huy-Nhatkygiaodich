import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, ListOrdered, Printer, Settings2, X } from "lucide-react";
import { computeResult, fmtR, readLocalUi, todayStr, writeLocalUi } from "../lib/helpers.js";
import { fmtDateVN } from "../lib/printTrades.js";
import {
  BINDER_IDS, binderInfo, binderReport, closedBefore, dropSheet, filing, keepSheet, markPrinted, nextBatch, pageName, pagesOf, requiredBinders, setSkip, sheetCount, tally, undoBatch, unitKey,
} from "../lib/binder.js";
import { DangerConfirmButton, Section, useRemembered } from "./ui.jsx";
import { PrintBinder, PrintIndex, gridCells } from "./PrintBinder.jsx";

// Lượt đã bấm In mà chưa trả lời "giấy ra đủ chưa" (đóng tab, mất điện…): rows = [["idLệnh:bìa", [trang đã cho in]]]
const PENDING = "binderPending";
const readPending = () => { try { const v = JSON.parse(readLocalUi(PENDING, "")); return v && Array.isArray(v.rows) ? v : null; } catch { return null; } };
const STATUS_TEXT = {
  done: "đã in đủ", part: "đã in, còn thiếu trang", stale: "đã in, web sửa thêm sau đó", move: "đã in, cần chuyển bìa", extra: "có giấy dư", wait: "chờ in",
  blocked: "chưa nên in", skip: "không in", open: "lệnh đang mở", gap: "số bỏ trống (lệnh đã xoá hoặc đổi mã)",
};
const codeOf = (t) => t.code || t.symbol || "?";
const pagesText = (list) => `trang ${list.join(", ")}`;
const homeOf = (u, cfg) => `${u.fromAcc && u.fromAcc !== u.acc ? `${u.acc}, ` : ""}bìa ${binderInfo(u.b, cfg).no}`;
// "đã in đủ 22/12/2026", "đã in 22/12/2026, cần chuyển sang bìa 4"
const unitText = (u, cfg) => {
  if (!u.log) return STATUS_TEXT[u.status];
  const when = `đã in ${fmtDateVN(u.log.at)}`;
  return { done: `${when}, đủ bộ`, part: `${when}, còn thiếu ${pagesText(u.pages)}`, stale: `${when}, web sửa thêm sau đó: ${u.changes.join(", ")}`, move: `${when}, cần chuyển sang ${homeOf(u, cfg)}`, extra: `${when}, giấy dư` }[u.status];
};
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

function BinderNo({ id, cfg }) {
  const i = binderInfo(id, cfg);
  return <span className="bd-no-chip" style={{ "--bd": i.color }} title={i.label}>{i.no}</span>;
}

// Bảng tài khoản × 4 bìa: mỗi ô là một bìa còng thật. Bấm một ô (hoặc tên tài khoản, tên bìa) thì hàng chờ và bảng soát
// chỉ còn phần đó; bấm lần nữa là bỏ chọn.
function BinderTable({ report, cfg, acc, b, onScope }) {
  const all = useMemo(() => tally(report.units, cfg), [report, cfg]);
  const rows = useMemo(() => report.accs.map(({ name }) => ({ name, cells: tally(report.units.filter((u) => u.acc === name), cfg) })), [report, cfg]);
  const cell = (c, name) => {
    const on = b === c.id && acc === name;
    return (
      <button key={c.id} type="button" className={`bd-cellbox ${on ? "is-on" : ""} ${(acc && acc !== name) || (b && b !== c.id) ? "is-off" : ""}`} style={{ "--bd": c.color }}
        disabled={!c.need && !c.skip} aria-pressed={on} title={`${name || "Tất cả tài khoản"} · ${c.label}`} onClick={() => onScope(on ? { acc: "", b: "" } : { acc: name, b: c.id })}>
        {c.need ? (
          <>
            <span className="bd-cellbox-num"><b>{c.have}</b> / {c.need} lệnh</span>
            <span className="bd-cellbox-bar"><i style={{ width: `${Math.min(100, (c.have / c.need) * 100)}%` }} /></span>
            <small>{c.sheets} tờ</small>
          </>
        ) : <small>{c.skip ? `bỏ ${c.skip} lệnh` : "chưa có"}</small>}
      </button>
    );
  };
  const nameBtn = (name, label) => (
    <button key={`n${name}`} type="button" className={`bd-accname ${acc === name && !b && name ? "is-on" : ""}`} aria-pressed={acc === name && !b} onClick={() => onScope(!name || (acc === name && !b) ? { acc: "", b: "" } : { acc: name, b: "" })}>{label}</button>
  );
  return (
    <div className="bd-table" role="group" aria-label="Bìa của từng tài khoản">
      <div className="bd-table-row is-head">
        <span className="bd-accname is-corner">Tài khoản</span>
        {BINDER_IDS.map((id) => { const i = binderInfo(id, cfg); return <span key={id} className="bd-table-h" style={{ "--bd": i.color }}><b><BinderNo id={id} cfg={cfg} /> {i.name}</b><small>{i.rule}</small></span>; })}
      </div>
      {rows.map((r) => <div key={r.name} className="bd-table-row">{nameBtn(r.name, r.name)}{r.cells.map((c) => cell(c, r.name))}</div>)}
      {rows.length > 1 ? <div className="bd-table-row is-total">{nameBtn("", "Tất cả")}{all.map((c) => cell(c, ""))}</div> : null}
    </div>
  );
}

// Một dòng việc với giấy đã in: rút, chuyển bìa, in lại…
function TodoRow({ unit, cfg, text, onOpen, children }) {
  return (
    <div className="bd-todo">
      <BinderNo id={unit.from || unit.b} cfg={cfg} />
      <button type="button" className="link-btn mono" onClick={() => onOpen(unit.t)}>{codeOf(unit.t)}</button>
      <span className="bd-todo-text">{unit.t.symbol} · {unit.fromAcc || unit.acc} · {text}</span>
      <span className="bd-todo-act">{children}</span>
    </div>
  );
}

// Bỏ bớt lệnh cũ khỏi hàng chờ: chọn ngày + bìa, trong tài khoản đang chọn. Không xoá gì, cho in lại lúc nào cũng được.
function OldTrades({ report, cfg, acc, onSkip, onUnskip, first }) {
  const [day, setDay] = useState(() => `${todayStr().slice(0, 7)}-01`);
  // Mặc định giữ Home-run và Lỗi từ đầu — hai bìa đáng đọc lại nhất — chỉ bỏ Thường và Lỗ đủ cũ.
  const [ids, setIds] = useState(() => new Set(["A", "C"]));
  const mine = (u) => !acc || u.acc === acc;
  const pool = [...report.wait, ...report.blocked].filter((u) => u.status !== "part" && mine(u));
  const hit = closedBefore(pool, day).filter((u) => ids.has(u.b));
  const gone = new Set(hit.map(unitKey));
  const left = pool.filter((u) => !gone.has(unitKey(u)));
  const skipped = report.skip.filter(mine);
  const toggle = (id) => setIds((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="bd-old">
      {first ? <p className="bd-old-lead">{acc || "Bạn"} có <b>{pool.length} lệnh đóng từ trước, in hết là {sheetCount(pool)} tờ</b>. Muốn đỡ giấy thì bỏ bớt Thường và Lỗ đủ cũ, giữ Home-run và Lỗi vì hai bìa đó đáng đọc lại nhất.</p> : null}
      <div className="bd-old-row">
        <span>Không in lệnh{acc ? ` của ${acc}` : ""} đóng trước ngày</span>
        <input type="date" className="input" value={day} max={todayStr()} onChange={(e) => setDay(e.target.value)} aria-label="Không in lệnh đóng trước ngày" />
        <span>ở bìa</span>
        <span className="bd-old-ids">
          {BINDER_IDS.map((id) => { const i = binderInfo(id, cfg); return (
            <button key={id} type="button" className={`bd-toggle ${ids.has(id) ? "is-on" : ""}`} aria-pressed={ids.has(id)} style={{ "--bd": i.color }} onClick={() => toggle(id)}>{i.no} · {i.name}</button>
          ); })}
        </span>
        <button type="button" className="btn" disabled={!hit.length} onClick={() => onSkip(hit)}>Bỏ {hit.length} lệnh, còn {left.length} lệnh ({sheetCount(left)} tờ)</button>
      </div>
      {skipped.length ? (
        <p className="field-hint bd-old-skip">Đang bỏ không in {skipped.length} lệnh. <button type="button" className="link-btn" onClick={() => onUnskip(skipped)}>Cho tất cả vào lại hàng chờ</button></p>
      ) : null}
    </div>
  );
}

// Bảng soát: mỗi số thứ tự một ô, đủ từ 001. Ô tô đặc = giấy phải có trong bìa; ô viền = chưa in.
function CodeGrid({ report, cfg, acc, focus, picked, onPick }) {
  const chip = (cls, no) => <i className={`bd-cell ${cls}`} style={{ "--bd": "#64748b" }}><i>{no}</i></i>;
  return (
    <div className="bd-grids">
      <p className="bd-legend">
        <span>{chip("is-done", "1")} đã in, giấy ở bìa 1</span>
        <span>{chip("is-wait", "1")} chờ in</span>
        <span>{chip("is-blocked", "1")} chưa nên in</span>
        <span>{chip("is-done is-flag", "1")} đã in nhưng cần xử lý</span>
        <span>{chip("is-skip", "–")} không in</span>
        <span>{chip("is-open", "·")} đang mở</span>
        <span>{chip("is-gap", "×")} số bỏ trống</span>
      </p>
      {report.groups.filter((g) => !acc || g.acc === acc).map((g) => (
        <div key={g.key} className="bd-group">
          <h4>{g.acc} <span className="mono">{g.series}</span> <small>đã in {g.printed} / {g.closed} lệnh đóng{g.open ? ` · ${g.open} đang mở` : ""}</small></h4>
          {g.shared.length ? <p className="field-hint bd-shared">Dãy {g.series} đang dùng chung với {g.shared.join(", ")}, nên số ở đây không liền nhau.</p> : null}
          <div className="bd-grid">
            {gridCells(g).map((c) => {
              const main = c.units.find((u) => u.b === c.binder) || c.units[0];
              const at = main && main.from ? main.from : c.binder;
              const paper = c.units.some((u) => u.log);
              const faded = focus && !c.units.some((u) => (u.from || u.b) === focus);
              const cls = paper ? `is-done ${c.status !== "done" ? "is-flag" : ""}` : `is-${c.status}`;
              const no = at ? binderInfo(at, cfg).no : "";
              return (
                <button key={c.key} type="button" disabled={!c.t} onClick={() => onPick(c)}
                  className={`bd-cell ${cls} ${faded ? "is-faded" : ""} ${picked && picked.key === c.key ? "is-picked" : ""}`}
                  style={at ? { "--bd": binderInfo(at, cfg).color } : undefined}
                  title={`${g.series}-${c.label}${c.t ? ` · ${c.t.symbol} ${fmtR(computeResult(c.t).rr)}` : ""}${no ? ` · bìa ${no}` : ""} · ${STATUS_TEXT[c.status]}`}>
                  {c.label}<i>{c.status === "gap" ? "×" : c.status === "open" ? "·" : no}</i>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

// Một bộ giấy của lệnh đang chọn ở bảng soát: chọn trang rồi in, hoặc bỏ không in.
function PickUnit({ unit: u, cfg, locked, onPrint, onSkip, onUnskip, onWaive }) {
  // Bộ đã đủ thì không chọn sẵn trang nào: phải tự bấm trang bị mất, đỡ in trùng.
  const [pages, setPages] = useState(() => (u.status === "done" ? [] : u.pages));
  const toggle = (p) => setPages((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p].sort()));
  return (
    <div className="bd-pickunit">
      <span className="bd-pickbar-info"><BinderNo id={u.from || u.b} cfg={cfg} /> {unitText(u, cfg)}</span>
      {u.status !== "extra" ? (
        <>
          <span className="bd-pages-pick" role="group" aria-label="Chọn trang cần in">
            {u.all.map((p) => <button key={p} type="button" className={`bd-toggle ${pages.includes(p) ? "is-on" : ""}`} aria-pressed={pages.includes(p)} onClick={() => toggle(p)}>{p} · {pageName(u.t, p)}</button>)}
          </span>
          <button type="button" className="btn" disabled={!pages.length || locked} title={locked ? "Trả lời lượt in trước đã" : undefined} onClick={() => onPrint([{ ...u, pages }])}>
            <Printer size={13} /> {pages.length ? `${u.log ? "In lại" : "In"} ${pages.length} tờ` : "Chọn trang cần in lại"}
          </button>
        </>
      ) : null}
      {["wait", "blocked"].includes(u.status) ? <button type="button" className="btn btn-ghost" onClick={() => onSkip([u])}>Không in</button> : null}
      {u.status === "part" ? <button type="button" className="btn btn-ghost" onClick={() => onWaive(u)}>Khỏi in {pagesText(u.pages)}</button> : null}
      {u.status === "skip" ? <button type="button" className="btn btn-ghost" onClick={() => onUnskip([u])}>Cho vào hàng chờ</button> : null}
    </div>
  );
}

export function BinderPage({ trades, resources, setupErrors, skills, binder, onChange, onOpenTrade }) {
  const cfg = binder.cfg;
  const accounts = resources.accounts;
  const report = useMemo(() => binderReport({ trades, state: binder, accounts, errors: setupErrors }), [trades, binder, accounts, setupErrors]);
  const [scope, setScope] = useRemembered("binderScope", { acc: "", b: "" });
  const [size, setSize] = useRemembered("binderBatch3", 10);
  const [printing, setPrinting] = useState(null); // { units, start }
  const [indexOpen, setIndexOpen] = useState(false);
  const [pickedKey, setPickedKey] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(readPending);

  const acc = report.accs.some((a) => a.name === scope.acc) ? scope.acc : "";
  const focus = scope.b;
  const queue = report.wait.filter((u) => (!acc || u.acc === acc) && (!focus || u.b === focus));
  const batch = nextBatch(queue, Number(size) || 10, report.cmp);
  const scopeText = [acc, focus ? `bìa ${binderInfo(focus, cfg).no}` : ""].filter(Boolean).join(" · ");
  const mine = report.units.filter((u) => !acc || u.acc === acc);
  const first = queue.length > 20 && !mine.some((u) => u.log || u.status === "skip");
  const paperJobs = report.move.length + report.stale.length + report.extra.length + report.ghosts.length;
  const redo = [...report.move, ...report.stale].slice(0, 30).sort(report.cmp);
  const cells = useMemo(() => new Map(report.groups.flatMap((g) => gridCells(g)).map((c) => [c.key, c])), [report]);
  const picked = cells.get(pickedKey) || null;
  const totals = useMemo(() => {
    const closed = trades.filter((t) => computeResult(t).status === "closed");
    const count = (copies) => closed.reduce((n, t) => n + requiredBinders(t, { ...cfg, copies }, setupErrors).length * pagesOf(t).length, 0);
    return { n: closed.length, one: count("one"), all: count("all") };
  }, [trades, cfg, setupErrors]);

  const clearPending = () => { writeLocalUi(PENDING, ""); setPending(null); };
  const remember = (rows) => {
    clearPending();
    setPrinting(null);
    const kept = rows.map((u) => ({ ...u, pages: u.pages.filter((p) => !(u.bad || []).includes(p)) })).filter((u) => u.pages.length);
    const next = markPrinted(binder, rows, accounts);
    if (next !== binder) onChange(next);
    if (!kept.length) { setNote("Chưa ghi nhớ tờ nào, các lệnh vẫn nằm trong hàng chờ."); return; }
    const where = filing(kept, cfg).map((a) => `${a.acc}: ${a.binders.map((b) => `bìa ${b.no} (${b.n} lệnh)`).join(", ")}`).join(" · ");
    const moved = kept.filter((u) => u.status === "move" && u.pages.includes(1));
    const old = kept.filter((u) => u.status === "stale" || (u.status === "done" && u.log));
    setNote([
      `Đã ghi nhớ ${sheetCount(kept)} tờ của ${kept.length} lệnh. Cất giấy — ${where}.`,
      moved.length ? `Lệnh chuyển bìa (${moved.map((u) => codeOf(u.t)).join(", ")}): rút bộ cũ ra, bỏ tờ cũ của trang vừa in lại, kẹp trang mới vào rồi cất sang bìa mới.` : "",
      old.length ? `Lệnh in lại (${old.map((u) => codeOf(u.t)).join(", ")}): bỏ tờ cũ, thay bằng tờ mới.` : "",
    ].filter(Boolean).join(" "));
  };
  const open = (units, start) => { setNote(""); setPrinting({ units, start }); };
  const started = (units) => { const v = { at: Date.now(), rows: units.map((u) => [unitKey(u), u.pages]) }; writeLocalUi(PENDING, JSON.stringify(v)); setPending(v); };
  // Lượt còn treo: lấy lại đúng các trang đã cho in. Máy khác đã ghi nhớ rồi (giấy đủ, ghi sau lúc bấm In) thì thôi hỏi.
  const pendingUnits = useMemo(() => {
    if (!pending) return [];
    const want = new Map(pending.rows);
    const later = binder.batches.filter((x) => Date.parse(x.at) >= pending.at).flatMap((x) => x.list.map(([id, b]) => `${id}:${b}`));
    return report.units.filter((u) => want.has(unitKey(u)) && !later.includes(unitKey(u))).map((u) => ({ ...u, pages: u.all.filter((p) => want.get(unitKey(u)).includes(p)) })).filter((u) => u.pages.length);
  }, [pending, report, binder.batches]);
  useEffect(() => { if (pending && !printing && !pendingUnits.length) clearPending(); }); // eslint-disable-line react-hooks/exhaustive-deps
  const locked = pendingUnits.length > 0;
  const skip = (list) => onChange(setSkip(binder, list, true));
  const unskip = (list) => onChange(setSkip(binder, list, false));
  const skipOld = (list) => { skip(list); setNote(`Đã bỏ ${list.length} lệnh khỏi hàng chờ. Đổi ý thì mở "Cài đặt bìa" ở cuối trang, hoặc bấm từng ô ở bảng soát.`); };
  const setCfg = (patch) => onChange({ ...binder, cfg: { ...cfg, ...patch } });

  if (!report.closed) return <div className="empty-state"><Printer size={28} color="var(--text-dim)" /><p>Chưa có lệnh nào đóng để in.</p></div>;

  return (
    <div className="bd-page">
      {locked && !printing ? (
        <div className="bd-pending" role="alert">
          <AlertTriangle size={16} />
          <span>Lượt in lúc {stamp(pending.at)} ({pendingUnits.length} lệnh, {sheetCount(pendingUnits)} tờ) chưa trả lời: giấy đã ra đủ chưa?</span>
          <button type="button" className="btn btn-primary" onClick={() => remember(pendingUnits)}>Đã ra đủ</button>
          <button type="button" className="btn" onClick={() => open(pendingUnits, "pick")}>Có tờ hỏng / thiếu</button>
          <button type="button" className="btn btn-ghost" onClick={() => remember([])}>Chưa in tờ nào</button>
        </div>
      ) : null}
      {binder.old ? (
        <div className="bd-pending" role="status">
          <AlertTriangle size={16} />
          <span>{binder.old} lệnh đã in theo kiểu cũ (một tờ dọc có cả hai ảnh) được đưa về lại hàng chờ, vì giờ mỗi lệnh là một bộ 3 trang. Tờ cũ bỏ đi được.</span>
          <button type="button" className="btn btn-ghost" onClick={() => onChange({ ...binder, old: 0 })}>Đã hiểu</button>
        </div>
      ) : null}
      {note ? <p className="bd-note" role="status"><Check size={14} /> {note}</p> : null}

      <BinderTable report={report} cfg={cfg} acc={acc} b={focus} onScope={setScope} />

      <h3 className="block-title">Hàng chờ in{scopeText ? ` · ${scopeText}` : ""}</h3>
      <div className="bd-queue">
        <div className="bd-queue-row">
          <span className="bd-queue-num">{queue.length}<small> lệnh chờ in · {sheetCount(queue)} tờ</small></span>
          <label className="bd-inline">Mỗi lượt
            <select className="input" value={size} onChange={(e) => setSize(Number(e.target.value))}>
              {[5, 10, 20, 30].map((n) => <option key={n} value={n}>{n} lệnh</option>)}
            </select>
          </label>
          <button type="button" className="btn btn-primary" disabled={!batch.length || locked} onClick={() => open(batch)} title={locked ? "Trả lời lượt in trước đã" : "Mở trang xem trước rồi in"}>
            <Printer size={14} /> {batch.length ? `Xem và in ${batch.length} lệnh (${sheetCount(batch)} tờ)` : "Không còn lệnh nào chờ in"}
          </button>
        </div>
        {batch.length ? (
          <div className="bd-chips">
            {batch.map((u) => (
              <button key={unitKey(u)} type="button" className="bd-code-chip" onClick={() => onOpenTrade(u.t)} title={`${u.acc} · ${binderInfo(u.b, cfg).label}${u.why.length ? ` · ${u.why.join(" · ")}` : ""}`}>
                <BinderNo id={u.b} cfg={cfg} /> {codeOf(u.t)}{u.status === "part" ? <small>{pagesText(u.pages)}</small> : null}
              </button>
            ))}
          </div>
        ) : null}
        {first ? <OldTrades key={acc} report={report} cfg={cfg} acc={acc} first onSkip={skipOld} onUnskip={unskip} /> : null}
      </div>

      {report.blocked.length ? (
        <>
          <h3 className="block-title">Chưa nên in ({report.blocked.length})</h3>
          <p className="field-hint">Điền nốt rồi in một lần, khỏi phải in thêm.</p>
          <div className="bd-list">
            {report.blocked.map((u) => (
              <TodoRow key={unitKey(u)} unit={u} cfg={cfg} text={`thiếu ${u.lacks.join(", ")}`} onOpen={onOpenTrade}>
                <button type="button" className="btn btn-ghost" disabled={locked} onClick={() => open([u])}>Vẫn in</button>
                <button type="button" className="btn btn-ghost" onClick={() => skip([u])}>Không in</button>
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
                text={<>rút khỏi bìa {binderInfo(u.from, cfg).no}, sang <b>{homeOf(u, cfg)} · {binderInfo(u.b, cfg).name}</b>{u.why.length ? ` (${u.why.join(" · ")})` : ""}</>}>
                <button type="button" className="btn btn-ghost" disabled={locked} onClick={() => open([u])}>In lại {pagesText(u.pages)}</button>
                <button type="button" className="btn btn-ghost" title="Dùng giấy cũ: sửa số bìa ở trang 1 và tag loại lệnh bằng bút, rồi cất sang bìa mới" onClick={() => onChange(keepSheet(binder, u, accounts))}>Đã chuyển tay</button>
              </TodoRow>
            ))}
            {report.stale.map((u) => (
              <TodoRow key={unitKey(u)} unit={u} cfg={cfg} onOpen={onOpenTrade} text={`web đã sửa sau khi in: ${u.changes.join(", ")}`}>
                <button type="button" className="btn btn-ghost" disabled={locked} onClick={() => open([u])}>In lại {pagesText(u.pages)}</button>
                <button type="button" className="btn btn-ghost" onClick={() => onChange(keepSheet(binder, u, accounts))}>Giữ giấy cũ</button>
              </TodoRow>
            ))}
            {report.extra.map((u) => (
              <TodoRow key={unitKey(u)} unit={u} cfg={cfg} onOpen={onOpenTrade} text={`giấy dư ở bìa ${binderInfo(u.b, cfg).no}, rút cả bộ ra bỏ`}>
                <button type="button" className="btn btn-ghost" onClick={() => onChange(dropSheet(binder, u.t.id, u.b))}>Đã rút</button>
              </TodoRow>
            ))}
            {report.ghosts.map((g) => (
              <div key={`${g.id}:${g.b}`} className="bd-todo">
                <BinderNo id={g.b} cfg={cfg} />
                <span className="mono">{g.code}</span>
                <span className="bd-todo-text">{g.acc ? `${g.acc} · ` : ""}lệnh đã xoá khỏi nhật ký, rút bộ này ra bỏ</span>
                <span className="bd-todo-act"><button type="button" className="btn btn-ghost" onClick={() => onChange(dropSheet(binder, g.id, g.b))}>Đã rút</button></span>
              </div>
            ))}
          </div>
          {redo.length > 1 ? (
            <button type="button" className="btn" style={{ marginTop: 8 }} disabled={locked} onClick={() => open(redo)}>
              <Printer size={14} /> In lại {redo.length} lệnh này một lượt ({sheetCount(redo)} tờ)
            </button>
          ) : null}
        </>
      ) : null}

      <div className="bd-head-row">
        <h3 className="block-title">Bảng soát mã{acc ? ` · ${acc}` : ""}</h3>
        <button type="button" className="btn btn-ghost" onClick={() => setIndexOpen(true)}><ListOrdered size={14} /> In mục lục kẹp bìa</button>
      </div>
      <p className="field-hint">Mã lệnh chạy liền số, nên bìa thiếu số nào là sót lệnh đó. Bấm một ô để in lại trang bị mất, hoặc bỏ không in.</p>
      <div className="bd-check">
        <CodeGrid report={report} cfg={cfg} acc={acc} focus={focus} picked={picked} onPick={(c) => setPickedKey(c.key === pickedKey ? "" : c.key)} />
        {picked && picked.t ? (
          <div className="bd-pickbar" role="status">
            <div className="bd-pickbar-top">
              <button type="button" className="link-btn mono" title="Mở lệnh" onClick={() => onOpenTrade(picked.t)}>{codeOf(picked.t)}</button>
              <span>{picked.t.symbol} · {fmtR(computeResult(picked.t).rr)} · {picked.t.account}{picked.units.length ? "" : ` · ${STATUS_TEXT[picked.status]}`}</span>
              <button type="button" className="row-btn" aria-label="Đóng thanh này" onClick={() => setPickedKey("")}><X size={16} /></button>
            </div>
            {picked.units.map((u) => (
              <PickUnit key={`${unitKey(u)}:${u.status}:${u.pages.join()}`} unit={u} cfg={cfg} locked={locked} onPrint={open} onSkip={skip} onUnskip={unskip} onWaive={(x) => onChange(keepSheet(binder, x, accounts, true))} />
            ))}
          </div>
        ) : null}
      </div>

      {binder.batches.length ? (
        <>
          <h3 className="block-title">Các lượt in gần đây</h3>
          <div className="bd-list">
            {binder.batches.map((x) => (
              <div key={x.id} className="bd-todo">
                <span>{stamp(x.at)}</span>
                <span className="bd-todo-text">{x.n} lệnh, {x.sheets} tờ ({Object.entries(x.by || {}).map(([k, n]) => `${k} ${n}`).join(" · ")})</span>
                <span className="bd-todo-act">
                  <DangerConfirmButton label="Bấm nhầm, huỷ ghi nhớ" confirmLabel="Bấm lần nữa để huỷ"
                    onConfirm={() => { onChange(undoBatch(binder, x.id)); setNote(`Đã huỷ ghi nhớ lượt ${x.n} lệnh. Các lệnh về lại như trước lượt in.`); }} />
                </span>
              </div>
            ))}
          </div>
        </>
      ) : null}

      <Section num={<Settings2 size={14} />} title="Cài đặt bìa" collapsible defaultOpen={false}>
        <div className="bd-modes" role="group" aria-label="Cách xếp">
          {[["one", "Mỗi lệnh một bộ, ở đúng một bìa", `${totals.n} lệnh = ${totals.one} tờ. Không bao giờ có hai bộ của cùng một lệnh.`],
            ["all", "Bìa 1 có đủ mọi lệnh", `${totals.n} lệnh = ${totals.all} tờ. Lệnh thuộc bìa 2, 3, 4 in thêm một bộ cho bìa đó.`]].map(([id, title, sub]) => (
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
        <p className="field-hint">Ngưỡng dùng chung cho mọi tài khoản. Lệnh dính nhiều bìa thì xét theo thứ tự: Lỗi, Home-run, Lỗ đủ, rồi Thường. Đổi ngưỡng sau khi đã in thì web liệt kê lệnh nào cần chuyển bìa.</p>
        {!first ? <OldTrades key={acc} report={report} cfg={cfg} acc={acc} onSkip={skipOld} onUnskip={unskip} /> : null}
      </Section>

      {printing ? <PrintBinder units={printing.units} start={printing.start} cfg={cfg} resources={resources} setupErrors={setupErrors} skills={skills} onPrintStart={started} onConfirm={remember} onClose={() => setPrinting(null)} /> : null}
      {indexOpen ? <PrintIndex report={report} cfg={cfg} acc={acc} onClose={() => setIndexOpen(false)} /> : null}
    </div>
  );
}
