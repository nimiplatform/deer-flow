import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import type { MediaRequest } from './media.js';
import path from 'node:path';
import httpProxy from 'http-proxy';
import { setTimeout as delay } from 'node:timers/promises';
import { app, utilityProcess } from 'electron';
import type { NimiLocalAppTextTurnInput } from '@nimiplatform/sdk/app';

export type BusinessCall =
  | { operation: 'turn' | 'stream'; input: NimiLocalAppTextTurnInput }
  | { operation: 'media'; input: MediaRequest }
  | { operation: 'narrators'; input: Record<string, never> };
type ModelTurn = (
  owner: string,
  call: BusinessCall,
  transfers: string,
  signal: AbortSignal,
  delta: (text: string) => void,
) => Promise<unknown>;

export function childEnvironment(sourceEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP', 'LANG']) {
    if (sourceEnv[key]) env[key] = sourceEnv[key];
  }
  return env;
}

export function gatewaySpawnSpec(root: string, packaged: boolean): { python: string; args: string[] } {
  const python = packaged
    ? path.join(root, 'python', 'python.exe')
    : path.join(root, 'backend', '.venv', 'Scripts', 'python.exe');
  // Isolated portable Python invocation: ignore PYTHON* env vars, disable bytecode (.pyc), enforce UTF-8.
  return {
    python,
    args: ['-I', '-B', '-X', 'utf8', '-u', path.join(root, 'backend', 'app', 'nimi_gateway.py')],
  };
}

async function loopbackPort(): Promise<number> {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No loopback port for DeerFlow');
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  return address.port;
}

