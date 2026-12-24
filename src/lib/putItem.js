// Lưu một mục từ hộp sửa vào danh sách. Hộp giữ bản chụp lúc MỞ; trong lúc đó nơi khác (máy khác, bot) có thể vừa sửa chính mục
// này. Thay cả mục bằng bản trong hộp là mất phần của họ, nên chỉ đắp những ô bạn đã đổi lên bản đang có.
//   const put = usePutItem(items, form.id);   onChange(put(payload));   → mục chưa có trong danh sách thì thêm vào cuối
import { useRef } from "react";
import { mergeValue } from "./tradeSync.js";

export function usePutItem(list, id) {
  const opened = useRef({ id: "", item: null }); // mục này trông thế nào lúc hộp mở ra
  if (opened.current.id !== (id || "")) opened.current = { id: id || "", item: (list || []).find((x) => x.id === id) || null };
  return (item) => {
    const cur = (list || []).find((x) => x.id === item.id), was = opened.current.item;
    if (!cur) return [...(list || []), item];
    const next = was && was !== cur && was.id === item.id ? mergeValue(was, item, cur) : item;
    return list.map((x) => (x === cur ? next : x));
  };
}
