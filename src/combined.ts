import { ChildProcess, spawn } from 'child_process';
import path from 'path';

/**
 * Optional multi-process launcher for single-container free tiers
 * (e.g. Render Free Web Service, Koyeb Free, Hugging Face Spaces)
 * that do not include a separate always-on background worker service.
 *
 * Keeps the Express API server and BullMQ worker in separate Node.js processes.
 */
const serverPath = path.resolve(__dirname, 'server.js');
const workerPath = path.resolve(__dirname, 'worker.js');

const children: ChildProcess[] = [];
let shuttingDown = false;

function launch(name: string, scriptPath: string): ChildProcess {
  const child = spawn(process.execPath, [scriptPath], {
    stdio: 'inherit',
    env: process.env,
  });

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(`[combined] ${name} exited unexpectedly (code=${code}, signal=${signal})`);
    shutdown(code && code !== 0 ? code : 1);
  });

  children.push(child);
  return child;
}

function shutdown(exitCode = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;

  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }

  const timer = setTimeout(() => process.exit(exitCode), 8000);
  timer.unref();
  Promise.all(
    children.map(
      (c) =>
        new Promise<void>((resolve) => {
          if (c.exitCode !== null || c.signalCode !== null) {
            resolve();
            return;
          }
          c.once('exit', () => resolve());
        }),
    ),
  ).finally(() => process.exit(exitCode));
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

launch('api-server', serverPath);
launch('webhook-worker', workerPath);
