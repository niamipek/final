import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AuthUser, del, get, patch, post, put } from '../api/client';
import type { Paged, Payment, SavedPassenger } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, Pagination, Select, Spinner, StatusBadge, Table, Tabs, useToast } from '../components/ui';
import { dateShort, dateTime, money, paxLabel, paymentStatus } from '../lib/format';
import { DateInput } from '../components/DateInput';

type Tab = 'info' | 'password' | 'passengers' | 'payments';

/** Màn 10: hồ sơ (A5, A6), đổi mật khẩu (A7), hành khách lưu sẵn (A8, A9), lịch sử giao dịch (P4). */
export default function Profile() {
  const [tab, setTab] = useState<Tab>('info');
  return (
    <div className="space-y-4">
      <h1>Tài khoản của tôi</h1>
      <Tabs
        tabs={[
          ['info', 'Thông tin cá nhân'],
          ['password', 'Đổi mật khẩu'],
          ['passengers', 'Hành khách lưu sẵn'],
          ['payments', 'Lịch sử giao dịch'],
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'info' && <InfoTab />}
      {tab === 'password' && <PasswordTab />}
      {tab === 'passengers' && <PassengersTab />}
      {tab === 'payments' && <PaymentsTab />}
    </div>
  );
}

function InfoTab() {
  const { updateUser } = useAuth();
  const toast = useToast();
  const q = useQuery({ queryKey: ['me'], queryFn: () => get<AuthUser>('/users/me') });
  const [form, setForm] = useState<{ fullName: string; phone: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  if (q.isLoading) return <Spinner />;
  const u = q.data!;
  const f = form ?? { fullName: u.fullName, phone: u.phone ?? '' };
  return (
    <Card>
      <form
        className="grid max-w-xl gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          try {
            const nu = await patch<AuthUser>('/users/me', f);
            updateUser(nu);
            q.refetch();
            toast.success('Đã cập nhật hồ sơ');
          } catch (e) {
            setErr(e);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Email">
          <Input value={u.email} disabled />
        </Field>
        <Field label="Họ và tên">
          <Input value={f.fullName} onChange={(e) => setForm({ ...f, fullName: e.target.value })} required />
        </Field>
        <Field label="Số điện thoại">
          <Input value={f.phone} onChange={(e) => setForm({ ...f, phone: e.target.value })} pattern="(0|\+84)(3|5|7|8|9)\d{8}" />
        </Field>
        <div className="text-sm text-ink-muted">
          Vai trò <Badge tone={u.role === 'ADMIN' ? 'purple' : 'blue'}>{u.role}</Badge> · Tham gia {dateShort(u.createdAt)}
        </div>
        <ErrorBox error={err} />
        <div>
          <Button type="submit" loading={busy}>
            Lưu thay đổi
          </Button>
        </div>
      </form>
    </Card>
  );
}

function PasswordTab() {
  const toast = useToast();
  const { logout } = useAuth();
  const [f, setF] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  return (
    <Card>
      <form
        className="grid max-w-md gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (f.newPassword !== f.confirm) return setErr(new Error('Mật khẩu xác nhận không khớp'));
          setBusy(true);
          setErr(null);
          try {
            await patch('/users/me/password', { currentPassword: f.currentPassword, newPassword: f.newPassword });
            toast.success('Đã đổi mật khẩu. Mọi phiên đăng nhập đã bị đăng xuất, mời đăng nhập lại.');
            await logout();
          } catch (e) {
            setErr(e);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Mật khẩu hiện tại">
          <Input type="password" autoComplete="current-password" value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} required />
        </Field>
        <Field label="Mật khẩu mới" hint="Tối thiểu 8 ký tự, có cả chữ và số">
          <Input type="password" autoComplete="new-password" value={f.newPassword} onChange={(e) => setF({ ...f, newPassword: e.target.value })} required />
        </Field>
        <Field label="Nhập lại mật khẩu mới">
          <Input type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} required />
        </Field>
        <ErrorBox error={err} />
        <div>
          <Button type="submit" loading={busy}>
            Đổi mật khẩu
          </Button>
        </div>
      </form>
    </Card>
  );
}

const emptyPax = { type: 'ADT' as const, fullName: '', dob: '', gender: 'MALE' as const, idNumber: '' };

function PassengersTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['saved-passengers'], queryFn: () => get<SavedPassenger[]>('/users/me/saved-passengers') });
  const [edit, setEdit] = useState<(Omit<SavedPassenger, 'id' | 'idNumber'> & { id?: string; idNumber: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const reload = () => qc.invalidateQueries({ queryKey: ['saved-passengers'] });

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const body = { type: edit!.type, fullName: edit!.fullName, dob: edit!.dob, gender: edit!.gender, ...(edit!.idNumber ? { idNumber: edit!.idNumber } : {}) };
      if (edit!.id) await put(`/users/me/saved-passengers/${edit!.id}`, body);
      else await post('/users/me/saved-passengers', body);
      toast.success('Đã lưu hành khách');
      setEdit(null);
      reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title="Hành khách lưu sẵn"
      actions={
        <Button size="sm" onClick={() => setEdit({ ...emptyPax })}>
          Thêm
        </Button>
      }
    >
      {q.isLoading && <Spinner />}
      <Table head={['Họ tên', 'Loại', 'Ngày sinh', 'Giới tính', 'Giấy tờ', '']} empty={q.data?.length === 0}>
        {q.data?.map((p) => (
          <tr key={p.id}>
            <td className="td font-medium">{p.fullName}</td>
            <td className="td">{paxLabel[p.type]}</td>
            <td className="td">{dateShort(p.dob)}</td>
            <td className="td">{p.gender === 'MALE' ? 'Nam' : 'Nữ'}</td>
            <td className="td">{p.idNumber ?? '—'}</td>
            <td className="td whitespace-nowrap text-right">
              <Button size="sm" variant="ghost" onClick={() => setEdit({ ...p, dob: p.dob.slice(0, 10), idNumber: p.idNumber ?? '' })}>
                Sửa
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  if (!confirmDelete(p.fullName)) return;
                  try {
                    await del(`/users/me/saved-passengers/${p.id}`);
                    reload();
                  } catch (e) {
                    toast.error(e);
                  }
                }}
              >
                <span className="text-danger">Xóa</span>
              </Button>
            </td>
          </tr>
        ))}
      </Table>
      <Modal
        open={!!edit}
        onClose={() => setEdit(null)}
        title={edit?.id ? 'Sửa hành khách' : 'Thêm hành khách'}
        footer={
          <Button loading={busy} onClick={save}>
            Lưu
          </Button>
        }
      >
        {edit && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Loại">
              <Select value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value as SavedPassenger['type'] })}>
                <option value="ADT">Người lớn</option>
                <option value="CHD">Trẻ em</option>
                <option value="INF">Em bé</option>
              </Select>
            </Field>
            <Field label="Họ và tên">
              <Input value={edit.fullName} onChange={(e) => setEdit({ ...edit, fullName: e.target.value })} />
            </Field>
            <Field label="Ngày sinh">
              <DateInput value={edit.dob} onChange={(v) => setEdit({ ...edit, dob: v })} />
            </Field>
            <Field label="Giới tính">
              <Select value={edit.gender} onChange={(e) => setEdit({ ...edit, gender: e.target.value as SavedPassenger['gender'] })}>
                <option value="MALE">Nam</option>
                <option value="FEMALE">Nữ</option>
              </Select>
            </Field>
            <Field label="CCCD / Hộ chiếu" className="sm:col-span-2">
              <Input value={edit.idNumber} onChange={(e) => setEdit({ ...edit, idNumber: e.target.value })} />
            </Field>
            <div className="sm:col-span-2">
              <ErrorBox error={err} />
            </div>
          </div>
        )}
      </Modal>
    </Card>
  );
}

