import { createReadStream, cpSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { defineConfig } from 'vite';

// The face tracker runs on WebAssembly files shipped inside its npm package. Serve them from this app
// (not a CDN) so the browser never needs a third-party host for its runtime. ONNX Runtime's WebAssembly
// is bundled by Vite automatically.
const vendorFolders = {
  '/vendor/mediapipe/wasm/': resolve('node_modules/@mediapipe/tasks-vision/wasm'),
};
const contentTypes = { '.wasm': 'application/wasm', '.js': 'text/javascript', '.mjs': 'text/javascript' };

function vendorRuntimeFiles() {
  return {
    name: 'qenilo-vendor-runtime-files',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = (request.url || '').split('?')[0];
        const prefix = Object.keys(vendorFolders).find(item => url.startsWith(item));
        if (!prefix) return next();
        const root = vendorFolders[prefix];
        let file;
        try {
          file = normalize(join(root, decodeURIComponent(url.slice(prefix.length))));
        } catch {
          return next();
        }
        // Only files inside the package folder: blocks ../ paths and look-alike sibling folders.
        if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) return next();
        response.setHeader('Content-Type', contentTypes[extname(file)] || 'application/octet-stream');
        createReadStream(file).pipe(response);
      });
    },
    writeBundle(options) {
      const outDir = options.dir || resolve('dist');
      cpSync(vendorFolders['/vendor/mediapipe/wasm/'], join(outDir, 'vendor/mediapipe/wasm'), { recursive: true });
    },
  };
}

export default defineConfig({
  plugins: [vendorRuntimeFiles()],
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/ws': { target: 'ws://127.0.0.1:8000', changeOrigin: true, ws: true },
    },
  },
});
