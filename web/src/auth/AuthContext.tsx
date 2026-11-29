import { createContext, ReactNode, useContext, useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AuthUser, getSession, onSessionChange, post, Session, setSession } from '../api/client';

interface AuthValue {
  user: AuthUser | null;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  updateUser: (u: AuthUser) => void;
}

const Ctx = createContext<AuthValue>(null as unknown as AuthValue);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setS] = useState<Session | null>(getSession());
  const qc = useQueryClient();

  useEffect(() => onSessionChange(setS), []);

  const value: AuthValue = {
    user: session?.user ?? null,
    async login(email, password) {
      const res = await post<Session>('/auth/login', { email, password });
      setSession({ accessToken: res.accessToken, refreshToken: res.refreshToken, user: res.user });
      qc.clear();
      return res.user;
    },
    async logout() {
      const s = getSession();
      try {
        if (s) await post('/auth/logout', { refreshToken: s.refreshToken });
      } catch {
        /* token đã hết hạn thì bỏ qua */
      }
      setSession(null);
      qc.clear();
    },
    updateUser(u) {
      const s = getSession();
      if (s) setSession({ ...s, user: u });
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);

/** Chặn route cần đăng nhập (và cần role ADMIN nếu `admin`). Chưa đăng nhập thì chuyển sang /login rồi quay lại. */
export function RequireAuth({ children, admin }: { children: ReactNode; admin?: boolean }) {
  const { user } = useAuth();
  const loc = useLocation();
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (admin && user.role !== 'ADMIN') return <Navigate to="/" replace />;
  return <>{children}</>;
}
