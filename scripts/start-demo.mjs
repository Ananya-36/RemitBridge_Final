import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const rootDir = resolve(import.meta.dirname, '..');
const tsxCli = resolve(rootDir, 'node_modules/tsx/dist/cli.mjs');
const viteCli = resolve(rootDir, 'node_modules/vite/bin/vite.js');

console.log('[RemitBridge] Starting backend (http://127.0.0.1:4000) and frontend (http://127.0.0.1:5173)...');
console.log('[RemitBridge] LEDGER_MODE=' + (process.env.LEDGER_MODE ?? 'simulated'));

const backend = spawn(process.execPath, [tsxCli, 'watch', 'src/server.ts'], {
  cwd: resolve(rootDir, 'backend'),
  stdio: ['ignore', 'inherit', 'inherit'],
});

const frontend = spawn(process.execPath, [viteCli], {
  cwd: resolve(rootDir, 'frontend'),
  stdio: ['ignore', 'inherit', 'inherit'],
});

function shutdown() {
  backend.kill();
  frontend.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

backend.on('exit', (code) => {
  if (code !== null && code !== 0) {
    console.error(`[RemitBridge] Backend exited with code ${code}`);
    frontend.kill();
    process.exit(code);
  }
});

frontend.on('exit', (code) => {
  if (code !== null && code !== 0) {
    console.error(`[RemitBridge] Frontend exited with code ${code}`);
    backend.kill();
    process.exit(code);
  }
});
