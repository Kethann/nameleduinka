import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

/** Cloudflare Pages (free plan) refuses any single file over 25 MiB. */
const MAX_FILE_BYTES = 25 * 1024 * 1024;

/**
 * transformers.js loads the ONNX Runtime wasm from the jsDelivr CDN at run time,
 * but the bundler still copies a 27 MB fallback into dist/ that is never used and
 * is too big to deploy. Drop it, then make sure nothing else is over the limit.
 */
function deployableBundle(): Plugin {
  return {
    name: 'deployable-bundle',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const name of Object.keys(bundle)) {
        if (/(^|\/)ort-wasm[^/]*\.wasm$/.test(name)) delete bundle[name];
      }
      for (const [name, file] of Object.entries(bundle)) {
        const bytes = file.type === 'asset' ? (typeof file.source === 'string' ? file.source.length : file.source.byteLength) : file.code.length;
        if (bytes > MAX_FILE_BYTES) this.error(`${name} is ${(bytes / 1048576).toFixed(1)} MB; Cloudflare Pages allows 25 MB per file.`);
      }
    },
  };
}

// `npm run dev:phone` serves over HTTPS on the local network: phones only
// allow camera and motion access on secure origins.
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), deployableBundle(), ...(mode === 'phone' ? [basicSsl()] : [])],
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: {
        // three.js in its own file: it rarely changes, so after an update phones keep it from their cache and
        // only download the (smaller) app code again.
        manualChunks(id) {
          if (id.includes('node_modules/three/')) return 'three';
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
}));
