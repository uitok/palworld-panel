import React, { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Job, ServerMetrics, ServerStatus, SessionInfo } from '../types';
import { appEvents, readAppStorage, writeAppStorage } from '../config/defaults';
import { authApi } from '../api/auth';
import { ServerStoreContext } from './serverStoreContext';

type AuthState = 'loading' | 'register' | 'login' | 'authenticated' | 'unavailable';

export const ServerStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const queryClient = useQueryClient();
  const [authState, setAuthState] = useState<AuthState>('loading');
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [autoRefresh, setAutoRefreshState] = useState<boolean>(true);
  const [refreshKey, setRefreshKey] = useState<number>(0);
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [metrics, setMetrics] = useState<ServerMetrics | null>(null);
  const [jobs, setJobsState] = useState<Job[]>([]);
  const [isSidebarCollapsed, setIsSidebarCollapsedState] = useState<boolean>(() => {
    return readAppStorage('sidebarCollapsed') === 'true';
  });

  const refreshAuthentication = useCallback(async () => {
    try {
      const next = await authApi.status();
      if (next.authenticated && next.user) {
        setSession(next.user);
        setAuthState('authenticated');
      } else {
        setSession(null);
        setAuthState(next.initialized ? 'login' : 'register');
      }
    } catch {
      setSession(null);
      setAuthState('unavailable');
    }
  }, []);

  useEffect(() => {
    void refreshAuthentication();
  }, [refreshAuthentication]);

  useEffect(() => {
    const onAuthError = () => {
      // Drop everything the previous account cached. The query client resets
      // synchronously and never issues a request here, so a 401 can't fan out
      // into a burst of refetches against an already dead session.
      queryClient.clear();
      setSession(null);
      setAuthState('login');
    };
    window.addEventListener(appEvents.authError, onAuthError);
    window.addEventListener(appEvents.legacyAuthError, onAuthError);
    return () => {
      window.removeEventListener(appEvents.authError, onAuthError);
      window.removeEventListener(appEvents.legacyAuthError, onAuthError);
    };
  }, [queryClient]);

  const completeAuthentication = (nextSession: SessionInfo) => {
    queryClient.clear();
    setSession(nextSession);
    setAuthState('authenticated');
  };

  const logout = async () => {
    try {
      await authApi.logout();
    } finally {
      // Runs even when the logout request itself fails: the panel is about to
      // forget this account, so its cached data must not survive in memory.
      queryClient.clear();
      setSession(null);
      setAuthState('login');
    }
  };

  const setAutoRefresh = (auto: boolean) => setAutoRefreshState(auto);
  const triggerRefresh = () => setRefreshKey((previous) => previous + 1);
  const setJobs = (nextJobs: Job[]) => setJobsState(Array.isArray(nextJobs) ? nextJobs : []);
  const setIsSidebarCollapsed = (collapsed: boolean) => {
    setIsSidebarCollapsedState(collapsed);
    writeAppStorage('sidebarCollapsed', String(collapsed));
  };

  return (
    <ServerStoreContext.Provider
      value={{
        authState,
        session,
        completeAuthentication,
        refreshAuthentication,
        logout,
        autoRefresh,
        setAutoRefresh,
        refreshKey,
        triggerRefresh,
        status,
        setStatus,
        metrics,
        setMetrics,
        jobs,
        setJobs,
        isSidebarCollapsed,
        setIsSidebarCollapsed,
      }}
    >
      {children}
    </ServerStoreContext.Provider>
  );
};
