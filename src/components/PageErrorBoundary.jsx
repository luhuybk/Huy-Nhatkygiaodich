import { Component } from "react";
import { AlertTriangle } from "lucide-react";

// Lưới an toàn quanh từng trang / cửa sổ: không có nó, một lỗi lúc vẽ (hoặc file trang không tải được)
// làm React gỡ CẢ app → màn hình trắng. Có nó thì chỉ chỗ lỗi báo lỗi, menu và các trang khác vẫn chạy.
//
// Hay gặp nhất: vừa đưa bản mới lên, tab đang mở bản cũ bấm sang trang chưa từng mở → file JS của trang
// đó (tên cũ) đã bị xoá khỏi máy chủ → "Failed to fetch dynamically imported module". Lúc này chỉ tải lại
// mới chữa được (React nhớ luôn lần tải hỏng), nên chỉ đưa nút Tải lại.
const isChunkError = (e) => /dynamically imported module|Importing a module script failed|error loading dynamically|ChunkLoadError|Loading chunk/i
  .test(`${(e && e.name) || ""} ${(e && e.message) || e || ""}`);

export class PageErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error("[PageErrorBoundary]", error, info && info.componentStack);
  }

  componentDidUpdate(prev) {
    // Đổi trang / đổi lệnh đang xem thì cho thử vẽ lại từ đầu.
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const chunk = isChunkError(error);
    const body = (
      <div className="page-error" role="alert">
        <AlertTriangle size={22} />
        <div className="page-error-text">
          {chunk ? (
            <>
              <b>App vừa có bản mới.</b>
              <p>Tab này còn chạy bản cũ nên không mở được trang này. Tải lại để dùng bản mới — dữ liệu đã lưu không mất.</p>
            </>
          ) : (
            <>
              <b>Trang này gặp lỗi khi hiển thị.</b>
              <p>Các trang khác vẫn dùng bình thường. Nếu lỗi lặp lại, chụp dòng dưới gửi để sửa.</p>
              <code className="page-error-msg">{String((error && error.message) || error).slice(0, 300)}</code>
            </>
          )}
          <div className="page-error-actions">
            <button type="button" className="btn btn-primary" onClick={() => location.reload()}>Tải lại trang</button>
            {!chunk ? <button type="button" className="btn btn-ghost" onClick={() => this.setState({ error: null })}>Thử lại</button> : null}
            {this.props.onClose ? <button type="button" className="btn btn-ghost" onClick={this.props.onClose}>Đóng</button> : null}
          </div>
        </div>
      </div>
    );
    if (!this.props.onClose) return body;
    return (
      <div className="modal-backdrop" onClick={this.props.onClose}>
        <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
          <div className="modal-body">{body}</div>
        </div>
      </div>
    );
  }
}
