export const workspaceIntegration = 'io.github.nimiplatform.deer-flow.workspace';
export type WorkspaceOperation =
  | 'deerflow.projects.list'
  | 'deerflow.projects.create'
  | 'deerflow.threads.list'
  | 'deerflow.threads.create'
  | 'deerflow.threads.read'
  | 'deerflow.runs.send'
  | 'deerflow.runs.status'
  | 'deerflow.runs.cancel';
export type WorkspaceRequest = Record<string, string>;
