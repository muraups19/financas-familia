/** Runs the API (with --watch) and the Vite dev server together. */
import { spawn } from 'node:child_process';
const procs = [
  spawn('node', ['--watch', '--disable-warning=ExperimentalWarning', 'server/index.ts'], { stdio: 'inherit' }),
  spawn('npx', ['vite'], { stdio: 'inherit' }),
];
const stop = () => { for (const p of procs) p.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
