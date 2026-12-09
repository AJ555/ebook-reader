import { defineConfig } from 'vite';
// @ts-ignore plain JS module shared with server.mjs
import { handleProxy } from './proxy.mjs';

// Some book sites send no CORS headers, so the browser build fetches them
// through a small allow-listed proxy (server.mjs does the same in production;
// the phone app fetches natively and needs neither).
export default defineConfig({
  plugins: [
    {
      name: 'quire-proxy',
      configureServer(server) {
        server.middlewares.use((req, res, next) => (req.url?.startsWith('/proxy?') ? handleProxy(req, res) : next()));
      },
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => (req.url?.startsWith('/proxy?') ? handleProxy(req, res) : next()));
      },
    },
  ],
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
