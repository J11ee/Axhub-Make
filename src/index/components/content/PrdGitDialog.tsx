import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  PRD_GIT_API, groupPrdGitChanges, prdGitChangeLabels, prdGitChangePreview, prdGitChangeTitle, prdGitPageTitles, prdGitReleaseInfo,
  type PrdFragment, type PrdGitChange, type PrdGitDraft, type PrdGitHistory, type PrdGitPage,
} from '../../../common/prdGit';
import { documentContentUrl } from '../../../common/pagePrd';
import { withProjectScope } from '../../services/projectScope';
import { copyToClipboard } from '../../utils/clipboard';
import { buildSpecTemplatePreviewUrl } from '../../utils/markdownPreview';

export type PrdGitMode = { kind: 'history' } | { kind: 'export'; includeSource: boolean };

function urlFor(projectId: string, path: string, action: string, extra?: Record<string, string>) {
  return withProjectScope(PRD_GIT_API + '?' + new URLSearchParams({ path, action, ...extra }), { projectId });
}

class PrdGitRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new PrdGitRequestError(data.error || '版本请求失败', response.status);
  return data as T;
}

export async function getPrdGitAvailable(projectId: string, path: string) {
  if (!projectId || !path) return false;
  try {
    return (await request<{ enabled: boolean }>(urlFor(projectId, path, 'availability'))).enabled;
  } catch {
    return false;
  }
}

function Fragment({ caption, value }: { caption: string; value: PrdFragment }) {
  return <div className="mt-2">
    <div className="text-xs text-muted-foreground">{caption}</div>
    {value.cells ? <div className="overflow-x-auto"><table className="w-full border-collapse text-left text-xs">
      <thead><tr>{value.headers?.map((cell, index) => <th key={index} scope="col" className="border p-1.5">{cell}</th>)}</tr></thead>
      <tbody><tr>{value.cells.map((cell, index) => <td key={index} className="border p-1.5">{cell}</td>)}</tr></tbody>
    </table></div> : <div className="whitespace-pre-wrap break-words text-sm">{value.text || '空白 PRD'}</div>}
  </div>;
}

const changeStyle = { add: 'bg-green-50 border-green-600', modify: 'bg-amber-50 border-amber-600', remove: 'bg-red-50 border-red-600' };

function ChangeList({ groups, descriptions, onEdit, pageTitle, pageActions, beforeLabel = '变更前原文', afterLabel = '变更后原文' }: {
  groups: Map<string, PrdGitChange[]>;
  descriptions: Record<string, string>;
  onEdit?: (id: string, value: string) => void;
  pageTitle: (pageId: string) => string;
  pageActions?: (pageId: string) => ReactNode;
  beforeLabel?: string;
  afterLabel?: string;
}) {
  return <div className="space-y-2">{[...groups].map(([pageId, items]) => <section key={pageId} className="rounded-md border p-3">
    <h4 className="font-medium">{pageTitle(pageId)} · {items.length} 项</h4>
    {pageActions?.(pageId)}
    {items.map((change) => <div key={change.id} className={'my-2 rounded border-b-2 px-3 py-2 text-slate-900 ' + changeStyle[change.kind]}>
      <div className="flex flex-wrap items-center gap-2 font-medium">
        <span className="break-all">{prdGitChangeTitle(change)}</span><span className="rounded-full border border-current px-1.5 text-xs">{prdGitChangeLabels[change.kind]}</span>
      </div>
      {!onEdit && descriptions[change.id] && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{descriptions[change.id]}</p>}
      <div className={change.before && change.after ? 'my-2 grid gap-2 sm:grid-cols-2' : 'my-2'}>
        {([[beforeLabel, change.before, change.after], [afterLabel, change.after, change.before]] as const)
          .map(([label, value, other]) => value && <div key={label} className="min-w-0 rounded bg-white/70 px-2 py-1.5 text-sm break-words">
            <div className="text-xs text-slate-600">{label}</div>{prdGitChangePreview(value, other)}
          </div>)}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">展开原文与定位</summary>
        <p className="mt-2 break-all text-xs text-slate-600">{change.location}</p>
        {change.before && <Fragment caption={beforeLabel} value={change.before} />}
        {change.after && <Fragment caption={afterLabel} value={change.after} />}
      </details>
      {onEdit ? <label className="mt-2 block text-xs">变更简述
        <textarea className="mt-1 w-full rounded border bg-background p-2 text-foreground" rows={2} maxLength={2000}
          value={descriptions[change.id] ?? ''} onChange={(event) => onEdit(change.id, event.target.value)} />
      </label> : null}
    </div>)}
  </section>)}</div>;
}

