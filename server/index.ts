import { openDb } from './db.ts';
import { createApp } from './app.ts';

const port = Number(process.env.PORT ?? 3000);
const dbFile = process.env.DATABASE_FILE ?? 'data/finance.db';
const db = openDb(dbFile);
const app = createApp(db, { staticDir: process.env.NODE_ENV === 'production' ? 'dist' : undefined });

app.listen(port, process.env.HOST ?? '0.0.0.0', () => {
  console.log(`API pronta em http://localhost:${port} (banco: ${dbFile})`);
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => { app.close(); db.close(); process.exit(0); });
}
