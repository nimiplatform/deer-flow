import { useEffect, useState } from 'react';
import Markdown from 'react-markdown';
import type { NimiAppScope, NimiShellElement } from '@nimiplatform/app-shell';
import appIcon from '../assets/nimi/icon.png';
import {
  workspaceIntegration,
  type WorkspaceOperation,
  type WorkspaceRequest,
} from '../src-electron/workspace-operations.js';

type Row = { id: string; name: string };
type Message = { role: 'user' | 'assistant'; text: string };
type Run = { runId: string; status: string };
const live = (status: string) => ['pending', 'running', 'queued'].includes(status);
const zh = navigator.language.startsWith('zh');
const label = (en: string, cn: string) => (zh ? cn : en);
const runLabels: Record<string, string> = {
  pending: label('Starting', '正在启动'),
  queued: label('Queued', '排队中'),
  running: label('Working', '正在处理'),
  success: label('Completed', '已完成'),
  error: label('Failed', '未成功'),
  failed: label('Failed', '未成功'),
  interrupted: label('Interrupted', '已中断'),
  cancelled: label('Stopped', '已停止'),
};
const titleOf = (row: Row) => (row.name === row.id ? label('Untitled conversation', '未命名对话') : row.name);

async function call<T>(
  scope: NimiAppScope,
  operation: WorkspaceOperation,
  input: WorkspaceRequest,
): Promise<T> {
  const api = scope.client.integration;
  const targets = (await api.listCatalog()).filter(
    (target) =>
      target.integrationId === workspaceIntegration &&
      target.available &&
      target.permittedOperations.includes(operation),
  );
  if (targets.length !== 1)
    throw new Error(
      label(
        'Open DeerFlow on your primary PC, link your account and allow this workspace action in Home.',
        '请在主 PC 打开 DeerFlow、关联账号，并在 Home 允许此工作区操作。',
      ),
    );
  scope.signal.throwIfAborted();
  let result = await api.invoke({
    targetRef: targets[0]!.targetRef,
    operation,
    inputJson: JSON.stringify(input),
  });
  while (result.status === 'accepted') {
    await new Promise((resolve) => setTimeout(resolve, 220));
    scope.signal.throwIfAborted();
    result = await api.getCall({ callId: result.callId });
  }
  scope.signal.throwIfAborted();
  if (result.status !== 'completed') throw new Error(result.errorCode || result.status);
  return JSON.parse(result.resultJson) as T;
}

