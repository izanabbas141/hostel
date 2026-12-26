import { spawn } from 'node:child_process';
const children = [
  spawn(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'server/main.ts'], { stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' }),
];
const stop = () => children.forEach((p) => p.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
children.forEach((p) => p.on('exit', stop));
