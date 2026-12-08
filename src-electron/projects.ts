import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import { verifyLinkedOwner } from './account.js';
import { workspaceIntegration, type WorkspaceOperation } from './workspace-operations.js';

const text = { type: 'string', maxLength: 8192 };
const id = { type: 'string', minLength: 1, maxLength: 128, pattern: '^[a-zA-Z0-9_-]+$' };
const object = (properties: object, required = Object.keys(properties)) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required,
});
const namedRows = (name: string) => object({ [name]: { type: 'array', items: object({ id, name: text }) } });
const runState = object({ runId: id, status: text });
const operations = [
  ['deerflow.projects.list', 'List projects', object({}), namedRows('projects'), 'read'],
  [
    'deerflow.projects.create',
    'Create project',
    object({ name: { type: 'string', minLength: 1, maxLength: 128 } }),
    object({ id }),
    'write',
  ],
  [
    'deerflow.threads.list',
    'List conversations',
    object({ projectId: id }, []),
    namedRows('threads'),
    'read',
  ],
  ['deerflow.threads.create', 'Start conversation', object({ projectId: id }, []), object({ id }), 'write'],
  [
    'deerflow.threads.read',
    'Read conversation',
    object({ threadId: id }),
    object({ messages: { type: 'array', items: object({ role: text, text }) } }),
    'read',
  ],
  [
    'deerflow.runs.send',
    'Send message',
    object({ threadId: id, text: { type: 'string', minLength: 1, maxLength: 8192 } }),
    runState,
    'write',
  ],
  ['deerflow.runs.status', 'Check response', object({ threadId: id, runId: id }), runState, 'read'],
  [
    'deerflow.runs.cancel',
    'Stop response',
    object({ threadId: id, runId: id }),
    object({ stopped: { type: 'boolean' } }),
    'write',
  ],
] as const;

type Input = Record<string, string>;
type Row = Record<string, any>;
export async function serveProjects(
  services: NimiElectronAppBusinessServices,
  workspace: { origin: string; backend: string },
  signal: AbortSignal,
  associationSignal: () => AbortSignal,
) {
  const api = services.integration;
  const target = await api.registerProvider({
    integrationId: workspaceIntegration,
    displayName: 'DeerFlow research workspace',
    skill:
      'Use the linked DeerFlow account on the primary PC to read projects and conversations and submit or stop an explicitly requested turn.',
    operations: operations.map(([name, displayName, input, output, effect]) => ({
      name,
      displayName,
      description: displayName + ' in the linked DeerFlow workspace.',
      effect,
      supportsCancel: false,
      retryPolicy: 'none',
      inputSchemaJson: JSON.stringify(input),
      outputSchemaJson: JSON.stringify(output),
    })),
  });
  async function dispatch(name: WorkspaceOperation, input: Input, signal: AbortSignal) {
    const descriptor = operations.find(([op]) => op === name);
    if (!descriptor || typeof input !== 'object' || input === null || Array.isArray(input))
      throw new Error('Invalid workspace request');
    const fields = descriptor[2].properties as Record<
      string,
      { maxLength: number; minLength?: number; pattern?: string }
    >;
    if (
      Object.keys(input).some((key) => !Object.hasOwn(fields, key)) ||
      descriptor[2].required.some((key) => !Object.hasOwn(input, key))
    )
      throw new Error('Unexpected workspace arguments');
    for (const [key, value] of Object.entries(input)) {
      const field = fields[key]!;
      if (
        typeof value !== 'string' ||
        value.length < (field.minLength ?? 0) ||
        value.length > field.maxLength ||
        (field.pattern && !new RegExp(field.pattern).test(value))
      )
        throw new Error('Invalid workspace argument');
    }
    const auth = await verifyLinkedOwner(services, workspace, undefined, signal);
    const request = async (route: string, body?: object) => {
      const res = await fetch(workspace.backend + '/api/' + route, {
        signal,
        redirect: 'error',
        method: body ? 'POST' : 'GET',
        headers: { ...auth, ...(body && { 'Content-Type': 'application/json' }) },
        ...(body && { body: JSON.stringify(body) }),
      });
      if (!res.ok) throw new Error('DeerFlow rejected this action (' + res.status + ').');
      if (res.status === 204 || (name === 'deerflow.runs.cancel' && res.status === 202)) return {};
      return res.json();
    };
    const thread = 'threads/' + input.threadId;
    switch (name) {
      case 'deerflow.projects.list':
        return {
          projects: (await request('projects')).projects.map((p: Row) => ({ id: p.id, name: p.name })),
        };
      case 'deerflow.projects.create':
        return { id: (await request('projects', { name: input.name })).id };
      case 'deerflow.threads.list':
        return {
          threads: (
            await request('threads/search', {
              limit: 100,
              archived: false,
              ...(input.projectId && { project_id: input.projectId }),
            })
          ).map((t: Row) => ({ id: t.thread_id, name: t.values?.title || t.metadata?.title || t.thread_id })),
        };
      case 'deerflow.threads.create':
        return {
          id: (await request('threads', input.projectId ? { project_id: input.projectId } : {})).thread_id,
        };
      case 'deerflow.threads.read': {
        const state = await request(thread + '/state');
        return {
          messages: (state.values?.messages ?? [])
            .filter((m: Row) => ['human', 'ai'].includes(m.type))
            .map((m: Row) => ({
              role: m.type === 'human' ? 'user' : 'assistant',
              text:
                typeof m.content === 'string'
                  ? m.content
                  : (m.content ?? [])
                      .filter((p: Row) => p.type === 'text')
                      .map((p: Row) => p.text)
                      .join(''),
            }))
            .filter((m: Row) => m.text),
        };
      }
      case 'deerflow.runs.send': {
        const r = await request(thread + '/runs', {
          input: { messages: [{ role: 'user', content: input.text }] },
        });
        return { runId: r.run_id, status: r.status };
      }
      case 'deerflow.runs.status': {
        const r = await request(thread + '/runs/' + input.runId);
        return { runId: r.run_id, status: r.status };
      }
      case 'deerflow.runs.cancel':
        await request(thread + '/runs/' + input.runId + '/cancel', {});
        return { stopped: true };
    }
  }
  try {
    while (!signal.aborted) {
      const batch = await api.pollProvider({ waitMs: 10000 });
      for (const call of batch.calls) {
        signal.throwIfAborted();
        let resultJson = '',
          errorCode = '';
        try {
          if (!call.consumerRef) throw new Error('Unverified workspace caller');
          resultJson = JSON.stringify(
            await dispatch(
              call.operation as WorkspaceOperation,
              JSON.parse(call.inputJson),
              AbortSignal.any([signal, associationSignal()]),
            ),
          );
        } catch {
          errorCode = 'DEERFLOW_WORKSPACE_ACTION_FAILED';
        }
        signal.throwIfAborted();
        await api.completeProvider({ callId: call.callId, resultJson, errorCode });
      }
    }
  } finally {
    await api.unregisterProvider({ targetRef: target.targetRef }).catch(() => undefined);
  }
}
