import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const defaultBackendPort = env.VITE_DEFAULT_BACKEND_PORT || '64217'
  const apiProxyTarget = env.VITE_DEV_API_PROXY_TARGET || env.VITE_DEFAULT_BACKEND_URL || `http://127.0.0.1:${defaultBackendPort}`
  const devPort = Number(env.VITE_DEV_PORT || '63107') || 63107

  return {
    plugins: [react()],
    build: {
      rolldownOptions: {
        output: {
          // Vite 8's supported manual chunk configuration.
          codeSplitting: {
            groups: [
              { name: 'vendor-leaflet', test: /[\\/]node_modules[\\/]leaflet[\\/]/ },
              { name: 'vendor-turf', test: /[\\/]node_modules[\\/]@turf[\\/]/ },
              {
                name: 'vendor-recharts',
                test: /[\\/]node_modules[\\/]recharts[\\/]/,
                // React is shared with the application entry and must stay outside the lazy chart chunk.
                includeDependenciesRecursively: false,
              },
            ],
          },
        },
      },
    },
    server: {
      port: devPort,
      proxy: {
        '/api': {
          target: apiProxyTarget,
          changeOrigin: false,
        }
      }
    },
    test: {
      environment: 'jsdom',
      setupFiles: './src/test/setup.ts',
      css: true,
      pool: 'threads',
      maxWorkers: 4,
      exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
    }
  }
})
