import { PrototypeHistoryDialog } from '../PrototypeHistoryDialog';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  FREE_PRD_PREFIX, PRD_GIT_API, groupPrdGitChanges, groupPrdGitTopics, prdGitChangeLabels, prdGitChangePreview, prdGitChangeTitle, prdGitPageTitles, prdGitReleaseInfo,
  type PrdFragment, type PrdGitChange, type PrdGitDraft, type PrdGitHistory, type PrdGitPage, type PrdGitRelease,
} from '../../../common/prdGit';
import { documentContentUrl } from '../../../common/pagePrd';
import { withProjectScope } from '../../services/projectScope';
import { copyToClipboard } from '../../utils/clipboard';
import { buildSpecTemplatePreviewUrl } from '../../utils/markdownPreview';

export type PrdGitMode = { kind: 'history' } | { kind: 'export'; includeSource: boolean };
type PublishMode = 'direct' | 'summary';

function urlFor(projectId: string, path: string, action: string, extra?: Record<string, string>) {
  return withProjectScope(PRD_GIT_API + '?' + new URLSearchParams({ path, action, ...extra }), { projectId });
}

class PrdGitRequestError extends Error {
  constructor(message: string, readonly status: number, readonly bases?: PrdGitDraft['bases']) { super(message); }
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new PrdGitRequestError(data.error || '版本请求失败', response.status, data.bases);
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

function ChangeList({ groups, descriptions, topics, prototypeChanges = [], pageTitle, pageActions, beforeLabel = '变更前原文', afterLabel = '变更后原文' }: {
  groups: Map<string, PrdGitChange[]>;
  descriptions: Record<string, string>;
  topics?: ReturnType<typeof groupPrdGitTopics>;
  prototypeChanges?: PrdGitRelease['prototypeChanges'];
  pageTitle: (pageId: string) => string;
  pageActions?: (pageId: string) => ReactNode;
  beforeLabel?: string;
  afterLabel?: string;
}) {
  const prototypes = new Map(prototypeChanges.map((item) => [item.pageId, item]));
  const ids = new Set([...prototypes.keys(), ...groups.keys()]);
  const original = (change: PrdGitChange) => <>
    <p className="mt-2 break-all text-xs text-slate-600">{change.location}</p>
    {change.before && <Fragment caption={beforeLabel} value={change.before} />}
    {change.after && <Fragment caption={afterLabel} value={change.after} />}
  </>;
  return <div className="space-y-2">{[...ids].map((pageId) => {
    const prototype = prototypes.get(pageId);
    const items = groups.get(pageId) ?? [];
    const pageTopics = topics?.get(pageId);
    return <section key={pageId} className="rounded-md border p-3">
    <h4 className="font-medium">{pageId.startsWith(FREE_PRD_PREFIX) && '自由需求 · '}{prototype?.title || pageTitle(pageId)}</h4>
    {pageActions?.(pageId)}
    {prototype && <div className="mt-2 text-sm"><strong>原型</strong>
      <p>{{ add: '新增页面', edit: '修改页面', rename: '页面改名', remove: '移除页面' }[prototype.kind]}{prototype.description && ' · ' + prototype.description}</p>
    </div>}
    {items.length > 0 && !pageId.startsWith(FREE_PRD_PREFIX) && <strong className="mt-2 block text-sm">页面需求</strong>}
    {pageTopics ? pageTopics.map(({ description, changes, kind }) => <article key={changes[0].id}
      className={'my-2 rounded border-b-2 px-3 py-2 text-slate-900 ' + (kind ? changeStyle[kind] : 'bg-slate-50 border-slate-400')}>
      <p className="break-words text-sm font-medium">{description}</p>
      <details className="mt-1 text-sm">
        <summary className="cursor-pointer rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">展开原文与定位</summary>
        <div className="divide-y divide-slate-200">{changes.map((change) => <div key={change.id} className="py-1">{original(change)}</div>)}</div>
      </details>
    </article>) : items.map((change) => <div key={change.id} className={'my-2 rounded border-b-2 px-3 py-2 text-slate-900 ' + changeStyle[change.kind]}>
      <div className="flex flex-wrap items-center gap-2 font-medium">
        <span className="break-all">{prdGitChangeTitle(change)}</span><span className="rounded-full border border-current px-1.5 text-xs">{prdGitChangeLabels[change.kind]}</span>
      </div>
      {descriptions[change.id] && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{descriptions[change.id]}</p>}
      <div className={change.before && change.after ? 'my-2 grid gap-2 sm:grid-cols-2' : 'my-2'}>
        {([[beforeLabel, change.before, change.after], [afterLabel, change.after, change.before]] as const)
          .map(([label, value, other]) => value && <div key={label} className="min-w-0 rounded bg-white/70 px-2 py-1.5 text-sm break-words">
            <div className="text-xs text-slate-600">{label}</div>{prdGitChangePreview(value, other)}
          </div>)}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">展开原文与定位</summary>
        {original(change)}
      </details>
    </div>)}
  </section>;
  })}</div>;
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
  const [base, setBase] = useState('');
  const [manage, setManage] = useState(false);
  const [confirmAdvance, setConfirmAdvance] = useState(false);
  const [bases, setBases] = useState<PrdGitDraft['bases']>();
  const [draft, setDraft] = useState<PrdGitDraft>();
  const [directDraft, setDirectDraft] = useState<PrdGitDraft>();
  const [summaryDialogOpen, setSummaryDialogOpen] = useState(false);
  const [summary, setSummary] = useState('');
  const [recordId, setRecordId] = useState('');
  const [busy, setBusy] = useState(true);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [secondaryBusy, setSecondaryBusy] = useState(false);
  const [secondaryStale, setSecondaryStale] = useState(false);
  const [secondaryError, setSecondaryError] = useState('');
  const [secondaryStatus, setSecondaryStatus] = useState('');
  const [download, setDownload] = useState('');
  const recordButtonRef = useRef<HTMLButtonElement>(null);
  const downloadStatusRef = useRef<HTMLParagraphElement>(null);
  const exporting = mode.kind === 'export';
  const includeSource = mode.kind === 'export' && mode.includeSource;
  const pageTitles = prdGitPageTitles(pages);
  const releases = history?.releases ?? [];
  const versionNumbers = new Map(releases.map(({ id }, index) => [id, index + 1]));
  const needsSummary = Boolean(draft?.needsSummary);

  function pageActions(pageId: string) {
    const present = pageTitles.has(pageId);
    const records = history?.currentPrds;
    const record = Object.prototype.hasOwnProperty.call(records ?? {}, pageId) ? records?.[pageId] : undefined;
    const href = present ? pageHref(pageId) : '';
    if (pageId.startsWith(FREE_PRD_PREFIX)) {
      return record && !record.missing ? <a className="text-primary underline" target="_blank" rel="noopener noreferrer"
        href={buildSpecTemplatePreviewUrl(documentContentUrl(projectId, record.path))}>查看当前自由 PRD</a> : null;
    }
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

  function endpoint(action: string, id = '', selectedMode?: PublishMode, start = base) {
    return urlFor(projectId, targetPath, action, {
      ...(start && selectedMode !== 'direct' && action !== 'download' ? { base: start } : {}),
      id, includeSource: includeSource ? '1' : '0',
      ...(selectedMode ? { mode: selectedMode } : {}),
    });
  }

  async function preparePrimary() {
    if (exporting) {
      setDirectDraft(undefined);
      setDirectDraft(await request<PrdGitDraft>(endpoint('prepare', '', 'direct'), { method: 'POST' }));
    } else {
      setHistory(await request<PrdGitHistory>(endpoint('history')));
    }
    setStale(false);
  }

  async function prepareSummary(start = base) {
    setConfirmAdvance(false);
    setBase(start);
    setDraft(undefined);
    setSummary('');
    setRecordId('');
    const next = await request<PrdGitDraft>(endpoint('prepare', '', 'summary', start), { method: 'POST' });
    setBases(next.bases);
    setDraft(next);
    setSecondaryStale(false);
  }

  async function runPrimary(operation: () => Promise<void>) {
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

  async function runSecondary(operation: () => Promise<void>) {
    setSecondaryBusy(true);
    setSecondaryError('');
    setSecondaryStatus('');
    try {
      await operation();
    } catch (failure) {
      if (failure instanceof PrdGitRequestError && failure.status === 409 && failure.message.includes('重新读取')) setSecondaryStale(true);
      if (failure instanceof PrdGitRequestError && failure.bases) setBases(failure.bases);
      setSecondaryError(failure instanceof Error ? failure.message : '版本操作失败');
    } finally {
      setSecondaryBusy(false);
    }
  }

  useEffect(() => { void runPrimary(preparePrimary); }, []);

  async function advance() {
    if (!draft?.canAdvance) return;
    await request(endpoint('advance', draft.id, 'summary'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: draft.id, confirm: true }),
    });
    setBase('');
    setBases(undefined);
    setSummaryDialogOpen(false);
    setStatus('已更新比较起点，未新增正式版本。');
  }

  function openSummaryDialog() {
    setSummaryDialogOpen(true);
    setSecondaryStale(false);
    void runSecondary(prepareSummary);
  }

  function closeSummaryDialog() {
    if (secondaryBusy) return;
    setSummaryDialogOpen(false);
    setDraft(undefined);
  }

  async function publish(selectedMode: PublishMode) {
    const isDirect = selectedMode === 'direct';
    const activeDraft = isDirect ? directDraft : draft;
    if (!activeDraft) return;
    const result = await request<{ id: string }>(endpoint('publish', activeDraft.id, selectedMode), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(isDirect ? { id: activeDraft.id } : { id: activeDraft.id, summary: summary.trim(), recordId: recordId.trim() }),
    });
    const link = endpoint('download', result.id);
    setDownload(link);
    const successMsg = isDirect ? '已生成交付包，正在下载' : '已登记版本，正在下载交付包';
    if (!isDirect) {
      setSummaryDialogOpen(false);
    }
    setStatus(successMsg);
    window.location.assign(link);
  }


