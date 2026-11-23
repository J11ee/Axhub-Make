import type { PagePrdRecord, PagePrdRecords } from './pagePrdRecords';

export const PRD_GIT_DIR = '.prd-git';
export const PRD_GIT_API = '/api/prototype-prd-git';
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
  before?: PrdFragment;
  after?: PrdFragment;
}

export interface PrdGitSummary {
  summary: string;
  descriptions: Record<string, string>;
}

export interface PrdGitRelease extends PrdGitSummary {
  id: string;
  previousId: string | null;
  publishedAt: string;
  first: boolean;
  changes: PrdGitChange[];
  pageTitles?: Record<string, string>;
}

export interface PrdGitLedger {
  schemaVersion: 1;
  prototypeId: string;
  baseline: PagePrdRecords;
  releases: PrdGitRelease[];
}

export interface PrdGitHistory {
  filePath: string;
  releases: PrdGitRelease[];
  currentPrds?: Record<string, Pick<PagePrdRecord, 'path' | 'missing'>>;
}

export interface PrdGitDraft extends PrdGitHistory {
  id: string;
  first: boolean;
  changes: PrdGitChange[];
  prompt: string;
  agentSummary?: PrdGitSummary;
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

export function prdGitReleaseInfo(release: PrdGitRelease, number: number, currentTitles: ReadonlyMap<string, string>) {
  const groups = groupPrdGitChanges(release.changes);
  const title = (pageId: string) => (Object.prototype.hasOwnProperty.call(release.pageTitles ?? {}, pageId) && release.pageTitles?.[pageId])
    || currentTitles.get(pageId) || pageId;
  const counts = { add: 0, modify: 0, remove: 0 };
  for (const { kind } of release.changes) counts[kind]++;
  const stats = (Object.keys(counts) as Array<keyof typeof counts>).filter((kind) => counts[kind] > 0)
    .map((kind) => prdGitChangeLabels[kind] + ' ' + counts[kind] + ' 项');
  return {
    groups, title,
    heading: '第 ' + number + ' 版' + (release.first ? ' · 首次发布基线' : ' · ' + groups.size + ' 个页面'),
    stats: stats.join(' · '),
    pages: [...groups.keys()].map(title).join('、'),
    timestamp: new Date(release.publishedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }),
  };
}

export function prdGitChangeTitle(change: PrdGitChange) {
  const row = change.after ?? change.before;
  // Only use a named field column. In arbitrary tables the first cell may be a value.
  const fieldColumn = row?.headers?.findIndex((header) => /^(字段(?:名|名称)?|项目|参数(?:名|名称)?)$/u.test(header.trim())) ?? -1;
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
