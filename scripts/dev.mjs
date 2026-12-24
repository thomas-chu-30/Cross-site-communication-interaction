import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const viteBin = path.join(
  rootDir,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'vite.cmd' : 'vite',
);

const children = [];

function launch(label, colorCode, command, args, extraEnv = {}) {
  const proc = spawn(command, args, {
    cwd: rootDir,
    env: { ...process.env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const prefix = `\x1b[${colorCode}m[${label}]\x1b[0m`;

  proc.stdout.on('data', (chunk) => {
    for (const line of chunk.toString().split('\n')) {
      if (line.trim()) console.log(`${prefix} ${line}`);
    }
  });

  proc.stderr.on('data', (chunk) => {
    for (const line of chunk.toString().split('\n')) {
      if (line.trim()) console.error(`${prefix} ${line}`);
    }
  });

  proc.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`${prefix} exited with code ${code}`);
    }
  });

  children.push(proc);
  return proc;
}

console.log('\n\x1b[1m╔══════════════════════════════════════════════════════════════╗\x1b[0m');
console.log('\x1b[1m║        Cross-Site DOM Portal Lab — Dual Origin Mode          ║\x1b[0m');
console.log('\x1b[1m╠══════════════════════════════════════════════════════════════╣\x1b[0m');
console.log('\x1b[1m║\x1b[0m  Site A (Alpha): \x1b[36mhttp://localhost:5173\x1b[0m                       \x1b[1m║\x1b[0m');
console.log('\x1b[1m║\x1b[0m  Site B (Beta) : \x1b[32mhttp://localhost:5174\x1b[0m                       \x1b[1m║\x1b[0m');
console.log('\x1b[1m║\x1b[0m  WS Relay      : \x1b[33mws://127.0.0.1:8787\x1b[0m                         \x1b[1m║\x1b[0m');
console.log('\x1b[1m╚══════════════════════════════════════════════════════════════╝\x1b[0m\n');

launch('relay ', '33', process.execPath, ['server/relay.mjs'], {
  RELAY_PORT: '8787',
  RELAY_HOST: '127.0.0.1',
});

launch('site-a', '36', viteBin, ['--port', '5173', '--strictPort'], {
  VITE_SITE_ID: 'site-a',
  VITE_SITE_NAME: 'Portal Alpha (Site A)',
  VITE_PAIR_ORIGIN: 'http://localhost:5174',
  VITE_RELAY_URL: 'ws://127.0.0.1:8787',
});

launch('site-b', '32', viteBin, ['--port', '5174', '--strictPort'], {
  VITE_SITE_ID: 'site-b',
  VITE_SITE_NAME: 'Portal Beta (Site B)',
  VITE_PAIR_ORIGIN: 'http://localhost:5173',
  VITE_RELAY_URL: 'ws://127.0.0.1:8787',
});

function cleanup() {
  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
  process.exit(0);
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
