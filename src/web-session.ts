import type {
  NimiAppScope,
  NimiAppSessionSnapshot,
  NimiScopeChangeReason,
  NimiShellEvents,
} from '@nimiplatform/app-shell';

export const REVOCATION_REASON_CODES = new Set([
  'RUNTIME_CLIENT_SOURCE_PAUSED',
  'RUNTIME_CLIENT_NOT_ADMITTED',
  'SOURCE_NOT_ALLOWED',
  'RUNTIME_CLIENT_CONTEXT_INVALID',
  'PRIMARY_RUNTIME_BINDING_CHANGED',
  'RUNTIME_CLIENT_SOURCE_CHANGED',
]);

export type ScopeChangeDetail = NimiShellEvents['nimi:scope-change']['detail'];

export interface WebSessionState {
  readonly scope: NimiAppScope | null;
  readonly viewKey: string;
  readonly revoked: boolean;
  readonly retained: boolean;
  readonly reason: NimiScopeChangeReason | null;
  readonly resetSeq: number;
}

export function initialWebSessionState(): WebSessionState {
  return {
    scope: null,
    viewKey: 'signed-out-0',
    revoked: false,
    retained: false,
    reason: null,
    resetSeq: 0,
  };
}

function sameState(a: WebSessionState, b: WebSessionState): boolean {
  return (
    a.scope === b.scope
    && a.viewKey === b.viewKey
    && a.revoked === b.revoked
    && a.retained === b.retained
    && a.reason === b.reason
    && a.resetSeq === b.resetSeq
  );
}

function commit(prev: WebSessionState, next: WebSessionState): WebSessionState {
  return sameState(prev, next) ? prev : next;
}

function resetViewState(
  prev: WebSessionState,
  options: { revoked: boolean; reason: NimiScopeChangeReason | null },
): WebSessionState {
  const alreadySignedOut = prev.viewKey.startsWith('signed-out-');
  const resetSeq = alreadySignedOut ? prev.resetSeq : prev.resetSeq + 1;
  const viewKey = alreadySignedOut ? prev.viewKey : `signed-out-${resetSeq}`;
  return commit(prev, {
    scope: null,
    viewKey,
    revoked: options.revoked,
    retained: false,
    reason: options.reason,
    resetSeq,
  });
}

export function resolveStableViewKey(
  detailViewKey: string | null | undefined,
  snapshot?: NimiAppSessionSnapshot | null,
  scope?: NimiAppScope | null,
): string | null {
  return detailViewKey ?? snapshot?.webView?.viewKey ?? scope?.viewKey ?? null;
}

export function applyRevoked(prev: WebSessionState): WebSessionState {
  return resetViewState(prev, { revoked: true, reason: 'revoked' });
}

export function applyScopeChange(
  prev: WebSessionState,
  detail: ScopeChangeDetail,
  snapshot?: NimiAppSessionSnapshot | null,
): WebSessionState {
  const stableViewKey = resolveStableViewKey(detail.viewKey, snapshot, detail.scope);
  switch (detail.reason) {
    case 'revoked':
      return resetViewState(prev, { revoked: true, reason: 'revoked' });
    case 'signed-out':
      // Explicit sign-out clears any prior revocation latch and drops the private view.
      return resetViewState(prev, { revoked: false, reason: 'signed-out' });
    case 'manual-disconnect':
      return resetViewState(prev, { revoked: false, reason: 'manual-disconnect' });
    case 'transient-disconnect': {
      const retainedViewKey = stableViewKey ?? prev.viewKey;
      if (detail.retained && !prev.revoked && retainedViewKey && !retainedViewKey.startsWith('signed-out-')) {
        return commit(prev, {
          scope: null,
          viewKey: retainedViewKey,
          revoked: false,
          retained: true,
          reason: 'transient-disconnect',
          resetSeq: prev.resetSeq,
        });
      }
      return resetViewState(prev, { revoked: prev.revoked, reason: 'transient-disconnect' });
    }
    case 'connected': {
      if (!detail.scope || !stableViewKey) {
        return resetViewState(prev, { revoked: false, reason: 'connected' });
      }
      return commit(prev, {
        scope: detail.scope,
        viewKey: stableViewKey,
        revoked: false,
        retained: false,
        reason: 'connected',
        resetSeq: prev.resetSeq,
      });
    }
    case 'session-changed': {
      if (detail.retained && stableViewKey && !prev.revoked) {
        return commit(prev, {
          scope: detail.scope,
          viewKey: stableViewKey,
          revoked: false,
          retained: detail.scope === null,
          reason: 'session-changed',
          resetSeq: prev.resetSeq,
        });
      }
      return resetViewState(prev, { revoked: false, reason: 'session-changed' });
    }
  }
}

export function applySnapshot(
  prev: WebSessionState,
  snap: NimiAppSessionSnapshot | null | undefined,
  liveScope?: NimiAppScope | null,
): WebSessionState {
  if (!snap) {
    return resetViewState(prev, { revoked: prev.revoked, reason: prev.reason });
  }
  // Check revocation / pending revocation FIRST so failed sign-out revocation
  // cannot clear the revocation latch even when runtime.reason === 'signed-out'.
  const snapshotRevoked = Boolean(snap.pendingRevocation)
    || REVOCATION_REASON_CODES.has(snap.issue?.reasonCode ?? '');
  if (snapshotRevoked) {
    return resetViewState(prev, { revoked: true, reason: 'revoked' });
  }
  if (snap.runtime.status === 'disconnected' && snap.runtime.reason === 'signed-out') {
    return resetViewState(prev, { revoked: false, reason: 'signed-out' });
  }
  if (snap.identity.status !== 'signed-in') {
    return resetViewState(prev, {
      revoked: prev.revoked,
      reason: prev.revoked ? 'revoked' : 'signed-out',
    });
  }
  if (snap.runtime.status === 'disconnected' && snap.runtime.reason === 'manual-disconnect') {
    return resetViewState(prev, { revoked: false, reason: 'manual-disconnect' });
  }
  if (snap.runtime.status === 'connected') {
    const scope = liveScope ?? snap.runtime.scope;
    const viewKey = resolveStableViewKey(null, snap, scope);
    if (!viewKey) {
      return resetViewState(prev, { revoked: false, reason: 'connected' });
    }
    return commit(prev, {
      scope,
      viewKey,
      revoked: false,
      retained: false,
      reason: 'connected',
      resetSeq: prev.resetSeq,
    });
  }
  if (prev.revoked) {
    return resetViewState(prev, { revoked: true, reason: 'revoked' });
  }
  const retainedViewKey = resolveStableViewKey(null, snap, snap.webView?.scope ?? null);
  if (snap.webView && retainedViewKey) {
    return commit(prev, {
      scope: snap.webView.scope ?? null,
      viewKey: retainedViewKey,
      revoked: false,
      retained: snap.webView.scope === null,
      reason: snap.webView.scope === null ? 'transient-disconnect' : prev.reason,
      resetSeq: prev.resetSeq,
    });
  }
  return resetViewState(prev, { revoked: false, reason: prev.reason });
}
