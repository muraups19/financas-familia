/**
 * Fully local development without a Supabase project: resets the local Postgres test DB,
 * starts the Supabase stand-in (scripts/local-supabase.ts) on :54321 and Vite on :5173 pointing at it.
 * Requires a local Postgres (TEST_DATABASE_URL, default postgres://tester:tester@localhost:5432/fin_test).
 * With a real Supabase project, use `npm run dev` + client/.env.local instead.
 */
import { spawn, execFileSync } from 'node:child_process';

execFileSync('bash', ['scripts/sql-reset.sh'], { stdio: 'inherit' });
const env = { ...process.env, VITE_SUPABASE_URL: 'http://localhost:54321', VITE_SUPABASE_ANON_KEY: 'local-development-anon-key' };
const procs = [
  spawn(process.execPath, ['scripts/local-supabase.ts'], { stdio: 'inherit', env }),
  spawn('npx', ['vite'], { stdio: 'inherit', env }),
];
const stop = () => { for (const p of procs) p.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
