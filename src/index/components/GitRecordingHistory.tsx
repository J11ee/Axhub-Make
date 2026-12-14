import { useEffect, useState, type ReactNode } from 'react';
import { Copy, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { apiService, type GitWorkspaceCommitSummary } from '../services/api';
import { copyToClipboard } from '../utils/clipboard';
import { formatVersionCommitTimestamp, VersionCommitRow } from './VersionCards';

const PAGE_SIZE = 20;
const RECORD_FILTERS = { all: '全部计入状态', recorded: '已计入', skipped: '未计入' } as const;
const RELEASE_FILTERS = { all: '全部发布状态', pending: '待发布', published: '已发布' } as const;
type RecordFilter = keyof typeof RECORD_FILTERS;
type ReleaseFilter = keyof typeof RELEASE_FILTERS;
type RecordingDetail = Awaited<ReturnType<typeof apiService.getGitRecordingDetail>>;

interface GitRecordingHistoryProps {
    projectId: string;
    path?: string;
    branch?: string;
    revision?: number;
    currentHash?: string;
    renderActions?: (commit: GitWorkspaceCommitSummary, isCurrent: boolean) => ReactNode;
}

function errorMessage(error: unknown, fallback: string) {
    if (error && typeof error === 'object' && 'error' in error && typeof error.error === 'string') return error.error;
    return error instanceof Error ? error.message : fallback;
}

export function GitRecordingHistory({
    projectId, path, branch, revision = 0, currentHash, renderActions,
}: GitRecordingHistoryProps) {
    const [commits, setCommits] = useState<GitWorkspaceCommitSummary[]>([]);
    const [search, setSearch] = useState('');
    const [recordFilter, setRecordFilter] = useState<RecordFilter>('all');
    const [releaseFilter, setReleaseFilter] = useState<ReleaseFilter>('all');
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [retry, setRetry] = useState(0);
    const [detailHash, setDetailHash] = useState('');
    const [savingHash, setSavingHash] = useState('');
    const [toggleError, setToggleError] = useState<{ hash: string; record: boolean; message: string }>();

    useEffect(() => {
        let active = true;
        setLoading(true);
        setLoadError('');
        apiService.getGitRecordingHistory({ path, branch }, { projectId }).then(({ commits }) => {
            if (active) setCommits(commits);
        }).catch((error) => {
            if (active) setLoadError(errorMessage(error, '读取 Git 提交记录失败'));
        }).finally(() => {
            if (active) setLoading(false);
        });
        return () => { active = false; };
    }, [projectId, path, branch, revision, retry]);

    const query = search.trim().toLocaleLowerCase();
    const pendingCommits = commits.filter((commit) => !commit.recordingLocked);
    const recordedCount = pendingCommits.filter((commit) => commit.record).length;
    const matching = commits.filter((commit) => {
        if (releaseFilter === 'pending' && commit.recordingLocked) return false;
        if (releaseFilter === 'published' && !commit.recordingLocked) return false;
        if (recordFilter === 'recorded' && !commit.record) return false;
        if (recordFilter === 'skipped' && (commit.record || commit.recordingUnknown)) return false;
        return !query || [commit.message, commit.fullMessage, commit.hash, commit.author]
            .some((value) => value?.toLocaleLowerCase().includes(query));
    });
    const totalPages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
    const visiblePage = Math.min(page, totalPages);
    const shownCommits = matching.slice((visiblePage - 1) * PAGE_SIZE, visiblePage * PAGE_SIZE);
    const detailCommit = commits.find((commit) => commit.hash === detailHash);

    async function saveRecord(hash: string, record: boolean) {
        if (savingHash) return;
        setSavingHash(hash);
        setToggleError(undefined);
        try {
            const { commit } = await apiService.setGitRecording(hash, record, { projectId }, { path });
            setCommits((current) => current.map((previous) => previous.hash === hash ? { ...previous, ...commit } : previous));
            toast.success(record ? '已计入更新记录' : '已取消计入更新记录');
        } catch (error) {
            if (error && typeof error === 'object' && 'code' in error && error.code === 'RECORDING_LOCKED') {
                setRetry((value) => value + 1);
                toast.error('该提交已发布，计入设置已锁定');
            } else {
                setToggleError({ hash, record, message: errorMessage(error, '保存设置失败') });
            }
        } finally {
            setSavingHash('');
        }
    }

    return <section aria-label="Git 提交记录" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="m-0 text-sm font-semibold">Git 提交记录</h3>
            <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                <span>待发布 {pendingCommits.length} 条</span><span>已计入 {recordedCount} 条</span>
                <span>未计入 {pendingCommits.length - recordedCount} 条</span>
            </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
            <Input
                aria-label="搜索 Git 提交记录"
                placeholder="搜索说明、提交号或提交人"
                className="h-8 min-w-48 flex-1"
                value={search}
                onChange={(event) => { setSearch(event.target.value); setPage(1); }}
            />
            <Select value={releaseFilter} onValueChange={(value: ReleaseFilter) => { setReleaseFilter(value); setPage(1); }}>
                <SelectTrigger aria-label="筛选发布状态" className="h-8 w-[132px]"><SelectValue /></SelectTrigger>
                <SelectContent className="z-[220]">
                    {Object.entries(RELEASE_FILTERS).map(([value, label]) => <SelectItem value={value} key={value}>{label}</SelectItem>)}
                </SelectContent>
            </Select>
            <Select value={recordFilter} onValueChange={(value: RecordFilter) => { setRecordFilter(value); setPage(1); }}>
                <SelectTrigger aria-label="筛选计入状态" className="h-8 w-[132px]"><SelectValue /></SelectTrigger>
                <SelectContent className="z-[220]">
                    {Object.entries(RECORD_FILTERS).map(([value, label]) => <SelectItem value={value} key={value}>{label}</SelectItem>)}
                </SelectContent>
            </Select>
            <Button variant="outline" size="sm" className="h-8 gap-1.5" disabled={loading || Boolean(savingHash)}
                onClick={() => setRetry((value) => value + 1)}>
                <RefreshCw className={loading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />刷新
            </Button>
        </div>
        <p className="m-0 text-xs text-muted-foreground">计入状态随 Git 提交保存。同一提交影响多个原型时，调整会同时影响这些原型的后续更新记录。</p>
        {toggleError && <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
            {toggleError.message}
            <Button size="sm" variant="outline" disabled={Boolean(savingHash)} onClick={() => void saveRecord(toggleError.hash, toggleError.record)}>重试保存</Button>
        </div>}
        {loadError ? (
            <div role="alert" className="flex flex-wrap items-center gap-2 py-4 text-sm text-destructive">
                {loadError}
                <Button size="sm" variant="outline" onClick={() => setRetry((value) => value + 1)}>重新加载</Button>
            </div>
        ) : loading && !commits.length ? (
            <p role="status" className="py-6 text-center text-sm text-muted-foreground">正在读取 Git 提交记录…</p>
        ) : !shownCommits.length ? (
            <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                {commits.length ? '没有符合条件的提交' : '暂无历史'}
            </p>
        ) : (
            <div className="divide-y rounded-lg border px-3">
                {shownCommits.map((commit) => {
                    const isCurrent = commit.hash === currentHash;
                    return <VersionCommitRow
                        key={commit.hash}
                        commit={commit}
                        onTitleClick={() => setDetailHash(commit.hash)}
                        className="min-h-14 grid-cols-1 gap-1 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-3"
                        badge={isCurrent ? <span className="text-xs text-emerald-600">当前版本</span> : null}
                        actions={<div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                            <CommitRecordingControl commit={commit} disabled={Boolean(savingHash) || loading} onChange={(record) => void saveRecord(commit.hash, record)} />
                            {renderActions?.(commit, isCurrent)}
                            <Button size="icon-xs" variant="ghost" aria-label={`复制提交号 ${commit.shortHash}`} onClick={() => void copyHash(commit.hash)}>
                                <Copy className="h-3.5 w-3.5" />
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setDetailHash(commit.hash)}>详情</Button>
                        </div>}
                    />;
                })}
            </div>
        )}
        {matching.length > 0 && !loadError && <nav aria-label="Git 提交记录分页" className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
            <span>{matching.length} 条结果 · 第 {visiblePage} / {totalPages} 页</span>
            <Button size="sm" variant="outline" disabled={visiblePage <= 1} onClick={() => setPage(visiblePage - 1)}>上一页</Button>
            <Button size="sm" variant="outline" disabled={visiblePage >= totalPages} onClick={() => setPage(visiblePage + 1)}>下一页</Button>
        </nav>}
        {detailCommit && <GitCommitDetail
            key={detailCommit.hash}
            commit={detailCommit}
            path={path}
            projectId={projectId}
            saving={Boolean(savingHash) || loading}
            toggleError={toggleError?.hash === detailCommit.hash ? toggleError : undefined}
            onRecordChange={(record) => void saveRecord(detailCommit.hash, record)}
            onClose={() => setDetailHash('')}
        />}
    </section>;
}

function CommitRecordingControl({ commit, disabled, onChange }: {
    commit: GitWorkspaceCommitSummary;
    disabled: boolean;
    onChange: (record: boolean) => void;
}) {
    if (commit.recordingLocked) {
        return <span className="text-xs text-muted-foreground">
            已发布 · {commit.recordingUnknown ? '历史属性未知' : commit.record ? '已计入' : '未计入'}
        </span>;
    }
    return <div className="inline-flex items-center gap-2">
        <span className="text-xs text-muted-foreground">待发布</span>
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs">
            <Switch
                aria-label={`提交 ${commit.shortHash} 计入更新记录`}
                checked={Boolean(commit.record)}
                disabled={disabled}
                onCheckedChange={onChange}
            />
            计入更新记录
        </label>
    </div>;
}

function GitCommitDetail({ commit, path, projectId, saving, toggleError, onRecordChange, onClose }: {
    commit: GitWorkspaceCommitSummary;
    path?: string;
    projectId: string;
    saving: boolean;
    toggleError?: { record: boolean; message: string };
    onRecordChange: (record: boolean) => void;
    onClose: () => void;
}) {
    const [detail, setDetail] = useState<RecordingDetail>();
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    const [category, setCategory] = useState('all');
    const { hash } = commit;
    const files = detail?.fileChanges ?? [];
    const groups = ['原型文件', 'PRD 文档', '其他文件'].map((key) => ({
        key, label: key, files: files.filter((file) => file.category === key),
    })).filter((group) => group.files.length);
    const visibleGroups = category === 'all' ? groups : groups.filter(({ key }) => key === category);

    useEffect(() => {
        let active = true;
        setError('');
        apiService.getGitRecordingDetail(hash, { projectId }, { path }).then((result) => {
            if (active) setDetail(result);
        }).catch((reason) => {
            if (active) setError(errorMessage(reason, '读取提交详情失败'));
        });
        return () => { active = false; };
    }, [hash, path, projectId, retry]);

    return <Sheet open onOpenChange={(open) => !open && onClose()}>
        <SheetContent className="flex w-full flex-col overflow-y-auto p-5 sm:max-w-[560px]">
            <SheetTitle>Git 提交详情</SheetTitle>
            <SheetDescription>{commit.author} · {formatVersionCommitTimestamp(commit.timestamp, commit.date)}</SheetDescription>
            <div className="flex items-center gap-2 rounded-md bg-muted p-2">
                <code className="min-w-0 flex-1 break-all text-xs">{hash}</code>
                <Button variant="outline" size="sm" onClick={() => void copyHash(hash)}>
                    <Copy className="mr-1 h-3.5 w-3.5" />复制提交号
                </Button>
            </div>
            <p className="m-0 whitespace-pre-wrap break-words text-sm">{commit.fullMessage || commit.message}</p>
            <div className="rounded-md border p-3">
                <CommitRecordingControl commit={commit} disabled={saving} onChange={onRecordChange} />
                {toggleError && <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-xs text-destructive">
                    {toggleError.message}
                    <Button size="sm" variant="outline" disabled={saving} onClick={() => onRecordChange(toggleError.record)}>重试保存</Button>
                </div>}
            </div>
            {(detail?.commit.affectedPrototypeIds ?? commit.affectedPrototypeIds ?? []).length > 1 && (
                <p className="m-0 rounded-md border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                    该提交涉及多个原型。影响范围为 {(detail?.commit.affectedPrototypeIds ?? commit.affectedPrototypeIds)?.join('、')}。
                </p>
            )}
            <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="m-0 text-sm font-semibold">变更文件{detail ? `（${detail.changeSummary.totalFiles}）` : ''}</h3>
                    {groups.length > 0 && (
                        <Select value={category} onValueChange={setCategory}>
                            <SelectTrigger aria-label="筛选变更文件分类" className="h-8 w-36"><SelectValue /></SelectTrigger>
                            <SelectContent className="z-[220]">
                                <SelectItem value="all">全部文件分类</SelectItem>
                                {groups.map(({ key, label }) => <SelectItem value={key} key={key}>{label}</SelectItem>)}
                            </SelectContent>
                        </Select>
                    )}
                </div>
                {error ? <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
                    {error}<Button size="sm" variant="outline" onClick={() => setRetry((value) => value + 1)}>重试</Button>
                </div> : !detail ? <p role="status" className="text-sm text-muted-foreground">正在读取变更文件…</p> : (
                    visibleGroups.length ? visibleGroups.map((group) => <details key={group.key} className="rounded-md border p-3" open>
                        <summary className="cursor-pointer text-sm font-medium">{group.label} · {group.files.length} 个文件</summary>
                        <ul className="mt-1 space-y-1 text-xs">
                            {group.files.map(({ file, status }) => <li key={file} className="flex gap-2 break-all font-mono">
                                <span className="shrink-0 text-muted-foreground">{status}</span>{file}
                            </li>)}
                        </ul>
                    </details>) : <p className="text-sm text-muted-foreground">没有变更文件</p>
                )}
            </div>
        </SheetContent>
    </Sheet>;
}

async function copyHash(hash: string) {
    try {
        await copyToClipboard(hash);
        toast.success('已复制提交号');
    } catch {
        toast.error('复制失败，请手动复制提交号');
    }
}