  return <>
    <Dialog open onOpenChange={(open) => { if (!open && !busy && !summaryDialogOpen) onClose(); }}>
      <DialogContent className={`flex max-h-[90dvh] w-[94vw] flex-col overflow-hidden ${exporting ? 'max-w-lg' : 'max-w-[780px]'}`}>
        <DialogHeader className="pr-8">
          <DialogTitle>{exporting ? (includeSource ? '导出 HTML（含源码）' : '导出 HTML') : '版本记录'}</DialogTitle>
          <DialogDescription>
            {exporting ? '直接导出沿用已有版本记录。添加版本记录可登记本次变更。' : '查阅已发布的原型和需求差异。'}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 space-y-4 overflow-y-auto px-1">
          {busy && <p role="status" className="text-sm">{directDraft ? '正在导出…' : '正在读取版本…'}</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {status && <p ref={downloadStatusRef} tabIndex={-1} role="status" className="text-sm font-medium">{status}</p>}

          {exporting && directDraft && !download && (
            <dl className="rounded-md border p-3 text-sm">
              <dt className="font-medium">本次 Git 提交</dt>
              <dd className="mt-1 break-all font-mono text-xs text-muted-foreground">{directDraft.commitHash}</dd>
            </dl>
          )}

          {!exporting && history && (
            <section className="space-y-2 pb-2">
              <h3 className="font-medium">已发布版本</h3>
              {!history.releases.length && <p className="text-sm text-muted-foreground">暂无发布版本</p>}
              {[...releases].reverse().map((release, index) => {
                const number = releases.length - index;
                const info = prdGitReleaseInfo(release, number, pageTitles);
                const previous = release.previousId ? versionNumbers.get(release.previousId) : undefined;
                const matchingPrevious = previous && (!release.comparisonCommitHash || releases[previous - 1].commitHash === release.comparisonCommitHash);
                return <details key={release.id} className="rounded-md border p-3">
                  <summary className="cursor-pointer rounded text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
                    <strong>{[info.heading, release.versionName].filter(Boolean).join(' · ')}</strong>
                    <span className="mt-1 block whitespace-pre-wrap break-words">{release.summary}</span>
                    <span className="mt-1 block break-words text-xs text-muted-foreground">{[release.commitHash || '旧版，未绑定 Git 提交', info.pages, info.stats, info.timestamp].filter(Boolean).join(' · ')}</span>
                  </summary>
                  {Boolean(release.files?.length) && <details className="mt-2 text-sm"><summary>变更文件</summary>
                    <ul>{release.files?.map((file) => <li key={file} className="break-all">{file}</li>)}</ul>
                  </details>}
                  <div className="mt-3"><ChangeList groups={info.groups} descriptions={release.descriptions} topics={groupPrdGitTopics(release)} prototypeChanges={release.prototypeChanges} pageTitle={info.title}
                    pageActions={pageActions} beforeLabel={matchingPrevious ? '第 ' + previous + ' 版原文' : undefined} afterLabel={'第 ' + number + ' 版原文'} /></div>
                </details>;
              })}
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">发布记录文件</summary>
                <div className="mt-1 break-all">{history.filePath}</div>
              </details>
            </section>
          )}
        </div>

        <DialogFooter className="flex-wrap gap-2 sm:space-x-0">
          {!download && (stale || (!directDraft && error)) && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => void runPrimary(preparePrimary)}>
              重新读取差异
            </Button>
          )}
          {exporting && directDraft && !download && (
            <>
              <Button
                ref={recordButtonRef}
                type="button"
                variant="outline"
                disabled={busy || stale}
                onClick={openSummaryDialog}
              >
                添加版本记录
              </Button>
              <Button
                type="button"
                disabled={busy || stale}
                onClick={() => void runPrimary(() => publish('direct'))}
              >
                直接导出
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog
      open={summaryDialogOpen}
      onOpenChange={(open) => {
        if (!open) closeSummaryDialog();
      }}
    >
      <DialogContent
        className="flex max-h-[90dvh] w-[min(94vw,780px)] max-w-none flex-col overflow-hidden"
        onPointerDownOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          (downloadStatusRef.current ?? recordButtonRef.current)?.focus();
        }}
      >
        <DialogHeader className="pr-8">
          <DialogTitle>添加版本记录</DialogTitle>
          <DialogDescription>
            核对摘要后，登记本次版本并下载交付包。
          </DialogDescription>
        </DialogHeader>

        {secondaryError && <p role="alert" className="text-sm text-destructive">{secondaryError}</p>}
        {secondaryStatus && <p role="status" className="text-sm font-medium">{secondaryStatus}</p>}

        <div className="min-h-0 space-y-4 overflow-y-auto px-1">
          {secondaryBusy && <p role="status" className="text-sm">{draft ? '正在处理…' : '正在读取本次变更…'}</p>}
          {!download && (draft?.commits || secondaryError || bases) && <section className="space-y-3 rounded-lg border bg-muted/30 p-4 text-sm">
            <div className="flex items-center justify-between">
              <strong>本次更新范围</strong>
              <Button type="button" variant="link" size="sm" disabled={secondaryBusy} onClick={() => setManage(true)}>版本管理</Button>
            </div>
            {bases && <label className="flex items-center gap-3">首次发布比较起点
              <select className="min-w-0 flex-1 rounded border bg-background p-2" value={base} disabled={secondaryBusy}
                onChange={event => { const start = event.target.value; void runSecondary(() => prepareSummary(start)); }}>
                <option value="">从空白版本开始</option>
                {bases.map(row => <option key={row.hash} value={row.hash}>{row.hash.slice(0, 8)} · {row.message}</option>)}
              </select>
            </label>}
            {draft?.commits && <details>
              <summary className="cursor-pointer">共 {draft.commits.length} 次提交 · 计入 {draft.commits.filter(row => row.record).length} 次 · 忽略 {draft.commits.filter(row => !row.record).length} 次</summary>
              <div className="mt-2 max-h-48 overflow-auto">{[...draft.commits].reverse().map(row =>
                <div key={row.hash} className="flex gap-3 py-1"><span className="shrink-0">{row.record ? '计入' : '忽略'}</span><code>{row.hash.slice(0, 8)}</code>{row.message}</div>)}</div>
            </details>}
            {draft?.canAdvance && <div>
              <p>本次没有需要登记的更新内容。可直接导出，或仅更新比较起点，避免这些修改再次参与后续比较。</p>
              {confirmAdvance && <p className="my-2 text-amber-700">确认将 {draft.commitHash.slice(0, 8)} 设为比较起点？此前修改将不再参与比较，不会新增正式版本。</p>}
              <Button type="button" className="mt-2" variant="outline" disabled={secondaryBusy || secondaryStale}
                onClick={() => confirmAdvance ? void runSecondary(advance) : setConfirmAdvance(true)}>
                {confirmAdvance ? '确认更新比较起点' : '仅更新比较起点'}
              </Button>
            </div>}
          </section>}
          {draft && !download && (
            <section className="space-y-4">
              <p className="text-sm font-medium">
                {draft.noChanges ? '当前原型没有可发布的变更' : !needsSummary ? '本提交已有正式发布记录' : draft.first ? '首次登记版本' : '登记本次变更'}
              </p>
              {!needsSummary && <p className="text-sm text-muted-foreground">返回一级弹窗即可直接导出。</p>}

              {needsSummary && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">将提示词交给能访问此项目的本地智能体，再粘贴它返回的 ID 和摘要。</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={secondaryBusy || secondaryStale || !draft.prompt}
                      onClick={() => void runSecondary(async () => {
                        await copyToClipboard(draft.prompt);
                        setSecondaryStatus('已复制提示词');
                      })}
                    >
                      复制摘要提示词
                    </Button>
                  </div>
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="prd-git-record-id">记录文件 ID</Label>
                      <Input
                        id="prd-git-record-id"
                        value={recordId}
                        disabled={secondaryBusy || secondaryStale}
                        onChange={(e) => setRecordId(e.target.value)}
                        placeholder="粘贴本地智能体返回的文件 ID"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex justify-between items-baseline">
                        <Label htmlFor="prd-git-summary">发布摘要</Label>
                        <span className="text-xs text-muted-foreground">{summary.length} / 4000</span>
                      </div>
                      <Textarea
                        id="prd-git-summary"
                        maxLength={4000}
                        rows={3}
                        value={summary}
                        disabled={secondaryBusy || secondaryStale}
                        onChange={(e) => setSummary(e.target.value)}
                        placeholder="粘贴本地智能体返回的一两句发布摘要（也可手动编辑）"
                      />
                    </div>
                  </div>
                </div>
              )}

              <details className="rounded-md border p-3 text-sm">
                <summary className="cursor-pointer font-medium text-foreground select-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
                  查看本次变更
                </summary>
                <div className="mt-3 space-y-3 pt-2 border-t">
                  <dl className="space-y-1 break-all text-xs text-muted-foreground">
                    <div><dt className="inline font-medium">本次 Git 提交：</dt><dd className="inline font-mono">{draft.commitHash}</dd></div>
                    <div><dt className="inline font-medium">差异比较基线：</dt><dd className="inline">{draft.initialBaseline === 'empty' ? '空状态'
                      : draft.comparisonCommitHash && draft.comparisonCommitHash !== draft.previousCommitHash && (draft.first || draft.previousCommitHash)
                        ? '实际比较起点 · ' + draft.comparisonCommitHash
                      : draft.previousCommitHash ? '上次正式发布 · ' + draft.previousCommitHash
                      : draft.comparisonCommitHash ? '旧版 PRD 快照，原型首次入库 · ' + draft.comparisonCommitHash
                        : '暂不可用'}</dd></div>
                  </dl>

                  {draft.recordPath && (
                    <p className="break-all text-xs text-muted-foreground">摘要草稿路径 <code>{draft.recordPath}</code></p>
                  )}

                  {draft.files.length > 0 && (
                    <div className="text-xs">
                      <span className="font-medium text-muted-foreground">变更文件（{draft.files.length}）：</span>
                      <ul className="mt-1 max-h-36 overflow-y-auto rounded bg-muted/40 p-2 space-y-0.5 font-mono">
                        {draft.files.map((file) => <li key={file} className="break-all">{file}</li>)}
                      </ul>
                    </div>
                  )}

                  <ChangeList
                    groups={groupPrdGitChanges(draft.changes)}
                    descriptions={{}}
                    prototypeChanges={draft.prototypeChanges}
                    pageTitle={(pageId) => draft.documentTitles?.[pageId] || pageTitles.get(pageId) || pageId}
                  />
                </div>
              </details>
            </section>
          )}
        </div>

        <DialogFooter className="flex-wrap gap-2 sm:space-x-0">
          {secondaryStale && (
            <p className="w-full text-xs text-amber-600 dark:text-amber-500 mb-1">
              当前差异已失效，重读将清空已输入的 ID 与摘要并作废旧提示词。
            </p>
          )}
          {(secondaryStale || (!draft && secondaryError)) && (
            <Button
              type="button"
              variant="outline"
              disabled={secondaryBusy}
              onClick={() => void runSecondary(prepareSummary)}
            >
              重新读取差异
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            disabled={secondaryBusy}
            onClick={closeSummaryDialog}
          >
            返回直接导出
          </Button>
          {needsSummary && (
            <Button
              type="button"
              disabled={secondaryBusy || secondaryStale || !recordId.trim() || !summary.trim()}
              onClick={() => void runSecondary(() => publish('summary'))}
            >
              登记版本并导出
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {manage && <PrototypeHistoryDialog projectId={projectId} prototypeId={draft?.prototypeId ?? directDraft?.prototypeId ?? targetPath.split('/').pop()!}
      open onClose={() => { setManage(false); void runSecondary(prepareSummary); }} />}
  </>;
}
