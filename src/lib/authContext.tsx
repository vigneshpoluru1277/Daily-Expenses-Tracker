import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { CurrencyCode, PublicUser } from '../shared/types.ts';
import { apiFetch, setAuthToken, setUnauthorizedHandler } from './api.ts';
import { supabase } from './supabase.js';
import { restoreSupabaseProfile } from './supabaseService.ts';

export type ToastType = 'success' | 'error' | 'info' | 'warning';

export interface ToastMessage {
  id: string;
  type: ToastType;
  message: string;
}

interface AppContextValue {
  user: PublicUser | null;
  setUser: (u: PublicUser | null) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  setThemeMode: (mode: 'light' | 'dark') => void;
  currency: CurrencyCode;
  syncVersion: number;
  bumpSync: (serverRevision?: number) => void;
  toasts: ToastMessage[];
  notify: (type: ToastType, message: string) => void;
  dismissToast: (id: string) => void;
  signInSuccess: (token: string, user: PublicUser, revision?: number) => void;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  adminClaimAvailable: boolean;
  allowPublicRegistration: boolean;
  refreshBootstrap: () => Promise<void>;
  passwordRecoveryMode: boolean;
  clearPasswordRecovery: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('expenseflow_theme');
      if (saved === 'dark' || saved === 'light') return saved;
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'light';
  });
  const [syncVersion, setSyncVersion] = useState(1);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [adminClaimAvailable, setAdminClaimAvailable] = useState(false);
  const [allowPublicRegistration, setAllowPublicRegistration] = useState(true);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((type: ToastType, message: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const applyTheme = useCallback((mode: 'light' | 'dark') => {
    setTheme(mode);
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', mode === 'dark');
    }
    try {
      window.localStorage.setItem('expenseflow_theme', mode);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  const toggleTheme = useCallback(() => {
    applyTheme(theme === 'dark' ? 'light' : 'dark');
  }, [applyTheme, theme]);

  const bumpSync = useCallback((_serverRevision?: number) => {
    setSyncVersion((v) => v + 1);
  }, []);

  const refreshBootstrap = useCallback(async () => {
    try {
      const res = await apiFetch<{
        adminClaimAvailable: boolean;
        allowPublicRegistration: boolean;
      }>('/api/bootstrap/status');
      setAdminClaimAvailable(res.adminClaimAvailable);
      setAllowPublicRegistration(res.allowPublicRegistration);
    } catch {
      // ignore transient boot error
    }
  }, []);

  // Restore active Supabase session & subscribe to auth state changes
  useEffect(() => {
    let active = true;
    void refreshBootstrap();

    void restoreSupabaseProfile().then((restored) => {
      if (!active || !restored) return;
      setAuthToken(restored.token);
      setUser(restored.user);
      if (restored.user.preferences.theme === 'dark' || restored.user.preferences.theme === 'light') {
        applyTheme(restored.user.preferences.theme);
      }
      setSyncVersion((v) => v + 1);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecoveryMode(true);
        if (session) setAuthToken(session.access_token);
        return;
      }
      if (event === 'SIGNED_OUT') {
        setAuthToken(null);
        setUser(null);
        void refreshBootstrap();
        return;
      }
      if (event === 'TOKEN_REFRESHED' && session) {
        setAuthToken(session.access_token);
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [applyTheme, refreshBootstrap]);

  const signOut = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore logout error if session already expired
    }
    setAuthToken(null);
    setUser(null);
    void refreshBootstrap();
  }, [refreshBootstrap]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthToken(null);
      setUser(null);
      notify('warning', 'Your session expired. Please sign in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, [notify]);

  const signInSuccess = useCallback((token: string, nextUser: PublicUser) => {
    setAuthToken(token);
    setUser(nextUser);
    if (nextUser.preferences.theme === 'dark' || nextUser.preferences.theme === 'light') {
      applyTheme(nextUser.preferences.theme);
    }
    setSyncVersion((v) => v + 1);
    void refreshBootstrap();
  }, [applyTheme, refreshBootstrap]);

  const refreshProfile = useCallback(async () => {
    try {
      const res = await apiFetch<{ user: PublicUser; revision: number }>('/api/auth/me');
      setUser(res.user);
      setSyncVersion((v) => v + 1);
    } catch {
      // handled by unauthorized handler if 401
    }
  }, []);

  // Supabase Realtime subscription for live updates across tabs/devices
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`expenseflow-sync-${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, () => {
        setSyncVersion((v) => v + 1);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, () => {
        setSyncVersion((v) => v + 1);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'budgets' }, () => {
        setSyncVersion((v) => v + 1);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'credits' }, () => {
        setSyncVersion((v) => v + 1);
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user]);

  const currency: CurrencyCode = user?.preferences.currency ?? 'INR';

  return (
    <AppContext.Provider
      value={{
        user,
        setUser,
        theme,
        toggleTheme,
        setThemeMode: applyTheme,
        currency,
        syncVersion,
        bumpSync,
        toasts,
        notify,
        dismissToast,
        signInSuccess,
        signOut,
        refreshProfile,
        adminClaimAvailable,
        allowPublicRegistration,
        refreshBootstrap,
        passwordRecoveryMode,
        clearPasswordRecovery: () => setPasswordRecoveryMode(false),
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
