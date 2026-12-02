import { safeStorage, type Session } from 'electron';
import { asNimiError } from '@nimiplatform/sdk';
import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';

type Services = NimiElectronAppBusinessServices;
type Workspace = { origin: string; backend: string };
type Link = { owner: string; patId: string; sealed: string };
const storageKey = 'deerflow/account-link.json';

async function readLink(services: Services): Promise<Link | null> {
  const value = await services.storage
    .readJson(storageKey)
    .then((doc) => doc.value)
    .catch((error) => {
      const reason = asNimiError(error).reasonCode;
      if (reason === 'NOT_FOUND' || reason === 'not-found') return null;
      throw error;
    });
  if (value === null) return null;
  if (
    typeof value !== 'object' ||
    !('owner' in value) ||
    !('patId' in value) ||
    !('sealed' in value) ||
    typeof value.owner !== 'string' ||
    typeof value.patId !== 'string' ||
    typeof value.sealed !== 'string'
  )
    throw new Error('The DeerFlow account association is invalid');
  return { owner: value.owner, patId: value.patId, sealed: value.sealed };
}

async function accountRequest(
  session: Session,
  workspace: Workspace,
  route: string,
  method = 'GET',
  body?: object,
) {
  const cookies = await session.cookies.get({ url: workspace.origin });
  const csrf = cookies.find((item) => item.name === 'csrf_token')?.value;
  const response = await session.fetch(workspace.origin + '/api/v1/auth/' + route, {
    method,
    credentials: 'include',
    redirect: 'error',
    headers: {
      Origin: workspace.origin,
      ...(csrf && { 'X-CSRF-Token': csrf }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (response.status === 401) throw new Error('Sign in to DeerFlow on this PC first.');
  if (!response.ok) throw new Error('DeerFlow account request failed (' + response.status + ').');
  return response.json();
}

export async function linkAccount(services: Services, workspace: Workspace, session: Session) {
  const user = await accountRequest(session, workspace, 'me');
  if (!user.id || user.disabled || user.needs_setup) throw new Error('Finish signing in to DeerFlow first.');
  const previous = await readLink(services);
  if (previous) {
    if (previous.owner !== user.id) throw new Error('This Nimi account is linked to another DeerFlow user.');
    await verifyLinkedOwner(services, workspace, user.id);
    return { linked: true };
  }
  if (!(await safeStorage.isEncryptionAvailable()))
    throw new Error('The operating system credential store is unavailable.');
  const pat = await accountRequest(session, workspace, 'pats', 'POST', {
    name: 'Nimi · DeerFlow workspace',
    scopes: [
      'projects:read',
      'projects:write',
      'threads:read',
      'threads:write',
      'runs:read',
      'runs:create',
      'runs:cancel',
    ],
  });
  try {
    const response = await fetch(workspace.backend + '/api/v1/auth/me', {
      headers: { Authorization: 'Bearer ' + pat.token },
      redirect: 'error',
    });
    if (!response.ok || (await response.json()).id !== user.id)
      throw new Error('The DeerFlow sign-in changed during linking.');
    const sealed = (await safeStorage.encryptString(pat.token)).toString('base64');
    await services.storage.writeJson(storageKey, { owner: user.id, patId: pat.id, sealed });
    return { linked: true };
  } catch (error) {
    await accountRequest(session, workspace, 'pats/' + encodeURIComponent(pat.id), 'DELETE').catch(
      () => undefined,
    );
    throw error;
  }
}

export async function unlinkAccount(services: Services, workspace: Workspace, session: Session) {
  const link = await readLink(services);
  if (!link) return;
  const user = await accountRequest(session, workspace, 'me');
  if (user.id !== link.owner)
    throw new Error('Sign in as the linked DeerFlow user to unlink this workspace.');
  // A user can already have revoked the same token in DeerFlow settings.
  const tokens = await accountRequest(session, workspace, 'pats');
  if (
    tokens.some((token: { id: string; revoked_at?: string }) => token.id === link.patId && !token.revoked_at)
  ) {
    await accountRequest(session, workspace, 'pats/' + encodeURIComponent(link.patId), 'DELETE');
  }
  await services.storage.removeJson(storageKey);
}

export async function verifyLinkedOwner(
  services: Services,
  workspace: Workspace,
  expected?: string,
  signal?: AbortSignal,
) {
  const link = await readLink(services);
  if (!link || (expected !== undefined && link.owner !== expected))
    throw new Error('Link this DeerFlow user to Nimi on the primary PC first.');
  const token = await safeStorage.decryptString(Buffer.from(link.sealed, 'base64'));
  const headers = { Authorization: 'Bearer ' + token };
  const response = await fetch(workspace.backend + '/api/v1/auth/me', { headers, signal, redirect: 'error' });
  if (!response.ok || (await response.json()).id !== link.owner)
    throw new Error('The linked DeerFlow account is no longer authorized.');
  return headers;
}

export async function accountStatus(services: Services | undefined, workspace: Workspace, session: Session) {
  const response = await session.fetch(workspace.origin + '/api/v1/auth/me', {
    credentials: 'include',
    redirect: 'error',
  });
  if (response.status === 401) return { currentUser: null, linked: false };
  if (!response.ok) throw new Error('Could not read this DeerFlow session');
  const user = await response.json();
  const link = services ? await readLink(services) : null;
  return { currentUser: user.email, linked: link?.owner === user.id };
}
