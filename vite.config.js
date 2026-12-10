import process from 'node:process'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { authProxyTarget } from './authProxy.js'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'AUTH_');
  return { plugins: [react()], server: {
    host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: {
      '^/auth(?:/|$)': { target: authProxyTarget(env.AUTH_PROXY_TARGET), changeOrigin: false },
      '^/api(?:/|$)': { target: authProxyTarget(env.AUTH_PROXY_TARGET), changeOrigin: false },
    },
  } };
})
