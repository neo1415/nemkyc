import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { fileURLToPath } from "node:url";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  // Production builds drop console.log/info/debug: many print form answers or account details
  // (audit S-24). console.warn and console.error stay for real problems.
  esbuild: mode === 'production'
    ? { pure: ['console.log', 'console.info', 'console.debug'], drop: ['debugger'] }
    : undefined,
  server: {
    host: "localhost",
    port: 3000,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        secure: false,
      }
    }
  },
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(projectRoot, "./src"),
    },
  },
  build: {
    rollupOptions: {
      onwarn(warning, warn) {
        // Suppress jsx warnings from rolldown
        if (warning.code === 'INVALID_OPTION' && warning.message.includes('jsx')) {
          return;
        }
        warn(warning);
      }
    }
  },
  test: {
    globals: true,
    environment: 'jsdom',
    // Heavy MUI/dialog renders intermittently exceed vitest's 5s default when files run in
    // parallel, which made CI red at random. The tests themselves are fast; this is headroom.
    testTimeout: 30000,
    hookTimeout: 30000,
    // CI has no VITE_* secrets; src/firebase/config.ts calls getAuth() at import time and
    // throws auth/invalid-api-key when the key is undefined. Tests never hit the network.
    env: {
      VITE_FIREBASE_API_KEY: 'test-api-key',
      VITE_FIREBASE_AUTH_DOMAIN: 'test.firebaseapp.com',
      VITE_FIREBASE_PROJECT_ID: 'test-project',
      VITE_FIREBASE_STORAGE_BUCKET: 'test-project.appspot.com',
      VITE_FIREBASE_MESSAGING_SENDER_ID: '0',
      VITE_FIREBASE_APP_ID: '1:0:web:test',
      VITE_API_BASE_URL: 'http://localhost:3001',
      VITE_VERIFICATION_MODE: 'mock',
    },
    setupFiles: ['./src/test-setup.ts'],
    // The data grid imports its own stylesheet; run it through Vite so tests can render the real grid.
    server: { deps: { inline: [/@mui\/x-data-grid/] } },
    include: [
      'src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
      'server-utils/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
      'server-services/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'
    ],
    css: {
      modules: {
        classNameStrategy: 'non-scoped'
      }
    }
  },
}));
