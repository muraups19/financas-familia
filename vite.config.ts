import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Content-Security-Policy for the static build (GitHub Pages / Electron have no server headers). */
function csp(): Plugin {
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    // Supabase (https/wss) — localhost only for the local stand-in used in development/e2e
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co https: http://localhost:* http://127.0.0.1:*",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
  return {
    name: 'csp-meta',
    apply: 'build',
    transformIndexHtml: (html) => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />\n    <meta name="referrer" content="strict-origin-when-cross-origin" />`),
  };
}

// base './' → relative asset URLs: the same build works on GitHub Pages (/<repo>/),
// any static host, and inside the Electron .exe (file://).
export default defineConfig({
  root: 'client',
  base: './',
  plugins: [react(), csp()],
  build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 900 },
  server: { port: 5173 },
});