/** Xác nhận xóa bằng hộp thoại của trình duyệt. */
export function confirmDelete(name: string) {
  return window.confirm(`Xóa "${name}"?`);
}

function PaymentsTab() {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['my-payments', page], queryFn: () => get<Paged<Payment>>('/payments/me', { page, limit: 10 }) });
  return (
    <Card title="Lịch sử giao dịch">
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error} />
      <Table right={[3]} head={['Thời gian', 'PNR', 'Nội dung', 'Số tiền', 'Trạng thái', 'Hoàn']} empty={q.data?.data.length === 0}>
        {q.data?.data.map((p) => (
          <tr key={p.id}>
            <td className="td">{dateTime(p.paidAt ?? p.createdAt)}</td>
            <td className="td">
              <Link className="font-mono text-brand hover:underline" to={`/bookings/${p.bookingId}`}>
                {p.pnr}
              </Link>
            </td>
            <td className="td">{p.purpose === 'CHANGE' ? 'Đổi chuyến' : 'Đặt vé'}</td>
            <td className="td text-right font-medium">{money(p.amount)}</td>
            <td className="td">
              <StatusBadge map={paymentStatus} value={p.status} />
            </td>
            <td className="td">{p.refundedAmount ? money(p.refundedAmount) : '—'}</td>
          </tr>
        ))}
      </Table>
      {q.data && q.data.data.length === 0 && <Empty>Chưa có giao dịch</Empty>}
      <Pagination meta={q.data?.meta} onPage={setPage} />
    </Card>
  );
}
