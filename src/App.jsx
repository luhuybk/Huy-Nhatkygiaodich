import { useState, useEffect, useCallback, useMemo, useRef, Suspense, lazy } from "react";
import { supabase } from "./supabaseClient.js";
import { openNavTab, useBackNav } from "./lib/useBackNav.js";
import { AssetMatrixPage } from "./components/AssetMatrix.jsx";
import { QuickJump } from "./components/QuickJump.jsx";
import { PageErrorBoundary } from "./components/PageErrorBoundary.jsx";
import { UpdateNotice } from "./components/UpdateNotice.jsx";
import { discardActiveDraft } from "./lib/tradeDraft.js";
import {
  BookOpen, PlusCircle, Database, LayoutDashboard, Star, StickyNote, Settings, Layers,
  Wallet, Hash, Grid3x3, Grid2x2, Target, TrendingUp, AlertTriangle, Ruler, PiggyBank,
  Shapes, GraduationCap, CalendarDays, LineChart as LineChartIcon, Bell, Menu, X, Gauge, ListChecks, Bug, Activity, CalendarRange, Stethoscope, TrendingDown, Scale,
  NotebookPen, Globe2, Search, Shield, Pin, PinOff, ChevronRight, LogOut, Coins, Printer, Megaphone } from "lucide-react";
import "./styles.css";
import { DEFAULT_RESOURCES, DEFAULT_UI_SETTINGS, DEFAULT_PRINCIPLES, THEME_PRESETS, ACCENT_PRESETS, SYMBOL_CATALOG_VERSION } from "./lib/constants.js";
import { migrateNoGo,
  safeGet, safeGetStamp, safeSet, failedLoads, keysChangedElsewhere, normalizeResources, emptyTrade, emptyReminder, emptySlReminderSettings, accountOpenRisk,
  setCurrentUserId, uid, RESOURCE_TRADE_FIELDS, renameInList, renameChecklistKey, renameInArrayField, renameSetupInErrors,
  shouldSnapshot, makeSnapshot, pruneBackups, normalizeSymbolWatch, watchSymbolsNeedFix, readLocalUi, writeLocalUi, mergeSetupCheckLog, accountColor, emptyFlow, openAccounts, todayStr } from "./lib/helpers.js";
import { ReminderBell } from "./components/ReminderBell.jsx";
import { useNotifyUnread } from "./lib/notifyFeed.js";
import { LinkIndexProvider, SloganBar, useStickyTab, formModalDirty } from "./components/ui.jsx";
import { TradeTypeProvider } from "./components/TypeTags.jsx";
import { buildLinkIndex } from "./lib/linkIndex.js";
import { countInlineImages, replaceInlineImages, uploadInlineImage } from "./lib/storage.js";
import { normalizeJourneyLog } from "./lib/journeyLog.js";
import { normalizeBinder } from "./lib/binder.js";
import { applyMt5Inbox, healMt5Accounts, MT5_INBOX_KEY, MT5_SEEN_KEY } from "./lib/mt5Inbox.js";
import { attachFxCond, FX_LOG_KEY } from "./lib/fxAuto.js";
import { applyEntryTypes, applyMt5Spreads, attachClicks, attachFills, attachSpreads, SPREAD_LOG_KEY } from "./lib/spreadLog.js";
import { applyDnseInbox, DNSE_INBOX_KEY, DNSE_SEEN_KEY } from "./lib/dnseInbox.js";
import { createTradeSync, mergeTrade, rebaseTrades } from "./lib/tradeSync.js";
import { ensureTradeCodes, recodeAccount } from "./lib/tradeCode.js";
import { defaultCapitalPlan, normalizeCapitalPlan, splitMultiAccountMarkets, syncLadderBases } from "./lib/capital.js";

const Dashboard = lazy(() => import("./components/Dashboard.jsx").then((m) => ({ default: m.Dashboard })));
const GroupPerfPage = lazy(() => import("./components/GroupPerf.jsx").then((m) => ({ default: m.GroupPerfPage })));
const Analysis = lazy(() => import("./components/Analysis.jsx").then((m) => ({ default: m.Analysis })));
const TradeAnalysisPage = lazy(() => import("./components/TradeScores.jsx").then((m) => ({ default: m.TradeAnalysisPage })));
const HeatmapPage = lazy(() => import("./components/HeatCalendar.jsx").then((m) => ({ default: m.HeatmapPage })));
const SystemQualityPage = lazy(() => import("./components/SystemQuality.jsx").then((m) => ({ default: m.SystemQualityPage })));
const MarketRegimePage = lazy(() => import("./components/MarketRegime.jsx").then((m) => ({ default: m.MarketRegimePage })));
const MistakeCostPage = lazy(() => import("./components/MistakeCost.jsx").then((m) => ({ default: m.MistakeCostPage })));
const EdgePage = lazy(() => import("./components/EdgeAnalysis.jsx").then((m) => ({ default: m.EdgePage })));
const BinderPage = lazy(() => import("./components/Binder.jsx").then((m) => ({ default: m.BinderPage })));
const EntryCostPage = lazy(() => import("./components/EntryCost.jsx").then((m) => ({ default: m.EntryCostPage })));
const StreakPage = lazy(() => import("./components/Streaks.jsx").then((m) => ({ default: m.StreakPage })));
const WeeklyReportPage = lazy(() => import("./components/WeeklyReport.jsx").then((m) => ({ default: m.WeeklyReportPage })));
const AccountsSection = lazy(() => import("./components/Accounts.jsx").then((m) => ({ default: m.AccountsSection })));
const EquityIndexPage = lazy(() => import("./components/EquityCurve.jsx").then((m) => ({ default: m.EquityIndexPage })));
const CapitalTrackerPage = lazy(() => import("./components/CapitalTracker.jsx").then((m) => ({ default: m.CapitalTrackerPage })));
const JournalSection = lazy(() => import("./components/Journal.jsx").then((m) => ({ default: m.JournalSection })));
const TradeDetailModal = lazy(() => import("./components/Journal.jsx").then((m) => ({ default: m.TradeDetailModal })));
const TradeForm = lazy(() => import("./components/TradeForm.jsx").then((m) => ({ default: m.TradeForm })));
const SetupHubSection = lazy(() => import("./components/LessonsAndSetups.jsx").then((m) => ({ default: m.SetupHubSection })));
const JourneySection = lazy(() => import("./components/LessonsAndSetups.jsx").then((m) => ({ default: m.JourneySection })));
const SetupLibrarySection = lazy(() => import("./components/LessonsAndSetups.jsx").then((m) => ({ default: m.SetupLibrarySection })));
const SetupErrorsPage = lazy(() => import("./components/SetupErrors.jsx").then((m) => ({ default: m.SetupErrorsPage })));
const CapitalPlanPage = lazy(() => import("./components/CapitalPlan.jsx").then((m) => ({ default: m.CapitalPlanPage })));
const EaSlPage = lazy(() => import("./components/EaSl.jsx").then((m) => ({ default: m.EaSlPage })));
const JourneyLogSection = lazy(() => import("./components/JourneyLog.jsx").then((m) => ({ default: m.JourneyLogSection })));
// Các trang ít mở — tải khi bấm tới, cho lần mở app nhẹ hơn.
const RemindersPage = lazy(() => import("./components/Reminders.jsx").then((m) => ({ default: m.RemindersPage })));
const PrinciplesSection = lazy(() => import("./components/Principles.jsx").then((m) => ({ default: m.PrinciplesSection })));
const ResourceManager = lazy(() => import("./components/Resources.jsx").then((m) => ({ default: m.ResourceManager })));
const NotesSection = lazy(() => import("./components/Notes.jsx").then((m) => ({ default: m.NotesSection })));
const SettingsSection = lazy(() => import("./components/Settings.jsx").then((m) => ({ default: m.SettingsSection })));
const HealthCheckPage = lazy(() => import("./components/HealthCheck.jsx").then((m) => ({ default: m.HealthCheckPage })));
import { PageHelp } from "./components/PageHelp.jsx";

const NAV_GROUPS = [
  {
    label: "Theo dõi", items: [
      { key: "dashboard", label: "Tổng quan", icon: LayoutDashboard },
      { key: "journal", label: "Nhật ký", icon: BookOpen },
      { key: "easl", label: "SL hiện tại (EA)", icon: Shield },
      { key: "journeylog", label: "Log hành trình", icon: NotebookPen },
      { key: "equityindex", label: "Đường cong vốn", icon: TrendingUp },
      { key: "capitaltracker", label: "Vốn thực tế (thủ công)", icon: PiggyBank },
      { key: "setuphub", label: "Setup tổng hợp", icon: Shapes },
    ]
  },
  {
    label: "Phân tích", items: [
      { key: "analysis", label: "Phân tích", icon: LineChartIcon },
      { key: "tradeanalysis", label: "Phân tích lệnh", icon: Target },
      { key: "assetmatrix", label: "Khung × Nhóm tài sản", icon: Grid2x2 },
      { key: "symbolperf", label: "Hiệu suất Symbol", icon: Hash },
      { key: "setupperf", label: "Hiệu suất Setup", icon: Star },
      { key: "structureperf", label: "Phân tích ĐCT", icon: Ruler },
      { key: "kinkperf", label: "Gấp khúc (FX)", icon: Megaphone },
      { key: "marketregime", label: "Thị trường chung", icon: Globe2 },
      { key: "weekdayperf", label: "Hiệu suất Thứ & giờ", icon: CalendarDays },
      { key: "heatmap", label: "Bản đồ nhiệt", icon: Grid3x3 },
      { key: "weeklyreport", label: "Báo cáo tuần/tháng", icon: CalendarRange },
      { key: "streaks", label: "Chuỗi thắng / thua", icon: Activity },
      { key: "systemquality", label: "Chất lượng hệ thống", icon: Gauge },
      { key: "edge", label: "Kỳ vọng & R", icon: Scale },
      { key: "entrycost", label: "Spread & chi phí vào lệnh", icon: Coins },
      { key: "mistakecost", label: "Lỗi tốn bao nhiêu R", icon: TrendingDown },
    ]
  },
  {
    label: "Quản lý", items: [
      { key: "reminders", label: "Thông báo", icon: Bell },
      { key: "accounts", label: "Tài khoản", icon: Wallet },
      { key: "capitalplan", label: "Phân bổ vốn", icon: Scale },
      { key: "setuplib", label: "Setup mẫu", icon: Layers },
      { key: "setuperrors", label: "Lỗi & Đừng vào", icon: Bug },
      { key: "binder", label: "Bìa còng (in lệnh)", icon: Printer },
      { key: "notes", label: "Ghi chú", icon: StickyNote },
      { key: "lessons", label: "Hành trình giao dịch", icon: GraduationCap },
      { key: "principles", label: "Nguyên tắc", icon: ListChecks },
      { key: "resources", label: "Tài nguyên", icon: Database },
      { key: "health", label: "Kiểm tra dữ liệu", icon: Stethoscope },
    ]
  },
  { label: "Hệ thống", items: [{ key: "settings", label: "Cài đặt", icon: Settings }] },
];

// Trang không có trong danh sách này (VD "form") sẽ không được khôi phục sau khi tải lại.
const NAV_KEYS = NAV_GROUPS.flatMap((g) => g.items).map((i) => i.key);
const NAV_ITEMS = Object.fromEntries(NAV_GROUPS.flatMap((g) => g.items).map((i) => [i.key, i]));

// Menu 31 trang: nhóm thu gọn được (nhớ theo máy) + nhóm "Ghim" ở đầu cho vài trang dùng hằng ngày.
// Nhóm đang chứa trang đang mở thì luôn mở. Mặc định thu Phân tích (14 trang) và Quản lý.
const NAV_PIN_DEFAULT = ["dashboard", "journal", "easl", "marketregime", "edge"];
const NAV_FOLD_DEFAULT = { "Phân tích": true, "Quản lý": true };
const readJson = (key, fallback) => { try { const v = JSON.parse(readLocalUi(key, "null")); return v === null ? fallback : v; } catch { return fallback; } };

