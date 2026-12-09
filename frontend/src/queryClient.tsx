import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from './api/client';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 3000,
      gcTime: 5 * 60 * 1000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        if (error instanceof ApiError && error.status === 401) return false;
        return failureCount < 1;
      },
    },
  },
});

export { queryClient };

/**
 * Drops every cached query and mutation for the previous session.
 * Called on sign-out and on 401s so a later low-privilege account on the same
 * browser tab can never read data an administrator fetched earlier.
 */
export const resetQueryCache = () => {
  queryClient.clear();
  queryClient.getMutationCache().clear();
};

export const QueryProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);
