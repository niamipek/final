import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, getLookupToken, post } from '../api/client';
import type { BoardingPass, Booking, BookingSegment, ChangeQuote, Payment, RefundQuote, SearchResult, Ticket } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Badge, Button, Card, Empty, ErrorBox, Field, KV, Modal, Notice, Spinner, StatusBadge, Table, useToast } from '../components/ui';
import { bookingStatus, date, dateTime, duration, flightStatus, money, paxLabel, paymentStatus, refundStatus, time, ymd } from '../lib/format';
import { Countdown } from './Checkout';
import { DateInput } from '../components/DateInput';

/**
 * Màn 8: chi tiết booking cho chủ booking (đăng nhập) hoặc khách tra cứu bằng lookupToken (thông tin bị che).
 * B3 chi tiết, B6 vé điện tử, B8–B9 hủy và hoàn, B10–B11 check-in và boarding pass, B13–B14 + P1 đổi chuyến, P5 giao dịch.
 */
export default function BookingDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const qc = useQueryClient();
  const hasLookup = !!getLookupToken(id!);
  const q = useQuery({ queryKey: ['booking', id], queryFn: () => get<Booking>(`/bookings/${id}`, undefined, id) });
  const [modal, setModal] = useState<null | 'ticket' | 'cancel' | 'checkin' | 'boarding' | 'change'>(null);

  if (!user && !hasLookup)
    return (
      <Notice tone="amber">
        Vui lòng <Link className="link" to={`/login?next=/bookings/${id}`}>đăng nhập</Link> hoặc <Link className="link" to="/lookup">tra cứu bằng mã đặt chỗ</Link> để xem booking.
      </Notice>
    );
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  const b = q.data!;
  const masked = b.contact.phone?.includes('*');
  const owner = !!user && !masked;
  const reload = () => qc.invalidateQueries({ queryKey: ['booking', id] });
  const anyCheckedIn = b.passengers.some((p) => p.segments.some((s) => s.checkedInAt));

  return (
    <div className="space-y-5">
      <Link to={owner ? '/bookings' : '/lookup'} className="link text-sm">
        {owner ? 'Chuyến đi của tôi' : 'Quản lý đặt chỗ'}
      </Link>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2 border-b border-line pb-4">
        <div>
          <div className="text-sm text-ink-2">Mã đặt chỗ</div>
          <h1 className="font-mono text-3xl tracking-[.15em]">{b.pnr}</h1>
        </div>
        <div className="pb-1">
          <StatusBadge map={bookingStatus} value={b.status} />
        </div>
        <div className="pb-1 text-sm text-ink-2">Đặt lúc {dateTime(b.createdAt)}</div>
        {masked && <div className="w-full text-xs text-ink-muted">Bạn đang xem bằng mã tra cứu, thông tin cá nhân được che bớt. Đăng nhập để đổi hoặc hủy vé.</div>}
      </div>

      {b.status === 'PENDING_PAYMENT' && b.expiresAt && b.actions.pay && (
        <Notice tone="amber">
          Booking đang giữ chỗ, cần thanh toán trong <Countdown until={b.expiresAt} onExpire={reload} />. Hết thời gian chỗ sẽ được nhả.
        </Notice>
      )}
      {b.segments.some((s) => s.flightStatus === 'DELAYED') && (
        <Notice tone="amber">
          Chuyến bay của bạn bị thay đổi giờ. Giờ mới đã được cập nhật bên dưới.
        </Notice>
      )}
      {b.cancelReason && <Notice tone="amber">Lý do hủy: {b.cancelReason}</Notice>}
      {b.pendingChange && owner && (
        <Notice tone="amber">
          Có yêu cầu đổi chuyến chờ thanh toán {money(b.pendingChange.amount)} (hết hạn {time(b.pendingChange.expiresAt)}).{' '}
          <PayChangeButton booking={b} changeId={b.pendingChange.id} />
        </Notice>
      )}

      <div className="flex flex-wrap gap-2">
        {owner && b.actions.pay && (
          <Link to={`/bookings/${b.id}/checkout`} className="no-underline">
            <Button>
              Tiếp tục thanh toán
            </Button>
          </Link>
        )}
        {b.actions.ticket && (
          <Button variant="secondary" onClick={() => setModal('ticket')}>
            Vé điện tử
          </Button>
        )}
        {b.actions.checkin && (
          <Button onClick={() => setModal('checkin')}>
            Check-in online
          </Button>
        )}
        {anyCheckedIn && (
          <Button variant="secondary" onClick={() => setModal('boarding')}>
            Boarding pass
          </Button>
        )}
        {owner && b.actions.change && !b.pendingChange && (
          <Button variant="secondary" onClick={() => setModal('change')}>
            Đổi chuyến
          </Button>
        )}
        {owner && b.actions.cancel && (
          <Button variant="danger" onClick={() => setModal('cancel')}>
            Hủy vé
          </Button>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="min-w-0 space-y-5 lg:col-span-8">
          {b.segments.map((s) => (
            <SegmentCard key={s.id} booking={b} seg={s} />
          ))}
        </div>
        <aside className="space-y-5 lg:col-span-4">
          <Card title="Chi tiết giá">
            <KV
              numeric
              items={[
                ['Giá vé + thuế', money(b.amounts.fare)],
                ['Phí ghế', money(b.amounts.seats)],
                ['Dịch vụ bổ trợ', money(b.amounts.ancillaries)],
                ['Giảm giá', b.amounts.discount ? `−${money(b.amounts.discount)} (${b.voucherCode})` : '—'],
                ['Tổng cộng', <b className="text-lg">{money(b.amounts.total)}</b>],
                ['Đã thanh toán', money(b.amounts.paid)],
                ...(b.amounts.refund != null ? ([['Hoàn lại', money(b.amounts.refund)]] as [string, string][]) : []),
              ]}
            />
          </Card>
          <Card title="Liên hệ">
            <KV
              items={[
                ['Họ tên', b.contact.name],
                ['Email', b.contact.email],
                ['Điện thoại', b.contact.phone],
                ['Đặt lúc', dateTime(b.createdAt)],
                ...(b.confirmedAt ? ([['Xác nhận', dateTime(b.confirmedAt)]] as [string, string][]) : []),
                ...(b.cancelledAt ? ([['Hủy lúc', dateTime(b.cancelledAt)]] as [string, string][]) : []),
              ]}
            />
          </Card>
          {owner && <PaymentsCard bookingId={b.id} />}
        </aside>
      </div>

      <TicketModal open={modal === 'ticket'} onClose={() => setModal(null)} booking={b} />
      <BoardingModal open={modal === 'boarding'} onClose={() => setModal(null)} booking={b} />
      {modal === 'cancel' && <CancelModal booking={b} onClose={() => setModal(null)} onDone={reload} />}
      {modal === 'checkin' && <CheckinModal booking={b} onClose={() => setModal(null)} onDone={() => { reload(); setModal('boarding'); }} />}
      {modal === 'change' && <ChangeModal booking={b} onClose={() => setModal(null)} onDone={reload} />}
    </div>
  );
}

// ------------------------------------------------------------------ chặng bay + hành khách

function SegmentCard({ booking: b, seg: s }: { booking: Booking; seg: BookingSegment }) {
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {s.direction === 'OUT' ? 'Chuyến đi' : 'Chuyến về'} · {s.origin} → {s.destination}
          <StatusBadge map={flightStatus} value={s.flightStatus} />
        </span>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-6">
        <div>
          <div className="num text-2xl font-semibold">{time(s.departAt)}</div>
          <div className="text-xs text-ink-muted">
            {s.origin} · {date(s.departAt)}
          </div>
        </div>
        <div className="text-center text-xs text-ink-muted">
          {s.airline.name} {s.flightNo}
          <div className="my-1 h-px w-24 bg-line" />
          {duration(Math.round((new Date(s.arriveAt).getTime() - new Date(s.departAt).getTime()) / 60000))}
        </div>
        <div>
          <div className="num text-2xl font-semibold">{time(s.arriveAt)}</div>
          <div className="text-xs text-ink-muted">
            {s.destination} · {date(s.arriveAt)}
          </div>
        </div>
        <div className="ml-auto text-sm text-ink-2">
          <div>
            {s.fareFamily.name} · {s.cabin === 'BUSINESS' ? 'Thương gia' : 'Phổ thông'}
          </div>
          <div className="text-xs">
            Xách tay {s.fareRule.carryOnKg} kg · Ký gửi {s.fareRule.checkedKg ? `${s.fareRule.checkedKg} kg` : 'không bao gồm'} · {s.fareRule.refundable ? `Hoàn phí ${s.fareRule.refundFeePct}%` : 'Không hoàn'} ·{' '}
            {s.fareRule.changeable ? `Đổi phí ${money(s.fareRule.changeFee)}` : 'Không đổi'}
          </div>
          <div className="text-xs">
            Check-in online: {dateTime(s.checkin.opensAt)} – {dateTime(s.checkin.closesAt)} {s.checkin.open && <Badge tone="green">Đang mở</Badge>}
          </div>
        </div>
      </div>
      <Table head={['Hành khách', 'Loại', 'Ghế', 'Số vé', 'Dịch vụ', 'Check-in']}>
        {b.passengers.map((p) => {
          const ps = p.segments.find((x) => x.segmentId === s.id);
          return (
            <tr key={p.id}>
              <td className="td font-medium uppercase">{p.fullName}</td>
              <td className="td">{paxLabel[p.type]}</td>
              <td className="td">{ps?.seatNo ?? (p.type === 'INF' ? 'Ngồi cùng người lớn' : '—')}</td>
              <td className="td font-mono text-xs">{ps?.ticketNo ?? '—'}</td>
              <td className="td text-xs">{ps?.ancillaries.map((a) => a.name).join(', ') || '—'}</td>
              <td className="td">{ps?.checkedInAt ? <Badge tone="green">{time(ps.checkedInAt)}</Badge> : '—'}</td>
            </tr>
          );
        })}
      </Table>
    </Card>
  );
}