function SideNav({ view, goTo }) {
  const [pins, setPins] = useState(() => readJson("navPins", NAV_PIN_DEFAULT).filter((k) => NAV_ITEMS[k]));
  const [fold, setFold] = useState(() => readJson("navFold", NAV_FOLD_DEFAULT));
  const savePins = (next) => { setPins(next); writeLocalUi("navPins", JSON.stringify(next)); };
  const togglePin = (key) => savePins(pins.includes(key) ? pins.filter((k) => k !== key) : [...pins, key]);
  const toggleFold = (label) => { const next = { ...fold, [label]: !fold[label] }; setFold(next); writeLocalUi("navFold", JSON.stringify(next)); };
  const navBtn = (n, pinned) => {
    const Icon = n.icon;
    const on = pins.includes(n.key);
    return (
      <div key={n.key} className="nav-row">
        <button className={`nav-btn ${view === n.key ? "nav-active" : ""}`} onClick={() => goTo(n.key)}>
          <Icon size={15} /> {n.label}
        </button>
        <button type="button" className={`nav-pin ${on ? "nav-pin-on" : ""}`} onClick={() => togglePin(n.key)}
          title={on ? "Bỏ ghim" : "Ghim lên đầu menu"} aria-label={on ? `Bỏ ghim ${n.label}` : `Ghim ${n.label}`}>
          {pinned ? <PinOff size={13} /> : <Pin size={13} />}
        </button>
      </div>
    );
  };
  return (
    <div className="nav">
      {pins.length ? (
        <div className="nav-group nav-group-pins">
          <span className="nav-group-label"><Pin size={11} /> Ghim</span>
          {pins.map((k) => navBtn(NAV_ITEMS[k], true))}
        </div>
      ) : null}
      {NAV_GROUPS.map((g) => {
        // Trang đã ghim chỉ hiện ở nhóm Ghim, không lặp lại trong nhóm gốc (bỏ ghim là nó về chỗ cũ).
        const items = g.items.filter((n) => !pins.includes(n.key));
        if (!items.length) return null;
        const hasActive = items.some((n) => n.key === view);
        const closed = !!fold[g.label] && !hasActive;
        const foldable = items.length > 1;
        return (
          <div className={`nav-group ${closed ? "nav-group-closed" : ""}`} key={g.label}>
            {foldable ? (
              <button type="button" className="nav-group-label nav-group-toggle" onClick={() => toggleFold(g.label)} aria-expanded={!closed}>
                <ChevronRight size={12} className="nav-fold-icon" /> {g.label}
                {closed ? <small>{items.length} trang</small> : null}
              </button>
            ) : <span className="nav-group-label">{g.label}</span>}
            {closed ? null : items.map((n) => navBtn(n, false))}
          </div>
        );
      })}
    </div>
  );
}

function LazyFallback() {
  return <p className="empty-note" style={{ padding: "24px 0" }}>Đang tải...</p>;
}

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "");
const NEW_TRADE_KEY = IS_MAC ? "⌘E" : "Ctrl+E";
const NEW_TRADE_KEY_ALT = IS_MAC ? "⌘K" : "Ctrl+K";
const QUICK_JUMP_KEY = IS_MAC ? "⌘J" : "Ctrl+J";

