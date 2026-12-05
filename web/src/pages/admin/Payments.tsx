import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../api/client';
import type { Paged, Payment, Refund } from '../../api/types';
import { Button, Card, ErrorBox, Field, Input, Notice, Pagination, Select, Spinner, StatusBadge, Table, Tabs, useToast } from '../../components/ui';
import { dateTime, money, paymentStatus, refundStatus } from '../../lib/format';
import { DateInput } from '../../components/DateInput';

/** Màn 15: giao dịch VNPay (P6) và hoàn tiền (P7), xử lý lại khoản hoàn lỗi (P8). */
export default function Payments() {
  const [tab, setTab] = useState<'payments' | 'refunds'>('payments');
  return (
    <div className="space-y-4">
      <h1>Thanh toán & hoàn tiền</h1>
      <Tabs
        tabs={[
          ['payments', 'Giao dịch'],
          ['refunds', 'Hoàn tiền'],
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'payments' ? <PaymentList /> : <RefundList />}
    </div>
  );
}

function PaymentList() {
  const [f, setF] = useState({ pnr: '', txnRef: '', status: '', from: '', to: '' });
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['adm-payments', f, page], queryFn: () => get<Paged<Payment>>('/admin/payments', { ...f, pnr: f.pnr.toUpperCase(), page, limit: 20 }) });
  const set = (k: keyof typeof f, v: string) => {
    setF({ ...f, [k]: v });
    setPage(1);
  };
  return (
    <Card>
      <div className="mb-3 grid gap-2 sm:grid-cols-5">
        <Field label="PNR">
          <Input value={f.pnr} onChange={(e) => set('pnr', e.target.value)} className="uppercase" />
        </Field>
        <Field label="Mã giao dịch">
          <Input value={f.txnRef} onChange={(e) => set('txnRef', e.target.value)} />
        </Field>
        <Field label="Trạng thái">
          <Select value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">Tất cả</option>
            {Object.entries(paymentStatus).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </Field>
        <Field label="Từ ngày">
          <DateInput value={f.from} onChange={(v) => set('from', v)} />
        </Field>
        <Field label="Đến ngày">
          <DateInput value={f.to} onChange={(v) => set('to', v)} />
        </Field>
      </div>
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error} />
      <Table right={[5]} head={['Thời gian', 'PNR', 'Mã GD', 'Mã VNPay', 'Mục đích', 'Số tiền', 'Ngân hàng', 'Trạng thái', 'Đã hoàn']} empty={q.data?.data.length === 0}>
        {q.data?.data.map((p) => (
          <tr key={p.id}>
            <td className="td whitespace-nowrap text-xs">{dateTime(p.paidAt ?? p.createdAt)}</td>
            <td className="td font-mono font-semibold">{p.pnr}</td>
            <td className="td font-mono text-xs">{p.txnRef}</td>
            <td className="td font-mono text-xs">{p.vnpTransactionNo ?? '—'}</td>
            <td className="td">{p.purpose === 'CHANGE' ? 'Đổi chuyến' : 'Đặt vé'}</td>
            <td className="td text-right font-medium">{money(p.amount)}</td>
            <td className="td text-xs">{[p.bankCode, p.cardType].filter(Boolean).join(' · ') || '—'}</td>
            <td className="td">
              <StatusBadge map={paymentStatus} value={p.status} />
              {p.rejectReason && <div className="text-xs text-danger">{p.rejectReason}</div>}
            </td>
            <td className="td">{p.refundedAmount ? money(p.refundedAmount) : '—'}</td>
          </tr>
        ))}
      </Table>
      <Pagination meta={q.data?.meta} onPage={setPage} />
    </Card>
  );
}

function RefundList() {
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['adm-refunds', status, page], queryFn: () => get<Paged<Refund>>('/admin/refunds', { status, page, limit: 20 }) });

  async function retry(r: Refund) {
    setBusy(r.id);
    try {
      const res = await post<Refund>(`/admin/refunds/${r.id}/retry`);
      toast.success(res.status === 'PROCESSED' ? 'Đã hoàn tiền thành công' : `Kết quả: ${res.status} ${res.message ?? ''}`);
      qc.invalidateQueries({ queryKey: ['adm-refunds'] });
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Field label="Trạng thái">
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">Tất cả</option>
            {Object.entries(refundStatus).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </Field>
        <div className="flex-1">
          <Notice>
            Chế độ <b>API</b> gọi refund API của VNPay; chế độ <b>RECORD</b> chỉ ghi nhận (sandbox VNPay hiện trả lỗi 500 cho refund). Khoản <b>Lỗi</b> có thể bấm xử lý lại.
          </Notice>
        </div>
      </div>
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error} />
      <Table right={[3]} head={['Tạo lúc', 'PNR', 'Mã GD gốc', 'Số tiền', 'Lý do', 'Chế độ', 'Lần thử', 'Trạng thái', 'Ghi chú', '']} empty={q.data?.data.length === 0}>
        {q.data?.data.map((r) => (
          <tr key={r.id}>
            <td className="td whitespace-nowrap text-xs">{dateTime(r.createdAt)}</td>
            <td className="td font-mono font-semibold">{r.payment?.pnr ?? '—'}</td>
            <td className="td font-mono text-xs">{r.payment?.txnRef ?? '—'}</td>
            <td className="td text-right font-medium">{money(r.amount)}</td>
            <td className="td text-xs">{r.reason === 'CUSTOMER' ? 'Khách hủy' : r.reason === 'FLIGHT_CANCELLED' ? 'Hãng hủy chuyến' : r.reason}</td>
            <td className="td text-xs">{r.mode}</td>
            <td className="td">{r.attempts}</td>
            <td className="td">
              <StatusBadge map={refundStatus} value={r.status} />
            </td>
            <td className="td max-w-xs text-xs text-ink-2">{r.message ?? '—'}</td>
            <td className="td">
              {r.status === 'FAILED' && r.payment && (
                <Button size="sm" loading={busy === r.id} onClick={() => retry(r)}>
                  Xử lý lại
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
