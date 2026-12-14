import type { PagePrdRecord, PagePrdRecords } from './pagePrdRecords';

export const PRD_GIT_DIR = '.prd-git';
export const PRD_GIT_API = '/api/prototype-prd-git';
export const FREE_PRD_PREFIX = 'document:';
export const prdGitChangeLabels = { add: '新增', modify: '修改', remove: '移除' } as const;

export interface PrdGitPage {
  id: string;
  title: string;
  group?: string;
}

export interface PrdFragment {
  text: string;
  cells?: string[];
  headers?: string[];
}

export interface PrdGitChange {
  id: string;
  pageId: string;
  kind: keyof typeof prdGitChangeLabels;
  location: string;
  anchor?: { previous?: string; next?: string; empty?: boolean };
  before?: PrdFragment;
  after?: PrdFragment;
}

export interface PrdGitSummary {
  summary: string;
  descriptions: Record<string, string>;
}

export interface PrdGitTopic {
  description: string;
  changeIds: string[];
}

export interface RecordingCommit {
  hash: string;
  message: string;
  record: boolean;
}

export interface PrdGitRelease extends PrdGitSummary {
  /** Management history only. Never copied into archive releases. */
  commits?: RecordingCommit[];
  id: string;
  previousId: string | null;
  historySummary?: string;
  versionName?: string;
  prototypeName?: string;
  prototypeChanges?: Array<{
    pageId: string;
    title: string;
    kind: 'add' | 'edit' | 'remove' | 'rename';
    description: string;
  }>;
  publishedAt: string;
  first: boolean;
  changes: PrdGitChange[];
  prdTopics?: PrdGitTopic[];
  pageTitles?: Record<string, string>;
  commitHash?: string;
  comparisonCommitHash?: string;
  files?: string[];
}

export interface PrdGitOfflineMark {
  id?: string;
  kind: Exclude<PrdGitChange['kind'], 'remove'>;
  selector: string;
  contents: string[];
  occurrence: number;
  count: number;
}

export interface PrdGitOfflineRemoval {
  id: string;
  text: string;
  anchor: { block: Omit<PrdGitOfflineMark, 'id' | 'kind'>; after: boolean } | { empty: true };
}

export interface PrdGitOfflineVersion {
  removals?: Record<string, PrdGitOfflineRemoval[]>;
  number: number;
  pages: Record<string, PrdGitOfflineMark[]>;
}

export interface PrdGitLedger {
  schemaVersion: 1;
  prototypeId: string;
  baseline: PagePrdRecords;
  scopes?: Record<string, RecordingCommit[]>;
  silentBase?: string;
  silentHistory?: Array<{ hash: string; at: string }>;
  releases: PrdGitRelease[];
  /** Last successful HTML export, including direct exports. */
  lastPublishedCommitHash?: string;
}

export interface PrdGitHistory {
  filePath: string;
  releases: PrdGitRelease[];
  currentPrds?: Record<string, Pick<PagePrdRecord, 'path' | 'missing'>>;
  documentTitles?: Record<string, string>;
}

export interface PrdGitDraft extends PrdGitHistory {
  id: string;
  first: boolean;
  commitHash: string;
  previousCommitHash?: string;
  comparisonCommitHash?: string;
  initialBaseline?: 'empty';
  commits?: RecordingCommit[];
  bases?: RecordingCommit[];
  canAdvance?: boolean;
  prototypeId?: string;
  files: string[];
  prototypeChanges?: PrdGitRelease['prototypeChanges'];
  recordId?: string;
  recordPath?: string;
  noChanges?: boolean;
  needsSummary: boolean;
  changes: PrdGitChange[];
  prompt: string;
  agentError?: string;
}

export function prdGitPageTitles(pages: readonly PrdGitPage[] = []) {
  const counts = new Map<string, number>();
  const groupedCounts = new Map<string, number>();
  for (const { title } of pages) counts.set(title, (counts.get(title) ?? 0) + 1);
  for (const { title, group } of pages) {
    if (!group || counts.get(title) === 1) continue;
    const key = title + ' · ' + group;
    groupedCounts.set(key, (groupedCounts.get(key) ?? 0) + 1);
  }
  return new Map(pages.map(({ id, title, group }) => {
    const grouped = group ? title + ' · ' + group : '';
    const display = counts.get(title) === 1 ? title : groupedCounts.get(grouped) === 1 ? grouped : title + ' · ' + id;
    return [id, display];
  }));
}

