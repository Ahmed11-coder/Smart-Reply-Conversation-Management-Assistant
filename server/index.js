import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { ensureCatalog, getCatalogMeta } from './catalog/store.js';
import { createApiRouter } from './routes/api.js';
import { seedDemoConversations } from './seed.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function createApp({ db, config }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '200kb' }));
  app.use('/api', createApiRouter({ db, config }));
  app.use(express.static(path.join(config.rootDir || rootDir, 'public')));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
    res.sendFile(path.join(config.rootDir || rootDir, 'public', 'index.html'));
  });
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status || 500;
    if (status >= 500) console.error(error);
    res.status(status).json({
      error: error.publicMessage || 'حصل خطأ في الخادم. جرّبي تاني.',
      code: error.code || 'SERVER_ERROR',
    });
  });
  return app;
}

export async function start() {
  const config = loadConfig();
  const db = openDatabase(config.databasePath);
  const catalog = await ensureCatalog(db, config);
  if (!catalog.ok) console.error(catalog.error);
  if (config.seedDemo) seedDemoConversations(db);
  const meta = getCatalogMeta(db, config);
  const app = createApp({ db, config });
  const server = await new Promise((resolve) => {
    const listening = app.listen(config.port, () => resolve(listening));
  });
  const address = server.address();
  console.log(`KENZE assistant running at http://localhost:${address.port}`);
  console.log('Messaging mode: simulated. Messages are NOT delivered through Facebook.');
  console.log(`Catalog source: ${meta.source || 'empty'}${meta.demo ? ' (demo data)' : ''}`);
  return { server, db, config };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  start().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
