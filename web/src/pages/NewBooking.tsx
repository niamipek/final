import { useState } from 'react';
import { ApiError } from '../api/client';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { get, post } from '../api/client';
import type { Booking, FlightDetail, PaxType, SavedPassenger } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Alert, Button, Card, ErrorBox, Field, Input, Select, Spinner, Stepper, SummaryAside, SumRow, useToast } from '../components/ui';
import { date, money, paxLabel, time } from '../lib/format';
import { DateInput } from '../components/DateInput';

interface PaxForm {
  type: PaxType;
  fullName: string;
  dob: string;
  gender: 'MALE' | 'FEMALE';
  idNumber: string;
  accompanyingAdultIndex?: number;
  save: boolean;
}

type Errs = Record<string, string>;

const vnDay = (iso: string) => new Date(Date.parse(iso) + 7 * 3600_000).toISOString().slice(0, 10);
const dmy = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`;
function ageAt(dob: string, on: string) {
  const [by, bm, bd] = dob.split('-').map(Number);
  const [y, m, d] = on.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Tên theo giấy tờ: bỏ dấu, viết hoa, chỉ chữ cái và một dấu cách. "Nguyễn Văn Ân" → "NGUYEN VAN AN" */
export const toPassportName = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const ymdToday = () => vnDay(new Date().toISOString());
const ID_RE = /^[A-Za-z0-9]{6,20}$/;
const PHONE_RE = /^(0|\+84)(3|5|7|8|9)\d{8}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Kiểm tra trước khi gửi, cùng quy tắc với booking-service (rules.ts validatePassengers). Khóa lỗi: "<i>.<ô>". */
function validate(pax: PaxForm[], contact: { email: string; phone: string }, departures: string[]): Errs {
  const e: Errs = {};
  const today = vnDay(new Date().toISOString());
  const first = vnDay(departures[0]);
  const used = new Set<number>();
  pax.forEach((p, i) => {
    const name = toPassportName(p.fullName);
    if (name.length < 2) e[`${i}.fullName`] = 'Nhập họ tên (ít nhất 2 chữ cái)';
    else if (name.length > 60) e[`${i}.fullName`] = 'Họ tên tối đa 60 ký tự';

    if (!p.dob) e[`${i}.dob`] = 'Nhập ngày sinh đầy đủ theo dạng dd/mm/yyyy';
    else if (p.dob > today) e[`${i}.dob`] = 'Ngày sinh không được ở tương lai';
    else if (p.type === 'ADT' && ageAt(p.dob, first) < 12) e[`${i}.dob`] = `Người lớn phải từ 12 tuổi tại ngày bay ${dmy(first)}`;
    else if (p.type === 'CHD' && (ageAt(p.dob, first) < 2 || ageAt(p.dob, first) > 11)) e[`${i}.dob`] = `Trẻ em phải từ 2 đến 11 tuổi tại ngày bay ${dmy(first)}`;
    else if (p.type === 'INF') {
      const bad = departures.map(vnDay).find((day) => daysBetween(p.dob, day) < 7 || ageAt(p.dob, day) >= 2);
      if (bad) e[`${i}.dob`] = `Em bé phải từ 7 ngày đến dưới 2 tuổi tại ngày bay ${dmy(bad)} (đủ 2 tuổi thì đặt vé trẻ em)`;
    }

    const id = p.idNumber.trim();
    if (p.type === 'ADT' && !id) e[`${i}.idNumber`] = 'Người lớn bắt buộc nhập số CCCD hoặc hộ chiếu';
    else if (id && !ID_RE.test(id)) e[`${i}.idNumber`] = 'Chỉ gồm 6–20 chữ hoặc số, không dấu cách (CCCD 12 số)';

    if (p.type === 'INF') {
      const a = p.accompanyingAdultIndex;
      if (a === undefined || pax[a]?.type !== 'ADT') e[`${i}.adult`] = 'Chọn người lớn đi kèm';
      else if (used.has(a)) e[`${i}.adult`] = 'Mỗi người lớn chỉ đi kèm một em bé';
      else used.add(a);
    }
  });
  if (!EMAIL_RE.test(contact.email.trim())) e['contact.email'] = 'Email không hợp lệ';
  if (!PHONE_RE.test(contact.phone.trim())) e['contact.phone'] = 'Số điện thoại Việt Nam không hợp lệ, ví dụ 0901234567';
  return e;
}

/** Ánh xạ lỗi server "Hành khách #k (tên): …" về đúng ô. Trả về cả các lỗi không gắn được với ô nào. */
function mapServerDetails(details: unknown): { fields: Errs; rest: string[] } {
  const fields: Errs = {};
  const rest: string[] = [];
  if (!Array.isArray(details)) return { fields, rest };
  for (const raw of details) {
    if (typeof raw !== 'string') continue;
    const m = /^Hành khách #(\d+) \(.*\): (.+)$/.exec(raw);
    if (!m) {
      rest.push(raw);
      continue;
    }
    const i = Number(m[1]) - 1;
    let msg = m[2].replace(/(\d{4})-(\d{2})-(\d{2})/g, '$3/$2/$1');
    let key = 'dob';
    if (/giấy tờ/.test(msg)) key = 'idNumber';
    else if (/accompanyingAdultIndex|đi kèm/.test(msg)) {
      key = 'adult';
      if (msg.includes('accompanyingAdultIndex')) msg = 'Chọn người lớn đi kèm';
    }
    fields[`${i}.${key}`] = msg.charAt(0).toUpperCase() + msg.slice(1);
  }
  return { fields, rest };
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
  /** Đã bấm Tiếp tục ít nhất một lần: từ đó kiểm tra lại ngay khi sửa từng ô. */
  const [tried, setTried] = useState(false);
  const [serverErrs, setServerErrs] = useState<Errs>({});

  const fieldKey = (k: string) => (k === 'accompanyingAdultIndex' ? 'adult' : k);
  const update = (i: number, patch: Partial<PaxForm>) => {
    setPax((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    // Sửa ô nào thì bỏ lỗi server của ô đó.
    setServerErrs((s) => {
      const n = { ...s };
      for (const k of Object.keys(patch)) delete n[`${i}.${fieldKey(k)}`];
      return n;
    });
  };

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
  const departures = offers.map((o) => o.flight.departAt);
  const errs: Errs = { ...serverErrs, ...(tried ? validate(pax, contact, departures) : {}) };
  const errCount = Object.keys(errs).length;

  /** Cuộn tới ô sai đầu tiên và đặt con trỏ vào đó. */
  const focusFirstError = () =>
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>('[data-invalid="true"]');
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.querySelector<HTMLElement>('input, select')?.focus({ preventScroll: true });
    });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setTried(true);
    const normalized = pax.map((p) => ({ ...p, fullName: toPassportName(p.fullName) }));
    setPax(normalized);
    if (Object.keys(validate(normalized, contact, departures)).length) {
      focusFirstError();
      return;
    }
    setBusy(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    try {
      const booking = await post<Booking>('/bookings', {
        segments: legs,
        passengers: normalized.map((p) => ({
          type: p.type,
          fullName: p.fullName,
          dob: p.dob,
          gender: p.gender,
          ...(p.idNumber ? { idNumber: p.idNumber.trim() } : {}),
          ...(p.type === 'INF' ? { accompanyingAdultIndex: p.accompanyingAdultIndex } : {}),
        })),
        contact: { email: contact.email.trim(), phone: contact.phone.trim() },
      });
      // Lưu hành khách được đánh dấu (không chặn luồng nếu lỗi).
      await Promise.allSettled(
        normalized.filter((p) => p.save).map((p) => post('/users/me/saved-passengers', { type: p.type, fullName: p.fullName, dob: p.dob, gender: p.gender, ...(p.idNumber ? { idNumber: p.idNumber.trim() } : {}) })),
      );
      toast.success(`Đã giữ chỗ, mã đặt chỗ ${booking.pnr}`);
      nav(`/bookings/${booking.id}/checkout`, { replace: true });
    } catch (e) {
      const mapped = e instanceof ApiError && e.errorCode === 'INVALID_PASSENGERS' ? mapServerDetails(e.details) : null;
      if (mapped && Object.keys(mapped.fields).length) {
        setServerErrs(mapped.fields);
        if (mapped.rest.length) setErr(new Error(mapped.rest.join('. ')));
        focusFirstError();
      } else {
        setErr(e);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } finally {
      setBusy(false);
    }
  }

  const typeNo = (i: number) => pax.slice(0, i + 1).filter((x) => x.type === pax[i].type).length;
  const paxTitle = (i: number) => `${paxLabel[pax[i].type]} ${typeNo(i)}${pax[i].type === 'CHD' ? ' (2–11 tuổi)' : pax[i].type === 'INF' ? ' (dưới 2 tuổi)' : ''}`;

  return (
    <form onSubmit={submit} noValidate>
      <Stepper current={1} onGo={() => nav(-1)} />
      <div className="mb-4 space-y-2" aria-live="polite">
        <ErrorBox error={err} />
        {errCount > 0 && (
          <Alert tone="danger" title={`Còn ${errCount} ô chưa đúng.`}>
            Vui lòng sửa các ô viền đỏ bên dưới rồi bấm Tiếp tục.
          </Alert>
        )}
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
                        if (s) update(i, { fullName: toPassportName(s.fullName), dob: s.dob.slice(0, 10), gender: s.gender, idNumber: s.idNumber ?? '' });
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
                  <Field label="Họ và tên" hint="Viết in hoa không dấu (tự chuyển), ví dụ NGUYEN VAN AN" error={errs[`${i}.fullName`]}>
                    <Input
                      value={p.fullName}
                      onChange={(e) => update(i, { fullName: e.target.value.toUpperCase() })}
                      onBlur={() => update(i, { fullName: toPassportName(p.fullName) })}
                      required
                      autoComplete="name"
                      aria-invalid={!!errs[`${i}.fullName`] || undefined}
                    />
                  </Field>
                  <Field label="Ngày sinh" hint="dd/mm/yyyy" error={errs[`${i}.dob`]}>
                    <DateInput value={p.dob} onChange={(v) => update(i, { dob: v })} max={ymdToday()} required invalid={!!errs[`${i}.dob`]} />
                  </Field>
                  <Field label="Giới tính">
                    <Select value={p.gender} onChange={(e) => update(i, { gender: e.target.value as PaxForm['gender'] })}>
                      <option value="MALE">Nam</option>
                      <option value="FEMALE">Nữ</option>
                    </Select>
                  </Field>
                  <Field
                    label={p.type === 'ADT' ? 'Số CCCD hoặc hộ chiếu' : 'Số CCCD hoặc hộ chiếu (không bắt buộc)'}
                    hint="CCCD 12 số hoặc số hộ chiếu"
                    error={errs[`${i}.idNumber`]}
                  >
                    <Input
                      value={p.idNumber}
                      onChange={(e) => update(i, { idNumber: e.target.value.replace(/\s/g, '').toUpperCase() })}
                      required={p.type === 'ADT'}
                      aria-invalid={!!errs[`${i}.idNumber`] || undefined}
                    />
                  </Field>
                  {p.type === 'INF' && (
                    <Field label="Đi kèm người lớn" error={errs[`${i}.adult`]}>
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
              <Field label="Email nhận vé điện tử" error={errs['contact.email']}>
                <Input type="email" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} required autoComplete="email" />
              </Field>
              <Field label="Số điện thoại" hint="Ví dụ 0901234567" error={errs['contact.phone']}>
                <Input value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} required inputMode="tel" autoComplete="tel" />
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
