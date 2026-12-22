import { useEffect, useState } from 'react';
import Markdown from 'react-markdown';
import {
  isNimiConnectionRequiredResult,
  requireNimiRuntime,
  type NimiAppScope,
} from '@nimiplatform/app-shell';
import appIcon from '../assets/nimi/icon.png';
import {
  workspaceIntegration,
  type WorkspaceOperation,
  type WorkspaceRequest,
} from '../src-electron/workspace-operations.js';
import { getPublicResearchSample, isGuestSampleMode } from './web-sample.js';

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
  waiting_for_input: label('Waiting for input', '等待输入'),
  timeout: label('Timed out', '已超时'),
  error: label('Failed', '未成功'),
  failed: label('Failed', '未成功'),
  interrupted: label('Stopped', '已停止'),
  cancelled: label('Stopped', '已停止'),
  canceled: label('Stopped', '已停止'),
};
const stoppedStatus = (status: string) => ['interrupted', 'cancelled', 'canceled'].includes(status);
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
  retained = false,
}: {
  scope: NimiAppScope | null;
  retained?: boolean;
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

  async function requireLiveScope(feature: string): Promise<NimiAppScope | null> {
    if (scope && !scope.signal.aborted) return scope;
    const result = await requireNimiRuntime({ feature, action: 'ai' });
    if (isNimiConnectionRequiredResult(result)) return null;
    return result.scope;
  }

  async function act(
    work: (current: NimiAppScope) => Promise<void>,
    feature = label('Connect to DeerFlow on your primary PC', '连接主 PC 上的 DeerFlow'),
  ) {
    if (busy) return;
    setBusy(true);
    setError('');
    let current: NimiAppScope | null = null;
    try {
      current = await requireLiveScope(feature);
      if (!current) return;
      await work(current);
    } catch (e) {
      if (!current?.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const active = Boolean(run && live(run.status));
  const guestMode = isGuestSampleMode(scope, retained);
  const sample = getPublicResearchSample(zh);
  const visibleMessages: readonly Message[] = guestMode ? sample.messages : messages;
  function selectThread(value: string) {
    setThread(value);
    setMessages([]);
    setRun(null);
  }
  const selected = threads.find((t) => t.id === threadId);
  return (
    <div className="deer-web">
      <header className="deer-topbar">
        <div className="deer-wordmark">
          <img src={appIcon} alt="" />
          DeerFlow
        </div>
      </header>
      <main className="web-workspace">
        <aside>
          <h1>{label('Workspace', '工作区')}</h1>
          {guestMode ? (
            <>
              <nav aria-label={sample.projectLabel}>
                <button type="button" aria-current="page">
                  {sample.title}
                </button>
              </nav>
              <button
                type="button"
                className="deer-sample-connect"
                disabled={busy}
                onClick={() =>
                  void requireLiveScope(
                    label(
                      'Open your personal DeerFlow projects on your primary PC',
                      '在主 PC 上打开你的个人 DeerFlow 项目',
                    ),
                  )
                }
              >
                {label('Open personal projects', '打开个人项目')}
              </button>
            </>
          ) : (
            <>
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
                  void act(
                    async (current) => {
                      const row = await call<{ id: string }>(current, 'deerflow.projects.create', {
                        name: projectName.trim(),
                      });
                      setProjectName('');
                      setProject(row.id);
                      selectThread('');
                      setRefresh((n) => n + 1);
                    },
                    label('Create a personal project in DeerFlow', '在 DeerFlow 中创建个人项目'),
                  );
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
            </>
          )}
        </aside>
        <section>
          <h2>{guestMode ? sample.title : selected ? titleOf(selected) : label('New conversation', '新对话')}</h2>
          {guestMode && <p className="deer-sample-note">{sample.notice}</p>}
          {!scope && retained && (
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
            </div>
          )}
          {visibleMessages.map((m, i) => (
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
          {!guestMode && run && (
            <p role="status">
              {runLabels[run.status] || run.status}
              {stoppedStatus(run.status) && messages.length > 0 && (
                <> · {label('Earlier completed results remain above.', '已完成的结果保留在上方。')}</>
              )}
              {['failed', 'error'].includes(run.status) && (
                <> · {label('Open this conversation on your PC to review the failed step.', '在主电脑打开此对话，查看失败的步骤。')}</>
              )}
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act(
                async (current) => {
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
                },
                label(
                  'Send a research question to DeerFlow on your primary PC',
                  '向主 PC 上的 DeerFlow 发送研究问题',
                ),
              );
            }}
          >
            <textarea
              aria-label={label('Message', '消息')}
              placeholder={label('Message DeerFlow', '向 DeerFlow 提问')}
              value={draft}
              maxLength={8192}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button disabled={busy || active || !draft.trim()}>
              {label('Send to DeerFlow', '发送给 DeerFlow')}
            </button>
            {!guestMode && active && run && (
              <button
                type="button"
                disabled={!scope || busy}
                onClick={() =>
                  void act(async (current) => {
                    try {
                      await call(current, 'deerflow.runs.cancel', { threadId, runId: run.runId });
                    } catch (cancelError) {
                      const latest = await call<Run>(current, 'deerflow.runs.status', {
                        threadId,
                        runId: run.runId,
                      }).catch(() => null);
                      if (latest && !live(latest.status)) {
                        setRun(latest);
                        return;
                      }
                      throw cancelError;
                    } finally {
                      setRefresh((n) => n + 1);
                    }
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
