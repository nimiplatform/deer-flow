import http from 'node:http';
import next from 'next';
import { getDevBundler } from './dev.mjs';

const hostname = '127.0.0.1';
const port = Number(process.env.PORT);
const bundler = getDevBundler();
const site = next({
  dev: true,
  dir: process.cwd(),
  hostname,
  port,
  webpack: bundler === 'webpack',
  turbopack: bundler === 'turbo',
});
const server = http.createServer(site.getRequestHandler());
process.once('disconnect', async () => {
  server.closeAllConnections();
  server.close();
  await site.close();
  process.exit(0);
});
await site.prepare();
server.listen(port, hostname);
