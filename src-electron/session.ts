import { app, BrowserWindow, session, shell } from 'electron';
import path from 'node:path';
import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import type { NimiElectronCommandHandler } from '@nimiplatform/kit/shell/electron/main';
import { parseSettingsIntent, type SettingsIntent } from './settings.js';
import { startWorkspace } from './workspace.js';
import { accountStatus, linkAccount, unlinkAccount, verifyLinkedOwner } from './account.js';
import { generateText } from './text.js';
import { generateMedia } from './media.js';
import { serveProjects } from './projects.js';

export function createWorkspaceHost(appRoot: string, packaged: boolean, showAccount: (intent: SettingsIntent) => void) {
  const lifetime = new AbortController();
  const businessSession = session.fromPartition('persist:deerflow-workspace');
  let current: NimiElectronAppBusinessServices | undefined;
  let hostSession = new AbortController();
  let association = new AbortController();
  let window: BrowserWindow | undefined;
  let pendingChange = false;
  let starting: ReturnType<typeof startWorkspace> | undefined;
  let providerSession: AbortSignal | undefined;
  const data = path.join(
    app.getPath('appData'),
    'DeerFlow',
    'workspaces',
    packaged ? 'installed' : 'development',
  );

  function workspace() {
    if (!starting)
      starting = startWorkspace(
        packaged ? path.join(process.resourcesPath, 'deerflow') : appRoot,
        data,
        packaged,
        async (owner, call, transfers, signal, delta) => {
          const services = current;
          if (!services) throw new Error('Connect your Nimi account in DeerFlow.');
          const captured = AbortSignal.any([signal, lifetime.signal, association.signal]);
          await verifyLinkedOwner(services, await workspace(), owner, captured);
          captured.throwIfAborted();
          if (call.operation === 'narrators') {
            const options = await services.aiConfig.listOptions({ kind: 'preset-voices', slotId: 'speech' });
            captured.throwIfAborted();
            if (options.kind !== 'preset-voices') throw new Error('Voice catalog unavailable');
            return {
              voices: options.options.map((v) => ({ id: v.voiceId, name: v.name })),
              truncated: options.truncated,
            };
          }
          if (call.operation === 'media') return generateMedia(services, call.input, transfers, captured);
          return generateText(
            services,
            call.input,
            captured,
            call.operation === 'stream' ? delta : undefined,
          );
        },
        lifetime.signal,
      ).then((site) => {
        site.signal.throwIfAborted();
        site.signal.addEventListener('abort', () => {
          starting = undefined;
          providerSession = undefined;
          if (window && !window.isDestroyed()) window.destroy();
          window = undefined;
        }, { once: true });
        return site;
      }).catch((error) => {
        starting = undefined;
        throw error;
      });
    return starting.then((site) => {
      site.signal.throwIfAborted();
      if (current && providerSession !== hostSession.signal) {
        providerSession = hostSession.signal;
        const signal = AbortSignal.any([hostSession.signal, site.signal]);
        void serveProjects(current, site, signal, () => association.signal).catch((error) => {
          if (!signal.aborted) process.stderr.write('[deerflow-projects] ' + String(error) + '\n');
        });
      }
      return site;
    });
  }
  async function open() {
    const site = await workspace();
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
      return;
    }
    window = new BrowserWindow({
      title: 'DeerFlow',
      width: 1180,
      height: 820,
      webPreferences: {
        session: businessSession,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    businessSession.webRequest.onBeforeSendHeaders({ urls: ['http://127.0.0.1/*'] }, (details, callback) => {
      // Cookies on a loopback hostname span ports. The DeerFlow session belongs only to this Gateway.
      callback({ cancel: new URL(details.url).origin !== site.origin });
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      const target = new URL(url);
      if (target.origin === site.origin && ['http:', 'blob:'].includes(target.protocol)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            webPreferences: {
              session: businessSession,
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false,
            },
          },
        };
      }
      if (target.protocol === 'https:' && !target.username && !target.password)
        void shell.openExternal(target.href);
      return { action: 'deny' };
    });
    const contents = window.webContents;
    contents.on('will-navigate', (event, url) => {
      const destination = new URL(url);
      if (destination.origin === site.origin && destination.pathname.startsWith('/_nimi/')) {
        event.preventDefault();
        if (!event.isMainFrame || event.initiator !== contents.mainFrame || event.initiator.origin !== site.origin) return;
        const intent = parseSettingsIntent(destination);
        if (intent) showAccount(intent);
      } else if (!['https:', 'http:'].includes(destination.protocol)) {
        event.preventDefault();
      }
    });
    await window.loadURL(site.origin + '/workspace');
  }
  function invalidate() {
    current = undefined;
    hostSession.abort();
    hostSession = new AbortController();
    association.abort();
    association = new AbortController();
  }
  function ready(services: NimiElectronAppBusinessServices) {
    invalidate();
    current = services;
    const signal = hostSession.signal;
    void workspace().catch((error) => {
      if (!signal.aborted) process.stderr.write('[deerflow-projects] ' + String(error) + '\n');
    });
  }
  async function change(link: boolean) {
    if (!current || pendingChange) throw new Error('Nimi account operation unavailable');
    pendingChange = true;
    const services = current;
    try {
      const site = await workspace();
      if (current !== services) throw new Error('Nimi account changed');
      if (link) await linkAccount(services, site, businessSession);
      else {
        await unlinkAccount(services, site, businessSession);
        if (current === services) {
          association.abort();
          association = new AbortController();
        }
      }
    } finally {
      pendingChange = false;
    }
  }
  const commands: Record<string, NimiElectronCommandHandler> = {
    'deerflow.workspace.open': async () => {
      await open();
      return {};
    },
    'deerflow.account.status': async () => {
      const site = await workspace();
      return accountStatus(current, site, businessSession);
    },
    'deerflow.account.link': async () => {
      await change(true);
      return {};
    },
    'deerflow.account.unlink': async () => {
      await change(false);
      return {};
    },
  };
  return {
    commands,
    ready,
    invalidate,
    open,
    close: () => {
      invalidate();
      lifetime.abort();
    },
  };
}
