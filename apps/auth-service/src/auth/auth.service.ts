import { Injectable } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomInt } from 'crypto';
import * as jwt from 'jsonwebtoken';
import { badRequest, conflict, enqueueEvent, Events, forbidden, unauthorized } from '@fb/common';
import { Counter } from 'prom-client';
import { PrismaService } from '../prisma.service';
import { readKey } from '../keys';
import { User } from '../generated/prisma';
import { ChangePasswordDto, RegisterDto, ResetPasswordDto } from './auth.dto';

const ACCESS_TTL_SECONDS = 15 * 60;
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;

const loginCounter = new Counter({ name: 'auth_logins_total', help: 'Số lần đăng nhập theo kết quả', labelNames: ['result'] });

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function publicUser(u: User) {
  return { id: u.id, email: u.email, fullName: u.fullName, phone: u.phone, role: u.role, status: u.status, createdAt: u.createdAt };
}

@Injectable()
export class AuthService {
  private readonly privateKey = readKey('JWT_PRIVATE_KEY_FILE');

  constructor(private readonly prisma: PrismaService) {}

  async register(dto: RegisterDto) {
    const email = dto.email.toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) {
      throw conflict('EMAIL_ALREADY_EXISTS', 'Email đã được đăng ký');
    }
    const user = await this.prisma.user.create({
      data: { email, passwordHash: await bcrypt.hash(dto.password, 10), fullName: dto.fullName.trim(), phone: dto.phone },
    });
    return publicUser(user);
  }

  async login(email: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      loginCounter.inc({ result: 'invalid' });
      throw unauthorized('INVALID_CREDENTIALS', 'Email hoặc mật khẩu không đúng');
    }
    if (user.status === 'LOCKED') {
      loginCounter.inc({ result: 'locked' });
      throw forbidden('ACCOUNT_LOCKED', 'Tài khoản đã bị khóa');
    }
    loginCounter.inc({ result: 'ok' });
    return { ...(await this.issueTokens(user)), user: publicUser(user) };
  }

  /** Rotation: thu hồi refresh token cũ, cấp cặp token mới. */
  async refresh(refreshToken: string) {
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) }, include: { user: true } });
    if (!row || row.revokedAt || row.expiresAt < new Date()) {
      throw unauthorized('INVALID_REFRESH_TOKEN', 'Refresh token không hợp lệ hoặc đã bị thu hồi');
    }
    if (row.user.status === 'LOCKED') throw forbidden('ACCOUNT_LOCKED', 'Tài khoản đã bị khóa');
    const revoked = await this.prisma.refreshToken.updateMany({
      where: { id: row.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (revoked.count === 0) throw unauthorized('INVALID_REFRESH_TOKEN', 'Refresh token đã được sử dụng');
    return { ...(await this.issueTokens(row.user)), user: publicUser(row.user) };
  }

  async logout(userId: string, refreshToken?: string) {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null, ...(refreshToken ? { tokenHash: sha256(refreshToken) } : {}) },
      data: { revokedAt: new Date() },
    });
    return { success: true };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await bcrypt.compare(dto.currentPassword, user.passwordHash))) {
      throw badRequest('INVALID_PASSWORD', 'Mật khẩu hiện tại không đúng');
    }
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await bcrypt.hash(dto.newPassword, 10) } }),
      this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    return { success: true };
  }

  /** UC05: luôn trả thành công để không lộ email nào đã đăng ký. OTP gửi qua event cho notification. */
  async forgotPassword(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (user && user.status === 'ACTIVE') {
      const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const expiresAt = new Date(Date.now() + OTP_TTL_MS);
      await this.prisma.$transaction(async (tx) => {
        await tx.passwordReset.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
        await tx.passwordReset.create({ data: { userId: user.id, otpHash: sha256(otp), expiresAt } });
        await enqueueEvent(tx, Events.AuthPasswordResetRequested, {
          email: user.email,
          fullName: user.fullName,
          otp,
          expiresAt: expiresAt.toISOString(),
        });
      });
    }
    return { success: true, message: 'Nếu email tồn tại, mã OTP đã được gửi' };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email.toLowerCase() } });
    const reset = user
      ? await this.prisma.passwordReset.findFirst({ where: { userId: user.id, usedAt: null }, orderBy: { createdAt: 'desc' } })
      : null;
    if (!user || !reset || reset.expiresAt < new Date() || reset.attempts >= OTP_MAX_ATTEMPTS) {
      throw badRequest('INVALID_OTP', 'Mã OTP không hợp lệ hoặc đã hết hạn');
    }
    if (reset.otpHash !== sha256(dto.otp)) {
      await this.prisma.passwordReset.update({ where: { id: reset.id }, data: { attempts: { increment: 1 } } });
      throw badRequest('INVALID_OTP', 'Mã OTP không hợp lệ hoặc đã hết hạn');
    }
    await this.prisma.$transaction([
      this.prisma.passwordReset.update({ where: { id: reset.id }, data: { usedAt: new Date() } }),
      this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(dto.newPassword, 10) } }),
      this.prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    return { success: true };
  }

  private async issueTokens(user: User) {
    const accessToken = jwt.sign({ sub: user.id, email: user.email, role: user.role }, this.privateKey, {
      algorithm: 'RS256',
      expiresIn: ACCESS_TTL_SECONDS,
      issuer: 'flight-booking-auth',
    });
    const refreshToken = randomBytes(48).toString('base64url');
    await this.prisma.refreshToken.create({
      data: { userId: user.id, tokenHash: sha256(refreshToken), expiresAt: new Date(Date.now() + REFRESH_TTL_MS) },
    });
    return { accessToken, refreshToken, expiresIn: ACCESS_TTL_SECONDS, tokenType: 'Bearer' };
  }
}
