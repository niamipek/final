import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AuthUser, get, patch } from '../../api/client';
import type { Paged, SavedPassenger } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { Badge, Button, Card, ErrorBox, Field, Input, KV, Modal, Pagination, Select, Spinner, Table, useToast } from '../../components/ui';
import { dateShort, dateTime, paxLabel } from '../../lib/format';

/** Màn 16: người dùng (A12–A15): lọc, xem chi tiết, khóa / mở khóa, đổi role. */
export default function Users() {
  const [f, setF] = useState({ q: '', role: '', status: '' });
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['adm-users', f, page], queryFn: () => get<Paged<AuthUser>>('/admin/users', { ...f, page, limit: 20 }) });
  const set = (k: keyof typeof f, v: string) => {
    setF({ ...f, [k]: v });
    setPage(1);
  };
  return (
    <div className="space-y-4">
      <h1>Người dùng</h1>
      <Card>
        <div className="mb-3 grid gap-2 sm:grid-cols-3">
          <Field label="Tìm theo email / tên">
            <Input value={f.q} onChange={(e) => set('q', e.target.value)} />
          </Field>
          <Field label="Vai trò">
            <Select value={f.role} onChange={(e) => set('role', e.target.value)}>
              <option value="">Tất cả</option>
              <option value="CUSTOMER">Khách hàng</option>
              <option value="ADMIN">Quản trị</option>
            </Select>
          </Field>
          <Field label="Trạng thái">
            <Select value={f.status} onChange={(e) => set('status', e.target.value)}>
              <option value="">Tất cả</option>
              <option value="ACTIVE">Hoạt động</option>
              <option value="LOCKED">Đã khóa</option>
            </Select>
          </Field>
        </div>
        {q.isLoading && <Spinner />}
        <ErrorBox error={q.error} />
        <Table head={['Họ tên', 'Email', 'Điện thoại', 'Vai trò', 'Trạng thái', 'Tạo lúc', '']} empty={q.data?.data.length === 0}>
          {q.data?.data.map((u) => (
            <tr key={u.id} className="hover:bg-surface">
              <td className="td font-medium">{u.fullName}</td>
              <td className="td">{u.email}</td>
              <td className="td">{u.phone ?? '—'}</td>
              <td className="td">
                <Badge tone={u.role === 'ADMIN' ? 'purple' : 'blue'}>{u.role}</Badge>
              </td>
              <td className="td">
                <Badge tone={u.status === 'ACTIVE' ? 'green' : 'red'}>{u.status === 'ACTIVE' ? 'Hoạt động' : 'Đã khóa'}</Badge>
              </td>
              <td className="td text-xs">{dateShort(u.createdAt)}</td>
              <td className="td">
                <Button size="sm" variant="secondary" onClick={() => setOpen(u.id)}>
                  Chi tiết
                </Button>
              </td>
            </tr>
          ))}
        </Table>
        <Pagination meta={q.data?.meta} onPage={setPage} />
      </Card>
      {open && <UserModal id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function UserModal({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { user: me } = useAuth();
  const q = useQuery({ queryKey: ['adm-user', id], queryFn: () => get<AuthUser & { savedPassengers: SavedPassenger[] }>(`/admin/users/${id}`) });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const u = q.data;
  const self = me?.id === id;

  async function run(path: string, body: object, msg: string) {
    setBusy(true);
    setErr(null);
    try {
      await patch(path, body);
      toast.success(msg);
      qc.invalidateQueries({ queryKey: ['adm-user', id] });
      qc.invalidateQueries({ queryKey: ['adm-users'] });
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={u?.fullName ?? 'Người dùng'}>
      {q.isLoading && <Spinner />}
      {u && (
        <div className="space-y-4 text-sm">
          <KV
            items={[
              ['Email', u.email],
              ['Điện thoại', u.phone ?? '—'],
              ['Vai trò', u.role],
              ['Trạng thái', u.status],
              ['Tạo lúc', dateTime(u.createdAt)],
            ]}
          />
          <div className="flex flex-wrap gap-2">
            {u.status === 'ACTIVE' ? (
              <Button variant="danger" size="sm" loading={busy} disabled={self} onClick={() => run(`/admin/users/${id}/status`, { status: 'LOCKED' }, 'Đã khóa tài khoản (mọi phiên đăng nhập bị thu hồi)')}>
                Khóa tài khoản
              </Button>
            ) : (
              <Button size="sm" loading={busy} onClick={() => run(`/admin/users/${id}/status`, { status: 'ACTIVE' }, 'Đã mở khóa')}>
                Mở khóa
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              loading={busy}
              disabled={self}
              onClick={() => run(`/admin/users/${id}/role`, { role: u.role === 'ADMIN' ? 'CUSTOMER' : 'ADMIN' }, 'Đã đổi vai trò')}
            >
              {u.role === 'ADMIN' ? 'Hạ xuống khách hàng' : 'Cấp quyền quản trị'}
            </Button>
            {self && <span className="text-xs text-ink-muted">Không thao tác trên chính tài khoản đang đăng nhập.</span>}
          </div>
          <ErrorBox error={err} />
          <div>
            <div className="mb-1 font-semibold">Hành khách lưu sẵn</div>
            <Table head={['Họ tên', 'Loại', 'Ngày sinh']} empty={u.savedPassengers.length === 0}>
              {u.savedPassengers.map((p) => (
                <tr key={p.id}>
                  <td className="td">{p.fullName}</td>
                  <td className="td">{paxLabel[p.type]}</td>
                  <td className="td">{dateShort(p.dob)}</td>
                </tr>
              ))}
            </Table>
          </div>
        </div>
      )}
    </Modal>
  );
}
