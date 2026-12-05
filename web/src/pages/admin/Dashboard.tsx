import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get } from '../../api/client';
import { Card, ErrorBox, Field, Spinner, Stat, Table } from '../../components/ui';
import { addDays, money, ymd } from '../../lib/format';
import { DateInput } from '../../components/DateInput';

interface Revenue {
  totals: { payments: number; gross: number; bookingRevenue: number; changeRevenue: number; refunds: number; refunded: number; net: number };
  data: { period: string; payments: number; gross: number; refunded: number; net: number }[];
}
interface Sales {
  totals: { tickets: number; ticketRevenue: number; seatRevenue: number; ancillaryRevenue: number; bookings: number };
  byRoute: { route: string; tickets: number; ticketRevenue: number; seatRevenue: number; ancillaryRevenue: number }[];
}
interface LoadFactor {
  byRoute: { route: string; flights: number; sold: number; total: number; loadFactor: number }[];
  byFlight: { flightId: string; flightNo: string; route: string; departAt: string; sold: number; total: number; loadFactor: number }[];
}

const pct = (x: number) => `${(x * 100).toFixed(x < 0.01 && x > 0 ? 2 : 1)}%`;

/** Màn 12: tổng quan và báo cáo: doanh thu (P9), vé bán theo tuyến (B17), tỉ lệ lấp đầy (F20). */
export default function Dashboard() {
  const [range, setRange] = useState({ from: ymd(addDays(-30)), to: ymd(addDays(1)) });
  const revenue = useQuery({ queryKey: ['rev', range], queryFn: () => get<Revenue>('/admin/reports/revenue', { ...range, groupBy: 'day' }) });
  const sales = useQuery({ queryKey: ['sales', range], queryFn: () => get<Sales>('/admin/reports/sales', range) });
  const load = useQuery({ queryKey: ['load', range], queryFn: () => get<LoadFactor>('/admin/reports/load-factor', { from: range.from, to: ymd(addDays(30)) }) });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1>Tổng quan</h1>
        <div className="flex gap-2">
          <Field label="Từ ngày">
            <DateInput value={range.from} onChange={(v) => setRange({ ...range, from: v })} />
          </Field>
          <Field label="Đến ngày">
            <DateInput value={range.to} onChange={(v) => setRange({ ...range, to: v })} />
          </Field>
        </div>
      </div>
      <ErrorBox error={revenue.error || sales.error || load.error} />
      {(revenue.isLoading || sales.isLoading) && <Spinner />}
      {revenue.data && sales.data && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Thực thu" value={money(revenue.data.totals.net)} sub={`Thu ${money(revenue.data.totals.gross)} · hoàn ${money(revenue.data.totals.refunded)}`} />
          <Stat label="Giao dịch thành công" value={revenue.data.totals.payments} sub={`Đổi chuyến ${money(revenue.data.totals.changeRevenue)}`} />
          <Stat label="Vé đã bán" value={sales.data.totals.tickets} sub={`${sales.data.totals.bookings} booking`} />
          <Stat label="Doanh thu ghế + dịch vụ" value={money(sales.data.totals.seatRevenue + sales.data.totals.ancillaryRevenue)} sub={`Hoàn tiền: ${revenue.data.totals.refunds} lần`} />
        </div>
      )}

      {revenue.data && (
        <Card title="Thực thu theo ngày (đã trừ tiền hoàn)">
          <BarChart data={revenue.data.data.map((d) => ({ label: d.period.slice(5), value: d.net, tip: `${d.period}: thu ${money(d.gross)}, hoàn ${money(d.refunded)}, thực thu ${money(d.net)}` }))} format={money} />
        </Card>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        <Card title="Doanh thu theo tuyến">
          <Table right={[1, 2, 3, 4]} head={['Tuyến', 'Vé', 'Tiền vé', 'Ghế', 'Dịch vụ']} empty={sales.data?.byRoute.length === 0}>
            {sales.data?.byRoute.map((r) => (
              <tr key={r.route}>
                <td className="td font-medium">{r.route}</td>
                <td className="td text-right">{r.tickets}</td>
                <td className="td text-right">{money(r.ticketRevenue)}</td>
                <td className="td text-right">{money(r.seatRevenue)}</td>
                <td className="td text-right">{money(r.ancillaryRevenue)}</td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Tỉ lệ lấp đầy theo tuyến (30 ngày tới)">
          {load.isLoading && <Spinner />}
          <div className="space-y-2">
            {load.data?.byRoute
              .slice()
              .sort((a, b) => b.loadFactor - a.loadFactor)
              .map((r) => (
                <div key={r.route} className="grid grid-cols-[5rem,1fr,9rem] items-center gap-2 text-sm" title={`${r.route}: ${r.sold}/${r.total} ghế, ${r.flights} chuyến`}>
                  <span className="font-medium">{r.route}</span>
                  <div className="h-3 bg-surface-2">
                    <div className="h-3 bg-brand" style={{ width: `${Math.max(r.loadFactor * 100, r.sold ? 1 : 0)}%` }} />
                  </div>
                  <span className="num text-right text-ink-2">
                    {pct(r.loadFactor)} · {r.sold}/{r.total}
                  </span>
                </div>
              ))}
          </div>
        </Card>
      </div>

      <Card title="Chuyến bán chạy nhất">
        <Table right={[3, 4, 5]} head={['Chuyến', 'Tuyến', 'Khởi hành', 'Đã bán', 'Tổng ghế', 'Lấp đầy']}>
          {load.data?.byFlight
            .slice()
            .sort((a, b) => b.sold - a.sold)
            .slice(0, 8)
            .map((f) => (
              <tr key={f.flightId}>
                <td className="td font-medium">{f.flightNo}</td>
                <td className="td">{f.route}</td>
                <td className="td">{new Date(f.departAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</td>
                <td className="td text-right">{f.sold}</td>
                <td className="td text-right">{f.total}</td>
                <td className="td text-right">{pct(f.loadFactor)}</td>
              </tr>
            ))}
        </Table>
      </Card>
    </div>
  );
}

/** Biểu đồ cột một chuỗi: cột mảnh bo góc trên, trục 0 cố định, tooltip khi rê chuột, nhãn chỉ ở giá trị lớn nhất. */
function BarChart({ data, format }: { data: { label: string; value: number; tip: string }[]; format: (n: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!data.length) return <div className="py-8 text-sm text-ink-muted">Chưa có giao dịch trong khoảng này.</div>;
  const max = Math.max(...data.map((d) => d.value), 1);
  const min = Math.min(0, ...data.map((d) => d.value));
  const span = max - min;
  const maxIdx = data.findIndex((d) => d.value === max);
  return (
    <div className="relative">
      <div className="flex h-56 items-end gap-1 border-b border-line pt-6">
        {data.map((d, i) => (
          <div
            key={i}
            className="relative flex h-full flex-1 cursor-default items-end justify-center"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          >
            {i === maxIdx && <span className="absolute -top-5 whitespace-nowrap text-xs font-medium text-ink-2">{format(d.value)}</span>}
            <div
              className={`w-full max-w-[28px] ${d.value < 0 ? 'bg-danger' : hover === i ? 'bg-brand-hover' : 'bg-brand'}`}
              style={{ height: `${(Math.abs(d.value) / span) * 100}%`, minHeight: d.value ? 2 : 0 }}
            />
            {hover === i && (
              <div className="absolute bottom-full z-10 mb-1 w-56 rounded-md border border-line bg-white px-2 py-1.5 text-xs text-ink shadow-pop">{d.tip}</div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1 text-xs text-ink-muted">
        {data.map((d, i) => (
          <span key={i} className="flex-1 text-center">
            {data.length > 16 && i % 3 ? '' : d.label}
          </span>
        ))}
      </div>
    </div>
  );
}