export function groupPrdGitChanges(changes: PrdGitChange[]) {
  const groups = new Map<string, PrdGitChange[]>();
  for (const change of changes) {
    const group = groups.get(change.pageId);
    if (group) group.push(change);
    else groups.set(change.pageId, [change]);
  }
  return groups;
}

export function groupPrdGitTopics(release: PrdGitRelease) {
  const groups = new Map<string, Array<{ description: string; changes: PrdGitChange[]; kind?: PrdGitChange['kind'] }>>();
  if (!release.prdTopics?.length) return groups;
  const byId = new Map(release.changes.map((change) => [change.id, change]));
  for (const { description, changeIds } of release.prdTopics) {
    const changes = changeIds.map((id) => byId.get(id)!);
    const { pageId, kind } = changes[0];
    const topics = groups.get(pageId) ?? [];
    topics.push({ description, changes, kind: changes.every((change) => change.kind === kind) ? kind : undefined });
    groups.set(pageId, topics);
  }
  return groups;
}

export function prdGitReleaseInfo(release: PrdGitRelease, number: number, currentTitles: ReadonlyMap<string, string>) {
  const groups = groupPrdGitChanges(release.changes);
  const title = (pageId: string) => (Object.prototype.hasOwnProperty.call(release.pageTitles ?? {}, pageId) && release.pageTitles?.[pageId])
    || currentTitles.get(pageId) || pageId;
  const counts = { add: 0, modify: 0, remove: 0 };
  const pageNames = new Map((release.prototypeChanges ?? []).map((change) => [change.pageId, change.title]));
  for (const id of groups.keys()) if (!pageNames.has(id)) pageNames.set(id, title(id));
  for (const { kind } of release.changes) counts[kind]++;
  const stats = release.prdTopics?.length ? ['需求变更 ' + release.prdTopics.length + ' 项']
    : (Object.keys(counts) as Array<keyof typeof counts>).filter((kind) => counts[kind] > 0)
      .map((kind) => prdGitChangeLabels[kind] + ' ' + counts[kind] + ' 项');
  return {
    groups, title,
    heading: '第 ' + number + ' 版' + (release.first ? ' · 发布基线' : ''),
    stats: [release.prototypeChanges?.length ? '原型 ' + release.prototypeChanges.length + ' 项' : '', ...stats].filter(Boolean).join(' · '),
    pages: [...pageNames.values()].join('、'),
    timestamp: new Date(release.publishedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }),
  };
}

export function prdGitFieldColumn(headers?: string[]) {
  return headers?.findIndex((header) => /^(字段(?:名|名称)?|项目|参数(?:名|名称)?|field(?: name)?|parameter(?: name)?)$/iu.test(header.trim())) ?? -1;
}

export function prdGitChangeTitle(change: PrdGitChange) {
  const row = change.after ?? change.before;
  // Only use a named field column. In arbitrary tables the first cell may be a value.
  const fieldColumn = prdGitFieldColumn(row?.headers);
  const field = fieldColumn >= 0 && /(?:^| \/ )表格行 \d+$/u.test(change.location) ? row?.cells?.[fieldColumn]?.trim() : '';
  if (field) return '「' + field + '」';
  const section = change.location.split(' / ').filter((part) => !/^(表格行|表格|表头|段落|标题|列表项|正文|链接定义) \d+$/u.test(part)).at(-1);
  return section || '页面 PRD';
}

export function prdGitChangePreview(fragment: PrdFragment, other?: PrdFragment) {
  const parts = fragment.cells?.flatMap((cell, index) => {
    if (other?.cells && cell === other.cells[index] && fragment.headers?.[index] === other.headers?.[index]) return [];
    const label = fragment.headers?.[index];
    return [label ? label + '：' + (cell || '空白') : cell];
  });
  const text = (parts?.join(' · ') || fragment.text).replace(/\s+/gu, ' ').trim();
  return text.length > 180 ? text.slice(0, 180) + '…' : text || '空白 PRD';
}
