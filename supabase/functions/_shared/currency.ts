// Tiền tệ của tài khoản là ô gõ tay nên dữ liệu có cả "VND" lẫn "VNĐ" (Đ có dấu). So thẳng chữ thì tài khoản "VNĐ" bị coi
// là một loại tiền lạ (mục Cổ phiếu VN ở trang SL hiện tại trống trơn vì vậy). Web và các hàm máy chủ dùng chung tệp này.
export const isVnd = (currency: unknown) => String(currency || "").trim().toUpperCase().replace(/[ĐÐ]/g, "D") === "VND";

// Hai ô tiền tệ có phải cùng một loại tiền không: tài khoản ghi "VNĐ", mảng vốn ghi "VND" thì khỏi quy đổi qua lại.
export const sameCurrency = (a: unknown, b: unknown) => a === b || (isVnd(a) && isVnd(b));
