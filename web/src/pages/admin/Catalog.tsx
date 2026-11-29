import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post, put } from '../../api/client';
import type { Paged } from '../../api/types';
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, Pagination, Select, Spinner, Table, Tabs, Textarea, useToast } from '../../components/ui';
import { dateShort, dateTime, money, ymd } from '../../lib/format';

type Kind = 'text' | 'number' | 'bool' | 'select' | 'json' | 'date';
interface FieldDef {
  key: string;
  label: string;
  type?: Kind;
  options?: [string, string][] | (() => [string, string][]);
  /** Chỉ nhập khi tạo mới (khóa chính), sửa thì khóa lại. */
  createOnly?: boolean;
  /** Không gửi khi sửa (API PUT không nhận field này). */
  noUpdate?: boolean;
  optional?: boolean;
  render?: (row: any) => React.ReactNode;
  hideInTable?: boolean;
}
interface Entity {
  path: string;
  idKey: string;
  title: string;
  fields: FieldDef[];
  deleteLabel?: string;
  defaults?: Record<string, unknown>;
}

const DEFAULT_LAYOUT = {
  cabins: [
    { cabin: 'BUSINESS', fromRow: 1, toRow: 3, letters: 'ACDF' },
    { cabin: 'ECONOMY', fromRow: 4, toRow: 30, letters: 'ABCDEF' },
  ],
  front: { rows: [4, 5], fee: 80000 },
  exit: { rows: [12, 13], fee: 120000 },
};

const yes = (v: boolean) => <Badge tone={v ? 'green' : 'slate'}>{v ? 'Có' : 'Không'}</Badge>;

