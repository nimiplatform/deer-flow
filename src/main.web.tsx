import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  waitForNimiShell,
  type NimiAppScope,
} from '@nimiplatform/app-shell';
import { WebWorkspace } from './web-workspace.js';
import { modelLabels } from './model-labels.js';
import './styles.css';

const language = navigator.language.startsWith('zh') ? 'zh' : 'en';
document.documentElement.lang = language;

const REVOCATION_REASON_CODES = new Set([
  'RUNTIME_CLIENT_SOURCE_PAUSED',
  'RUNTIME_CLIENT_NOT_ADMITTED',
  'SOURCE_NOT_ALLOWED',
  'RUNTIME_CLIENT_CONTEXT_INVALID',
  'PRIMARY_RUNTIME_BINDING_CHANGED',
  'RUNTIME_CLIENT_SOURCE_CHANGED',
]);

function WebAppFrame() {
  const [scope, setScope] = useState<NimiAppScope | null>(null);
  const [viewKey, setViewKey] = useState('signed-out-0');

  useEffect(() => {
    const controller = new AbortController();
    let cleanup: (() => void) | null = null;
    let resetSeq = 0;

    void waitForNimiShell({ signal: controller.signal })
      .then((element) => {
        if (controller.signal.aborted) return;
        const slots = element.bootstrap.aiSlots;
        if (slots) element.setDeclaredSlots(modelLabels(slots, language));
        const resetView = () => {
          setScope(null);
          setViewKey((prev) => (prev.startsWith('signed-out-') ? prev : `signed-out-${++resetSeq}`));
        };
        const sync = () => {
          const snap = element.snapshot;
          const revoked = Boolean(snap?.pendingRevocation)
            || REVOCATION_REASON_CODES.has(snap?.issue?.reasonCode ?? '')
            || snap?.identity?.status !== 'signed-in';
          const nextViewKey = revoked ? null : (snap?.webView?.viewKey ?? null);
          if (!nextViewKey) {
            resetView();
            return;
          }
          const nextScope = snap.runtime.status === 'connected'
            ? (element.scope ?? snap.runtime.scope)
            : (snap.webView?.scope ?? null);
          setScope(nextScope);
          setViewKey(nextViewKey);
        };
        sync();
        element.addEventListener('nimi:ready', sync);
        element.addEventListener('nimi:scope-change', sync);
        element.addEventListener('nimi:state-change', sync);
        element.addEventListener('nimi:revoked', resetView);
        cleanup = () => {
          element.removeEventListener('nimi:ready', sync);
          element.removeEventListener('nimi:scope-change', sync);
          element.removeEventListener('nimi:state-change', sync);
          element.removeEventListener('nimi:revoked', resetView);
        };
      })
      .catch(() => undefined);

    return () => {
      controller.abort();
      cleanup?.();
    };
  }, []);

  return <WebWorkspace key={viewKey} scope={scope} />;
}

const root = createRoot(document.getElementById('root')!);
root.render(<WebAppFrame />);
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    root.unmount();
  });
}
