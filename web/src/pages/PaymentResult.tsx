import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { get } from '../api/client';
import type { Booking, Payment } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Alert, Badge, Button, Card, ErrorBox, KV, Notice, Spinner } from '../components/ui';
import { dateTime, money } from '../lib/format';

interface ReturnResult {
  valid: boolean;
  success: boolean;
  responseCode: string;
  message: string;
  payment: Payment | null;
}

/**
 * Màn 6: VNPay chuyển trình duyệt về đây kèm query vnp_*.
 * 1. Gửi nguyên query cho P3 để backend kiểm tra chữ ký và cho biết giao dịch thành công hay không.
 * 2. Trạng thái chính thức do IPN (server-to-server) cập nhật, nên FE hỏi lại booking mỗi 3 giây đến khi saga xác nhận xong.
 */
export default function PaymentResult() {
  const { search } = useLocation();
  const { user } = useAuth();
  const ret = useQuery({
    queryKey: ['vnpay-return', search],
    queryFn: () => get<ReturnResult>(`/payments/vnpay/return${search}`),
    enabled: search.includes('vnp_'),
    staleTime: Infinity,
  });
  const p = ret.data?.payment;
  const isChange = p?.purpose === 'CHANGE';
  const booking = useQuery({
    queryKey: ['booking', p?.bookingId],
    queryFn: () => get<Booking>(`/bookings/${p!.bookingId}`),
    enabled: !!p && !!ret.data?.success && !!user,
    refetchInterval: (q) => {
      const b = q.state.data as Booking | undefined;
      const done = b && (isChange ? !b.pendingChange : b.status !== 'PENDING_PAYMENT');
      return done ? false : 3000;
    },
  });

  if (!search.includes('vnp_')) return <Notice tone="amber">Không có thông tin giao dịch. Trang này chỉ mở được khi VNPay chuyển về.</Notice>;
  if (ret.isLoading) return <Spinner label="Đang kiểm tra kết quả thanh toán…" />;
  if (ret.error) return <ErrorBox error={ret.error} />;
  const r = ret.data!;
  const b = booking.data;
  const confirmed = b && (isChange ? !b.pendingChange : b.status === 'CONFIRMED' || b.status === 'CHECKED_IN');

  const ok = r.valid && r.success;
  return (
    <div className="max-w-3xl space-y-4">
      <h1>{!r.valid ? 'Không xác minh được giao dịch' : r.success ? 'Thanh toán thành công' : 'Thanh toán không thành công'}</h1>
      <Alert tone={ok ? 'success' : 'danger'} title={ok ? 'VNPay đã nhận thanh toán.' : !r.valid ? 'Chữ ký trả về không hợp lệ.' : 'Giao dịch bị từ chối hoặc đã hủy.'}>
        {r.message}
        {!ok && ' Bạn có thể thanh toán lại trong thời gian giữ chỗ.'}
      </Alert>

      {p && (
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border border-line px-4 py-3">
          <span className="text-sm text-ink-2">Mã đặt chỗ</span>
          <span className="font-mono text-3xl font-semibold tracking-[.15em]">{p.pnr}</span>
          {confirmed && <Badge tone="green">{isChange ? 'Đã đổi chuyến' : 'Đã xác nhận'}</Badge>}
        </div>
      )}

      {p && (
        <Card title="Chi tiết thanh toán">
          <KV
            numeric
            items={[
              ['Nội dung', isChange ? 'Thanh toán đổi chuyến' : 'Thanh toán đặt vé'],
              ['Số tiền', <b>{money(p.amount)}</b>],
              ['Mã giao dịch', <span className="font-mono">{p.txnRef}</span>],
              ['Mã giao dịch VNPay', p.vnpTransactionNo ?? '—'],
              ['Ngân hàng', p.bankCode ?? '—'],
              ['Thời gian', dateTime(p.paidAt ?? p.createdAt)],
            ]}
          />
        </Card>
      )}

      {ok && user && (
        confirmed ? (
          <Alert tone="success" title={isChange ? 'Đã đổi chuyến.' : 'Đặt chỗ đã được xác nhận và xuất vé.'}>
            {!isChange && 'Vé điện tử đã gửi tới email liên hệ.'}
          </Alert>
        ) : (
          <div>
            <Spinner label="Đang chờ VNPay xác nhận (IPN) và hệ thống xuất vé. Thường mất vài giây, sandbox đôi khi chậm vài phút." />
          </div>
        )
      )}

      <div className="flex flex-wrap gap-2">
        {p && user && (
          <Link to={`/bookings/${p.bookingId}`} className="no-underline">
            <Button>{ok ? 'Xem đặt chỗ' : 'Thanh toán lại'}</Button>
          </Link>
        )}
        <Link to="/" className="no-underline">
          <Button variant="secondary">Về trang chủ</Button>
        </Link>
      </div>
    </div>
  );
}
