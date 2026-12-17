import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';

const V19_ROOT = path.resolve('IMAMON_Antigravity_V19');

function serveV19AppearancePlugin(): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = req.url?.split('?')[0] ?? '';
    if (!url.startsWith('/assets/appearance/')) {
      next();
      return;
    }
    const rel = decodeURIComponent(url.slice('/assets/appearance/'.length));
    const fp = path.resolve(V19_ROOT, rel);
    if (!fp.startsWith(V19_ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
      next();
      return;
    }
    const ext = path.extname(fp).toLowerCase();
    const mime =
      ext === '.png'
        ? 'image/png'
        : ext === '.jpg' || ext === '.jpeg'
          ? 'image/jpeg'
          : 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    fs.createReadStream(fp).pipe(res);
  };

  return {
    name: 'serve-v19-appearance',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    }
  };
}

export default defineConfig({
  plugins: [preact(), serveV19AppearancePlugin()],
  build: {
    rollupOptions: {
      input: {
        main: path.resolve('index.html'),
        debug: path.resolve('debug.html'),
        proto3d: path.resolve('proto3d.html'),
        battle2d: path.resolve('battle2d.html'),
        cutout: path.resolve('cutout.html'),
        frames: path.resolve('frames.html'),
        sim: path.resolve('sim.html')
      }
    }
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    watch: {
      ignored: [
        '**/public/**',
        '**/basedoc/**',
        '**/IMAMON_Antigravity_V19/**',
        '**/docs/**'
      ]
    }
  }
});
