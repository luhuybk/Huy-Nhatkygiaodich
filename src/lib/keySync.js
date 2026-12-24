// Bộ lưu dùng chung cho mọi mục của nhật ký (lệnh, ghi chú, tài khoản, cài đặt…). Mỗi mục nằm trên máy chủ thành MỘT khối, nên
// hai máy cùng mở mà ai lưu sau ghi nguyên khối là mất phần của máy kia (04/11 mất phần đóng của 4 lệnh như vậy).
//
// Mỗi mục giữ hai bản:
//   base  = bản trên máy chủ (kèm dấu thời gian) mà phần đang hiện được sửa ra từ đó
//   local = bản đang hiện trên màn hình
// Gửi `local` kèm dấu của `base`, máy chủ còn đúng dấu đó mới nhận. Khác dấu = nơi khác vừa ghi → tải về, đắp phần mình sửa
// (local so với base) lên bản mới, hiện ra màn hình rồi gửi lại.
// Mỗi mục chỉ có một việc chạy một lúc. Bấm thêm trong lúc đang gửi thì chỉ đổi `local`; gửi xong lượt đó sẽ gửi tiếp bản mới
// nhất — nên bấm nhanh mấy lần cũng không có lần nào bị bỏ hay bị bản cũ đè.
import { landed, mergeValue, newStamp, same, sameStamp, stampTime } from "./tradeSync.js";

const CLASHES = 8; // bị nơi khác chen ngang liền từng này lần thì nghỉ, lát nữa thử lại

