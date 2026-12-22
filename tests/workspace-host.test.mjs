import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { modelLabels } from '../src/model-labels.ts';
import {
  applyRevoked,
  applyScopeChange,
  applySnapshot,
  initialWebSessionState,
  resolveStableViewKey,
} from '../src/web-session.ts';
import { getPublicResearchSample, isGuestSampleMode } from '../src/web-sample.ts';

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

test('image generation omits optional fields on default call and negotiates options against Local SD and Cloud profiles', async () => {
  const { generateMedia } = await import('../.nimi/local/test-electron/media.js');
  const stop = new Error('stop after submission');
  const submitFor = async (media, snapshot) => {
    let capturedSpec;
    let capturedSlotId;
    let queriedSlotId;
    const services = {
      ...(snapshot !== undefined
        ? {
            aiConfig: {
              async get(query) {
                queriedSlotId = query?.slotId;
                return snapshot;
              },
            },
          }
        : {}),
      ai: {
        artifacts: { uploadStream: async () => { throw new Error('unexpected upload'); } },
        scenarioJobs: {
          async submit(spec, options) {
            capturedSpec = spec;
            capturedSlotId = options?.selection?.slotId;
            throw stop;
          },
        },
      },
    };
    await assert.rejects(
      generateMedia(services, { kind: 'image', ...media }, '.', new AbortController().signal),
      error => error === stop,
    );
    assert.equal(capturedSlotId, 'image');
    return { spec: capturedSpec, queriedSlotId };
  };

  // Default call omits aspect, size, quality, style, negativePrompt, and outputFormat
  const defaultCall = await submitFor({ prompt: 'A quiet forest' });
  assert.deepEqual(defaultCall.spec, {
    type: 'image-generate',
    prompt: 'A quiet forest',
    negativePrompt: '',
    size: '',
    aspectRatio: '',
    quality: '',
    style: '',
  });

  // Local SD profile (empty supportedAspectRatios & supportedSizes, png only, negativePrompt supported)
  const localSdSnapshot = {
    revision: '1',
    effectiveSelections: [{
      capabilityContract: 'image.generate',
      state: 'ready',
      resource: {
        oneofKind: 'local',
        local: {
          loadoutRef: 'qwen-image-local',
          capabilityProfile: {
            wireDialect: '',
            inputRoles: [],
            silentIgnoreFields: [],
            detail: {
              oneofKind: 'image',
              image: {
                supportedBackgrounds: [],
                supportedControlTypes: [],
                supportedOutputFormats: ['png'],
                supportedSizes: [],
                supportedAspectRatios: [],
                supportsNegativePrompt: true,
                supportsSeed: true,
                supportsStrength: false,
                supportedScales: [],
              },
            },
          },
        },
      },
    }],
  };
  const localAspect = await submitFor({
    prompt: 'Mountain sunrise',
    aspectRatio: '16:9',
    quality: 'high',
    style: 'vivid',
    outputFormat: 'webp',
    negativePrompt: 'blurry, watermark',
  }, localSdSnapshot);
  assert.equal(localAspect.queriedSlotId, 'image');
  assert.deepEqual(localAspect.spec, {
    type: 'image-generate',
    prompt: 'Mountain sunrise',
    negativePrompt: 'blurry, watermark',
    size: '1344x768',
    aspectRatio: '',
    quality: '',
    style: '',
  });

  // Empty supportedSizes on Local SD does not invalidate an explicit WxH size; supported png format is forwarded
  const localExplicitSize = await submitFor({
    prompt: 'Ink sketch',
    size: '768x768',
    outputFormat: 'png',
  }, localSdSnapshot);
  assert.deepEqual(localExplicitSize.spec, {
    type: 'image-generate',
    prompt: 'Ink sketch',
    negativePrompt: '',
    size: '768x768',
    aspectRatio: '',
    quality: '',
    style: '',
    outputFormat: 'png',
  });

  // Local SD drops non-WxH size tokens (e.g. '2K') and converts aspectRatio to 64-aligned WxH
  const localNonPixelSize = await submitFor({
    prompt: 'Tall tower',
    aspectRatio: '9:16',
    size: '2K',
  }, localSdSnapshot);
  assert.equal(localNonPixelSize.spec.size, '768x1344');
  assert.equal(localNonPixelSize.spec.aspectRatio, '');

  // Cloud Connector profile (supportedAspectRatios & 1K..8K sizes, supportsNegativePrompt: false)
  const cloudConnectorSnapshot = {
    revision: '2',
    effectiveSelections: [{
      capabilityContract: 'image.generate',
      state: 'ready',
      resource: {
        oneofKind: 'cloud',
        cloud: {
          connector: { connectorRef: 'conn-1', label: 'Cloud', provider: 'gemini', state: 'ready', reasons: [] },
          target: {
            connectorRef: 'conn-1',
            label: 'Gemini Image',
            capabilityContract: 'image.generate',
            target: { provider: 'gemini', modelId: 'gemini-nano-banana-3', wireDialect: 'gemini.images', targetSource: 'catalog' },
            supportedFeatures: [],
            state: 'ready',
            reasons: [],
            capabilityProfile: {
              wireDialect: 'gemini.images',
              inputRoles: [],
              silentIgnoreFields: [],
              detail: {
                oneofKind: 'image',
                image: {
                  supportedBackgrounds: [],
                  supportedControlTypes: [],
                  supportedOutputFormats: ['png', 'jpeg'],
                  supportedSizes: ['1K', '2K', '4K', '8K'],
                  supportedAspectRatios: ['1:1', '16:9', '9:16'],
                  supportsNegativePrompt: false,
                  supportsSeed: false,
                  supportsStrength: false,
                  supportedScales: [],
                },
              },
            },
          },
        },
      },
    }],
  };
  const cloudCall = await submitFor({
    prompt: 'Botanical poster',
    aspectRatio: '16:9',
    size: '2K',
    outputFormat: 'jpeg',
    negativePrompt: 'low quality',
  }, cloudConnectorSnapshot);
  assert.equal(cloudCall.queriedSlotId, 'image');
  assert.deepEqual(cloudCall.spec, {
    type: 'image-generate',
    prompt: 'Botanical poster',
    negativePrompt: '',
    size: '2K',
    aspectRatio: '16:9',
    quality: '',
    style: '',
    outputFormat: 'jpeg',
  });

  // Pixel-size enumerated profile converts aspectRatio to closest supported WxH
  const cloudPixelSnapshot = {
    revision: '3',
    effectiveSelections: [{
      capabilityContract: 'image.generate',
      state: 'ready',
      capabilityProfile: {
        wireDialect: 'openai.images',
        inputRoles: [],
        silentIgnoreFields: [],
        detail: {
          oneofKind: 'image',
          image: {
            supportedBackgrounds: [],
            supportedControlTypes: [],
            supportedOutputFormats: ['png', 'webp'],
            supportedSizes: ['1024x1024', '1536x1024', '1024x1536'],
            supportedAspectRatios: [],
            supportsNegativePrompt: false,
            supportsSeed: false,
            supportsStrength: false,
            supportedScales: [],
          },
        },
      },
      resource: {
        oneofKind: 'cloud',
        cloud: {
          connector: { connectorRef: 'conn-2', label: 'Cloud', provider: 'openai', state: 'ready', reasons: [] },
          target: {
            connectorRef: 'conn-2',
            label: 'Pixel Image',
            capabilityContract: 'image.generate',
            target: { provider: 'openai', modelId: 'gpt-image-1', wireDialect: 'openai.images', targetSource: 'catalog' },
            supportedFeatures: [],
            state: 'ready',
            reasons: [],
          },
        },
      },
    }],
  };
  const cloudPixelCall = await submitFor({
    prompt: 'Editorial banner',
    aspectRatio: '16:9',
    quality: 'high',
    style: 'vivid',
    outputFormat: 'webp',
    negativePrompt: 'text',
  }, cloudPixelSnapshot);
  assert.deepEqual(cloudPixelCall.spec, {
    type: 'image-generate',
    prompt: 'Editorial banner',
    negativePrompt: '',
    size: '1536x1024',
    aspectRatio: '',
    quality: 'high',
    style: 'vivid',
    outputFormat: 'webp',
  });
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

  bridge.onSessionInvalidated({ retryable: true, reasonCode: 'RUNTIME_UNAVAILABLE' });
  assert.equal(workspace.invalidate.mock.callCount(), 2);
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

test('web session handles 0.27 retained/reason transitions, explicit signed-out clearing revocation, and cross-account viewKey cleanup', () => {
  const scopeA1 = { viewKey: 'acct-a:conn-1', signal: new AbortController().signal };
  const scopeA2 = { viewKey: 'acct-a:conn-2', signal: new AbortController().signal };
  const scopeB1 = { viewKey: 'acct-b:conn-1', signal: new AbortController().signal };

  let state = initialWebSessionState();
  assert.equal(state.scope, null);
  assert.equal(state.viewKey, 'signed-out-0');
  assert.equal(state.retained, false);

  // 1. Account A connects
  state = applyScopeChange(state, {
    scope: scopeA1,
    viewKey: 'acct-a:view-1',
    retained: false,
    reason: 'connected',
  });
  assert.equal(state.scope, scopeA1);
  assert.equal(state.viewKey, 'acct-a:view-1');
  assert.equal(state.revoked, false);
  assert.equal(state.retained, false);

  // 2. Transient disconnect (retained: true) preserves viewKey for unsent drafts
  state = applyScopeChange(state, {
    scope: null,
    viewKey: 'acct-a:view-1',
    retained: true,
    reason: 'transient-disconnect',
  });
  assert.equal(state.scope, null);
  assert.equal(state.viewKey, 'acct-a:view-1');
  assert.equal(state.retained, true);
  assert.equal(state.reason, 'transient-disconnect');

  // Matching snapshot during transient disconnect keeps retained viewKey intact
  state = applySnapshot(state, {
    identity: { status: 'signed-in', user: null, viewKey: 'acct-a:view-1', signal: scopeA1.signal },
    runtime: { status: 'disconnected' },
    busy: 'none',
    issue: null,
    pendingRevocation: false,
    webView: { viewKey: 'acct-a:view-1', scope: null },
  });
  assert.equal(state.viewKey, 'acct-a:view-1');
  assert.equal(state.retained, true);

  // Reconnect restores live scope on the same viewKey
  state = applyScopeChange(state, {
    scope: scopeA2,
    viewKey: 'acct-a:view-1',
    retained: false,
    reason: 'connected',
  });
  assert.equal(state.scope, scopeA2);
  assert.equal(state.viewKey, 'acct-a:view-1');
  assert.equal(state.retained, false);

  // 3. Revocation rotates viewKey and blocks stale snapshot resurrection
  state = applyRevoked(state);
  assert.equal(state.scope, null);
  assert.equal(state.revoked, true);
  assert.equal(state.retained, false);
  assert.equal(state.viewKey, 'signed-out-1');

  state = applySnapshot(state, {
    identity: { status: 'signed-in', user: null, viewKey: 'acct-a:view-1', signal: scopeA2.signal },
    runtime: { status: 'disconnected' },
    busy: 'none',
    issue: null,
    pendingRevocation: false,
    webView: { viewKey: 'acct-a:view-1', scope: null },
  });
  assert.equal(state.revoked, true);
  assert.equal(state.viewKey, 'signed-out-1');
  assert.equal(state.scope, null);

  // 4. Explicit signed-out clears revocation latch cleanly
  state = applyScopeChange(state, {
    scope: null,
    viewKey: null,
    retained: false,
    reason: 'signed-out',
  });
  assert.equal(state.revoked, false);
  assert.equal(state.reason, 'signed-out');
  assert.equal(state.viewKey, 'signed-out-1');

  // Explicit signed-out via snapshot runtime.reason also clears revocation latch
  state = applyRevoked(state);
  assert.equal(state.revoked, true);
  state = applySnapshot(state, {
    identity: { status: 'signed-out' },
    runtime: { status: 'disconnected', reason: 'signed-out' },
    busy: 'none',
    issue: null,
    pendingRevocation: false,
    webView: null,
  });
  assert.equal(state.revoked, false);
  assert.equal(state.reason, 'signed-out');

  // 5. Cross-account switch and manual disconnect always isolate viewKeys
  state = applyScopeChange(state, {
    scope: scopeA1,
    viewKey: 'acct-a:view-2',
    retained: false,
    reason: 'connected',
  });
  state = applyScopeChange(state, {
    scope: scopeB1,
    viewKey: 'acct-b:view-1',
    retained: false,
    reason: 'connected',
  });
  assert.equal(state.scope, scopeB1);
  assert.equal(state.viewKey, 'acct-b:view-1');

  state = applyScopeChange(state, {
    scope: null,
    viewKey: null,
    retained: false,
    reason: 'manual-disconnect',
  });
  assert.equal(state.scope, null);
  assert.equal(state.retained, false);
  assert.equal(state.reason, 'manual-disconnect');
  assert.equal(state.viewKey, 'signed-out-2');

  // 6. state-change-only explicit signed-out after manual-disconnect
  state = applySnapshot(state, {
    identity: { status: 'signed-out' },
    runtime: { status: 'disconnected', reason: 'signed-out' },
    busy: 'none',
    issue: null,
    pendingRevocation: false,
    webView: null,
  });
  assert.equal(state.scope, null);
  assert.equal(state.revoked, false);
  assert.equal(state.retained, false);
  assert.equal(state.reason, 'signed-out');
  assert.equal(state.viewKey, 'signed-out-2');

  // 7. pendingRevocation / revocation reasonCode MUST win even when runtime.reason === 'signed-out'
  state = applySnapshot(state, {
    identity: { status: 'signed-out' },
    runtime: { status: 'disconnected', reason: 'signed-out' },
    busy: 'none',
    issue: null,
    pendingRevocation: true,
    webView: null,
  });
  assert.equal(state.revoked, true);
  assert.equal(state.reason, 'revoked');

  state = applySnapshot(state, {
    identity: { status: 'signed-out' },
    runtime: { status: 'disconnected', reason: 'signed-out' },
    busy: 'none',
    issue: { area: 'runtime', message: 'Paused', reasonCode: 'RUNTIME_CLIENT_SOURCE_PAUSED' },
    pendingRevocation: false,
    webView: null,
  });
  assert.equal(state.revoked, true);
  assert.equal(state.reason, 'revoked');

  // Once pendingRevocation clears on explicit signed-out, revocation latch clears cleanly
  state = applySnapshot(state, {
    identity: { status: 'signed-out' },
    runtime: { status: 'disconnected', reason: 'signed-out' },
    busy: 'none',
    issue: null,
    pendingRevocation: false,
    webView: null,
  });
  assert.equal(state.revoked, false);
  assert.equal(state.reason, 'signed-out');

  // 8. Unified resolveStableViewKey keeps Desktop (webView === null) identical across scope-change + same-tick state-change
  const desktopScope = { viewKey: 'connection-9', signal: new AbortController().signal };
  const desktopSnapshot = {
    identity: { status: 'signed-in', user: null, viewKey: 'identity-3', signal: desktopScope.signal },
    runtime: { status: 'connected', scope: desktopScope },
    busy: 'none',
    issue: null,
    pendingRevocation: false,
    webView: null,
  };
  assert.equal(resolveStableViewKey(desktopScope.viewKey, desktopSnapshot, desktopScope), 'connection-9');
  assert.equal(resolveStableViewKey(null, desktopSnapshot, desktopScope), 'connection-9');
  let desktopState = applyScopeChange(
    initialWebSessionState(),
    { scope: desktopScope, viewKey: desktopScope.viewKey, retained: false, reason: 'connected' },
    desktopSnapshot,
  );
  const afterSameTickSnapshot = applySnapshot(desktopState, desktopSnapshot, desktopScope);
  assert.equal(afterSameTickSnapshot, desktopState);
  assert.equal(afterSameTickSnapshot.viewKey, 'connection-9');

  // Web resolveStableViewKey prefers webView.viewKey over connection-* and never uses identity-*
  const webScope = { viewKey: 'connection-10', signal: new AbortController().signal };
  const webSnapshot = {
    identity: { status: 'signed-in', user: null, viewKey: 'identity-4', signal: webScope.signal },
    runtime: { status: 'connected', scope: webScope },
    busy: 'none',
    issue: null,
    pendingRevocation: false,
    webView: { viewKey: 'web-4-1', scope: webScope },
  };
  assert.equal(resolveStableViewKey('web-4-1', webSnapshot, webScope), 'web-4-1');
  assert.equal(resolveStableViewKey(null, webSnapshot, webScope), 'web-4-1');
});

test('guest sample mode serves a public research sample with citations before sign-in and yields to personal workspace', () => {
  const scope = { viewKey: 'connection-1', signal: new AbortController().signal };
  assert.equal(isGuestSampleMode(null, false), true);
  assert.equal(isGuestSampleMode(null, true), false);
  assert.equal(isGuestSampleMode(scope, false), false);

  for (const zh of [false, true]) {
    const sample = getPublicResearchSample(zh);
    assert.ok(sample.title.length > 0);
    assert.ok(sample.notice.length > 0);
    assert.equal(sample.messages.length, 4);
    assert.equal(sample.messages[0].role, 'user');
    assert.equal(sample.messages[1].role, 'assistant');
    assert.equal(sample.messages[2].role, 'user');
    assert.equal(sample.messages[3].role, 'assistant');
    assert.match(sample.messages[1].text, /https:\/\/www\.sqlite\.org\/appfileformat\.html/);
    assert.match(sample.messages[1].text, /https:\/\/spec\.commonmark\.org\//);
    assert.match(sample.messages[1].text, /https:\/\/www\.w3\.org\/TR\/annotation-model\//);
  }
});

test('packaged gateway uses isolated portable Python flags and ignores host environment overrides', async (t) => {
  t.mock.module('electron', { exports: { app: { getPath: () => '/tmp' }, utilityProcess: {} } });
  const { childEnvironment, gatewaySpawnSpec } = await import('../.nimi/local/test-electron/workspace.js');
  const packagedSpec = gatewaySpawnSpec('C:\\Apps\\DeerFlow\\resources\\deerflow', true);
  assert.equal(packagedSpec.python, path.join('C:\\Apps\\DeerFlow\\resources\\deerflow', 'python', 'python.exe'));
  assert.deepEqual(packagedSpec.args.slice(0, 4), ['-I', '-B', '-X', 'utf8']);
  assert.equal(
    packagedSpec.args.at(-1),
    path.join('C:\\Apps\\DeerFlow\\resources\\deerflow', 'backend', 'app', 'nimi_gateway.py'),
  );

  const devSpec = gatewaySpawnSpec('C:\\dev\\deer-flow', false);
  assert.equal(devSpec.python, path.join('C:\\dev\\deer-flow', 'backend', '.venv', 'Scripts', 'python.exe'));
  assert.deepEqual(devSpec.args.slice(0, 4), ['-I', '-B', '-X', 'utf8']);

  const env = childEnvironment({
    PATH: 'C:\\Windows\\System32',
    SYSTEMROOT: 'C:\\Windows',
    PYTHONPATH: 'C:\\evil\\site-packages',
    PYTHONHOME: 'C:\\evil\\python',
    DEER_FLOW_HOME: 'C:\\evil\\home',
    DEER_FLOW_PYTHON: 'C:\\evil\\python.exe',
    DEER_FLOW_CONFIG_PATH: 'C:\\evil\\config.yaml',
  });
  assert.deepEqual(env, { PATH: 'C:\\Windows\\System32', SYSTEMROOT: 'C:\\Windows' });
});

test('workspace integration scopes thread creation to explicit projects, reads legacy and structured messages, and handles 202 run cancel', async (t) => {
  t.mock.module('../.nimi/local/test-electron/account.js', {
    exports: {
      async verifyLinkedOwner() {
        return { Authorization: 'Bearer test-pat' };
      },
    },
  });
  const fetchCalls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    fetchCalls.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const pathname = new URL(String(url)).pathname;
    if (pathname === '/api/threads' && init.method === 'POST') {
      return new Response(JSON.stringify({ thread_id: 'thread-proj-1' }), { status: 200 });
    }
    if (pathname === '/api/threads/thread-proj-1/state') {
      return new Response(
        JSON.stringify({
          values: {
            messages: [
              { type: 'human', content: 'Legacy plain string question' },
              {
                type: 'ai',
                content: [
                  { type: 'text', text: 'Structured report line 1. ' },
                  { type: 'tool_use', id: 'ignored' },
                  { type: 'text', text: 'Source: https://example.org/spec' },
                ],
              },
            ],
          },
        }),
        { status: 200 },
      );
    }
    if (pathname === '/api/threads/thread-proj-1/runs/run-42/cancel' && init.method === 'POST') {
      return new Response(null, { status: 202 });
    }
    return new Response(null, { status: 404 });
  };

  const controller = new AbortController();
  const completed = [];
  let unregistered = false;
  let pollCount = 0;
  const queuedCalls = [
    {
      callId: 'c1',
      consumerRef: 'web-client',
      operation: 'deerflow.threads.create',
      inputJson: JSON.stringify({ projectId: 'proj_alpha' }),
    },
    {
      callId: 'c2',
      consumerRef: 'web-client',
      operation: 'deerflow.threads.read',
      inputJson: JSON.stringify({ threadId: 'thread-proj-1' }),
    },
    {
      callId: 'c3',
      consumerRef: 'web-client',
      operation: 'deerflow.runs.cancel',
      inputJson: JSON.stringify({ threadId: 'thread-proj-1', runId: 'run-42' }),
    },
  ];
  const services = {
    integration: {
      async registerProvider() {
        return { targetRef: 'target-1' };
      },
      async pollProvider() {
        pollCount += 1;
        if (pollCount === 1) return { calls: queuedCalls };
        controller.abort();
        return { calls: [] };
      },
      async completeProvider(result) {
        completed.push(result);
      },
      async unregisterProvider() {
        unregistered = true;
      },
    },
  };
  try {
    const { serveProjects } = await import('../.nimi/local/test-electron/projects.js');
    await serveProjects(
      services,
      { origin: 'http://127.0.0.1:4100', backend: 'http://127.0.0.1:4101' },
      controller.signal,
      () => new AbortController().signal,
    );
    assert.equal(unregistered, true);
    assert.equal(completed.length, 3);
    assert.deepEqual(JSON.parse(completed[0].resultJson), { id: 'thread-proj-1' });
    assert.deepEqual(fetchCalls[0], {
      url: 'http://127.0.0.1:4101/api/threads',
      method: 'POST',
      body: { project_id: 'proj_alpha' },
    });
    assert.deepEqual(JSON.parse(completed[1].resultJson), {
      messages: [
        { role: 'user', text: 'Legacy plain string question' },
        { role: 'assistant', text: 'Structured report line 1. Source: https://example.org/spec' },
      ],
    });
    assert.deepEqual(JSON.parse(completed[2].resultJson), { stopped: true });
    assert.equal(completed[2].errorCode, '');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('canceling a media transfer cleans up already-staged partial files', async () => {
  const { generateMedia } = await import('../.nimi/local/test-electron/media.js');
  const transferDir = await mkdtemp(path.join(os.tmpdir(), 'deerflow-media-cancel-'));
  const controller = new AbortController();
  const completedJob = {
    jobId: 'job-cancel-1',
    scenarioType: 'image-generate',
    status: 'completed',
    submissionOutcome: 'accepted',
    stopOutcome: 'none',
    reasonCode: '',
    reasonDetail: '',
    createdAt: null,
    updatedAt: null,
    traceId: 'trace-1',
    progressPercent: 100,
    progressCurrentStep: 1,
    progressTotalSteps: 1,
    artifacts: [
      { artifactId: 'art-1', mimeType: 'image/png', bytes: new Uint8Array(), sizeBytes: 15, sha256: '', width: 0, height: 0, durationMs: 0 },
      { artifactId: 'art-2', mimeType: 'image/png', bytes: new Uint8Array(), sizeBytes: 15, sha256: '', width: 0, height: 0, durationMs: 0 },
    ],
  };
  let readCount = 0;
  try {
    const services = {
      ai: {
        artifacts: {
          uploadStream: async () => { throw new Error('unexpected upload'); },
          async read(artifactId) {
            readCount += 1;
            if (artifactId === 'art-1') {
              return { bytes: Buffer.from('partial-image-1'), mimeType: 'image/png' };
            }
            controller.abort(new Error('task stopped'));
            return { bytes: Buffer.from('partial-image-2'), mimeType: 'image/png' };
          },
        },
        scenarioJobs: {
          async submit() {
            return { job: completedJob };
          },
          async get() {
            return { job: completedJob };
          },
          async subscribe() {
            return {
              async *[Symbol.asyncIterator]() {
                yield { type: 'completed', job: completedJob };
              },
              async cancel() {},
            };
          },
          async cancel() {
            return { job: { ...completedJob, status: 'canceled' } };
          },
        },
      },
    };
    await assert.rejects(
      generateMedia(services, { kind: 'image', prompt: 'Two images' }, transferDir, controller.signal),
      /task stopped/,
    );
    assert.equal(readCount, 2);
    assert.deepEqual(await readdir(transferDir), []);
  } finally {
    await rm(transferDir, { recursive: true, force: true });
  }
});
