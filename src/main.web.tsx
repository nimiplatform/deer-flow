import { WebWorkspace } from './web-workspace.js';
import { createRoot } from 'react-dom/client';
import { createWebNimiAppSession, type NimiRemoteAppConfig } from '@nimiplatform/kit/auth/app/web';
import { NimiAppSessionProvider, NimiAppAccessGate, NimiConnectionDock } from '@nimiplatform/kit/auth/app';

import { NimiThemeProvider, TooltipProvider } from '@nimiplatform/kit/ui';
import './styles.css';

declare const __NIMI_APP_WEB_CONFIG__: NimiRemoteAppConfig;
const language = navigator.language.startsWith('zh') ? 'zh' : 'en';

const session = createWebNimiAppSession({ ...__NIMI_APP_WEB_CONFIG__, language });

const root = createRoot(document.getElementById('root')!);
root.render(
  <NimiThemeProvider accentPack="nimi-accent">
    <TooltipProvider>
      <NimiAppSessionProvider session={session}>
        <NimiAppAccessGate
          title="DeerFlow"
          language={language}
          retainWebView
          externalAccountControl
          webApp={{
            description:
              language === 'zh'
                ? '首次请在主 PC 登录 DeerFlow 并关联 Nimi。这里使用已关联的 Nimi 账号返回该工作区。'
                : 'First sign in to DeerFlow on your primary PC and link Nimi. Use that linked Nimi account here to return to the same workspace.',
          }}
        >
          {(view) => <WebWorkspace key={view.viewKey} scope={view.scope} />}
        </NimiAppAccessGate>
        <NimiConnectionDock language={language} />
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