export async function startWorkspace(
  root: string,
  data: string,
  packaged: boolean,
  turn: ModelTurn,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const frontend = packaged ? path.join(root, 'renderer') : path.join(root, 'frontend');
  const serverFile = packaged
    ? path.join(frontend, 'server.js')
    : path.join(frontend, 'scripts/nimi-dev-server.mjs');
  if (
    !existsSync(serverFile) ||
    (!packaged && !existsSync(path.join(frontend, 'node_modules/next/package.json')))
  )
    throw new Error('Run pnpm run prepare:workspace to install DeerFlow dependencies.');
  const proxy = httpProxy.createProxyServer({ xfwd: false });
  const shell = createHttpServer();
  const stopShell = () => {
    shell.closeAllConnections();
    shell.close();
  };
  const transfers = await mkdtemp(path.join(app.getPath('temp'), 'deerflow-transfer-'));
  try {
    signal.throwIfAborted();
    shell.listen(0, '127.0.0.1');
    await once(shell, 'listening');
  } catch (error) {
    await rm(transfers, { recursive: true, force: true });
    throw error;
  }
  const address = shell.address();
  if (!address || typeof address === 'string') throw new Error('No address for the DeerFlow workspace');
  const origin = 'http://127.0.0.1:' + address.port;
  const { python, args } = gatewaySpawnSpec(root, packaged);
  const env = childEnvironment();
  const gateway = spawn(python, args, {
    cwd: path.join(root, 'backend'),
    windowsHide: true,
    stdio: 'pipe',
    env: {
      ...env,
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONUNBUFFERED: '1',
      PYTHONNOUSERSITE: '1',
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHON_DOTENV_DISABLED: '1',
      DEER_FLOW_PROJECT_ROOT: root,
      DEER_FLOW_HOME: data,
      DEER_FLOW_NIMI_HOST: '1',
      DEER_FLOW_NIMI_TRANSFERS: transfers,
      DEER_FLOW_SKILLS_PATH: packaged
        ? path.join(root, 'skills')
        : path.join(root, '.nimi/local/development-skills'),
      DEER_FLOW_CONFIG_PATH: path.join(data, 'config.yaml'),
      GATEWAY_CORS_ORIGINS: origin,
    },
  });
  const pending = new Map<string, AbortController>();
  const stopped = new AbortController();
  let reportReady!: (port: number) => void, reportError!: (cause: unknown) => void;
  const started = new Promise<number>((resolve, reject) => {
    reportReady = resolve;
    reportError = reject;
  });
  const cleanup = () => {
    if (stopped.signal.aborted) return;
    stopped.abort();
    reportError(signal.reason ?? new Error('DeerFlow workspace stopped during startup'));
    signal.removeEventListener('abort', cleanup);
    for (const call of pending.values()) call.abort();
    pending.clear();
    stopShell();
    gateway.stdin.end();
  };
  signal.addEventListener('abort', cleanup, { once: true });
  gateway.stderr.on('data', (bytes) => process.stderr.write(bytes));
  gateway.stdout.setEncoding('utf8');
  const lines = createInterface({ input: gateway.stdout });
  gateway.once('error', reportError);
  gateway.once('close', () => {
    reportError(new Error('DeerFlow Gateway exited'));
    cleanup();
    void rm(transfers, { recursive: true, force: true }).catch((error) =>
      process.stderr.write(String(error)),
    );
  });
  const respond = (packet: object) => {
    if (gateway.stdin.writable && !signal.aborted) gateway.stdin.write(JSON.stringify(packet) + '\n');
  };
  lines.on('line', (line) => {
    try {
      const packet = JSON.parse(line);
      if (Number.isInteger(packet.ready) && packet.ready > 0 && packet.ready < 65536) {
        reportReady(packet.ready);
        return;
      }
      if (typeof packet.cancel === 'string') {
        pending.get(packet.cancel)?.abort();
        return;
      }
      if (
        typeof packet.id !== 'string' ||
        pending.has(packet.id) ||
        typeof packet.userId !== 'string' ||
        !['turn', 'stream', 'media', 'narrators'].includes(packet.operation) ||
        !packet.input
      )
        throw new Error('Invalid DeerFlow model turn');
      const controller = new AbortController();
      pending.set(packet.id, controller);
      void turn(packet.userId, packet, transfers, controller.signal, (delta) => {
        if (!controller.signal.aborted) respond({ id: packet.id, delta });
      })
        .then(
          (result) => {
            if (!controller.signal.aborted) respond({ id: packet.id, result });
          },
          (error) => {
            if (!controller.signal.aborted) {
              respond({
                id: packet.id,
                error: error instanceof Error ? error.message : 'Nimi model request failed',
              });
            }
          },
        )
        .finally(() => pending.delete(packet.id));
    } catch (error) {
      reportError(error);
      cleanup();
    }
  });
  try {
    if (signal.aborted) cleanup();
    const port = await started;
    signal.throwIfAborted();
    const backend = 'http://127.0.0.1:' + port;
    const nextPort = await loopbackPort();
    stopped.signal.throwIfAborted();
    const nextOrigin = 'http://127.0.0.1:' + nextPort;
    const nextEnv = {
      ...env,
      NODE_ENV: packaged ? 'production' : 'development',
      HOSTNAME: '127.0.0.1',
      PORT: String(nextPort),
      NEXT_TELEMETRY_DISABLED: '1',
      NEXT_PUBLIC_DEERFLOW_NIMI: '1',
      DEER_FLOW_INTERNAL_GATEWAY_BASE_URL: backend,
      DEER_FLOW_TRUSTED_ORIGINS: origin,
    };
    const next = packaged
      ? utilityProcess.fork(serverFile, [], { cwd: frontend, stdio: 'pipe', env: nextEnv })
      : spawn('node', [serverFile], {
          cwd: frontend,
          stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
          env: nextEnv,
          windowsHide: true,
        });
    next.stderr?.on('data', (bytes) => process.stderr.write(bytes));
    next.stdout?.resume();
    let exited = false;
    void once(next, 'exit').then(
      () => {
        exited = true;
        cleanup();
      },
      () => {
        exited = true;
        cleanup();
      },
    );
    gateway.once('exit', () => {
      if ('disconnect' in next && next.connected) next.disconnect();
      else next.kill();
    });
    // Mirror the upstream nginx entry. Both destinations are owned children and never come from requests.
    function route(req: import('node:http').IncomingMessage) {
      const url = req.url || '/';
      if (/^\/api\/langgraph(?:\/|\?|$)/.test(url)) req.url = url.replace(/^\/api\/langgraph/, '/api');
      return /^\/(?:api(?:\/|\?|$)|health(?:\/|\?|$)|openapi\.json(?:\?|$))/.test(url) ? backend : nextOrigin;
    }
    shell.on('request', (req, res) => {
      if (req.headers.host !== new URL(origin).host) {
        res.writeHead(403).end();
        return;
      }
      proxy.web(req, res, { target: route(req) }, () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
    });
    shell.on('upgrade', (req, socket, head) => {
      if (req.headers.host !== new URL(origin).host || req.headers.origin !== origin) {
        socket.destroy();
        return;
      }
      proxy.ws(req, socket, head, { target: route(req) }, () => socket.destroy());
    });
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline && !exited) {
      signal.throwIfAborted();
      try {
        const res = await fetch(nextOrigin + '/login', {
          signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
        });
        await res.body?.cancel();
        if (res.ok) {
          stopped.signal.throwIfAborted();
          return { origin, backend, signal: stopped.signal };
        }
      } catch {
        signal.throwIfAborted();
      }
      await delay(200, undefined, { signal });
    }
    throw new Error('DeerFlow login did not start');
  } catch (error) {
    cleanup();
    throw error;
  }
}
