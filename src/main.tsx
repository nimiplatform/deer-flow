import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { asNimiError } from '@nimiplatform/sdk';
import {
  ensureNimiShellMounted,
  invokeShell,
  listenShell,
  waitForNimiShell,
  type NimiAppScope,
  type NimiShellBootstrap,
} from '@nimiplatform/app-shell/runtime';
import appIcon from '../assets/nimi/icon.png';
import './styles.css';

declare const __DEERFLOW_DESKTOP_BOOTSTRAP__: NimiShellBootstrap;

// Ensure static Electron builds (file://dist/index.html) have canonical bootstrap metadata
// before <nimi-shell> connects as a sibling element of #root.
if (typeof document !== 'undefined' && !document.getElementById('nimi-shell-bootstrap')) {
  const script = document.createElement('script');
  script.type = 'application/json';
  script.id = 'nimi-shell-bootstrap';
  script.textContent = JSON.stringify(__DEERFLOW_DESKTOP_BOOTSTRAP__);
  document.head.appendChild(script);
}

const shell = ensureNimiShellMounted(document);
const unlistenMenu = listenShell('nimi.chrome.command', (event) => {
  const payload = event?.payload as { commandId?: string } | undefined;
  if (payload?.commandId === 'app.nimi-account' && shell?.session?.account?.kind === 'home-managed') {
    void shell.session.account.openAccountOwner();
  }
});

const language = navigator.language.startsWith('zh') ? 'zh' : 'en';
document.documentElement.lang = language;
const zh = language === 'zh';
type Status = { currentUser: string | null; linked: boolean };

function Account() {
  const [scope, setScope] = useState<NimiAppScope | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    let cleanup: (() => void) | null = null;

    void waitForNimiShell({ signal: controller.signal })
      .then((element) => {
        if (controller.signal.aborted) return;
        const sync = (nextScope: NimiAppScope | null) => setScope(nextScope);
        sync(element.scope);
        const onScopeChange = (event: CustomEvent<{ readonly scope: NimiAppScope | null }>) => {
          sync(event.detail?.scope ?? element.scope);
        };
        const onStateChange = () => sync(element.scope);
        element.addEventListener('nimi:scope-change', onScopeChange);
        element.addEventListener('nimi:state-change', onStateChange);
        cleanup = () => {
          element.removeEventListener('nimi:scope-change', onScopeChange);
          element.removeEventListener('nimi:state-change', onStateChange);
        };
      })
      .catch(() => undefined);

    return () => {
      controller.abort();
      cleanup?.();
    };
  }, []);

  const refresh = useCallback(async () => {
    const state = (await invokeShell('deerflow.account.status', {})) as Status;
    setStatus(state);
  }, []);

  useEffect(() => {
    const update = () => {
      void refresh().catch((e) => setError(asNimiError(e).message));
    };
    update();
    window.addEventListener('focus', update);
    return () => window.removeEventListener('focus', update);
  }, [refresh]);

  async function action(name: string) {
    setBusy(true);
    setError('');
    try {
      await invokeShell(name, {});
      await refresh();
    } catch (e) {
      setError(asNimiError(e).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="deer-desktop">
      <header className="deer-topbar">
        <div className="deer-wordmark">
          <img src={appIcon} alt="" />
          DeerFlow
        </div>
        <div className="deer-actions">
          <nimi-status-pill variant="pill" align="end" />
        </div>
      </header>
      <main className="workspace-panel">
        <h1>DeerFlow</h1>
        <button type="button" disabled={busy} onClick={() => void action('deerflow.workspace.open')}>
          {zh ? '打开 DeerFlow 工作区' : 'Open DeerFlow workspace'}
        </button>
        <p>
          {status?.currentUser
            ? (zh ? '当前 DeerFlow 用户：' : 'Signed in to DeerFlow as ') + status.currentUser
            : zh
              ? '先在工作区登录 DeerFlow，再关联你的 Nimi 账号。'
              : 'Sign in to your DeerFlow workspace before linking your Nimi account.'}
        </p>
        {error && <p role="alert">{error}</p>}
        {status?.currentUser && scope && (
          <section className="deer-link-section">
            <p>
              {zh
                ? '关联后，可以通过 Nimi 使用模型，并从网页访问你在主 PC 上的项目。'
                : 'Linking enables Nimi models and lets the web companion access projects on your primary PC.'}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void action(status.linked ? 'deerflow.account.unlink' : 'deerflow.account.link')
              }
            >
              {status.linked
                ? zh
                  ? '解除关联'
                  : 'Unlink account'
                : zh
                  ? '关联当前 Nimi 账号'
                  : 'Link current Nimi account'}
            </button>
            {status.linked && (
              <div className="deer-model-slots" aria-label={zh ? '模型配置' : 'Model settings'}>
                <h2>{zh ? '模型配置' : 'Models'}</h2>
                <div className="deer-slot-grid">
                  <nimi-model-pill slot-id="main" />
                  <nimi-model-pill slot-id="image" />
                  <nimi-model-pill slot-id="video" />
                  <nimi-model-pill slot-id="music" />
                  <nimi-model-pill slot-id="speech" />
                  <nimi-model-pill slot-id="transcribe" />
                </div>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

const root = createRoot(document.getElementById('root')!);
root.render(<Account />);
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    void unlistenMenu.then((unlisten) => unlisten()).catch(() => undefined);
    root.unmount();
  });
}
