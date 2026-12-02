import { createRequire } from 'node:module';
import path from 'node:path';
import { frontend, root, run, prepareDependencies } from './nimi-dependencies.mjs';

prepareDependencies('package');
const requireFrontend = createRequire(path.join(frontend, 'package.json'));
run(process.execPath, [requireFrontend.resolve('next/dist/bin/next'), 'build', '--webpack'], frontend, {
  ...process.env,
  NEXT_PUBLIC_DEERFLOW_NIMI: '1',
  DEER_FLOW_NIMI_PACKAGE: '1',
  NEXT_CONFIG_BUILD_OUTPUT: 'standalone',
  NEXT_TELEMETRY_DISABLED: '1',
});
const vite = path.join(
  path.dirname(createRequire(import.meta.url).resolve('vite/package.json')),
  'bin/vite.js',
);
run(process.execPath, [vite, 'build']);
