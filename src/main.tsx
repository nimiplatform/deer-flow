import { useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { asNimiError } from '@nimiplatform/sdk';
import {
  ensureNimiShellMounted,
  invokeShell,
  listenShell,
  type NimiShellBootstrap,
} from '@nimiplatform/app-shell/runtime';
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

function subscribeScope(notify: () => void) {
  shell?.addEventListener('nimi:scope-change', notify);
  shell?.addEventListener('nimi:state-change', notify);
  return () => {
    shell?.removeEventListener('nimi:scope-change', notify);
    shell?.removeEventListener('nimi:state-change', notify);
  };
}

function Account() {
  const scope = useSyncExternalStore(subscribeScope, () => shell?.scope);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (busy) return;
    let revision = 0;
    const update = () => {
      const current = ++revision;
      void invokeShell<Status>('deerflow.account.status', {}).then(
        (next) => {
          if (current === revision) setStatus(next);
        },
        (cause) => {
          if (current !== revision) return;
          setStatus(null);
          setError(asNimiError(cause).message);
        },
      );
    };
    const onFocus = () => {
      setError('');
      update();
    };
    update();
    window.addEventListener('focus', onFocus);
    return () => {
      revision++;
      window.removeEventListener('focus', onFocus);
    };
  }, [busy, scope]);

  async function action(name: string) {
    setBusy(true);
    setError('');
    try {
      await invokeShell(name, {});
    } catch (e) {
      setError(asNimiError(e).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="deer-desktop">
      <main className="workspace-panel">
        <h1>{zh ? 'DeerFlow 账号' : 'DeerFlow account'}</h1>
        <button type="button" disabled={busy} onClick={() => void action('deerflow.workspace.open')}>
          {zh ? '打开 DeerFlow 工作区' : 'Open DeerFlow workspace'}
        </button>
        {status && (
          <p>
            {status.currentUser
              ? (zh ? '当前 DeerFlow 用户：' : 'Signed in to DeerFlow as ') + status.currentUser
              : zh
                ? '先在工作区登录 DeerFlow，再关联你的 Nimi 账号。'
                : 'Sign in to your DeerFlow workspace before linking your Nimi account.'}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {status?.currentUser && scope && (
          <section className="deer-link-section">
            <p>
              {status.linked
                ? (zh
                  ? '已关联。点击窗口侧边的 Nimi 按钮选择模型。解除关联会停止网页端访问此工作区。'
                  : 'Linked. Choose models with the Nimi button at the edge of this window. Unlinking stops web access to this workspace.')
                : (zh
                  ? '关联后，DeerFlow 可使用你选择的模型。网页端还需要你在 Home 中允许项目访问。'
                  : 'Link to use your selected models in DeerFlow. Web access to projects also needs your approval in Home.')}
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
