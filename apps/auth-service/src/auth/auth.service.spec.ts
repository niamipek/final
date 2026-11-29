import { createHash, generateKeyPairSync, randomUUID } from 'crypto';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as bcrypt from 'bcryptjs';
import * as jwt from 'jsonwebtoken';
import { AuthService } from './auth.service';

/**
 * Unit test AuthService: Prisma được thay bằng bản giả lưu trong bộ nhớ (không cần DB),
 * cặp khóa RS256 sinh tạm cho mỗi lần chạy test.
 */

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const keyDir = mkdtempSync(join(tmpdir(), 'auth-spec-'));
writeFileSync(join(keyDir, 'jwt-private.pem'), privateKey);
process.env.JWT_PRIVATE_KEY_FILE = join(keyDir, 'jwt-private.pem');

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

type Row = Record<string, any>;

/** Khớp `where` kiểu Prisma đơn giản: so bằng từng field (null nghĩa là IS NULL). */
const matches = (row: Row, where: Row) => Object.entries(where).every(([k, v]) => (v === null ? row[k] == null : row[k] === v));

function fakePrisma() {
  const db = { users: [] as Row[], refreshTokens: [] as Row[], resets: [] as Row[], outbox: [] as Row[] };
  const updateMany = (rows: Row[]) => async ({ where, data }: Row) => {
    const hit = rows.filter((r) => matches(r, where));
    hit.forEach((r) => Object.assign(r, data));
    return { count: hit.length };
  };
  const prisma: any = {
    db,
    user: {
      findUnique: async ({ where }: Row) => db.users.find((u) => matches(u, where)) ?? null,
      findUniqueOrThrow: async ({ where }: Row) => {
        const u = db.users.find((x) => matches(x, where));
        if (!u) throw new Error('not found');
        return u;
      },
      create: async ({ data }: Row) => {
        const u = { id: randomUUID(), role: 'CUSTOMER', status: 'ACTIVE', phone: null, createdAt: new Date(), ...data };
        db.users.push(u);
        return u;
      },
      update: async ({ where, data }: Row) => Object.assign(db.users.find((u) => matches(u, where))!, data),
    },
    refreshToken: {
      create: async ({ data }: Row) => {
        const t = { id: randomUUID(), revokedAt: null, ...data };
        db.refreshTokens.push(t);
        return t;
      },
      findUnique: async ({ where }: Row) => {
        const t = db.refreshTokens.find((x) => matches(x, where));
        return t ? { ...t, user: db.users.find((u) => u.id === t.userId) } : null;
      },
      updateMany: updateMany(db.refreshTokens),
    },
    passwordReset: {
      create: async ({ data }: Row) => {
        const r = { id: randomUUID(), attempts: 0, usedAt: null, createdAt: new Date(), ...data };
        db.resets.push(r);
        return r;
      },
      findFirst: async ({ where }: Row) => db.resets.filter((r) => matches(r, where)).pop() ?? null,
      update: async ({ where, data }: Row) => {
        const r = db.resets.find((x) => matches(x, where))!;
        if (data.attempts?.increment) r.attempts += data.attempts.increment;
        else Object.assign(r, data);
        return r;
      },
      updateMany: updateMany(db.resets),
    },
    outbox: { create: async ({ data }: Row) => db.outbox.push(data) },
    $transaction: async (arg: any) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg)),
  };
  return prisma;
}

/** Chờ promise bị reject và trả về [HTTP status, errorCode] của AppException. */
async function errorOf(p: Promise<unknown>): Promise<[number, string]> {
  try {
    await p;
  } catch (e: any) {
    return [e.getStatus(), e.errorCode];
  }
  throw new Error('expected rejection');
}

const PASSWORD = 'Secret@123';

