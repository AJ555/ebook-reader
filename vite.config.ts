import { defineConfig } from 'vite';

// Project Gutenberg book files are not served with CORS headers, so the
// in-app store downloads them through this proxy (server.mjs does the same
// job in production).
export default defineConfig({
  server: {
    proxy: {
      '/gutenberg': {
        target: 'https://www.gutenberg.org',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/gutenberg/, ''),
      },
    },
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