function AppShell({ onSignOut, userEmail }) {
  const [loading, setLoading] = useState(true);
  const [trades, setTrades] = useState([]);
  const tradeSync = useMemo(() => createTradeSync({
    getStamp: () => safeGetStamp("trades"),
    get: () => safeGet("trades", null),
    set: (value, stamp) => safeSet("trades", value, stamp),
  }), []);
  const [resources, setResources] = useState(DEFAULT_RESOURCES);
  const [ledger, setLedger] = useState([]);
  const [notes, setNotes] = useState([]);
  const [lessons, setLessons] = useState([]);
  const [processImprovements, setProcessImprovements] = useState([]);
  const [problemLogs, setProblemLogs] = useState([]);
  const [newsLogs, setNewsLogs] = useState([]);
  const [journeyLog, setJourneyLog] = useState(() => normalizeJourneyLog(null));
  const [tradingPlans, setTradingPlans] = useState([]);
  // null = chưa từng lưu: trang hiện bảng mẫu nhưng chưa ghi gì, sửa lần đầu mới lưu.
  const [capitalPlanSaved, setCapitalPlan] = useState(null);
  const [capitalPlanDraft] = useState(defaultCapitalPlan);
  const capitalPlan = capitalPlanSaved || capitalPlanDraft;
  const [skills, setSkills] = useState([]);
  const [filterPresets, setFilterPresets] = useState([]);
  const [principles, setPrinciples] = useState(DEFAULT_PRINCIPLES);
  const [setupLibrary, setSetupLibrary] = useState([]);
  const [missedSetups, setMissedSetups] = useState([]);
  const [skippedSetups, setSkippedSetups] = useState([]);
  const [setupVariants, setSetupVariants] = useState([]);
  const [setupErrors, setSetupErrors] = useState([]);
  // Bìa còng: lệnh nào đã in, đang nằm ở bìa nào (lib/binder.js)
  const [printBinder, setPrintBinder] = useState(() => normalizeBinder(null));
  const [reminders, setReminders] = useState([]);
  // Thông báo mới loại quan trọng (vốn · dời SL · tin tức) chưa xem ở Hộp thư — chấm trên chuông
  const notifyUnread = useNotifyUnread(!loading);
  const [capitalAccounts, setCapitalAccounts] = useState([]);
  const [capitalEntries, setCapitalEntries] = useState([]);
  const [capitalFlows, setCapitalFlows] = useState([]);
  const [uiSettings, setUiSettings] = useState(DEFAULT_UI_SETTINGS);
  const [slReminderSettings, setSlReminderSettings] = useState(emptySlReminderSettings());
  const [symbolWatches, setSymbolWatches] = useState([]);
  const [setupCheckLog, setSetupCheckLog] = useState([]);
  const [slMutedTrades, setSlMutedTrades] = useState([]);
  const [taskDone, setTaskDoneMap] = useState({});
  const [view, setView] = useStickyTab("view", "dashboard", NAV_KEYS);
  const [activeAccount, setActiveAccount] = useState("");
  const [viewingTrade, setViewingTrade] = useState(null);
  const [editing, setEditing] = useState(null);
  const [saveState, setSaveState] = useState("");
  // Ghi hỏng thì giữ nguyên bản chưa lưu chứ không chỉ nhá một dòng chữ rồi thôi: người dùng
  // vẫn thấy thay đổi trên màn hình nên tưởng xong, đóng tab là mất. Giữ đến khi lưu được.
  const [pendingSaves, setPendingSaves] = useState([]);
  const [retrying, setRetrying] = useState(false);
  // Key không tải được lúc mở app (lỗi mạng) — đang hiện bản trống/mặc định và bị khoá lưu (xem failedLoads ở helpers.js).
  const [loadFails, setLoadFails] = useState([]);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [backups, setBackups] = useState([]);
  const [undo, setUndo] = useState(null);
  const [mt5Toast, setMt5Toast] = useState(null);
  const [imageMigration, setImageMigration] = useState(null);
  const undoTimerRef = useRef(null);

  useEffect(() => {
    (async () => {
      const [ts, rs, lg, nt, ls, pi, pl, nl, pr, sl, us, ms, ss, sv, rm, ca, ce, cf, sr, sw, bk, scl, smt, tdn, se, sk, fp, tp, cp, jl, pb] = await Promise.all([
        safeGet("trades", []),
        safeGet("resources", DEFAULT_RESOURCES),
        safeGet("ledger", []),
        safeGet("notes", []),
        safeGet("lessons", []),
        safeGet("processImprovements", []),
        safeGet("problemLogs", []),
        safeGet("newsLogs", []),
        safeGet("principles", DEFAULT_PRINCIPLES),
        safeGet("setupLibrary", []),
        safeGet("uiSettings", DEFAULT_UI_SETTINGS),
        safeGet("missedSetups", []),
        safeGet("skippedSetups", []),
        safeGet("setupVariants", []),
        safeGet("reminders", []),
        safeGet("capitalAccounts", []),
        safeGet("capitalEntries", []),
        safeGet("capitalFlows", []),
        safeGet("slReminderSettings", emptySlReminderSettings()),
        safeGet("symbolWatches", []),
        safeGet("backups", []),
        safeGet("setupCheckLog", []),
        safeGet("slMutedTrades", []),
        safeGet("timelineDone", {}),
        safeGet("setupErrors", []),
        safeGet("skills", []),
        safeGet("journalFilterPresets", []),
        safeGet("tradingPlans", []),
        safeGet("capitalPlan", null),
        safeGet("journeyLog", null),
        safeGet("printBinder", null),
      ]);
      const normRs = normalizeResources(rs);
      // Mã lệnh (H4-26-001…): lệnh nào chưa có mã thì cấp luôn và lưu — lần đầu là đánh số cả lệnh cũ.
      const coded = ensureTradeCodes(ts, normRs.accounts);
      setTrades(coded);
      tradeSync.loaded(ts);
      if (coded !== ts) {
        const { ok, value } = await tradeSync.save(coded);
        if (value !== coded) setTrades(value);
        noteSave("trades", value, ok);
      }
      setResources(normRs);
      // Danh sách mã vừa cập nhật theo SYMBOL_CATALOG: ghi lại ngay để chỉ cập nhật một lần, và bot /
      // máy khác đọc thẳng cơ sở dữ liệu cũng thấy đúng danh sách mới.
      if (rs && (Number(rs.symbolCatalogV) || 0) < SYMBOL_CATALOG_VERSION) await safeSet("resources", normRs);
      setLedger(lg);
      setNotes(nt);
      setLessons(ls);
      setProcessImprovements(pi);
      setProblemLogs(pl);
      setNewsLogs(nl);
      setJourneyLog(normalizeJourneyLog(jl));
      setTradingPlans(Array.isArray(tp) ? tp : []);
      // Dữ liệu cũ có mảng "FX × 3 tài khoản": tách thành 3 mảng riêng và ghi lại một lần, để bot
      // Telegram (đọc thẳng cơ sở dữ liệu) cũng thấy đúng 3 mảng.
      const cpNorm = normalizeCapitalPlan(cp);
      const cpSplit = cpNorm ? splitMultiAccountMarkets(cpNorm, normalizeResources(rs).accounts) : { plan: null, changed: false };
      setCapitalPlan(cpSplit.plan);
      if (cpSplit.changed) await safeSet("capitalPlan", cpSplit.plan);
      setSkills(sk);
      setFilterPresets(fp);
      setPrinciples({ ...DEFAULT_PRINCIPLES, ...pr });
      setSetupLibrary(sl);
      setMissedSetups(ms);
      setSkippedSetups(ss);
      setSetupVariants(sv);
      setSetupErrors(Array.isArray(se) ? se : []);
      setPrintBinder(normalizeBinder(pb));
      setCapitalAccounts(ca);
      setCapitalEntries(ce);
      setCapitalFlows(cf);
      setSlReminderSettings({ ...emptySlReminderSettings(), ...sr });
      // Bản ghi cũ là 1 symbol/bản ghi; chuyển sang dạng nhóm nhiều symbol ngay lần mở đầu tiên
      // để nút bấm trên Telegram khớp đúng từng symbol.
      const rawWatches = Array.isArray(sw) ? sw : [];
      const normalizedWatches = rawWatches.map(normalizeSymbolWatch);
      setSymbolWatches(normalizedWatches);
      setBackups(Array.isArray(bk) ? bk : []);
      setSetupCheckLog(Array.isArray(scl) ? scl : []);
      setSlMutedTrades(Array.isArray(smt) ? smt : []);
      setTaskDoneMap(tdn && typeof tdn === "object" && !Array.isArray(tdn) ? tdn : {});
      // Ghi lại khi có bản ghi dạng cũ, hoặc symbol đã lỡ dính dấu Telex ("Ạ" thay vì "AJ") —
      // bot Telegram đọc thẳng từ cơ sở dữ liệu, sửa trong bộ nhớ thôi thì tin nhắc vẫn ra "Ạ".
      if (rawWatches.some((w) => !Array.isArray(w.symbols) || watchSymbolsNeedFix(w))) await safeSet("symbolWatches", normalizedWatches);

      const mergedUi = { ...DEFAULT_UI_SETTINGS, ...us };
      if (!mergedUi.defaultRemindersSeeded) {
        const hasSimilar = (keyword) => rm.some((r) => (r.title || "").toLowerCase().includes(keyword));
        const candidates = [
          { keyword: "quy trình", title: "Cải thiện quy trình giao dịch tuần này" },
          { keyword: "đường cong vốn", title: "Cập nhật đường cong vốn tuần này" },
        ];
        const seededReminders = candidates
          .filter((c) => !hasSimilar(c.keyword))
          .map((c) => ({ ...emptyReminder(), id: uid(), title: c.title, frequency: "weekly", weekday: 0 }));
        const nextReminders = seededReminders.length ? [...rm, ...seededReminders] : rm;
        const nextUi = { ...mergedUi, defaultRemindersSeeded: true };
        setReminders(nextReminders);
        setUiSettings(nextUi);
        if (seededReminders.length) await safeSet("reminders", nextReminders);
        await safeSet("uiSettings", nextUi);
      } else {
        setReminders(rm);
        setUiSettings(mergedUi);
      }
      setLoadFails([...failedLoads]);
      setLoading(false);

      // Tự chụp một bản sao lưu nếu bản gần nhất đã quá 7 ngày.
      const currentBackups = Array.isArray(bk) ? bk : [];
      if (shouldSnapshot(currentBackups, Date.now())) {
        const snap = makeSnapshot({
          trades: ts, resources: rs, ledger: lg, notes: nt, lessons: ls,
          processImprovements: pi, problemLogs: pl, newsLogs: nl, principles: pr, skills: sk, journalFilterPresets: fp,
          tradingPlans: tp, capitalPlan: cp, journeyLog: jl,
          setupLibrary: sl, missedSetups: ms, skippedSetups: ss, setupVariants: sv, reminders: rm,
          capitalAccounts: ca, capitalEntries: ce, capitalFlows: cf,
          slReminderSettings: sr, symbolWatches: sw, setupCheckLog: scl,
          // Lệnh lưu lỗi bằng id trỏ vào bộ này. Bản sao lưu tay có, bản tự động thì trước đây
          // thiếu — khôi phục từ bản tự động là mọi dấu tick lỗi trỏ vào khoảng không.
          setupErrors: Array.isArray(se) ? se : [],
          printBinder: normalizeBinder(pb),
        }, Date.now());
        const nextBackups = pruneBackups([snap, ...currentBackups]);
        setBackups(nextBackups);
        await safeSet("backups", nextBackups);
      }
    })();
  }, []);

  // safeSet trả false khi ghi lên Supabase thất bại (mất mạng, hết phiên, RLS...).
  // Mỗi key hỏng giữ lại đúng bản mới nhất — ghi đè bản cũ cùng key vì bản sau đã bao gồm
  // bản trước, thử lại cả hai chỉ tốn công. Lưu được thì tự rút khỏi hàng chờ.
  const noteSave = (key, value, ok) => {
    if (ok === false) {
      setPendingSaves((prev) => [...prev.filter((x) => x.key !== key), { key, value, at: Date.now() }]);
      setSaveState("");
      return;
    }
    setPendingSaves((prev) => (prev.some((x) => x.key === key) ? prev.filter((x) => x.key !== key) : prev));
    setSaveState("Đã lưu");
    setTimeout(() => setSaveState(""), 1200);
  };

  const retrySaves = async () => {
    if (retrying || !pendingSaves.length) return;
    setRetrying(true);
    const queue = pendingSaves;
    const stillBad = [];
    for (const item of queue) {
      const ok = item.key === "trades" ? (await tradeSync.save(item.value)).ok : await safeSet(item.key, item.value);
      if (!ok) stillBad.push(item);
    }
    // Trong lúc đang thử lại người dùng vẫn có thể sửa tiếp và hỏng thêm — giữ lại những key
    // mới rơi vào hàng chờ, chỉ gỡ đúng những key vừa lưu được.
    // Key vừa lưu lại được mà trong lúc đó có bản MỚI HƠN hỏng tiếp (at lớn hơn) thì giữ bản mới — gỡ đi là bản mới
    // không bao giờ lên máy chủ, mở lại app là mất.
    const savedAt = new Map(queue.filter((x) => !stillBad.includes(x)).map((x) => [x.key, x.at]));
    setPendingSaves((prev) => [
      ...prev.filter((x) => !(savedAt.has(x.key) && x.at <= savedAt.get(x.key))),
      ...stillBad.filter((x) => !prev.some((p) => p.key === x.key)),
    ]);
    setRetrying(false);
    if (!stillBad.length) { setSaveState("Đã lưu"); setTimeout(() => setSaveState(""), 1200); }
  };

  // Đóng tab khi còn thay đổi chưa lên máy chủ là mất hẳn — trình duyệt hỏi lại một câu.
  useEffect(() => {
    if (!pendingSaves.length) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pendingSaves.length]);

  // Lưu qua tradeSync: nơi khác (tab / máy khác) vừa lưu thì gộp theo từng lệnh, từng ô — không ghi đè
  // cả khối (lib/tradeSync.js). Đã gộp thì cập nhật lại danh sách đang hiện.
  const accountsRef = useRef(resources.accounts);
  accountsRef.current = resources.accounts;
  // Bản mới nhất mà lượt tự kéo lệnh sàn (pullMt5) đọc. persistTrades đặt danh sách mới vào đây NGAY lúc bấm lưu, trước khi
  // chờ mạng: lượt kéo ghi nhiều lần liền nhau, lần sau mà tính từ danh sách cũ là xoá ngược việc vừa làm.
  const mt5StateRef = useRef({ trades, resources, loading, busy: false });
  mt5StateRef.current = { ...mt5StateRef.current, trades, resources, loading, capitalPlan, ledger };
  // Trả true khi máy chủ đã nhận.
  const persistTrades = useCallback(async (input) => {
    const next = ensureTradeCodes(input, accountsRef.current);
    mt5StateRef.current.trades = next;
    setTrades(next);
    const { ok, value } = await tradeSync.save(next);
    if (value !== next) setTrades((cur) => (cur === next ? value : tradeSync.merge(next, cur, value)));
    noteSave("trades", value, ok);
    return ok;
  }, [tradeSync]);
  // Lệnh mới khớp trên MT5 (EA trên VPS gửi về) thành lệnh trong nhật ký — xem lib/mt5Inbox.js.
  // Đọc lúc mở app, lúc quay lại tab và mỗi phút khi tab đang mở, để vào lệnh trên điện thoại thì
  // nhật ký đang mở trên máy tính cũng thấy ngay.
  // Các key ngoài "trades" lưu NGUYÊN KHỐI — ai lưu sau thắng. Tab máy tính mở từ hôm qua mà tối thêm ghi chú / nạp rút /
  // sửa phân bổ vốn trên điện thoại thì sáng sửa tiếp ở máy tính là đè mất phần của điện thoại. Nên mỗi lượt kéo (mở app,
  // quay lại tab, mỗi phút) hỏi máy chủ key nào vừa bị NƠI KHÁC ghi (máy khác, bot) rồi tải bản đó về trước.
  const arr = (v) => (Array.isArray(v) ? v : []);
  const fxLogRef = useRef(null); // sổ xu hướng FX máy tính (lib/fxAuto.js); null = chưa đọc được lần nào
  const otherKeysRef = useRef({});
  otherKeysRef.current = {
    resources: (v) => { const n = normalizeResources(v); setResources(n); return n; },
    ledger: (v) => { setLedger(arr(v)); return arr(v); },
    notes: (v) => setNotes(arr(v)),
    lessons: (v) => setLessons(arr(v)),
    processImprovements: (v) => setProcessImprovements(arr(v)),
    problemLogs: (v) => setProblemLogs(arr(v)),
    newsLogs: (v) => setNewsLogs(arr(v)),
    principles: (v) => setPrinciples({ ...DEFAULT_PRINCIPLES, ...(v || {}) }),
    setupLibrary: (v) => setSetupLibrary(arr(v)),
    uiSettings: (v) => { if (uiSaveRef.current.value === null) setUiSettings({ ...DEFAULT_UI_SETTINGS, ...(v || {}) }); },
    missedSetups: (v) => setMissedSetups(arr(v)),
    skippedSetups: (v) => setSkippedSetups(arr(v)),
    setupVariants: (v) => setSetupVariants(arr(v)),
    reminders: (v) => setReminders(arr(v)),
    capitalAccounts: (v) => setCapitalAccounts(arr(v)),
    capitalEntries: (v) => setCapitalEntries(arr(v)),
    capitalFlows: (v) => setCapitalFlows(arr(v)),
    slReminderSettings: (v) => setSlReminderSettings({ ...emptySlReminderSettings(), ...(v || {}) }),
    symbolWatches: (v) => setSymbolWatches(arr(v).map(normalizeSymbolWatch)),
    backups: (v) => setBackups(arr(v)),
    setupCheckLog: (v) => setSetupCheckLog(arr(v)),
    slMutedTrades: (v) => setSlMutedTrades(arr(v)),
    timelineDone: (v) => setTaskDoneMap(v && typeof v === "object" && !Array.isArray(v) ? v : {}),
    setupErrors: (v) => setSetupErrors(arr(v)),
    skills: (v) => setSkills(arr(v)),
    journalFilterPresets: (v) => setFilterPresets(arr(v)),
    tradingPlans: (v) => setTradingPlans(arr(v)),
    capitalPlan: (v) => { const n = normalizeCapitalPlan(v); setCapitalPlan(n); return n; },
    journeyLog: (v) => setJourneyLog(normalizeJourneyLog(v)),
    printBinder: (v) => setPrintBinder(normalizeBinder(v)),
    [FX_LOG_KEY]: (v) => { fxLogRef.current = arr(v); return arr(v); }, // chỉ đọc: máy Mac ghi thêm thì kéo về
  };
  const pendingKeysRef = useRef([]);
  pendingKeysRef.current = pendingSaves.map((x) => x.key);
  // Trả { key: giá trị mới } cho những key vừa kéo về. Key đang chờ lưu lại (lưu hỏng) thì để yên — bản trên máy này mới hơn.
  const pullOtherKeys = useCallback(async () => {
    const reg = otherKeysRef.current;
    const changed = await keysChangedElsewhere(Object.keys(reg));
    const got = {};
    if (!changed || !changed.length) return got;
    await Promise.all(changed.filter((k) => !pendingKeysRef.current.includes(k)).map(async (k) => {
      const v = await safeGet(k, undefined);
      if (v === undefined || failedLoads.has(k)) return;
      got[k] = reg[k](v);
    }));
    return got;
  }, []);
  const pullMt5 = useCallback(async () => {
    const st = mt5StateRef.current;
    if (st.loading || st.busy || document.hidden) return;
    st.busy = true;
    try {
      // Tab để lâu / máy khác vừa lưu: kéo bản mới về trước, để màn hình không hiện danh sách cũ
      const fresh = await tradeSync.refresh();
      if (fresh) {
        setTrades((cur) => tradeSync.merge(fresh.from, cur, fresh.to));
        mt5StateRef.current.trades = tradeSync.merge(fresh.from, mt5StateRef.current.trades, fresh.to);
      }
      const others = await pullOtherKeys();
      ["resources", "capitalPlan", "ledger"].forEach((k) => { if (others[k]) mt5StateRef.current[k] = others[k]; });
      const toast = { added: [], linked: [], closed: [], partial: [] };
      // Danh sách tài khoản RỖNG trong khi lệnh cũ có ghi tài khoản = lúc mở app lần tải "resources" bị lỗi mạng (safeGet
      // trả bộ mặc định, không báo gì) → lệnh sàn mới sẽ vào nhật ký KHÔNG có tài khoản (13/12: XZNUSD ra mã TK-26-001).
      // Tải lại danh sách; vẫn rỗng thì bỏ lượt này, chờ lượt sau — không tạo lệnh thiếu tài khoản.
      let accountsOk = true;
      {
        const cur = mt5StateRef.current;
        if (!((cur.resources && cur.resources.accounts) || []).length && (cur.trades || []).some((t) => t && String(t.account || "").trim())) {
          const rs = await safeGet("resources", null);
          if (rs && Array.isArray(rs.accounts) && rs.accounts.length) {
            const norm = normalizeResources(rs);
            setResources(norm);
            mt5StateRef.current.resources = norm;
          } else accountsOk = false;
        }
      }
      const inbox = accountsOk ? await safeGet(MT5_INBOX_KEY, []) : [];
      if (Array.isArray(inbox) && inbox.length) {
        // Sổ "đã xử lý" đọc hỏng thì safeGet trả danh sách rỗng — tưởng chưa nhận gói nào là mọi lệnh đã xoá sống lại. Chờ lượt sau.
        const seen = await safeGet(MT5_SEEN_KEY, []);
        const cur = mt5StateRef.current;
        const r = failedLoads.has(MT5_SEEN_KEY) ? null : applyMt5Inbox(inbox, Array.isArray(seen) ? seen : [], cur.trades, cur.resources, { capitalPlan: cur.capitalPlan, ledger: cur.ledger });
        if (r) {
          // Lệnh chưa lên được máy chủ thì chưa đánh dấu "đã xử lý": lỡ đóng tab, lần mở sau vẫn nhận lại được.
          const saved = r.added.length || r.linked.length || r.closed.length || r.filled.length
            ? await persistTrades(r.trades) : !pendingKeysRef.current.includes("trades");
          if (saved) await safeSet(MT5_SEEN_KEY, r.seen);
          toast.added.push(...r.added.filter((t) => !r.closed.includes(t)));
          toast.linked.push(...r.linked);
          toast.closed.push(...r.closed);
        }
        // Lệnh MT5 chưa có tài khoản: ghi số MT5 của lệnh; đã khai số đó ở trang Tài khoản thì lệnh tự nhận tài khoản
        const before = mt5StateRef.current.trades;
        const healed = healMt5Accounts(inbox, before, mt5StateRef.current.resources, { capitalPlan: mt5StateRef.current.capitalPlan, ledger: mt5StateRef.current.ledger });
        if (healed !== before) {
          await persistTrades(healed);
        }
      }
      // Lệnh khớp trên DNSE (function dnse-sync hỏi DNSE Open API) — xem lib/dnseInbox.js
      const dInbox = accountsOk ? await safeGet(DNSE_INBOX_KEY, []) : [];
      if (Array.isArray(dInbox) && dInbox.length) {
        const dSeen = await safeGet(DNSE_SEEN_KEY, []);
        const cur = mt5StateRef.current;
        const d = failedLoads.has(DNSE_SEEN_KEY) ? null : applyDnseInbox(dInbox, Array.isArray(dSeen) ? dSeen : [], cur.trades, cur.resources);
        if (d) {
          if (await persistTrades(d.trades)) await safeSet(DNSE_SEEN_KEY, d.seen);
          toast.added.push(...d.added.filter((t) => !d.closed.includes(t)));
          toast.linked.push(...d.linked);
          toast.closed.push(...d.closed);
          toast.partial.push(...d.partial);
        }
      }
      // Số đo spread / SL lúc bấm nút điền lệnh (Exness / ThinkTrader) → gắn vào lệnh vừa khớp — xem lib/spreadLog.js
      const sLogRaw = await safeGet(SPREAD_LOG_KEY, []);
      const sLog = Array.isArray(sLogRaw) ? sLogRaw : [];
      {
        const cur = mt5StateRef.current.trades;
        // + giá sàn đúng lúc bấm nút xác nhận (dòng "click") → đo trượt giá của sàn
        // + lệnh không qua nút (điện thoại): Spread/SL theo số EA v2.97 gửi kèm gói khớp
        // + kiểu vào lệnh (thị trường / limit / stop): theo MT5 nếu EA có gửi, không thì theo chế độ lúc bấm nút
        const withSpread = applyEntryTypes(applyMt5Spreads(attachClicks(sLog, attachSpreads(sLog, cur))));
        // Giá khớp thật của lệnh Exness (lịch sử SL của EA) → đo trượt giá so với lúc bấm nút
        const withFill = await attachFills(withSpread, mt5StateRef.current.resources.accounts, (k) => safeGet(k, null));
        // attachFills đọc mạng — trong lúc đó người dùng có thể vừa lưu / thêm / xoá lệnh
        if (withFill !== cur) await persistTrades(rebaseTrades(cur, withFill, mt5StateRef.current.trades));
      }
      // Xu hướng Base / Quote + ĐCT máy tính đúng phút khớp → điền ô còn trống của lệnh FX — xem lib/fxAuto.js
      if (!fxLogRef.current) {
        const v = await safeGet(FX_LOG_KEY, []);
        if (!failedLoads.has(FX_LOG_KEY)) fxLogRef.current = arr(v);
      }
      {
        const cur = mt5StateRef.current.trades;
        const withFx = attachFxCond(fxLogRef.current, cur);
        if (withFx !== cur) await persistTrades(withFx);
      }
      if (toast.added.length || toast.linked.length || toast.closed.length || toast.partial.length) setMt5Toast(toast);
    } finally {
      mt5StateRef.current.busy = false;
    }
  }, [persistTrades, tradeSync, pullOtherKeys]);
  useEffect(() => {
    if (loading) return undefined;
    pullMt5();
    const onShow = () => { if (!document.hidden) pullMt5(); };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    const id = setInterval(onShow, 60000);
    return () => { document.removeEventListener("visibilitychange", onShow); window.removeEventListener("focus", onShow); clearInterval(id); };
  }, [loading, pullMt5]);

  const persistResources = useCallback(async (next) => { setResources(next); noteSave("resources", next, await safeSet("resources", next)); }, []);
  const persistLedger = useCallback(async (next) => { setLedger(next); noteSave("ledger", next, await safeSet("ledger", next)); }, []);
  const persistNotes = useCallback(async (next) => { setNotes(next); noteSave("notes", next, await safeSet("notes", next)); }, []);
  const persistLessons = useCallback(async (next) => { setLessons(next); noteSave("lessons", next, await safeSet("lessons", next)); }, []);
  const persistProcessImprovements = useCallback(async (next) => { setProcessImprovements(next); noteSave("processImprovements", next, await safeSet("processImprovements", next)); }, []);
  const persistProblemLogs = useCallback(async (next) => { setProblemLogs(next); noteSave("problemLogs", next, await safeSet("problemLogs", next)); }, []);
  const persistNewsLogs = useCallback(async (next) => { setNewsLogs(next); noteSave("newsLogs", next, await safeSet("newsLogs", next)); }, []);
  const persistJourneyLog = useCallback(async (next) => { setJourneyLog(next); noteSave("journeyLog", next, await safeSet("journeyLog", next)); }, []);
  const persistTradingPlans = useCallback(async (next) => { setTradingPlans(next); noteSave("tradingPlans", next, await safeSet("tradingPlans", next)); }, []);
  const persistCapitalPlan = useCallback(async (next) => { setCapitalPlan(next); noteSave("capitalPlan", next, await safeSet("capitalPlan", next)); }, []);
  // Bậc vốn tự tăng (Phân bổ vốn): lệnh đóng / nạp thêm / sang tuần mới làm vốn chạm mốc thì đặt lại
  // "Vốn phân chia" của mảng — form vào lệnh, tin MT5 và bot Telegram đều đọc ô đó. Chỉ chạy khi đã
  // tải ĐƯỢC lệnh, không thì đường vốn rỗng và bậc tụt về vốn gốc.
  const ladderDay = todayStr();
  useEffect(() => {
    if (loading || !capitalPlanSaved || failedLoads.has("trades") || failedLoads.has("resources")) return;
    const next = syncLadderBases(capitalPlanSaved, trades, resources, ladderDay);
    if (next) persistCapitalPlan(next);
  }, [loading, capitalPlanSaved, trades, resources, ladderDay, persistCapitalPlan]);
  const persistSkills = useCallback(async (next) => { setSkills(next); noteSave("skills", next, await safeSet("skills", next)); }, []);
  const persistFilterPresets = useCallback(async (next) => { setFilterPresets(next); noteSave("journalFilterPresets", next, await safeSet("journalFilterPresets", next)); }, []);
  const persistPrinciples = useCallback(async (next) => { setPrinciples(next); noteSave("principles", next, await safeSet("principles", next)); }, []);
  const persistSetupLibrary = useCallback(async (next) => { setSetupLibrary(next); noteSave("setupLibrary", next, await safeSet("setupLibrary", next)); }, []);
  const persistPrintBinder = useCallback(async (next) => { setPrintBinder(next); noteSave("printBinder", next, await safeSet("printBinder", next)); }, []);
  const persistSetupErrors = useCallback(async (next) => { setSetupErrors(next); noteSave("setupErrors", next, await safeSet("setupErrors", next)); }, []);
  // 30/11: bản tách "Đừng vào" (29/11) gộp lại vào bộ lỗi — chuyển dữ liệu cũ một lần sau khi tải xong.
  useEffect(() => {
    if (loading) return;
    const r = migrateNoGo(setupErrors, trades);
    if (!r.changed) return;
    if (r.errors.some((e, i) => e !== setupErrors[i])) persistSetupErrors(r.errors);
    if (r.trades.some((t, i) => t !== trades[i])) persistTrades(r.trades);
  }, [loading, setupErrors, trades, persistSetupErrors, persistTrades]);
  // uiSettings đổi theo từng phím (ô tìm kiếm Nhật ký): gom lại 0,6 giây mới ghi một lần, và lưu hỏng thì báo như key khác.
  const uiSaveRef = useRef({ timer: null, value: null });
  const flushUiSettings = useCallback(async () => {
    const s = uiSaveRef.current;
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    if (s.value === null) return;
    const v = s.value;
    s.value = null;
    noteSave("uiSettings", v, await safeSet("uiSettings", v));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const persistUiSettings = useCallback((next) => {
    setUiSettings(next);
    const s = uiSaveRef.current;
    s.value = next;
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(flushUiSettings, 600);
  }, [flushUiSettings]);
  useEffect(() => {
    const onHide = () => { if (document.hidden) flushUiSettings(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flushUiSettings);
    return () => { document.removeEventListener("visibilitychange", onHide); window.removeEventListener("pagehide", flushUiSettings); };
  }, [flushUiSettings]);
  const persistMissedSetups = useCallback(async (next) => { setMissedSetups(next); noteSave("missedSetups", next, await safeSet("missedSetups", next)); }, []);
  const persistSkippedSetups = useCallback(async (next) => { setSkippedSetups(next); noteSave("skippedSetups", next, await safeSet("skippedSetups", next)); }, []);
  const persistSetupVariants = useCallback(async (next) => { setSetupVariants(next); noteSave("setupVariants", next, await safeSet("setupVariants", next)); }, []);
  // Công cụ "Mã viết chưa chuẩn" (trang Kiểm tra) đổi mã cả ở các danh sách này, không chỉ ở lệnh.
  const symbolListSavers = useMemo(() => ({ missed: persistMissedSetups, skipped: persistSkippedSetups, variants: persistSetupVariants, lessons: persistLessons }),
    [persistMissedSetups, persistSkippedSetups, persistSetupVariants, persistLessons]);
  const symbolLists = useMemo(() => ({ missed: missedSetups, skipped: skippedSetups, variants: setupVariants, lessons }),
    [missedSetups, skippedSetups, setupVariants, lessons]);
  const persistReminders = useCallback(async (next) => { setReminders(next); noteSave("reminders", next, await safeSet("reminders", next)); }, []);
  const persistCapitalAccounts = useCallback(async (next) => { setCapitalAccounts(next); noteSave("capitalAccounts", next, await safeSet("capitalAccounts", next)); }, []);
  const persistCapitalEntries = useCallback(async (next) => { setCapitalEntries(next); noteSave("capitalEntries", next, await safeSet("capitalEntries", next)); }, []);
  const persistCapitalFlows = useCallback(async (next) => { setCapitalFlows(next); noteSave("capitalFlows", next, await safeSet("capitalFlows", next)); }, []);
  const persistSlReminderSettings = useCallback(async (next) => { setSlReminderSettings(next); noteSave("slReminderSettings", next, await safeSet("slReminderSettings", next)); }, []);
  // symbolWatches bị CẢ HAI phía cùng ghi: web (sửa symbol/giờ) và Edge Function (bấm nút trên Telegram).
  // Ghi đè thẳng sẽ nuốt mất trạng thái hoãn/xong vừa bấm trên điện thoại, nên đọc lại bản trên server
  // rồi chỉ giữ nguyên các trường do server làm chủ.
  const watchChainRef = useRef(Promise.resolve());
  const persistSymbolWatches = useCallback((next, prev) => {
    // Hiện NGAY (trước khi hỏi máy chủ): bấm 2 chip liên tiếp thì lần sau phải dựng từ bản đã có lần trước. Các lần ghi
    // xếp hàng nối nhau — không thì lần sau đọc máy chủ trước khi lần trước ghi xong rồi đè mất.
    setSymbolWatches(next);
    const run = async () => {
    const server = await safeGet("symbolWatches", null);
    let merged = next;
    if (Array.isArray(server)) {
      merged = next.map((w) => {
        const remote = server.find((x) => x.id === w.id);
        const before = (prev || []).find((x) => x.id === w.id);
        if (!remote || !before) return w;
        // Trạng thái "đã ngừng theo dõi" nằm ở TỪNG SYMBOL, do nút bấm trên Telegram ghi.
        // Chỉ lấy giá trị server cho những symbol mà lần sửa này người dùng không đụng tới —
        // nếu họ vừa bật lại một symbol trên web thì ý muốn đó phải thắng.
        return {
          ...w,
          symbols: (w.symbols || []).map((sym) => {
            const remoteSym = (remote.symbols || []).find((x) => x.id === sym.id);
            const beforeSym = (before.symbols || []).find((x) => x.id === sym.id);
            if (!remoteSym || !beforeSym) return sym;
            return sym.done === beforeSym.done ? { ...sym, done: !!remoteSym.done } : sym;
          }),
        };
      });
    }
    setSymbolWatches((cur) => (cur === next ? merged : cur)); // đã có lần bấm mới hơn thì giữ bản đó, lượt ghi kế sẽ gộp
    noteSave("symbolWatches", merged, await safeSet("symbolWatches", merged));
    };
    const p = watchChainRef.current.then(run, run);
    watchChainRef.current = p.catch(() => {});
    return p;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // slMutedTrades cũng bị cả hai phía ghi: webhook Telegram THÊM khi bấm "Kết thúc lệnh",
  // web chỉ BỎ khi bật nhắc lại. Ghi đè thẳng sẽ nuốt mất lệnh vừa tắt trên điện thoại,
  // nên đọc lại bản server rồi chỉ gỡ đúng những id người dùng vừa bỏ.
  const persistSlMutedTrades = useCallback(async (next) => {
    const removed = new Set(
      slMutedTrades.filter((m) => !next.some((n) => n.tradeId === m.tradeId)).map((m) => m.tradeId)
    );
    const server = await safeGet("slMutedTrades", null);
    const merged = Array.isArray(server) ? server.filter((m) => !removed.has(m.tradeId)) : next;
    setSlMutedTrades(merged);
    noteSave("slMutedTrades", merged, await safeSet("slMutedTrades", merged));
  }, [slMutedTrades]);
  // Xem mergeSetupCheckLog: cron + webhook cũng ghi khóa này. `replace` dùng cho nhập file và
  // xóa toàn bộ — lúc đó ý muốn là thay nguyên danh sách, không phải gộp.
  const persistSetupCheckLog = useCallback(async (next, opts) => {
    let merged = next;
    if (!(opts && opts.replace)) {
      const server = await safeGet("setupCheckLog", null);
      merged = mergeSetupCheckLog(server, setupCheckLog, next);
    }
    setSetupCheckLog(merged);
    noteSave("setupCheckLog", merged, await safeSet("setupCheckLog", merged));
  }, [setupCheckLog]);
  // Chỉ web ghi khoá này, Edge Function chỉ đọc — nên ghi đè thẳng là an toàn.
  const persistTaskDone = useCallback(async (next) => { setTaskDoneMap(next); noteSave("timelineDone", next, await safeSet("timelineDone", next)); }, []);

  // Giao dịch (và setup miss/skip) tham chiếu tài khoản bằng TÊN, không phải id.
  // Nên khi đổi tên tài khoản phải đổi luôn tên trong mọi bản ghi cũ, nếu không toàn bộ
  // lịch sử của tài khoản đó bị mồ côi: sai số dư, sai P&L, nhắc dời SL không tìm thấy lệnh mở.
  const handleAccountsChange = useCallback(async (nextAccounts) => {
    const renames = new Map();
    nextAccounts.forEach((a) => {
      const old = resources.accounts.find((x) => x.id === a.id);
      if (old && old.name && a.name && old.name !== a.name) renames.set(old.name, a.name);
    });

    await persistResources({ ...resources, accounts: nextAccounts });
    if (!renames.size) return;

    const rename = (name) => (renames.has(name) ? renames.get(name) : name);
    const touchedTrades = trades.filter((t) => renames.has(t.account));
    if (touchedTrades.length) await persistTrades(trades.map((t) => (renames.has(t.account) ? { ...t, account: rename(t.account) } : t)));
    if (missedSetups.some((m) => renames.has(m.account))) await persistMissedSetups(missedSetups.map((m) => (renames.has(m.account) ? { ...m, account: rename(m.account) } : m)));
    if (skippedSetups.some((s) => renames.has(s.account))) await persistSkippedSetups(skippedSetups.map((s) => (renames.has(s.account) ? { ...s, account: rename(s.account) } : s)));

    // Lịch nhắc lưu kèm accountName để hiển thị/dự phòng — đồng bộ luôn cho khớp.
    const syncSchedules = (list) => (list || []).map((sc) => (renames.has(sc.accountName) ? { ...sc, accountName: rename(sc.accountName) } : sc));
    const needsSchedSync = [...(slReminderSettings.schedules || []), ...(slReminderSettings.setupCheckSchedules || [])].some((sc) => renames.has(sc.accountName));
    if (needsSchedSync) {
      await persistSlReminderSettings({
        ...slReminderSettings,
        schedules: syncSchedules(slReminderSettings.schedules),
        setupCheckSchedules: syncSchedules(slReminderSettings.setupCheckSchedules),
      });
    }
  }, [resources, trades, missedSetups, skippedSetups, slReminderSettings, persistResources, persistTrades, persistMissedSetups, persistSkippedSetups, persistSlReminderSettings]);

  // Tài nguyên (Setup, Tâm lý, Checklist...) cũng được lệnh tham chiếu bằng TÊN.
  // Đổi tên một mục thì phải đổi theo trong mọi lệnh / setup miss / skip / bài học đã ghi.
  const handleResourcesChange = useCallback(async (nextResources, rename) => {
    await persistResources(nextResources);
    if (!rename || !rename.resourceKey || rename.renamedFrom === rename.renamedTo) return;

    const map = RESOURCE_TRADE_FIELDS[rename.resourceKey];
    if (!map) return;
    const { renamedFrom: from, renamedTo: to } = rename;

    if (map.checklistKey) {
      const r = renameChecklistKey(trades, from, to);
      if (r.changed) await persistTrades(r.items);
    }
    if (map.trade) {
      const r = renameInList(trades, map.trade, from, to);
      if (r.changed) await persistTrades(r.items);
    }
    if (map.missed) {
      const r = renameInList(missedSetups, map.missed, from, to);
      if (r.changed) await persistMissedSetups(r.items);
    }
    if (map.skipped) {
      const r = renameInList(skippedSetups, map.skipped, from, to);
      if (r.changed) await persistSkippedSetups(r.items);
    }
    if (map.variant) {
      const r = renameInList(setupVariants, map.variant, from, to);
      if (r.changed) await persistSetupVariants(r.items);
    }
    if (map.lessonArray) {
      const r = renameInArrayField(lessons, map.lessonArray, from, to);
      if (r.changed) await persistLessons(r.items);
    }
    // Loại vấn đề nằm trong từng vấn đề của lệnh (t.issues[].type).
    if (map.tradeIssues && trades.some((t) => (t.issues || []).some((x) => x && x.type === from))) {
      await persistTrades(trades.map((t) => ((t.issues || []).some((x) => x && x.type === from)
        ? { ...t, issues: t.issues.map((x) => (x && x.type === from ? { ...x, type: to } : x)) } : t)));
    }
    // Bộ lỗi gắn vào setup bằng TÊN, nên đổi tên setup mà quên chỗ này là cả bộ lỗi
    // treo lại ở tên cũ, còn lệnh mang tên mới thì không thấy lỗi nào để tick.
    if (rename.resourceKey === "setups") {
      const r = renameSetupInErrors(setupErrors, from, to);
      if (r.changed) await persistSetupErrors(r.items);
      const rs = renameInArrayField(skills, ["setups"], from, to);
      if (rs.changed) await persistSkills(rs.items);
    }
  }, [trades, missedSetups, skippedSetups, setupVariants, lessons, setupErrors, skills, persistResources, persistTrades, persistMissedSetups, persistSkippedSetups, persistSetupVariants, persistLessons, persistSetupErrors, persistSkills]);

  // Chuyển toàn bộ lệnh của một tài khoản sang tài khoản khác (hoặc bỏ trống) trước khi xóa tài khoản đó.
  const handleMoveTrades = useCallback(async (fromName, toName) => {
    const r = renameInList(trades, ["account"], fromName, toName);
    if (r.changed) await persistTrades(r.items);
  }, [trades, persistTrades]);
  // Ngừng tài khoản: đánh dấu ngừng (lệnh cũ giữ nguyên), chuyển số dư còn lại bằng một dòng "Chuyển
  // vốn", tắt lịch nhắc của nó để bot thôi gửi, và bỏ mảng vốn chỉ gắn riêng nó.
  const handleStopAccount = useCallback(async ({ accountId, transferTo, amount, offSchedules, dropMarkets }) => {
    const today = todayStr();
    await handleAccountsChange(resources.accounts.map((a) => (a.id === accountId ? { ...a, closed: true, closedAt: today } : a)));
    if (transferTo && amount > 0) {
      await persistLedger([...ledger, { ...emptyFlow(today), type: "transfer", accountId, toAccountId: transferTo, amount: String(amount), note: "Ngừng tài khoản — chuyển số dư còn lại" }]);
    }
    if (offSchedules) {
      const off = (list) => (list || []).map((sc) => (sc && sc.accountId === accountId ? { ...sc, enabled: false } : sc));
      await persistSlReminderSettings({ ...slReminderSettings, schedules: off(slReminderSettings.schedules), setupCheckSchedules: off(slReminderSettings.setupCheckSchedules) });
    }
    if (dropMarkets && capitalPlan) {
      const drop = new Set(capitalPlan.markets.filter((m) => (m.accountIds || []).length && m.accountIds.every((id) => id === accountId)).map((m) => m.id));
      if (drop.size) {
        const picks = {};
        Object.entries(capitalPlan.picks || {}).forEach(([k, v]) => {
          const rest = Object.fromEntries(Object.entries(v || {}).filter(([id]) => !drop.has(id)));
          if (Object.keys(rest).length) picks[k] = rest;
        });
        await persistCapitalPlan({ ...capitalPlan, markets: capitalPlan.markets.filter((m) => !drop.has(m.id)), picks });
      }
    }
  }, [resources.accounts, ledger, slReminderSettings, capitalPlan, handleAccountsChange, persistLedger, persistSlReminderSettings, persistCapitalPlan]);

  // Chuyển lệnh của một tài khoản sang nhiều tài khoản theo khung của từng lệnh ({ "H4": "Trading - Ngắn", … }).
  const handleMoveTradesBy = useCallback(async (fromName, byTimeframe) => {
    let changed = false;
    const next = trades.map((t) => {
      const to = t.account === fromName ? byTimeframe[t.timeframe || ""] : "";
      if (!to) return t;
      changed = true;
      return { ...t, account: to };
    });
    if (changed) await persistTrades(next);
  }, [trades, persistTrades]);

  const handleSaveTrade = (t) => {
    const cur = trades.find((x) => x.id === t.id);
    // Form giữ bản chụp lúc MỞ. Trong lúc form mở, máy có thể vừa điền thêm vào chính lệnh này (MT5 báo đóng, spread, giá
    // khớp, máy khác sửa) — thay nguyên lệnh bằng bản form là mất phần đó. Chỉ đắp những ô form ĐÃ SỬA lên bản mới nhất.
    const base = editing && editing.id === t.id ? editing : null;
    const saved = cur && base && cur !== base ? mergeTrade(base, t, cur) : t;
    const next = cur ? trades.map((x) => (x.id === t.id ? saved : x)) : [...trades, t];
    persistTrades(next);
    setEditing(null);
    setView("journal");
  };
  // Xóa lệnh là hành động không hoàn tác được và dữ liệu này không thể dựng lại từ đâu khác,
  // nên giữ bản vừa xóa 10 giây kèm nút "Hoàn tác".
  const offerUndo = (removed, label) => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndo({ trades: removed, label });
    undoTimerRef.current = setTimeout(() => setUndo(null), 10000);
  };
  const runUndo = () => {
    if (!undo) return;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    const existing = new Set(trades.map((t) => t.id));
    persistTrades([...trades, ...undo.trades.filter((t) => !existing.has(t.id))]);
    setUndo(null);
  };

  const handleDelete = (id) => {
    const removed = trades.filter((t) => t.id === id);
    tradeSync.forget([id]);
    persistTrades(trades.filter((t) => t.id !== id));
    if (removed.length) offerUndo(removed, `Đã xóa lệnh ${removed[0].symbol || ""}`.trim());
  };
  const handleBulkDelete = (ids) => {
    const idSet = new Set(ids);
    const removed = trades.filter((t) => idSet.has(t.id));
    tradeSync.forget(ids);
    persistTrades(trades.filter((t) => !idSet.has(t.id)));
    if (removed.length) offerUndo(removed, `Đã xóa ${removed.length} lệnh`);
  };
  // Nhập từ file sàn thêm cả loạt lệnh một lượt. Bỏ trùng theo id cho chắc — bấm nhanh
  // hai lần thì lần sau không được nhân đôi.
  // Nhập từ file sàn vừa thêm lệnh mới vừa điền kết quả vào lệnh đang mở. PHẢI gộp làm một
  // lần ghi: gọi hai hàm persist liên tiếp thì hàm sau dựng lại từ `trades` cũ và xoá mất
  // việc của hàm trước.
  const handleAddTrades = (list, patches) => {
    const have = new Set(trades.map((t) => t.id));
    const fresh = (list || []).filter((t) => t && !have.has(t.id));
    const byId = new Map((patches || []).filter(Boolean).map((t) => [t.id, t]));
    if (!fresh.length && !byId.size) return;
    const next = byId.size ? trades.map((x) => (byId.has(x.id) ? byId.get(x.id) : x)) : trades;
    persistTrades([...next, ...fresh]);
  };
  const handleDuplicateTrades = (ids) => {
    const idSet = new Set(ids);
    // Vấn đề (lệch SL với sàn...) là của đúng lệnh gốc — bản sao không mang theo.
    const copies = trades.filter((t) => idSet.has(t.id)).map((t) => ({ ...t, id: uid(), createdAt: Date.now(), issues: [], code: "" }));
    if (copies.length) persistTrades([...trades, ...copies]);
  };
  const startNew = () => {
    const t = emptyTrade();
    if (activeAccount) t.account = activeAccount;
    setEditing(t);
    setView("form");
  };
  // Mở form bằng bản MỚI NHẤT trong danh sách (hộp chi tiết có thể đang cầm bản cũ hơn).
  const openEditForm = (t) => { setEditing((t && trades.find((x) => x.id === t.id)) || t); setView("form"); };
  const startEdit = (t) => { setViewingTrade(t); };

  // Nút Back / Forward của chuột, trình duyệt, vuốt trên điện thoại.
  const formDirtyRef = useBackNav({ view, setView, viewingTrade, setViewingTrade, editing, trades, onNavigate: () => setMobileNavOpen(false), isModalDirty: formModalDirty });

  // Phím tắt thêm giao dịch: ⌘E (tay trái, cạnh ⌘) hoặc ⌘K ở mọi nơi, hoặc phím N khi không gõ trong ô nào.
  // Không dùng ⌘N / ⌘T / ⌘W / ⌘Q: trình duyệt giữ để mở / đóng cửa sổ, tab — trang web không chặn được.
  // ⌘E của Chrome / Safari chỉ là "tìm theo chữ đang chọn", chặn được. So theo e.code để bộ gõ tiếng
  // Việt hay bàn phím khác kiểu không làm lệch phím.
  const newTradeRef = useRef(null);
  newTradeRef.current = () => {
    if (view === "form" && formDirtyRef.current) {
      if (!window.confirm("Lệnh đang sửa chưa lưu. Bỏ các thay đổi và mở lệnh mới?")) return;
      discardActiveDraft();
    }
    setViewingTrade(null);
    setMobileNavOpen(false);
    startNew();
  };
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return;
      const k = String(e.key || "").toLowerCase();
      const cmdK = (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (k === "k" || k === "e" || e.code === "KeyK" || e.code === "KeyE");
      const el = e.target;
      const typing = el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
      const plainN = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && k === "n" && !typing;
      if (!cmdK && !plainN) return;
      e.preventDefault();
      newTradeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Ô nhảy nhanh: phím / (khi không gõ trong ô nào) hoặc ⌘J / Ctrl+J ở mọi nơi.
  const [quickOpen, setQuickOpen] = useState(false);
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return;
      const el = e.target;
      const typing = el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
      const cmdJ = (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (String(e.key).toLowerCase() === "j" || e.code === "KeyJ");
      const slash = e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !typing;
      if (!cmdJ && !slash) return;
      e.preventDefault();
      setQuickOpen((v) => (cmdJ ? !v : true));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const quickGo = (key, tab) => {
    setViewingTrade(null);
    if (tab) openNavTab(tab[0], tab[1]);
    goTo(key);
  };
  const quickFilterSymbol = (sym) => {
    setViewingTrade(null);
    persistUiSettings({ ...uiSettings, journalFilters: { q: sym } });
    goTo("journal");
  };

  // Sửa nhiều lệnh cùng lúc (điền phí sàn hàng loạt): gọi handleSaveTrade nhiều lần sẽ chỉ
  // giữ lại lần cuối, vì lần nào cũng dựng danh sách mới từ cùng một `trades` cũ.
  const handleUpdateTrades = (list) => {
    const byId = new Map((Array.isArray(list) ? list : [list]).map((t) => [t.id, t]));
    if (!byId.size) return;
    persistTrades(trades.map((x) => (byId.has(x.id) ? byId.get(x.id) : x)));
  };

  const handleImportAll = (data) => {
    if (data.trades) {
      // Khôi phục = danh sách đúng như bản sao lưu: lệnh đang có mà bản sao lưu không có là bị bỏ, đừng để lần gộp kéo lại.
      const keep = new Set(data.trades.map((t) => t && t.id));
      tradeSync.forget(trades.filter((t) => !keep.has(t.id)).map((t) => t.id));
      persistTrades(data.trades);
    }
    if (data.resources) persistResources(normalizeResources(data.resources));
    if (data.ledger) persistLedger(data.ledger);
    if (data.notes) persistNotes(data.notes);
    if (data.lessons) persistLessons(data.lessons);
    if (data.processImprovements) persistProcessImprovements(data.processImprovements);
    if (data.problemLogs) persistProblemLogs(data.problemLogs);
    if (data.newsLogs) persistNewsLogs(data.newsLogs);
    if (data.journeyLog) persistJourneyLog(normalizeJourneyLog(data.journeyLog));
    if (data.tradingPlans) persistTradingPlans(data.tradingPlans);
    if (data.capitalPlan && normalizeCapitalPlan(data.capitalPlan)) {
      const accs = (data.resources ? normalizeResources(data.resources) : resources).accounts;
      persistCapitalPlan(splitMultiAccountMarkets(normalizeCapitalPlan(data.capitalPlan), accs).plan);
    }
    if (data.principles) persistPrinciples({ ...DEFAULT_PRINCIPLES, ...data.principles });
    if (data.setupLibrary) persistSetupLibrary(data.setupLibrary);
    if (data.uiSettings) persistUiSettings({ ...DEFAULT_UI_SETTINGS, ...data.uiSettings });
    if (data.missedSetups) persistMissedSetups(data.missedSetups);
    if (data.skippedSetups) persistSkippedSetups(data.skippedSetups);
    if (data.setupVariants) persistSetupVariants(data.setupVariants);
    if (data.reminders) persistReminders(data.reminders);
    if (data.capitalAccounts) persistCapitalAccounts(data.capitalAccounts);
    if (data.capitalEntries) persistCapitalEntries(data.capitalEntries);
    if (data.capitalFlows) persistCapitalFlows(data.capitalFlows);
    // File sao lưu bot gửi qua Telegram không chứa mã bot (file nằm trong nhóm chat) — nhập lại thì giữ mã đang có
    if (data.slReminderSettings) {
      persistSlReminderSettings({
        ...emptySlReminderSettings(), ...data.slReminderSettings,
        telegramBotToken: data.slReminderSettings.telegramBotToken || slReminderSettings.telegramBotToken || "",
      });
    }
    if (data.symbolWatches) persistSymbolWatches(data.symbolWatches, symbolWatches);
    if (data.setupCheckLog) persistSetupCheckLog(data.setupCheckLog, { replace: true });
    if (data.setupErrors) persistSetupErrors(data.setupErrors);
    if (data.skills) persistSkills(data.skills);
    if (data.printBinder) persistPrintBinder(normalizeBinder(data.printBinder));
    if (data.journalFilterPresets) persistFilterPresets(data.journalFilterPresets);
  };
  // Ảnh cũ vẫn nằm dạng base64 trong dữ liệu. Đẩy hết lên Storage rồi thay bằng đường dẫn,
  // nếu không thì phần phình cũ còn nguyên, chỉ là không phình thêm.
  const imageSources = [
    ["trades", trades, persistTrades],
    ["lessons", lessons, persistLessons],
    ["setupLibrary", setupLibrary, persistSetupLibrary],
    ["problemLogs", problemLogs, persistProblemLogs],
    ["newsLogs", newsLogs, persistNewsLogs],
    ["tradingPlans", tradingPlans, persistTradingPlans],
    ["skills", skills, persistSkills],
    ["missedSetups", missedSetups, persistMissedSetups],
    ["skippedSetups", skippedSetups, persistSkippedSetups],
    ["setupVariants", setupVariants, persistSetupVariants],
  ];
  const inlineImageCount = imageSources.reduce((n, [, list]) => n + countInlineImages(list), 0);

  const handleMigrateImages = async () => {
    setImageMigration({ running: true, done: 0, failed: 0, message: "Đang chuyển ảnh..." });
    let done = 0;
    let failed = 0;
    let lastError = "";
    const upload = async (dataUrl) => {
      const res = await uploadInlineImage(dataUrl);
      if (res.url) { done += 1; return res.url; }
      failed += 1;
      lastError = res.error || "";
      return dataUrl; // giữ ảnh cũ, thà phình còn hơn mất
    };
    for (const [, list, persist] of imageSources) {
      if (!countInlineImages(list)) continue;
      const next = await replaceInlineImages(list, upload);
      await persist(next);
    }
    setImageMigration({
      running: false, done, failed,
      message: failed
        ? `Đã chuyển ${done} ảnh, ${failed} ảnh lỗi. ${lastError}`
        : done ? `Đã chuyển ${done} ảnh lên kho ảnh.` : "Không có ảnh nào cần chuyển.",
    });
  };

  const handleRestoreBackup = (id) => {
    const snap = backups.find((b) => b.id === id);
    if (snap && snap.data) handleImportAll(snap.data);
  };
  const handleBackupNow = async () => {
    const snap = makeSnapshot({
      trades, resources, ledger, notes, lessons, processImprovements, problemLogs, newsLogs, skills,
      journalFilterPresets: filterPresets, tradingPlans, capitalPlan: capitalPlanSaved, journeyLog,
      principles, setupLibrary, setupErrors, missedSetups, skippedSetups, setupVariants, reminders,
      capitalAccounts, capitalEntries, capitalFlows, slReminderSettings, symbolWatches, setupCheckLog, printBinder,
    }, Date.now());
    const next = pruneBackups([snap, ...backups]);
    setBackups(next);
    noteSave("backups", next, await safeSet("backups", next));
  };

  const handleResetAll = async () => {
    await handleBackupNow(); // chụp lại trước khi xóa để còn đường lùi
    tradeSync.forget(trades.map((t) => t.id));
    persistTrades([]);
    persistResources(DEFAULT_RESOURCES);
    persistLedger([]);
    persistNotes([]);
    // Thiếu dòng này thì "xóa toàn bộ" xong, Bài học cốt lõi vẫn ghim trên Tổng quan và trỏ
    // vào những lệnh không còn tồn tại.
    persistLessons([]);
    persistProcessImprovements([]);
    persistProblemLogs([]);
    persistNewsLogs([]);
    persistJourneyLog(normalizeJourneyLog(null));
    persistTradingPlans([]);
    // Ghi {} chứ không ghi bảng mẫu: normalizeCapitalPlan coi là "chưa từng lưu".
    setCapitalPlan(null);
    safeSet("capitalPlan", {});
    persistSkills([]);
    persistFilterPresets([]);
    persistPrinciples(DEFAULT_PRINCIPLES);
    persistSetupLibrary([]);
    persistSetupErrors([]);
    persistPrintBinder(normalizeBinder(null));
    persistMissedSetups([]);
    persistSkippedSetups([]);
    persistSetupVariants([]);
    persistSetupCheckLog([], { replace: true });
    persistSlMutedTrades([]);
    persistReminders([]);
    persistCapitalAccounts([]);
    persistCapitalEntries([]);
    persistCapitalFlows([]);
    setView("dashboard");
  };

  const goTo = (key) => { setView(key); setMobileNavOpen(false); };
  // Mở thẳng một nhóm ở trang Hiệu suất: dim = "symbol" | "setup" | "structure" | "weekday".
  const openPerfGroup = (dim, key) => {
    if (dim === "symbol") openNavTab("perfView-symbol", "symbol");
    openNavTab(`perfPick-${dim}`, key);
    goTo(`${dim}perf`);
  };

  const openRiskBadges = resources.accounts
    .map((a) => ({ account: a, risk: accountOpenRisk(a, ledger, trades) }))
    .filter((x) => x.risk.count > 0);

  const palette = THEME_PRESETS[uiSettings.mode] || THEME_PRESETS.dark;
  const accentHex = ACCENT_PRESETS[uiSettings.accent] || ACCENT_PRESETS.gold;
  // Thanh trạng thái của điện thoại (khi cài app lên màn hình chính) theo màu nền giao diện sáng / tối.
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", palette.bg);
  }, [palette.bg]);
  // Mọi kho dữ liệu có thể chứa đường dẫn ảnh. Quét ảnh mồ côi đi sâu toàn bộ object này, nên
  // thiếu MỘT kho ở đây là ảnh đang dùng bị coi là mồ côi — thêm state mới thì thêm cả vào đây.
  const allData = {
    trades, resources, ledger, notes, lessons, processImprovements, problemLogs, newsLogs, journeyLog, skills, tradingPlans,
    principles, setupLibrary, missedSetups, skippedSetups, setupVariants, setupErrors, reminders,
    capitalAccounts, capitalEntries, capitalFlows, uiSettings, slReminderSettings, symbolWatches,
    setupCheckLog, slMutedTrades, taskDone, filterPresets, printBinder,
    // Bản sao lưu giữ nguyên URL ảnh của cả những bản ghi đã xóa (stripInlineImages chỉ bỏ
    // base64, không bỏ đường dẫn). Thiếu nó ở đây thì quét coi các ảnh đó là mồ côi, xóa đi,
    // và bản khôi phục sau này mất sạch ảnh.
    backups,
  };

  // Mọi link ảnh đã lưu — ô dán link trong form dò ở đây để báo dán trùng.
  const linkIndex = useMemo(
    () => buildLinkIndex({ trades, missedSetups, skippedSetups, setupVariants, lessons, problemLogs, newsLogs, setupLibrary }),
    [trades, missedSetups, skippedSetups, setupVariants, lessons, problemLogs, newsLogs, setupLibrary]
  );

  const cssVars = {
    "--bg": palette.bg, "--surface": palette.surface, "--surface-2": palette.surface2, "--border": palette.border,
    "--text": palette.text, "--text-dim": palette.textDim, "--win": palette.win, "--loss": palette.loss,
    "--accent": accentHex, "--accent-2": accentHex,
    // Kênh màu rời để CSS pha nền mờ theo đúng màu đang chọn. Trước đây mọi nền mờ ghi cứng
    // mã vàng, nên đổi màu nhấn sang xanh chỉ đổi được viền — nền vẫn vàng, giao diện hai màu.
    "--accent-rgb": rgbChannels(accentHex),
    "--win-rgb": rgbChannels(palette.win),
    "--loss-rgb": rgbChannels(palette.loss),
  };

  return (
    <LinkIndexProvider value={linkIndex}>
    <TradeTypeProvider cfg={printBinder.cfg} errors={setupErrors}>
    <div className="app" style={cssVars}>
      <SloganBar slogan={uiSettings.journeySlogan} onChange={(next) => persistUiSettings({ ...uiSettings, journeySlogan: next })} onNavigate={() => goTo("principles")} />
      <div className="app-shell">
        {mobileNavOpen ? <div className="sidebar-backdrop" onClick={() => setMobileNavOpen(false)} /> : null}
        <div className={`sidebar ${mobileNavOpen ? "sidebar-open" : ""}`}>
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              <span className="candle candle-down" />
              <span className="candle candle-up candle-tall" />
              <span className="candle candle-down candle-short" />
            </span>
            <span className="brand-text">
              <span className="brand-name">Nhật Ký Giao Dịch</span>
              <span className="brand-tag">Kỷ Luật · Dữ Liệu · Cải Thiện</span>
            </span>
            <button type="button" className="sidebar-close" onClick={() => setMobileNavOpen(false)} aria-label="Đóng menu"><X size={18} /></button>
          </div>
          <div className="account-quickswitch">
            {activeAccount ? <span className="acct-dot acct-dot-lg" style={{ background: accountColor(activeAccount, resources.accounts) }} /> : null}
            <select className="input" value={activeAccount} onChange={(e) => setActiveAccount(e.target.value)}>
              <option value="">Tất cả tài khoản</option>
              {openAccounts(resources.accounts, activeAccount).map((a) => <option key={a.id} value={a.name}>{a.name}</option>)}
            </select>
            <button type="button" className="quickadd-btn" title="Thêm tài khoản" onClick={() => goTo("accounts")}><PlusCircle size={16} /></button>
          </div>
          <SideNav view={view} goTo={goTo} />
          {/* Điện thoại: Đăng xuất + email chuyển vào cuối menu cho thanh trên gọn lại. */}
          <div className="sidebar-foot">
            <span className="field-hint">{userEmail}</span>
            <button type="button" className="btn btn-ghost btn-xs" onClick={onSignOut}><LogOut size={13} /> Đăng xuất</button>
          </div>
        </div>

        <div className="main">
          <UpdateNotice />
          <div className="topbar">
            <button type="button" className="mobile-nav-toggle" onClick={() => setMobileNavOpen(true)} aria-label="Mở menu">
              <Menu size={18} />
            </button>
            <span className="mobile-brand-name">Nhật Ký Giao Dịch</span>
            <button type="button" className="quick-jump-btn" onClick={() => setQuickOpen(true)} title={`Tìm nhanh trang hoặc mã (/ hoặc ${QUICK_JUMP_KEY})`}>
              <Search size={15} /> <span className="quick-jump-text">Tìm nhanh</span> <kbd className="kbd-hint">/</kbd>
            </button>
            <div className="open-risk-row">
              {openRiskBadges.length === 0 ? (
                <span className="field-hint">Không có lệnh đang mở</span>
              ) : openRiskBadges.map(({ account, risk }) => (
                <span key={account.id} className={`open-risk-badge ${risk.pct >= 5 ? "open-risk-high" : ""}`}
                  title={risk.unmeasured
                    ? `${risk.unmeasured}/${risk.count} lệnh chưa ghi rủi ro nên không nằm trong ${risk.pct.toFixed(2)}% — con số thật cao hơn`
                    : "Tổng rủi ro đang treo trên tài khoản này"}>
                  <AlertTriangle size={12} /> {account.name}: {risk.pct.toFixed(2)}% ({risk.count} lệnh)
                  {/* Không đo được thì phải nói ra ngay trên badge: "0.00% · 4 lệnh" đọc thành
                      "đang mở mà không rủi ro gì", trong khi tiền vẫn đang nằm ngoài thị trường. */}
                  {risk.unmeasured ? <b style={{ marginLeft: 2 }}>+{risk.unmeasured} chưa đo</b> : null}
                </span>
              ))}
            </div>
            <span className="save-indicator mono" style={{ opacity: saveState ? 1 : 0 }}>{saveState}</span>
            <ReminderBell reminders={reminders} unread={notifyUnread} onOpen={() => { if (notifyUnread) openNavTab("remindersTab", "inbox"); goTo("reminders"); }} />
            <span className="field-hint user-email">{userEmail}</span>
            <button type="button" className="btn btn-ghost topbar-signout" onClick={onSignOut}>Đăng xuất</button>
            <button type="button" className="btn btn-primary topbar-new" onClick={startNew} title={`Thêm giao dịch (${NEW_TRADE_KEY}, ${NEW_TRADE_KEY_ALT} hoặc phím N)`}>
              <PlusCircle size={15} /> Thêm giao dịch <kbd className="kbd-hint">{NEW_TRADE_KEY}</kbd>
            </button>
          </div>
          <div className={`body ${view !== "form" ? "body-fab" : ""}`}>
            {loading ? null : <PageHelp view={view} />}
            {loading ? <p className="empty-note">Đang tải dữ liệu...</p> : (
            <PageErrorBoundary resetKey={view}>
            <Suspense fallback={<LazyFallback />}>
              {view === "dashboard" ? <Dashboard trades={trades} resources={resources} ledger={ledger} account={activeAccount} onAccountChange={setActiveAccount} onViewTrade={startEdit} lessons={lessons} onGoToLessons={() => { writeLocalUi("journeyTab", "lessons"); goTo("lessons"); }}
                tradingPlans={tradingPlans} onGoToPlans={() => { writeLocalUi("journeyTab", "plan"); goTo("lessons"); }}
                capitalPlan={capitalPlanSaved} onGoToCapital={() => goTo("capitalplan")}
                onGoToIssues={() => { writeLocalUi("journeyTab", "problems"); goTo("lessons"); }} /> :
              view === "journal" ? <JournalSection trades={trades} resources={resources} setupErrors={setupErrors} skills={skills} ledger={ledger} filterPresets={filterPresets} onFilterPresetsChange={persistFilterPresets} onEdit={startEdit} onEditForm={openEditForm} onCreate={openEditForm} onUpdate={handleUpdateTrades} onDelete={handleDelete} onBulkDelete={handleBulkDelete} onDuplicate={handleDuplicateTrades} onAddTrades={handleAddTrades} uiSettings={uiSettings} onUiSettingsChange={persistUiSettings} /> :
              view === "reminders" ? <RemindersPage unread={notifyUnread} reminders={reminders} onChange={persistReminders} resources={resources} slReminderSettings={slReminderSettings} onSlReminderSettingsChange={persistSlReminderSettings} symbolWatches={symbolWatches} onSymbolWatchesChange={(next) => persistSymbolWatches(next, symbolWatches)}
                  taskDone={taskDone} onTaskDoneChange={persistTaskDone} onSetupCheckLogChange={persistSetupCheckLog}
                  trades={trades} setupCheckLog={setupCheckLog} slMutedTrades={slMutedTrades} onSlMutedTradesChange={persistSlMutedTrades} /> :
              view === "easl" ? <EaSlPage settings={slReminderSettings} onChange={persistSlReminderSettings} resources={resources} trades={trades}
                vn={{ capitalPlan, ledger, onPatchTrade: (id, patch) => persistTrades(trades.map((t) => (t.id === id ? { ...t, ...patch } : t))) }} /> :
              view === "equityindex" ? <EquityIndexPage resources={resources} ledger={ledger} trades={trades} /> :
              view === "capitaltracker" ? <CapitalTrackerPage accounts={capitalAccounts} entries={capitalEntries} flows={capitalFlows} onAccountsChange={persistCapitalAccounts} onEntriesChange={persistCapitalEntries} onFlowsChange={persistCapitalFlows} /> :
              view === "setuphub" ? (
                <SetupHubSection missedSetups={missedSetups} skippedSetups={skippedSetups} setupVariants={setupVariants} trades={trades} resources={resources}
                  onChangeMissed={persistMissedSetups} onChangeSkipped={persistSkippedSetups} onChangeVariants={persistSetupVariants} />
              ) :
              view === "form" ? (
                <TradeForm key={editing ? editing.id : "new"} initial={editing} resources={resources} capitalPlan={capitalPlan} setupErrors={setupErrors} skills={skills} trades={trades} ledger={ledger} onSave={handleSaveTrade} onCancel={() => { setEditing(null); setView("journal"); }} onDirtyChange={(d) => { formDirtyRef.current = d; }} />
              ) :
              view === "analysis" ? <Analysis trades={trades} resources={resources} onViewTrade={startEdit} onOpenGroup={openPerfGroup} /> :
              view === "tradeanalysis" ? <TradeAnalysisPage trades={trades} resources={resources} onViewTrade={startEdit} /> :
              view === "assetmatrix" ? <AssetMatrixPage trades={trades} resources={resources} capitalPlan={capitalPlan} /> :
              view === "symbolperf" ? <GroupPerfPage key="symbol" trades={trades} resources={resources} dimension="symbol" onViewTrade={startEdit} /> :
              view === "setupperf" ? <GroupPerfPage key="setup" trades={trades} resources={resources} dimension="setup" onViewTrade={startEdit} /> :
              view === "structureperf" ? <GroupPerfPage key="structure" trades={trades} resources={resources} dimension="structure" onViewTrade={startEdit} /> :
              view === "kinkperf" ? <GroupPerfPage key="kink" trades={trades} resources={resources} dimension="kink" onViewTrade={startEdit} /> :
              view === "weekdayperf" ? <GroupPerfPage key="weekday" trades={trades} resources={resources} dimension="weekday" onViewTrade={startEdit} /> :
              view === "heatmap" ? <HeatmapPage trades={trades} resources={resources} onViewTrade={startEdit} /> :
              view === "weeklyreport" ? <WeeklyReportPage trades={trades} resources={resources} ledger={ledger} journeyLog={journeyLog} setupErrors={setupErrors} skills={skills} onOpenBinder={() => goTo("binder")} /> :
              view === "streaks" ? <StreakPage trades={trades} resources={resources} setupErrors={setupErrors} /> :
              view === "systemquality" ? <SystemQualityPage trades={trades} resources={resources} /> :
              view === "edge" ? <EdgePage trades={trades} resources={resources} onOpenTrade={setViewingTrade} /> :
              view === "entrycost" ? <EntryCostPage trades={trades} resources={resources} /> :
              view === "marketregime" ? <MarketRegimePage trades={trades} resources={resources} onResourcesChange={handleResourcesChange} onOpenTrade={setViewingTrade} /> :
              view === "mistakecost" ? <MistakeCostPage trades={trades} resources={resources} onOpenTrade={setViewingTrade} /> :
              view === "accounts" ? (
                <AccountsSection accounts={resources.accounts} ledger={ledger} trades={trades} timeframes={resources.timeframes}
                  capitalPlan={capitalPlan} onStopAccount={handleStopAccount}
                  onAccountsChange={handleAccountsChange} onMoveTrades={handleMoveTrades} onMoveTradesBy={handleMoveTradesBy} onLedgerChange={persistLedger}
                  fxRates={resources.fxRates} onFxRatesChange={(next) => persistResources({ ...resources, fxRates: next })}
                  onRenumberCodes={() => persistTrades(trades.map((t) => (t && t.code ? { ...t, code: "" } : t)))}
                  onRecodeAccount={(a) => persistTrades(recodeAccount(trades, a, resources.accounts).trades)} />
              ) :
              view === "capitalplan" ? (
                <CapitalPlanPage plan={capitalPlan} onChange={persistCapitalPlan} trades={trades} resources={resources}
                  slReminderSettings={slReminderSettings} onSlReminderSettingsChange={persistSlReminderSettings} />
              ) :
              view === "setuplib" ? <SetupLibrarySection items={setupLibrary} onChange={persistSetupLibrary} /> :
              view === "setuperrors" ? (
                <SetupErrorsPage errors={setupErrors} trades={trades} resources={resources} onChange={persistSetupErrors} onTradesChange={persistTrades} />
              ) :
              view === "journeylog" ? (
                <JourneyLogSection data={journeyLog} onChange={persistJourneyLog} trades={trades} onOpenTrade={setViewingTrade}
                  lessons={lessons} onChangeLessons={persistLessons} />
              ) :
              view === "notes" ? <NotesSection notes={notes} onChange={persistNotes} /> :
              view === "lessons" ? (
                <JourneySection lessons={lessons} resources={resources} trades={trades} onChangeLessons={persistLessons}
                  processImprovements={processImprovements} onChangeProcessImprovements={persistProcessImprovements}
                  problemLogs={problemLogs} onChangeProblemLogs={persistProblemLogs}
                  newsLogs={newsLogs} onChangeNewsLogs={persistNewsLogs}
                  tradingPlans={tradingPlans} onChangeTradingPlans={persistTradingPlans}
                  skills={skills} onChangeSkills={persistSkills} onChangeTrades={persistTrades}
                  avoidPrinciples={principles.avoid || []} onOpenTrade={setViewingTrade} />
              ) :
              view === "health" ? (
                <HealthCheckPage trades={trades} resources={resources} setupErrors={setupErrors} skills={skills}
                  filterPresets={filterPresets} allData={allData} onOpenTrade={setViewingTrade}
                  onUpdateTrades={handleUpdateTrades} onResourcesChange={handleResourcesChange}
                  symbolLists={symbolLists}
                  onChangeSymbolLists={symbolListSavers}
                  onGoToJournal={(f) => { persistUiSettings({ ...uiSettings, journalFilters: f }); setView("journal"); }} />
              ) :
              view === "binder" ? <BinderPage trades={trades} resources={resources} setupErrors={setupErrors} skills={skills} binder={printBinder} onChange={persistPrintBinder} onOpenTrade={setViewingTrade} /> :
              view === "principles" ? <PrinciplesSection principles={principles} onChange={persistPrinciples} /> :
              view === "resources" ? (
                <ResourceManager resources={resources} onChange={handleResourcesChange} />
              ) :
              <SettingsSection trades={trades} resources={resources} ledger={ledger} notes={notes} lessons={lessons} processImprovements={processImprovements} problemLogs={problemLogs} newsLogs={newsLogs} journeyLog={journeyLog} tradingPlans={tradingPlans} capitalPlan={capitalPlanSaved} skills={skills} printBinder={printBinder} journalFilterPresets={filterPresets} principles={principles} setupLibrary={setupLibrary} setupErrors={setupErrors} missedSetups={missedSetups}
                skippedSetups={skippedSetups} setupVariants={setupVariants} reminders={reminders}
                capitalAccounts={capitalAccounts} capitalEntries={capitalEntries} capitalFlows={capitalFlows}
                uiSettings={uiSettings} onUiSettingsChange={persistUiSettings}
                slReminderSettings={slReminderSettings} symbolWatches={symbolWatches} setupCheckLog={setupCheckLog}
                backups={backups} onRestoreBackup={handleRestoreBackup} onBackupNow={handleBackupNow}
                inlineImageCount={inlineImageCount} imageMigration={imageMigration} onMigrateImages={handleMigrateImages}
                onImportAll={handleImportAll} onReset={handleResetAll} />
              }
            </Suspense>
            </PageErrorBoundary>
            )}
          </div>
        </div>
      </div>
      {view !== "form" ? (
        <button type="button" className="fab-new" onClick={startNew} aria-label="Thêm giao dịch" title="Thêm giao dịch"><PlusCircle size={24} /></button>
      ) : null}
      {loadFails.length ? (
        <div className="save-fail-bar" role="alert">
          <AlertTriangle size={16} />
          <span>
            <b>Không tải được {loadFails.length} mục dữ liệu</b> (mạng lỗi lúc mở app). Phần đó đang hiện trống và
            đã khoá lưu để không ghi đè dữ liệu thật trên máy chủ — kiểm tra mạng rồi tải lại trang.
          </span>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Tải lại</button>
        </div>
      ) : pendingSaves.length ? (
        <div className="save-fail-bar" role="alert">
          <AlertTriangle size={16} />
          <span>
            <b>Chưa lưu được lên máy chủ.</b> {pendingSaves.length} thay đổi mới nhất chỉ đang nằm
            trên máy này — đóng tab bây giờ là mất. Kiểm tra mạng rồi bấm thử lại.
          </span>
          <button type="button" className="btn btn-primary" onClick={retrySaves} disabled={retrying}>
            {retrying ? "Đang thử..." : "Thử lưu lại"}
          </button>
        </div>
      ) : null}
      {mt5Toast && !undo ? (
        <div className="undo-toast">
          <span>
            {[
              mt5Toast.added.length ? `Sàn vừa thêm ${mt5Toast.added.length} lệnh: ${mt5Toast.added.map((t) => t.symbol).join(", ")}` : "",
              mt5Toast.closed.length ? `${mt5Toast.closed.length} lệnh đã đóng: ${mt5Toast.closed.map((t) => t.symbol).join(", ")} — đã điền lợi nhuận, giờ thoát` : "",
              (mt5Toast.partial || []).length ? `chốt bớt ${mt5Toast.partial.map((t) => t.symbol).join(", ")}` : "",
              mt5Toast.linked.length ? `gắn ${mt5Toast.linked.length} lệnh đã ghi với lệnh trên sàn` : "",
            ].filter(Boolean).join(" · ")}
          </span>
          {mt5Toast.added.length || mt5Toast.closed.length ? (
            <button type="button" className="undo-btn" onClick={() => {
              const first = trades.find((t) => t.id === (mt5Toast.added[0] || mt5Toast.closed[0]).id);
              setMt5Toast(null);
              if (first) openEditForm(first);
            }}>Điền tiếp</button>
          ) : null}
          <button type="button" className="row-btn" onClick={() => setMt5Toast(null)} aria-label="Đóng"><X size={14} /></button>
        </div>
      ) : null}
      {undo ? (
        <div className="undo-toast">
          <span>{undo.label}</span>
          <button type="button" className="undo-btn" onClick={runUndo}>Hoàn tác</button>
          <button type="button" className="row-btn" onClick={() => setUndo(null)} aria-label="Đóng"><X size={14} /></button>
        </div>
      ) : null}
      {viewingTrade ? (
        <PageErrorBoundary resetKey={viewingTrade.id} onClose={() => setViewingTrade(null)}>
        <Suspense fallback={null}>
          <TradeDetailModal
            trade={trades.find((x) => x.id === viewingTrade.id) || viewingTrade}
            resources={resources}
            journeyLog={journeyLog}
            onOpenLog={() => { setViewingTrade(null); goTo("journeylog"); }}
            setupErrors={setupErrors}
            skills={skills}
            binder={printBinder}
            onClose={() => setViewingTrade(null)}
            onEdit={(t) => { setViewingTrade(null); openEditForm(t); }}
            onDelete={handleDelete}
            onUpdate={(t) => { handleUpdateTrades([t]); setViewingTrade(t); }}
          />
        </Suspense>
        </PageErrorBoundary>
      ) : null}
      {quickOpen ? (
        <QuickJump navGroups={NAV_GROUPS} trades={trades} newTradeKey={NEW_TRADE_KEY} onClose={() => setQuickOpen(false)}
          onGo={quickGo} onOpenTrade={(t) => { setMobileNavOpen(false); setViewingTrade(t); }} onFilterSymbol={quickFilterSymbol}
          onNewTrade={() => newTradeRef.current()} />
      ) : null}
    </div>
    </TradeTypeProvider>
    </LinkIndexProvider>
  );
}

// "#d4a24e" -> "212,162,78" để dùng trong rgba(var(--accent-rgb), .12)
function rgbChannels(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return "212,162,78";
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
}

function AuthScreen() {
  const [mode, setMode] = useState("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    if (!email.trim() || !password) { setError("Nhập đủ email và mật khẩu."); return; }
    setLoading(true); setError(""); setNotice("");
    try {
      if (mode === "signin") {
        const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (err) setError(err.message);
      } else {
        const { data, error: err } = await supabase.auth.signUp({ email: email.trim(), password });
        if (err) setError(err.message);
        else if (!data.session) setNotice("Đã gửi email xác nhận — kiểm tra hộp thư rồi quay lại đăng nhập.");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{
      minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center",
      background: "#0a0b0d", fontFamily: "'IBM Plex Sans',sans-serif", color: "#eae7e0", padding: 20,
    }}>
      <div style={{ width: "100%", maxWidth: 380, background: "#131519", border: "1px solid #252930", borderRadius: 14, padding: 28 }}>
        <h2 style={{ fontFamily: "'Space Grotesk',sans-serif", margin: "0 0 4px", fontSize: 20 }}>Nhật Ký Giao Dịch</h2>
        <p style={{ fontSize: 12.5, color: "#8d9198", margin: "0 0 22px" }}>
          {mode === "signin" ? "Đăng nhập để đồng bộ dữ liệu qua mọi thiết bị." : "Tạo tài khoản mới."}
        </p>
        <label style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 12, fontSize: 12.5 }}>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
            style={{ background: "#191c21", border: "1px solid #252930", borderRadius: 8, padding: "9px 11px", color: "#eae7e0", fontSize: 13.5 }} />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 16, fontSize: 12.5 }}>
          Mật khẩu
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            style={{ background: "#191c21", border: "1px solid #252930", borderRadius: 8, padding: "9px 11px", color: "#eae7e0", fontSize: 13.5 }} />
        </label>
        {error ? <p style={{ color: "#e0615a", fontSize: 12, margin: "0 0 12px" }}>{error}</p> : null}
        {notice ? <p style={{ color: "#4caf7d", fontSize: 12, margin: "0 0 12px" }}>{notice}</p> : null}
        <button type="button" onClick={submit} disabled={loading} style={{
          width: "100%", background: "#d4a24e", border: "none", borderRadius: 8, padding: "10px 0",
          color: "#1a1206", fontWeight: 700, fontSize: 13.5, cursor: "pointer", marginBottom: 12,
        }}>
          {loading ? "Đang xử lý..." : mode === "signin" ? "Đăng nhập" : "Đăng ký"}
        </button>
        <button type="button" onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setError(""); setNotice(""); }}
          style={{ width: "100%", background: "none", border: "none", color: "#8d9198", fontSize: 12.5, cursor: "pointer" }}>
          {mode === "signin" ? "Chưa có tài khoản? Đăng ký" : "Đã có tài khoản? Đăng nhập"}
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setCurrentUserId(data.session?.user?.id || null);
      setAuthLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setCurrentUserId(nextSession?.user?.id || null);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  if (authLoading) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#0a0b0d", color: "#8d9198", fontFamily: "'IBM Plex Sans',sans-serif" }}>
        Đang tải...
      </div>
    );
  }
  if (!session) return <AuthScreen />;

  return <AppShell userEmail={session.user.email} onSignOut={() => supabase.auth.signOut()} />;
}
