import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

// Check the same imports as standalone/server.js, without starting a listener.
const require = createRequire(path.resolve('server.js'));
const fromNext = createRequire(require.resolve('next'));
for (const dependency of ['@next/env', 'react', 'react-dom', 'styled-jsx/style']) {
  // A developer checkout can otherwise mask missing dependencies in the archive.
  assert.ok(fromNext.resolve(dependency).startsWith(path.resolve('node_modules') + path.sep),
    `${dependency} must resolve inside the packaged DeerFlow renderer`);
}
assert.equal(typeof require('next'), 'function');
assert.equal(typeof require('next/dist/server/lib/start-server').startServer, 'function');