function PaymentsCard({ bookingId }: { bookingId: string }) {
  const q = useQuery({ queryKey: ['booking-payments', bookingId], queryFn: () => get<Payment[]>(`/payments/bookings/${bookingId}`) });
  return (
    <Card title="Giao dịch">
      {q.isLoading && <Spinner />}
      {q.data?.length === 0 && <Empty>Chưa có giao dịch</Empty>}
      <div className="space-y-3 text-sm">
        {q.data?.map((p) => (
          <div key={p.id} className="border-b border-line pb-2 last:border-0">
            <div className="flex justify-between">
              <span>{p.purpose === 'CHANGE' ? 'Đổi chuyến' : 'Đặt vé'}</span>
              <StatusBadge map={paymentStatus} value={p.status} />
            </div>
            <div className="num flex justify-between text-ink-2">
              <span className="font-mono text-xs">{p.txnRef}</span>
              <b>{money(p.amount)}</b>
            </div>
            <div className="text-xs text-ink-muted">{dateTime(p.paidAt ?? p.createdAt)}</div>
            {p.refunds?.map((r) => (
              <div key={r.id} className="mt-1 flex justify-between text-xs">
                <span>Hoàn {money(r.amount)}</span>
                <StatusBadge map={refundStatus} value={r.status} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ vé điện tử

function TicketModal({ open, onClose, booking: b }: { open: boolean; onClose: () => void; booking: Booking }) {
  const q = useQuery({ queryKey: ['ticket', b.id], queryFn: () => get<{ pnr: string; tickets: Ticket[] }>(`/bookings/${b.id}/ticket`, undefined, b.id), enabled: open });
  return (
    <Modal open={open} onClose={onClose} title={`Vé điện tử · ${b.pnr}`} wide footer={<Button variant="secondary" onClick={() => window.print()}>In vé</Button>}>
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error} />
      <div className="grid gap-3 sm:grid-cols-2">
        {q.data?.tickets.map((t) => (
          <div key={t.ticketNo + t.flightNo} className="flex gap-3 border border-line p-3">
            <img src={t.qr} alt="QR vé" className="h-28 w-28" />
            <div className="text-sm">
              <div className="font-semibold">{t.passengerName}</div>
              <div className="text-xs text-ink-muted">{paxLabel[t.type]}</div>
              <div className="mt-1 font-mono text-xs">Số vé {t.ticketNo}</div>
              <div>
                {t.flightNo} · {t.origin} → {t.destination}
              </div>
              <div className="text-ink-2">
                {time(t.departAt)} {date(t.departAt)}
              </div>
              <div className="text-xs text-ink-muted">
                {t.fareFamily} · Ghế {t.seatNo ?? '—'} · Ký gửi {t.baggage.checkedKg} kg
              </div>
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

function BoardingModal({ open, onClose, booking: b }: { open: boolean; onClose: () => void; booking: Booking }) {
  const q = useQuery({
    queryKey: ['boarding', b.id],
    queryFn: () => get<{ boardingPasses: BoardingPass[] }>(`/bookings/${b.id}/boarding-pass`, undefined, b.id),
    enabled: open,
  });
  return <BoardingPasses open={open} onClose={onClose} passes={q.data?.boardingPasses} loading={q.isLoading} error={q.error} />;
}

function BoardingPasses({ open, onClose, passes, loading, error }: { open: boolean; onClose: () => void; passes?: BoardingPass[]; loading?: boolean; error?: unknown }) {
  return (
    <Modal open={open} onClose={onClose} title="Boarding pass" wide>
      {loading && <Spinner />}
      <ErrorBox error={error} />
      <div className="grid gap-3 sm:grid-cols-2">
        {passes?.map((bp) => (
          <div key={bp.boardingPassNo} className="overflow-hidden border border-line">
            <div className="flex justify-between bg-brand px-3 py-2 text-sm text-white">
              <b>{bp.flightNo}</b>
              <span>
                {bp.origin} → {bp.destination}
              </span>
            </div>
            <div className="flex gap-3 p-3">
              {bp.qr && <img src={bp.qr} alt="QR boarding pass" className="h-28 w-28" />}
              <div className="grid flex-1 grid-cols-2 gap-1 text-sm">
                <span className="col-span-2 font-semibold">{bp.passengerName}</span>
                <span className="text-ink-muted">Ghế</span>
                <b>{bp.seatNo ?? 'INF'}</b>
                <span className="text-ink-muted">Cửa</span>
                <b>{bp.gate}</b>
                <span className="text-ink-muted">Lên máy bay</span>
                <b>{time(bp.boardingAt)}</b>
                <span className="text-ink-muted">Cất cánh</span>
                <b>{time(bp.departAt)}</b>
                <span className="col-span-2 font-mono text-xs text-ink-muted">{bp.boardingPassNo}</span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ hủy và hoàn tiền

function CancelModal({ booking: b, onClose, onDone }: { booking: Booking; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const q = useQuery({ queryKey: ['refund-quote', b.id], queryFn: () => get<RefundQuote>(`/bookings/${b.id}/refund-quote`) });
  const r = q.data;
  async function confirm() {
    setBusy(true);
    setErr(null);
    try {
      await post(`/bookings/${b.id}/cancel`);
      toast.success('Đã hủy booking, tiền hoàn đang được xử lý');
      onDone();
      onClose();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={`Hủy booking ${b.pnr}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Không hủy
          </Button>
          <Button variant="danger" loading={busy} disabled={!r} onClick={confirm}>
            Xác nhận hủy
          </Button>
        </>
      }
    >
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error || err} />
      {r && (
        <div className="space-y-3 text-sm">
          {r.rule === 'GRACE_24H' && <Notice tone="green">Bạn hủy trong 24 giờ sau khi thanh toán nên được hoàn tiền vé theo điều kiện ưu đãi.</Notice>}
          <KV
            items={[
              ['Đã thanh toán', money(r.paidAmount)],
              ['Hoàn tiền vé', money(r.fareRefund)],
              ['Hoàn thuế, phí', money(r.taxRefund)],
              ['Trừ giảm giá đã nhận', `−${money(r.discountDeducted)}`],
              ['Không hoàn (ghế, dịch vụ)', money(r.nonRefundable.seats + r.nonRefundable.ancillaries)],
              ['Số tiền được hoàn', <b className="text-lg text-success">{money(r.refundAmount)}</b>],
            ]}
          />
          <p className="text-xs text-ink-muted">Tiền hoàn về tài khoản thanh toán qua VNPay. Booking sẽ chuyển sang Đã hủy rồi Đã hoàn tiền khi xử lý xong.</p>
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ check-in

function CheckinModal({ booking: b, onClose, onDone }: { booking: Booking; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const open = b.segments.filter((s) => s.checkin.open && s.flightStatus !== 'CANCELLED');
  const [segId, setSegId] = useState(open[0]?.id ?? '');
  const notChecked = b.passengers.filter((p) => p.type !== 'INF' && !p.segments.find((x) => x.segmentId === segId)?.checkedInAt);
  const [picked, setPicked] = useState<string[]>(notChecked.map((p) => p.id));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      await post(`/bookings/${b.id}/check-in`, { segmentId: segId, passengerIds: picked }, b.id);
      toast.success('Check-in thành công, boarding pass đã gửi qua email');
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Check-in online"
      footer={
        <Button loading={busy} disabled={!segId || picked.length === 0} onClick={submit}>
          Check-in {picked.length} hành khách
        </Button>
      }
    >
      <div className="space-y-3 text-sm">
        <Field label="Chặng bay">
          <select className="input" value={segId} onChange={(e) => setSegId(e.target.value)}>
            {open.map((s) => (
              <option key={s.id} value={s.id}>
                {s.flightNo} {s.origin} → {s.destination} · {time(s.departAt)} {date(s.departAt)}
              </option>
            ))}
          </select>
        </Field>
        <div>
          <span className="label">Hành khách</span>
          {notChecked.length === 0 && <p className="text-ink-muted">Tất cả hành khách đã check-in chặng này.</p>}
          {notChecked.map((p) => (
            <label key={p.id} className="flex items-center gap-2 py-1">
              <input type="checkbox" checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} />
              {p.fullName} ({paxLabel[p.type]}) · ghế {p.segments.find((x) => x.segmentId === segId)?.seatNo ?? 'tự gán'}
            </label>
          ))}
        </div>
        <Notice>Em bé được check-in cùng người lớn đi kèm. Khách chưa chọn ghế sẽ được tự gán ghế, ưu tiên ngồi cạnh nhau.</Notice>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ đổi chuyến

function PayChangeButton({ booking: b, changeId }: { booking: Booking; changeId: string }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <Button
      size="sm"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await post<{ paymentUrl: string }>('/payments/vnpay', { bookingId: b.id, changeId });
          window.location.href = r.paymentUrl;
        } catch (e) {
          toast.error(e);
          setBusy(false);
        }
      }}
    >
      Thanh toán đổi chuyến
    </Button>
  );
}

function ChangeModal({ booking: b, onClose, onDone }: { booking: Booking; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const changeable = b.segments.filter((s) => s.fareRule.changeable && new Date(s.departAt) > new Date());
  const [segId, setSegId] = useState(changeable[0]?.id ?? '');
  const seg = b.segments.find((s) => s.id === segId)!;
  const [day, setDay] = useState(ymd(new Date(seg ? seg.departAt : Date.now())));
  const [newFlight, setNewFlight] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const count = (t: string) => b.passengers.filter((p) => p.type === t).length;

  const search = useQuery({
    queryKey: ['change-search', segId, day],
    queryFn: () =>
      get<SearchResult>('/flights/search', {
        tripType: 'ONE_WAY',
        from: seg.origin,
        to: seg.destination,
        departDate: day,
        cabin: seg.cabin,
        adults: count('ADT'),
        children: count('CHD'),
        infants: count('INF'),
      }),
    enabled: !!seg && !!day,
  });
  const quote = useQuery({
    queryKey: ['change-quote', b.id, segId, newFlight],
    queryFn: () => get<ChangeQuote>(`/bookings/${b.id}/change-quote`, { newFlightId: newFlight!, segmentId: segId }),
    enabled: !!newFlight,
  });

  async function confirm() {
    setBusy(true);
    setErr(null);
    try {
      const r = await post<{ changeId: string; status: string; amount: number }>(`/bookings/${b.id}/change`, { newFlightId: newFlight, segmentId: segId });
      if (r.status === 'PENDING_PAYMENT') {
        const pay = await post<{ paymentUrl: string }>('/payments/vnpay', { bookingId: b.id, changeId: r.changeId });
        window.location.href = pay.paymentUrl;
        return;
      }
      toast.success('Đổi chuyến thành công');
      onDone();
      onClose();
    } catch (e) {
      setErr(e);
      setBusy(false);
    }
  }

  if (!seg) return <Modal open onClose={onClose} title="Đổi chuyến"><Empty>Không có chặng nào được đổi theo điều kiện vé.</Empty></Modal>;

  return (
    <Modal
      open
      onClose={onClose}
      title="Đổi chuyến bay"
      wide
      footer={
        <Button loading={busy} disabled={!quote.data} onClick={confirm}>
          {quote.data?.amount ? `Đổi và thanh toán ${money(quote.data.amount)}` : 'Xác nhận đổi'}
        </Button>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Chặng muốn đổi">
            <select className="input" value={segId} onChange={(e) => { setSegId(e.target.value); setNewFlight(null); }}>
              {changeable.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.flightNo} {s.origin} → {s.destination} · {time(s.departAt)} {date(s.departAt)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Ngày bay mới">
            <DateInput min={ymd()} value={day} onChange={(v) => { setDay(v); setNewFlight(null); }} />
          </Field>
        </div>
        <Notice>
          Giá gói {seg.fareRule.name} đã mua: <b>{money(seg.basePrice)}</b>/người lớn (chưa thuế). Chỉ đổi được sang chuyến cùng gói có giá bằng hoặc cao hơn. Phí đổi {money(seg.fareRule.changeFee)} × số khách có ghế, cộng chênh lệch giá vé. Ghế đã chọn và check-in của chặng cũ bị hủy.
        </Notice>
        {search.isLoading && <Spinner />}
        <ErrorBox error={search.error} />
        <div className="space-y-2">
          {search.data?.outbound
            .filter((f) => f.id !== seg.flightId)
            .map((f) => {
              // Giá cùng gói trên chuyến mới; quy tắc UC33: chỉ đổi sang chuyến có giá bằng hoặc cao hơn giá đã mua.
              const price = f.fares.find((x) => x.fareFamilyCode === seg.fareFamily.code)?.price;
              const reason = price === undefined ? `Không bán gói ${seg.fareFamily.name}` : price < seg.basePrice ? 'Rẻ hơn giá đã mua, không đổi được' : null;
              return (
                <label
                  key={f.id}
                  className={`flex items-center gap-3 rounded border p-3 ${reason ? 'cursor-not-allowed border-line bg-surface text-ink-muted' : 'cursor-pointer'} ${newFlight === f.id ? 'border-brand bg-brand-tint' : !reason ? 'border-line' : ''}`}
                >
                  <input type="radio" disabled={!!reason} checked={newFlight === f.id} onChange={() => setNewFlight(f.id)} />
                  <span className="flex-1">
                    <b>{f.flightNo}</b> {f.airline.name} · <span className="num">{time(f.departAt)} – {time(f.arriveAt)}</span> · còn {f.seatsLeft} chỗ
                    {reason && <span className="block text-xs">{reason}</span>}
                  </span>
                  {price !== undefined && (
                    <span className="num text-right">
                      <b className={reason ? '' : 'text-ink'}>{money(price)}</b>
                      <span className="block text-xs text-ink-muted">
                        {price === seg.basePrice ? 'bằng giá đã mua' : price > seg.basePrice ? `+${money(price - seg.basePrice)}/người lớn` : ''}
                      </span>
                    </span>
                  )}
                </label>
              );
            })}
          {search.data && search.data.outbound.filter((f) => f.id !== seg.flightId).length === 0 && <Empty>Không có chuyến khác trong ngày này.</Empty>}
        </div>
        {quote.isLoading && <Spinner label="Đang báo giá…" />}
        <ErrorBox error={quote.error} />
        {quote.data && (
          <div className="rounded bg-surface p-3">
            <KV
              items={[
                ['Chuyến cũ', `${quote.data.oldFlight.flightNo} · ${dateTime(quote.data.oldFlight.departAt)}`],
                ['Chuyến mới', `${quote.data.newFlight.flightNo} · ${dateTime(quote.data.newFlight.departAt)}`],
                ['Chênh lệch giá vé', money(quote.data.fareDiff)],
                ['Phí đổi', money(quote.data.changeFee)],
                ['Cần thanh toán', <b className="text-brand">{money(quote.data.amount)}</b>],
              ]}
            />
            <p className="mt-2 text-xs text-ink-muted">{quote.data.note}</p>
          </div>
        )}
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
