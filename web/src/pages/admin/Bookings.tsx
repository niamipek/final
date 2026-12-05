import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get } from '../../api/client';
import type { Booking, BookingStatus, Paged } from '../../api/types';
import { Badge, Button, Card, ErrorBox, Field, Input, KV, Modal, Pagination, Select, Spinner, StatusBadge, Table } from '../../components/ui';
import { bookingStatus, dateTime, money, paxLabel } from '../../lib/format';
import { DateInput } from '../../components/DateInput';

interface Row {
  id: string;
  pnr: string;
  userId: string | null;
  status: BookingStatus;
  contactEmail: string;
  passengers: number;
  flights: string[];
  totalAmount: number;
  paidAmount: number;
  refundAmount: number | null;
  createdAt: string;
}

/** Màn 14: danh sách booking (B15) lọc theo PNR, email, trạng thái, ngày đặt; xem chi tiết (B16) kèm lịch sử đổi chuyến. */
export default function Bookings() {
  const [f, setF] = useState({ pnr: '', email: '', status: '', from: '', to: '' });
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['adm-bookings', f, page], queryFn: () => get<Paged<Row>>('/admin/bookings', { ...f, pnr: f.pnr.toUpperCase(), page, limit: 20 }) });
  const set = (k: keyof typeof f, v: string) => {
    setF({ ...f, [k]: v });
    setPage(1);
  };
  return (
    <div className="space-y-4">
      <h1>Booking</h1>
      <Card>
        <div className="mb-3 grid gap-2 sm:grid-cols-5">
          <Field label="PNR">
            <Input value={f.pnr} onChange={(e) => set('pnr', e.target.value)} className="uppercase" />
          </Field>
          <Field label="Email liên hệ">
            <Input value={f.email} onChange={(e) => set('email', e.target.value)} />
          </Field>
          <Field label="Trạng thái">
            <Select value={f.status} onChange={(e) => set('status', e.target.value)}>
              <option value="">Tất cả</option>
              {Object.entries(bookingStatus).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
            </Select>
          </Field>
          <Field label="Đặt từ ngày">
            <DateInput value={f.from} onChange={(v) => set('from', v)} />
          </Field>
          <Field label="Đến ngày">
            <DateInput value={f.to} onChange={(v) => set('to', v)} />
          </Field>
        </div>
        {q.isLoading && <Spinner />}
        <ErrorBox error={q.error} />
        <Table right={[5]} head={['PNR', 'Trạng thái', 'Chuyến bay', 'Khách', 'Email', 'Tổng tiền', 'Đã trả / hoàn', 'Đặt lúc', '']} empty={q.data?.data.length === 0}>
          {q.data?.data.map((b) => (
            <tr key={b.id} className="hover:bg-surface">
              <td className="td font-mono font-semibold">{b.pnr}</td>
              <td className="td">
                <StatusBadge map={bookingStatus} value={b.status} />
              </td>
              <td className="td text-xs">
                {b.flights.map((x) => (
                  <div key={x}>{x.replace(/ \d{4}-.*/, '')} · {dateTime(x.split(' ').pop())}</div>
                ))}
              </td>
              <td className="td">{b.passengers}</td>
              <td className="td text-xs">{b.contactEmail}</td>
              <td className="td text-right">{money(b.totalAmount)}</td>
              <td className="td text-xs">
                {money(b.paidAmount)}
                {b.refundAmount != null && <div className="text-brand">hoàn {money(b.refundAmount)}</div>}
              </td>
              <td className="td whitespace-nowrap text-xs">{dateTime(b.createdAt)}</td>
              <td className="td">
                <Button size="sm" variant="secondary" onClick={() => setOpen(b.id)}>
                  Xem
                </Button>
              </td>
            </tr>
          ))}
        </Table>
        <Pagination meta={q.data?.meta} onPage={setPage} />
      </Card>
      {open && <BookingModal id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function BookingModal({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['adm-booking', id], queryFn: () => get<Booking>(`/admin/bookings/${id}`) });
  const b = q.data;
  return (
    <Modal open onClose={onClose} title={b ? `Booking ${b.pnr}` : 'Booking'} wide>
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error} />
      {b && (
        <div className="space-y-4 text-sm">
          <div className="grid gap-4 md:grid-cols-2">
            <KV
              items={[
                ['Trạng thái', <StatusBadge map={bookingStatus} value={b.status} />],
                ['Liên hệ', `${b.contact.name} · ${b.contact.email} · ${b.contact.phone}`],
                ['User ID', <span className="font-mono text-xs">{b.userId ?? '—'}</span>],
                ['Đặt lúc', dateTime(b.createdAt)],
                ['Xác nhận', dateTime(b.confirmedAt)],
                ['Hủy', b.cancelledAt ? `${dateTime(b.cancelledAt)} · ${b.cancelReason ?? ''}` : '—'],
              ]}
            />
            <KV
              items={[
                ['Vé + thuế', money(b.amounts.fare)],
                ['Ghế', money(b.amounts.seats)],
                ['Dịch vụ', money(b.amounts.ancillaries)],
                ['Giảm giá', b.amounts.discount ? `−${money(b.amounts.discount)} (${b.voucherCode})` : '—'],
                ['Tổng', <b>{money(b.amounts.total)}</b>],
                ['Đã trả', money(b.amounts.paid)],
                ['Hoàn', money(b.amounts.refund)],
              ]}
            />
          </div>
          {b.segments.map((s) => (
            <div key={s.id}>
              <div className="mb-1 font-semibold">
                {s.direction === 'OUT' ? 'Đi' : 'Về'}: {s.flightNo} {s.origin} → {s.destination} · {dateTime(s.departAt)} · {s.fareFamily.name}{' '}
                <Badge>{s.flightStatus}</Badge>
              </div>
              <Table right={[4, 5, 6]} head={['Hành khách', 'Loại', 'Ghế', 'Số vé', 'Giá vé', 'Thuế', 'Phí ghế', 'Dịch vụ', 'Check-in']}>
                {b.passengers.map((p) => {
                  const ps = p.segments.find((x) => x.segmentId === s.id);
                  return (
                    <tr key={p.id}>
                      <td className="td">{p.fullName}</td>
                      <td className="td">{paxLabel[p.type]}</td>
                      <td className="td">{ps?.seatNo ?? '—'}</td>
                      <td className="td font-mono text-xs">{ps?.ticketNo ?? '—'}</td>
                      <td className="td text-right">{money(ps?.fare)}</td>
                      <td className="td text-right">{money(ps?.tax)}</td>
                      <td className="td text-right">{money(ps?.seatFee)}</td>
                      <td className="td text-xs">{ps?.ancillaries.map((a) => a.name).join(', ') || '—'}</td>
                      <td className="td">{ps?.checkedInAt ? dateTime(ps.checkedInAt) : '—'}</td>
                    </tr>
                  );
                })}
              </Table>
            </div>
          ))}
          {!!b.changes?.length && (
            <div>
              <div className="mb-1 font-semibold">Lịch sử đổi chuyến</div>
              <Table right={[2, 3, 4]} head={['Thời gian', 'Trạng thái', 'Chênh lệch', 'Phí đổi', 'Tổng']}>
                {b.changes.map((c: any) => (
                  <tr key={c.id}>
                    <td className="td">{dateTime(c.createdAt)}</td>
                    <td className="td">{c.status}</td>
                    <td className="td text-right">{money(c.fareDiff)}</td>
                    <td className="td text-right">{money(c.changeFee)}</td>
                    <td className="td text-right">{money(c.amount)}</td>
                  </tr>
                ))}
              </Table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
