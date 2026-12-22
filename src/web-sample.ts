export type SampleMessage = {
  readonly role: 'user' | 'assistant';
  readonly text: string;
};

export type PublicResearchSample = {
  readonly id: string;
  readonly projectLabel: string;
  readonly title: string;
  readonly notice: string;
  readonly artifactName: string;
  readonly messages: readonly SampleMessage[];
};

export function isGuestSampleMode(scope: unknown, retained: boolean): boolean {
  return !scope && !retained;
}

const ENGLISH_SAMPLE: PublicResearchSample = {
  id: 'public-sample-local-research-archives',
  projectLabel: 'Public research sample',
  title: 'Local-first research archives and citation checks',
  notice:
    'Public read-only sample. Connect your primary PC to open personal DeerFlow projects, run follow-up research, and inspect workspace files.',
  artifactName: 'archive-format-brief.md',
  messages: [
    {
      role: 'user',
      text: 'Compare open formats for storing local research notes and citations so older versions can still open saved results, and summarize the trade-offs with sources.',
    },
    {
      role: 'assistant',
      text: [
        '### Findings',
        '',
        '- **SQLite single-file archives**: Well suited for indexed conversation checkpoints and metadata, with documented long-term file format stability ([SQLite Application File Format](https://www.sqlite.org/appfileformat.html)).',
        '- **Plain Markdown reports**: Human-readable outputs such as `archive-format-brief.md` remain openable by any older editor or browser without proprietary decoders ([CommonMark Specification](https://spec.commonmark.org/)).',
        '- **Explicit source anchors**: Storing canonical URLs and section references alongside each claim lets readers verify citations directly without re-running web crawls ([W3C Web Annotation Data Model](https://www.w3.org/TR/annotation-model/)).',
        '',
        '### Generated document (`archive-format-brief.md`)',
        '',
        '1. Keep durable conversation history in a versioned local SQLite store.',
        '2. Emit deliverables as standard Markdown, CSV, or Office documents inside the active project workspace.',
        '3. Attach primary source URLs directly beside each finding so citations stay verifiable offline and across upgrades.',
        '',
        '### Sources',
        '',
        '- [SQLite as an Application File Format](https://www.sqlite.org/appfileformat.html)',
        '- [CommonMark Specification](https://spec.commonmark.org/)',
        '- [W3C Web Annotation Data Model](https://www.w3.org/TR/annotation-model/)',
      ].join('\n'),
    },
    {
      role: 'user',
      text: 'If I stop a longer follow-up pass halfway through, how should completed findings and project files stay separated?',
    },
    {
      role: 'assistant',
      text: [
        'Keep committed turns and finished artifacts immutable while treating an interrupted pass as its own status:',
        '',
        '- **Completed results stay above**: Stopping an active follow-up marks that run as stopped without deleting earlier answers or `archive-format-brief.md`.',
        '- **Project-scoped file handoff**: New documents are written only into the explicitly selected project workspace, so work from another topic is never mixed in.',
        '- **Backward-compatible reads**: Older saved conversations with plain text or structured blocks continue to open without migration.',
      ].join('\n'),
    },
  ],
};

const CHINESE_SAMPLE: PublicResearchSample = {
  id: 'public-sample-local-research-archives',
  projectLabel: '公开研究样例',
  title: '本地优先研究档案与出处核对格式',
  notice: '当前为公开只读样例。连接主 PC 后可打开个人 DeerFlow 项目、继续追问并查看工作区文件。',
  artifactName: 'archive-format-brief.md',
  messages: [
    {
      role: 'user',
      text: '对比适合长期保存本地研究笔记与出处的开放格式，要求旧版本也能打开已保存结果，并附带可核对的出处。',
    },
    {
      role: 'assistant',
      text: [
        '### 研究结论',
        '',
        '- **SQLite 单文件档案**：适合保存带索引的会话检查点与项目元数据，具备公开文档化的长期格式稳定性（[SQLite 应用文件格式](https://www.sqlite.org/appfileformat.html)）。',
        '- **标准 Markdown 报告**：像 `archive-format-brief.md` 这样的纯文本产物不依赖专有解析器，旧版本或任意编辑器都能直接打开（[CommonMark 规范](https://spec.commonmark.org/)）。',
        '- **显式出处锚点**：在每条结论旁保存规范链接与来源说明，核对出处时无需重新抓取网页（[W3C Web Annotation 数据模型](https://www.w3.org/TR/annotation-model/)）。',
        '',
        '### 生成文档（`archive-format-brief.md`）',
        '',
        '1. 使用版本化的本地 SQLite 存储持久会话记录。',
        '2. 将研究产物以标准 Markdown、CSV 或常见办公文档写入指定项目目录。',
        '3. 为每项结论保留原始出处链接，升级后仍可直接核对。',
        '',
        '### 出处',
        '',
        '- [SQLite as an Application File Format](https://www.sqlite.org/appfileformat.html)',
        '- [CommonMark Specification](https://spec.commonmark.org/)',
        '- [W3C Web Annotation Data Model](https://www.w3.org/TR/annotation-model/)',
      ].join('\n'),
    },
    {
      role: 'user',
      text: '如果一轮较长的追问在中途被手动停止，已完成结果和项目文件应怎样区分保存？',
    },
    {
      role: 'assistant',
      text: [
        '应将已完成内容与被中止的任务分开记录：',
        '',
        '- **已完成结果原样保留**：停止当前追问只会把本次运行标记为“已停止”，不会覆盖上方的既有回答或 `archive-format-brief.md`。',
        '- **文件交接限定到指定项目**：新生成的文件仅写入当前明确选中的项目工作区，避免混入其他研究主题。',
        '- **旧版本可读**：既有的纯文本与结构化会话内容均按兼容方式读取，无需手工迁移。',
      ].join('\n'),
    },
  ],
};

export function getPublicResearchSample(zh: boolean): PublicResearchSample {
  return zh ? CHINESE_SAMPLE : ENGLISH_SAMPLE;
}