/** Màn 17: danh mục (F6–F11, F15, F16, F18, F19, B18) và nhật ký email (N1, N2). */
export default function Catalog() {
  const [tab, setTab] = useState('airports');
  const airlines = useQuery({ queryKey: ['adm-airlines'], queryFn: () => get<{ id: string; name: string }[]>('/admin/airlines') });
  const airlineOptions = (): [string, string][] => (airlines.data ?? []).map((a) => [a.id, a.name]);

  const entities: Record<string, Entity> = {
    airports: {
      path: '/admin/airports',
      idKey: 'code',
      title: 'Sân bay',
      fields: [
        { key: 'code', label: 'Mã IATA', createOnly: true },
        { key: 'name', label: 'Tên sân bay' },
        { key: 'city', label: 'Thành phố' },
      ],
    },
    airlines: {
      path: '/admin/airlines',
      idKey: 'id',
      title: 'Hãng bay',
      fields: [
        { key: 'code', label: 'Mã hãng', createOnly: true },
        { key: 'name', label: 'Tên hãng' },
        { key: 'ticketPrefix', label: 'Tiền tố số vé (3 số)' },
      ],
    },
    aircrafts: {
      path: '/admin/aircrafts',
      idKey: 'id',
      title: 'Máy bay',
      defaults: { seatLayout: DEFAULT_LAYOUT },
      fields: [
        { key: 'registration', label: 'Số đăng ký', createOnly: true },
        { key: 'model', label: 'Loại máy bay' },
        { key: 'airlineId', label: 'Hãng', type: 'select', options: airlineOptions, createOnly: true, render: (r) => r.airline?.name },
        {
          key: 'seatLayout',
          label: 'Sơ đồ ghế (JSON)',
          type: 'json',
          render: (r) => r.seatLayout?.cabins?.map((c: any) => `${c.cabin} ${c.fromRow}-${c.toRow} ${c.letters}`).join(' · '),
        },
      ],
    },
    fareFamilies: {
      path: '/admin/fare-families',
      idKey: 'code',
      title: 'Gói giá & điều kiện vé',
      defaults: { cabin: 'ECONOMY', carryOnKg: 7, checkedKg: 20, changeable: true, changeFee: 0, refundable: true, refundFeePct: 0, freeSeatSelection: 'STANDARD', standardSeatFee: 0, sortOrder: 9 },
      fields: [
        { key: 'code', label: 'Mã gói', createOnly: true },
        { key: 'name', label: 'Tên gói' },
        { key: 'cabin', label: 'Hạng', type: 'select', options: [['ECONOMY', 'Phổ thông'], ['BUSINESS', 'Thương gia']] },
        { key: 'carryOnKg', label: 'Xách tay (kg)', type: 'number' },
        { key: 'checkedKg', label: 'Ký gửi (kg)', type: 'number' },
        { key: 'changeable', label: 'Được đổi', type: 'bool', render: (r) => yes(r.changeable) },
        { key: 'changeFee', label: 'Phí đổi', type: 'number', render: (r) => money(r.changeFee) },
        { key: 'refundable', label: 'Được hoàn', type: 'bool', render: (r) => yes(r.refundable) },
        { key: 'refundFeePct', label: 'Phí hoàn (%)', type: 'number' },
        { key: 'freeSeatSelection', label: 'Chọn ghế miễn phí', type: 'select', options: [['NONE', 'Không'], ['STANDARD', 'Ghế thường'], ['ALL', 'Mọi ghế']] },
        { key: 'standardSeatFee', label: 'Phí ghế thường', type: 'number', render: (r) => money(r.standardSeatFee) },
        { key: 'sortOrder', label: 'Thứ tự', type: 'number', hideInTable: true },
      ],
    },
    ancillaries: {
      path: '/admin/ancillaries',
      idKey: 'code',
      title: 'Dịch vụ bổ trợ',
      deleteLabel: 'Ngừng bán',
      defaults: { type: 'BAGGAGE', active: true },
      fields: [
        { key: 'code', label: 'Mã', createOnly: true },
        { key: 'type', label: 'Loại', type: 'select', options: [['BAGGAGE', 'Hành lý'], ['MEAL', 'Suất ăn']] },
        { key: 'name', label: 'Tên' },
        { key: 'weightKg', label: 'Cân nặng (kg)', type: 'number', optional: true },
        { key: 'price', label: 'Giá', type: 'number', render: (r) => money(r.price) },
        { key: 'description', label: 'Mô tả', optional: true, hideInTable: true },
        { key: 'active', label: 'Đang bán', type: 'bool', render: (r) => yes(r.active) },
      ],
    },
    vouchers: {
      path: '/admin/vouchers',
      idKey: 'code',
      title: 'Mã giảm giá',
      deleteLabel: 'Ngừng mã',
      defaults: { type: 'PERCENT', active: true, validFrom: ymd(), validTo: ymd(new Date(Date.now() + 30 * 864e5)), usageLimit: 100, minAmount: 0 },
      fields: [
        { key: 'code', label: 'Mã', createOnly: true },
        { key: 'description', label: 'Mô tả', optional: true },
        { key: 'type', label: 'Loại', type: 'select', options: [['PERCENT', 'Phần trăm'], ['AMOUNT', 'Số tiền']] },
        { key: 'value', label: 'Giá trị', type: 'number', render: (r) => (r.type === 'PERCENT' ? `${r.value}%` : money(r.value)) },
        { key: 'maxDiscount', label: 'Giảm tối đa', type: 'number', optional: true, render: (r) => (r.maxDiscount ? money(r.maxDiscount) : '—') },
        { key: 'minAmount', label: 'Đơn tối thiểu', type: 'number', optional: true, render: (r) => money(r.minAmount) },
        { key: 'validFrom', label: 'Hiệu lực từ', type: 'date', render: (r) => dateShort(r.validFrom) },
        { key: 'validTo', label: 'Đến', type: 'date', render: (r) => dateShort(r.validTo) },
        { key: 'usageLimit', label: 'Số lượt', type: 'number', render: (r) => `${r.usedCount ?? 0}/${r.usageLimit}` },
        { key: 'active', label: 'Hoạt động', type: 'bool', render: (r) => yes(r.active) },
      ],
    },
  };

  return (
    <div className="space-y-4">
      <h1>Danh mục</h1>
      <Tabs
        tabs={[
          ['airports', 'Sân bay'],
          ['airlines', 'Hãng bay'],
          ['aircrafts', 'Máy bay'],
          ['fareFamilies', 'Gói giá'],
          ['ancillaries', 'Dịch vụ bổ trợ'],
          ['vouchers', 'Mã giảm giá'],
          ['emails', 'Nhật ký email'],
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'emails' ? <EmailLog /> : <CrudTable key={tab} entity={entities[tab]} />}
    </div>
  );
}

// ------------------------------------------------------------------ bảng CRUD dùng chung

function CrudTable({ entity: e }: { entity: Entity }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['crud', e.path], queryFn: () => get<any[]>(e.path) });
  const [editing, setEditing] = useState<{ row: Record<string, any>; isNew: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const reload = () => {
    qc.invalidateQueries({ queryKey: ['crud', e.path] });
    qc.invalidateQueries({ queryKey: ['adm-' + e.path.split('/').pop()] });
  };

  const toForm = (row: Record<string, any>) => {
    const r = { ...row };
    for (const f of e.fields) {
      if (f.type === 'date' && r[f.key]) r[f.key] = String(r[f.key]).slice(0, 10);
      if (f.type === 'json') r[f.key] = JSON.stringify(r[f.key] ?? {}, null, 2);
    }
    return r;
  };

  async function save() {
    const { row, isNew } = editing!;
    setBusy(true);
    setErr(null);
    try {
      const body: Record<string, unknown> = {};
      for (const f of e.fields) {
        if (!isNew && (f.createOnly || f.noUpdate) && !['code'].includes(f.key)) continue;
        let v = row[f.key];
        if (v === '' || v === undefined || v === null) {
          if (f.optional || !isNew) continue;
        }
        if (f.type === 'number' && v !== '' && v != null) v = Number(v);
        if (f.type === 'json') v = JSON.parse(v || '{}');
        if (f.type === 'date' && v) v = new Date(`${v}T00:00:00+07:00`).toISOString();
        body[f.key] = v;
      }
      // PUT của sân bay / hãng / máy bay chỉ nhận field sửa được, không nhận khóa chính.
      if (!isNew && e.idKey === 'id') delete body.code;
      if (!isNew && e.path === '/admin/airports') delete body.code;
      if (isNew) await post(e.path, body);
      else await put(`${e.path}/${encodeURIComponent(row[e.idKey])}`, body);
      toast.success('Đã lưu');
      setEditing(null);
      reload();
    } catch (x) {
      setErr(x instanceof SyntaxError ? new Error('JSON sơ đồ ghế không hợp lệ') : x);
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: any) {
    if (!window.confirm(`${e.deleteLabel ?? 'Xóa'} "${row[e.idKey === 'id' ? 'name' in row ? 'name' : 'registration' : e.idKey]}"?`)) return;
    try {
      await del(`${e.path}/${encodeURIComponent(row[e.idKey])}`);
      toast.success('Đã cập nhật');
      reload();
    } catch (x) {
      toast.error(x);
    }
  }

  const visible = e.fields.filter((f) => !f.hideInTable);

  return (
    <Card
      title={e.title}
      actions={
        <Button size="sm" onClick={() => setEditing({ row: toForm({ ...(e.defaults ?? {}) }), isNew: true })}>
          Thêm
        </Button>
      }
    >
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error} />
      <Table head={[...visible.map((f) => f.label), '']} empty={q.data?.length === 0}>
        {q.data?.map((row) => (
          <tr key={row[e.idKey]} className="hover:bg-surface">
            {visible.map((f) => (
              <td key={f.key} className="td text-xs">
                {f.render ? f.render(row) : String(row[f.key] ?? '—')}
              </td>
            ))}
            <td className="td whitespace-nowrap text-right">
              <Button size="sm" variant="ghost" onClick={() => setEditing({ row: toForm(row), isNew: false })} title="Sửa">
                Sửa
              </Button>
              <Button size="sm" variant="ghost" onClick={() => remove(row)} title={e.deleteLabel ?? 'Xóa'}>
                <span className="text-danger">Xóa</span>
              </Button>
            </td>
          </tr>
        ))}
      </Table>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={`${editing?.isNew ? 'Thêm' : 'Sửa'} ${e.title.toLowerCase()}`} wide={e.fields.length > 6 || e.fields.some((f) => f.type === 'json')} footer={<Button loading={busy} onClick={save}>Lưu</Button>}>
        {editing && (
          <div className="grid gap-3 sm:grid-cols-2">
            {e.fields.map((f) => {
              const v = editing.row[f.key];
              const setV = (nv: unknown) => setEditing({ ...editing, row: { ...editing.row, [f.key]: nv } });
              const disabled = !editing.isNew && f.createOnly;
              const opts = typeof f.options === 'function' ? f.options() : f.options;
              return (
                <Field key={f.key} label={f.label + (f.optional ? ' (không bắt buộc)' : '')} className={f.type === 'json' ? 'sm:col-span-2' : ''}>
                  {f.type === 'bool' ? (
                    <label className="flex h-9 items-center gap-2 text-sm">
                      <input type="checkbox" checked={!!v} onChange={(x) => setV(x.target.checked)} disabled={disabled} /> {v ? 'Có' : 'Không'}
                    </label>
                  ) : f.type === 'select' ? (
                    <Select value={v ?? ''} onChange={(x) => setV(x.target.value)} disabled={disabled}>
                      <option value="">—</option>
                      {opts?.map(([val, label]) => <option key={val} value={val}>{label}</option>)}
                    </Select>
                  ) : f.type === 'json' ? (
                    <Textarea rows={12} value={v ?? ''} onChange={(x) => setV(x.target.value)} />
                  ) : (
                    <Input type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} value={v ?? ''} onChange={(x) => setV(x.target.value)} disabled={disabled} />
                  )}
                </Field>
              );
            })}
            <div className="sm:col-span-2">
              <ErrorBox error={err} />
            </div>
          </div>
        )}
      </Modal>
    </Card>
  );
}

