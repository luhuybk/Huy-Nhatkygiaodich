// Thu nhỏ ảnh chart cho trang in, chạy ở luồng riêng. Nén JPEG ngay trong trang mất 2–3 giây mỗi ảnh vì trình duyệt chỉ
// làm lúc rảnh; ở đây khoảng 0,2 giây và trang không bị khựng.
// Nhận { src, width } → trả { src, blob } | { src, keep: true } khi ảnh đã đủ nhỏ hoặc không đọc được (trang dùng ảnh gốc).
onmessage = async ({ data: { src, width } }) => {
  try {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bmp = await createImageBitmap(await res.blob());
    if (bmp.width <= width) { bmp.close(); postMessage({ src, keep: true }); return; }
    const canvas = new OffscreenCanvas(width, Math.round((bmp.height * width) / bmp.width));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // JPEG không có nền trong suốt
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    postMessage({ src, blob: await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 }) });
  } catch {
    postMessage({ src, keep: true });
  }
};
