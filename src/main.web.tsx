import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  waitForNimiShell,
  type NimiShellEvents,
} from '@nimiplatform/app-shell';
import { WebWorkspace } from './web-workspace.js';
import { modelLabels } from './model-labels.js';
import {
  applyRevoked,
  applyScopeChange,
  applySnapshot,
  initialWebSessionState,
} from './web-session.js';
import './styles.css';

const language = navigator.language.startsWith('zh') ? 'zh' : 'en';
document.documentElement.lang = language;

function WebAppFrame() {
  const [session, setSession] = useState(initialWebSessionState);

  useEffect(() => {
    const controller = new AbortController();
    let cleanup: (() => void) | null = null;

    void waitForNimiShell({ signal: controller.signal })
      .then((element) => {
        if (controller.signal.aborted) return;
        const slots = element.bootstrap.aiSlots;
        if (slots) element.setDeclaredSlots(modelLabels(slots, language));
        const onSnapshot = () => {
          setSession((prev) => applySnapshot(prev, element.snapshot, element.scope));
        };
        const onScopeChange = (event: NimiShellEvents['nimi:scope-change']) => {
          setSession((prev) => applyScopeChange(prev, event.detail, element.snapshot));
        };
        const onRevoked = () => {
          setSession((prev) => applyRevoked(prev));
        };
        onSnapshot();
        element.addEventListener('nimi:ready', onSnapshot);
        element.addEventListener('nimi:scope-change', onScopeChange);
        element.addEventListener('nimi:state-change', onSnapshot);
        element.addEventListener('nimi:revoked', onRevoked);
        cleanup = () => {
          element.removeEventListener('nimi:ready', onSnapshot);
          element.removeEventListener('nimi:scope-change', onScopeChange);
          element.removeEventListener('nimi:state-change', onSnapshot);
          element.removeEventListener('nimi:revoked', onRevoked);
        };
      })
      .catch(() => undefined);

    return () => {
      controller.abort();
      cleanup?.();
    };
  }, []);

  return <WebWorkspace key={session.viewKey} scope={session.scope} retained={session.retained} />;
}

const root = createRoot(document.getElementById('root')!);
root.render(<WebAppFrame />);
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    root.unmount();
  });
}
