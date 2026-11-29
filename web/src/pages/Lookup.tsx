import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { post, setLookupToken } from '../api/client';
import type { Booking } from '../api/types';
import { Button, ErrorBox, Field, Input, Notice } from '../components/ui';

/** Màn 9: tra cứu đặt chỗ bằng PNR + họ (B7), không cần đăng nhập. lookupToken (30 phút) dùng để xem vé và check-in. */
export default function Lookup() {
  const nav = useNavigate();
  const [pnr, setPnr] = useState('');
  const [lastName, setLastName] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const r = await post<{ booking: Booking; lookupToken: string }>('/bookings/lookup', { pnr: pnr.trim().toUpperCase(), lastName: lastName.trim() });
      setLookupToken(r.booking.id, r.lookupToken);
      nav(`/bookings/${r.booking.id}`);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-md space-y-4">
      <div>
        <h1>Quản lý đặt chỗ và làm thủ tục</h1>
        <p className="text-sm text-ink-2">Nhập mã đặt chỗ (PNR) trong email xác nhận và họ của một hành khách.</p>
      </div>
      <form onSubmit={submit} className="space-y-4 border border-line p-5">
        <Field label="Mã đặt chỗ (6 ký tự)">
          <Input value={pnr} onChange={(e) => setPnr(e.target.value)} required maxLength={6} pattern="[A-Za-z0-9]{6}" className="font-mono uppercase tracking-widest" />
        </Field>
        <Field label="Họ của hành khách" hint="Không phân biệt hoa thường, có dấu hay không dấu, ví dụ: Nguyen">
          <Input value={lastName} onChange={(e) => setLastName(e.target.value)} required />
        </Field>
        <ErrorBox error={err} />
        <Button type="submit" loading={busy} block>
          Tra cứu đặt chỗ
        </Button>
      </form>
      <Notice>Với tra cứu, thông tin cá nhân (số điện thoại, giấy tờ) được che bớt. Đăng nhập để hủy vé hoặc đổi chuyến.</Notice>
    </div>
  );
}
