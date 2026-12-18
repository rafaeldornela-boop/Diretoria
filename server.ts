import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAIRouter } from './server/aiRoutes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Strict JSON body size cap for API endpoints
  app.use('/api', express.json({ limit: '256kb' }));

  // Mount Phase 1 server-side AI infrastructure routes
  app.use('/api/ai', createAIRouter());

  // Guarantee JSON 404 for unknown API paths (never serve index.html to /api/*)
  app.use('/api', (_req, res) => {
    res.status(404).json({
      ok: false,
      error: {
        code: 'INVALID_REQUEST',
        message: 'Rota de API não encontrada.',
        statusCode: 404,
      },
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  let viteServer: Awaited<ReturnType<typeof import('vite')['createServer']>> | null = null;
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    viteServer = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(viteServer.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const portArgIdx = process.argv.indexOf('--port');
  const cliPort = portArgIdx >= 0 ? Number(process.argv[portArgIdx + 1]) : NaN;
  const hostArgIdx = process.argv.indexOf('--host');
  const cliHost = hostArgIdx >= 0 ? process.argv[hostArgIdx + 1] : undefined;

  const port = Number.isFinite(cliPort) && cliPort > 0 ? cliPort : Number(process.env.PORT) || 3000;
  const host = cliHost && !cliHost.startsWith('-') ? cliHost : '0.0.0.0';

  const httpServer = app.listen(port, host, () => {
    console.log(`[Diretoria Server] Listening on http://${host}:${port} (${isProd ? 'prod' : 'dev'})`);
  });

  const shutdown = () => {
    httpServer.close(() => {
      if (viteServer) {
        viteServer.close().finally(() => process.exit(0));
      } else {
        process.exit(0);
      }
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('[Diretoria Server] Failed to start:', err);
  process.exit(1);
});
