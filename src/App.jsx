import { useState, useEffect, useCallback, useMemo, useRef, Suspense, lazy } from "react";
import "./lib/fonts.js";
import { supabase } from "./supabaseClient.js";
import { openNavTab, useBackNav } from "./lib/useBackNav.js";
import { AssetMatrixPage } from "./components/AssetMatrix.jsx";
import { QuickJump } from "./components/QuickJump.jsx";
import { PageErrorBoundary } from "./components/PageErrorBoundary.jsx";
import { UpdateNotice } from "./components/UpdateNotice.jsx";
import { discardActiveDraft, dropSent, undelivered } from "./lib/tradeDraft.js";
import {
  BookOpen, PlusCircle, Database, LayoutDashboard, Star, StickyNote, Settings, Layers,
  Wallet, Hash, Grid3x3, Grid2x2, Target, TrendingUp, AlertTriangle, Ruler, PiggyBank,
  Shapes, GraduationCap, CalendarDays, LineChart as LineChartIcon, Bell, Menu, X, Gauge, ListChecks, Bug, Activity, CalendarRange, Stethoscope, TrendingDown, Scale,
  NotebookPen, Globe2, Search, Shield, Pin, PinOff, ChevronRight, LogOut, Coins, Printer, Megaphone } from "lucide-react";
import "./styles.css";
import { DEFAULT_RESOURCES, DEFAULT_UI_SETTINGS, DEFAULT_PRINCIPLES, THEME_PRESETS, ACCENT_ON_LIGHT, ACCENT_PRESETS, SYMBOL_CATALOG_VERSION } from "./lib/constants.js";
import { migrateNoGo,
  safeGet, readRow, readStamps, writeRow, savingNow, onSaving, QUIET_KEYS, failedLoads, normalizeResources, emptyTrade, emptyReminder, emptySlReminderSettings, accountOpenRisk,
  setCurrentUserId, uid, RESOURCE_TRADE_FIELDS, renameInList, renameChecklistKey, renameInArrayField, renameSetupInErrors,
  shouldSnapshot, makeSnapshot, pruneBackups, BACKUP_INTERVAL_DAYS, normalizeSymbolWatch, watchSymbolsNeedFix, readLocalUi, writeLocalUi, accountColor, emptyFlow, openAccounts, todayStr, isWaitingTrade, waitingTrades, duplicateTrade } from "./lib/helpers.js";
import { ReminderBell } from "./components/ReminderBell.jsx";
import { useNotifyUnread } from "./lib/notifyFeed.js";
import { LinkIndexProvider, SloganBar, useStickyTab, formModalDirty, openFold } from "./components/ui.jsx";
import { TradeTypeProvider } from "./components/TypeTags.jsx";
import { buildLinkIndex } from "./lib/linkIndex.js";
import { shotField } from "./lib/shotSlots.js";
import { entryRiskNote, useHeldSl } from "./lib/openSl.js";
import { countInlineImages, replaceInlineImages, uploadInlineImage } from "./lib/storage.js";
import { normalizeJourneyLog } from "./lib/journeyLog.js";
import { normalizeBinder } from "./lib/binder.js";
import { applyMt5Inbox, healMt5Accounts, MT5_INBOX_KEY, MT5_SEEN_KEY } from "./lib/mt5Inbox.js";
import { attachFxCond, FX_LOG_KEY } from "./lib/fxAuto.js";
import { applyEntryTypes, applyMt5Spreads, attachClicks, attachFills, attachSpreads, SPREAD_LOG_KEY } from "./lib/spreadLog.js";
import { applyDnseInbox, DNSE_INBOX_KEY, DNSE_SEEN_KEY } from "./lib/dnseInbox.js";
import { mergeTrade, mergeTrades, mergeValue, rebaseTrades } from "./lib/tradeSync.js";
import { createKeySync } from "./lib/keySync.js";
import { ensureTradeCodes, recodeAccount } from "./lib/tradeCode.js";
import { defaultCapitalPlan, normalizeCapitalPlan, splitMultiAccountMarkets, syncLadderBases } from "./lib/capital.js";

const Dashboard = lazy(() => import("./components/Dashboard.jsx").then((m) => ({ default: m.Dashboard })));
const OverviewPage = lazy(() => import("./components/Overview.jsx").then((m) => ({ default: m.OverviewPage })));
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
import { PageHelp, PageHelpButton, usePageHelp } from "./components/PageHelp.jsx";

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
      { key: "entrycost", label: "Spread & chi phí", icon: Coins },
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
  // Mở trang từ nút khác (ô Tìm nhanh, thẻ, nút Back) thì mục đang mở có thể nằm khuất dưới đáy menu: kéo nó vào tầm nhìn.
  const boxRef = useRef(null);
  const showActive = () => {
    const box = boxRef.current, el = box && box.querySelector(".nav-active");
    if (!el) return;
    const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
    if (r.top < b.top) box.scrollTop -= b.top - r.top + 8;
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 8;
  };
  // Phông chữ về sau lần vẽ đầu làm mỗi mục cao thêm vài px, mục đang mở lại tụt khỏi đáy. Safari không báo lúc phông tải xong
  // (document.fonts "loadingdone") nên canh chiều cao của mục đang mở và của một mục thường: đổi là kéo lại.
  useEffect(() => {
    showActive();
    if (!boxRef.current || !window.ResizeObserver) return undefined;
    const ro = new ResizeObserver(showActive);
    [".nav-active", ".nav-btn:not(.nav-active)"].forEach((q) => { const el = boxRef.current.querySelector(q); if (el) ro.observe(el); });
    return () => ro.disconnect();
  }, [view]);
  return (
    <div className="nav" ref={boxRef}>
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
// Tên các mục dữ liệu, để dải báo nói đúng phần nào chưa tải được.
const LOAD_NAMES = {
  trades: "Danh sách lệnh", resources: "Tài khoản và danh mục", ledger: "Nạp / rút", notes: "Ghi chú", lessons: "Bài học",
  processImprovements: "Đánh giá quy trình", problemLogs: "Vấn đề kỹ thuật", newsLogs: "Tin tức", principles: "Nguyên tắc",
  setupLibrary: "Thư viện setup", uiSettings: "Cài đặt giao diện", missedSetups: "Setup bị miss", skippedSetups: "Setup bị skip",
  setupVariants: "Setup biến thể", reminders: "Nhắc việc", capitalAccounts: "Tài khoản vốn", capitalEntries: "Đường cong vốn thực tế",
  capitalFlows: "Dòng tiền vốn", slReminderSettings: "Cài đặt nhắc SL", symbolWatches: "Mã đang canh", setupCheckLog: "Kiểm tra setup",
  slMutedTrades: "Lệnh tắt nhắc", timelineDone: "Việc đã xong", setupErrors: "Bộ lỗi", skills: "Kỹ năng", journalFilterPresets: "Bộ lọc đã lưu",
  tradingPlans: "Kế hoạch", capitalPlan: "Phân bổ vốn", journeyLog: "Log hành trình", printBinder: "Bìa còng", backups: "Bản sao lưu",
};
const NEW_TRADE_KEY = IS_MAC ? "⌘E" : "Ctrl+E";
const NEW_TRADE_KEY_ALT = IS_MAC ? "⌘K" : "Ctrl+K";
const QUICK_JUMP_KEY = IS_MAC ? "⌘J" : "Ctrl+J";

// Chờ quá 4 giây thì nói rõ là do mạng, để khỏi tưởng app hỏng.
function LoadingNote() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const id = setTimeout(() => setSlow(true), 4000); return () => clearTimeout(id); }, []);
  return (
    <div className="empty-note load-note">
      <p>Đang tải dữ liệu...</p>
      {slow ? (
        <>
          <p>Mạng đang chậm hoặc chưa vào được máy chủ. App vẫn đang thử lại, dữ liệu của bạn vẫn còn nguyên.</p>
          <button type="button" className="btn btn-ghost" onClick={() => window.location.reload()}>Tải lại trang</button>
        </>
      ) : null}
    </div>
  );
}

// Các mục App giữ, mỗi mục là một khối trên máy chủ (đọc, gửi, gộp với máy khác: lib/keySync.js). empty = khi chưa có gì,
// norm = nắn bản đọc về cho đủ ô, merge = cách gộp riêng.
const arr = (v) => (Array.isArray(v) ? v : []);
const LIST = { empty: [], norm: arr };
const filled = (empty) => ({ empty, norm: (v) => ({ ...empty, ...(v || {}) }) });
const DATA_KEYS = {
  trades: { ...LIST, merge: mergeTrades },
  resources: { empty: DEFAULT_RESOURCES, norm: normalizeResources },
  ledger: LIST, notes: LIST, lessons: LIST, processImprovements: LIST, problemLogs: LIST, newsLogs: LIST,
  principles: filled(DEFAULT_PRINCIPLES), setupLibrary: LIST, uiSettings: filled(DEFAULT_UI_SETTINGS),
  missedSetups: LIST, skippedSetups: LIST, setupVariants: LIST, reminders: LIST,
  capitalAccounts: LIST, capitalEntries: LIST, capitalFlows: LIST, slReminderSettings: filled(emptySlReminderSettings()),
  symbolWatches: { empty: [], norm: (v) => arr(v).map(normalizeSymbolWatch) }, setupCheckLog: LIST, slMutedTrades: LIST,
  timelineDone: { empty: {}, norm: (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {}) },
  setupErrors: LIST, skills: LIST, journalFilterPresets: LIST, tradingPlans: LIST,
  // Bảng phân bổ vốn chưa tải được thì màn hình hiện bảng MẪU: phần sửa trên bảng mẫu không trộn vào bảng thật.
  capitalPlan: { empty: null, norm: normalizeCapitalPlan, merge: (base, ours, theirs) => (!base && theirs ? theirs : mergeValue(base, ours, theirs)) },
  journeyLog: { empty: null, norm: normalizeJourneyLog }, printBinder: { empty: null, norm: normalizeBinder },
};
// Hộp lệnh sàn và mấy sổ đi kèm: chỉ lượt tự kéo lệnh sàn dùng nên tải sau.
const SEEN_KEYS = [MT5_SEEN_KEY, DNSE_SEEN_KEY]; // sổ gói đã xử lý
const BROKER_KEYS = [MT5_INBOX_KEY, MT5_SEEN_KEY, DNSE_INBOX_KEY, DNSE_SEEN_KEY, SPREAD_LOG_KEY, FX_LOG_KEY];
// Những mục nằm trong bản sao lưu.
const BACKUP_KEYS = ["trades", "resources", "ledger", "notes", "lessons", "processImprovements", "problemLogs", "newsLogs", "skills", "journalFilterPresets",
  "tradingPlans", "capitalPlan", "journeyLog", "principles", "setupLibrary", "setupErrors", "missedSetups", "skippedSetups", "setupVariants", "reminders",
  "capitalAccounts", "capitalEntries", "capitalFlows", "slReminderSettings", "symbolWatches", "setupCheckLog", "printBinder"];

