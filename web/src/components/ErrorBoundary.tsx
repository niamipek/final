import { Component, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Alert, Button } from './ui';

/**
 * Lưới bắt lỗi hiển thị: một lỗi trong trang không làm trắng cả ứng dụng.
 * Header/menu vẫn còn, trang lỗi hiện thông báo và nút tải lại.
 */
class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('[ErrorBoundary]', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="space-y-4 py-6">
        <Alert tone="danger" title="Trang này gặp lỗi hiển thị.">
          Dữ liệu của bạn không bị ảnh hưởng. Vui lòng tải lại trang; nếu vẫn lỗi, quay về trang chủ và thử lại.
        </Alert>
        <div className="flex gap-2">
          <Button onClick={() => window.location.reload()}>Tải lại trang</Button>
          <Button variant="secondary" onClick={() => (window.location.href = '/')}>
            Về trang chủ
          </Button>
        </div>
        <details className="text-xs text-ink-muted">
          <summary className="cursor-pointer">Chi tiết kỹ thuật</summary>
          <pre className="mt-2 whitespace-pre-wrap">{this.state.error.message}</pre>
        </details>
      </div>
    );
  }
}

/** Đổi trang thì xóa trạng thái lỗi (key theo đường dẫn). */
export function ErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <Boundary key={pathname}>{children}</Boundary>;
}
