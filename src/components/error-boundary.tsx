import { Component, Fragment, type ErrorInfo, type ReactNode } from "react";

/**
 * Chặn lỗi render để một component hỏng không kéo cả app về màn hình trắng.
 *
 * Ứng dụng này chạy offline với dữ liệu người dùng thật (ảnh trang, DB), nên
 * lỗi bất ngờ là chuyện có thể xảy ra — quan trọng là người dùng vẫn đọc được
 * lỗi và tải lại thay vì mất trắng cửa sổ.
 */
type Props = {
  children: ReactNode;
  /** Tên vùng để báo lỗi dễ hiểu hơn ("Khung vẽ", "Bảng bên phải"…). */
  area?: string;
};

type State = { error: Error | null; attempt: number };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Ghi ra console để người dùng gửi log khi cần; không gọi IPC để tránh
    // vòng lặp lỗi nếu backend cũng đang hỏng.
    console.error(`[mavik] lỗi ở ${this.props.area ?? "ứng dụng"}`, error, info.componentStack);
  }

  render() {
    const err = this.state.error;
    if (!err)
      // Fragment có key → "Thử lại" thực sự mount lại children, không render lại cùng lỗi.
      return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;

    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6">
        <div className="max-w-[440px] rounded-lg border border-line bg-ink-900 p-4 ring-1 ring-inset ring-line-soft">
          <p className="text-body font-semibold text-txt">
            {this.props.area ? `${this.props.area} gặp lỗi` : "Có lỗi khi hiển thị"}
          </p>
          <p className="mt-1 break-words text-body-sm leading-relaxed text-txt-dim">
            {err.message || String(err)}
          </p>
          <div className="mt-3 flex gap-2">
            <button
              onClick={() =>
                this.setState((s) => ({ error: null, attempt: s.attempt + 1 }))
              }
              className="rounded-md bg-white/[0.06] px-2.5 py-1 text-body-sm font-medium text-txt-soft ring-1 ring-inset ring-line transition hover:bg-white/[0.1]"
            >
              Thử lại
            </button>
            <button
              onClick={() => window.location.reload()}
              className="rounded-md bg-accent-600 px-2.5 py-1 text-body-sm font-semibold text-white transition hover:bg-accent-500"
            >
              Tải lại ứng dụng
            </button>
          </div>
        </div>
      </div>
    );
  }
}
