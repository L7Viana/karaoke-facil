import { spawn } from 'node:child_process';

const children = [];

function start(name, cmd, args, env = {}) {
  const child = spawn(cmd, args, {
    stdio: 'inherit',
    env: { ...process.env, ...env },
    shell: process.platform === 'win32',
  });
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[${name}] encerrou com código ${code}`);
    }
  });
  children.push(child);
  return child;
}

start('server', 'node', ['server/index.mjs'], { PUBLIC_PORT: '5173' });
start('vite', 'npx', ['vite', '--host']);

const shutdown = () => {
  for (const c of children) {
    if (!c.killed) c.kill('SIGTERM');
  }
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
