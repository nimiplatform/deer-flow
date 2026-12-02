import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { asNimiError } from '@nimiplatform/sdk';
import { createDesktopNimiAppSession } from '@nimiplatform/kit/auth/app/desktop';
import { installNimiShellRuntimeBridge, invokeShell } from '@nimiplatform/kit/shell/renderer/bridge';
import { NimiAppSessionProvider, NimiAppAccessGate } from '@nimiplatform/kit/auth/app';
import { AppModelConfigSurface } from '@nimiplatform/kit/features/model-config/ui';
import { NimiAppChrome } from '@nimiplatform/kit/ui/app-chrome';
import { NimiThemeProvider, TooltipProvider } from '@nimiplatform/kit/ui';
import manifest from '../package.json';
import './styles.css';

installNimiShellRuntimeBridge();
const session = createDesktopNimiAppSession();
const language = navigator.language.startsWith('zh') ? 'zh' : 'en';
const zh = language === 'zh';
type Status = { currentUser: string | null; linked: boolean };

function Account() {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
    <div className="flex h-full flex-col">
      <NimiAppChrome
        metadata={{ name: 'DeerFlow', version: manifest.version, license: manifest.license }}
        locale={language}
      />
      <main className="workspace-panel w-full overflow-auto">
        <h1>DeerFlow</h1>
        <button disabled={busy} onClick={() => void action('deerflow.workspace.open')}>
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
        {status?.currentUser && (
          <NimiAppAccessGate language={language} title="DeerFlow">
            {(scope) => (
              <>
                <p>
                  {zh
                    ? '关联后，可以通过 Nimi 使用模型，并从网页访问你在主 PC 上的项目。'
                    : 'Linking enables Nimi models and lets the web companion access projects on your primary PC.'}
                </p>
                <button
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
                  <AppModelConfigSurface
                    scope={scope}
                    appId="io.github.nimiplatform.deer-flow"
                    capabilityContracts={[
                      'text.generate',
                      'image.generate',
                      'video.generate',
                      'music.generate',
                      'audio.synthesize',
                      'audio.transcribe',
                    ]}
                    language={language}
                  />
                )}
              </>
            )}
          </NimiAppAccessGate>
        )}
      </main>
    </div>
  );
}

const root = createRoot(document.getElementById('root')!);
root.render(
  <NimiThemeProvider accentPack="nimi-accent">
    <TooltipProvider>
      <NimiAppSessionProvider session={session}>
        <Account />
      </NimiAppSessionProvider>
    </TooltipProvider>
  </NimiThemeProvider>,
);
void session.start();
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    root.unmount();
    session.dispose();
  });
