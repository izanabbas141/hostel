import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { DEFAULT_BRAND, fillBrand } from './shared/brand.ts';

export default defineConfig({
  plugins: [
    react(),
    // In a build the placeholders stay, and the server fills them from the owner's settings.
    { name: 'brand', apply: 'serve', transformIndexHtml: (html) => fillBrand(html, DEFAULT_BRAND) },
  ],
  // Embedded data: fonts would be blocked by the content security policy.
  build: { assetsInlineLimit: 0 },
  // The Host header must pass through unchanged, or the server's same-origin check refuses every form.
  server: { proxy: { '/api': { target: `http://127.0.0.1:${process.env.PORT || 3001}`, changeOrigin: false } } },
});