export function WebWorkspace({
  scope,
  shell,
}: {
  scope: NimiAppScope | null;
  shell: NimiShellElement | null;
}) {
  const [projects, setProjects] = useState<Row[]>([]);
  const [threads, setThreads] = useState<Row[]>([]);
  const [projectId, setProject] = useState('');
  const [threadId, setThread] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [projectName, setProjectName] = useState('');
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!scope) return;
    let mounted = true;
    setError('');
    Promise.all([
      call<{ projects: Row[] }>(scope, 'deerflow.projects.list', {}),
      call<{ threads: Row[] }>(scope, 'deerflow.threads.list', projectId ? { projectId } : {}),
    ]).then(
      ([p, t]) => {
        if (mounted && !scope.signal.aborted) {
          setProjects(p.projects);
          setThreads(t.threads);
        }
      },
      (e) => {
        if (mounted && !scope.signal.aborted) setError(e.message);
      },
    );
    return () => {
      mounted = false;
    };
  }, [scope, projectId, refresh]);

  useEffect(() => {
    if (!scope || !threadId) return;
    let mounted = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read(current: NimiAppScope) {
      try {
        const state = await call<{ messages: Message[] }>(current, 'deerflow.threads.read', { threadId });
        if (!mounted || current.signal.aborted) return;
        setMessages(state.messages);
        if (run && live(run.status)) {
          const next = await call<Run>(current, 'deerflow.runs.status', { threadId, runId: run.runId });
          if (!mounted || current.signal.aborted) return;
          if (next.status !== run.status) {
            setRun(next);
            if (!live(next.status)) setRefresh((n) => n + 1);
          } else timer = setTimeout(() => void read(current), 1000);
        }
      } catch (e) {
        if (mounted && !current.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      }
    }
    void read(scope);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [scope, threadId, run, refresh]);

  async function act(work: (current: NimiAppScope) => Promise<void>) {
    if (!scope || busy) return;
    setBusy(true);
    setError('');
    try {
      await work(scope);
    } catch (e) {
      if (!scope.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const active = Boolean(run && live(run.status));
  function selectThread(value: string) {
    setThread(value);
    setMessages([]);
    setRun(null);
  }
  const selected = threads.find((t) => t.id === threadId);
  const openModels = () => shell?.openModelDrawer('main');
  return (
    <div className="deer-web">
      <header className="deer-topbar">
        <div className="deer-wordmark">
          <img src={appIcon} alt="" />
          DeerFlow
        </div>
        <div className="deer-actions">
          <nimi-model-pill slot-id="main" />
          <button className="deer-settings" type="button" disabled={!scope} onClick={openModels}>
            {label('Model settings', '模型设置')}
          </button>
          <nimi-status-pill variant="pill" align="end" />
        </div>
      </header>
      <main className="web-workspace">
        <aside>
          <h1>{label('Workspace', '工作区')}</h1>
          <label>
            {label('Project', '项目')}
            <select
              value={projectId}
              disabled={!scope || busy || active}
              onChange={(event) => {
                setProject(event.target.value);
                selectThread('');
              }}
            >
              <option value="">{label('All conversations', '全部会话')}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act(async (current) => {
                const row = await call<{ id: string }>(current, 'deerflow.projects.create', {
                  name: projectName.trim(),
                });
                setProjectName('');
                setProject(row.id);
                selectThread('');
                setRefresh((n) => n + 1);
              });
            }}
          >
            <input
              aria-label={label('Project name', '项目名称')}
              placeholder={label('Project name', '项目名称')}
              maxLength={128}
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
            />
            <button disabled={!scope || busy || active || !projectName.trim()}>
              {label('Create project', '创建项目')}
            </button>
          </form>
          <button type="button" disabled={!scope || busy || active} onClick={() => selectThread('')}>
            {label('New conversation', '新对话')}
          </button>
          <nav aria-label={label('Conversations', '会话')}>
            {threads.map((t) => (
              <button
                type="button"
                disabled={!scope || busy || active}
                key={t.id}
                aria-current={threadId === t.id ? 'page' : undefined}
                onClick={() => selectThread(t.id)}
              >
                {titleOf(t)}
              </button>
            ))}
          </nav>
        </aside>
        <section>
          <h2>{selected ? titleOf(selected) : label('New conversation', '新对话')}</h2>
          {!scope && (
            <p role="status">
              {label('Reconnect to your primary PC to continue.', '重新连接主 PC 后可继续。')}
            </p>
          )}
          {error && (
            <div className="deer-error" role="alert">
              <p>{error}</p>
              <button type="button" disabled={!scope || busy} onClick={() => setRefresh((n) => n + 1)}>
                {label('Retry', '重试')}
              </button>
              <button type="button" disabled={!scope} onClick={openModels}>
                {label('Model settings', '模型设置')}
              </button>
            </div>
          )}
          {messages.map((m, i) => (
            <article key={i}>
              <strong>{m.role === 'user' ? label('You', '你') : 'DeerFlow'}</strong>
              <div className="deer-message">
                {m.role === 'assistant' ? (
                  <Markdown
                    skipHtml
                    components={{
                      a: ({ href, children }) =>
                        href && /^https?:\/\//i.test(href) ? (
                          <a href={href} target="_blank" rel="noreferrer">
                            {children}
                          </a>
                        ) : (
                          <>{children}</>
                        ),
                      img: ({ alt }) => <>{alt}</>,
                    }}
                  >
                    {m.text}
                  </Markdown>
                ) : (
                  <p>{m.text}</p>
                )}
              </div>
            </article>
          ))}
          {run && (
            <p role="status">
              {runLabels[run.status] || run.status}
              {['failed', 'error'].includes(run.status) && (
                <button type="button" disabled={!scope} onClick={openModels}>
                  {label('Model settings', '模型设置')}
                </button>
              )}
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act(async (current) => {
                const text = draft.trim();
                let id = threadId;
                if (!id) {
                  id = (
                    await call<{ id: string }>(
                      current,
                      'deerflow.threads.create',
                      projectId ? { projectId } : {},
                    )
                  ).id;
                  selectThread(id);
                }
                const started = await call<Run>(current, 'deerflow.runs.send', { threadId: id, text });
                setRun(started);
                setDraft('');
                setRefresh((n) => n + 1);
              });
            }}
          >
            <textarea
              aria-label={label('Message', '消息')}
              placeholder={label('Message DeerFlow', '向 DeerFlow 提问')}
              value={draft}
              maxLength={8192}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button disabled={!scope || busy || active || !draft.trim()}>
              {label('Send to DeerFlow', '发送给 DeerFlow')}
            </button>
            {active && run && (
              <button
                type="button"
                disabled={!scope || busy}
                onClick={() =>
                  void act(async (current) => {
                    await call(current, 'deerflow.runs.cancel', { threadId, runId: run.runId });
                    setRefresh((n) => n + 1);
                  })
                }
              >
                {label('Stop', '停止')}
              </button>
            )}
          </form>
        </section>
      </main>
    </div>
  );
}