export default function PrdGitDialog({ projectId, targetPath, mode, onClose, pages, pageHref }: {
  projectId: string;
  targetPath: string;
  mode: PrdGitMode;
  onClose: () => void;
  pages?: ReadonlyArray<PrdGitPage>;
  pageHref: (pageId: string) => string;
}) {
  const [history, setHistory] = useState<PrdGitHistory>();
  const [draft, setDraft] = useState<PrdGitDraft>();
  const [summary, setSummary] = useState('');
  const [descriptions, setDescriptions] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(true);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [download, setDownload] = useState('');
  const exporting = mode.kind === 'export';
  const includeSource = mode.kind === 'export' && mode.includeSource;
  const pageTitles = prdGitPageTitles(pages);
  const releases = history?.releases ?? [];
  const versionNumbers = new Map(releases.map(({ id }, index) => [id, index + 1]));
  const needsSummary = Boolean(draft?.first || draft?.changes.length);

  function pageActions(pageId: string) {
    const present = pageTitles.has(pageId);
    const records = history?.currentPrds;
    const record = Object.prototype.hasOwnProperty.call(records ?? {}, pageId) ? records?.[pageId] : undefined;
    const href = present ? pageHref(pageId) : '';
    return <>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
        {href ? <a className="text-primary underline underline-offset-2" href={href} target="_blank" rel="noopener noreferrer">查看原型页面</a>
          : <span className="text-muted-foreground">{pages ? '当前原型中已无此页面' : '无法定位当前原型页面'}</span>}
        {present && record && !record.missing ?
          <a className="text-primary underline underline-offset-2" target="_blank" rel="noopener noreferrer"
            href={buildSpecTemplatePreviewUrl(documentContentUrl(projectId, record.path))}>查看当前 PRD</a>
          : <span className="text-muted-foreground">无可打开的当前 PRD</span>}
      </div>
      <details className="mt-2 text-xs text-muted-foreground">
        <summary className="cursor-pointer">页面定位信息</summary>
        <div className="mt-1 break-all">{pageId}{record && <div>{record.path}</div>}</div>
      </details>
    </>;
  }

  function endpoint(action: string, id = '') {
    return urlFor(projectId, targetPath, action, { id, includeSource: includeSource ? '1' : '0' });
  }

  function acceptDraft(data: PrdGitDraft) {
    setDraft(data);
    setHistory(data);
    setStale(false);
  }

  async function prepare() {
    if (exporting) {
      const data = await request<PrdGitDraft>(endpoint('prepare'), { method: 'POST' });
      acceptDraft(data);
      setSummary('');
      setDescriptions({});
    } else {
      setHistory(await request<PrdGitHistory>(endpoint('history')));
    }
  }

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await operation();
    } catch (failure) {
      if (failure instanceof PrdGitRequestError && failure.status === 409 && failure.message.includes('重新读取')) setStale(true);
      setError(failure instanceof Error ? failure.message : '版本操作失败');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void run(prepare); }, []);

  async function publish() {
    if (!draft) return;
    const result = await request<{ id: string; releases: PrdGitHistory['releases'] }>(endpoint('publish', draft.id), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: draft.id, summary, descriptions, pages: pages ?? undefined }),
    });
    const link = endpoint('download', result.id);
    setHistory({ filePath: draft.filePath, currentPrds: draft.currentPrds, releases: result.releases });
    setDownload(link);
    setStatus(needsSummary ? '已登记版本，正在下载交付包' : '已生成交付包，正在下载');
    window.location.assign(link);
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent className="flex max-h-[90dvh] w-[min(94vw,780px)] max-w-none flex-col overflow-hidden">
      <DialogHeader>
        <DialogTitle>{exporting ? (includeSource ? '导出 HTML（含源码）' : '导出 HTML') : '版本记录'}</DialogTitle>
        <DialogDescription>
          {exporting ? '查看已保存的 PRD 变更，确认后生成交付包。' : '查阅已发布的页面需求差异。'}
        </DialogDescription>
      </DialogHeader>
      <div className="min-h-0 space-y-4 overflow-y-auto px-1">
        {busy && <p role="status" className="text-sm">{draft ? '正在处理…' : '正在读取版本…'}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {status && <p role="status" className="text-sm">{status}</p>}
        {draft && !download && <section className="space-y-2">
          <h3 className="font-medium">{draft.first ? '首次发布基线' : draft.changes.length ? '待发布变更' : 'PRD 没有新变更'}</h3>
          {draft.agentError && <p className="text-sm text-destructive">{draft.agentError}</p>}
          {draft.agentSummary && <Button type="button" variant="outline" size="sm" disabled={busy || stale} onClick={() => {
            if (!draft.agentSummary) return;
            setSummary(draft.agentSummary.summary);
            setDescriptions(draft.agentSummary.descriptions);
            setStatus('已应用 Agent 草稿，可继续修改');
          }}>应用 Agent 草稿</Button>}
          {needsSummary && <label className="block text-sm">发布摘要
            <textarea className="mt-1 w-full rounded border bg-background p-2" maxLength={4000} rows={3}
              value={summary} disabled={busy || stale} onChange={(event) => setSummary(event.target.value)} />
          </label>}
          <ChangeList groups={groupPrdGitChanges(draft.changes)} descriptions={descriptions} pageTitle={(pageId) => pageTitles.get(pageId) || pageId} onEdit={
            busy || stale ? undefined : (id, value) => setDescriptions((previous) => ({ ...previous, [id]: value }))
          } />
        </section>}
        {history && <section className="space-y-2 pb-2">
          <h3 className="font-medium">已发布版本</h3>
          {!history.releases.length && <p className="text-sm text-muted-foreground">暂无发布版本</p>}
          {[...releases].reverse().map((release, index) => {
            const number = releases.length - index;
            const info = prdGitReleaseInfo(release, number, pageTitles);
            const previous = release.previousId ? versionNumbers.get(release.previousId) : undefined;
            return <details key={release.id} className="rounded-md border p-3">
              <summary className="cursor-pointer rounded text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
                <strong>{info.heading}</strong>
                <span className="mt-1 block whitespace-pre-wrap break-words">{release.summary}</span>
                <span className="mt-1 block break-words text-xs text-muted-foreground">{[info.pages, info.stats, info.timestamp].filter(Boolean).join(' · ')}</span>
              </summary>
              <div className="mt-3"><ChangeList groups={info.groups} descriptions={release.descriptions} pageTitle={info.title}
                pageActions={pageActions} beforeLabel={previous ? '第 ' + previous + ' 版原文' : undefined} afterLabel={'第 ' + number + ' 版原文'} /></div>
            </details>;
          })}
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">发布记录文件</summary>
            <div className="mt-1 break-all">{history.filePath}</div>
          </details>
        </section>}
      </div>
      <DialogFooter className="flex-wrap gap-2 sm:space-x-0">
        {draft?.prompt && !download && <Button type="button" variant="outline" disabled={busy || stale}
          onClick={() => void run(async () => { await copyToClipboard(draft.prompt); setStatus('已复制 Prompt，请交给本地 Agent 执行'); })}>提交变更</Button>}
        {!download && <Button type="button" variant="outline" disabled={busy} onClick={() => void run(async () => {
          if (!draft || stale) { await prepare(); return; }
          const refreshed = await request<PrdGitDraft>(endpoint('refresh', draft.id));
          acceptDraft(refreshed);
          if (refreshed.agentSummary) setStatus('已读取 Agent 草稿，可选择应用');
        })}>{stale ? '重新读取差异' : '刷新'}</Button>}
        {exporting && !download && <Button type="button" disabled={!draft || busy || stale || (needsSummary && !summary.trim())}
          onClick={() => void run(publish)}>确认发布</Button>}
        {download && <Button asChild><a href={download}>重新下载</a></Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
