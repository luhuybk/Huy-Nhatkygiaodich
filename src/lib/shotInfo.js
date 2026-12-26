// Ảnh TradingView dán trong lệnh là chart của mã nào, chụp lúc nào: để form báo ngay lúc dán nhầm ảnh. Trình duyệt không được đọc
// trang ảnh của TradingView nên hỏi qua hàm máy chủ shot-info. Chưa đọc được (mất mạng, link nơi khác) thì coi như không biết, không
// báo gì. Máy Mac soát lại mỗi ngày cũng bằng luật này, thêm phần khung chart (Lệnh đã đóng/.do-nghe/soat-hinh.mjs): sửa bảng tên mã
// hay mốc giờ thì sửa cả hai nơi.
import { supabase } from "../supabaseClient.js";
import { canonicalSymbol } from "./helpers.js";
import { linkKey } from "./linkIndex.js";

const HOUR = 3600e3;
const read = new Map(); // mã ảnh → { sym: "SAXO:EURAUD", at: giờ chụp } | { gone: true }. Ảnh đã chụp không đổi nên đọc một lần là đủ.
const going = new Map(); // mã ảnh → lượt đọc đang chạy
let batch = null; // mở một lệnh là 2–6 ô ảnh cùng hỏi: gom vào một lượt

const shotId = (link) => (/^tv:([A-Za-z0-9]{8})$/.exec(linkKey(link)) || [])[1] || "";
export const shotOf = (link) => read.get(shotId(link)) || null;
export const shotReading = (link) => going.has(shotId(link));

async function ask(ids) {
  const { data, error } = await supabase.functions.invoke("shot-info", { body: { ids }, timeout: 12000 });
  return (!error && data && data.shots) || {};
}
async function readOne(id, first) {
  let shot = (await first)[id];
  // Báo "không có ảnh" thì hỏi lại lần nữa cho chắc: link vừa chụp xong có khi TradingView chưa kịp có.
  if (shot && shot.gone) {
    await new Promise((ok) => setTimeout(ok, 2500));
    shot = (await ask([id]))[id];
  }
  if (shot && (shot.sym || shot.gone)) read.set(id, shot);
}
// Đọc xong thì shotOf(link) có kết quả; không đọc được thì vẫn là null, lần mở sau hỏi lại. Trả null khi không có gì để đọc.
export function readShot(link) {
  const id = shotId(link);
  if (!id || read.has(id)) return null;
  if (!going.has(id)) {
    if (!batch) {
      const ids = [];
      batch = { ids, done: new Promise((ok) => setTimeout(() => { batch = null; ok(ask(ids)); }, 0)) };
    }
    batch.ids.push(id);
    going.set(id, readOne(id, batch.done).catch(() => {}).then(() => { going.delete(id); }));
  }
  return going.get(id);
}
// Đợi các ảnh đang đọc dở, nhiều nhất `ms`. Không có ảnh nào đang đọc thì xong ngay.
export function shotsSettled(links, ms) {
  const left = links.map((l) => going.get(shotId(l))).filter(Boolean);
  return left.length ? Promise.race([Promise.all(left), new Promise((ok) => setTimeout(ok, ms))]) : Promise.resolve();
}

// Cùng một món, mỗi sàn trên TradingView gọi một tên.
const SAME = {
  NATURALGAS: "XNG", NATGAS: "XNG", NGAS: "XNG", NG1: "XNG",
  XTI: "USOIL", WTI: "USOIL", WTICO: "USOIL", CL1: "USOIL", XBR: "UKOIL", BRENT: "UKOIL", BCO: "UKOIL", BRN1: "UKOIL", BB1: "UKOIL",
  GC1: "XAU", SI1: "XAG", COPPER: "XCU", HG1: "XCU", PLATINUM: "XPT", PL1: "XPT", PALLADIUM: "XPD", PA1: "XPD",
  ALUMINIUM: "XAL", ALUMINUM: "XAL", ZINC: "XZN", NICKEL: "XNI", LEAD: "XPB",
  SPX: "US500", SPX500: "US500", SP500: "US500", NAS100: "US100", NDX: "US100", DJI: "US30", WS30: "US30",
};
// "EUR/USD", "FX:EURUSD" → "EUR"; "XAU", "OANDA:XAUUSD" → "XAU"; "BINANCE:ETHUSDT" → "ETH"
function bare(s) {
  const c = String(s || "").toUpperCase().replace(/^.*:/, "").replace(/\.P$/, "").replace(/[^A-Z0-9]/g, "");
  const n = c.length > 4 ? c.replace(/(USDT|USDC|USD)(PERP)?$/, "") || c : c;
  return SAME[n] || n;
}
const isFormula = (sym) => /[*+/^()]|\d-|-\d/.test(sym.replace(/^[^:]*:/, "")); // chart ghép nhiều mã: không so được

// Tên mã trên ảnh, viết như trong nhật ký: "SAXO:EURCAD" → "EUR/CAD". Chưa đọc được → "".
export const chartName = (shot) => (shot && shot.sym ? canonicalSymbol(shot.sym.replace(/^.*:/, "")) : "");
// Ảnh có phải chart của mã này không: true / false, null = chưa biết hoặc không so được.
export function chartFits(symbol, shot) {
  if (!shot || !shot.sym || !String(symbol || "").trim() || isFormula(shot.sym)) return null;
  return bare(canonicalSymbol(symbol)) === bare(shot.sym);
}
// Mốc sớm nhất còn hợp lý: ảnh thoát không chụp trước lúc đóng quá 6 giờ, ảnh vào không chụp trước lúc vào quá 3 ngày (lệnh chờ hay
// chụp trước 1–2 ngày). Lệnh chưa ghi ngày thì chưa có mốc (0).
export function shotSince(t, slot) {
  const [day, time, hours] = slot === "exit" ? [t.exitDate, t.exitTime, 6] : [t.entryDate, t.entryTime, 72];
  if (!/^\d{4}-\d\d-\d\d$/.test(day || "")) return 0;
  return Date.parse(`${day}T${/^\d\d:\d\d/.test(time || "") ? time.slice(0, 5) : "00:00"}:00+07:00`) - hours * HOUR || 0;
}
export const shotEarly = (shot, since) => !!(shot && shot.at && since && shot.at < since);
// "22:17 16/10", giờ Việt Nam
export function shotClock(at) {
  const s = new Date(at + 7 * HOUR).toISOString();
  return `${s.slice(11, 16)} ${s.slice(8, 10)}/${s.slice(5, 7)}`;
}
