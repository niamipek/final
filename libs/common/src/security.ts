import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import { forbidden, unauthorized } from './errors';

export const USER_ID_HEADER = 'x-user-id';
export const USER_ROLE_HEADER = 'x-user-role';
export const INTERNAL_KEY_HEADER = 'x-internal-key';

export type Role = 'CUSTOMER' | 'ADMIN';

export interface RequestUser {
  id: string;
  role: Role;
}

/** Người dùng do Gateway xác thực (header `x-user-id`, `x-user-role`). Có thể là undefined với route Public/Lookup. */
export function userFromRequest(req: Request): RequestUser | undefined {
  const id = req.headers[USER_ID_HEADER] as string | undefined;
  const role = req.headers[USER_ROLE_HEADER] as Role | undefined;
  return id ? { id, role: role ?? 'CUSTOMER' } : undefined;
}

/** Lấy user đã đăng nhập; route có decorator này bắt buộc phải có user. */
export const CurrentUser = createParamDecorator((optional: boolean | undefined, ctx: ExecutionContext) => {
  const user = userFromRequest(ctx.switchToHttp().getRequest<Request>());
  if (!user && !optional) throw unauthorized('UNAUTHORIZED', 'Cần đăng nhập');
  return user;
});

/** Lớp phòng thủ thứ hai cho route admin (Gateway đã kiểm tra role trước). */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const user = userFromRequest(ctx.switchToHttp().getRequest<Request>());
    if (!user) throw unauthorized('UNAUTHORIZED', 'Cần đăng nhập');
    if (user.role !== 'ADMIN') throw forbidden('FORBIDDEN', 'Chỉ dành cho quản trị viên');
    return true;
  }
}

/** Bảo vệ `/internal/*`: chỉ service trong mạng Docker có `INTERNAL_API_KEY` mới gọi được. */
@Injectable()
export class InternalKeyGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    const given = Buffer.from(String(req.headers[INTERNAL_KEY_HEADER] ?? ''));
    const expected = Buffer.from(process.env.INTERNAL_API_KEY ?? '');
    if (!expected.length || given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw forbidden('INVALID_INTERNAL_KEY', 'Lời gọi nội bộ không hợp lệ');
    }
    return true;
  }
}
