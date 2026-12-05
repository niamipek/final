import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { get } from '../api/client';
import type { Airport, FareFamilyOffer, FlightDetail, SearchFlight, SearchResult } from '../api/types';
import { Alert, Button, cx, Empty, ErrorBox, Segmented, Select, Spinner, Stepper, SummaryAside, SumRow } from '../components/ui';
import { addDays, date, duration, money, time, ymd } from '../lib/format';
import { DateInput } from '../components/DateInput';

export interface Pick {
  flightId: string;
  fareCode: string;
  flight: SearchFlight;
  fareName: string;
  price: number;
  /** Tạm tính cho cả đoàn, đã gồm thuế phí */
  total: number;
}

type Pax = { adults: number; children: number; infants: number };

const counters: [key: keyof Pax, label: string, sub: string][] = [
  ['adults', 'Người lớn', 'Từ 12 tuổi'],
  ['children', 'Trẻ em', 'Từ 2 đến 11 tuổi'],
  ['infants', 'Em bé', 'Dưới 2 tuổi, ngồi cùng người lớn'],
];

const cabinLabel = { ECONOMY: 'Phổ thông', BUSINESS: 'Thương gia' } as const;

const paxText = (p: Pax) =>
  [p.adults && `${p.adults} Người lớn`, p.children && `${p.children} Trẻ em`, p.infants && `${p.infants} Em bé`].filter(Boolean).join(', ');

