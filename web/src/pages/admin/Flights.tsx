import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, patch, post, put } from '../../api/client';
import type { Airport, FareRule, FlightStatus, Paged } from '../../api/types';
import { Button, Card, ErrorBox, Field, Input, KV, Modal, Notice, Pagination, Select, Spinner, StatusBadge, Table, Tabs, useToast } from '../../components/ui';
import { dateTime, flightStatus, fromLocalInput, money, toLocalInput } from '../../lib/format';

interface Airline {
  id: string;
  code: string;
  name: string;
  ticketPrefix: string;
}
interface Aircraft {
  id: string;
  registration: string;
  model: string;
  airlineId: string;
}
interface Inventory {
  cabin: string;
  total: number;
  held: number;
  sold: number;
}
interface AdminFlight {
  id: string;
  flightNo: string;
  airlineId: string;
  aircraftId: string;
  originCode: string;
  destinationCode: string;
  departAt: string;
  arriveAt: string;
  status: FlightStatus;
  airline: Airline;
  aircraft?: Aircraft;
  inventory: Inventory[];
  fares?: { fareFamilyCode: string; price: number; active: boolean; fareFamily: FareRule }[];
}

export const useCatalog = () => ({
  airports: useQuery({ queryKey: ['adm-airports'], queryFn: () => get<Airport[]>('/admin/airports'), staleTime: 300_000 }),
  airlines: useQuery({ queryKey: ['adm-airlines'], queryFn: () => get<Airline[]>('/admin/airlines'), staleTime: 300_000 }),
  aircrafts: useQuery({ queryKey: ['adm-aircrafts'], queryFn: () => get<Aircraft[]>('/admin/aircrafts'), staleTime: 300_000 }),
  fareFamilies: useQuery({ queryKey: ['adm-fare-families'], queryFn: () => get<FareRule[]>('/admin/fare-families'), staleTime: 300_000 }),
});

