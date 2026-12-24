import { useEffect, useMemo, useState } from "react";
import { Download, Upload, Save } from "lucide-react";
import { ACCENT_PRESETS } from "../lib/constants.js";
import { BACKUP_KEEP } from "../lib/helpers.js";
import { DangerConfirmButton, Field, StatCard } from "./ui.jsx";
import { normalizeListsDeep } from "../lib/listContinue.js";

export function SettingsSection({ trades, resources, ledger, notes, lessons, processImprovements, problemLogs, newsLogs, journeyLog, tradingPlans, capitalPlan, skills, printBinder, journalFilterPresets, principles, setupLibrary, setupErrors, missedSetups, skippedSetups, setupVariants, reminders, capitalAccounts, capitalEntries, capitalFlows, uiSettings, onUiSettingsChange, slReminderSettings, symbolWatches, setupCheckLog, backups, onRestoreBackup, onBackupNow, onLoadBackups, inlineImageCount, imageMigration, onMigrateImages, onImportAll, onReset }) {
  const [msg, setMsg] = useState("");
  const [fixMsg, setFixMsg] = useState("");

  // Ghi chú cũ gõ "*" sát lề → đổi sang "•" và lùi vào như kiểu gõ mới. Tính sẵn để xem trước.
  const listFix = useMemo(() => {
    const acc = { lines: 0, fields: 0, samples: [] };
    const data = { trades, notes, lessons, processImprovements, problemLogs, newsLogs, journeyLog, tradingPlans, skills, setupLibrary, missedSetups, skippedSetups, setupVariants };
    const changed = {};
    Object.entries(data).forEach(([k, v]) => { const next = normalizeListsDeep(v, acc); if (next !== v) changed[k] = next; });
    return { ...acc, changed };
  }, [trades, notes, lessons, processImprovements, problemLogs, newsLogs, journeyLog, tradingPlans, skills, setupLibrary, missedSetups, skippedSetups, setupVariants]);
  const runListFix = async () => {
    const { lines, fields } = listFix;
    const failed = await onBackupNow(); // chụp lại trước để còn đường lùi
    if (failed) { setFixMsg(failed); return; }
    await onImportAll(listFix.changed);
    setFixMsg(`Đã đổi ${lines} dòng trong ${fields} ghi chú. Có bản sao lưu ngay trước khi đổi ở mục Sao lưu tự động.`);
  };

  const doExport = () => {
    const payload = { trades, resources, ledger, notes, lessons, processImprovements, problemLogs, newsLogs, journeyLog, tradingPlans, capitalPlan, skills, journalFilterPresets, principles, setupLibrary, setupErrors, uiSettings, missedSetups, skippedSetups, setupVariants, reminders, capitalAccounts, capitalEntries, capitalFlows, slReminderSettings, symbolWatches, setupCheckLog, printBinder, exportedAt: new Date().toISOString() };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `nhat-ky-giao-dich-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setMsg("Đã xuất file JSON.");
  };

  // Nhập tệp là THAY cả nhật ký: đọc xong chỉ đếm và hỏi, bấm đồng ý mới thay, và chụp lại bản đang có trước khi thay.
  const [incoming, setIncoming] = useState(null); // { data, name }
  const [busy, setBusy] = useState(false);
  const run = async (job, done) => {
    setBusy(true);
    const failed = await job();
    setBusy(false);
    setMsg(failed || done);
  };
  const acceptImport = () => run(async () => {
    const failed = await onBackupNow();
    if (failed) return failed;
    await onImportAll(incoming.data);
    setIncoming(null);
    return "";
  }, "Đã nhập dữ liệu. Bản trước khi nhập nằm ở mục Sao lưu tự động bên dưới.");
  useEffect(() => { onLoadBackups(); }, [onLoadBackups]);

  const doImport = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (!data || !Array.isArray(data.trades)) { setMsg("Tệp này không phải tệp nhật ký: không thấy danh sách lệnh."); return; }
        setMsg("");
        setIncoming({ data, name: file.name });
      } catch (err) {
        setMsg("File không hợp lệ, không đọc được.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  return (
    <div>
      <h3 className="block-title" style={{ marginTop: 0 }}>Giao diện</h3>
      <div className="account-form">
        <Field label="Theme">
          <div className="seg" style={{ maxWidth: 200 }}>
            <button type="button" className={`seg-btn ${uiSettings.mode === "dark" ? "seg-active" : ""}`} onClick={() => onUiSettingsChange({ ...uiSettings, mode: "dark" })}>Tối</button>
            <button type="button" className={`seg-btn ${uiSettings.mode === "light" ? "seg-active" : ""}`} onClick={() => onUiSettingsChange({ ...uiSettings, mode: "light" })}>Sáng</button>
          </div>
        </Field>
        <Field label="Màu chủ đạo">
          <div style={{ display: "flex", gap: 10 }}>
            {Object.entries(ACCENT_PRESETS).map(([key, hex]) => (
              <button type="button" key={key} onClick={() => onUiSettingsChange({ ...uiSettings, accent: key })}
                aria-label={key}
                style={{
                  width: 28, height: 28, borderRadius: "50%", background: hex, cursor: "pointer",
                  border: uiSettings.accent === key ? "2px solid var(--text)" : "2px solid transparent",
                  boxShadow: uiSettings.accent === key ? `0 0 0 2px ${hex}55` : "none",
                }} />
            ))}
          </div>
        </Field>
      </div>

      <h3 className="block-title">Nhập / Xuất dữ liệu</h3>
      <p className="field-hint" style={{ marginBottom: 12 }}>Toàn bộ giao dịch, tài nguyên, sổ vốn, ghi chú và thư viện setup được gộp vào một file JSON để sao lưu hoặc chuyển sang máy khác.</p>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
        <button type="button" className="btn btn-primary" onClick={doExport}><Download size={14} /> Xuất JSON</button>
        <label className="btn btn-ghost" style={{ cursor: "pointer" }}>
          <Upload size={14} /> Nhập JSON
          <input type="file" accept="application/json" style={{ display: "none" }} onChange={doImport} />
        </label>
      </div>
      {incoming ? (
        <div className="draft-banner" role="alert">
          <span>
            Tệp <b>{incoming.name}</b> có <b>{incoming.data.trades.length} lệnh</b>, nhật ký đang có <b>{trades.length} lệnh</b>. Nhập là
            thay toàn bộ, không phải cộng thêm. App tự chụp lại bản đang có trước khi thay.
          </span>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={acceptImport}>{busy ? "Đang chụp lại…" : "Thay bằng tệp này"}</button>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setIncoming(null)}>Thôi</button>
        </div>
      ) : null}
      {msg ? <p className="field-hint" style={{ color: "var(--accent)" }}>{msg}</p> : null}

      <h3 className="block-title">Kho ảnh</h3>
      <p className="field-hint" style={{ marginBottom: 12 }}>
        Ảnh tải lên giờ được đẩy sang Supabase Storage, trong dữ liệu chỉ lưu đường dẫn — nhẹ hơn nhiều và không còn giới hạn 1.5MB.
        Cần chạy file <code>supabase-storage-setup.sql</code> một lần trong Supabase → SQL Editor để tạo kho ảnh.
      </p>
      {inlineImageCount > 0 ? (
        <>
          <p className="field-hint" style={{ marginBottom: 10, color: "var(--accent)" }}>
            Còn {inlineImageCount} ảnh cũ đang nhúng thẳng trong dữ liệu. Chuyển sang kho ảnh để dữ liệu nhẹ lại và bản sao lưu giữ được ảnh.
          </p>
          <button type="button" className="btn btn-primary" disabled={imageMigration?.running} onClick={onMigrateImages}>
            <Upload size={14} /> {imageMigration?.running ? "Đang chuyển..." : `Chuyển ${inlineImageCount} ảnh lên kho ảnh`}
          </button>
        </>
      ) : (
        <p className="empty-note">Không còn ảnh nào nhúng thẳng trong dữ liệu.</p>
      )}
      {imageMigration && !imageMigration.running ? (
        <p className="field-hint" style={{ marginTop: 10, color: imageMigration.failed ? "var(--loss)" : "var(--win)" }}>
          {imageMigration.message}
        </p>
      ) : null}

      <h3 className="block-title">Sao lưu tự động</h3>
      <p className="field-hint" style={{ marginBottom: 12 }}>
        Cứ 7 ngày mở web một lần, hệ thống tự chụp lại toàn bộ dữ liệu và giữ {BACKUP_KEEP} bản gần nhất.
        Một bản cũng được chụp ngay trước khi bạn bấm "Xóa toàn bộ dữ liệu". Khôi phục sẽ ghi đè dữ liệu hiện tại bằng bản đã chọn. Bản sao lưu giữ toàn bộ chữ và đường dẫn ảnh, nhưng bỏ ảnh base64 còn sót lại để không phình dung lượng — chuyển chúng lên kho ảnh ở trên thì bản sao lưu sẽ giữ được đầy đủ.
      </p>
      <p className="field-hint" style={{ marginBottom: 12 }}>
        Các bản này nằm chung cơ sở dữ liệu với dữ liệu gốc. Bản dự phòng nằm ngoài: mỗi tuần bot gửi một file JSON vào Telegram
        (bật / đổi giờ ở Thông báo → Lịch nhắc → Việc định kỳ → Sao lưu tuần ra Telegram) — khôi phục bằng nút Nhập JSON ở trên.
      </p>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => run(onBackupNow, "Đã chụp một bản sao lưu mới.")}><Save size={14} /> Sao lưu ngay</button>
      </div>
      {!backups ? <p className="empty-note">Đang tải các bản sao lưu…</p> : backups.length === 0 ? (
        <p className="empty-note">Chưa có bản sao lưu nào — bấm "Sao lưu ngay" để tạo bản đầu tiên.</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {backups.map((b) => (
            <div key={b.id} className="backup-row">
              <span className="mono">{new Date(b.createdAt).toLocaleString("vi-VN")}</span>
              <span className="field-hint" style={{ flex: 1 }}>
                {b.counts ? `${b.counts.trades} lệnh · ${b.counts.lessons} bài học · ${b.counts.missedSetups + b.counts.skippedSetups + (b.counts.setupVariants || 0)} setup miss/skip/biến thể` : ""}
                {b.sizeKB ? ` · ${b.sizeKB} KB` : ""}
              </span>
              <DangerConfirmButton label="Khôi phục" confirmLabel="Bấm lần nữa để ghi đè" onConfirm={() => run(() => onRestoreBackup(b.id), "Đã khôi phục. Bản trước khi khôi phục cũng được chụp lại, nằm đầu danh sách này.")} />
            </div>
          ))}
        </div>
      )}

      <h3 className="block-title">Danh sách trong ghi chú cũ</h3>
      <p className="field-hint" style={{ marginBottom: 12 }}>
        Đổi các dòng <b>*</b> thành <b>•</b> và lùi các danh sách đang sát lề vào 2 dấu cách — giống kiểu gõ mới. Chữ thường,
        tên mã, tiêu đề một dòng không bị đụng tới. Tự sao lưu ngay trước khi đổi.
      </p>
      {listFix.lines ? (
        <div className="account-form" style={{ paddingBottom: 12 }}>
          <p style={{ margin: "0 0 8px", fontSize: 13 }}>Tìm thấy <b>{listFix.lines} dòng</b> trong <b>{listFix.fields} ghi chú</b> cần đổi.</p>
          <details style={{ marginBottom: 10 }}>
            <summary className="field-hint" style={{ cursor: "pointer", color: "var(--accent)" }}>Xem vài ví dụ trước / sau</summary>
            {listFix.samples.map((x, i) => (
              <div key={i} className="list-fix-sample">
                <pre>{x.before}</pre>
                <pre>{x.after}</pre>
              </div>
            ))}
          </details>
          <DangerConfirmButton label="Đổi ngay" confirmLabel="Bấm lần nữa — sao lưu rồi đổi" onConfirm={runListFix} />
        </div>
      ) : <p className="empty-note">Không còn ghi chú nào cần đổi.</p>}
      {fixMsg ? <p className="field-hint" style={{ color: "var(--win)" }}>{fixMsg}</p> : null}

      <h3 className="block-title">Vùng nguy hiểm</h3>
      <p className="field-hint" style={{ marginBottom: 12 }}>Xóa toàn bộ giao dịch, tài nguyên, sổ vốn, ghi chú và setup mẫu. Không thể hoàn tác.</p>
      <DangerConfirmButton label="Xóa toàn bộ dữ liệu" confirmLabel="Bấm lần nữa để xác nhận xóa hết" onConfirm={onReset} />

      <h3 className="block-title">Dung lượng hiện tại</h3>
      <div className="stat-grid" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
        <StatCard label="Giao dịch" value={trades.length} />
        <StatCard label="Tài khoản" value={resources.accounts.length} />
        <StatCard label="Ghi chú" value={notes.length} />
        <StatCard label="Bài học" value={lessons.length} />
        <StatCard label="Vấn đề" value={problemLogs.length} />
        <StatCard label="Tin tức" value={newsLogs.length} />
        <StatCard label="Log hành trình" value={(journeyLog && journeyLog.entries ? journeyLog.entries.length : 0)} />
        <StatCard label="Kỹ năng" value={(skills || []).length} />
        <StatCard label="Setup mẫu" value={setupLibrary.length} />
        <StatCard label="Setup bị miss" value={missedSetups.length} />
        <StatCard label="Setup bị skip" value={skippedSetups.length} />
        <StatCard label="Setup biến thể" value={setupVariants.length} />
        <StatCard label="Nhắc nhở" value={reminders.length} />
      </div>
    </div>
  );
}
