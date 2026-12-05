import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { cx } from './ui';
import { ErrorBoundary } from './ErrorBoundary';

export const BRAND = 'Final Airline';

/** Logo chữ (wordmark), không icon. */
function Wordmark() {
  return (
    <Link to="/" className="whitespace-nowrap text-[18px] font-bold tracking-[.01em] text-white no-underline">
      {BRAND}
    </Link>
  );
}

const topNav = ({ isActive }: { isActive: boolean }) =>
  cx('whitespace-nowrap text-white no-underline hover:underline underline-offset-[6px]', isActive && 'font-semibold underline');

function UserLinks({ onClick }: { onClick?: () => void }) {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  if (!user)
    return (
      <Link to="/login" onClick={onClick} className="text-white no-underline hover:underline">
        Đăng nhập
      </Link>
    );
  return (
    <>
      <NavLink to="/profile" onClick={onClick} className={({ isActive }) => cx(topNav({ isActive }), 'max-w-[12rem] truncate')}>
        {user.fullName}
      </NavLink>
      <button
        className="text-white hover:underline"
        onClick={async () => {
          onClick?.();
          await logout();
          nav('/');
        }}
      >
        Đăng xuất
      </button>
    </>
  );
}

/** Layout phía khách hàng: header nền brand đặc 56px, footer nhiều cột link. */
export function Layout() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const links = (
    <>
      <NavLink to="/" end className={topNav} onClick={close}>
        Đặt vé
      </NavLink>
      <NavLink to="/lookup" className={topNav} onClick={close}>
        Quản lý đặt chỗ
      </NavLink>
      <NavLink to="/lookup?checkin=1" className={() => topNav({ isActive: false })} onClick={close}>
        Làm thủ tục
      </NavLink>
      {user && (
        <NavLink to="/bookings" className={topNav} onClick={close}>
          Chuyến đi của tôi
        </NavLink>
      )}
      {user?.role === 'ADMIN' && (
        <NavLink to="/admin" className={topNav} onClick={close}>
          Quản trị
        </NavLink>
      )}
    </>
  );
  return (
    <div className="flex min-h-screen flex-col">
      <header className="bg-brand text-white">
        <div className="container-page flex h-header items-center gap-8">
          <Wordmark />
          <nav className="hidden flex-1 gap-6 lg:flex">{links}</nav>
          <div className="ml-auto hidden items-center gap-4 text-sm lg:flex">
            <span>VI · VND</span>
            <UserLinks />
          </div>
          <button className="ml-auto text-sm text-white underline lg:hidden" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Đóng' : 'Menu'}
          </button>
        </div>
        {open && (
          <nav className="container-page flex flex-col gap-3 border-t border-white/20 py-3 lg:hidden">
            {links}
            <UserLinks onClick={close} />
          </nav>
        )}
      </header>
      <main className="container-page flex-1 py-6">
        <ErrorBoundary>
          <Outlet />
        </ErrorBoundary>
      </main>
      <Footer />
    </div>
  );
}

function Footer() {
  const cols: [string, [string, string][]][] = [
    ['Đặt vé', [['Tìm chuyến bay', '/'], ['Quản lý đặt chỗ', '/lookup'], ['Làm thủ tục trực tuyến', '/lookup']]],
    ['Tài khoản', [['Đăng nhập / Đăng ký', '/login'], ['Chuyến đi của tôi', '/bookings'], ['Hồ sơ cá nhân', '/profile']]],
    ['Thông tin hành trình', [['Hành lý xách tay 7–10 kg', '/'], ['Thủ tục mở trước 24 giờ', '/lookup'], ['Hoàn, đổi vé theo điều kiện gói', '/']]],
    ['Hỗ trợ', [['Hotline 1900 0000', '/'], ['Thanh toán qua VNPay', '/'], ['Swagger API', '/docs']]],
  ];
  return (
    <footer className="border-t border-line bg-surface pb-6 pt-8 text-sm">
      <div className="container-page">
        <div className="grid grid-cols-2 gap-6 md:grid-cols-4">
          {cols.map(([h, items]) => (
            <div key={h}>
              <h3 className="mb-2 text-sm font-semibold">{h}</h3>
              <ul className="space-y-1">
                {items.map(([t, to]) => (
                  <li key={t}>
                    {to.startsWith('/docs') ? (
                      <a href={to} className="text-ink-2 no-underline hover:underline">
                        {t}
                      </a>
                    ) : (
                      <Link to={to} className="text-ink-2 no-underline hover:underline">
                        {t}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="mt-6 border-t border-line pt-4 text-xs text-ink-muted">
          {BRAND} · Đồ án môn Kiến trúc hướng dịch vụ (microservices). Thanh toán qua VNPay sandbox, không phát sinh giao dịch thật.
        </p>
      </div>
    </footer>
  );
}

/** Layout trang quản trị: header brand, menu chữ bên trái. */
export function AdminLayout() {
  const items: [string, string][] = [
    ['/admin', 'Tổng quan'],
    ['/admin/flights', 'Chuyến bay'],
    ['/admin/bookings', 'Booking'],
    ['/admin/payments', 'Thanh toán và hoàn tiền'],
    ['/admin/users', 'Người dùng'],
    ['/admin/catalog', 'Danh mục'],
  ];
  return (
    <div className="flex min-h-screen flex-col">
      <header className="bg-brand text-white">
        <div className="flex h-header items-center gap-4 px-4 md:px-6">
          <Wordmark />
          <span className="border border-white/60 px-2 text-xs font-semibold">QUẢN TRỊ</span>
          <div className="ml-auto flex items-center gap-4 text-sm">
            <Link to="/" className="text-white no-underline hover:underline">
              Trang khách hàng
            </Link>
            <UserLinks />
          </div>
        </div>
      </header>
      <div className="flex flex-1 flex-col md:flex-row">
        <aside className="border-b border-line bg-surface md:w-56 md:border-b-0 md:border-r">
          <nav className="flex overflow-x-auto md:flex-col md:py-2">
            {items.map(([to, label]) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/admin'}
                className={({ isActive }) =>
                  cx(
                    'whitespace-nowrap border-b-[3px] px-4 py-2.5 text-sm no-underline md:border-b-0 md:border-l-[3px]',
                    isActive ? 'border-brand bg-white font-semibold text-ink' : 'border-transparent text-ink-2 hover:bg-surface-2',
                  )
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
        </aside>
        <main className="min-w-0 flex-1 p-4 md:p-6">
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
