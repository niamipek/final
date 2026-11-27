import * as jwt from 'jsonwebtoken';
import { env } from '@fb/common';

/** Header chứa lookupToken (UC32). */
export const LOOKUP_HEADER = 'x-lookup-token';
const TTL_SECONDS = 30 * 60;

/** JWT HS256 ngắn hạn (30 phút), chỉ có quyền trên đúng một booking. booking-service tự ký và tự verify. */
export function signLookupToken(bookingId: string) {
  return {
    lookupToken: jwt.sign({ bid: bookingId, scope: 'booking.lookup' }, env('LOOKUP_TOKEN_SECRET'), { algorithm: 'HS256', expiresIn: TTL_SECONDS }),
    expiresIn: TTL_SECONDS,
  };
}

/** Trả về bookingId nếu token hợp lệ, ngược lại undefined. */
export function verifyLookupToken(token?: string): string | undefined {
  if (!token) return undefined;
  try {
    const p = jwt.verify(token, env('LOOKUP_TOKEN_SECRET'), { algorithms: ['HS256'] }) as { bid?: string; scope?: string };
    return p.scope === 'booking.lookup' ? p.bid : undefined;
  } catch {
    return undefined;
  }
}
