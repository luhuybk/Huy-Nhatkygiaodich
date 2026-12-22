import { createContext, useContext, useMemo } from "react";
import { tradeTags } from "../lib/tradeTypes.js";

// Tag loại lệnh trên web. App cấp một hàm lệnh → tag theo ngưỡng đang đặt ở trang Bìa còng, để bảng lệnh nào (Nhật ký,
// Lịch, Tổng quan…) cũng xếp loại giống nhau và giống tờ giấy in ra.
const TypeContext = createContext(tradeTags);
export const useTradeTags = () => useContext(TypeContext);
export function TradeTypeProvider({ cfg, errors, children }) {
  const value = useMemo(() => (t) => tradeTags(t, cfg, errors), [cfg, errors]);
  return <TypeContext.Provider value={value}>{children}</TypeContext.Provider>;
}

export function TypeTags({ tags }) {
  return (
    <span className="type-tags">
      {tags.map((x) => (
        <span key={x.id} className={`type-tag ${x.color ? "" : "is-unknown"}`} style={x.color ? { "--tg": x.color } : undefined}
          title={x.why.length ? `${x.name}: ${x.why.join(" · ")}` : undefined}>{x.name}</span>
      ))}
    </span>
  );
}
