import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { DEFAULT_BRAND, fillBrand } from './shared/brand.ts';

/** In development the placeholders are filled here. In a build they stay, and the server fills them from the owner's settings. */
const pages: Plugin = {
  name: 'pages', apply: 'serve',
  configureServer: (server) => { server.middlewares.use((req, _res, next) => { if (/^\/(admin|portal)(\/|\?|$)/.test(req.url ?? '')) req.url = '/app.html'; next(); }); },
  transformIndexHtml: (html) => fillBrand(html, DEFAULT_BRAND).replace('%SITE%', 'null'),
};
/** The two Latin fonts are asked for at once, so the text does not change shape after it appears. */
const fonts: Plugin = {
  name: 'fonts', apply: 'build',
  transformIndexHtml: { order: 'post', handler: (_html, { bundle }) => Object.keys(bundle ?? {}).filter((f) => /(dm-sans|manrope)-latin-wght-normal.*\.woff2$/.test(f))
    .map((f) => ({ tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `/${f}`, crossorigin: '' }, injectTo: 'head' as const })) },
};

export default defineConfig({
  plugins: [react(), pages, fonts],
  // Embedded data: fonts would be blocked by the content security policy.
  build: { assetsInlineLimit: 0, rollupOptions: { input: ['index.html', 'app.html'] } },
  // The Host header must pass through unchanged, or the server's same-origin check refuses every form.
  server: { proxy: { '/api': { target: `http://127.0.0.1:${process.env.PORT || 3001}`, changeOrigin: false } } },
});