/** Màn 1: tìm chuyến (F1, F2), so sánh gói giá và điều kiện vé (F3), chọn chuyến đi/về rồi sang bước nhập hành khách. */
export default function Home() {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const p = (k: string, d = '') => params.get(k) ?? d;

  const airports = useQuery({ queryKey: ['airports'], queryFn: () => get<Airport[]>('/airports'), staleTime: 600_000 });
  const cityOf = (code: string) => airports.data?.find((a) => a.code === code)?.city ?? code;

  const searched = params.has('departDate');
  const filters = { sort: p('sort', 'price'), airlines: p('airlines'), maxPrice: p('maxPrice'), departFrom: p('departFrom'), departTo: p('departTo') };
  const query = Object.fromEntries(params.entries());
  const search = useQuery({ queryKey: ['search', query], queryFn: () => get<SearchResult>('/flights/search', query), enabled: searched });

  const [out, setOut] = useState<Pick | null>(null);
  const [inb, setInb] = useState<Pick | null>(null);
  const [editing, setEditing] = useState(false);

  function setFilter(k: string, v: string) {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
  }

  const roundTrip = p('tripType') === 'ROUND_TRIP';
  const pax: Pax = { adults: Number(p('adults', '1')), children: Number(p('children', '0')), infants: Number(p('infants', '0')) };
  const ready = out && (!roundTrip || inb);

  function proceed() {
    const q = new URLSearchParams({ out: out!.flightId, outFare: out!.fareCode, adults: String(pax.adults), children: String(pax.children), infants: String(pax.infants) });
    if (inb) {
      q.set('in', inb.flightId);
      q.set('inFare', inb.fareCode);
    }
    nav(`/book?${q}`);
  }

  const airlines = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of [...(search.data?.outbound ?? []), ...(search.data?.inbound ?? [])]) m.set(f.airline.code, f.airline.name);
    return [...m];
  }, [search.data]);
  const selectedAirlines = filters.airlines ? filters.airlines.split(',') : [];

  // ------------------------------------------------------------------ trang chủ (chưa tìm)
  if (!searched)
    return (
      <div className="space-y-8">
        <section>
          <h1 className="mb-3">Tìm chuyến bay</h1>
          <SearchForm
            airports={airports.data ?? []}
            airportsError={airports.error}
            onRetryAirports={() => airports.refetch()}
            onSubmit={(next) => {
              setOut(null);
              setInb(null);
              setParams(next);
            }}
          />
        </section>
        <div className="grid gap-8 lg:grid-cols-12">
          <PopularRoutes cityOf={cityOf} className="lg:col-span-8" />
          <section className="lg:col-span-4">
            <h2 className="mb-3 text-lg">Thông tin hữu ích</h2>
            <ul className="border-t border-line text-sm">
              {[
                ['Quản lý đặt chỗ: xem vé, đổi chuyến, hủy vé', '/lookup'],
                ['Làm thủ tục trực tuyến, mở trước giờ bay 24 giờ', '/lookup'],
                ['Chuyến đi của tôi (cần đăng nhập)', '/bookings'],
                ['Đăng ký tài khoản để lưu sẵn hành khách', '/login'],
              ].map(([t, to]) => (
                <li key={t} className="border-b border-line">
                  <Link to={to} className="flex justify-between py-2.5 text-ink no-underline hover:underline">
                    {t} <span aria-hidden>›</span>
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-ink-muted">
              Hành lý xách tay và ký gửi, phí đổi và hoàn vé tùy theo gói giá. Xem bảng so sánh gói khi chọn chuyến.
            </p>
          </section>
        </div>
      </div>
    );

  // ------------------------------------------------------------------ kết quả tìm kiếm
  const outTotal = (out?.total ?? 0) + (inb?.total ?? 0);
  return (
    <div>
      <Stepper current={0} />

      {/* thanh tóm tắt tìm kiếm */}
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 border border-line bg-surface px-4 py-3">
        <div className="flex-1 text-sm">
          <b className="text-lg">
            {cityOf(p('from'))} ({p('from')}) → {cityOf(p('to'))} ({p('to')})
          </b>
          <span className="text-ink-2">
            {' '}
            · {roundTrip ? 'Khứ hồi' : 'Một chiều'} · {date(p('departDate') + 'T05:00:00Z')}
            {roundTrip && ` – ${date(p('returnDate') + 'T05:00:00Z')}`} · {paxText(pax)} · {cabinLabel[p('cabin', 'ECONOMY') as keyof typeof cabinLabel]}
          </span>
        </div>
        <Button variant="secondary" size="sm" onClick={() => setEditing(!editing)}>
          {editing ? 'Đóng' : 'Đổi tìm kiếm'}
        </Button>
      </div>
      {editing && (
        <div className="mb-6">
          <SearchForm
            airports={airports.data ?? []}
            airportsError={airports.error}
            onRetryAirports={() => airports.refetch()}
            initial={params}
            onSubmit={(next) => {
              setOut(null);
              setInb(null);
              setEditing(false);
              setParams({ ...next, sort: filters.sort });
            }}
          />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* bộ lọc */}
        <aside className="space-y-5 text-sm lg:col-span-2">
          <div>
            <h3 className="mb-2 text-sm font-semibold">Hãng bay</h3>
            {airlines.map(([code, name]) => (
              <label key={code} className="flex items-center gap-2 py-1">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--brand)]"
                  checked={selectedAirlines.includes(code)}
                  onChange={(e) => {
                    const next = e.target.checked ? [...selectedAirlines, code] : selectedAirlines.filter((c) => c !== code);
                    setFilter('airlines', next.join(','));
                  }}
                />
                {name}
              </label>
            ))}
            {selectedAirlines.length > 0 && (
              <button className="link text-xs" onClick={() => setFilter('airlines', '')}>
                Xoá lọc hãng
              </button>
            )}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold">Giờ cất cánh</h3>
            {[
              ['', '', 'Cả ngày'],
              ['00:00', '11:59', 'Buổi sáng 00:00–12:00'],
              ['12:00', '17:59', 'Buổi chiều 12:00–18:00'],
              ['18:00', '23:59', 'Buổi tối 18:00–24:00'],
            ].map(([a, b, l]) => (
              <label key={l} className="flex items-center gap-2 py-1">
                <input
                  type="radio"
                  name="slot"
                  className="h-4 w-4 accent-[var(--brand)]"
                  checked={filters.departFrom === a && filters.departTo === b}
                  onChange={() => {
                    const n = new URLSearchParams(params);
                    a ? n.set('departFrom', a) : n.delete('departFrom');
                    b ? n.set('departTo', b) : n.delete('departTo');
                    setParams(n, { replace: true });
                  }}
                />
                {l}
              </label>
            ))}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold">Giá tối đa / người lớn</h3>
            <Select value={filters.maxPrice} onChange={(e) => setFilter('maxPrice', e.target.value)}>
              <option value="">Không giới hạn</option>
              {[1_000_000, 1_500_000, 2_000_000, 3_000_000, 5_000_000].map((v) => (
                <option key={v} value={v}>
                  {money(v)}
                </option>
              ))}
            </Select>
          </div>
        </aside>

        {/* danh sách chuyến */}
        <div className="min-w-0 space-y-8 lg:col-span-7">
          {search.isLoading && <Spinner label="Đang tìm chuyến bay…" />}
          <ErrorBox error={search.error} onRetry={() => search.refetch()} />
          {search.data && (
            <>
              <FlightList
                label="Chuyến đi"
                route={`${p('from')} → ${p('to')}`}
                day={p('departDate')}
                onDay={(d) => setFilter('departDate', d)}
                flights={search.data.outbound}
                sort={filters.sort}
                onSort={(s) => setFilter('sort', s)}
                pax={pax}
                picked={out}
                onPick={setOut}
              />
              {roundTrip &&
                (out ? (
                  <FlightList
                    label="Chuyến về"
                    route={`${p('to')} → ${p('from')}`}
                    day={p('returnDate')}
                    onDay={(d) => setFilter('returnDate', d)}
                    flights={search.data.inbound ?? []}
                    sort={filters.sort}
                    onSort={(s) => setFilter('sort', s)}
                    pax={pax}
                    picked={inb}
                    onPick={setInb}
                    minDepart={out.flight.arriveAt}
                  />
                ) : (
                  <p className="border border-line px-4 py-3 text-sm text-ink-muted">Chuyến về: chọn chuyến đi trước.</p>
                ))}
            </>
          )}
        </div>

        <div className="lg:col-span-3">
          <SummaryAside
            total={outTotal ? money(outTotal) : '—'}
            totalLabel="Tạm tính"
            action={
              <Button block disabled={!ready} onClick={proceed}>
                Tiếp tục
              </Button>
            }
          >
            {[
              ['Chuyến đi', out, p('departDate')],
              ...(roundTrip ? [['Chuyến về', inb, p('returnDate')] as const] : []),
            ].map(([label, x, d]) => (
              <div key={label as string} className="border-b border-line pb-3 last:border-0">
                <div className="font-semibold">
                  {label as string} · {date((d as string) + 'T05:00:00Z')}
                </div>
                {x ? (
                  <>
                    <div className="num">
                      {(x as Pick).flight.origin} {time((x as Pick).flight.departAt)} → {(x as Pick).flight.destination} {time((x as Pick).flight.arriveAt)}
                    </div>
                    <div className="text-ink-2">
                      {(x as Pick).flight.flightNo} · {(x as Pick).fareName}
                    </div>
                    <SumRow k={paxText(pax)} v={money((x as Pick).total)} />
                  </>
                ) : (
                  <div className="text-ink-muted">Chưa chọn</div>
                )}
              </div>
            ))}
            <p className="text-xs text-ink-muted">Ghế, hành lý thêm và mã giảm giá chọn ở các bước sau.</p>
          </SummaryAside>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ ô tìm chuyến

function SearchForm({
  airports,
  airportsError,
  onRetryAirports,
  initial,
  onSubmit,
}: {
  airports: Airport[];
  airportsError?: unknown;
  onRetryAirports?: () => void;
  initial?: URLSearchParams;
  onSubmit: (q: Record<string, string>) => void;
}) {
  const g = (k: string, d: string) => initial?.get(k) ?? d;
  const [f, setF] = useState({
    tripType: g('tripType', 'ONE_WAY'),
    from: g('from', 'SGN'),
    to: g('to', 'HAN'),
    departDate: g('departDate', ymd(addDays(3))),
    returnDate: g('returnDate', ymd(addDays(6))),
    cabin: g('cabin', 'ECONOMY'),
    adults: Number(g('adults', '1')),
    children: Number(g('children', '0')),
    infants: Number(g('infants', '0')),
  });
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  const [paxOpen, setPaxOpen] = useState(false);
  const paxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!paxOpen) return;
    const h = (e: MouseEvent) => paxRef.current && !paxRef.current.contains(e.target as Node) && setPaxOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [paxOpen]);
  const same = f.from === f.to;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (same) return;
    const next: Record<string, string> = {
      tripType: f.tripType,
      from: f.from,
      to: f.to,
      departDate: f.departDate,
      cabin: f.cabin,
      adults: String(f.adults),
      children: String(f.children),
      infants: String(f.infants),
    };
    if (f.tripType === 'ROUND_TRIP') next.returnDate = f.returnDate;
    onSubmit(next);
  }

  const cell = 'flex min-w-0 flex-col justify-center border-line px-3 py-2';
  const cellLabel = 'text-xs text-ink-muted';
  const bare = 'w-full bg-transparent text-lg font-semibold text-ink outline-none disabled:text-ink-disabled';
  const airportOptions = airports.map((a) => (
    <option key={a.code} value={a.code}>
      {a.city} ({a.code})
    </option>
  ));

  return (
    <form onSubmit={submit} className="border border-line bg-white p-4">
      <div className="mb-3 flex flex-wrap items-center gap-4">
        <Segmented
          name="tripType"
          value={f.tripType}
          onChange={(v) => set('tripType', v)}
          options={[
            ['ONE_WAY', 'Một chiều'],
            ['ROUND_TRIP', 'Khứ hồi'],
          ]}
        />
        <label className="flex items-center gap-2 text-sm">
          Khoang
          <select className="h-9 rounded border border-line-strong bg-white px-2 text-sm" value={f.cabin} onChange={(e) => set('cabin', e.target.value)}>
            <option value="ECONOMY">Phổ thông</option>
            <option value="BUSINESS">Thương gia</option>
          </select>
        </label>
      </div>

      <div className="grid border border-line-strong md:grid-cols-[1fr,auto,1fr,1fr,1fr,1.2fr,auto] [&>*+*]:border-t md:[&>*+*]:border-l md:[&>*+*]:border-t-0">
        <label className={cell}>
          <span className={cellLabel}>Điểm đi</span>
          <select className={bare} value={f.from} onChange={(e) => set('from', e.target.value)}>
            {airportOptions}
          </select>
        </label>
        <button
          type="button"
          className="flex items-center justify-center px-3 text-lg text-brand hover:bg-brand-tint"
          title="Đổi chiều"
          aria-label="Đổi điểm đi và điểm đến"
          onClick={() => setF((x) => ({ ...x, from: x.to, to: x.from }))}
        >
          ⇄
        </button>
        <label className={cell}>
          <span className={cellLabel}>Điểm đến</span>
          <select className={bare} value={f.to} onChange={(e) => set('to', e.target.value)}>
            {airportOptions}
          </select>
        </label>
        <label className={cell}>
          <span className={cellLabel}>Ngày đi</span>
          <DateInput bare aria-label="Ngày đi" min={ymd()} value={f.departDate} onChange={(v) => set('departDate', v)} required />
        </label>
        <label className={cell}>
          <span className={cellLabel}>Ngày về</span>
          <DateInput
            bare
            aria-label="Ngày về"
            min={f.departDate}
            value={f.returnDate}
            disabled={f.tripType !== 'ROUND_TRIP'}
            onChange={(v) => set('returnDate', v)}
          />
        </label>
        <div ref={paxRef} className={cx(cell, 'relative')}>
          <span className={cellLabel}>Hành khách</span>
          <button type="button" className="truncate text-left text-lg font-semibold" onClick={() => setPaxOpen(!paxOpen)} aria-expanded={paxOpen}>
            {paxText(f)}
          </button>
          {paxOpen && (
            <div className="absolute left-0 top-full z-20 mt-1 w-80 rounded-md border border-line bg-white p-3 shadow-pop">
              {counters.map(([k, label, sub]) => (
                <div key={k} className="flex items-center justify-between border-b border-line py-2 last:border-0">
                  <div>
                    <div className="font-medium">{label}</div>
                    <div className="text-xs text-ink-muted">{sub}</div>
                  </div>
                  <div className="flex items-center">
                    <button
                      type="button"
                      aria-label={`Bớt ${label}`}
                      className="h-8 w-8 rounded border border-line-strong text-lg leading-none disabled:text-ink-disabled"
                      disabled={f[k] <= (k === 'adults' ? 1 : 0)}
                      onClick={() => set(k, f[k] - 1)}
                    >
                      −
                    </button>
                    <span className="num w-8 text-center font-semibold">{f[k]}</span>
                    <button
                      type="button"
                      aria-label={`Thêm ${label}`}
                      className="h-8 w-8 rounded border border-line-strong text-lg leading-none disabled:text-ink-disabled"
                      disabled={k === 'infants' ? f.infants >= f.adults : f.adults + f.children >= 9}
                      onClick={() => set(k, f[k] + 1)}
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
              <p className="mt-2 text-xs text-ink-muted">Tối đa 9 khách mỗi lần đặt. Số em bé không vượt quá số người lớn.</p>
            </div>
          )}
        </div>
        <Button type="submit" size="lg" className="h-full min-h-[48px] rounded-none px-6">
          Tìm chuyến bay
        </Button>
      </div>
      {!!airportsError && (
        <div className="mt-3">
          <ErrorBox error={airportsError} onRetry={onRetryAirports} />
        </div>
      )}
      {same && <p className="mt-2 text-xs font-medium text-danger">Điểm đi và điểm đến phải khác nhau. Chọn lại một trong hai.</p>}
    </form>
  );
}

// ------------------------------------------------------------------ chặng phổ biến (giá thật từ API)

const POPULAR: [string, string][] = [
  ['SGN', 'HAN'],
  ['HAN', 'SGN'],
  ['SGN', 'DAD'],
  ['HAN', 'DAD'],
  ['SGN', 'PQC'],
];

function PopularRoutes({ cityOf, className }: { cityOf: (c: string) => string; className?: string }) {
  const day = ymd(addDays(7));
  const results = useQueries({
    queries: POPULAR.map(([from, to]) => ({
      queryKey: ['search', { from, to, departDate: day, popular: true }],
      queryFn: () => get<SearchResult>('/flights/search', { tripType: 'ONE_WAY', from, to, departDate: day, adults: 1, cabin: 'ECONOMY', sort: 'price' }),
      staleTime: 300_000,
    })),
  });
  return (
    <section className={className}>
      <h2 className="mb-3 text-lg">Giá tốt theo chặng · {date(day + 'T05:00:00Z')}</h2>
      <table className="w-full border border-line">
        <thead>
          <tr>
            <th className="th">Chặng bay</th>
            <th className="th hidden sm:table-cell">Thời gian bay</th>
            <th className="th text-right">Giá từ / người lớn</th>
            <th className="th">
              <span className="sr-only">Thao tác</span>
            </th>
          </tr>
        </thead>
        <tbody className="num">
          {POPULAR.map(([from, to], i) => {
            const r = results[i];
            const flights = r.data?.outbound ?? [];
            const min = flights.length ? Math.min(...flights.map((f) => f.lowestPrice)) : null;
            const q = new URLSearchParams({ tripType: 'ONE_WAY', from, to, departDate: day, cabin: 'ECONOMY', adults: '1', children: '0', infants: '0', sort: 'price' });
            return (
              <tr key={from + to}>
                <td className="td">
                  <b>
                    {cityOf(from)} ({from}) → {cityOf(to)} ({to})
                  </b>
                </td>
                <td className="td hidden text-ink-2 sm:table-cell">{flights[0] ? duration(flights[0].durationMinutes) : '—'}</td>
                <td className={cx('td text-right', r.error ? 'text-ink-muted' : 'font-semibold')}>
                  {r.isLoading ? '…' : r.error ? 'Chưa tải được giá' : min != null ? money(min) : 'Không có chuyến'}
                </td>
                <td className="td text-right">
                  <Link to={`/?${q}`} className="link text-sm">
                    Xem chuyến
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {results.some((r) => r.error) && (
        <div className="mt-2">
          <ErrorBox error={results.find((r) => r.error)!.error} onRetry={() => results.forEach((r) => r.error && r.refetch())} />
        </div>
      )}
      <p className="mt-2 text-xs text-ink-muted">Giá vé gói thấp nhất, chưa gồm thuế phí. Giá có thể thay đổi theo số chỗ còn lại.</p>
    </section>
  );
}

// ------------------------------------------------------------------ danh sách chuyến

const sorts: [string, string][] = [
  ['price', 'Giá thấp nhất'],
  ['departTime', 'Cất cánh sớm nhất'],
  ['duration', 'Thời gian bay ngắn nhất'],
];

function DateStrip({ day, onDay }: { day: string; onDay: (d: string) => void }) {
  const base = new Date(day + 'T05:00:00Z');
  const today = ymd();
  const days = [-3, -2, -1, 0, 1, 2, 3].map((n) => ymd(addDays(n, base)));
  const wd = (d: string) => new Date(d + 'T05:00:00Z').toLocaleDateString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
  return (
    <div className="mb-3 flex overflow-x-auto border border-line">
      {days.map((d) => {
        const past = d < today;
        const cur = d === day;
        return (
          <button
            key={d}
            disabled={past}
            onClick={() => onDay(d)}
            className={cx(
              'num min-w-[88px] flex-1 border-b-[3px] px-2 py-2 text-sm [&+&]:border-l [&+&]:border-l-line',
              cur ? 'border-b-brand bg-brand-tint font-semibold' : 'border-b-transparent hover:bg-surface',
              past && 'cursor-not-allowed text-ink-disabled',
            )}
          >
            {wd(d)}
          </button>
        );
      })}
    </div>
  );
}

function FlightList({
  label,
  route,
  day,
  onDay,
  flights,
  sort,
  onSort,
  pax,
  picked,
  onPick,
  minDepart,
}: {
  label: string;
  route: string;
  day: string;
  onDay: (d: string) => void;
  flights: SearchFlight[];
  sort: string;
  onSort: (s: string) => void;
  pax: Pax;
  picked: Pick | null;
  onPick: (p: Pick | null) => void;
  minDepart?: string;
}) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section>
      <h2 className="mb-3 text-lg">
        {label} · {route} · {date(day + 'T05:00:00Z')}
      </h2>
      <DateStrip day={day} onDay={onDay} />
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2 border-b border-line">
        <span className="pb-2 text-sm text-ink-2">{flights.length} chuyến bay</span>
        <div className="flex gap-4">
          {sorts.map(([k, l]) => (
            <button key={k} onClick={() => onSort(k)} className={cx('-mb-px border-b-[3px] pb-2 text-sm', sort === k ? 'border-brand font-semibold' : 'border-transparent text-ink-2 hover:text-ink')}>
              {l}
            </button>
          ))}
        </div>
      </div>
      {flights.length === 0 && (
        <div className="border border-line">
          <Empty>Không có chuyến bay phù hợp ngày {date(day + 'T05:00:00Z')}. Chọn ngày khác trên dải ngày hoặc xoá bộ lọc.</Empty>
        </div>
      )}
      <div>
        {flights.map((f) => {
          const isPicked = picked?.flightId === f.id;
          const tooEarly = !!minDepart && new Date(f.departAt) <= new Date(minDepart);
          const isOpen = open === f.id;
          return (
            <div key={f.id} className={cx('-mt-px border bg-white', isPicked ? 'relative z-10 border-brand' : 'border-line')}>
              <div className="flex flex-wrap items-stretch">
                {/* hành trình */}
                <div className="min-w-[260px] flex-1 px-4 py-3">
                  <div className="flex items-center gap-3">
                    <div>
                      <div className="num text-xl font-semibold">{time(f.departAt)}</div>
                      <div className="text-sm text-ink-2">{f.origin}</div>
                    </div>
                    <div className="flex flex-1 flex-col items-center text-xs text-ink-muted">
                      <span>{duration(f.durationMinutes)}</span>
                      <div className="my-1 h-px w-full bg-line-strong" />
                      <span>Bay thẳng</span>
                    </div>
                    <div className="text-right">
                      <div className="num text-xl font-semibold">{time(f.arriveAt)}</div>
                      <div className="text-sm text-ink-2">{f.destination}</div>
                    </div>
                  </div>
                  <div className="mt-1 text-xs text-ink-muted">
                    {f.flightNo} · {f.airline.name}
                  </div>
                </div>
                {/* ô khoang */}
                <button
                  disabled={tooEarly}
                  aria-expanded={isOpen}
                  onClick={() => setOpen(isOpen ? null : f.id)}
                  className={cx(
                    'w-full border-t border-line px-4 py-3 text-left sm:w-[200px] sm:border-l sm:border-t-0',
                    'border-b-[3px] disabled:cursor-not-allowed disabled:bg-surface',
                    isOpen ? 'border-b-brand bg-brand-tint' : 'border-b-transparent hover:bg-surface',
                  )}
                >
                  <div className="text-sm text-ink-2">{cabinLabel[f.cabin]}</div>
                  {tooEarly ? (
                    <div className="text-sm text-ink-muted">Cất cánh trước khi chuyến đi hạ cánh</div>
                  ) : (
                    <>
                      <div className="text-xs text-ink-muted">từ</div>
                      <div className="num text-xl font-semibold">{money(f.lowestPrice)}</div>
                      <div className="text-xs text-ink-muted">/người lớn</div>
                      {f.seatsLeft <= 9 && <div className="text-xs font-medium text-warning">Còn {f.seatsLeft} chỗ</div>}
                    </>
                  )}
                </button>
              </div>
              {isPicked && !isOpen && (
                <div className="flex items-center gap-3 border-t border-line bg-brand-tint px-4 py-2 text-sm">
                  <span>
                    Đã chọn <b>{picked!.fareName}</b> · <span className="num">{money(picked!.total)}</span> cho {paxText(pax)}
                  </span>
                  <button className="link ml-auto text-sm" onClick={() => setOpen(f.id)}>
                    Đổi
                  </button>
                  <button className="link text-sm" onClick={() => onPick(null)}>
                    Bỏ chọn
                  </button>
                </div>
              )}
              {isOpen && (
                <FareTable
                  flight={f}
                  pax={pax}
                  selected={isPicked ? picked!.fareCode : undefined}
                  onPick={(ff) => {
                    onPick({ flightId: f.id, fareCode: ff.code, flight: f, fareName: ff.name, price: ff.price, total: ff.estimate?.total ?? ff.paxFares.ADT.total });
                    setOpen(null);
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ bảng so sánh gói (F3)

/** Bảng so sánh gói giá theo cột: mỗi gói một cột, mỗi quyền lợi một hàng. */
function FareTable({ flight, pax, selected, onPick }: { flight: SearchFlight; pax: Pax; selected?: string; onPick: (f: FareFamilyOffer) => void }) {
  const detail = useQuery({ queryKey: ['flight', flight.id, pax], queryFn: () => get<FlightDetail>(`/flights/${flight.id}`, pax) });
  if (detail.isLoading) return <div className="border-t border-line px-4"><Spinner label="Đang tải gói giá…" /></div>;
  if (detail.error) return <div className="border-t border-line p-4"><ErrorBox error={detail.error} /></div>;
  const d = detail.data!;
  const cabin = d.cabins.find((c) => c.cabin === flight.cabin);
  if (!cabin) return <Empty />;
  const fares = cabin.fareFamilies;
  const soldOut = !d.bookable || cabin.seatsLeft < pax.adults + pax.children;
  const rec = fares.length >= 3 ? fares[1].code : undefined;

  const none = (t: string) => <span className="text-ink-muted">{t}</span>;
  const rows: [string, [string, (f: FareFamilyOffer) => React.ReactNode][]][] = [
    [
      'Hành lý',
      [
        ['Hành lý xách tay', (f) => `1 kiện ${f.carryOnKg} kg`],
        ['Hành lý ký gửi', (f) => (f.checkedKg ? `1 kiện ${f.checkedKg} kg` : none('Không bao gồm'))],
      ],
    ],
    [
      'Thay đổi và hoàn vé',
      [
        ['Đổi chuyến, đổi ngày', (f) => (f.changeable ? (f.changeFee ? `Phí ${money(f.changeFee)} + chênh lệch` : 'Miễn phí, trả chênh lệch') : none('Không được đổi'))],
        ['Hoàn vé', (f) => (f.refundable ? `Phí ${f.refundFeePct}% giá vé` : none('Không hoàn (chỉ hoàn thuế)'))],
      ],
    ],
    [
      'Chỗ ngồi',
      [['Chọn chỗ ngồi trước', (f) => (f.freeSeatSelection === 'ALL' ? 'Miễn phí mọi ghế' : f.freeSeatSelection === 'STANDARD' ? 'Miễn phí ghế tiêu chuẩn' : `Có phí, từ ${money(f.standardSeatFee)}`)]],
    ],
  ];

  const head = (f: FareFamilyOffer, foot = false) => {
    const sel = selected === f.code;
    return (
      <th
        key={f.code}
        scope="col"
        className={cx(
          'min-w-[148px] border-l border-line px-3 py-3 text-center align-top font-normal',
          !foot && f.code === rec && 'border-t-[3px] border-t-brand',
          sel && 'bg-brand-tint shadow-[inset_2px_0_0_var(--brand),inset_-2px_0_0_var(--brand)]',
        )}
      >
        {!foot && (
          <>
            {f.code === rec ? <span className="mb-1 inline-block rounded bg-brand px-1.5 text-xs text-white">Được chọn nhiều</span> : <span className="mb-1 block h-4" />}
            <div className="text-lg font-semibold">{f.name}</div>
          </>
        )}
        <div className="num mt-1 text-xl font-semibold">{soldOut ? 'Hết chỗ' : money(f.price)}</div>
        <div className="text-xs text-ink-muted">/người lớn · chưa gồm thuế {money(f.paxFares.ADT.tax)}</div>
        {f.estimate && !foot && (
          <div className="num mt-1 text-xs text-ink-2">
            Tạm tính {money(f.estimate.total)} cho {paxText(pax)}
          </div>
        )}
        <Button
          size="sm"
          block
          className="mt-2"
          variant={sel ? 'primary' : 'secondary'}
          disabled={soldOut}
          aria-pressed={sel}
          aria-label={`Chọn ${f.name}, ${money(f.price)}`}
          onClick={() => onPick(f)}
        >
          {sel ? 'Đã chọn' : 'Chọn'}
        </Button>
      </th>
    );
  };

  return (
    <div className="border-t border-line">
      <div className="px-4 pt-2 text-xs text-ink-muted">
        {d.flightNo} · {d.aircraft.model} · {cabinLabel[flight.cabin]} · còn {cabin.seatsLeft} chỗ
      </div>
      <p className="px-4 pt-1 text-xs text-ink-muted lg:hidden">Vuốt ngang để xem các hạng vé khác.</p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">
            So sánh gói giá {cabinLabel[flight.cabin]}, chuyến {d.flightNo}
          </caption>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 w-[124px] border-r border-line bg-white md:w-[200px]">
                <span className="sr-only">Quyền lợi</span>
              </th>
              {fares.map((f) => head(f))}
            </tr>
          </thead>
          {rows.map(([group, items]) => (
            <tbody key={group}>
              <tr>
                <th colSpan={fares.length + 1} scope="colgroup" className="border-y border-line bg-surface px-3 py-1.5 text-left text-sm font-semibold">
                  {group}
                </th>
              </tr>
              {items.map(([k, fn]) => (
                <tr key={k} className="hover:bg-surface-2">
                  <th scope="row" className="sticky left-0 border-b border-r border-line bg-white px-3 py-2 text-left font-normal text-ink-2">
                    {k}
                  </th>
                  {fares.map((f) => (
                    <td
                      key={f.code}
                      className={cx('border-b border-l border-line px-3 py-2 text-center', selected === f.code && 'bg-brand-tint shadow-[inset_2px_0_0_var(--brand),inset_-2px_0_0_var(--brand)]')}
                    >
                      {fn(f)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
          <tfoot>
            <tr>
              <th scope="row" className="sticky left-0 border-r border-line bg-white px-3 text-left text-sm font-normal text-ink-2">
                Giá mỗi khách
              </th>
              {fares.map((f) => head(f, true))}
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="space-y-2 px-4 pb-3 pt-2">
        <p className="text-xs text-ink-muted">
          Giá cho mỗi người lớn, chưa gồm thuế phí; tạm tính đã gồm thuế phí cho cả đoàn. Phí đổi chưa gồm chênh lệch giá vé (nếu có).
          {pax.children > 0 && ` Trẻ em ${Math.round((fares[0]?.paxFares.CHD.factor ?? 0) * 100)}% giá người lớn.`}
          {pax.infants > 0 && ` Em bé ngồi cùng người lớn, ${Math.round((fares[0]?.paxFares.INF.factor ?? 0) * 100)}% giá người lớn, không tính thuế.`}
        </p>
        {soldOut && <Alert tone="warning">Chuyến này không đủ chỗ cho số khách đã chọn hoặc không còn mở bán.</Alert>}
      </div>
    </div>
  );
}