/** Màn 13: chuyến bay (F12–F14, F17): lọc, tạo, sửa giờ, đặt giá theo gói, đổi trạng thái DELAYED / CANCELLED. */
export default function Flights() {
  const [filter, setFilter] = useState({ date: '', from: '', to: '', status: '' });
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const cat = useCatalog();
  const q = useQuery({ queryKey: ['adm-flights', filter, page], queryFn: () => get<Paged<AdminFlight>>('/admin/flights', { ...filter, page, limit: 20 }) });
  const set = (k: keyof typeof filter, v: string) => {
    setFilter({ ...filter, [k]: v });
    setPage(1);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1>Chuyến bay</h1>
        <Button onClick={() => setCreating(true)}>
          Tạo chuyến bay
        </Button>
      </div>
      <Card>
        <div className="mb-3 grid gap-2 sm:grid-cols-4">
          <Field label="Ngày bay">
            <Input type="date" value={filter.date} onChange={(e) => set('date', e.target.value)} />
          </Field>
          <Field label="Điểm đi">
            <Select value={filter.from} onChange={(e) => set('from', e.target.value)}>
              <option value="">Tất cả</option>
              {cat.airports.data?.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.city}</option>)}
            </Select>
          </Field>
          <Field label="Điểm đến">
            <Select value={filter.to} onChange={(e) => set('to', e.target.value)}>
              <option value="">Tất cả</option>
              {cat.airports.data?.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.city}</option>)}
            </Select>
          </Field>
          <Field label="Trạng thái">
            <Select value={filter.status} onChange={(e) => set('status', e.target.value)}>
              <option value="">Tất cả</option>
              {Object.entries(flightStatus).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
            </Select>
          </Field>
        </div>
        {q.isLoading && <Spinner />}
        <ErrorBox error={q.error} />
        <Table head={['Chuyến', 'Hãng', 'Tuyến', 'Khởi hành', 'Hạ cánh', 'Đã bán / giữ / tổng', 'Trạng thái', '']} empty={q.data?.data.length === 0}>
          {q.data?.data.map((f) => {
            const sum = (k: keyof Inventory) => f.inventory.reduce((s, i) => s + (i[k] as number), 0);
            return (
              <tr key={f.id} className="hover:bg-surface">
                <td className="td font-semibold">{f.flightNo}</td>
                <td className="td">{f.airline.name}</td>
                <td className="td">
                  {f.originCode} → {f.destinationCode}
                </td>
                <td className="td whitespace-nowrap">{dateTime(f.departAt)}</td>
                <td className="td whitespace-nowrap">{dateTime(f.arriveAt)}</td>
                <td className="td">
                  {sum('sold')} / {sum('held')} / {sum('total')}
                </td>
                <td className="td">
                  <StatusBadge map={flightStatus} value={f.status} />
                </td>
                <td className="td text-right">
                  <Button size="sm" variant="secondary" onClick={() => setOpenId(f.id)}>
                    Chi tiết
                  </Button>
                </td>
              </tr>
            );
          })}
        </Table>
        <Pagination meta={q.data?.meta} onPage={setPage} />
      </Card>
      {creating && <CreateFlight onClose={() => setCreating(false)} />}
      {openId && <FlightDetailModal id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function CreateFlight({ onClose }: { onClose: () => void }) {
  const cat = useCatalog();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ flightNo: '', airlineId: '', aircraftId: '', originCode: 'SGN', destinationCode: 'HAN', departAt: '', arriveAt: '' });
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const aircrafts = cat.aircrafts.data?.filter((a) => !f.airlineId || a.airlineId === f.airlineId) ?? [];

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const fares = Object.entries(prices)
        .filter(([, v]) => v)
        .map(([fareFamilyCode, v]) => ({ fareFamilyCode, price: Number(v), active: true }));
      await post('/admin/flights', { ...f, departAt: fromLocalInput(f.departAt), arriveAt: fromLocalInput(f.arriveAt), fares });
      toast.success(`Đã tạo chuyến ${f.flightNo}`);
      qc.invalidateQueries({ queryKey: ['adm-flights'] });
      onClose();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Tạo chuyến bay" wide footer={<Button loading={busy} onClick={save}>Tạo chuyến</Button>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Số hiệu chuyến">
          <Input value={f.flightNo} onChange={(e) => setF({ ...f, flightNo: e.target.value.toUpperCase() })} placeholder="VN299" />
        </Field>
        <Field label="Hãng">
          <Select value={f.airlineId} onChange={(e) => setF({ ...f, airlineId: e.target.value, aircraftId: '' })}>
            <option value="">Chọn hãng</option>
            {cat.airlines.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
        <Field label="Máy bay">
          <Select value={f.aircraftId} onChange={(e) => setF({ ...f, aircraftId: e.target.value })}>
            <option value="">Chọn máy bay</option>
            {aircrafts.map((a) => <option key={a.id} value={a.id}>{a.registration} · {a.model}</option>)}
          </Select>
        </Field>
        <Field label="Điểm đi">
          <Select value={f.originCode} onChange={(e) => setF({ ...f, originCode: e.target.value })}>
            {cat.airports.data?.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.city}</option>)}
          </Select>
        </Field>
        <Field label="Điểm đến">
          <Select value={f.destinationCode} onChange={(e) => setF({ ...f, destinationCode: e.target.value })}>
            {cat.airports.data?.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.city}</option>)}
          </Select>
        </Field>
        <div />
        <Field label="Khởi hành (giờ VN)">
          <Input type="datetime-local" value={f.departAt} onChange={(e) => setF({ ...f, departAt: e.target.value })} />
        </Field>
        <Field label="Hạ cánh (giờ VN)">
          <Input type="datetime-local" value={f.arriveAt} onChange={(e) => setF({ ...f, arriveAt: e.target.value })} />
        </Field>
      </div>
      <h4 className="mb-2 mt-4 text-sm font-semibold">Giá theo gói (để trống = không bán gói đó)</h4>
      <div className="grid gap-3 sm:grid-cols-4">
        {cat.fareFamilies.data?.map((ff) => (
          <Field key={ff.code} label={`${ff.name} (${ff.cabin === 'BUSINESS' ? 'TG' : 'PT'})`}>
            <Input type="number" min={0} step={10000} value={prices[ff.code] ?? ''} onChange={(e) => setPrices({ ...prices, [ff.code]: e.target.value })} />
          </Field>
        ))}
      </div>
      <p className="mt-2 text-xs text-ink-muted">Ghế và tồn chỗ được tự sinh từ sơ đồ ghế (seatLayout) của máy bay.</p>
      <div className="mt-3">
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

function FlightDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const cat = useCatalog();
  const q = useQuery({ queryKey: ['adm-flight', id], queryFn: () => get<AdminFlight>(`/admin/flights/${id}`) });
  const [tab, setTab] = useState<'info' | 'fares' | 'status'>('info');
  const [edit, setEdit] = useState<{ flightNo: string; departAt: string; arriveAt: string } | null>(null);
  const [prices, setPrices] = useState<Record<string, { price: string; active: boolean }> | null>(null);
  const [st, setSt] = useState({ status: 'DELAYED', newDepartAt: '', newArriveAt: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  const reload = () => {
    qc.invalidateQueries({ queryKey: ['adm-flight', id] });
    qc.invalidateQueries({ queryKey: ['adm-flights'] });
  };
  async function run(fn: () => Promise<unknown>, msg: string) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      toast.success(msg);
      reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }

  if (q.isLoading) return <Modal open onClose={onClose} title="Chuyến bay"><Spinner /></Modal>;
  const f = q.data!;
  const e = edit ?? { flightNo: f.flightNo, departAt: toLocalInput(f.departAt), arriveAt: toLocalInput(f.arriveAt) };
  const pr =
    prices ??
    Object.fromEntries(
      (cat.fareFamilies.data ?? []).map((ff) => {
        const cur = f.fares?.find((x) => x.fareFamilyCode === ff.code);
        return [ff.code, { price: cur ? String(cur.price) : '', active: cur?.active ?? false }];
      }),
    );
  const sold = f.inventory.reduce((s, i) => s + i.sold + i.held, 0);

  return (
    <Modal open onClose={onClose} title={`Chuyến ${f.flightNo} · ${f.originCode} → ${f.destinationCode}`} wide>
      <div className="space-y-4">
        <Tabs
          tabs={[
            ['info', 'Thông tin & giờ bay'],
            ['fares', 'Giá theo gói'],
            ['status', 'Delay / Hủy chuyến'],
          ]}
          value={tab}
          onChange={(t) => {
            setTab(t);
            setErr(null);
          }}
        />
        {tab === 'info' && (
          <div className="grid gap-4 md:grid-cols-2">
            <KV
              items={[
                ['Hãng', f.airline.name],
                ['Máy bay', `${f.aircraft?.registration} · ${f.aircraft?.model}`],
                ['Trạng thái', <StatusBadge map={flightStatus} value={f.status} />],
                ...f.inventory.map((i) => [`Ghế ${i.cabin === 'BUSINESS' ? 'thương gia' : 'phổ thông'}`, `bán ${i.sold} · giữ ${i.held} · tổng ${i.total}`] as [string, string]),
              ]}
            />
            <div className="space-y-3">
              <Field label="Số hiệu">
                <Input value={e.flightNo} onChange={(x) => setEdit({ ...e, flightNo: x.target.value.toUpperCase() })} />
              </Field>
              <Field label="Khởi hành (giờ VN)">
                <Input type="datetime-local" value={e.departAt} onChange={(x) => setEdit({ ...e, departAt: x.target.value })} />
              </Field>
              <Field label="Hạ cánh (giờ VN)">
                <Input type="datetime-local" value={e.arriveAt} onChange={(x) => setEdit({ ...e, arriveAt: x.target.value })} />
              </Field>
              {sold > 0 && <Notice tone="amber">Chuyến đã có khách: đổi giờ phải dùng tab Delay để khách được thông báo.</Notice>}
              <Button
                loading={busy}
                onClick={() => run(() => put(`/admin/flights/${id}`, { flightNo: e.flightNo, departAt: fromLocalInput(e.departAt), arriveAt: fromLocalInput(e.arriveAt) }), 'Đã cập nhật chuyến bay')}
              >
                Lưu
              </Button>
            </div>
          </div>
        )}
        {tab === 'fares' && (
          <div className="space-y-3">
            <Table head={['Gói', 'Hạng', 'Giá người lớn (chưa thuế)', 'Đang bán']}>
              {cat.fareFamilies.data?.map((ff) => (
                <tr key={ff.code}>
                  <td className="td font-medium">{ff.name}</td>
                  <td className="td">{ff.cabin === 'BUSINESS' ? 'Thương gia' : 'Phổ thông'}</td>
                  <td className="td">
                    <Input type="number" min={0} step={10000} value={pr[ff.code]?.price ?? ''} onChange={(x) => setPrices({ ...pr, [ff.code]: { ...pr[ff.code], price: x.target.value } })} />
                  </td>
                  <td className="td">
                    <input type="checkbox" checked={pr[ff.code]?.active ?? false} onChange={(x) => setPrices({ ...pr, [ff.code]: { ...pr[ff.code], active: x.target.checked } })} />
                  </td>
                </tr>
              ))}
            </Table>
            <Button
              loading={busy}
              onClick={() =>
                run(
                  () =>
                    put(`/admin/flights/${id}/fares`, {
                      fares: Object.entries(pr)
                        .filter(([, v]) => v.price)
                        .map(([fareFamilyCode, v]) => ({ fareFamilyCode, price: Number(v.price), active: v.active })),
                    }),
                  'Đã cập nhật giá',
                )
              }
            >
              Lưu giá
            </Button>
            <p className="text-xs text-ink-muted">Đổi giá không ảnh hưởng booking cũ vì booking lưu snapshot giá lúc đặt. Hiện tại: {f.fares?.map((x) => `${x.fareFamilyCode} ${money(x.price)}`).join(', ')}</p>
          </div>
        )}
        {tab === 'status' && (
          <div className="space-y-3">
            <Notice tone="amber">
              Đổi trạng thái phát event <code>flight.status_changed</code>: booking-service cập nhật giờ bay hoặc hủy booking và hoàn 100%, notification-service gửi email cho khách (saga).
            </Notice>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Trạng thái mới">
                <Select value={st.status} onChange={(x) => setSt({ ...st, status: x.target.value })}>
                  <option value="DELAYED">Delay (đổi giờ)</option>
                  <option value="CANCELLED">Hủy chuyến</option>
                </Select>
              </Field>
              {st.status === 'DELAYED' && (
                <>
                  <Field label="Giờ khởi hành mới">
                    <Input type="datetime-local" value={st.newDepartAt || toLocalInput(f.departAt)} onChange={(x) => setSt({ ...st, newDepartAt: x.target.value })} />
                  </Field>
                  <Field label="Giờ hạ cánh mới">
                    <Input type="datetime-local" value={st.newArriveAt || toLocalInput(f.arriveAt)} onChange={(x) => setSt({ ...st, newArriveAt: x.target.value })} />
                  </Field>
                </>
              )}
            </div>
            <Button
              variant={st.status === 'CANCELLED' ? 'danger' : 'primary'}
              loading={busy}
              disabled={f.status === 'CANCELLED' || f.status === 'DEPARTED'}
              onClick={() =>
                run(
                  () =>
                    patch(`/admin/flights/${id}/status`, {
                      status: st.status,
                      ...(st.status === 'DELAYED'
                        ? { newDepartAt: fromLocalInput(st.newDepartAt || toLocalInput(f.departAt)), newArriveAt: fromLocalInput(st.newArriveAt || toLocalInput(f.arriveAt)) }
                        : {}),
                    }),
                  st.status === 'CANCELLED' ? 'Đã hủy chuyến, booking sẽ được hủy và hoàn tiền' : 'Đã cập nhật giờ bay mới',
                )
              }
            >
              {st.status === 'CANCELLED' ? 'Hủy chuyến bay' : 'Xác nhận delay'}
            </Button>
          </div>
        )}
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
