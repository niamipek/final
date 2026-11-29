import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { get, post } from '../api/client';
import type { Booking, FlightDetail, PaxType, SavedPassenger } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Alert, Button, Card, ErrorBox, Field, Input, Select, Spinner, Stepper, SummaryAside, SumRow, useToast } from '../components/ui';
import { date, money, paxLabel, time } from '../lib/format';

interface PaxForm {
  type: PaxType;
  fullName: string;
  dob: string;
  gender: 'MALE' | 'FEMALE';
  idNumber: string;
  accompanyingAdultIndex?: number;
  save: boolean;
}

/** Màn 3: nhập hành khách và liên hệ, tạo booking giữ chỗ 15 phút (B1); chọn nhanh từ hành khách lưu sẵn (A8). */
export default function NewBooking() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const counts = { adults: Number(params.get('adults') || 1), children: Number(params.get('children') || 0), infants: Number(params.get('infants') || 0) };
  const legs = [
    { flightId: params.get('out')!, fareFamilyCode: params.get('outFare')!, direction: 'OUT' as const },
    ...(params.get('in') ? [{ flightId: params.get('in')!, fareFamilyCode: params.get('inFare')!, direction: 'IN' as const }] : []),
  ];

  const flights = useQueries({
    queries: legs.map((l) => ({ queryKey: ['flight', l.flightId, counts], queryFn: () => get<FlightDetail>(`/flights/${l.flightId}`, counts) })),
  });
  const saved = useQuery({ queryKey: ['saved-passengers'], queryFn: () => get<SavedPassenger[]>('/users/me/saved-passengers') });

  const initial: PaxForm[] = [
    ...Array.from({ length: counts.adults }, () => ({ type: 'ADT' as const })),
    ...Array.from({ length: counts.children }, () => ({ type: 'CHD' as const })),
    ...Array.from({ length: counts.infants }, (_, i) => ({ type: 'INF' as const, accompanyingAdultIndex: i })),
  ].map((p, i) => ({ fullName: i === 0 ? (user?.fullName ?? '') : '', dob: '', gender: 'MALE' as const, idNumber: '', save: false, ...p }));

  const [pax, setPax] = useState<PaxForm[]>(initial);
  const [contact, setContact] = useState({ email: user?.email ?? '', phone: user?.phone ?? '' });
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const update = (i: number, patch: Partial<PaxForm>) => setPax((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  if (!legs[0].flightId) return <ErrorBox error={new Error('Thiếu thông tin chuyến bay, vui lòng tìm chuyến lại')} />;
  if (flights.some((f) => f.isLoading)) return <Spinner />;
  const flightErr = flights.find((f) => f.error)?.error;
  if (flightErr) return <ErrorBox error={flightErr} />;

  const offers = legs.map((l, i) => {
    const d = flights[i].data!;
    const ff = d.cabins.flatMap((c) => c.fareFamilies).find((x) => x.code === l.fareFamilyCode)!;
    return { leg: l, flight: d, fare: ff };
  });
  const total = offers.reduce((s, o) => s + (o.fare?.estimate?.total ?? 0), 0);
  const adultIdx = pax.map((p, i) => (p.type === 'ADT' ? i : -1)).filter((i) => i >= 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    try {
      const booking = await post<Booking>('/bookings', {
        segments: legs,
        passengers: pax.map((p) => ({
          type: p.type,
          fullName: p.fullName.trim(),
          dob: p.dob,
          gender: p.gender,
          ...(p.idNumber ? { idNumber: p.idNumber.trim() } : {}),
          ...(p.type === 'INF' ? { accompanyingAdultIndex: p.accompanyingAdultIndex } : {}),
        })),
        contact,
      });
      // Lưu hành khách được đánh dấu (không chặn luồng nếu lỗi).
      await Promise.allSettled(
        pax.filter((p) => p.save).map((p) => post('/users/me/saved-passengers', { type: p.type, fullName: p.fullName.trim(), dob: p.dob, gender: p.gender, ...(p.idNumber ? { idNumber: p.idNumber } : {}) })),
      );
      toast.success(`Đã giữ chỗ, mã đặt chỗ ${booking.pnr}`);
      nav(`/bookings/${booking.id}/checkout`, { replace: true });
    } catch (e) {
      setErr(e);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  }

  const typeNo = (i: number) => pax.slice(0, i + 1).filter((x) => x.type === pax[i].type).length;
  const paxTitle = (i: number) => `${paxLabel[pax[i].type]} ${typeNo(i)}${pax[i].type === 'CHD' ? ' (2–11 tuổi)' : pax[i].type === 'INF' ? ' (dưới 2 tuổi)' : ''}`;

  return (
    <form onSubmit={submit}>
      <Stepper current={1} onGo={() => nav(-1)} />
      <div className="mb-4 space-y-2" aria-live="polite">
        <ErrorBox error={err} />
        {busy && <Alert tone="info">Đang giữ chỗ với hệ thống chuyến bay. Việc này thường mất 1–2 giây, khi hệ thống bận có thể tới 10 giây. Vui lòng không đóng trang.</Alert>}
      </div>
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          <h1>Thông tin hành khách</h1>
          <p className="text-sm text-ink-2">Nhập họ tên đúng như trên CCCD hoặc hộ chiếu. Tên sai có thể bị từ chối lên máy bay.</p>
          {pax.map((p, i) => {
            const matching = saved.data?.filter((s) => s.type === p.type) ?? [];
            return (
              <Card
                key={i}
                title={paxTitle(i)}
                actions={
                  matching.length > 0 && (
                    <Select
                      className="h-8 w-56 text-sm"
                      aria-label="Chọn từ hành khách đã lưu"
                      value=""
                      onChange={(e) => {
                        const s = matching.find((x) => x.id === e.target.value);
                        if (s) update(i, { fullName: s.fullName, dob: s.dob.slice(0, 10), gender: s.gender, idNumber: s.idNumber ?? '' });
                      }}
                    >
                      <option value="">Chọn từ hành khách đã lưu…</option>
                      {matching.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.fullName}
                        </option>
                      ))}
                    </Select>
                  )
                }
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Họ và tên" hint="Đúng như trên giấy tờ tùy thân, ví dụ NGUYEN VAN AN">
                    <Input value={p.fullName} onChange={(e) => update(i, { fullName: e.target.value })} required autoComplete="name" />
                  </Field>
                  <Field label="Ngày sinh">
                    <Input type="date" value={p.dob} onChange={(e) => update(i, { dob: e.target.value })} required />
                  </Field>
                  <Field label="Giới tính">
                    <Select value={p.gender} onChange={(e) => update(i, { gender: e.target.value as PaxForm['gender'] })}>
                      <option value="MALE">Nam</option>
                      <option value="FEMALE">Nữ</option>
                    </Select>
                  </Field>
                  <Field label={p.type === 'ADT' ? 'Số CCCD hoặc hộ chiếu' : 'Số CCCD hoặc hộ chiếu (không bắt buộc)'} hint="6–20 chữ hoặc số">
                    <Input value={p.idNumber} onChange={(e) => update(i, { idNumber: e.target.value })} required={p.type === 'ADT'} pattern="[A-Za-z0-9]{6,20}" title="6–20 chữ hoặc số" />
                  </Field>
                  {p.type === 'INF' && (
                    <Field label="Đi kèm người lớn">
                      <Select value={p.accompanyingAdultIndex} onChange={(e) => update(i, { accompanyingAdultIndex: Number(e.target.value) })}>
                        {adultIdx.map((ai) => (
                          <option key={ai} value={ai}>
                            {paxTitle(ai)} {pax[ai].fullName && `(${pax[ai].fullName})`}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  )}
                </div>
                <label className="mt-4 flex items-center gap-2 text-sm text-ink-2">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--brand)]" checked={p.save} onChange={(e) => update(i, { save: e.target.checked })} /> Lưu hành khách này cho lần
                  sau
                </label>
              </Card>
            );
          })}
          <Card title="Thông tin liên hệ">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Email nhận vé điện tử">
                <Input type="email" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} required autoComplete="email" />
              </Field>
              <Field label="Số điện thoại" hint="Ví dụ 0901234567">
                <Input value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} required pattern="(0|\+84)(3|5|7|8|9)\d{8}" autoComplete="tel" />
              </Field>
            </div>
          </Card>
          <p className="text-sm text-ink-2">Bấm Tiếp tục để giữ chỗ trong 15 phút. Dịch vụ bổ trợ, chỗ ngồi và thanh toán chọn ở các bước sau.</p>
        </div>

        <div className="lg:col-span-4">
          <SummaryAside
            total={money(total)}
            totalLabel="Tạm tính"
            action={
              <Button type="submit" block loading={busy}>
                Tiếp tục
              </Button>
            }
          >
            {offers.map(({ leg, flight, fare }) => (
              <div key={leg.direction} className="border-b border-line pb-3">
                <div className="font-semibold">
                  {leg.direction === 'OUT' ? 'Chuyến đi' : 'Chuyến về'} · {date(flight.departAt)}
                </div>
                <div className="num">
                  {flight.origin} {time(flight.departAt)} → {flight.destination} {time(flight.arriveAt)}
                </div>
                <div className="text-ink-2">
                  {flight.flightNo} · {fare?.name}
                </div>
                {fare?.estimate?.lines.map((l) => (
                  <SumRow key={l.type} k={`${paxLabel[l.type]} × ${l.count}`} v={money(l.subtotal)} />
                ))}
              </div>
            ))}
          </SummaryAside>
        </div>
      </div>
    </form>
  );
}