describe('AuthService', () => {
  let prisma: ReturnType<typeof fakePrisma>;
  let auth: AuthService;

  beforeEach(() => {
    prisma = fakePrisma();
    auth = new AuthService(prisma);
  });

  const register = (email = 'An@Example.test') => auth.register({ email, password: PASSWORD, fullName: '  Nguyen An  ' } as any);

  describe('register', () => {
    it('chuẩn hóa email, trim tên, lưu mật khẩu dạng bcrypt và không trả passwordHash', async () => {
      const user = await register();
      expect(user).toMatchObject({ email: 'an@example.test', fullName: 'Nguyen An', role: 'CUSTOMER' });
      expect(user).not.toHaveProperty('passwordHash');
      const stored = prisma.db.users[0];
      expect(stored.passwordHash).not.toBe(PASSWORD);
      expect(await bcrypt.compare(PASSWORD, stored.passwordHash)).toBe(true);
    });

    it('email đã tồn tại (khác hoa thường) → 409 EMAIL_ALREADY_EXISTS', async () => {
      await register('an@example.test');
      expect(await errorOf(register('AN@EXAMPLE.TEST'))).toEqual([409, 'EMAIL_ALREADY_EXISTS']);
    });
  });

  describe('login', () => {
    beforeEach(() => register());

    it('đúng mật khẩu → access token RS256 (15 phút) chứa sub, role; refresh token chỉ lưu dạng hash', async () => {
      const res = await auth.login('an@example.test', PASSWORD);
      const claims = jwt.verify(res.accessToken, publicKey, { algorithms: ['RS256'], issuer: 'flight-booking-auth' }) as jwt.JwtPayload;
      expect(claims).toMatchObject({ sub: res.user.id, role: 'CUSTOMER', email: 'an@example.test' });
      expect(claims.exp! - claims.iat!).toBe(15 * 60);
      expect(res.expiresIn).toBe(900);
      expect(prisma.db.refreshTokens).toHaveLength(1);
      expect(prisma.db.refreshTokens[0].tokenHash).toBe(sha256(res.refreshToken));
      expect(JSON.stringify(prisma.db.refreshTokens)).not.toContain(res.refreshToken);
    });

    it('sai mật khẩu và email không tồn tại trả cùng một lỗi 401 (không lộ email nào đã đăng ký)', async () => {
      expect(await errorOf(auth.login('an@example.test', 'wrong'))).toEqual([401, 'INVALID_CREDENTIALS']);
      expect(await errorOf(auth.login('nobody@example.test', PASSWORD))).toEqual([401, 'INVALID_CREDENTIALS']);
    });

    it('tài khoản bị khóa → 403 ACCOUNT_LOCKED, không cấp token', async () => {
      prisma.db.users[0].status = 'LOCKED';
      expect(await errorOf(auth.login('an@example.test', PASSWORD))).toEqual([403, 'ACCOUNT_LOCKED']);
      expect(prisma.db.refreshTokens).toHaveLength(0);
    });
  });

  describe('refresh (rotation)', () => {
    let first: { refreshToken: string };
    beforeEach(async () => {
      await register();
      first = await auth.login('an@example.test', PASSWORD);
    });

    it('cấp cặp token mới và thu hồi refresh token cũ', async () => {
      const next = await auth.refresh(first.refreshToken);
      expect(next.refreshToken).not.toBe(first.refreshToken);
      const old = prisma.db.refreshTokens.find((t: Row) => t.tokenHash === sha256(first.refreshToken));
      expect(old.revokedAt).toBeInstanceOf(Date);
    });

    it('dùng lại refresh token cũ sau khi đã rotate → 401', async () => {
      await auth.refresh(first.refreshToken);
      expect(await errorOf(auth.refresh(first.refreshToken))).toEqual([401, 'INVALID_REFRESH_TOKEN']);
    });

    it('refresh token hết hạn hoặc không tồn tại → 401', async () => {
      prisma.db.refreshTokens[0].expiresAt = new Date(Date.now() - 1000);
      expect(await errorOf(auth.refresh(first.refreshToken))).toEqual([401, 'INVALID_REFRESH_TOKEN']);
      expect(await errorOf(auth.refresh('random-token'))).toEqual([401, 'INVALID_REFRESH_TOKEN']);
    });

    it('hai request refresh cùng lúc với một token: chỉ một request thành công', async () => {
      const results = await Promise.allSettled([auth.refresh(first.refreshToken), auth.refresh(first.refreshToken)]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    });

    it('logout thu hồi token, sau đó không refresh được nữa', async () => {
      await auth.logout(prisma.db.users[0].id, first.refreshToken);
      expect(await errorOf(auth.refresh(first.refreshToken))).toEqual([401, 'INVALID_REFRESH_TOKEN']);
    });
  });

  describe('changePassword', () => {
    it('sai mật khẩu hiện tại → 400; đúng thì đổi mật khẩu và đăng xuất mọi thiết bị', async () => {
      const user = await register();
      const session = await auth.login('an@example.test', PASSWORD);
      expect(await errorOf(auth.changePassword(user.id, { currentPassword: 'wrong', newPassword: 'New@12345' } as any))).toEqual([
        400,
        'INVALID_PASSWORD',
      ]);

      await auth.changePassword(user.id, { currentPassword: PASSWORD, newPassword: 'New@12345' } as any);
      expect(await errorOf(auth.refresh(session.refreshToken))).toEqual([401, 'INVALID_REFRESH_TOKEN']);
      expect(await errorOf(auth.login('an@example.test', PASSWORD))).toEqual([401, 'INVALID_CREDENTIALS']);
      await expect(auth.login('an@example.test', 'New@12345')).resolves.toHaveProperty('accessToken');
    });
  });

  describe('quên mật khẩu (OTP)', () => {
    const otpFromOutbox = (prisma: any): string => prisma.db.outbox.at(-1).payload.data.otp;

    beforeEach(() => register());

    it('email không tồn tại vẫn trả thành công nhưng không phát event (không lộ email)', async () => {
      await expect(auth.forgotPassword('nobody@example.test')).resolves.toMatchObject({ success: true });
      expect(prisma.db.outbox).toHaveLength(0);
    });

    it('phát event chứa OTP 6 số qua outbox, DB chỉ lưu hash của OTP', async () => {
      await auth.forgotPassword('an@example.test');
      expect(prisma.db.outbox).toHaveLength(1);
      const otp = otpFromOutbox(prisma);
      expect(otp).toMatch(/^\d{6}$/);
      expect(prisma.db.resets[0].otpHash).toBe(sha256(otp));
    });

    it('OTP đúng → đổi được mật khẩu, OTP chỉ dùng được một lần', async () => {
      await auth.forgotPassword('an@example.test');
      const otp = otpFromOutbox(prisma);
      await auth.resetPassword({ email: 'an@example.test', otp, newPassword: 'Reset@123' } as any);
      await expect(auth.login('an@example.test', 'Reset@123')).resolves.toHaveProperty('accessToken');
      expect(await errorOf(auth.resetPassword({ email: 'an@example.test', otp, newPassword: 'Again@123' } as any))).toEqual([
        400,
        'INVALID_OTP',
      ]);
    });

    it('nhập sai OTP 5 lần thì khóa mã, kể cả OTP đúng cũng bị từ chối (chống dò OTP)', async () => {
      await auth.forgotPassword('an@example.test');
      const otp = otpFromOutbox(prisma);
      const wrong = otp === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i++) {
        expect(await errorOf(auth.resetPassword({ email: 'an@example.test', otp: wrong, newPassword: 'X@123456' } as any))).toEqual([
          400,
          'INVALID_OTP',
        ]);
      }
      expect(await errorOf(auth.resetPassword({ email: 'an@example.test', otp, newPassword: 'X@123456' } as any))).toEqual([
        400,
        'INVALID_OTP',
      ]);
    });
  });
});
