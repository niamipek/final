import { FixedWindowLimiter, isAdminPath, RATE_LOGIN, rateRulesFor, resolveRoute } from './routes';

describe('resolveRoute (API_ENDPOINTS §2)', () => {
  it.each([
    ['/api/auth/login', 'auth-service'],
    ['/api/users/me/saved-passengers', 'auth-service'],
    ['/api/admin/users/123', 'auth-service'],
    ['/api/flights/search', 'flight-service'],
    ['/api/admin/fare-families', 'flight-service'],
    ['/api/admin/reports/load-factor', 'flight-service'],
    ['/api/bookings/lookup', 'booking-service'],
    ['/api/admin/vouchers/GIAM10', 'booking-service'],
    ['/api/admin/reports/sales', 'booking-service'],
    ['/api/payments/vnpay/ipn', 'payment-service'],
    ['/api/admin/refunds/x/retry', 'payment-service'],
    ['/api/admin/reports/revenue', 'payment-service'],
    ['/api/admin/notifications', 'notification-service'],
  ])('%s → %s', (path, service) => {
    expect(resolveRoute(path)).toBe(service);
  });

  it('khớp nguyên đoạn đường dẫn, không khớp tiền tố một phần', () => {
    expect(resolveRoute('/api/flightsx')).toBeNull();
    expect(resolveRoute('/api/admin/reports/other')).toBeNull();
    expect(resolveRoute('/api/admin')).toBeNull();
    expect(resolveRoute('/internal/bookings/1')).toBeNull();
  });

  it('isAdminPath', () => {
    expect(isAdminPath('/api/admin/bookings')).toBe(true);
    expect(isAdminPath('/api/administrator')).toBe(false);
  });
});

describe('rate limit', () => {
  it('login và tra cứu PNR có giới hạn riêng, cộng thêm giới hạn chung', () => {
    expect(rateRulesFor('POST', '/api/auth/login').map((r) => r.name)).toEqual(['default', 'login']);
    expect(rateRulesFor('POST', '/api/bookings/lookup').map((r) => r.name)).toEqual(['default', 'lookup']);
    expect(rateRulesFor('GET', '/api/auth/login').map((r) => r.name)).toEqual(['default']);
  });

  it('cửa sổ cố định: request thứ 6 trong 1 phút bị chặn, sang cửa sổ mới thì mở lại', () => {
    const l = new FixedWindowLimiter();
    const t0 = 1_000_000;
    const results = Array.from({ length: 6 }, () => l.hit('1.1.1.1', RATE_LOGIN, t0).allowed);
    expect(results).toEqual([true, true, true, true, true, false]);
    expect(l.hit('2.2.2.2', RATE_LOGIN, t0).allowed).toBe(true);
    expect(l.hit('1.1.1.1', RATE_LOGIN, t0 + 60_000).allowed).toBe(true);
  });

  it('sweep dọn bucket hết hạn', () => {
    const l = new FixedWindowLimiter();
    l.hit('a', RATE_LOGIN, 0);
    l.hit('b', RATE_LOGIN, 50_000);
    l.sweep(60_000);
    expect(l.size).toBe(1);
  });
});
