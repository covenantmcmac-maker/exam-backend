import { AppState } from 'react-native';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { authApi } from '../api/endpoints';
import {
  clearSession,
  loadUser,
  saveUser,
  setToken,
  setUnauthorizedHandler,
} from '../api/client';
import type { Role, User } from '../api/types';

interface AuthState {
  user: User | null;
  loading: boolean;
  isTeacher: boolean;
  isAdmin: boolean;
  login: (identifier: string, password: string) => Promise<User>;
  register: (payload: {
    name: string;
    email: string;
    password: string;
    role: Exclude<Role, 'admin'>;
    schoolId: string;
    matricNumber?: string;
  }) => Promise<User>;
  completeProfile: (payload: { schoolId?: string; matricNumber?: string }) => Promise<User>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const logout = useCallback(async () => {
    await clearSession();
    setUser(null);
  }, []);

  // Restore a stored session on cold start, then revalidate against the API.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const cached = await loadUser<User>();
      if (!cancelled && cached) setUser(cached);

      try {
        const { user: fresh } = await authApi.me();
        if (!cancelled) {
          setUser(fresh);
          await saveUser(fresh);
        }
      } catch {
        // No/expired token, or the API is unreachable. If we had no cached
        // user we stay logged out; a cached user keeps offline access to
        // the shell until they next hit a protected endpoint.
        if (!cancelled && !cached) await clearSession();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Heartbeat so the admin can see who is online. Only while the app is in view.
  const signedIn = !!user;
  useEffect(() => {
    if (!signedIn) return;
    const ping = () => {
      if (AppState.currentState !== 'background') void authApi.ping().catch(() => undefined);
    };
    const timer = setInterval(ping, 60000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') ping();
    });
    ping();
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [signedIn]);

  // Any 401 from the API drops the session.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      void logout();
    });
    return () => setUnauthorizedHandler(null);
  }, [logout]);

  const persist = useCallback(async (token: string, nextUser: User) => {
    await setToken(token);
    await saveUser(nextUser);
    setUser(nextUser);
  }, []);

  const login = useCallback(
    async (identifier: string, password: string) => {
      const res = await authApi.login(identifier.trim(), password);
      await persist(res.token, res.user);
      return res.user;
    },
    [persist]
  );

  const register = useCallback(
    async (payload: {
      name: string;
      email: string;
      password: string;
      role: Exclude<Role, 'admin'>;
      schoolId: string;
      matricNumber?: string;
    }) => {
      const res = await authApi.register({
        ...payload,
        name: payload.name.trim(),
        email: payload.email.trim().toLowerCase(),
        matricNumber: payload.matricNumber?.trim().toUpperCase(),
      });
      await persist(res.token, res.user);
      return res.user;
    },
    [persist]
  );

  const completeProfile = useCallback(
    async (payload: { schoolId?: string; matricNumber?: string }) => {
      const res = await authApi.completeProfile({
        ...payload,
        matricNumber: payload.matricNumber?.trim().toUpperCase(),
      });
      await saveUser(res.user);
      setUser(res.user);
      return res.user;
    },
    []
  );

  const refresh = useCallback(async () => {
    try {
      const { user: fresh } = await authApi.me();
      setUser(fresh);
      await saveUser(fresh);
    } catch {
      /* ignore transient refresh failures */
    }
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      isTeacher: user?.role === 'teacher' || user?.role === 'admin',
      isAdmin: user?.role === 'admin',
      login,
      register,
      completeProfile,
      logout,
      refresh,
    }),
    [user, loading, login, register, completeProfile, logout, refresh]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
