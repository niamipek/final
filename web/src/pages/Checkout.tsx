import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, put } from '../api/client';
import type { Ancillary, Booking, BookingSegment, Seat, SeatMap as SeatMapT } from '../api/types';
import { Alert, Button, Card, cx, ErrorBox, Input, Select, Spinner, Stepper, SummaryAside, SumRow, useToast } from '../components/ui';
import { date, money, paxLabel, time } from '../lib/format';

/** Đồng hồ giữ chỗ dạng mm:ss (không nhấp nháy). */
export function Countdown({ until, onExpire }: { until: string; onExpire?: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, new Date(until).getTime() - now);
  useEffect(() => {
    if (left === 0) onExpire?.();
  }, [left === 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  return (
    <span className={cx('num font-semibold', left < 120_000 && 'text-danger')}>
      {String(m).padStart(2, '0')}:{String(s).padStart(2, '0')}
    </span>
  );
}

// Thứ tự bước theo BOOKING_STEPS: 2 Dịch vụ · 3 Chọn chỗ · 4 Thanh toán
type Step = 2 | 3 | 4;

/** Bước 3–5: dịch vụ bổ trợ + mã giảm giá (F5, B5, B12), chọn chỗ (F4, B4), thanh toán VNPay (P1). */
export default function Checkout() {
  const { id } = useParams();
  const qc = useQueryClient();
  const booking = useQuery({ queryKey: ['booking', id], queryFn: () => get<Booking>(`/bookings/${id}`) });
  const [step, setStep] = useState<Step>(2);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

  if (booking.isLoading) return <Spinner />;
  if (booking.error) return <ErrorBox error={booking.error} />;
  const b = booking.data!;
  if (b.status !== 'PENDING_PAYMENT') return <Navigate to={`/bookings/${b.id}`} replace />;

  const refresh = (nb?: Booking) => (nb ? qc.setQueryData(['booking', id], nb) : qc.invalidateQueries({ queryKey: ['booking', id] }));

  return (
    <div>
      <Stepper current={step} onGo={(i) => i >= 2 && setStep(i as Step)} />
      <div className="mb-4">
        {b.actions.pay && b.expiresAt ? (
          <Alert tone="warning">
            Mã đặt chỗ <b className="font-mono">{b.pnr}</b>. Giá và chỗ được giữ trong <Countdown until={b.expiresAt} onExpire={() => refresh()} />. Hết thời gian, đặt chỗ tự hủy.
          </Alert>
        ) : (
          <Alert tone="danger" title="Đặt chỗ đã hết thời gian giữ.">
            Vui lòng <Link to="/" className="link">tìm chuyến và đặt lại</Link>.
          </Alert>
        )}
      </div>
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          {step === 2 && <ExtrasStep booking={b} onSaved={refresh} onNext={() => setStep(3)} />}
          {step === 3 && <SeatStep booking={b} onSaved={refresh} onBack={() => setStep(2)} onNext={() => setStep(4)} />}
          {step === 4 && <PayStep booking={b} onBack={() => setStep(3)} />}
        </div>
        <div className="lg:col-span-4">
          <Summary booking={b} />
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ tóm tắt hành trình và giá

export function Summary({ booking: b }: { booking: Booking }) {
  return (
    <SummaryAside total={money(b.amounts.total)}>
      {b.segments.map((s) => (
        <div key={s.id} className="border-b border-line pb-3">
          <div className="font-semibold">
            {s.direction === 'OUT' ? 'Chuyến đi' : 'Chuyến về'} · {date(s.departAt)}
          </div>
          <div className="num">
            {s.origin} {time(s.departAt)} → {s.destination} {time(s.arriveAt)}
          </div>
          <div className="text-ink-2">
            {s.flightNo} · {s.fareFamily.name}
          </div>
        </div>
      ))}
      <div className="space-y-1">
        <SumRow k={`Giá vé, thuế phí · ${b.passengers.length} khách`} v={money(b.amounts.fare)} />
        <SumRow k="Chỗ ngồi" v={money(b.amounts.seats)} />
        <SumRow k="Dịch vụ bổ trợ" v={money(b.amounts.ancillaries)} />
        {b.amounts.discount > 0 && <SumRow k={`Giảm giá (${b.voucherCode})`} v={`−${money(b.amounts.discount)}`} />}
      </div>
    </SummaryAside>
  );
}

// ------------------------------------------------------------------ bước Dịch vụ + mã giảm giá

function ExtrasStep({ booking: b, onSaved, onNext }: { booking: Booking; onSaved: (b: Booking) => void; onNext: () => void }) {
  const toast = useToast();
  const catalog = useQuery({
    queryKey: ['ancillaries', b.segments[0].flightId],
    queryFn: () => get<Ancillary[]>('/ancillaries', { flightId: b.segments[0].flightId }),
  });
  // key = passengerId|segmentId|type → code
  const initial = () => {
    const m: Record<string, string> = {};
    for (const p of b.passengers) for (const ps of p.segments) for (const a of ps.ancillaries) m[`${p.id}|${ps.segmentId}|${a.type}`] = a.code;
    return m;
  };
  const [sel, setSel] = useState<Record<string, string>>(initial);
  const [voucher, setVoucher] = useState(b.voucherCode ?? '');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const bags = catalog.data?.filter((a) => a.type === 'BAGGAGE' && a.active) ?? [];
  const meals = catalog.data?.filter((a) => a.type === 'MEAL' && a.active) ?? [];

  async function saveExtras() {
    const items = Object.entries(sel)
      .filter(([, code]) => code)
      .map(([k, code]) => {
        const [passengerId, segmentId] = k.split('|');
        return { passengerId, segmentId, code };
      });
    if (JSON.stringify(sel) === JSON.stringify(initial())) return;
    onSaved(await put<Booking>(`/bookings/${b.id}/ancillaries`, { items }));
  }

  async function run(fn: () => Promise<void>) {
    setErr(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }

  const applyVoucher = () =>
    run(async () => {
      await saveExtras();
      const nb = await post<Booking>(`/bookings/${b.id}/voucher`, { code: voucher.trim().toUpperCase() });
      onSaved(nb);
      toast.success(`Đã áp mã, giảm ${money(nb.amounts.discount)}`);
    });

  return (
    <div className="space-y-6">
      <h1>Dịch vụ bổ trợ</h1>
      {catalog.isLoading && <Spinner />}
      <ErrorBox error={catalog.error} />
      {b.segments.map((seg) => (
        <Card key={seg.id} flush title={`${seg.direction === 'OUT' ? 'Chuyến đi' : 'Chuyến về'} · ${seg.origin} → ${seg.destination} · ${seg.flightNo}`}>
          <p className="border-b border-line px-4 py-2 text-sm text-ink-2">
            Gói {seg.fareRule.name} đã gồm xách tay {seg.fareRule.carryOnKg} kg{seg.fareRule.checkedKg ? `, ký gửi ${seg.fareRule.checkedKg} kg` : ', chưa có hành lý ký gửi'}. Mua
            trước rẻ hơn mua tại sân bay.
          </p>
          <div className="overflow-x-auto">
            <table className="min-w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">Hành khách</th>
                  <th className="th">Hành lý ký gửi thêm</th>
                  <th className="th">Suất ăn</th>
                </tr>
              </thead>
              <tbody>
                {b.passengers.map((p) => (
                  <tr key={p.id}>
                    <td className="td">
                      <div className="font-medium">{p.fullName}</div>
                      <div className="text-xs text-ink-muted">{paxLabel[p.type]}</div>
                    </td>
                    <td className="td min-w-[200px]">
                      <Select
                        aria-label={`Hành lý thêm cho ${p.fullName}`}
                        value={sel[`${p.id}|${seg.id}|BAGGAGE`] ?? ''}
                        disabled={p.type === 'INF'}
                        onChange={(e) => setSel({ ...sel, [`${p.id}|${seg.id}|BAGGAGE`]: e.target.value })}
                      >
                        <option value="">{p.type === 'INF' ? 'Không áp dụng cho em bé' : 'Không mua'}</option>
                        {bags.map((a) => (
                          <option key={a.code} value={a.code}>
                            {a.name} · {money(a.price)}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="td min-w-[200px]">
                      <Select aria-label={`Suất ăn cho ${p.fullName}`} value={sel[`${p.id}|${seg.id}|MEAL`] ?? ''} onChange={(e) => setSel({ ...sel, [`${p.id}|${seg.id}|MEAL`]: e.target.value })}>
                        <option value="">Không chọn</option>
                        {meals.map((a) => (
                          <option key={a.code} value={a.code}>
                            {a.name} · {money(a.price)}
                          </option>
                        ))}
                      </Select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ))}

      <Card title="Mã giảm giá">
        <div className="flex max-w-md gap-2">
          <Input aria-label="Mã giảm giá" value={voucher} onChange={(e) => setVoucher(e.target.value)} placeholder="GIAM10" className="font-mono uppercase" />
          <Button variant="secondary" loading={busy} disabled={!voucher.trim()} onClick={applyVoucher}>
            Áp dụng
          </Button>
        </div>
        {b.voucherCode ? (
          <p className="mt-2 text-sm text-success">
            Đang áp mã <b className="font-mono">{b.voucherCode}</b>: giảm <span className="num">{money(b.amounts.discount)}</span>. Mã chỉ áp trên tiền vé và thuế.
          </p>
        ) : (
          <p className="mt-2 text-xs text-ink-muted">Mã chỉ áp trên tiền vé và thuế, không áp cho chỗ ngồi và dịch vụ.</p>
        )}
      </Card>

      <ErrorBox error={err} />
      <div className="flex justify-end">
        <Button loading={busy} onClick={() => run(async () => (await saveExtras(), onNext()))}>
          Tiếp tục: chọn chỗ
        </Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ bước Chọn chỗ

function seatFeeFor(seat: Seat, seg: BookingSegment) {
  const rule = seg.fareRule;
  if (rule.freeSeatSelection === 'ALL') return 0;
  if (seat.seatType === 'STANDARD') return rule.freeSeatSelection === 'STANDARD' ? 0 : rule.standardSeatFee;
  return seat.extraFee;
}

function SeatStep({ booking: b, onSaved, onBack, onNext }: { booking: Booking; onSaved: (b: Booking) => void; onBack: () => void; onNext: () => void }) {
  const [segIdx, setSegIdx] = useState(0);
  const seg = b.segments[segIdx];
  const seated = b.passengers.filter((p) => p.type !== 'INF');
  const current = () => Object.fromEntries(seated.map((p) => [p.id, p.segments.find((s) => s.segmentId === seg.id)?.seatNo ?? null]));
  const [sel, setSel] = useState<Record<string, string | null>>(current);
  const [activePax, setActivePax] = useState(seated[0]?.id);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    setSel(current());
    setActivePax(seated[0]?.id);
  }, [segIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  const map = useQuery({ queryKey: ['seats', seg.flightId], queryFn: () => get<SeatMapT>(`/flights/${seg.flightId}/seats`) });
  const mine = new Set(Object.values(current()).filter(Boolean) as string[]);
  const seatsOfCabin = map.data?.seats.filter((s) => s.cabin === seg.cabin) ?? [];

  async function save(goNext: boolean) {
    setErr(null);
    setBusy(true);
    try {
      const selections = Object.entries(sel)
        .filter(([, seatNo]) => seatNo)
        .map(([passengerId, seatNo]) => ({ segmentId: seg.id, passengerId, seatNo: seatNo! }));
      const changed = JSON.stringify(sel) !== JSON.stringify(current());
      if (changed) {
        const nb = await put<Booking>(`/bookings/${b.id}/seats`, selections.length ? { selections } : { selections: [], clearSegmentIds: [seg.id] });
        onSaved(nb);
        map.refetch();
        toast.success('Đã lưu chỗ ngồi');
      }
      if (goNext) {
        if (segIdx < b.segments.length - 1) setSegIdx(segIdx + 1);
        else onNext();
      }
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }

  const freeText =
    seg.fareRule.freeSeatSelection === 'ALL'
      ? 'miễn phí mọi ghế'
      : seg.fareRule.freeSeatSelection === 'STANDARD'
        ? 'miễn phí ghế tiêu chuẩn; ghế phía trước và lối thoát hiểm có phí'
        : `ghế tiêu chuẩn ${money(seg.fareRule.standardSeatFee)}, ghế phía trước và lối thoát hiểm có phí`;

  return (
    <div className="space-y-4">
      <h1>Chọn chỗ ngồi</h1>
      {b.segments.length > 1 && (
        <div className="flex gap-4 border-b border-line">
          {b.segments.map((s, i) => (
            <button
              key={s.id}
              onClick={() => setSegIdx(i)}
              className={cx('-mb-px border-b-[3px] py-2 text-sm', i === segIdx ? 'border-brand font-semibold' : 'border-transparent text-ink-2')}
            >
              {s.direction === 'OUT' ? 'Chuyến đi' : 'Chuyến về'} · {s.origin} → {s.destination}
            </button>
          ))}
        </div>
      )}
      <p className="text-sm text-ink-2">
        {seg.flightNo} · gói {seg.fareRule.name}: {freeText}. Không chọn chỗ thì hệ thống tự xếp ghế khi làm thủ tục.
      </p>

      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr),auto]">
        {/* danh sách hành khách */}
        <div>
          <ul className="border border-line">
            {seated.map((p, i) => {
              const seatNo = sel[p.id];
              const seat = seatsOfCabin.find((s) => s.seatNo === seatNo);
              return (
                <li key={p.id} className="-mt-px border-t border-line first:mt-0 first:border-t-0">
                  <button
                    onClick={() => setActivePax(p.id)}
                    className={cx('w-full border-l-[3px] px-3 py-2 text-left text-sm', activePax === p.id ? 'border-l-brand bg-brand-tint' : 'border-l-transparent hover:bg-surface')}
                  >
                    <div className="font-medium">
                      {i + 1}. {p.fullName}
                    </div>
                    <div className="num text-xs text-ink-2">
                      {paxLabel[p.type]} · {seatNo ? `Ghế ${seatNo} · ${seat ? (seatFeeFor(seat, seg) ? money(seatFeeFor(seat, seg)) : 'Miễn phí') : ''}` : 'Chưa chọn'}
                    </div>
                  </button>
                  {seatNo && (
                    <button className="link mb-2 ml-4 text-xs" onClick={() => setSel({ ...sel, [p.id]: null })}>
                      Bỏ chọn ghế
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-ink-muted">Hành khách ngồi hàng lối thoát hiểm phải từ 15 tuổi và có khả năng hỗ trợ khi khẩn cấp. Trẻ em không được chọn hàng này.</p>
        </div>

        {/* sơ đồ */}
        <div>
          {map.isLoading && <Spinner />}
          <ErrorBox error={map.error} />
          {map.data && (
            <SeatMap
              seats={seatsOfCabin}
              taken={(s) => s.status !== 'AVAILABLE' && !mine.has(s.seatNo)}
              selected={sel}
              activePax={activePax}
              fee={(s) => seatFeeFor(s, seg)}
              onPick={(seatNo) => {
                if (!activePax) return;
                const next = { ...sel };
                for (const k of Object.keys(next)) if (next[k] === seatNo) next[k] = null;
                next[activePax] = seatNo;
                setSel(next);
                const nextPax = seated.find((p) => !next[p.id]);
                if (nextPax) setActivePax(nextPax.id);
              }}
              labelOf={(seatNo) => {
                const pid = Object.keys(sel).find((k) => sel[k] === seatNo);
                return pid ? seated.findIndex((p) => p.id === pid) + 1 : null;
              }}
            />
          )}
        </div>
      </div>

      <ErrorBox error={err} />
      <div className="flex justify-between gap-2">
        <Button variant="ghost" onClick={onBack}>
          Quay lại dịch vụ
        </Button>
        <Button loading={busy} onClick={() => save(true)}>
          {segIdx < b.segments.length - 1 ? 'Lưu và chọn chỗ chuyến về' : 'Tiếp tục: thanh toán'}
        </Button>
      </div>
    </div>
  );
}

const zoneName = { FRONT: 'Ghế phía trước', EXIT: 'Lối thoát hiểm · Chỗ để chân rộng', STANDARD: 'Ghế tiêu chuẩn' } as const;

/** Sơ đồ ghế: ô vuông 32px bo 2px; phân loại ghế bằng hàng tiêu đề vùng thay vì màu. */
export function SeatMap({
  seats,
  taken,
  selected,
  activePax,
  fee,
  onPick,
  labelOf,
}: {
  seats: Seat[];
  taken: (s: Seat) => boolean;
  selected: Record<string, string | null>;
  activePax?: string;
  fee: (s: Seat) => number;
  onPick: (seatNo: string) => void;
  labelOf: (seatNo: string) => number | null;
}) {
  const rows = useMemo(() => {
    const m = new Map<number, Seat[]>();
    for (const s of seats) m.set(s.row, [...(m.get(s.row) ?? []), s]);
    return [...m].sort((a, b) => a[0] - b[0]);
  }, [seats]);
  const letters = useMemo(() => [...new Set(seats.map((s) => s.seatNo.replace(/\d+/, '')))].sort(), [seats]);
  const aisleAfter = letters[Math.ceil(letters.length / 2) - 1];
  const chosen = new Set(Object.values(selected).filter(Boolean));

  // Gom các hàng liên tiếp cùng loại ghế thành vùng
  const zones = useMemo(() => {
    const out: { type: Seat['seatType']; rows: [number, Seat[]][] }[] = [];
    for (const r of rows) {
      const type = r[1][0]?.seatType ?? 'STANDARD';
      const last = out[out.length - 1];
      if (last && last.type === type) last.rows.push(r);
      else out.push({ type, rows: [r] });
    }
    return out;
  }, [rows]);

  const cellW = 'w-8';
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-4 text-xs text-ink-2">
        <span className="flex items-center gap-1">
          <span className="h-4 w-4 rounded border border-line-strong bg-white" /> Trống
        </span>
        <span className="flex items-center gap-1">
          <span className="h-4 w-4 rounded bg-brand" /> Đang chọn
        </span>
        <span className="flex items-center gap-1">
          <span className="flex h-4 w-4 items-center justify-center rounded bg-surface-2 text-[12px] leading-none text-ink-muted">×</span> Đã có người
        </span>
      </div>
      <div className="overflow-x-auto border border-line">
        <table className="mx-auto border-separate border-spacing-1">
          <thead>
            <tr>
              {letters.map((l) => (
                <Fragment key={l}>
                  <th className={cx(cellW, 'text-xs font-semibold text-ink-muted')}>{l}</th>
                  {l === aisleAfter && <th className="w-6" />}
                </Fragment>
              ))}
            </tr>
          </thead>
          {zones.map((z, zi) => {
            const first = z.rows[0][0];
            const last = z.rows[z.rows.length - 1][0];
            const sample = z.rows[0][1][0];
            const f = sample ? fee(sample) : 0;
            return (
              <tbody key={zi}>
                <tr>
                  <th colSpan={letters.length + 1} className="border-b border-line bg-surface px-2 py-1 text-left text-xs font-semibold text-ink-2">
                    Hàng {first === last ? first : `${first}–${last}`} · {zoneName[z.type] ?? z.type} · <span className="num">{f ? `${money(f)}/ghế` : 'Miễn phí với gói của bạn'}</span>
                  </th>
                </tr>
                {z.rows.map(([row, rs]) => (
                  <tr key={row}>
                    {letters.map((l) => {
                      const s = rs.find((x) => x.seatNo === `${row}${l}`);
                      const aisle = l === aisleAfter && <td className="num w-6 text-center text-xs text-ink-muted">{row}</td>;
                      if (!s)
                        return (
                          <Fragment key={l}>
                            <td className={cellW} />
                            {aisle}
                          </Fragment>
                        );
                      const isTaken = taken(s);
                      const isChosen = chosen.has(s.seatNo);
                      const sf = fee(s);
                      return (
                        <Fragment key={l}>
                          <td className="p-0">
                            <button
                              type="button"
                              disabled={isTaken || !activePax}
                              aria-label={`Ghế ${s.seatNo}, ${zoneName[s.seatType] ?? ''}, ${sf ? money(sf) : 'miễn phí'}${isTaken ? ', đã có người' : ''}`}
                              aria-pressed={isChosen}
                              title={`${s.seatNo} · ${sf ? money(sf) : 'Miễn phí'}`}
                              onClick={() => onPick(s.seatNo)}
                              className={cx(
                                'h-8 w-8 rounded border text-sm font-semibold',
                                isChosen
                                  ? 'border-brand bg-brand text-white'
                                  : isTaken
                                    ? 'cursor-not-allowed border-surface-2 bg-surface-2 text-ink-muted'
                                    : 'border-line-strong bg-white hover:border-brand hover:bg-brand-tint',
                              )}
                            >
                              {isChosen ? labelOf(s.seatNo) : isTaken ? '×' : ''}
                            </button>
                          </td>
                          {aisle}
                        </Fragment>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            );
          })}
        </table>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ bước Thanh toán

function PayStep({ booking: b, onBack }: { booking: Booking; onBack: () => void }) {
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [agree, setAgree] = useState(false);
  async function pay() {
    setErr(null);
    setBusy(true);
    try {
      const r = await post<{ paymentUrl: string }>('/payments/vnpay', { bookingId: b.id });
      window.location.href = r.paymentUrl;
    } catch (e) {
      setErr(e);
      setBusy(false);
    }
  }
  return (
    <div className="space-y-6">
      <h1>Thanh toán</h1>
      <Card flush title="Hành khách và dịch vụ">
        <div className="overflow-x-auto">
          <table className="min-w-full border-collapse">
            <thead>
              <tr>
                <th className="th">Họ tên</th>
                <th className="th">Loại</th>
                {b.segments.map((s) => (
                  <th key={s.id} className="th">
                    {s.origin} → {s.destination}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.passengers.map((p) => (
                <tr key={p.id}>
                  <td className="td font-medium uppercase">{p.fullName}</td>
                  <td className="td">{paxLabel[p.type]}</td>
                  {b.segments.map((s) => {
                    const ps = p.segments.find((x) => x.segmentId === s.id);
                    return (
                      <td key={s.id} className="td text-ink-2">
                        Ghế {ps?.seatNo ?? 'tự xếp'}
                        {ps?.ancillaries.length ? ` · ${ps.ancillaries.map((a) => a.name).join(', ')}` : ''}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-4 py-2 text-sm text-ink-2">
          Liên hệ: {b.contact.email} · {b.contact.phone}
        </p>
      </Card>

      <section>
        <h2 className="mb-2 text-lg">Phương thức thanh toán</h2>
        <label className="flex cursor-pointer items-start gap-3 border border-brand bg-brand-tint px-4 py-3">
          <input type="radio" checked readOnly className="mt-1 h-4 w-4 accent-[var(--brand)]" />
          <div className="text-sm">
            <div className="font-semibold">Thẻ ATM nội địa / Internet Banking / QR qua VNPay</div>
            <div className="text-ink-2">Bạn được chuyển sang cổng VNPay (môi trường sandbox), thanh toán xong sẽ quay lại trang kết quả.</div>
            <div className="mt-2 text-xs text-ink-2">
              Thẻ thử nghiệm: ngân hàng NCB · số thẻ <span className="font-mono">9704198526191432198</span> · chủ thẻ NGUYEN VAN A · ngày phát hành 07/15 · OTP 123456
            </div>
          </div>
        </label>
      </section>

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--brand)]" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
        <span>Tôi đã kiểm tra thông tin hành khách và đồng ý với điều kiện giá vé của các gói đã chọn.</span>
      </label>

      <ErrorBox error={err} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" onClick={onBack}>
          Quay lại chọn chỗ
        </Button>
        <div className="text-right">
          <Button size="lg" loading={busy} onClick={pay} disabled={!b.actions.pay || !agree}>
            Thanh toán {money(b.amounts.total)}
          </Button>
          <p className="mt-1 text-xs text-ink-muted">Giao dịch được xử lý bởi đối tác thanh toán VNPay.</p>
        </div>
      </div>
      <p className="text-xs text-ink-muted">
        Muốn thanh toán sau? Đặt chỗ nằm trong{' '}
        <Link className="link" to="/bookings">
          Chuyến đi của tôi
        </Link>{' '}
        cho tới khi hết thời gian giữ chỗ.
      </p>
    </div>
  );
}
