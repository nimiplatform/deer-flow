import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { modelLabels } from '../src/model-labels.ts';

test('changing the workspace language preserves model bindings and original labels', () => {
  const slots = [{ slotId: 'transcribe', label: 'Speech Transcription', capabilityContract: 'audio.transcribe' }];
  assert.deepEqual(modelLabels(slots, 'zh-CN'), [{ ...slots[0], label: '语音转写' }]);
  assert.equal(modelLabels(slots, 'en-US')[0].label, 'Speech Transcription');
});

test('transcription uses its own slot and leaves the provider output format unset', async () => {
  const { generateMedia } = await import('../.nimi/local/test-electron/media.js');
  const submitted = new Error('stop after submission');
  const services = { ai: {
    artifacts: { uploadStream: async ({ mimeType }) => ({ artifactId: 'audio', mimeType }) },
    scenarioJobs: { async submit(spec, options) {
      assert.equal(spec.type, 'speech-transcribe');
      assert.equal(spec.responseFormat, '');
      assert.equal(spec.inputs[0].ref.artifactId, 'audio');
      assert.equal(options.selection.slotId, 'transcribe');
      throw submitted;
    } },
  } };
  const audio = { mime: 'audio/wav', data: 'AQID' };
  await assert.rejects(generateMedia(services, { kind: 'transcription', prompt: '', audio },
    '.', new AbortController().signal), error => error === submitted);
});

test('opening after a workspace exits uses the replacement service and window', async (t) => {
  const lifetimes = [];
  const urls = [];
  const providers = [];
  const windows = [];
  const events = [];
  const accountOpens = [];
  class Window {
    constructor(options) {
      this.options = options;
      windows.push(this);
    }
    webContents = { setWindowOpenHandler() {}, on: (name, handler) => { this[name] = handler; } };
    isMinimized() { return true; }
    restore() { events.push('restore'); }
    destroyed = false;
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
    show() { events.push('show'); }
    focus() { events.push('focus'); }
    async loadURL(url) {
      urls.push(url);
      this.webContents.mainFrame = { origin: new URL(url).origin };
    }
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
  const host = createWorkspaceHost('/source', false, (intent) => { accountOpens.push(intent); });
  try {
    host.ready({});
    await host.open();
    await host.open();
    assert.equal(lifetimes.length, 1);
    assert.deepEqual(events, ['restore', 'show', 'focus']);
    const workspace = windows[0];
    assert.equal(workspace.options.webPreferences.preload, undefined);
    assert.equal(workspace.options.webPreferences.sandbox, true);
    assert.equal(workspace.options.webPreferences.nodeIntegration, false);
    const event = { preventDefault: t.mock.fn(), isMainFrame: true, initiator: workspace.webContents.mainFrame };
    const { origin } = providers[0];
    const request = (path, source = event) => workspace['will-navigate'](source, origin + '/_nimi/' + path);
    workspace['will-navigate'](event, 'https://example.org/_nimi/account?lang=en-US&scheme=dark');
    workspace['will-navigate'](event, origin + '/settings');
    request('models?lang=en-US&scheme=dark', { ...event, initiator: { origin } });
    request('account?lang=en-US&scheme=light', { ...event, isMainFrame: false });
    request('models?lang=en-US&scheme=light&slotId=other');
    request('agents?lang=zh-CN&scheme=dark');
    assert.deepEqual(accountOpens, []);
    for (const page of ['link', 'models', 'account']) {
      request(page + '?lang=zh-CN&scheme=dark');
    }
    assert.deepEqual(accountOpens, ['link', 'models', 'account'].map(page => ({ page, language: 'zh-CN', scheme: 'dark' })));
    assert.equal(event.preventDefault.mock.callCount(), 7);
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

test('startup prepares the session without opening settings and reuses only the trusted account window', async (t) => {
  const app = Object.assign(new EventEmitter(), {
    setName() {}, setAppUserModelId() {}, whenReady: async () => {}, quit: t.mock.fn(),
  });
  const windows = [];
  const events = [];
  let showAccount;
  let bridge;
  const prepareSession = t.mock.fn(async () => {});
  const workspace = {
    open: t.mock.fn(async () => {}), ready() {}, invalidate: t.mock.fn(), close() {}, commands: {},
  };
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      windows.push(this);
    }
    static getAllWindows() { return windows.filter((w) => !w.isDestroyed()); }
    webContents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler() {},
      getURL: () => this.url,
      send: t.mock.fn(),
    });
    isMinimized() { return true; }
    isDestroyed() { return !!this.closed; }
    restore() { events.push('restore'); }
    show() { events.push('show'); }
    focus() { events.push('focus'); }
    destroy() { this.closed = true; this.emit('closed'); }
    async loadURL(url) { this.url = url; }
  }
  t.mock.module('electron', { exports: {
    app, BrowserWindow: Window, ipcMain: {}, Menu: {}, protocol: {}, session: { defaultSession: {} }, webContents: {},
  } });
  t.mock.module('@nimiplatform/kit/shell/electron/host-profile', { exports: {
    configureNimiElectronAppHostProfile() {},
  } });
  t.mock.module('@nimiplatform/kit/shell/electron/main', { exports: {
    createNimiElectronAppChromeHost: () => ({ bindWindow() {} }),
    registerNimiElectronAppAssetProtocolScheme() {},
    isAllowedElectronRendererUrl: (url, allowed) => allowed.includes(url),
    registerNimiElectronAppBridge(input) { bridge = input; return { prepareSession }; },
  } });
  t.mock.module('../.nimi/local/test-electron/session.js', { exports: {
    createWorkspaceHost(_root, _packaged, openAccount) { showAccount = openAccount; return workspace; },
  } });

  await import('../.nimi/local/test-electron/main.js');
  assert.equal(prepareSession.mock.callCount(), 1);
  assert.equal(workspace.open.mock.callCount(), 1);
  bridge.onSessionInvalidated();
  assert.equal(windows.length, 0);
  const models = { page: 'models', language: 'zh-CN', scheme: 'light' };
  const account = { ...models, page: 'account' };
  showAccount(models);
  showAccount(account);
  assert.equal(windows.length, 1);
  const first = windows[0];
  assert.deepEqual(events, ['restore', 'show', 'focus']);
  assert.deepEqual(bridge.allowedRendererUrls, [first.url]);
  assert.equal(first.webContents.send.mock.callCount(), 0);
  first.webContents.emit('did-finish-load');
  first.webContents.emit('did-finish-load');
  showAccount(models);
  assert.deepEqual(first.webContents.send.mock.calls.map(call => call.arguments), [
    ['deerflow:settings', models], ['deerflow:settings', account], ['deerflow:settings', models],
  ]);
  first.webContents.emit('did-start-loading');
  showAccount(account);
  assert.match(first.options.webPreferences.preload, /preload\.cjs$/);
  const event = { preventDefault: t.mock.fn() };
  first.webContents.emit('will-navigate', event, 'https://example.org/');
  assert.equal(event.preventDefault.mock.callCount(), 1);

  bridge.onSessionInvalidated();
  assert.equal(first.isDestroyed(), true);
  assert.equal(windows.length, 2);
  assert.equal(windows[1].url, first.url);
  windows[1].webContents.emit('did-finish-load');
  assert.equal(windows[1].webContents.send.mock.callCount(), 0);
  windows[1].destroy();
  workspace.open.mock.mockImplementationOnce(async () => { throw new Error('service unavailable'); });
  app.emit('activate');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(windows.length, 3);
  app.emit('before-quit');
  showAccount();
  assert.equal(windows.length, 3);
});