function AppShell({ onSignOut, userEmail }) {
  const [loading, setLoading] = useState(true);
  const [trades, setTrades] = useState([]);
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
  const [viewList, setViewList] = useState(null); // id các lệnh của danh sách vừa bấm, để lướt lệnh trước / sau trong hộp chi tiết
  const viewTrade = useCallback((t, list) => {
    setViewingTrade(t);
    setViewList(Array.isArray(list) && list.length > 1 ? list.map((x) => x.id) : null);
  }, []);
  const [editing, setEditing] = useState(null);
  const [saveState, setSaveState] = useState("");
  // Ghi hỏng thì giữ nguyên bản chưa lưu chứ không chỉ nhá một dòng chữ rồi thôi: người dùng
  // vẫn thấy thay đổi trên màn hình nên tưởng xong, đóng tab là mất. Giữ đến khi lưu được.
  const [unsaved, setUnsaved] = useState([]); // mục gửi hỏng, đang chờ gửi lại
  const [retrying, setRetrying] = useState(false);
  // Key không tải được lúc mở app (lỗi mạng) — đang hiện bản trống/mặc định và bị khoá lưu (xem failedLoads ở helpers.js).
  const [loadFails, setLoadFails] = useState([]);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [backups, setBackups] = useState(null); // null = chưa tải (chỉ tải khi vào Cài đặt hoặc sắp chụp bản mới)
  const [undo, setUndo] = useState(null);
  const [lostSaves, setLostSaves] = useState([]); // lần lưu lệnh bị cắt giữa chừng ở phiên trước (đóng tab, tắt app)
  const [mt5Toast, setMt5Toast] = useState(null);
  const [imageMigration, setImageMigration] = useState(null);
  const undoTimerRef = useRef(null);

  const setters = useRef({
    trades: setTrades, resources: setResources, ledger: setLedger, notes: setNotes, lessons: setLessons, processImprovements: setProcessImprovements,
    problemLogs: setProblemLogs, newsLogs: setNewsLogs, principles: setPrinciples, setupLibrary: setSetupLibrary, uiSettings: setUiSettings,
    missedSetups: setMissedSetups, skippedSetups: setSkippedSetups, setupVariants: setSetupVariants, reminders: setReminders,
    capitalAccounts: setCapitalAccounts, capitalEntries: setCapitalEntries, capitalFlows: setCapitalFlows, slReminderSettings: setSlReminderSettings,
    symbolWatches: setSymbolWatches, setupCheckLog: setSetupCheckLog, slMutedTrades: setSlMutedTrades, timelineDone: setTaskDoneMap, setupErrors: setSetupErrors,
    skills: setSkills, journalFilterPresets: setFilterPresets, tradingPlans: setTradingPlans, capitalPlan: setCapitalPlan, journeyLog: setJourneyLog,
    printBinder: setPrintBinder, backups: setBackups,
  }).current;
  const watchSaves = useRef(() => {});
  const sync = useMemo(() => {
    const s = createKeySync({
      read: async (key) => {
        const row = await readRow(key);
        if (row) failedLoads.delete(key); else if (!s.known(key)) failedLoads.add(key);
        return row;
      },
      write: (key, value, stamp, expect) => writeRow(key, value === null ? {} : value, stamp, expect), // cột value không nhận null
      stamps: readStamps,
      show: (key, value) => { if (setters[key]) setters[key](value); },
      sent: (key, value, at) => {
        if (key !== "trades") return;
        undelivered(value, at); // máy chủ đã nhận → dọn các bản "đang gửi"
        SEEN_KEYS.forEach((k) => s.send(k)); // sổ "đã xử lý" lần trước gửi hỏng thì gửi lại liền: lệnh vừa xoá mà sổ chưa ghi là lần mở sau nó hiện lại
      },
      changed: () => watchSaves.current(),
    }, {
      ...DATA_KEYS, backups: LIST, ...Object.fromEntries(BROKER_KEYS.map((k) => [k, LIST])),
      // Mã lệnh (H4-26-001…): lệnh nào chưa có mã, hoặc trùng mã với lệnh máy khác vừa thêm, thì cấp lại trước khi gửi. Chưa đọc
      // được danh sách tài khoản thì khoan: cấp lúc đó là ra mã "TK-26-…" và giữ luôn.
      trades: { ...DATA_KEYS.trades, tidy: (list) => (s.known("resources") ? ensureTradeCodes(list, s.local("resources").accounts) : list) },
    });
    return s;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const flashTimer = useRef(0);
  const saved = useCallback(() => {
    clearTimeout(flashTimer.current);
    setSaveState("Đã lưu");
    flashTimer.current = setTimeout(() => setSaveState(""), 1200);
  }, []);
  // Hiện lên màn hình và gửi. `from` = bản trên màn hình mà `next` được sửa ra từ đó. Trả true khi máy chủ đã nhận.
  const saveKey = useCallback(async (key, next, from) => {
    const ok = await sync.save(key, next, from);
    if (ok) saved();
    return ok;
  }, [sync, saved]);

  const loadBackups = useCallback(async () => {
    await sync.load("backups");
    if (!sync.known("backups")) return null;
    setBackups(sync.local("backups"));
    return sync.local("backups");
  }, [sync]);

  useEffect(() => {
    (async () => {
      const keys = Object.keys(DATA_KEYS);
      const [raws, bk] = await Promise.all([
        Promise.all(keys.map((k) => sync.load(k))),
        readStamps(["backups"]), // 4 bản sao lưu nặng gấp mấy lần dữ liệu thật: lúc mở app chỉ hỏi lần chụp gần nhất, cần mới tải
      ]);
      const raw = Object.fromEntries(keys.map((k, i) => [k, raws[i]]));
      keys.forEach((k) => setters[k](sync.local(k)));
      // Máy chủ không trả dòng nào: tài khoản mới tinh, hoặc vừa mất phiên đăng nhập. Chưa rõ thì đừng tự ghi gì, cũng đừng chụp
      // sao lưu (bản rỗng đẩy mất một bản tốt).
      const any = keys.some((k) => sync.has(k));
      const accounts = sync.local("resources").accounts;
      // Lệnh nào chưa có mã thì cấp luôn và lưu — lần đầu là đánh số cả lệnh cũ.
      const ts = sync.local("trades");
      if (sync.known("resources") && ensureTradeCodes(ts, accounts) !== ts) await saveKey("trades", ts);
      // Danh sách mã vừa cập nhật theo SYMBOL_CATALOG: ghi lại ngay để chỉ cập nhật một lần, và bot /
      // máy khác đọc thẳng cơ sở dữ liệu cũng thấy đúng danh sách mới.
      if (sync.has("resources") && raw.resources && (Number(raw.resources.symbolCatalogV) || 0) < SYMBOL_CATALOG_VERSION) await saveKey("resources", sync.local("resources"));
      // Dữ liệu cũ có mảng "FX × 3 tài khoản": tách thành 3 mảng riêng và ghi lại một lần, để bot
      // Telegram (đọc thẳng cơ sở dữ liệu) cũng thấy đúng 3 mảng.
      const cp = sync.local("capitalPlan");
      const cpSplit = cp ? splitMultiAccountMarkets(cp, accounts) : { changed: false };
      if (cpSplit.changed) await saveKey("capitalPlan", cpSplit.plan);
      // Theo dõi mã: bản ghi cũ là 1 symbol/bản ghi, hoặc symbol đã lỡ dính dấu Telex ("Ạ" thay vì "AJ") — ghi lại dạng nhóm
      // nhiều symbol ngay, vì bot Telegram đọc thẳng từ cơ sở dữ liệu, sửa trong bộ nhớ thôi thì tin nhắc vẫn ra "Ạ".
      if (sync.known("symbolWatches") && arr(raw.symbolWatches).some((w) => !Array.isArray(w.symbols) || watchSymbolsNeedFix(w))) await saveKey("symbolWatches", sync.local("symbolWatches"));
      const ui = sync.local("uiSettings"), rm = sync.local("reminders");
      if (any && sync.known("uiSettings") && sync.known("reminders") && !ui.defaultRemindersSeeded) {
        const hasSimilar = (keyword) => rm.some((r) => (r.title || "").toLowerCase().includes(keyword));
        const candidates = [
          { keyword: "quy trình", title: "Cải thiện quy trình giao dịch tuần này" },
          { keyword: "đường cong vốn", title: "Cập nhật đường cong vốn tuần này" },
        ];
        const seededReminders = candidates
          .filter((c) => !hasSimilar(c.keyword))
          .map((c) => ({ ...emptyReminder(), id: uid(), title: c.title, frequency: "weekly", weekday: 0 }));
        if (seededReminders.length) await saveKey("reminders", [...rm, ...seededReminders]);
        await saveKey("uiSettings", { ...ui, defaultRemindersSeeded: true });
      }
      setLoadFails([...failedLoads]);
      setLoading(false);

      // Tự chụp một bản sao lưu nếu bản gần nhất đã quá 7 ngày. Còn mục tải hỏng thì thôi: chụp lúc đó là một bản thiếu dữ
      // liệu đẩy mất một bản tốt.
      const due = any && !failedLoads.size && bk && !(Date.now() - Date.parse(bk.get("backups") || 0) < BACKUP_INTERVAL_DAYS * 86400000);
      const currentBackups = due ? await loadBackups() : null;
      if (currentBackups && shouldSnapshot(currentBackups, Date.now())) await takeSnapshot(currentBackups);
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Chụp một bản sao lưu. Gửi hỏng thì bỏ luôn bản vừa chụp: để nó xếp hàng thì bấm lại vài lần là mấy bản chụp hỏng đẩy hết các
  // bản cũ còn tốt (chỉ giữ 4 bản).
  const takeSnapshot = async (list) => {
    const snap = makeSnapshot(Object.fromEntries(BACKUP_KEYS.map((k) => [k, sync.local(k)])), Date.now());
    const ok = await saveKey("backups", pruneBackups([snap, ...list]), list);
    if (!ok) sync.drop("backups");
    return ok;
  };

  // Ghi hỏng (mất mạng, hết phiên…) thì bản chưa lưu vẫn nằm trong sync, dải báo hiện cho tới khi gửi được; bấm nút này là thử ngay.
  const retrySaves = async () => {
    setRetrying(true);
    try { await sync.retry(); } finally { setRetrying(false); }
    if (!sync.failed().length) saved();
  };

  const signOut = async () => {
    const left = () => sync.unsent().some((k) => !QUIET_KEYS.has(k));
    if (left()) await Promise.race([sync.retry(), new Promise((done) => setTimeout(done, 5000))]); // thường chỉ là đang gửi dở: chờ nó xong
    if (left() && !window.confirm("Còn thay đổi chưa lưu được lên máy chủ. Đăng xuất bây giờ là mất phần đó. Vẫn đăng xuất?")) return;
    onSignOut();
  };
  // Đóng tab khi còn thay đổi chưa lên máy chủ (lưu hỏng, hoặc đang trên đường gửi) là mất hẳn — trình duyệt hỏi lại một câu.
  useEffect(() => {
    const warn = (e) => {
      if (savingNow() || sync.unsent().some((k) => !QUIET_KEYS.has(k)) || sync.failed().some((k) => !SEEN_KEYS.includes(k))) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [sync]);
  // Mạng yếu, gửi quá 0,4 giây thì hiện "Đang lưu…" để biết là chưa xong. Mục gửi hỏng thì vào dải báo.
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let timer = 0;
    const look = () => {
      const failed = sync.failed();
      setUnsaved((was) => (was.join() === failed.join() ? was : failed));
      if (savingNow() || sync.unsent().some((k) => !QUIET_KEYS.has(k) && !failed.includes(k))) { if (!timer) timer = setTimeout(() => setSaving(true), 400); return; }
      clearTimeout(timer);
      timer = 0;
      setSaving(false);
    };
    watchSaves.current = look;
    const off = onSaving(look);
    look();
    return () => { clearTimeout(timer); watchSaves.current = () => {}; off(); };
  }, [sync]);

  // Bậc vốn tự tăng (Phân bổ vốn): lệnh đóng / nạp thêm / sang tuần mới làm vốn chạm mốc thì đặt lại "Vốn phân chia" của mảng —
  // form vào lệnh, tin MT5 và bot Telegram đều đọc ô đó. Cả ba phần phải là bản mới nhất: tính từ danh sách lệnh rỗng hay cũ là
  // bậc tụt lại, đè lên bậc máy khác vừa đặt.
  const ladderDay = todayStr();
  const fitLadder = useCallback(() => {
    if (!["capitalPlan", "trades", "resources"].every(sync.fresh)) return;
    const plan = sync.local("capitalPlan");
    const next = syncLadderBases(plan, sync.local("trades"), sync.local("resources"), todayStr());
    if (next) saveKey("capitalPlan", next, plan);
  }, [sync, saveKey]);

  // Lệnh mới khớp trên MT5 (EA trên VPS gửi về) thành lệnh trong nhật ký — xem lib/mt5Inbox.js.
  // Đọc lúc mở app, lúc quay lại tab và mỗi phút khi tab đang mở, để vào lệnh trên điện thoại thì
  // nhật ký đang mở trên máy tính cũng thấy ngay.
  const pullRef = useRef({ loading, busy: false });
  pullRef.current.loading = loading;
  const pullMt5 = useCallback(async () => {
    const st = pullRef.current;
    if (st.loading || st.busy || document.hidden) return;
    st.busy = true;
    try {
      // Mạng về rồi thì tự làm lại phần hỏng, khỏi chờ người bấm. Rồi hỏi máy chủ mục nào vừa bị NƠI KHÁC ghi (máy khác, bot) để
      // kéo về, cả mục lúc mở app chưa tải được: màn hình không đứng ở bản cũ.
      await sync.retry();
      const heard = await sync.pull();
      setLoadFails((prev) => (prev.some((k) => !failedLoads.has(k)) ? prev.filter((k) => failedLoads.has(k)) : prev));
      if (!heard) return;
      fitLadder(); // lúc từng phần đang về thì chưa tính, giờ mới đủ
      await Promise.all(BROKER_KEYS.map((k) => sync.load(k))); // lần đầu mới tải, sau đó đã có trong lượt kéo ở trên
      // Từ đây tới lúc ghi không chờ mạng: tính hết mọi phần rồi ghi MỘT lần.
      const trades0 = sync.local("trades"), resources0 = sync.local("resources");
      // Chưa có danh sách lệnh / tài khoản / phân bổ vốn mới nhất thì chưa nhận lệnh sàn: gắn nhầm tài khoản, tính nhầm % rủi ro.
      if (!["trades", "resources", "capitalPlan", "ledger"].every(sync.fresh)) return;
      // Danh sách tài khoản RỖNG trong khi lệnh cũ có ghi tài khoản: lệnh sàn mới sẽ vào nhật ký KHÔNG có tài khoản
      // (13/12: XZNUSD ra mã TK-26-001). Bỏ lượt này, chờ lượt sau.
      if (!arr(resources0.accounts).length && trades0.some((t) => t && String(t.account || "").trim())) return;
      // Sổ "đã xử lý" đọc hỏng, hoặc đang cầm bản cũ, thì bỏ phần đó. Hiểu nhầm là "chưa nhận gói này" thì lệnh đã xoá sống lại.
      const got = (...keys) => keys.every((k) => sync.fresh(k));
      const toast = { added: [], linked: [], closed: [], partial: [] };
      const ctx = { capitalPlan: sync.local("capitalPlan") || capitalPlanDraft, ledger: sync.local("ledger") };
      const seenNext = {};
      // Gói đã thành lệnh trên màn hình mà lệnh chưa lên được máy chủ: chưa ghi vào sổ "đã xử lý" (lỡ đóng tab, lần mở sau vẫn
      // nhận lại được), chỉ nhớ ở đây để khỏi nhận lần nữa. Không nhớ thì lệnh bạn vừa xoá trong lúc mất mạng lại hiện ra.
      const held = st.held || (st.held = {});
      const seenOf = (key) => {
        const now = sync.local(key);
        if (!held[key]) return now;
        const all = [...new Set([...now, ...held[key]])];
        seenNext[key] = [all, now];
        return all;
      };
      let list = trades0;
      const inbox = sync.local(MT5_INBOX_KEY);
      if (got(MT5_INBOX_KEY, MT5_SEEN_KEY) && inbox.length) {
        const seen0 = sync.local(MT5_SEEN_KEY);
        const r = applyMt5Inbox(inbox, seenOf(MT5_SEEN_KEY), list, resources0, ctx);
        if (r) {
          if (r.added.length || r.linked.length || r.closed.length || r.filled.length) list = r.trades;
          seenNext[MT5_SEEN_KEY] = [r.seen, seen0];
          toast.added.push(...r.added.filter((t) => !r.closed.includes(t)));
          toast.linked.push(...r.linked);
          toast.closed.push(...r.closed);
        }
        // Lệnh MT5 chưa có tài khoản: ghi số MT5 của lệnh; đã khai số đó ở trang Tài khoản thì lệnh tự nhận tài khoản
        list = healMt5Accounts(inbox, list, resources0, ctx);
      }
      // Lệnh khớp trên DNSE (function dnse-sync hỏi DNSE Open API) — xem lib/dnseInbox.js
      const dInbox = sync.local(DNSE_INBOX_KEY);
      if (got(DNSE_INBOX_KEY, DNSE_SEEN_KEY) && dInbox.length) {
        const seen0 = sync.local(DNSE_SEEN_KEY);
        const d = applyDnseInbox(dInbox, seenOf(DNSE_SEEN_KEY), list, resources0);
        if (d) {
          list = d.trades;
          seenNext[DNSE_SEEN_KEY] = [d.seen, seen0];
          toast.added.push(...d.added.filter((t) => !d.closed.includes(t)));
          toast.linked.push(...d.linked);
          toast.closed.push(...d.closed);
          toast.partial.push(...d.partial);
        }
      }
      // Số đo spread / SL lúc bấm nút điền lệnh (Exness / ThinkTrader) → gắn vào lệnh vừa khớp — xem lib/spreadLog.js
      // + giá sàn đúng lúc bấm nút xác nhận (dòng "click") → đo trượt giá của sàn
      // + lệnh không qua nút (điện thoại): Spread/SL theo số EA v2.97 gửi kèm gói khớp
      // + kiểu vào lệnh (thị trường / limit / stop): theo MT5 nếu EA có gửi, không thì theo chế độ lúc bấm nút
      const sLog = sync.local(SPREAD_LOG_KEY);
      list = applyEntryTypes(applyMt5Spreads(attachClicks(sLog, attachSpreads(sLog, list))));
      // Xu hướng Base / Quote + ĐCT máy tính đúng phút khớp → điền ô còn trống của lệnh FX — xem lib/fxAuto.js
      list = attachFxCond(sync.known(FX_LOG_KEY) ? sync.local(FX_LOG_KEY) : null, list);
      Object.entries(seenNext).forEach(([k, [next]]) => { held[k] = next; });
      const ok = list !== trades0 ? await saveKey("trades", list, trades0) : !sync.unsent().includes("trades");
      if (ok) await Promise.all(Object.entries(seenNext).map(([k, [next, from]]) => { delete held[k]; return sync.save(k, next, from); }));
      if (toast.added.length || toast.linked.length || toast.closed.length || toast.partial.length) setMt5Toast(toast);
      // Giá khớp thật của lệnh Exness (lịch sử SL của EA) → đo trượt giá so với lúc bấm nút. Đọc mạng từng lệnh nên để sau
      // cùng; trong lúc đó người dùng có thể vừa lưu / thêm / xoá lệnh.
      const before = sync.local("trades");
      const withFill = await attachFills(before, resources0.accounts, (k) => safeGet(k, null));
      const now = sync.local("trades");
      if (withFill !== before) await saveKey("trades", rebaseTrades(before, withFill, now), now);
    } finally {
      st.busy = false;
    }
  }, [sync, saveKey, capitalPlanDraft, fitLadder]);
  useEffect(() => {
    if (loading) return undefined;
    pullMt5();
    const onShow = () => { if (!document.hidden) pullMt5(); };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    window.addEventListener("online", onShow);
    const id = setInterval(onShow, 60000);
    return () => { document.removeEventListener("visibilitychange", onShow); window.removeEventListener("focus", onShow); window.removeEventListener("online", onShow); clearInterval(id); };
  }, [loading, pullMt5]);

  // "Sàn vừa thêm…" tự tắt sau 20 giây đang nhìn (dải trong Nhật ký vẫn nhắc các lệnh đó), khỏi che màn hình điện thoại mãi.
  useEffect(() => {
    if (!mt5Toast) return undefined;
    let left = 20;
    const id = setInterval(() => { if (document.visibilityState === "visible" && --left <= 0) setMt5Toast(null); }, 1000);
    return () => clearInterval(id);
  }, [mt5Toast]);
  // Còn phần chưa tải / chưa gửi được thì thử lại dày hơn, khỏi chờ hết phút.
  const stuck = !loading && (loadFails.length > 0 || unsaved.length > 0);
  const unsavedShown = unsaved.filter((k) => !SEEN_KEYS.includes(k)); // sổ gói đã xử lý là việc ngầm, không báo
  useEffect(() => {
    if (!stuck) return undefined;
    const id = setInterval(pullMt5, 10000);
    return () => clearInterval(id);
  }, [stuck, pullMt5]);
  const tradesReady = !loading && !loadFails.includes("trades");
  useEffect(() => { if (tradesReady) setLostSaves(undelivered(sync.local("trades"))); }, [tradesReady]);
  const settleLost = (keep) => {
    if (keep) {
      const back = undelivered(trades).map((x) => x.trade); // tính lại theo danh sách lúc này: sàn có thể vừa điền thêm
      persistTrades([...trades.map((t) => back.find((x) => x.id === t.id) || t), ...back.filter((t) => !trades.some((x) => x.id === t.id))]);
    } else lostSaves.forEach((x) => dropSent(x.trade.id));
    setLostSaves([]);
  };

  // Mỗi hàm nhớ bản đang hiện lúc nút được vẽ ra: bấm từ một màn hình chưa kịp vẽ lại thì vẫn chỉ đắp đúng phần vừa đổi.
  const persistTrades = useCallback((next) => saveKey("trades", next, trades), [saveKey, trades]);
  const persistResources = useCallback((next) => saveKey("resources", next, resources), [saveKey, resources]);
  const persistLedger = useCallback((next) => saveKey("ledger", next, ledger), [saveKey, ledger]);
  const persistNotes = useCallback((next) => saveKey("notes", next, notes), [saveKey, notes]);
  const persistLessons = useCallback((next) => saveKey("lessons", next, lessons), [saveKey, lessons]);
  const persistProcessImprovements = useCallback((next) => saveKey("processImprovements", next, processImprovements), [saveKey, processImprovements]);
  const persistProblemLogs = useCallback((next) => saveKey("problemLogs", next, problemLogs), [saveKey, problemLogs]);
  const persistNewsLogs = useCallback((next) => saveKey("newsLogs", next, newsLogs), [saveKey, newsLogs]);
  const persistJourneyLog = useCallback((next) => saveKey("journeyLog", next, journeyLog), [saveKey, journeyLog]);
  const persistTradingPlans = useCallback((next) => saveKey("tradingPlans", next, tradingPlans), [saveKey, tradingPlans]);
  const persistCapitalPlan = useCallback((next) => saveKey("capitalPlan", next, capitalPlanSaved), [saveKey, capitalPlanSaved]);
  useEffect(() => { if (!loading) fitLadder(); }, [loading, capitalPlanSaved, trades, resources, ladderDay, fitLadder]);
  const persistSkills = useCallback((next) => saveKey("skills", next, skills), [saveKey, skills]);
  const persistFilterPresets = useCallback((next) => saveKey("journalFilterPresets", next, filterPresets), [saveKey, filterPresets]);
  const persistPrinciples = useCallback((next) => saveKey("principles", next, principles), [saveKey, principles]);
  const persistSetupLibrary = useCallback((next) => saveKey("setupLibrary", next, setupLibrary), [saveKey, setupLibrary]);
  const persistPrintBinder = useCallback((next) => saveKey("printBinder", next, printBinder), [saveKey, printBinder]);
  const persistSetupErrors = useCallback((next) => saveKey("setupErrors", next, setupErrors), [saveKey, setupErrors]);
  // 30/11: bản tách "Đừng vào" (29/11) gộp lại vào bộ lỗi — chuyển dữ liệu cũ một lần sau khi tải xong.
  useEffect(() => {
    if (loading) return;
    const r = migrateNoGo(setupErrors, trades);
    if (!r.changed) return;
    if (r.errors.some((e, i) => e !== setupErrors[i])) persistSetupErrors(r.errors);
    if (r.trades.some((t, i) => t !== trades[i])) persistTrades(r.trades);
  }, [loading, setupErrors, trades, persistSetupErrors, persistTrades]);
  // uiSettings đổi theo từng phím (ô tìm kiếm Nhật ký): hiện ngay, gom lại 0,6 giây mới gửi một lần.
  const uiTimer = useRef(0);
  const flushUiSettings = useCallback(async () => {
    clearTimeout(uiTimer.current);
    if (!sync.unsent().includes("uiSettings")) return;
    await sync.send("uiSettings");
    if (!sync.unsent().includes("uiSettings")) saved();
  }, [sync, saved]);
  const persistUiSettings = useCallback((next) => {
    sync.put("uiSettings", next, uiSettings);
    clearTimeout(uiTimer.current);
    uiTimer.current = setTimeout(flushUiSettings, 600);
  }, [sync, uiSettings, flushUiSettings]);
  useEffect(() => {
    const onHide = () => { if (document.hidden) flushUiSettings(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flushUiSettings);
    return () => { document.removeEventListener("visibilitychange", onHide); window.removeEventListener("pagehide", flushUiSettings); };
  }, [flushUiSettings]);
  const persistMissedSetups = useCallback((next) => saveKey("missedSetups", next, missedSetups), [saveKey, missedSetups]);
  const persistSkippedSetups = useCallback((next) => saveKey("skippedSetups", next, skippedSetups), [saveKey, skippedSetups]);
  const persistSetupVariants = useCallback((next) => saveKey("setupVariants", next, setupVariants), [saveKey, setupVariants]);
  // Công cụ "Mã viết chưa chuẩn" (trang Kiểm tra) đổi mã cả ở các danh sách này, không chỉ ở lệnh.
  const symbolListSavers = useMemo(() => ({ missed: persistMissedSetups, skipped: persistSkippedSetups, variants: persistSetupVariants, lessons: persistLessons }),
    [persistMissedSetups, persistSkippedSetups, persistSetupVariants, persistLessons]);
  const symbolLists = useMemo(() => ({ missed: missedSetups, skipped: skippedSetups, variants: setupVariants, lessons }),
    [missedSetups, skippedSetups, setupVariants, lessons]);
  const persistReminders = useCallback((next) => saveKey("reminders", next, reminders), [saveKey, reminders]);
  const persistCapitalAccounts = useCallback((next) => saveKey("capitalAccounts", next, capitalAccounts), [saveKey, capitalAccounts]);
  const persistCapitalEntries = useCallback((next) => saveKey("capitalEntries", next, capitalEntries), [saveKey, capitalEntries]);
  const persistCapitalFlows = useCallback((next) => saveKey("capitalFlows", next, capitalFlows), [saveKey, capitalFlows]);
  // Mấy mục dưới đây bot Telegram cũng ghi: nút hoãn / xong từng mã, "Kết thúc lệnh", đã kiểm tra setup. Gộp chỉ đắp đúng dòng,
  // đúng ô vừa sửa trên web, nên phần bấm trên điện thoại vẫn còn.
  const persistSlReminderSettings = useCallback((next) => saveKey("slReminderSettings", next, slReminderSettings), [saveKey, slReminderSettings]);
  const persistSymbolWatches = useCallback((next) => saveKey("symbolWatches", next, symbolWatches), [saveKey, symbolWatches]);
  const persistSlMutedTrades = useCallback((next) => saveKey("slMutedTrades", next, slMutedTrades), [saveKey, slMutedTrades]);
  const persistSetupCheckLog = useCallback((next) => saveKey("setupCheckLog", next, setupCheckLog), [saveKey, setupCheckLog]);
  const persistTaskDone = useCallback((next) => saveKey("timelineDone", next, taskDone), [saveKey, taskDone]);

  // Giao dịch (và setup miss/skip) tham chiếu tài khoản bằng TÊN, không phải id.
  // Nên khi đổi tên tài khoản phải đổi luôn tên trong mọi bản ghi cũ, nếu không toàn bộ
  // lịch sử của tài khoản đó bị mồ côi: sai số dư, sai P&L, nhắc dời SL không tìm thấy lệnh mở.
  const handleAccountsChange = useCallback((nextAccounts) => {
    const renames = new Map();
    nextAccounts.forEach((a) => {
      const old = resources.accounts.find((x) => x.id === a.id);
      if (old && old.name && a.name && old.name !== a.name) renames.set(old.name, a.name);
    });

    // Đưa hết lên màn hình và gửi cùng lúc. Chờ mục này xong mới tới mục kia thì tắt app giữa chừng là lệnh còn mang tên cũ.
    const jobs = [persistResources({ ...resources, accounts: nextAccounts })];
    if (!renames.size) return Promise.all(jobs);

    const rename = (name) => (renames.has(name) ? renames.get(name) : name);
    const touchedTrades = trades.filter((t) => renames.has(t.account));
    if (touchedTrades.length) jobs.push(persistTrades(trades.map((t) => (renames.has(t.account) ? { ...t, account: rename(t.account) } : t))));
    if (missedSetups.some((m) => renames.has(m.account))) jobs.push(persistMissedSetups(missedSetups.map((m) => (renames.has(m.account) ? { ...m, account: rename(m.account) } : m))));
    if (skippedSetups.some((s) => renames.has(s.account))) jobs.push(persistSkippedSetups(skippedSetups.map((s) => (renames.has(s.account) ? { ...s, account: rename(s.account) } : s))));

    // Lịch nhắc lưu kèm accountName để hiển thị/dự phòng — đồng bộ luôn cho khớp.
    const syncSchedules = (list) => (list || []).map((sc) => (renames.has(sc.accountName) ? { ...sc, accountName: rename(sc.accountName) } : sc));
    const needsSchedSync = [...(slReminderSettings.schedules || []), ...(slReminderSettings.setupCheckSchedules || [])].some((sc) => renames.has(sc.accountName));
    if (needsSchedSync) {
      jobs.push(persistSlReminderSettings({
        ...slReminderSettings,
        schedules: syncSchedules(slReminderSettings.schedules),
        setupCheckSchedules: syncSchedules(slReminderSettings.setupCheckSchedules),
      }));
    }
    return Promise.all(jobs);
  }, [resources, trades, missedSetups, skippedSetups, slReminderSettings, persistResources, persistTrades, persistMissedSetups, persistSkippedSetups, persistSlReminderSettings]);

  // Tài nguyên (Setup, Tâm lý, Checklist...) cũng được lệnh tham chiếu bằng TÊN.
  // Đổi tên một mục thì phải đổi theo trong mọi lệnh / setup miss / skip / bài học đã ghi.
  const handleResourcesChange = useCallback((nextResources, rename) => {
    const jobs = [persistResources(nextResources)]; // gửi cùng lúc với các bản ghi đổi tên theo, như ở trên
    if (!rename || !rename.resourceKey || rename.renamedFrom === rename.renamedTo) return Promise.all(jobs);

    const map = RESOURCE_TRADE_FIELDS[rename.resourceKey];
    if (!map) return Promise.all(jobs);
    const { renamedFrom: from, renamedTo: to } = rename;

    if (map.checklistKey) {
      const r = renameChecklistKey(trades, from, to);
      if (r.changed) jobs.push(persistTrades(r.items));
    }
    if (map.trade) {
      const r = renameInList(trades, map.trade, from, to);
      if (r.changed) jobs.push(persistTrades(r.items));
    }
    if (map.missed) {
      const r = renameInList(missedSetups, map.missed, from, to);
      if (r.changed) jobs.push(persistMissedSetups(r.items));
    }
    if (map.skipped) {
      const r = renameInList(skippedSetups, map.skipped, from, to);
      if (r.changed) jobs.push(persistSkippedSetups(r.items));
    }
    if (map.variant) {
      const r = renameInList(setupVariants, map.variant, from, to);
      if (r.changed) jobs.push(persistSetupVariants(r.items));
    }
    if (map.lessonArray) {
      const r = renameInArrayField(lessons, map.lessonArray, from, to);
      if (r.changed) jobs.push(persistLessons(r.items));
    }
    // Loại vấn đề nằm trong từng vấn đề của lệnh (t.issues[].type).
    if (map.tradeIssues && trades.some((t) => (t.issues || []).some((x) => x && x.type === from))) {
      jobs.push(persistTrades(trades.map((t) => ((t.issues || []).some((x) => x && x.type === from)
        ? { ...t, issues: t.issues.map((x) => (x && x.type === from ? { ...x, type: to } : x)) } : t))));
    }
    // Bộ lỗi gắn vào setup bằng TÊN, nên đổi tên setup mà quên chỗ này là cả bộ lỗi
    // treo lại ở tên cũ, còn lệnh mang tên mới thì không thấy lỗi nào để tick.
    if (rename.resourceKey === "setups") {
      const r = renameSetupInErrors(setupErrors, from, to);
      if (r.changed) jobs.push(persistSetupErrors(r.items));
      const rs = renameInArrayField(skills, ["setups"], from, to);
      if (rs.changed) jobs.push(persistSkills(rs.items));
    }
    return Promise.all(jobs);
  }, [trades, missedSetups, skippedSetups, setupVariants, lessons, setupErrors, skills, persistResources, persistTrades, persistMissedSetups, persistSkippedSetups, persistSetupVariants, persistLessons, persistSetupErrors, persistSkills]);

  // Chuyển toàn bộ lệnh của một tài khoản sang tài khoản khác (hoặc bỏ trống) trước khi xóa tài khoản đó.
  const handleMoveTrades = useCallback(async (fromName, toName) => {
    const r = renameInList(trades, ["account"], fromName, toName);
    if (r.changed) await persistTrades(r.items);
  }, [trades, persistTrades]);
  // Ngừng tài khoản: đánh dấu ngừng (lệnh cũ giữ nguyên), chuyển số dư còn lại bằng một dòng "Chuyển
  // vốn", tắt lịch nhắc của nó để bot thôi gửi, và bỏ mảng vốn chỉ gắn riêng nó.
  const handleStopAccount = useCallback(({ accountId, transferTo, amount, offSchedules, dropMarkets }) => {
    const today = todayStr();
    const jobs = [handleAccountsChange(resources.accounts.map((a) => (a.id === accountId ? { ...a, closed: true, closedAt: today } : a)))];
    if (transferTo && amount > 0) {
      jobs.push(persistLedger([...ledger, { ...emptyFlow(today), type: "transfer", accountId, toAccountId: transferTo, amount: String(amount), note: "Ngừng tài khoản — chuyển số dư còn lại" }]));
    }
    if (offSchedules) {
      const off = (list) => (list || []).map((sc) => (sc && sc.accountId === accountId ? { ...sc, enabled: false } : sc));
      jobs.push(persistSlReminderSettings({ ...slReminderSettings, schedules: off(slReminderSettings.schedules), setupCheckSchedules: off(slReminderSettings.setupCheckSchedules) }));
    }
    if (dropMarkets && capitalPlan) {
      const drop = new Set(capitalPlan.markets.filter((m) => (m.accountIds || []).length && m.accountIds.every((id) => id === accountId)).map((m) => m.id));
      if (drop.size) {
        const picks = {};
        Object.entries(capitalPlan.picks || {}).forEach(([k, v]) => {
          const rest = Object.fromEntries(Object.entries(v || {}).filter(([id]) => !drop.has(id)));
          if (Object.keys(rest).length) picks[k] = rest;
        });
        jobs.push(persistCapitalPlan({ ...capitalPlan, markets: capitalPlan.markets.filter((m) => !drop.has(m.id)), picks }));
      }
    }
    return Promise.all(jobs);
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

  // Ghi lần lượt: `queue` = id các lệnh còn phải mở, null = đang mở lẻ một lệnh. Mỗi lệnh chỉ qua một lần, kể cả khi lưu
  // xong vẫn còn thiếu (VD chưa có ảnh thoát) — không thì cứ quay vòng ở một lệnh.
  const [queue, setQueue] = useState(null);
  const closingRef = useRef(false); // đã lưu / hủy, đang chờ lùi về trang cũ
  const waitingIds = (list, id) => waitingTrades(list).filter((x) => x.id !== id).map((x) => x.id);
  const startQueue = (ids) => {
    const list = ids.filter((id) => trades.some((x) => x.id === id));
    if (!list.length) return;
    setQueue(list.slice(1));
    setEditing(trades.find((x) => x.id === list[0]));
    setView("form");
  };
  // Lưu / hủy xong thì về đúng trang và đúng chỗ đang xem trước lúc mở form, dòng vừa sửa sáng lên một nhịp.
  const closeForm = (id, only) => {
    closingRef.current = true;
    setQueue(null);
    leaveForm("journal", { only, after: () => { closingRef.current = false; setEditing(null); if (id) flashTradeRow(id); } });
  };
  const handleSaveTrade = (t, goNext) => {
    if (closingRef.current) return;
    const cur = trades.find((x) => x.id === t.id);
    // Form giữ bản chụp lúc MỞ. Trong lúc form mở, máy có thể vừa điền thêm vào chính lệnh này (MT5 báo đóng, spread, giá
    // khớp, máy khác sửa) — thay nguyên lệnh bằng bản form là mất phần đó. Chỉ đắp những ô form ĐÃ SỬA lên bản mới nhất.
    const base = editing && editing.id === t.id ? editing : null;
    const saved = cur && base && cur !== base ? mergeTrade(base, t, cur) : t;
    const next = cur ? trades.map((x) => (x.id === t.id ? saved : x)) : [...trades, t];
    persistTrades(next);
    const rest = goNext ? (queue || waitingIds(next, t.id)).filter((id) => next.some((x) => x.id === id)) : [];
    if (rest.length) { setQueue(rest.slice(1)); setEditing(next.find((x) => x.id === rest[0])); return; }
    closeForm(t.id, !cur); // lệnh mới thì luôn về Nhật ký để thấy nó nằm trong danh sách
  };
  // Xóa lệnh là hành động không hoàn tác được và dữ liệu này không thể dựng lại từ đâu khác,
  // nên giữ bản vừa xóa 10 giây kèm nút "Hoàn tác".
  const offerUndo = (removed, label, added = [], { shot, errs } = {}) => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndo({ trades: removed, label, added, shot, errs });
    undoTimerRef.current = setTimeout(() => setUndo(null), 10000);
  };
  const runUndo = () => {
    if (!undo) return;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    if (undo.shot) {
      // Chỉ gỡ khi ô vẫn là đúng ảnh vừa gắn: trong 10 giây đó bạn có thể đã đổi sang ảnh khác.
      const { id, field, value } = undo.shot;
      handleUpdateTrades(trades.filter((t) => t.id === id && t[field] === value).map((t) => ({ ...t, [field]: "" })));
    } else if (undo.errs) {
      // Trả lỗi setup về đúng chỗ cũ và tick lại ở những lệnh từng có nó; ô nào bạn vừa tick thêm trong lúc đó thì giữ.
      const list = [...setupErrors];
      undo.errs.errors.forEach(({ e, at }) => { if (!list.some((x) => x.id === e.id)) list.splice(Math.min(at, list.length), 0, e); });
      persistSetupErrors(list);
      const gone = new Set(undo.errs.errors.map(({ e }) => e.id));
      const back = (was, now = []) => [...was.filter((id) => gone.has(id) || now.includes(id)), ...now.filter((id) => !was.includes(id))];
      const old = new Map(undo.errs.ticks.map((x) => [x.id, x]));
      const fixed = trades.filter((t) => old.has(t.id)).map((t) => ({ ...t, setupErrors: back(old.get(t.id).setupErrors, t.setupErrors), noGoHits: back(old.get(t.id).noGoHits, t.noGoHits) }));
      if (fixed.length) handleUpdateTrades(fixed);
    } else {
      const existing = new Set(trades.map((t) => t.id));
      const drop = new Set(undo.added);
      persistTrades([...trades.filter((t) => !drop.has(t.id)), ...undo.trades.filter((t) => !existing.has(t.id))]);
    }
    setUndo(null);
  };

  const handleDelete = (id) => {
    const removed = trades.filter((t) => t.id === id);
    dropSent(id);
    persistTrades(trades.filter((t) => t.id !== id));
    if (removed.length) offerUndo(removed, `Đã xóa lệnh ${removed[0].symbol || ""}`.trim());
  };
  const handleBulkDelete = (ids) => {
    const idSet = new Set(ids);
    const removed = trades.filter((t) => idSet.has(t.id));
    ids.forEach(dropSent);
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
    const copies = trades.filter((t) => idSet.has(t.id)).map(duplicateTrade);
    if (!copies.length) return;
    persistTrades([...trades, ...copies]);
    offerUndo([], `Đã nhân bản ${copies.length === 1 ? `lệnh ${copies[0].symbol}` : `${copies.length} lệnh`}: chỉ chép phần vào lệnh, chưa có kết quả`, copies.map((t) => t.id));
  };
  const startNew = () => {
    const t = emptyTrade();
    if (activeAccount) t.account = activeAccount;
    setQueue(null);
    setEditing(t);
    setView("form");
  };
  // Mở form bằng bản MỚI NHẤT trong danh sách (hộp chi tiết có thể đang cầm bản cũ hơn).
  const openEditForm = (t) => {
    setQueue(null);
    setEditing((t && trades.find((x) => x.id === t.id)) || t);
    setView("form");
  };
  const startEdit = viewTrade;

  const viewAt = viewList && viewingTrade ? viewList.indexOf(viewingTrade.id) : -1;
  const viewNav = viewAt < 0 ? null : {
    at: viewAt, total: viewList.length,
    go: (d) => { // lệnh vừa bị xoá thì bỏ qua, sang lệnh kế nữa
      for (let i = viewAt + d; i >= 0 && i < viewList.length; i += d) {
        const next = trades.find((t) => t.id === viewList[i]);
        if (next) { setViewingTrade(next); return; }
      }
    },
  };

  // Nút Back / Forward của chuột, trình duyệt, vuốt trên điện thoại.
  const { formDirtyRef, leaveForm } = useBackNav({ view, setView, viewingTrade, setViewingTrade, editing, trades, onNavigate: () => setMobileNavOpen(false), isModalDirty: formModalDirty });

  // Phím tắt thêm giao dịch: ⌘E (tay trái, cạnh ⌘) hoặc ⌘K ở mọi nơi, hoặc phím N khi không gõ trong ô nào.
  // Không dùng ⌘N / ⌘T / ⌘W / ⌘Q: trình duyệt giữ để mở / đóng cửa sổ, tab — trang web không chặn được.
  // ⌘E của Chrome / Safari chỉ là "tìm theo chữ đang chọn", chặn được. So theo e.code để bộ gõ tiếng
  // Việt hay bàn phím khác kiểu không làm lệch phím.
  // Hộp thêm bài học / setup… đang gõ dở: mọi đường rời đi (phím N, ⌘E, ô Tìm nhanh) đều hỏi như nút Back.
  const okToLeaveModal = () => !formModalDirty() || window.confirm("Đang gõ dở trong hộp chưa lưu. Rời đi và bỏ phần đang gõ?");
  const newTradeRef = useRef(null);
  newTradeRef.current = () => {
    if (view === "form" && formDirtyRef.current) {
      if (!window.confirm("Lệnh đang sửa chưa lưu. Bỏ các thay đổi và mở lệnh mới?")) return;
      discardActiveDraft();
    }
    if (!okToLeaveModal()) return;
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
  // Con trỏ còn nằm trong ô số mà lăn chuột thì trình duyệt đổi luôn con số (0,6 → 0,55) thay vì cuộn trang. Rời ô là hết.
  useEffect(() => {
    const onWheel = (e) => { const el = document.activeElement; if (el && el.type === "number" && el === e.target) el.blur(); };
    document.addEventListener("wheel", onWheel, { capture: true, passive: true });
    return () => document.removeEventListener("wheel", onWheel, { capture: true });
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
    if (!okToLeaveModal()) return;
    setViewingTrade(null);
    if (tab) openNavTab(tab[0], tab[1]);
    goTo(key);
  };
  const quickFilterSymbol = (sym) => {
    if (!okToLeaveModal()) return;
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
  // Gắn ảnh từ hộp "Ảnh này của lệnh nào?" (ShotPaste.jsx). Đắp đúng một ô lên bản MỚI NHẤT của lệnh: lúc hộp đang mở, máy có
  // thể vừa điền giờ thoát, spread vào chính lệnh này. Ô đã có ảnh thì trả false, không đè.
  const handleAttachShot = (id, slot, shot) => {
    const cur = trades.find((t) => t.id === id);
    const field = shotField(cur, slot, shot);
    if (!field) return false;
    const value = shot.link || shot.image;
    handleUpdateTrades([{ ...cur, [field]: value }]);
    offerUndo([], `Đã gắn ${slot === "entry" ? "ảnh lúc vào" : "ảnh lúc thoát"} cho ${[cur.symbol, cur.code].filter(Boolean).join(" · ") || "lệnh"}`, [], { shot: { id, field, value } });
    return true;
  };

  // Vừa thay danh sách lệnh bằng một bản cũ. Lệnh sàn đang có mà bản cũ chưa có (khớp sau ngày chụp) hoặc chưa gắn số lệnh sàn,
  // hoặc nay đã đóng mà bản cũ ghi còn mở: gỡ khỏi sổ "đã xử lý" để lượt kéo sau nhận lại. Lệnh bạn đã tự xoá thì không đụng tới.
  const receiveAgain = async (list) => {
    // So cả theo số lệnh của sàn: cùng một lệnh nhận lại sau lần khôi phục trước thì mang mã khác.
    const old = new Map();
    arr(list).forEach((t) => [t.id, t.ticket && `mt5 ${t.ticket}`, t.dnsePos && `dnse ${t.dnsePos}`].forEach((k) => { if (k) old.set(k, t); }));
    const was = (t) => old.get(t.id) || old.get(`mt5 ${t.ticket}`) || old.get(`dnse ${t.dnsePos}`);
    const redo = trades.filter((t) => !was(t) || ["exitDate", "ticket", "dnsePos"].some((k) => t[k] && !was(t)[k]));
    const tickets = new Set(redo.map((t) => String(t.ticket || "")).filter(Boolean));
    await Promise.all([MT5_INBOX_KEY, ...SEEN_KEYS].map((k) => sync.load(k)));
    const again = new Set([
      ...(sync.local(MT5_INBOX_KEY)).filter((x) => x && tickets.has(String(x.ticket || ""))).map((x) => x.id),
      ...redo.map((t) => t.dnsePos).filter(Boolean),
    ]);
    // Danh sách lệnh lên máy chủ xong mới đụng tới sổ: máy khác đang mở app mà thấy sổ mới trong khi còn giữ danh sách cũ (lệnh
    // vẫn nằm đó) thì ghi "đã xử lý" trở lại, và lệnh không về nữa.
    await sync.send("trades");
    await Promise.all(SEEN_KEYS.filter((k) => sync.known(k) && sync.local(k).some((x) => again.has(x)))
      .map((k) => sync.save(k, sync.local(k).filter((x) => !again.has(x)))));
  };
  const handleImportAll = async (data) => {
    if (data.trades) persistTrades(data.trades); // khôi phục = đúng như bản sao lưu: lệnh đang có mà bản đó không có là bị bỏ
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
    if (data.symbolWatches) persistSymbolWatches(data.symbolWatches);
    if (data.setupCheckLog) persistSetupCheckLog(data.setupCheckLog);
    if (data.setupErrors) persistSetupErrors(data.setupErrors);
    if (data.skills) persistSkills(data.skills);
    if (data.printBinder) persistPrintBinder(normalizeBinder(data.printBinder));
    if (data.journalFilterPresets) persistFilterPresets(data.journalFilterPresets);
    if (data.trades) await receiveAgain(data.trades);
  };
  // Ảnh cũ vẫn nằm dạng base64 trong dữ liệu. Đẩy hết lên Storage rồi thay bằng đường dẫn,
  // nếu không thì phần phình cũ còn nguyên, chỉ là không phình thêm.
  const imageSources = [
    ["trades", trades],
    ["lessons", lessons],
    ["setupLibrary", setupLibrary],
    ["problemLogs", problemLogs],
    ["newsLogs", newsLogs],
    ["tradingPlans", tradingPlans],
    ["skills", skills],
    ["missedSetups", missedSetups],
    ["skippedSetups", skippedSetups],
    ["setupVariants", setupVariants],
  ];
  const inlineImageCount = imageSources.reduce((n, [, list]) => n + countInlineImages(list), 0);

  const handleMigrateImages = async () => {
    setImageMigration({ running: true, done: 0, failed: 0, message: "Đang chuyển ảnh..." });
    let done = 0;
    let failed = 0;
    let lastError = "";
    const urls = new Map(); // ảnh đã lên kho → đường dẫn
    const upload = async (dataUrl) => {
      if (urls.has(dataUrl)) return urls.get(dataUrl);
      const res = await uploadInlineImage(dataUrl);
      if (res.url) { done += 1; urls.set(dataUrl, res.url); return res.url; }
      failed += 1;
      lastError = res.error || "";
      return dataUrl; // giữ ảnh cũ, thà phình còn hơn mất
    };
    for (const [key, list] of imageSources) {
      if (!countInlineImages(list)) continue;
      await replaceInlineImages(list, upload);
      // Đẩy ảnh mất cả phút, trong lúc đó bạn có thể đã sửa tiếp: thay đường dẫn vào bản ĐANG CÓ, không phải bản lúc bấm nút.
      const now = sync.local(key);
      const next = await replaceInlineImages(now, async (d) => urls.get(d) || d);
      await saveKey(key, next, now);
    }
    setImageMigration({
      running: false, done, failed,
      message: failed
        ? `Đã chuyển ${done} ảnh, ${failed} ảnh lỗi. ${lastError}`
        : done ? `Đã chuyển ${done} ảnh lên kho ảnh.` : "Không có ảnh nào cần chuyển.",
    });
  };

  // Trả "" khi xong, hoặc lý do không làm được. Nhập / khôi phục / xoá đều chụp bản đang có trước để còn đường lùi.
  const handleBackupNow = async () => {
    if (loadFails.some((k) => failedLoads.has(k))) return "Chưa tải đủ dữ liệu (mạng lỗi lúc mở app) nên chưa chụp được bản đầy đủ. Đợi mạng ổn rồi thử lại.";
    const list = backups || await loadBackups();
    if (!list) return "Chưa đọc được các bản sao lưu cũ (mạng lỗi). Thử lại sau ít phút.";
    if (!(await takeSnapshot(list))) return "Chưa lưu được bản sao lưu lên máy chủ. Kiểm tra mạng rồi thử lại.";
    return "";
  };
  const handleRestoreBackup = async (id) => {
    const snap = (backups || []).find((b) => b.id === id);
    if (!snap || !snap.data) return "Không đọc được bản sao lưu này.";
    const failed = await handleBackupNow();
    if (failed) return failed;
    await handleImportAll(snap.data);
    return "";
  };

  const handleResetAll = async () => {
    const failed = await handleBackupNow();
    if (failed) { window.alert(failed); return; }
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
    persistCapitalPlan(null); // "chưa từng lưu", không ghi bảng mẫu
    persistSkills([]);
    persistFilterPresets([]);
    persistPrinciples(DEFAULT_PRINCIPLES);
    persistSetupLibrary([]);
    persistSetupErrors([]);
    persistPrintBinder(normalizeBinder(null));
    persistMissedSetups([]);
    persistSkippedSetups([]);
    persistSetupVariants([]);
    persistSetupCheckLog([]);
    persistSlMutedTrades([]);
    persistReminders([]);
    persistCapitalAccounts([]);
    persistCapitalEntries([]);
    persistCapitalFlows([]);
    setView("dashboard");
  };

  // Danh sách lệnh trang khác gửi sang Nhật ký để xem: { ids, short }. Không lưu, không đụng bộ lọc đã lưu. Sửa một lệnh trong
  // danh sách rồi quay về thì vẫn còn; sang trang khác hay mở một lệnh ngoài danh sách là bỏ, kẻo lệnh vừa ghi bị giấu mất.
  const [journalPick, setJournalPick] = useState(null);
  useEffect(() => {
    if (view !== "journal" && !(view === "form" && journalPick && editing && journalPick.ids.includes(editing.id))) setJournalPick(null);
  }, [view, editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const goTo = (key) => { setView(key); setMobileNavOpen(false); setJournalPick(null); };
  // Mở thẳng một nhóm ở trang Hiệu suất: dim = "symbol" | "setup" | "structure" | "weekday".
  // scope = [tài khoản, khoảng thời gian, từ, đến, nhóm tài sản] đang lọc ở trang gọi, để nhóm mở ra đúng những lệnh đang xem.
  const openPerfGroup = (dim, key, viewId, scope) => {
    if (viewId || dim === "symbol") openNavTab(`perfView-${dim}`, viewId || "symbol");
    openNavTab(`perfPick-${dim}`, key);
    openNavTab(`perfScope-${dim}`, scope ? JSON.stringify(scope) : "");
    goTo(`${dim}perf`);
  };

  // Tổng quan có hai bản: bản cũ vẫn là mặc định cho tới khi người dùng chọn hẳn bản mới.
  const [newDash, setNewDash] = useState(() => readLocalUi("dashNew", "0") === "1");
  const pickDash = (v) => { setNewDash(v); writeLocalUi("dashNew", v ? "1" : "0"); };
  const goFromOverview = (to, arg) => {
    if (to === "journal") { openNavTab("journalTab", "list"); goTo("journal"); return; }
    if (to === "issues" || to === "plans" || to === "lessons") { writeLocalUi("journeyTab", to === "issues" ? "problems" : to === "plans" ? "plan" : "lessons"); goTo("lessons"); return; }
    if (to === "report") { writeLocalUi("reportMode", arg); goTo("weeklyreport"); return; }
    goTo(to);
  };

  const [helpOpen, setHelpOpen] = usePageHelp(view);
  const shortAccountName = (n) => n.replace(/^Trading\s*-\s*/i, "").replace(/\s*Stock\b/i, "");
  // Rủi ro đang mở tính theo SL EA đang giữ (lib/openSl.js), dùng chung cho nhãn ở đây, trang Tài khoản và form lệnh.
  const slLeft = useHeldSl(trades, resources.accounts, !loading);
  const openRiskBadges = resources.accounts
    .map((a) => ({ account: a, risk: accountOpenRisk(a, ledger, trades, undefined, slLeft) }))
    .filter((x) => x.risk.count > 0);

  const palette = THEME_PRESETS[uiSettings.mode] || THEME_PRESETS.dark;
  const onLight = palette === THEME_PRESETS.light;
  const accents = onLight ? ACCENT_ON_LIGHT : ACCENT_PRESETS;
  const accentHex = accents[uiSettings.accent] || accents.gold;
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
  // Quét ảnh thừa phải có ĐỦ mọi thứ còn trỏ tới ảnh: các bản sao lưu (bình thường không tải sẵn) và chữ viết dở trên máy này.
  // Thiếu một phần là ảnh đang dùng bị coi là thừa rồi bị xoá hẳn → trả null để màn hình báo chưa quét được.
  const imageScanData = async () => {
    const bk = backups || await loadBackups();
    if (!bk || failedLoads.size) return null;
    const drafts = Object.keys(localStorage).filter((k) => /^tj-(trade|form)-/.test(k)).map((k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } });
    return { ...allData, backups: bk, drafts };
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
    "--pending": palette.pending, "--pending-rgb": rgbChannels(palette.pending),
    "--on-accent": onLight ? "#ffffff" : "#1a1206", "--warn": onLight ? "#8a5a00" : "#e0a84a",
    // Nền sáng: màu bạn tự chọn cho tài khoản, nhóm… thường quá nhạt để đọc chữ, pha thêm màu chữ cho đậm.
    "--tone-mix": onLight ? "45%" : "100%", "--date-icon": onLight ? "none" : "invert(1) brightness(1.6)",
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
            <button type="button" className="quickadd-btn" title="Thêm tài khoản" onClick={() => { openFold("account"); goTo("accounts"); }}><PlusCircle size={16} /></button>
          </div>
          <SideNav view={view} goTo={goTo} />
          {/* Điện thoại: Đăng xuất + email chuyển vào cuối menu cho thanh trên gọn lại. */}
          <div className="sidebar-foot">
            <span className="field-hint">{userEmail}</span>
            <button type="button" className="btn btn-ghost btn-xs" onClick={signOut}><LogOut size={13} /> Đăng xuất</button>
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
                  title={`${account.name}: ${risk.count} lệnh đang mở, cùng chạm SL bây giờ thì mất ${risk.pct.toFixed(2)}%${entryRiskNote(risk) ? ` (${entryRiskNote(risk, true)})` : ""}.${
                    risk.unmeasured ? ` ${risk.unmeasured}/${risk.count} lệnh chưa ghi rủi ro nên không nằm trong số này, con số thật cao hơn.` : ""}`}>
                  <i className="acct-dot" style={{ background: accountColor(account.name, resources.accounts) }} /> {shortAccountName(account.name)} <b>{risk.pct.toFixed(2)}%</b> <small>({risk.count})</small>
                  {/* Không đo được thì phải nói ra ngay trên badge: "0.00% · 4 lệnh" đọc thành
                      "đang mở mà không rủi ro gì", trong khi tiền vẫn đang nằm ngoài thị trường. */}
                  {risk.unmeasured ? <b style={{ marginLeft: 2 }}>+{risk.unmeasured} chưa đo</b> : null}
                </span>
              ))}
            </div>
            <span className={`save-indicator mono${saving ? " is-saving" : ""}`} style={{ opacity: saving || saveState ? 1 : 0 }}>{saving ? "Đang lưu…" : saveState}</span>
            <PageHelpButton view={view} open={helpOpen} onToggle={setHelpOpen} />
            <ReminderBell reminders={reminders} unread={notifyUnread} onOpen={() => { if (notifyUnread) openNavTab("remindersTab", "inbox"); goTo("reminders"); }} />
            <button type="button" className="btn btn-primary topbar-new" onClick={startNew} title={`Thêm giao dịch (${NEW_TRADE_KEY}, ${NEW_TRADE_KEY_ALT} hoặc phím N)`}>
              <PlusCircle size={15} /> Thêm giao dịch <kbd className="kbd-hint">{NEW_TRADE_KEY}</kbd>
            </button>
          </div>
          <div className={`body ${view !== "form" ? "body-fab" : ""}`}>
            {loading ? null : <PageHelp view={view} open={helpOpen} onToggle={setHelpOpen} />}
            {loading ? <LoadingNote /> : (
            <PageErrorBoundary resetKey={view}>
            <Suspense fallback={<LazyFallback />}>
              {view === "dashboard" && !newDash ? <Dashboard trades={trades} resources={resources} ledger={ledger} problemLogs={problemLogs} account={activeAccount} onAccountChange={setActiveAccount} onViewTrade={startEdit} lessons={lessons} onGoToLessons={() => { writeLocalUi("journeyTab", "lessons"); goTo("lessons"); }}
                tradingPlans={tradingPlans} onGoToPlans={() => { writeLocalUi("journeyTab", "plan"); goTo("lessons"); }}
                capitalPlan={capitalPlanSaved} onGoToCapital={() => goTo("capitalplan")} onTryNew={() => pickDash(true)}
                onGoToIssues={() => { writeLocalUi("journeyTab", "problems"); goTo("lessons"); }} /> :
              view === "dashboard" ? <OverviewPage onOld={() => pickDash(false)} trades={trades} resources={resources} ledger={ledger} account={activeAccount} onAccountChange={setActiveAccount} onViewTrade={startEdit}
                lessons={lessons} problemLogs={problemLogs} tradingPlans={tradingPlans} capitalPlan={capitalPlanSaved} onGo={goFromOverview} onOpenGroup={openPerfGroup} /> :
              view === "journal" ? <JournalSection pick={journalPick} onPickClear={() => setJournalPick(null)} onWriteQueue={() => startQueue(waitingIds(trades, ""))} trades={trades} resources={resources} setupErrors={setupErrors} skills={skills} ledger={ledger} filterPresets={filterPresets} onFilterPresetsChange={persistFilterPresets} onEdit={startEdit} onEditForm={openEditForm} onCreate={openEditForm} onUpdate={handleUpdateTrades} onDelete={handleDelete} onBulkDelete={handleBulkDelete} onDuplicate={handleDuplicateTrades} onAddTrades={handleAddTrades} onAttachShot={handleAttachShot} uiSettings={uiSettings} onUiSettingsChange={persistUiSettings} /> :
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
                <TradeForm key={editing ? editing.id : "new"} initial={editing} resources={resources} capitalPlan={capitalPlan} setupErrors={setupErrors} skills={skills} trades={trades} ledger={ledger} slLeft={slLeft} onSave={handleSaveTrade} inQueue={!!queue}
                  waitingLeft={queue ? queue.length : editing && isWaitingTrade(editing) ? waitingIds(trades, editing.id).length : 0}
                  onCancel={() => { if (!closingRef.current) closeForm(editing && trades.some((x) => x.id === editing.id) ? editing.id : ""); }} onDirtyChange={(d) => { formDirtyRef.current = d; }} />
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
              view === "weeklyreport" ? <WeeklyReportPage trades={trades} resources={resources} ledger={ledger} journeyLog={journeyLog} setupErrors={setupErrors} skills={skills} onOpenBinder={() => goTo("binder")} onOpenTrade={viewTrade} /> :
              view === "streaks" ? <StreakPage trades={trades} resources={resources} setupErrors={setupErrors} onViewTrade={startEdit} /> :
              view === "systemquality" ? <SystemQualityPage trades={trades} resources={resources} /> :
              view === "edge" ? <EdgePage trades={trades} resources={resources} onOpenTrade={viewTrade} uiSettings={uiSettings} onUiSettingsChange={persistUiSettings} /> :
              view === "entrycost" ? <EntryCostPage trades={trades} resources={resources} onViewTrade={startEdit} /> :
              view === "marketregime" ? <MarketRegimePage trades={trades} resources={resources} onResourcesChange={handleResourcesChange} onOpenTrade={viewTrade} /> :
              view === "mistakecost" ? <MistakeCostPage trades={trades} resources={resources} onOpenTrade={viewTrade} /> :
              view === "accounts" ? (
                <AccountsSection accounts={resources.accounts} ledger={ledger} trades={trades} timeframes={resources.timeframes} slLeft={slLeft}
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
                <SetupErrorsPage errors={setupErrors} trades={trades} resources={resources} onChange={persistSetupErrors} onTradesChange={persistTrades} onUndoable={(errs, label) => offerUndo([], label, [], { errs })} />
              ) :
              view === "journeylog" ? (
                <JourneyLogSection data={journeyLog} onChange={persistJourneyLog} trades={trades} onOpenTrade={viewTrade}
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
                  avoidPrinciples={principles.avoid || []} onOpenTrade={viewTrade} />
              ) :
              view === "health" ? (
                <HealthCheckPage trades={trades} resources={resources} setupErrors={setupErrors} skills={skills}
                  filterPresets={filterPresets} allData={allData} onImageScanData={imageScanData} onOpenTrade={viewTrade} onEditTrade={openEditForm}
                  onUpdateTrades={handleUpdateTrades} onResourcesChange={handleResourcesChange}
                  symbolLists={symbolLists}
                  onChangeSymbolLists={symbolListSavers}
                  onGoToJournal={(pick) => { openNavTab("journalTab", "list"); setJournalPick(pick); setView("journal"); }} />
              ) :
              view === "binder" ? <BinderPage trades={trades} resources={resources} setupErrors={setupErrors} skills={skills} binder={printBinder} onChange={persistPrintBinder} onOpenTrade={viewTrade} /> :
              view === "principles" ? <PrinciplesSection principles={principles} onChange={persistPrinciples} /> :
              view === "resources" ? (
                <ResourceManager resources={resources} onChange={handleResourcesChange} />
              ) :
              <SettingsSection trades={trades} resources={resources} ledger={ledger} notes={notes} lessons={lessons} processImprovements={processImprovements} problemLogs={problemLogs} newsLogs={newsLogs} journeyLog={journeyLog} tradingPlans={tradingPlans} capitalPlan={capitalPlanSaved} skills={skills} printBinder={printBinder} journalFilterPresets={filterPresets} principles={principles} setupLibrary={setupLibrary} setupErrors={setupErrors} missedSetups={missedSetups}
                skippedSetups={skippedSetups} setupVariants={setupVariants} reminders={reminders}
                capitalAccounts={capitalAccounts} capitalEntries={capitalEntries} capitalFlows={capitalFlows}
                uiSettings={uiSettings} onUiSettingsChange={persistUiSettings}
                slReminderSettings={slReminderSettings} symbolWatches={symbolWatches} setupCheckLog={setupCheckLog}
                backups={backups} onLoadBackups={loadBackups} onRestoreBackup={handleRestoreBackup} onBackupNow={handleBackupNow}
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
            <b>Chưa tải được: {loadFails.map((k) => LOAD_NAMES[k] || k).join(", ")}</b> (mạng lỗi lúc mở app). Phần đó đang hiện
            trống và tạm khoá lưu để không đè dữ liệu thật. App đang tự thử lại.
          </span>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Tải lại</button>
        </div>
      ) : unsavedShown.length ? (
        <div className="save-fail-bar save-fail-late" role="alert">
          <AlertTriangle size={16} />
          <span>
            <b>Chưa lưu được lên máy chủ.</b> Thay đổi mới nhất ở {unsavedShown.map((k) => LOAD_NAMES[k] || k).join(", ")} chỉ đang nằm
            trên máy này — đóng tab bây giờ là mất. App đang tự gửi lại, có mạng là xong.
          </span>
          <button type="button" className="btn btn-primary" onClick={retrySaves} disabled={retrying}>
            {retrying ? "Đang thử..." : "Thử lưu lại"}
          </button>
        </div>
      ) : null}
      {lostSaves.length && !loadFails.length && !unsavedShown.length ? (
        <div className="save-fail-bar" role="alert">
          <AlertTriangle size={16} />
          <span>
            <b>Lần lưu trước có thể chưa lên tới máy chủ:</b> {lostSaves.map((x) => `${x.trade.symbol || "lệnh mới"} lúc ${new Date(x.savedAt).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}`).join(", ")}.
            Nếu sau đó bạn đã sửa hay xoá lệnh này ở máy khác thì bấm Bỏ.
          </span>
          <button type="button" className="btn btn-primary" onClick={() => settleLost(true)}>Lưu lại</button>
          <button type="button" className="btn btn-ghost" onClick={() => settleLost(false)}>Bỏ</button>
        </div>
      ) : null}
      {mt5Toast && !undo && view !== "form" ? (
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
              startQueue([...mt5Toast.added, ...mt5Toast.closed].map((t) => t.id));
              setMt5Toast(null);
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
            nav={viewNav}
            onClose={() => setViewingTrade(null)}
            onEdit={(t) => { setViewingTrade(null); openEditForm(t); }}
            onDelete={handleDelete}
            onDuplicate={handleDuplicateTrades}
            onUpdate={(t) => { handleUpdateTrades([t]); setViewingTrade(t); }}
          />
        </Suspense>
        </PageErrorBoundary>
      ) : null}
      {quickOpen ? (
        <QuickJump navGroups={NAV_GROUPS} trades={trades} newTradeKey={NEW_TRADE_KEY} onClose={() => setQuickOpen(false)}
          onGo={quickGo} onOpenTrade={(t) => { setMobileNavOpen(false); viewTrade(t); }} onFilterSymbol={quickFilterSymbol}
          onNewTrade={() => newTradeRef.current()} />
      ) : null}
    </div>
    </TradeTypeProvider>
    </LinkIndexProvider>
  );
}

// Dòng vừa sửa sáng lên một nhịp để mắt tìm lại được ngay. Trang có thể còn đang nạp nên thử lại trong khoảng 1 giây.
function flashTradeRow(id, tries = 18) {
  const row = document.querySelector(`[data-trade="${CSS.escape(id)}"]`);
  if (!row) { if (tries > 0) setTimeout(() => flashTradeRow(id, tries - 1), 60); return; }
  row.classList.add("row-flash");
  setTimeout(() => row.classList.remove("row-flash"), 2200);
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
