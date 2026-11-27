import * as fs from 'fs';
import * as path from 'path';
import { env } from '@fb/common';

/** Private key (chỉ auth-service giữ) để ký access token RS256. */
export function readKey(varName: 'JWT_PRIVATE_KEY_FILE' | 'JWT_PUBLIC_KEY_FILE'): string {
  return fs.readFileSync(path.resolve(process.cwd(), env(varName)), 'utf8');
}