// io = {
//   read(key)                       → { value, stamp }, stamp null = máy chủ chưa có dòng nào; null = đọc hỏng
//   write(key, value, stamp, expect) → true | false | "conflict" (dấu trên máy chủ khác `expect`). expect null = chỉ ghi khi
//                                      chưa có dòng nào, undefined = ghi thẳng
//   stamps(keys)                    → Map key → dấu của những mục đã có dòng; null = hỏi hỏng
//   show(key, value)                → đưa lên màn hình
//   sent(key, value, at)            → máy chủ vừa nhận bản này (gửi lúc `at`)
//   changed()                       → danh sách mục chưa lưu / lưu hỏng vừa đổi
// }
// kinds[key] = { empty, norm, merge, tidy } — giá trị khi chưa có gì · nắn bản đọc về cho đủ ô · cách gộp riêng · việc phải làm
// với bản sắp gửi (cấp mã lệnh).
export function createKeySync(io, kinds = {}) {
  const all = new Map();
  const kind = (key) => kinds[key] || {};
  const norm = (key, v) => (kind(key).norm ? kind(key).norm(v) : v);
  const merge = (key) => kind(key).merge || mergeValue;
  const tidy = (key, v) => (kind(key).tidy ? kind(key).tidy(v) : v);
  const tell = () => { if (io.changed) io.changed(); };
  const dirty = (s) => s.seq > s.sent;
  const unread = (s) => s.base.stamp === undefined;
  const settle = (s, seq) => { s.sent = seq; if (!dirty(s)) s.failed = false; tell(); };

  // Đọc bản trên máy chủ, đắp phần đang sửa dở (nếu có) lên. Trả false khi không đọc được, "same" khi không ai đổi gì.
  async function take(s) {
    const got = await io.read(s.key), first = unread(s);
    // Trước đó có dòng mà giờ máy chủ bảo không có gì (hết phiên đăng nhập cũng trả như vậy): coi là đọc hỏng, đừng xoá màn hình.
    if (!got || (!got.stamp && s.base.stamp)) return false;
    s.stale = false;
    if (!first && (got.stamp ? sameStamp(got.stamp, s.base.stamp) : !s.base.stamp)) return "same";
    const theirs = norm(s.key, got.stamp ? got.value : kind(s.key).empty);
    const base = landed(s.base.value, s.maybe, theirs, stampTime(got.stamp));
    const next = dirty(s) ? tidy(s.key, merge(s.key)(base, s.local, theirs, first)) : theirs;
    s.base = { value: theirs, stamp: got.stamp || null };
    s.maybe = [];
    if (!same(next, s.local)) { s.local = next; io.show(s.key, next); }
    if (dirty(s) && same(next, theirs)) {
      if (io.sent) io.sent(s.key, next, Date.now()); // hoá ra đã tới nơi, chỉ là không nghe được trả lời
      settle(s, s.seq);
    }
    tell();
    return true;
  }

  // Việc của một mục: nhìn máy chủ nếu được nhắc (look), rồi gửi tới khi không còn gì chưa gửi. Hỏng thì dừng, để lần thử sau.
  async function work(s) {
    try {
      for (let clash = 0, odd = 0; s.look || dirty(s);) {
        if (s.look || unread(s)) {
          s.look = false;
          if (!(await take(s))) break;
          continue;
        }
        const value = s.local, seq = s.seq, stamp = newStamp(), at = Date.now();
        const ok = await io.write(s.key, value, stamp, odd < 2 ? s.base.stamp : undefined);
        // Hỏng có khi chỉ là không nghe được trả lời: giữ bản đó để lần đọc sau nhận ra nó đã tới nơi (xem landed). Bị báo khác dấu
        // cũng vậy: đường truyền đứt lúc chờ trả lời thì trình duyệt tự gửi lại lần nữa, và lần hai vấp đúng dấu của lần đầu.
        // Gửi lại đúng bản cũ thì không ghi thêm: mất mạng nửa phút là các lượt gửi lại đẩy mất bản đã tới nơi.
        const last = s.maybe[s.maybe.length - 1];
        if (ok !== true && !(last && last.value === value)) s.maybe = [...s.maybe, { value, at: ok ? Infinity : at }].slice(-50);
        if (ok === "conflict") {
          const got = await take(s);
          if (got === "same") {
            if (!s.base.stamp) break; // máy chủ bảo đã có dòng mà đọc lại thì không thấy: đừng ghi đè thứ mình không thấy
            odd += 1; // máy chủ từ chối dù không ai đổi gì: so dấu không ăn thì đành ghi thẳng
          } else if (!got || ++clash >= CLASHES) break;
          continue;
        }
        if (!ok) break;
        s.base = { value, stamp };
        s.maybe = [];
        s.stale = false;
        clash = 0;
        if (io.sent) io.sent(s.key, value, at);
        settle(s, seq);
      }
    } catch (e) {
      console.error("lưu", s.key, e);
    } finally {
      s.job = null; // cùng một nhịp với lần xét "còn gì chưa gửi" ở trên, không có khe cho lần bấm nào lọt
      s.failed = dirty(s);
      tell();
    }
  }
  const kick = (s) => {
    if (!s.job) s.job = Promise.resolve().then(() => work(s));
    return s.job;
  };

  const api = {
    // Đọc lần đầu; đã đọc được rồi thì thôi. Trả giá trị thô trên máy chủ (hoặc giá trị mặc định). Đọc hỏng thì màn hình dùng
    // giá trị mặc định và mục bị khoá: phải đọc được đã rồi mới gửi, không thì đè bản rỗng lên dữ liệu thật.
    async load(key) {
      const old = all.get(key);
      if (old) {
        if (unread(old)) { old.look = true; await kick(old); }
        return old.local;
      }
      const got = await io.read(key);
      if (all.has(key)) return all.get(key).local;
      const raw = got && got.stamp ? got.value : kind(key).empty;
      const value = norm(key, raw);
      all.set(key, { key, base: { value, stamp: got ? got.stamp || null : undefined }, local: value, seq: 0, sent: 0, maybe: [], look: false, failed: false, job: null });
      return raw;
    },
    // Đổi trên màn hình ngay, chưa gửi. `from` = bản trên màn hình mà `next` được sửa ra từ đó: nếu vừa có phần nơi khác gộp về
    // (hoặc một lần bấm khác) mà nút bấm chưa kịp biết, thì chỉ đắp phần thay đổi lên bản đang có.
    put(key, next, from) {
      const s = all.get(key);
      const mine = from === undefined || from === s.local || same(from, s.local) ? next : merge(key)(from, next, s.local);
      s.local = tidy(key, mine);
      s.seq += 1;
      io.show(key, s.local);
      tell();
      return s.seq;
    },
    // Trả true khi máy chủ đã nhận.
    async save(key, next, from) {
      const seq = api.put(key, next, from);
      await kick(all.get(key));
      return all.get(key).sent >= seq;
    },
    send(key) { const s = all.get(key); return s && dirty(s) ? kick(s) : null; },
    retry() { return Promise.all([...all.values()].filter(dirty).map(kick)); },
    // Bỏ phần vừa gửi hỏng, về lại bản trên máy chủ (cho thứ bấm lại là làm mới được, như bản chụp sao lưu).
    drop(key) {
      const s = all.get(key);
      if (!s || s.job || !dirty(s)) return;
      s.local = s.base.value;
      io.show(key, s.local);
      settle(s, s.seq);
    },
    // Nơi khác vừa ghi mục nào thì kéo về; mục lúc mở app chưa đọc được thì đọc lại. Trả false khi không hỏi được máy chủ.
    async pull() {
      const now = await io.stamps([...all.keys()]);
      if (!now) return false;
      await Promise.all([...all.values()].map((s) => {
        const at = now.get(s.key), news = unread(s) || (at && !sameStamp(at, s.base.stamp));
        if (news) s.stale = true; // tới khi đọc được bản mới (hoặc gửi trót lọt) thì bản đang giữ là bản cũ
        if (s.job) return s.job; // đang gửi: có nơi khác chen vào thì chính lượt gửi đó tự thấy
        if (!news) return null;
        s.look = true;
        return kick(s);
      }));
      return true;
    },
    local: (key) => { const s = all.get(key); return s ? s.local : undefined; },
    known: (key) => { const s = all.get(key); return !!s && !unread(s); }, // đã đọc được ít nhất một lần
    fresh: (key) => { const s = all.get(key); return !!s && !unread(s) && !s.stale; }, // và lượt kéo vừa rồi không thấy bản nào mới hơn
    has: (key) => { const s = all.get(key); return !!s && !!s.base.stamp; }, // máy chủ có dòng này
    unread: () => [...all.values()].filter(unread).map((s) => s.key),
    unsent: () => [...all.values()].filter(dirty).map((s) => s.key),
    failed: () => [...all.values()].filter((s) => s.failed).map((s) => s.key),
  };
  return api;
}
