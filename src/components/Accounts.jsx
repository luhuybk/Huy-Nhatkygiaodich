import { useState, useEffect, useMemo, useRef } from "react";
import { useNavTab } from "../lib/useBackNav.js";
import { usePutItem } from "../lib/putItem.js";
import { Pencil, ChevronLeft, PauseCircle, PlayCircle, ChevronDown } from "lucide-react";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, BarChart, Bar, Cell } from "recharts";
import { ACCENT, CURRENCIES, FLOW_TYPES, GRID, LOSS, MUTED, WIN, tooltipCursor, tooltipItemStyle, tooltipLabelStyle, tooltipStyle } from "../lib/constants.js";
import { ChartCard, ConfirmButton, DangerConfirmButton, Field, FoldForm, IdSelect, MoneyInput, StatCard } from "./ui.jsx";
import { assetGroupOfSymbol } from "../lib/assetGroups.js";
import { accountCodePrefix, recodeAccount } from "../lib/tradeCode.js";
import { entryRiskNote } from "../lib/openSl.js";
import { breakEvenText, ACCOUNT_COLORS, accountColor, computeResult, countedAccounts, familyScope, rootAccounts, totalOpenRisk, accountBalance, accountOpenRisk, buildBalanceCurve, buildGrowthSeries, closedOf, computeAdvancedMetrics, emptyFlow, fmt, fmtMoney, toUSD, uid, fxRate, missingFxAccounts, todayStr } from "../lib/helpers.js";

// Ngưỡng cảnh báo rủi ro tổng. 6% là "đang gánh nặng", 10% là một phiên xấu đủ thổi bay
// hai tháng lãi — đặt ở đây để sau này chỉnh một chỗ.
const TOTAL_RISK_WARN = 6;
const TOTAL_RISK_DANGER = 10;

// Chia lệnh của tài khoản sắp xóa theo khung (gộp "Hàng Hóa" vào các tài khoản Trading theo khung):
// mỗi khung gợi ý sẵn một tài khoản đích — tài khoản ghi khung đó ở form, không có thì tài khoản có
// nhiều lệnh FX / hàng hóa ở khung đó nhất (bỏ qua lệnh cổ phiếu, vì "D" của US Stock không phải "D"
// của Trading - Dài).
function guessTimeframeTargets(source, owned, accounts, trades) {
  const leaves = accounts.filter((a) => a.id !== source.id && !accounts.some((x) => x.parentId === a.id));
  const tfs = [...new Set(owned.map((t) => t.timeframe || ""))].sort((a, b) => (a === "") - (b === "") || a.localeCompare(b));
  const out = {};
  tfs.forEach((tf) => {
    if (!tf) { out[tf] = ""; return; }
    const own = leaves.find((a) => (a.timeframes || []).includes(tf));
    if (own) { out[tf] = own.name; return; }
    const score = new Map();
    trades.forEach((t) => {
      if (!t || t.timeframe !== tf || t.account === source.name) return;
      const acc = leaves.find((a) => a.name === t.account);
      if (!acc || ["us", "vn"].includes(assetGroupOfSymbol(t.symbol, acc.currency))) return;
      score.set(acc.name, (score.get(acc.name) || 0) + 1);
    });
    const best = [...score.entries()].sort((a, b) => b[1] - a[1])[0];
    out[tf] = best ? best[0] : "";
  });
  return out;
}

const BY_TIMEFRAME = "__bytf";
// So tên tài khoản: không phân biệt hoa thường, bỏ khoảng trắng thừa ("Trading  - h4 " = "Trading - H4").
const nameKey = (x) => String(x || "").trim().replace(/\s+/g, " ").toLowerCase();

