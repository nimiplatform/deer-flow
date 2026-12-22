import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const frontend = path.join(root, 'frontend');
export const backend = path.join(root, 'backend');
export function run(bin, args, cwd = root, env = process.env) {
  execFileSync(bin, args, { cwd, env, windowsHide: true, stdio: 'inherit' });
}
export function pnpm(args, cwd = root) {
  const execPath = process.env.npm_execpath;
  if (!execPath) throw new Error('Use the project pnpm command.');
  if (/\.(?:c|m)?js$/i.test(execPath)) {
    run(process.execPath, [execPath, ...args], cwd);
  } else if (/\.(?:cmd|bat)$/i.test(execPath)) {
    run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', execPath, ...args], cwd);
  } else {
    run(execPath, args, cwd);
  }
}
export function prepareDependencies(mode) {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('The DeerFlow native profile requires Windows x64.');
  pnpm(['--dir', frontend, 'install', '--frozen-lockfile']);
  const tools = path.join(root, '.nimi/local/tools');
  const uv = path.join(tools, 'Scripts/uv.exe');
  if (!existsSync(uv)) {
    mkdirSync(tools, { recursive: true });
    run('python', ['-m', 'venv', tools]);
    run(path.join(tools, 'Scripts/python.exe'), [
      '-m',
      'pip',
      'install',
      '--disable-pip-version-check',
      'uv==0.11.1',
    ]);
  }
  const env =
    mode === 'development' ? path.join(backend, '.venv') : path.join(root, '.nimi/local', mode + '-venv');
  run(
    uv,
    [
      'sync',
      '--locked',
      '--no-default-groups',
      '--group',
      'nimi',
      ...(mode === 'test' ? ['--group', 'dev'] : []),
      ...(mode === 'package' ? ['--no-editable'] : []),
      '--python',
      '3.12',
      '--managed-python',
    ],
    backend,
    { ...process.env, UV_PROJECT_ENVIRONMENT: env },
  );
  return path.join(env, 'Scripts/python.exe');
}
