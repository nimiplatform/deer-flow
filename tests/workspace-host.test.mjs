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
