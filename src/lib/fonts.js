// Phông chữ lấy từ Google. Nạp bằng mã thay vì @import ở đầu styles.css: @import bắt trang chờ Google trả lời rồi mới vẽ, mạng
// chặn Google là màn hình đen. Nạp kiểu này thì trang hiện ngay bằng phông của máy, phông về sau tự thay vào.
const link = document.createElement("link");
link.rel = "stylesheet";
link.href = "https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500;600&display=swap";
document.head.appendChild(link);
