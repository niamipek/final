import { Link } from 'react-router-dom';
import { Button } from '../components/ui';

/** Màn 11: đường dẫn không tồn tại. */
export default function NotFound() {
  return (
    <div className="max-w-xl space-y-3 py-6">
      <h1>Không tìm thấy trang</h1>
      <p className="text-ink-2">Đường dẫn không tồn tại hoặc đã bị di chuyển (lỗi 404). Bạn có thể tìm chuyến bay mới hoặc tra cứu đặt chỗ đã có.</p>
      <div className="flex gap-2">
        <Link to="/" className="no-underline">
          <Button>Tìm chuyến bay</Button>
        </Link>
        <Link to="/lookup" className="no-underline">
          <Button variant="secondary">Quản lý đặt chỗ</Button>
        </Link>
      </div>
    </div>
  );
}
