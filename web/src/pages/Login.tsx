import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { post } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Button, ErrorBox, Field, Input, Notice, Tabs, useToast } from '../components/ui';

type Mode = 'login' | 'register' | 'forgot';

/** Màn 2: đăng nhập (A2), đăng ký (A1), quên mật khẩu bằng OTP qua email (A10, A11). */
export default function Login() {
  const [params] = useSearchParams();
  const next = params.get('next') || '/';
  const { user, login } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [mode, setMode] = useState<Mode>('login');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ email: '', password: '', fullName: '', phone: '', otp: '', newPassword: '' });
  const [otpSent, setOtpSent] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  if (user) return <Navigate to={next} replace />;

  async function run(fn: () => Promise<void>) {
    setErr(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }

  const doLogin = () =>
    run(async () => {
      const u = await login(f.email, f.password);
      toast.success(`Xin chào ${u.fullName}`);
      nav(u.role === 'ADMIN' && next === '/' ? '/admin' : next, { replace: true });
    });

  const doRegister = () =>
    run(async () => {
      await post('/auth/register', { email: f.email, password: f.password, fullName: f.fullName, phone: f.phone });
      await login(f.email, f.password);
      toast.success('Đăng ký thành công');
      nav(next, { replace: true });
    });

  const doForgot = () =>
    run(async () => {
      if (!otpSent) {
        const r = await post<{ message: string }>('/auth/forgot-password', { email: f.email });
        setOtpSent(true);
        toast.success(r.message);
      } else {
        await post('/auth/reset-password', { email: f.email, otp: f.otp, newPassword: f.newPassword });
        toast.success('Đã đặt lại mật khẩu, mời đăng nhập');
        setMode('login');
        setOtpSent(false);
        setF({ ...f, password: '' });
      }
    });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    ({ login: doLogin, register: doRegister, forgot: doForgot })[mode]();
  };

  return (
    <div className="max-w-md py-2">
      <div className="mb-4">
        <h1>{mode === 'register' ? 'Tạo tài khoản' : mode === 'forgot' ? 'Quên mật khẩu' : 'Đăng nhập'}</h1>
        {next !== '/' && <p className="text-sm text-ink-2">Đăng nhập để tiếp tục đặt vé.</p>}
      </div>
      <div className="border border-line p-5">
        {mode !== 'forgot' && (
          <div className="mb-4">
            <Tabs
              tabs={[
                ['login', 'Đăng nhập'],
                ['register', 'Đăng ký'],
              ]}
              value={mode}
              onChange={(m) => {
                setMode(m);
                setErr(null);
              }}
            />
          </div>
        )}
        <form onSubmit={submit} className="space-y-3">
          {mode === 'register' && (
            <>
              <Field label="Họ và tên">
                <Input value={f.fullName} onChange={set('fullName')} required placeholder="Nguyễn Văn An" />
              </Field>
              <Field label="Số điện thoại">
                <Input value={f.phone} onChange={set('phone')} required placeholder="0912345678" pattern="(0|\+84)(3|5|7|8|9)\d{8}" title="Số di động Việt Nam, vd 0912345678" />
              </Field>
            </>
          )}
          <Field label="Email">
            <Input type="email" value={f.email} onChange={set('email')} required autoComplete="email" disabled={mode === 'forgot' && otpSent} />
          </Field>
          {mode !== 'forgot' && (
            <Field label="Mật khẩu" hint={mode === 'register' ? 'Tối thiểu 8 ký tự, có cả chữ và số' : undefined}>
              <Input type="password" value={f.password} onChange={set('password')} required autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
            </Field>
          )}
          {mode === 'forgot' && otpSent && (
            <>
              <Notice>Mã OTP 6 số đã được gửi tới email (hiệu lực 10 phút, sai quá 5 lần sẽ bị khóa).</Notice>
              <Field label="Mã OTP">
                <Input value={f.otp} onChange={set('otp')} required pattern="\d{6}" inputMode="numeric" />
              </Field>
              <Field label="Mật khẩu mới">
                <Input type="password" value={f.newPassword} onChange={set('newPassword')} required autoComplete="new-password" />
              </Field>
            </>
          )}
          <ErrorBox error={err} />
          <Button type="submit" loading={busy} block>
            {mode === 'login' ? 'Đăng nhập' : mode === 'register' ? 'Tạo tài khoản' : otpSent ? 'Đặt lại mật khẩu' : 'Gửi mã OTP'}
          </Button>
        </form>
        <div className="mt-4 flex justify-between text-sm">
          {mode === 'forgot' ? (
            <button className="link" onClick={() => { setMode('login'); setOtpSent(false); setErr(null); }}>
              Quay lại đăng nhập
            </button>
          ) : (
            <button className="link" onClick={() => { setMode('forgot'); setErr(null); }}>
              Quên mật khẩu?
            </button>
          )}
          <Link to="/lookup" className="link">
            Tra cứu vé không cần đăng nhập
          </Link>
        </div>
      </div>
    </div>
  );
}
