import { useMemo, useState } from "react";
import { useNavTab } from "../lib/useBackNav.js";
import { ArrowDown, ArrowUp, Ban, Bug, Check, Pencil, Plus, X } from "lucide-react";
import { ConfirmButton, StatCard } from "./ui.jsx";
import { convertSetupErrorKind, emptySetupError, fmt, fmtR, isNoGo, moveSetupError, nextOrder, noGoStats, setupErrorStats, sortSetupErrors, stripSetupError, uid } from "../lib/helpers.js";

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

function ErrorRow({ item, usedCount, showSetup, rank, canUp, canDown, onMove, onSave, onRemove, onConvert }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(item.name);
  const [note, setNote] = useState(item.note || "");
  const start = () => { setName(item.name); setNote(item.note || ""); setEditing(true); };
  const save = () => {
    const v = name.trim();
    if (v) onSave({ ...item, name: v, note: note.trim() });
    setEditing(false);
  };

  if (editing) {
    return (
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
    );
  }
  return (
    <div className="resource-item">
      <span className="err-rank">{rank}</span>
      <span style={{ flex: 1, cursor: "text", minWidth: 0 }} onClick={start}>
        <b>{item.name}</b>
        {showSetup ? <span className="err-note"> · {item.setup || "chung"}</span> : null}
        {item.note ? <span className="err-note"> — {item.note}</span> : null}
      </span>
      <span className="err-used">{usedCount ? `${usedCount} lệnh${isNoGo(item) ? " vào dù dính" : ""}` : "chưa dùng"}</span>
      <span style={{ display: "flex", gap: 4 }}>
        {onMove ? (
          <>
            <button type="button" className="row-btn" disabled={!canUp} onClick={() => onMove(item.id, -1)}
              title="Đưa lên trên" aria-label="Đưa lên trên"><ArrowUp size={13} /></button>
            <button type="button" className="row-btn" disabled={!canDown} onClick={() => onMove(item.id, 1)}
              title="Đưa xuống dưới" aria-label="Đưa xuống dưới"><ArrowDown size={13} /></button>
          </>
        ) : null}
        {onConvert ? (
          <button type="button" className="row-btn" onClick={() => onConvert(item.id, !isNoGo(item))}
            title={isNoGo(item) ? "Chuyển về bộ lỗi (lệnh đã tick đi theo)" : "Chuyển thành điều ĐỪNG VÀO — soát trước khi vào lệnh (lệnh đã tick đi theo)"}
            aria-label={isNoGo(item) ? "Chuyển về lỗi" : "Chuyển thành đừng vào"}>
            {isNoGo(item) ? <Bug size={13} /> : <Ban size={13} />}
          </button>
        ) : null}
        <button type="button" className="row-btn" onClick={start} aria-label="Sửa"><Pencil size={13} /></button>
        <ConfirmButton onConfirm={() => onRemove(item)} />
      </span>
    </div>
  );
}

const SORT_MODES = [
  { id: "manual", label: "Thứ tự của bạn", hint: "Bạn tự xếp — thứ tự này cũng là thứ tự chip lỗi hiện ra khi ghi lệnh." },
  { id: "count", label: "Hay mắc nhất", hint: "Xếp theo số lệnh đã dính lỗi. Đây là thực tế đo được, không phải cảm nhận." },
  { id: "loss", label: "Lỗ nhiều nhất", hint: "Xếp theo tiền mất ở các lệnh dính lỗi (quy đổi USD). Lỗi ít gặp mà mỗi lần mất to vẫn lên đầu." },
];