// Bảng xác nhận khi ngừng một tài khoản: số dư còn lại chuyển đi đâu, có tắt lịch nhắc và bỏ mảng vốn
// chỉ gắn tài khoản này không. Lệnh cũ không đụng tới.
function StopAccountPanel({ info, accounts, onConfirm, onCancel }) {
  const { account, balance, currency, openCount, markets } = info;
  const [to, setTo] = useState("");
  const [offSchedules, setOffSchedules] = useState(true);
  const [dropMarkets, setDropMarkets] = useState(true);
  const targets = accounts.filter((a) => a.id !== account.id && !a.closed && !accounts.some((x) => x.parentId === a.id));
  const amount = Math.round(balance * 100) / 100;
  return (
    <div className="risk-alert-banner acct-stop" style={{ marginTop: 16 }}>
      <div className="risk-alert-body" style={{ flex: 1, minWidth: 260 }}>
        <span className="risk-alert-title">Ngừng tài khoản "{account.name}"</span>
        <p className="risk-alert-line">
          Lệnh cũ giữ nguyên ở tài khoản này — lịch sử, báo cáo các kỳ trước và ma trận vẫn đúng. Tài khoản chỉ biến khỏi các ô chọn
          khi nhập lệnh mới, đối chiếu file sàn và thanh chuyển tài khoản. Bật lại được bất cứ lúc nào.
        </p>
        {openCount ? <p className="risk-alert-line text-loss">Còn {openCount} lệnh đang mở — nên đóng xong rồi hãy ngừng, không thì chúng không hiện ở ô chọn tài khoản khi sửa lệnh khác.</p> : null}
        <div className="acct-stop-rows">
          <label className="acct-stop-row">
            <span>Số dư còn lại <b className="mono">{fmtMoney(amount, currency)}</b> chuyển sang</span>
            <select className="input" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">— Không chuyển (vốn ảo, bỏ khỏi tổng vốn) —</option>
              {targets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="mc-check"><input type="checkbox" checked={offSchedules} onChange={(e) => setOffSchedules(e.target.checked)} /> <span>Tắt lịch nhắc dời SL / kiểm tra setup của tài khoản này</span></label>
          {markets.length ? (
            <label className="mc-check"><input type="checkbox" checked={dropMarkets} onChange={(e) => setDropMarkets(e.target.checked)} /> <span>Xoá mảng vốn chỉ gắn tài khoản này: <b>{markets.map((m) => m.name).join(", ")}</b></span></label>
          ) : null}
        </div>
      </div>
      <div style={{ display: "flex", gap: 8, alignSelf: "flex-end" }}>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Hủy</button>
        <DangerConfirmButton label="Ngừng tài khoản" confirmLabel="Bấm lần nữa để ngừng"
          onConfirm={() => onConfirm({ accountId: account.id, transferTo: to, amount: to && amount > 0 ? amount : 0, offSchedules, dropMarkets: dropMarkets && markets.length > 0 })} />
      </div>
    </div>
  );
}

// Tên tài khoản kiểu "TEST EA" mà chưa có lệnh nào: gợi ý đánh dấu là tài khoản thử, không tự đánh dấu.
const looksTest = (name) => /(^|[^a-z])test/i.test(name || "");

export function AccountsList({ accounts, ledger, trades, slLeft, timeframes, capitalPlan, onChange, onStopAccount, onMoveTrades, onMoveTradesBy, fxRates, onFxRatesChange, onView, editTarget, onEditConsumed, deleteTarget, onDeleteConsumed }) {
  const blank = { id: null, name: "", broker: "", currency: "USD", initialBalance: "", parentId: "", syncBrokerTime: true, test: false, timeframes: [], mt5Login: "", dnseAccount: "", codePrefix: "" };
  const [form, setForm] = useState(blank);
  const put = usePutItem(accounts, form.id);
  const [error, setError] = useState("");
  const setF = (k) => (v) => setForm((p) => ({ ...p, [k]: v }));

  useEffect(() => {
    if (editTarget) { setForm({ ...blank, ...editTarget }); setError(""); onEditConsumed(); }
  }, [editTarget]);

  const submit = () => {
    // Lệnh gắn với tài khoản bằng TÊN: hai tài khoản trùng tên (kể cả lệch hoa thường / khoảng trắng)
    // là gộp lệnh vào nhau, không tách lại được — chặn ngay ở đây.
    const name = form.name.trim().replace(/\s+/g, " ");
    if (!name) { setError("Vui lòng nhập tên tài khoản."); return; }
    const twin = accounts.find((a) => a.id !== form.id && nameKey(a.name) === nameKey(name));
    if (twin) { setError(`Đã có tài khoản tên "${twin.name}"${twin.closed ? " (đã ngừng)" : ""} — đặt tên khác, trùng tên thì lệnh của hai tài khoản gộp vào nhau.`); return; }
    setError("");
    const payload = { ...form, name, initialBalance: Number(form.initialBalance) || 0 };
    if (form.id) onChange(put(payload));
    else onChange([...accounts, { ...payload, id: uid() }]);
    setForm(blank);
  };
  // Lệnh tham chiếu tài khoản bằng tên, nên xóa thẳng sẽ để lệnh mồ côi —
  // biến mất khỏi mọi thống kê theo tài khoản mà không báo gì. Bắt chuyển lệnh đi trước.
  const [pendingDelete, setPendingDelete] = useState(null);
  const [moveTarget, setMoveTarget] = useState("");
  const [tfTargets, setTfTargets] = useState({});
  const [pendingStop, setPendingStop] = useState(null);
  const askStop = (a) => {
    const sc = familyScope(a, accounts, fxRates);
    const markets = ((capitalPlan && capitalPlan.markets) || []).filter((m) => (m.accountIds || []).length && m.accountIds.every((id) => id === a.id));
    setPendingStop({
      account: a, balance: accountBalance(a, ledger, trades, sc), currency: sc.currency, markets,
      openCount: trades.filter((t) => t.account === a.name && computeResult(t).status === "open").length,
    });
  };
  const reopen = (a) => onChange(accounts.map((x) => (x.id === a.id ? { ...x, closed: false, closedAt: "" } : x)));
  const markTest = (a) => onChange(accounts.map((x) => (x.id === a.id ? { ...x, test: true } : x)));

  const doRemove = (id) => {
    onChange(accounts.filter((a) => a.id !== id).map((a) => (a.parentId === id ? { ...a, parentId: "" } : a)));
    if (form.id === id) setForm(blank);
    setPendingDelete(null);
    setMoveTarget("");
  };
  const remove = (id) => {
    const acc = accounts.find((a) => a.id === id);
    const owned = acc ? trades.filter((t) => t.account === acc.name) : [];
    if (owned.length) {
      const byTf = {};
      owned.forEach((t) => { byTf[t.timeframe || ""] = (byTf[t.timeframe || ""] || 0) + 1; });
      setPendingDelete({ account: acc, count: owned.length, byTf });
      setTfTargets(guessTimeframeTargets(acc, owned, accounts, trades));
      setMoveTarget("");
      return;
    }
    doRemove(id);
  };
  const confirmDeleteWithMove = () => {
    const acc = pendingDelete.account;
    if (moveTarget === BY_TIMEFRAME) {
      if (onMoveTradesBy) onMoveTradesBy(acc.name, tfTargets);
    } else {
      const target = accounts.find((a) => a.id === moveTarget);
      if (onMoveTrades) onMoveTrades(acc.name, target ? target.name : "");
    }
    doRemove(acc.id);
  };
  // Bấm "Xóa tài khoản" ở trang chi tiết: đi đúng luồng xóa của danh sách (còn lệnh thì hiện bảng
  // chuyển lệnh), không xóa thẳng để lệnh mồ côi.
  useEffect(() => {
    if (!deleteTarget) return;
    remove(deleteTarget);
    onDeleteConsumed();
  }, [deleteTarget]); // eslint-disable-line react-hooks/exhaustive-deps
  // Bảng chuyển lệnh nằm dưới form — cuộn tới để khỏi tưởng bấm xóa mà không có gì xảy ra.
  const pendingDeleteRef = useRef(null);
  const pendingDeleteId = pendingDelete ? pendingDelete.account.id : "";
  useEffect(() => {
    if (pendingDeleteId && pendingDeleteRef.current) pendingDeleteRef.current.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [pendingDeleteId]);
  const tfSplitReady = moveTarget !== BY_TIMEFRAME || Object.keys(pendingDelete ? pendingDelete.byTf : {}).every((tf) => tfTargets[tf]);
  const toggleFormTf = (tf) => {
    const cur = form.timeframes || [];
    setF("timeframes")(cur.includes(tf) ? cur.filter((x) => x !== tf) : [...cur, tf]);
  };

  // Gồm cả tài khoản mồ côi (nhóm cha đã bị xóa) — trước đây chúng biến mất khỏi cả trang này
  // lẫn mọi tổng cộng, vì không phải gốc mà cũng không nằm dưới gốc nào.
  // Tài khoản đã ngừng nằm riêng ở cuối trang và không cộng vào tổng vốn.
  const roots = rootAccounts(accounts).filter((a) => !a.closed);
  const childrenOf = (id) => accounts.filter((a) => a.parentId === id && !a.closed);
  const closedList = accounts.filter((a) => a.closed);
  const missingFx = missingFxAccounts({ accounts, fxRates }, null);
  // Cộng theo các tài khoản GỐC (mỗi gốc đã gộp cả nhánh của nó) thay vì chỉ cộng tài khoản lá:
  // tiền nằm ngay trên một tài khoản tổng trước đây bị bỏ sót khỏi tổng vốn.
  const counted = countedAccounts(accounts, trades);
  const skipped = accounts.filter((a) => a.name && !counted.includes(a));
  const risk = totalOpenRisk(accounts, ledger, trades, fxRates, slLeft);
  // Tổng vốn hiện tại lấy thẳng mẫu số của % rủi ro bên cạnh: hai con số trên cùng một hàng dùng chung một tổng.
  const leafBalanceSumUSD = toUSD(risk.equity, risk.currency, fxRates);
  const leafInitialSumUSD = rootAccounts(counted).reduce((s, a) => {
    const sc = familyScope(a, counted, fxRates);
    return s + toUSD(sc.initial, sc.currency, fxRates);
  }, 0);
  const usedCurrencies = Array.from(new Set(accounts.map((a) => a.currency).filter((c) => c && c !== "USD")));

  const renderCard = (a, parent) => {
    // Tài khoản tổng không có lệnh nào gắn thẳng vào nó — mọi số phải cộng từ các tài khoản
    // bên dưới, không thì thẻ "Forex" hiện 0 lệnh và 0 P&L dù bên dưới chạy hàng trăm lệnh.
    const sc = familyScope(a, accounts, fxRates);
    const bal = accountBalance(a, ledger, trades, sc);
    const initial = sc.initial;
    const accountTrades = trades.filter((t) => sc.names.has(t.account));
    const pnl = closedOf(accountTrades).reduce((s, x) => s + sc.convName(x.r.profit, x.t.account), 0);
    const growth = initial ? ((bal - initial) / Math.abs(initial)) * 100 : null;
    const openRisk = accountOpenRisk(a, ledger, trades, sc, slLeft);
    // Thẻ không thể là <button> vì bên trong đã có nút sửa/xóa — button lồng button là HTML sai.
    const leaf = !accounts.some((x) => x.parentId === a.id);
    return (
      <div key={a.id} className={`account-card account-card-colored ${a.closed ? "account-card-closed" : ""}`} style={{ "--acct": accountColor(a.name, accounts) }} role="button" tabIndex={0} onClick={() => onView(a.id)}
        onKeyDown={(e) => {
          // Enter/Space bấm trên nút con cũng nổi bọt lên đây, chỉ nhận phím khi chính thẻ đang focus.
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onView(a.id); }
        }}>
        <div className="account-card-head">
          <strong className="acct-name"><span className="acct-dot" />{a.name}</strong>
          {sc.isGroup ? <span className="account-group-tag" title={`Gộp ${sc.members.length} tài khoản: ${sc.members.map((x) => x.name).join(", ")}`}>nhóm · {sc.members.length}</span> : null}
          <span onClick={(e) => e.stopPropagation()} style={{ display: "flex", gap: 4 }}>
            {a.closed ? (
              <button type="button" className="row-btn" aria-label="Bật lại tài khoản" title="Bật lại — tài khoản hiện lại ở các ô chọn" onClick={() => reopen(a)}><PlayCircle size={13} /></button>
            ) : leaf && onStopAccount ? (
              <button type="button" className="row-btn" aria-label="Ngừng tài khoản" title="Ngừng tài khoản — giữ lịch sử, ẩn khỏi các ô chọn khi nhập mới" onClick={() => askStop(a)}><PauseCircle size={13} /></button>
            ) : null}
            <button type="button" className="row-btn" aria-label="Sửa tài khoản" onClick={() => { setForm({ ...blank, ...a }); setError(""); }}><Pencil size={13} /></button>
            <ConfirmButton onConfirm={() => remove(a.id)} />
          </span>
        </div>
        {parent ? <span className="account-card-parent">thuộc nhóm {parent.name}</span> : null}
        {a.test ? <span className="account-card-parent">Tài khoản thử, không tính vào tổng</span> : null}
        {a.closed ? <span className="account-card-parent">Đã ngừng{a.closedAt ? ` từ ${a.closedAt.slice(8, 10)}/${a.closedAt.slice(5, 7)}/${a.closedAt.slice(0, 4)}` : ""}</span> : null}
        <div className={`account-card-balance ${bal >= initial ? "text-win" : "text-loss"}`}>{fmt(bal)} <span className="mono" style={{ fontSize: 13 }}>{sc.currency}</span></div>
        {sc.mixed ? <span className="field-hint">Nhóm gồm nhiều loại tiền — quy về USD</span> : null}
        <div className="account-card-rows">
          <div><span>Số dư ban đầu</span><span className="mono">{fmt(initial)}</span></div>
          <div><span>Trading P&L</span><span className={`mono ${pnl >= 0 ? "text-win" : "text-loss"}`}>{pnl >= 0 ? "+" : ""}{fmt(pnl)}</span></div>
          <div><span>Tăng trưởng</span><span className="mono">{growth === null ? "—" : `${growth.toFixed(1)}%`}</span></div>
          <div><span>Số lệnh</span><span className="mono">{accountTrades.length}</span></div>
          <div><span>Rủi ro {openRisk.count ? `${openRisk.count} lệnh mở` : "đang mở"}</span><span className={`mono ${openRisk.pct >= 5 ? "text-loss" : ""}`}
            title={openRisk.unmeasured ? `${openRisk.unmeasured} lệnh chưa ghi rủi ro, không nằm trong con số này` : ""}>
            {openRisk.count === 0 ? "—" : `${openRisk.pct.toFixed(2)}%`}
            {entryRiskNote(openRisk) ? <span className="risk-was">{entryRiskNote(openRisk)}</span> : null}
            {openRisk.unmeasured ? <span className="text-loss risk-unmeasured">+{openRisk.unmeasured} lệnh chưa đo</span> : null}
          </span></div>
        </div>
        {!a.test && !a.closed && !accountTrades.length && looksTest(a.name) ? (
          <div className="acct-test-ask" onClick={(e) => e.stopPropagation()}>
            <span>Tài khoản thử? Vốn của nó đang cộng vào tổng.</span>
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => markTest(a)}>Không tính vào tổng</button>
          </div>
        ) : null}
      </div>
    );
  };
  const renderGroup = (a) => [renderCard(a, null), ...childrenOf(a.id).map((c) => renderCard(c, a))];

  return (
    <div>
      <div className="stat-grid acct-totals">
        <StatCard label="Tổng vốn ban đầu (quy đổi USD)" value={fmtMoney(leafInitialSumUSD, "USD")} />
        <StatCard label="Tổng vốn hiện tại (quy đổi USD)" value={fmtMoney(leafBalanceSumUSD, "USD")} tone={leafBalanceSumUSD >= leafInitialSumUSD ? "win" : "loss"}
          sub={skipped.length ? `Không tính ${skipped.map((a) => a.name).join(", ")}` : null} />
        <StatCard label="Rủi ro đang mở, tất cả tài khoản"
          value={risk.count ? `${risk.pct.toFixed(2)}%` : "0%"}
          sub={risk.count
            ? `${fmtMoney(risk.money, risk.currency)} trên ${risk.count} lệnh đang mở`
            : "Không có lệnh nào đang mở"}
          tone={risk.pct >= TOTAL_RISK_DANGER ? "loss" : risk.pct >= TOTAL_RISK_WARN ? "warn" : undefined} />
      </div>
      {entryRiskNote(risk) ? (
        <p className="field-hint risk-why">
          Lúc vào lệnh, rủi ro này là {risk.entryPct.toFixed(2)}% ({fmtMoney(risk.entryMoney, risk.currency)}).{" "}
          {risk.pct < risk.entryPct ? "Sau đó EA đã kéo SL lại gần, nên" : "Giờ SL đang xa hơn lúc đó, nên"} nếu mọi lệnh cùng chạm SL
          bây giờ thì mất {risk.pct.toFixed(2)}% ({fmtMoney(risk.money, risk.currency)}).
        </p>
      ) : null}
      {risk.pct >= TOTAL_RISK_WARN ? (
        <p className="error-text" style={{ marginTop: -10, marginBottom: 12 }}>
          {risk.pct.toFixed(2)}% tổng tài sản đang treo cùng lúc trên {risk.count} lệnh. Mỗi tài khoản nhìn riêng có thể
          vẫn nhỏ, nhưng một phiên xấu thì chúng ăn đòn cùng nhau — đây mới là con số bạn thật sự đang chịu.
        </p>
      ) : null}
      {risk.unmeasured ? (
        <p className="error-text" style={{ marginTop: -6, marginBottom: 12 }}>
          <b>{risk.unmeasured}/{risk.count} lệnh đang mở chưa ghi rủi ro</b> nên không nằm trong con số
          {" "}{risk.pct.toFixed(2)}% ở trên — rủi ro thật đang cao hơn thế. Cổ phiếu nhập từ sàn rơi hết vào
          nhóm này vì sàn không biết bạn đặt cắt lỗ ở đâu; điền "Số tiền rủi ro" cho từng lệnh là con số về đúng.
        </p>
      ) : null}
      {risk.orphan && risk.orphan.count ? (
        <p className="error-text" style={{ marginTop: -6, marginBottom: 12 }}>
          Trong đó <b>{risk.orphan.count} lệnh đang mở nằm ở tài khoản không còn trong Tài nguyên</b>
          {" "}({risk.orphan.accounts.join(", ")}) — đã xóa hoặc đổi tên.
          {risk.orphan.money ? ` Tiền rủi ro của chúng (${fmtMoney(risk.orphan.money, risk.currency)}) vẫn được cộng vào, nhưng vốn thì không cộng được nên % ở trên nghiêng về phía cao hơn thực tế.` : ""}
          {risk.orphan.unknown ? ` Còn ${risk.orphan.unknown} lệnh chưa tính được vì chỉ ghi %rủi ro, mà tính % thì cần số dư của tài khoản đã mất.` : ""}
          {" "}Gán lại tài khoản cho các lệnh này ở trang Nhật ký để con số về đúng.
        </p>
      ) : null}
      <p className="field-hint" style={{ marginBottom: 12 }}>
        Gộp nhóm bằng cách chọn "Thuộc nhóm" (VD: Forex H3 / H8 / D thuộc nhóm Forex). Thẻ của một tài khoản tổng hiện số liệu <b>gộp cả nhóm</b> — số dư, lệnh, P&amp;L và rủi ro đang mở đều cộng từ các tài khoản bên dưới. Tổng vốn phía trên cộng theo từng nhóm nên không đếm trùng. Bấm vào một thẻ để xem phân tích chi tiết.
      </p>
      {usedCurrencies.length > 0 ? (
        <div className="fx-panel">
          <span className="field-label">Tỷ giá quy đổi (1 USD = ?)</span>
          <div className="fx-rows">
            {usedCurrencies.map((c) => {
              const missing = fxRate(c, fxRates) === null;
              return (
                <div key={c} className={`fx-row ${missing ? "fx-row-missing" : ""}`}>
                  <span className="mono">{c}</span>
                  <input type="number" step="0.0001" className="input mono" value={fxRates[c] ?? ""}
                    placeholder="chưa có" title={missing ? `Chưa có tỷ giá — mọi số quy đổi USD đang cộng thẳng ${c} như USD` : undefined}
                    onChange={(e) => onFxRatesChange({ ...fxRates, [c]: Number(e.target.value) || 0 })} />
                </div>
              );
            })}
          </div>
          {missingFx.length ? (
            <span className="error-text">
              Chưa điền tỷ giá cho {missingFx.map((m) => m.currency).join(", ")} — mọi con số "quy đổi USD" trong app
              (Tổng quan, Báo cáo tuần, tin Telegram) đang cộng thẳng như USD, tức là sai.
            </span>
          ) : null}
          <span className="field-hint">Tỷ giá không tự cập nhật — chỉnh tay theo tỷ giá hiện tại khi cần.</span>
        </div>
      ) : null}
      <FoldForm name="account" label="Thêm tài khoản" editKey={form.id} always={!accounts.length} count={accounts.length}>
        <div className="grid-3">
          <Field label="Tên tài khoản">
            <input className="input" value={form.name} onChange={(e) => setF("name")(e.target.value)} placeholder="VD: Forex H3, US Stock, VN Stock..." />
          </Field>
          <Field label="Broker" hint="Ô chọn tài khoản khi ghi lệnh tách nhóm theo sàn này">
            <input className="input" list="broker-options" value={form.broker} onChange={(e) => setF("broker")(e.target.value)} placeholder="VD: Exness, ThinkMarkets, SSI..." />
            <datalist id="broker-options">{[...new Set(accounts.map((a) => String(a.broker || "").trim()).filter(Boolean))].map((b) => <option key={b} value={b} />)}</datalist>
          </Field>
          <Field label="Đơn vị tiền tệ">
            <input className="input" list="currency-options" value={form.currency} onChange={(e) => setF("currency")(e.target.value)} placeholder="USD" />
            <datalist id="currency-options">{CURRENCIES.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
        </div>
        <div className="grid-3">
          <Field label="Vốn ban đầu">
            <MoneyInput value={form.initialBalance} onChange={setF("initialBalance")} placeholder="0" />
          </Field>
          <Field label="Thuộc nhóm (tùy chọn)">
            <IdSelect value={form.parentId} onChange={setF("parentId")} items={accounts.filter((a) => a.id !== form.id)} placeholder="Không thuộc nhóm nào" />
          </Field>
          <Field label="Số tài khoản MT5 (tùy chọn)"
            hint="EA trên VPS báo lệnh mới kèm số này — khớp số thì lệnh tự vào đúng tài khoản, khung lấy theo khung của tài khoản.">
            <input className="input mono" inputMode="numeric" value={form.mt5Login || ""}
              onChange={(e) => setF("mt5Login")(e.target.value.replace(/\D/g, ""))} placeholder="VD: 213566823" />
          </Field>
          <Field label="Tiểu khoản DNSE (tùy chọn)"
            hint="Lệnh khớp trên DNSE (tự lấy từ email báo cáo khớp lệnh mỗi ngày) vào đúng tài khoản này. Chỉ một tài khoản chứng khoán VN thì bỏ trống cũng được.">
            <input className="input mono" inputMode="numeric" value={form.dnseAccount || ""}
              onChange={(e) => setF("dnseAccount")(e.target.value.replace(/\D/g, ""))} placeholder="VD: 0001234567" />
          </Field>
          <Field label="Mã trong số lệnh"
            hint={`Lệnh của tài khoản này đánh số ${accountCodePrefix(form)}-${String(new Date().getFullYear()).slice(2)}-001, 002… (mỗi năm đếm lại). Bỏ trống thì app tự đặt theo khung / tên. Đổi mã chỉ áp cho lệnh mới; muốn đổi cả lệnh cũ thì lưu xong bấm nút ở khung Mã lệnh.`}>
            <input className="input mono" value={form.codePrefix || ""} maxLength={6}
              onChange={(e) => setF("codePrefix")(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} placeholder={`Tự đặt: ${accountCodePrefix({ ...form, codePrefix: "" })}`} />
          </Field>
        </div>
        {(timeframes || []).length ? (
          <Field label="Khung thời gian của tài khoản (tùy chọn)"
            hint="Chọn tài khoản trong form lệnh là khung tự điền (khung chọn đầu tiên là mặc định), chọn khung trước thì tài khoản tự điền; lệnh ghi lệch khung sẽ được nhắc. Bỏ trống thì app tự đoán theo khung của lệnh gần nhất.">
            <div className="acct-tf-chips">
              {(timeframes || []).map((tf) => {
                const i = (form.timeframes || []).indexOf(tf);
                return (
                  <button key={tf} type="button" className={`lsn-pick-btn ${i >= 0 ? "lsn-pick-on lsn-pick-on-1" : ""}`} onClick={() => toggleFormTf(tf)}>
                    {tf}{i === 0 && form.timeframes.length > 1 ? <small className="acct-tf-default"> mặc định</small> : null}
                  </button>
                );
              })}
            </div>
          </Field>
        ) : null}
        <Field label="Màu tài khoản" hint="Dùng cho thẻ, bộ lọc, nhật ký và biểu đồ. Để Tự động thì app gán màu theo thứ tự.">
          <div className="acct-swatches">
            <button type="button" className={`acct-swatch acct-swatch-auto ${!form.color ? "acct-swatch-on" : ""}`} onClick={() => setF("color")("")}>Tự động</button>
            {ACCOUNT_COLORS.map((c) => (
              <button key={c} type="button" aria-label={`Màu ${c}`} className={`acct-swatch ${form.color === c ? "acct-swatch-on" : ""}`} style={{ background: c }} onClick={() => setF("color")(c)} />
            ))}
            <label className={`acct-swatch acct-swatch-custom ${form.color && !ACCOUNT_COLORS.includes(form.color) ? "acct-swatch-on" : ""}`}
              style={form.color && !ACCOUNT_COLORS.includes(form.color) ? { background: form.color } : undefined} title="Màu khác">
              +
              <input type="color" value={form.color || "#5b9cf5"} onChange={(e) => setF("color")(e.target.value)} />
            </label>
          </div>
        </Field>
        <label className={`checklist-item ${form.syncBrokerTime !== false ? "checklist-checked" : ""}`}>
          <input type="checkbox" checked={form.syncBrokerTime !== false}
            onChange={(e) => setF("syncBrokerTime")(e.target.checked)} />
          <span>
            Lấy cả giờ vào/ra khi đối chiếu file sàn
            <span className="field-hint" style={{ display: "block", margin: 0 }}>
              Bật cho forex và hàng hoá — vào ra trong ngày nên giờ khớp lệnh mới đáng tin.
              Tắt cho cổ phiếu giữ nhiều ngày: chỉ đồng bộ ngày, giữ nguyên giờ bạn tự ghi.
            </span>
          </span>
        </label>
        <label className={`checklist-item ${form.test ? "checklist-checked" : ""}`} style={{ marginTop: 8 }}>
          <input type="checkbox" checked={!!form.test} onChange={(e) => setF("test")(e.target.checked)} />
          <span>
            Tài khoản thử, không tính vào tổng
            <span className="field-hint" style={{ display: "block", margin: 0 }}>
              Dùng cho tài khoản demo hoặc thử EA. Tổng vốn và rủi ro tất cả tài khoản ở đầu trang sẽ bỏ qua nó.
            </span>
          </span>
        </label>
        {error ? <p className="error-text">{error}</p> : null}
        <div className="form-actions" style={{ marginTop: 4 }}>
          {form.id ? <button type="button" className="btn btn-ghost" onClick={() => setForm(blank)}>Hủy sửa</button> : null}
          <button type="button" className="btn btn-primary" onClick={submit}>{form.id ? "Cập nhật tài khoản" : "Thêm tài khoản"}</button>
        </div>
      </FoldForm>
      {pendingStop ? (
        <StopAccountPanel key={pendingStop.account.id} info={pendingStop} accounts={accounts} onCancel={() => setPendingStop(null)}
          onConfirm={(opts) => { setPendingStop(null); onStopAccount(opts); }} />
      ) : null}
      {pendingDelete ? (
        <div className="risk-alert-banner" ref={pendingDeleteRef} style={{ marginTop: 16, alignItems: "center", flexWrap: "wrap" }}>
          <div className="risk-alert-body" style={{ flex: 1, minWidth: 260 }}>
            <span className="risk-alert-title">Tài khoản "{pendingDelete.account.name}" đang có {pendingDelete.count} lệnh</span>
            <p className="risk-alert-line">Chọn tài khoản để chuyển các lệnh này sang trước khi xóa, nếu không chúng sẽ mất liên kết và biến mất khỏi mọi thống kê theo tài khoản.</p>
          </div>
          <select className="input" style={{ maxWidth: 240 }} value={moveTarget} onChange={(e) => setMoveTarget(e.target.value)}>
            <option value="">— Xóa luôn, không chuyển —</option>
            <option value={BY_TIMEFRAME}>Chia theo khung của từng lệnh…</option>
            {accounts.filter((a) => a.id !== pendingDelete.account.id).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn btn-ghost" onClick={() => { setPendingDelete(null); setMoveTarget(""); }}>Hủy</button>
            <DangerConfirmButton
              label={moveTarget ? "Chuyển lệnh rồi xóa" : "Vẫn xóa (bỏ liên kết)"}
              confirmLabel="Bấm lần nữa để xác nhận"
              disabled={!tfSplitReady}
              onConfirm={confirmDeleteWithMove} />
          </div>
          {moveTarget === BY_TIMEFRAME ? (
            <div className="acct-tf-split">
              {Object.entries(pendingDelete.byTf).sort((a, b) => (a[0] === "") - (b[0] === "") || a[0].localeCompare(b[0])).map(([tf, n]) => (
                <div key={tf || "none"} className="acct-tf-split-row">
                  <span className="mono acct-tf-split-tf">{tf || "Chưa ghi khung"}</span>
                  <span className="field-hint">{n} lệnh →</span>
                  <select className="input" value={tfTargets[tf] || ""} onChange={(e) => setTfTargets((p) => ({ ...p, [tf]: e.target.value }))}>
                    <option value="">— Chọn tài khoản —</option>
                    {accounts.filter((a) => a.id !== pendingDelete.account.id && !accounts.some((x) => x.parentId === a.id)).map((a) => <option key={a.id} value={a.name}>{a.name}</option>)}
                  </select>
                </div>
              ))}
              {!tfSplitReady ? <span className="field-hint">Chọn tài khoản cho mọi dòng rồi mới xóa được.</span> : null}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="account-card-grid" style={{ marginTop: 16 }}>
        {accounts.length === 0 ? <p className="empty-note">Chưa có tài khoản nào.</p> : null}
        {roots.map((a) => renderGroup(a))}
      </div>
      {closedList.length ? (
        <details className="acct-closed">
          <summary><ChevronDown size={14} className="acct-closed-chev" /> Đã ngừng ({closedList.length}) — lệnh cũ vẫn tính trong lịch sử và báo cáo</summary>
          <div className="account-card-grid" style={{ marginTop: 10 }}>
            {closedList.map((a) => renderCard(a, accounts.find((p) => p.id === a.parentId) || null))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

export function CashFlowList({ accounts, ledger, onChange }) {
  // Mở form với ngày hôm nay: dòng vốn không có ngày thì rơi xuống đầu đường cong số dư và hiện "—".
  const [form, setForm] = useState(() => emptyFlow(todayStr()));
  const [error, setError] = useState("");
  const setF = (k) => (v) => setForm((p) => ({ ...p, [k]: v }));
  const accountName = (id) => accounts.find((a) => a.id === id)?.name || "—";

  const submit = () => {
    if (!form.accountId) { setError(form.type === "transfer" ? "Chọn tài khoản nguồn." : "Chọn tài khoản."); return; }
    if (form.type === "transfer" && !form.toAccountId) { setError("Chọn tài khoản đích để chuyển vốn."); return; }
    if (form.type === "transfer" && form.toAccountId === form.accountId) { setError("Tài khoản nguồn và đích phải khác nhau."); return; }
    // `!(x > 0)` chứ không phải `x <= 0`: NaN <= 0 là false nên số gõ hỏng từng lọt qua và lưu NaN.
    if (!(Number(form.amount) > 0)) { setError("Nhập số tiền hợp lệ."); return; }
    if (!form.date) { setError("Chọn ngày."); return; }
    setError("");
    onChange([...ledger, { ...form, id: uid(), amount: Number(form.amount) }]);
    setForm(emptyFlow(form.date));
  };
  const remove = (id) => onChange(ledger.filter((e) => e.id !== id));
  const sorted = [...ledger].sort((a, b) => (b.date || "").localeCompare(a.date || ""));

  if (accounts.length === 0) {
    return <p className="empty-note">Thêm tài khoản ở tab "Tài khoản" trước, rồi quay lại đây để ghi nạp/rút/chuyển vốn.</p>;
  }
  return (
    <div>
      <p className="field-hint" style={{ marginBottom: 12 }}>Ghi lại mỗi lần nạp / rút hoặc luân chuyển vốn giữa các tài khoản.</p>
      <div className="account-form">
        <Field label="Loại giao dịch">
          <div className="seg">
            {FLOW_TYPES.map((f) => (
              <button key={f.id} type="button" className={`seg-btn ${form.type === f.id ? "seg-active" : ""}`} onClick={() => setF("type")(f.id)}>{f.label}</button>
            ))}
          </div>
        </Field>
        <div className="grid-3">
          <Field label={form.type === "transfer" ? "Từ tài khoản" : "Tài khoản"}>
            <IdSelect value={form.accountId} onChange={setF("accountId")} items={accounts} placeholder="Chọn tài khoản" />
          </Field>
          {form.type === "transfer" ? (
            <Field label="Đến tài khoản">
              <IdSelect value={form.toAccountId} onChange={setF("toAccountId")} items={accounts.filter((a) => a.id !== form.accountId)} placeholder="Chọn tài khoản đích" />
            </Field>
          ) : null}
          <Field label="Số tiền">
            <MoneyInput value={form.amount} onChange={setF("amount")} placeholder="0" />
          </Field>
          <Field label="Ngày">
            <input type="date" className="input" value={form.date} onChange={(e) => setF("date")(e.target.value)} />
          </Field>
        </div>
        <Field label="Ghi chú"><input className="input" value={form.note} onChange={(e) => setF("note")(e.target.value)} placeholder="Tùy chọn..." /></Field>
        {error ? <p className="error-text">{error}</p> : null}
        <div className="form-actions" style={{ marginTop: 4 }}>
          <button type="button" className="btn btn-primary" onClick={submit}>Thêm dòng vốn</button>
        </div>
      </div>
      <div className="resource-list" style={{ marginTop: 16 }}>
        {sorted.length === 0 ? <p className="empty-note">Chưa có dòng nạp/rút/chuyển nào.</p> : null}
        {sorted.map((e) => (
          <div key={e.id} className="resource-item">
            <span>
              <span className="mono" style={{ color: "var(--text-dim)", marginRight: 8 }}>{e.date || "—"}</span>
              {e.type === "deposit" && <>Nạp <strong className="text-win">{fmt(e.amount)}</strong> vào {accountName(e.accountId)}</>}
              {e.type === "withdraw" && <>Rút <strong className="text-loss">{fmt(e.amount)}</strong> từ {accountName(e.accountId)}</>}
              {e.type === "transfer" && <>Chuyển <strong>{fmt(e.amount)}</strong> từ {accountName(e.accountId)} → {accountName(e.toAccountId)}</>}
              {e.note ? <span style={{ color: "var(--text-dim)" }}> · {e.note}</span> : null}
            </span>
            <ConfirmButton onConfirm={() => remove(e.id)} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function AccountDetail({ account, accounts, fxRates, ledger, trades, slLeft, onBack, onEdit, onDelete }) {
  const [granularity, setGranularity] = useState("month");
  const sc = familyScope(account, accounts, fxRates);
  const accountTrades = trades.filter((t) => sc.names.has(t.account));
  const closedAccountTrades = closedOf(accountTrades);
  const m = computeAdvancedMetrics(closedAccountTrades);
  const deposits = ledger.filter((e) => sc.ids.has(e.accountId) && e.type === "deposit").reduce((s, e) => s + sc.convId(Number(e.amount) || 0, e.accountId), 0)
    + ledger.filter((e) => e.type === "transfer" && sc.ids.has(e.toAccountId)).reduce((s, e) => s + sc.convId(Number(e.amount) || 0, e.toAccountId), 0);
  const withdrawals = ledger.filter((e) => sc.ids.has(e.accountId) && e.type === "withdraw").reduce((s, e) => s + sc.convId(Number(e.amount) || 0, e.accountId), 0)
    + ledger.filter((e) => e.type === "transfer" && sc.ids.has(e.accountId)).reduce((s, e) => s + sc.convId(Number(e.amount) || 0, e.accountId), 0);
  const tradingPnl = closedAccountTrades.reduce((s, x) => s + sc.convName(x.r.profit, x.t.account), 0);
  const currentBalance = accountBalance(account, ledger, trades, sc);
  const initial = sc.initial;
  const growthPct = initial !== 0 ? ((currentBalance - initial) / Math.abs(initial)) * 100 : null;
  const winrate = closedAccountTrades.length ? (closedAccountTrades.filter((x) => x.r.outcome === "win").length / closedAccountTrades.length) * 100 : 0;
  const openRisk = accountOpenRisk(account, ledger, trades, sc, slLeft);
  const entryRisk = entryRiskNote(openRisk, true);

  const curve = buildBalanceCurve(account, ledger, trades, sc);
  const growthSeries = buildGrowthSeries(curve, initial, granularity);
  const accountLedger = ledger.filter((e) => sc.ids.has(e.accountId) || sc.ids.has(e.toAccountId)).sort((a, b) => (b.date || "").localeCompare(a.date || ""));

  return (
    <div>
      <div className="detail-header">
        <button type="button" className="btn btn-ghost" onClick={onBack}><ChevronLeft size={14} /> Tất cả tài khoản</button>
        <h3 style={{ margin: "0 0 0 6px" }}>{account.name}</h3>
        {sc.isGroup ? <span className="account-group-tag" title={sc.members.map((x) => x.name).join(", ")}>gộp {sc.members.length} tài khoản</span> : null}
        <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
          <button type="button" className="btn btn-ghost" onClick={() => onEdit(account)}>Sửa tài khoản</button>
          <DangerConfirmButton label="Xóa tài khoản" confirmLabel="Bấm lần nữa để xóa" onConfirm={() => onDelete(account.id)} />
        </div>
      </div>

      <div className="stat-grid" style={{ gridTemplateColumns: "repeat(3,1fr)" }}>
        <StatCard label="Số dư ban đầu" value={fmtMoney(initial, account.currency)} />
        <StatCard label="Tổng nạp" value={fmtMoney(deposits, account.currency)} tone="win" />
        <StatCard label="Tổng rút" value={fmtMoney(withdrawals, account.currency)} tone="loss" />
        <StatCard label="Trading P&L" value={fmtMoney(tradingPnl, account.currency)} tone={tradingPnl >= 0 ? "win" : "loss"} />
        <StatCard label="Số dư hiện tại" value={fmtMoney(currentBalance, account.currency)} tone={currentBalance >= initial ? "win" : "loss"} />
        <StatCard label="Tăng trưởng" value={growthPct === null ? "—" : `${growthPct.toFixed(1)}%`} tone={growthPct === null ? "" : growthPct >= 0 ? "win" : "loss"} />
      </div>
      <div className="stat-grid" style={{ gridTemplateColumns: "repeat(5,1fr)" }}>
        <StatCard label="Tổng số lệnh" value={accountTrades.length} />
        <StatCard label="Winrate" value={`${winrate.toFixed(1)}%`} tone={tradingPnl >= 0 ? "win" : "loss"} sub={breakEvenText(m)} />
        <StatCard label="Hệ số lợi nhuận" value={Number.isFinite(m.profitFactor) ? m.profitFactor.toFixed(2) : "∞"} tone={m.profitFactor >= 1 ? "win" : "loss"} />
        <StatCard label="Max Drawdown (giao dịch)" value={fmtMoney(m.maxDD, account.currency)} tone="loss" />
        <StatCard label="Rủi ro đang mở" value={openRisk.count === 0 ? "—" : `${openRisk.pct.toFixed(2)}%`} tone={openRisk.pct >= 5 ? "loss" : ""} />
      </div>
      {openRisk.count > 0 ? <p className="field-hint" style={{ marginTop: -12, marginBottom: 16 }}>Nếu {openRisk.count} lệnh đang mở cùng chạm SL bây giờ thì mất {openRisk.pct.toFixed(2)}% tài khoản này{entryRisk ? ` (${entryRisk})` : ""}.</p> : null}

      <ChartCard title="Equity Curve theo Số dư thực" height={240}>
        <ResponsiveContainer>
          <LineChart data={curve}>
            <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
            <XAxis dataKey="date" tick={{ fontSize: 10, fill: MUTED }} minTickGap={40} padding={{ left: 20, right: 20 }} />
            <YAxis tick={{ fontSize: 10, fill: MUTED }} width={54} />
            <Tooltip contentStyle={tooltipStyle} itemStyle={tooltipItemStyle} labelStyle={tooltipLabelStyle} />
            <Line type="monotone" dataKey="balance" stroke={accountColor(account.name, accounts) || ACCENT} strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard title="Tăng trưởng (%)" height={240}>
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
          <div className="seg" style={{ width: "auto" }}>
            {[["day", "Ngày"], ["week", "Tuần"], ["month", "Tháng"]].map(([id, label]) => (
              <button key={id} type="button" className={`seg-btn ${granularity === id ? "seg-active" : ""}`} onClick={() => setGranularity(id)}>{label}</button>
            ))}
          </div>
        </div>
        {growthSeries.length === 0 ? <p className="empty-note">Chưa có đủ dữ liệu để vẽ.</p> : (
          <ResponsiveContainer>
            <BarChart data={growthSeries}>
              <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
              <XAxis dataKey="period" tick={{ fontSize: 10, fill: MUTED }} minTickGap={30} />
              <YAxis tick={{ fontSize: 10, fill: MUTED }} width={50} />
              <Tooltip contentStyle={tooltipStyle} itemStyle={tooltipItemStyle} labelStyle={tooltipLabelStyle} cursor={tooltipCursor} />
              <Bar dataKey="growth">{growthSeries.map((d, i) => <Cell key={i} fill={d.growth >= 0 ? WIN : LOSS} />)}</Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </ChartCard>

      <h3 className="block-title">Nạp / Rút tiền</h3>
      <div className="resource-list">
        {accountLedger.length === 0 ? <p className="empty-note">Chưa có giao dịch nạp/rút nào.</p> : null}
        {accountLedger.map((e) => (
          <div key={e.id} className="resource-item">
            <span>
              <span className="mono" style={{ color: "var(--text-dim)", marginRight: 8 }}>{e.date || "—"}</span>
              {e.type === "deposit" && <>Nạp <strong className="text-win">{fmt(e.amount)}</strong></>}
              {e.type === "withdraw" && <>Rút <strong className="text-loss">{fmt(e.amount)}</strong></>}
              {e.type === "transfer" && e.accountId === account.id && <>Chuyển ra <strong className="text-loss">{fmt(e.amount)}</strong></>}
              {e.type === "transfer" && e.toAccountId === account.id && <>Chuyển vào <strong className="text-win">{fmt(e.amount)}</strong></>}
              {e.note ? <span style={{ color: "var(--text-dim)" }}> · {e.note}</span> : null}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// Bảng mã lệnh: mỗi tài khoản đang đánh số theo mã nào + nút đánh số lại toàn bộ (dùng khi vừa đổi mã
// tài khoản và muốn lệnh cũ theo mã mới — làm sớm, trước khi mã lệnh được ghi ở nơi khác).
function TradeCodePanel({ accounts, trades, onRenumber, onRecode }) {
  const yy = String(new Date().getFullYear()).slice(2);
  const rows = useMemo(() => (accounts || []).filter((a) => a && a.name && !a.closed && (trades || []).some((t) => t.account === a.name)), [accounts, trades]);
  // Tài khoản còn lệnh mang mã khác: vừa đổi "Mã trong số lệnh", hoặc lệnh chuyển từ tài khoản khác sang.
  const stray = useMemo(() => rows.map((a) => ({ a, moved: recodeAccount(trades, a, accounts).moved })).filter((x) => x.moved.length), [rows, accounts, trades]);
  if (!rows.length || !onRenumber) return null;
  return (
    <div className="trade-code-panel">
      <div className="trade-code-panel-text">
        <b>Mã lệnh</b> — mỗi tài khoản đánh số riêng, mỗi năm đếm lại từ 001:{" "}
        {rows.map((a, i) => (
          <span key={a.id || a.name}>{i ? " · " : ""}{a.name} <span className="trade-code">{accountCodePrefix(a)}-{yy}-001</span></span>
        ))}
        . Muốn đổi mã thì sửa ô <i>Mã trong số lệnh</i> của tài khoản. Lệnh cũ còn mang mã cũ thì nút đổi hiện ngay ở khung này.
      </div>
      <DangerConfirmButton label="Đánh số lại toàn bộ lệnh" confirmLabel="Bấm lần nữa — mọi lệnh được cấp lại mã" onConfirm={onRenumber} />
      {stray.map(({ a, moved }) => (
        <div key={a.id || a.name} className="trade-code-stray">
          <span><b>{a.name}</b>: {moved.length} lệnh còn mang mã khác. <span className="mono">{moved.slice(0, 8).map((p) => p.join(" → ")).join(", ")}{moved.length > 8 ? "…" : ""}</span></span>
          <DangerConfirmButton label={`Đổi ${moved.length} lệnh sang ${accountCodePrefix(a)}`} confirmLabel="Bấm lần nữa để đổi mã" onConfirm={() => onRecode(a)} />
        </div>
      ))}
    </div>
  );
}

export function AccountsSection({ accounts, ledger, trades, slLeft, timeframes, capitalPlan, onStopAccount, onAccountsChange, onMoveTrades, onMoveTradesBy, onLedgerChange, fxRates, onFxRatesChange, onRenumberCodes, onRecodeAccount }) {
  const [tab, setTab] = useNavTab("accountsTab", "list");
  const [viewingId, setViewingId] = useState("");
  const [editTarget, setEditTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState("");
  const viewing = accounts.find((a) => a.id === viewingId);

  if (viewing) {
    return (
      <AccountDetail
        account={viewing}
        accounts={accounts}
        fxRates={fxRates}
        ledger={ledger}
        trades={trades}
        slLeft={slLeft}
        onBack={() => setViewingId("")}
        onEdit={(a) => { setEditTarget(a); setViewingId(""); setTab("list"); }}
        onDelete={(id) => {
          // Về danh sách rồi để AccountsList chạy `remove(id)`: tài khoản còn lệnh thì bảng chuyển lệnh
          // hiện ra ở đó, không còn lệnh thì xóa luôn (nút ở đây đã bấm hai lần).
          setDeleteTarget(id); setViewingId(""); setTab("list");
        }}
      />
    );
  }

  return (
    <div>
      <div className="subtabs">
        <button className={`subtab ${tab === "list" ? "subtab-active" : ""}`} onClick={() => setTab("list")}>Tài khoản</button>
        <button className={`subtab ${tab === "flow" ? "subtab-active" : ""}`} onClick={() => setTab("flow")}>Nạp / Rút / Chuyển vốn</button>
      </div>
      {tab === "list" ? <TradeCodePanel accounts={accounts} trades={trades} onRenumber={onRenumberCodes} onRecode={onRecodeAccount} /> : null}
      {tab === "list" ? <AccountsList accounts={accounts} ledger={ledger} trades={trades} slLeft={slLeft} timeframes={timeframes} capitalPlan={capitalPlan} onStopAccount={onStopAccount} onChange={onAccountsChange} onMoveTrades={onMoveTrades} onMoveTradesBy={onMoveTradesBy} fxRates={fxRates} onFxRatesChange={onFxRatesChange}
        onView={setViewingId} editTarget={editTarget} onEditConsumed={() => setEditTarget(null)}
        deleteTarget={deleteTarget} onDeleteConsumed={() => setDeleteTarget("")} />
        : <CashFlowList accounts={accounts} ledger={ledger} onChange={onLedgerChange} />}
    </div>
  );
}
