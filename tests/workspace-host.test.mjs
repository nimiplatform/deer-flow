import assert from 'node:assert/strict';
import test from 'node:test';

test('opening after a workspace exits uses the replacement service and window', async (t) => {
  const lifetimes = [];
  const urls = [];
  const providers = [];
  class Window {
    webContents = { setWindowOpenHandler() {}, on() {} };
    destroyed = false;
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
    show() {}
    focus() {}
    async loadURL(url) { urls.push(url); }
  }
  t.mock.module('electron', { exports: {
    app: { getPath: () => '/profile' }, BrowserWindow: Window, shell: {},
    session: { fromPartition: () => ({ webRequest: { onBeforeSendHeaders() {} } }) },
  } });
  t.mock.module('../.nimi/local/test-electron/workspace.js', { exports: { async startWorkspace() {
    const controller = new AbortController();
    lifetimes.push(controller);
    const origin = 'http://127.0.0.1:' + (8000 + lifetimes.length);
    return { origin, backend: origin, signal: controller.signal };
  } } });
  t.mock.module('../.nimi/local/test-electron/projects.js', { exports: { async serveProjects(_services, site, signal) {
    providers.push({ origin: site.origin, signal });
  } } });
  t.mock.module('../.nimi/local/test-electron/account.js', { exports: {
    accountStatus() {}, linkAccount() {}, unlinkAccount() {}, verifyLinkedOwner() {},
  } });
  const { createWorkspaceHost } = await import('../.nimi/local/test-electron/session.js');
  const host = createWorkspaceHost('/source', false, () => {});
  try {
    host.ready({});
    await host.open();
    await host.open();
    assert.equal(lifetimes.length, 1);
    lifetimes[0].abort();
    assert.equal(providers[0].signal.aborted, true);
    await host.open();
    assert.equal(lifetimes.length, 2);
    assert.deepEqual(urls, providers.map(({ origin }) => origin + '/workspace'));
    assert.equal(providers[1].signal.aborted, false);
  } finally {
    host.close();
  }
});