// ------------------------------------------------------------------ nhật ký email

interface EmailRow {
  id: string;
  eventType: string;
  pnr: string | null;
  recipient: string;
  subject: string;
  status: 'PENDING' | 'SENT' | 'FAILED' | string;
  transport: string | null;
  error: string | null;
  attempts: number;
  sentAt: string | null;
  createdAt: string;
}

function EmailLog() {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ status: '', email: '', pnr: '' });
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['adm-emails', f, page], queryFn: () => get<Paged<EmailRow>>('/admin/notifications', { ...f, pnr: f.pnr.toUpperCase(), page, limit: 20 }) });
  const set = (k: keyof typeof f, v: string) => {
    setF({ ...f, [k]: v });
    setPage(1);
  };
  return (
    <Card title="Nhật ký email (notification-service)">
      <div className="mb-3 grid gap-2 sm:grid-cols-3">
        <Field label="Trạng thái">
          <Select value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">Tất cả</option>
            <option value="SENT">Đã gửi</option>
            <option value="FAILED">Lỗi</option>
            <option value="PENDING">Đang chờ</option>
          </Select>
        </Field>
        <Field label="Email nhận">
          <Input value={f.email} onChange={(e) => set('email', e.target.value)} />
        </Field>
        <Field label="PNR">
          <Input value={f.pnr} onChange={(e) => set('pnr', e.target.value)} className="uppercase" />
        </Field>
      </div>
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error} />
      <Table head={['Tạo lúc', 'Sự kiện', 'PNR', 'Người nhận', 'Tiêu đề', 'Kênh', 'Trạng thái', '']} empty={q.data?.data.length === 0}>
        {q.data?.data.map((m) => (
          <tr key={m.id}>
            <td className="td whitespace-nowrap text-xs">{dateTime(m.createdAt)}</td>
            <td className="td font-mono text-xs">{m.eventType}</td>
            <td className="td font-mono">{m.pnr ?? '—'}</td>
            <td className="td text-xs">{m.recipient}</td>
            <td className="td text-xs">{m.subject}</td>
            <td className="td text-xs">{m.transport === 'smtp' ? 'Gmail SMTP' : m.transport === 'file' ? 'File .eml (test)' : '—'}</td>
            <td className="td">
              <Badge tone={m.status === 'SENT' ? 'green' : m.status === 'FAILED' ? 'red' : 'amber'}>{m.status}</Badge>
              {m.error && <div className="max-w-[14rem] text-xs text-danger">{m.error}</div>}
            </td>
            <td className="td">
              {m.status === 'FAILED' && (
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      await post(`/admin/notifications/${m.id}/resend`);
                      toast.success('Đã gửi lại');
                      qc.invalidateQueries({ queryKey: ['adm-emails'] });
                    } catch (x) {
                      toast.error(x);
                    }
                  }}
                >
                  Gửi lại
                </Button>
              )}
            </td>
          </tr>
        ))}
      </Table>
      <Pagination meta={q.data?.meta} onPage={setPage} />
    </Card>
  );
}