function CatalogTab({ kind = "err", errors, trades, resources, setup, onSetup, onChange, onMove, onRemove, onConvert }) {
  const nogo = kind === "nogo";
  const names = setupNames(resources, errors);
  const showAll = setup === "";
  const target = setup === SHARED ? "" : setup;
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState("manual");

  const ofKind = (errors || []).filter((e) => e && isNoGo(e) === nogo);
  const own = showAll ? ofKind : ofKind.filter((e) => (e.setup || "") === target);
  const shared = showAll || !target ? [] : ofKind.filter((e) => !e.setup);
  const usage = useMemo(() => {
    const map = {};
    (trades || []).forEach((t) => ((nogo ? t.noGoHits : t.setupErrors) || []).forEach((id) => { map[id] = (map[id] || 0) + 1; }));
    return map;
  }, [trades, nogo]);
  // Xếp theo "hay mắc" / "lỗ nhiều" thì lấy đúng con số của tab Thống kê, không đếm lại một kiểu khác.
  const perf = useMemo(() => {
    const fn = nogo ? noGoStats : setupErrorStats;
    const rows = fn(trades, errors, showAll || setup === SHARED ? "" : target, resources).rows;
    return new Map(rows.map((r) => [r.id, r]));
  }, [trades, errors, resources, setup, showAll, target, nogo]);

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
    // Mục mới xuống cuối danh sách của setup đó (cùng loại), không chen lên trên thứ tự người dùng đã xếp.
    const group = ofKind.filter((e) => (e.setup || "") === target);
    onChange([...(errors || []), { ...emptySetupError(target, kind), id: uid(), name: v, order: nextOrder(group) }]);
    setDraft("");
  };
  const save = (item) => onChange((errors || []).map((e) => (e.id === item.id ? item : e)));
  const modeDef = SORT_MODES.find((m) => m.id === mode) || SORT_MODES[0];

  return (
    <div>
      <p className="field-hint" style={{ marginBottom: 12 }}>
        {nogo
          ? <>Checklist <b>ĐỪNG VÀO</b> của từng setup: những điều mà dính vào thì bỏ lệnh. Hiện ở form lệnh mục 3 ngay khi chọn setup — soát trước khi bấm vào lệnh. Điều nào setup nào cũng cấm thì để ở "{SHARED_LABEL}". Lỗi hay mắc ở tab Bộ lỗi chuyển sang đây được bằng nút <Ban size={12} style={{ verticalAlign: -2 }} />.</>
          : <>Mỗi setup một bộ lỗi riêng. Lỗi nào setup nào cũng mắc thì để ở "{SHARED_LABEL}" — nó sẽ hiện ra khi ghi lệnh của mọi setup. Lỗi nào lặp lại mà nhìn thấy được trước khi vào lệnh thì bấm <Ban size={12} style={{ verticalAlign: -2 }} /> để biến nó thành điều <b>Đừng vào</b>.</>}
      </p>
      <SetupPicker names={names} value={setup} onChange={onSetup} />

      {showAll ? (
        <p className="field-hint" style={{ marginBottom: 12 }}>{nogo ? "Đang xem toàn bộ checklist đừng vào. Chọn một setup ở trên để thêm điều mới." : "Đang xem toàn bộ bộ lỗi. Chọn một setup ở trên để thêm lỗi mới."}</p>
      ) : (
        <div className="resource-add">
          <input className="input" value={draft} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
            placeholder={nogo
              ? (target ? `Đừng vào ${target} nếu… (VD: Ngược xu hướng D1)` : "Điều đừng vào dùng chung cho mọi setup...")
              : (target ? `Thêm lỗi cho setup ${target}...` : "Thêm lỗi dùng chung...")} />
          <button type="button" className="btn btn-primary" onClick={add}><Plus size={14} /> Thêm</button>
        </div>
      )}

      <div className="err-sort">
        <span className="err-sort-label">Xếp theo:</span>
        <div className="chip-group">
          {SORT_MODES.map((m) => (
            <button key={m.id} type="button" className={`chip-btn ${mode === m.id ? "chip-active" : ""}`} onClick={() => setMode(m.id)}>{m.label}</button>
          ))}
        </div>
      </div>
      <p className="field-hint" style={{ margin: "0 0 12px" }}>{nogo && mode === "manual" ? "Bạn tự xếp — đây cũng là thứ tự checklist Đừng vào hiện ở form lệnh." : nogo && mode === "count" ? "Xếp theo số lệnh đã vào dù dính điều đó." : nogo ? "Xếp theo tiền mất ở các lệnh vào dù dính (quy đổi USD)." : modeDef.hint}</p>

      {count === 0 ? <p className="empty-note">{nogo ? "Chưa có điều đừng vào nào cho mục này." : "Chưa có lỗi nào cho mục này."}</p> : null}
      {sections.map((sec) => (
        <div key={sec.key} className="resource-list" style={{ marginBottom: grouped ? 14 : 0 }}>
          {sec.label ? <h4 className="err-group">{sec.label}</h4> : null}
          {sec.items.map((e, i) => (
            <ErrorRow key={e.id} item={e} usedCount={usage[e.id] || 0} showSetup={showAll && !grouped}
              rank={`${i + 1}.`}
              canUp={i > 0} canDown={i < sec.items.length - 1}
              onMove={mode === "manual" ? onMove : null}
              onSave={save} onRemove={onRemove} onConvert={onConvert} />
          ))}
        </div>
      ))}

      {shared.length ? (
        <div style={{ marginTop: 16 }}>
          <h4 className="rec-title">{nogo ? "Kèm theo các điều đừng vào dùng chung" : "Kèm theo bộ lỗi dùng chung"}</h4>
          <p className="field-hint" style={{ marginBottom: 8 }}>{nogo ? "Những điều này" : "Những lỗi này"} cũng hiện khi ghi lệnh {target}. Sửa chúng ở mục "{SHARED_LABEL}".</p>
          <div className="chip-group">
            {sortSetupErrors(shared).map((e) => <span key={e.id} className="err-chip-static">{e.name}</span>)}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// Vào dù dính so với đã soát sạch — chênh lệch winrate / RR / tiền là cái giá của việc phá luật.
function NoGoStats({ errors, trades, resources, setup }) {
  const st = useMemo(() => {
    const base = noGoStats(trades, errors, setup === SHARED ? "" : setup, resources);
    return setup === SHARED ? { ...base, rows: base.rows.filter((r) => !r.setup) } : base;
  }, [trades, errors, setup, resources]);
  if (!st.total) return null;
  return (
    <div style={{ marginTop: 20 }}>
      <h4 className="rec-title">Vào phá luật tốn bao nhiêu</h4>
      <p className="field-hint" style={{ marginBottom: 12 }}>
        Đã soát <b>{st.checked}</b> / {st.total} lệnh{st.unchecked ? ` · ${st.unchecked} lệnh chưa soát (chưa tính)` : ""}. Soát ở form lệnh mục 3: tick điều đang dính, hoặc bấm "Đã soát — không dính điều nào".
      </p>
      <div className="stat-grid">
        <StatCard label="Soát sạch rồi vào" value={st.clear.count} tone="win" sub={perfSub(st.clear)} />
        <StatCard label="Vào dù dính" value={st.hit.count} tone={st.hit.count ? "loss" : ""} sub={perfSub(st.hit)} />
        <StatCard label="Lãi/lỗ khi soát sạch" value={fmt(st.clear.profit)} tone={st.clear.profit > 0 ? "win" : st.clear.profit < 0 ? "loss" : ""} sub="quy đổi USD" />
        <StatCard label="Lãi/lỗ khi vào dù dính" value={fmt(st.hit.profit)} tone={st.hit.profit > 0 ? "win" : st.hit.profit < 0 ? "loss" : ""} sub="quy đổi USD" />
      </div>
      {st.rows.some((r) => r.count) ? (
        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="table">
            <thead><tr><th>Điều đừng vào</th><th>Vào dù dính</th><th>Winrate</th><th>RR trung bình</th><th>Lãi/lỗ (USD)</th></tr></thead>
            <tbody>
              {st.rows.filter((r) => r.count).map((r) => (
                <tr key={r.id}>
                  <td><b>{r.name}</b>{setup && setup !== SHARED ? null : <span className="err-note"> · {r.setup || "chung"}</span>}</td>
                  <td>{r.count}</td>
                  <td>{r.winRate === null ? "—" : `${r.winRate.toFixed(0)}%`}</td>
                  <td className={r.avgRR > 0 ? "text-win" : r.avgRR < 0 ? "text-loss" : ""}>{fmtR(r.avgRR)}</td>
                  <td className={r.profit > 0 ? "text-win" : r.profit < 0 ? "text-loss" : ""}>{fmt(r.profit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="field-hint" style={{ marginTop: 10 }}>Chưa lệnh nào vào dù dính — giữ vậy là tốt nhất.</p>}
    </div>
  );
}

function perfSub(p) {
  const parts = [];
  parts.push(p.winRate === null ? "chưa có lệnh đóng" : `Winrate ${p.winRate.toFixed(0)}%`);
  if (p.avgRR !== null) parts.push(`RR TB ${fmtR(p.avgRR)}`);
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
              Lỗi hay gặp nhất{setup && setup !== SHARED ? ` của ${setup}` : ""}: <b>{top.name}</b> — {top.count} lệnh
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
                    <th>RR trung bình</th>
                    <th>Lãi/lỗ (USD)</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.rows.map((r) => (
                    <tr key={r.id}>
                      <td><b>{r.name}</b>{r.note ? <span className="err-note"> — {r.note}</span> : null}</td>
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

export function SetupErrorsPage({ errors, trades, resources, onChange, onTradesChange }) {
  const [tab, setTab] = useNavTab("setupErrorsTab", "catalog");
  // Setup đang chọn dùng chung cho cả hai tab: xem thống kê của DD rồi bấm sang "Bộ lỗi"
  // là sửa đúng bộ lỗi của DD, không phải mò chọn lại.
  const [setup, setSetup] = useState("");
  // Xóa lỗi thì gỡ luôn khỏi các lệnh đã tick — bỏ sót là lệnh đó kẹt ở nhóm "có lỗi" mà rỗng.
  const removeError = (item) => {
    onChange((errors || []).filter((e) => e.id !== item.id));
    const r = stripSetupError(trades, item.id);
    if (r.changed) onTradesChange(r.items);
  };
  const moveError = (id, delta) => {
    const r = moveSetupError(errors, id, delta);
    if (r.changed) onChange(r.items);
  };
  const convert = (id, toNoGo) => {
    const r = convertSetupErrorKind(errors, trades, id, toNoGo);
    onChange(r.errors);
    if (r.tradesChanged) onTradesChange(r.trades);
  };
  const noGoCount = (errors || []).filter((e) => e && e.name && isNoGo(e)).length;

  return (
    <div>
      <div className="subtabs">
        <button className={`subtab ${tab === "catalog" ? "subtab-active" : ""}`} onClick={() => setTab("catalog")}>
          <Bug size={13} style={{ marginRight: 5, verticalAlign: -2 }} />Bộ lỗi
        </button>
        <button className={`subtab ${tab === "nogo" ? "subtab-active" : ""}`} onClick={() => setTab("nogo")}>
          <Ban size={13} style={{ marginRight: 5, verticalAlign: -2 }} />Đừng vào{noGoCount ? ` (${noGoCount})` : ""}
        </button>
        <button className={`subtab ${tab === "stats" ? "subtab-active" : ""}`} onClick={() => setTab("stats")}>Thống kê lỗi</button>
      </div>
      {tab === "catalog" ? <CatalogTab errors={errors} trades={trades} resources={resources} setup={setup} onSetup={setSetup} onChange={onChange} onMove={moveError} onRemove={removeError} onConvert={convert} />
        : tab === "nogo" ? (
          <>
            <CatalogTab kind="nogo" errors={errors} trades={trades} resources={resources} setup={setup} onSetup={setSetup} onChange={onChange} onMove={moveError} onRemove={removeError} onConvert={convert} />
            <NoGoStats errors={errors} trades={trades} resources={resources} setup={setup} />
          </>
        )
        : <StatsTab errors={errors} trades={trades} resources={resources} setup={setup} onSetup={setSetup} />}
    </div>
  );
}
