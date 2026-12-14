import dotenv from 'dotenv';
import express, { Express } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApiApp } from './src/server/app';
import { api } from './src/server/cloudFunction';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

export { api, createApiApp };

export async function createStandaloneServerApp(options?: {
  enableVite?: boolean;
  distDir?: string;
}): Promise<{ app: Express; httpServer: http.Server }> {
  const app = createApiApp();
  const httpServer = http.createServer(app);
  const useVite = options?.enableVite ?? !IS_PROD;

  if (useVite) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: !hmrDisabled,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = options?.distDir ?? path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  return { app, httpServer };
}

export async function startStandaloneServer(port: number = PORT): Promise<http.Server> {
  const { httpServer } = await createStandaloneServerApp();
  await new Promise<void>((resolve) => {
    httpServer.listen(port, '0.0.0.0', () => {
      console.log(`ShepherdDesk server listening on http://0.0.0.0:${port}`);
      resolve();
    });
  });
  return httpServer;
}

function isExecutedDirectly(): boolean {
  const entryPath = process.argv[1];
  if (!entryPath) return false;
  try {
    return path.resolve(entryPath) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  void startStandaloneServer();
}
