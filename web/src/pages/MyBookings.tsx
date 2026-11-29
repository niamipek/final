import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { get } from '../api/client';
import type { Booking, Paged } from '../api/types';
import { Button, ErrorBox, Pagination, Spinner, StatusBadge, Table, Tabs } from '../components/ui';
import { bookingStatus, dateShort, money, time } from '../lib/format';
import { Countdown } from './Checkout';

/** Màn 7: đặt chỗ của tôi (B2), tab sắp bay / đã bay–đã hủy, phân trang. */
export default function MyBookings() {
  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming');
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['my-bookings', tab, page], queryFn: () => get<Paged<Booking>>('/bookings/me', { tab, page, limit: 10 }) });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1>Chuyến đi của tôi</h1>
        <Link to="/" className="no-underline">
          <Button size="sm" variant="secondary">
            Đặt vé mới
          </Button>
        </Link>
      </div>
      <Tabs
        tabs={[
          ['upcoming', 'Sắp bay'],
          ['past', 'Đã bay, đã hủy'],
        ]}
        value={tab}
        onChange={(t) => {
          setTab(t);
          setPage(1);
        }}
      />
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error} />
      {q.data && (
        <div className="border border-line">
          <Table head={['Mã đặt chỗ', 'Hành trình', 'Khởi hành', 'Khách', 'Trạng thái', 'Tổng tiền', '']} right={[5]} empty={q.data.data.length === 0}>
            {q.data.data.map((b) => {
              const to = b.status === 'PENDING_PAYMENT' && b.actions.pay ? `/bookings/${b.id}/checkout` : `/bookings/${b.id}`;
              return (
                <tr key={b.id}>
                  <td className="td">
                    <Link to={to} className="link font-mono font-semibold">
                      {b.pnr}
                    </Link>
                  </td>
                  <td className="td">
                    {b.segments.map((s) => (
                      <div key={s.id}>
                        <b>
                          {s.origin} → {s.destination}
                        </b>{' '}
                        <span className="text-ink-2">{s.flightNo}</span>
                      </div>
                    ))}
                  </td>
                  <td className="td whitespace-nowrap">
                    {b.segments.map((s) => (
                      <div key={s.id}>
                        {time(s.departAt)} {dateShort(s.departAt)}
                      </div>
                    ))}
                  </td>
                  <td className="td">{b.passengers.length}</td>
                  <td className="td">
                    <StatusBadge map={bookingStatus} value={b.status} />
                    {b.status === 'PENDING_PAYMENT' && b.expiresAt && b.actions.pay && (
                      <div className="text-xs text-ink-2">
                        Còn <Countdown until={b.expiresAt} />
                      </div>
                    )}
                  </td>
                  <td className="td text-right font-semibold">{money(b.amounts.total)}</td>
                  <td className="td text-right">
                    <Link to={to} className="link text-sm">
                      {to.endsWith('checkout') ? 'Thanh toán' : 'Chi tiết'}
                    </Link>
                  </td>
                </tr>
              );
            })}
          </Table>
        </div>
      )}
      <Pagination meta={q.data?.meta} onPage={setPage} />
    </div>
  );
}
