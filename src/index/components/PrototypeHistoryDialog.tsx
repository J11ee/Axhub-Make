import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
    FREE_PRD_PREFIX, PRD_GIT_API, groupPrdGitChanges, groupPrdGitTopics, prdGitChangeLabels, prdGitChangeTitle,
    type PrdGitHistory, type PrdGitRelease,
} from '../../common/prdGit';
import { withProjectScope } from '../services/projectScope';
import type { ItemData } from '../types';
import { getGitTargetPath, VersionManagerContent, type VersionManagerProps } from './VersionManager';
import { GitRecordingHistory } from './GitRecordingHistory';

interface PrototypeHistoryDialogProps {
    projectId: string;
    prototypeId: string;
    open: boolean;
    onClose: () => void;
}

export function PrototypeHistoryDialog({ projectId, prototypeId, open, onClose }: PrototypeHistoryDialogProps) {
    const item: ItemData = {
        name: prototypeId,
        displayName: prototypeId,
        resourceId: prototypeId,
        jsUrl: '',
        specUrl: '',
    };
    return (
        <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
            <PrototypeVersionDialogContent projectId={projectId} item={item} open={open} onClose={onClose} historyOnly />
        </Dialog>
    );
}

type PrototypeVersionDialogContentProps = Omit<VersionManagerProps, 'item' | 'visible' | 'onCancel'> & {
    item: ItemData;
    open: boolean;
    onClose: () => void;
    historyOnly?: boolean;
};

export function PrototypeVersionDialogContent({
    item, open, onClose, historyOnly = false, ...props
}: PrototypeVersionDialogContentProps) {
    const [tab, setTab] = useState('git');
    useEffect(() => {
        if (!open) setTab('git');
    }, [open]);
    const targetPath = getGitTargetPath(item);

    return (
        <DialogContent
            className="flex h-[80vh] w-[calc(100vw-2rem)] max-w-[1120px] flex-col gap-0 overflow-hidden p-0 sm:rounded-xl"
            aria-describedby={undefined}
        >
            <header className="shrink-0 border-b px-5 pb-3 pt-4 pr-14">
                <DialogTitle>{item.displayName || item.name} · 版本记录</DialogTitle>
            </header>
            <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
                <div className="shrink-0 border-b px-5 py-2">
                    <TabsList aria-label="版本记录类型">
                        <TabsTrigger value="git">Git 提交记录</TabsTrigger>
                        <TabsTrigger value="releases">正式发布记录</TabsTrigger>
                    </TabsList>
                </div>
                <TabsContent value="git" forceMount className="mt-0 min-h-0 flex-1 overflow-hidden data-[state=inactive]:hidden">
                    {historyOnly ? (
                        <div className="h-full overflow-y-auto p-5">
                            {open && tab === 'git' && <GitRecordingHistory projectId={props.projectId} path={targetPath} />}
                        </div>
                    ) : (
                        <VersionManagerContent
                            {...props}
                            visible={open}
                            item={item}
                            onCancel={onClose}
                            expandedHistory
                        />
                    )}
                </TabsContent>
                <TabsContent value="releases" className="mt-0 min-h-0 flex-1 overflow-y-auto">
                    <FormalReleaseHistory key={`${props.projectId}:${targetPath}`} projectId={props.projectId} targetPath={targetPath} preview={Boolean(props.preview)} />
                </TabsContent>
            </Tabs>
        </DialogContent>
    );
}

function FormalReleaseHistory({ projectId, targetPath, preview }: {
    projectId: string;
    targetPath: string;
    preview: boolean;
}) {
    const [history, setHistory] = useState<PrdGitHistory>();
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    const [selectedId, setSelectedId] = useState('');

    useEffect(() => {
        if (preview) return;
        const controller = new AbortController();
        const query = new URLSearchParams({ path: targetPath, action: 'history' });
        async function load() {
            setError('');
            try {
                const response = await fetch(withProjectScope(PRD_GIT_API + '?' + query, { projectId }), { signal: controller.signal });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || '读取正式发布记录失败');
                if (!controller.signal.aborted) setHistory(data);
            } catch (error) {
                if (!controller.signal.aborted) setError(error instanceof Error ? error.message : '读取正式发布记录失败');
            }
        }
        void load();
        return () => controller.abort();
    }, [projectId, targetPath, preview, retry]);

    if (error) return <div role="alert" className="m-5 flex items-center gap-2 text-sm text-destructive">
        {error}
        <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>重试</Button>
    </div>;
    if (!history && !preview) return <p role="status" className="m-5 text-sm text-muted-foreground">正在读取正式发布记录…</p>;
    if (!history?.releases.length) return <p className="m-5 rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">暂无正式发布记录</p>;

    const releases = [...history.releases].reverse();
    const activeRelease = releases.find(({ id }) => id === selectedId) ?? releases[0];
    const versionName = (release: PrdGitRelease) => release.versionName
        || `第 ${history.releases.findIndex(({ id }) => id === release.id) + 1} 次发布`;

    return <div className="grid min-h-full md:h-full md:grid-cols-[280px_minmax(0,1fr)]">
        <aside aria-label="正式发布列表" className="max-h-48 space-y-1 overflow-y-auto border-b p-3 md:max-h-none md:border-b-0 md:border-r">
            {releases.map((release) => (
                <Button
                    key={release.id}
                    type="button"
                    variant={release.id === activeRelease.id ? 'secondary' : 'ghost'}
                    className="h-auto w-full flex-col items-start gap-1 whitespace-normal px-3 py-2 text-left"
                    onClick={() => setSelectedId(release.id)}
                    aria-pressed={release.id === activeRelease.id}
                >
                    <span className="break-words">{versionName(release)}</span>
                    <ReleaseTime release={release} />
                </Button>
            ))}
        </aside>
        <article className="min-w-0 space-y-5 p-5 md:overflow-y-auto">
            <header className="space-y-1">
                <h3 className="m-0 text-lg font-semibold">{versionName(activeRelease)}</h3>
                <ReleaseTime release={activeRelease} />
            </header>
            <section className="space-y-2">
                <h4 className="m-0 text-sm font-semibold">更新内容</h4>
                <p className="m-0 whitespace-pre-wrap break-words text-sm">{activeRelease.historySummary || activeRelease.summary || '暂无更新说明'}</p>
                <ReleasePageChanges release={activeRelease} documentTitles={history.documentTitles} />
            </section>
            <section className="space-y-2">
                <h4 className="m-0 text-sm font-semibold">关联 Git 提交</h4>
                {activeRelease.commitHash && <p className="m-0 break-all text-xs text-muted-foreground">
                    发布版本 <code>{activeRelease.commitHash}</code>
                </p>}
                {activeRelease.commits?.length ? (
                    <ul className="divide-y rounded-md border">
                        {activeRelease.commits.map((commit) => <li key={commit.hash} className="flex flex-wrap gap-x-3 gap-y-1 px-3 py-2 text-sm">
                            <code title={commit.hash} className="text-xs text-muted-foreground">{commit.hash.slice(0, 7)}</code>
                            <span className="min-w-0 break-words">{commit.message}</span>
                            <span className="ml-auto text-xs text-muted-foreground">{commit.record ? '已计入' : '未计入'}</span>
                        </li>)}
                    </ul>
                ) : <p className="m-0 text-xs text-muted-foreground">暂无关联提交记录</p>}
            </section>
        </article>
    </div>;
}

function ReleaseTime({ release }: { release: PrdGitRelease }) {
    return <time dateTime={release.publishedAt} className="text-xs font-normal text-muted-foreground">
        {new Date(release.publishedAt).toLocaleString('zh-CN')}
    </time>;
}

const prototypeChangeLabels = { add: '新增页面', edit: '修改页面', rename: '页面改名', remove: '移除页面' };

function ReleasePageChanges({ release, documentTitles }: { release: PrdGitRelease; documentTitles?: Record<string, string> }) {
    const groups = groupPrdGitChanges(release.changes);
    const topics = groupPrdGitTopics(release);
    const prototypes = new Map((release.prototypeChanges ?? []).map((change) => [change.pageId, change]));
    const pages = [...new Set([...prototypes.keys(), ...groups.keys()])];

    return pages.length > 0 && <ul className="space-y-2">
        {pages.map((pageId) => {
            const prototype = prototypes.get(pageId);
            const pageTopics = topics.get(pageId);
            const changes = groups.get(pageId) ?? [];
            return <li key={pageId} className="space-y-2 rounded-md border p-3 text-sm">
                <h5 className="m-0 break-words font-medium">
                    {pageId.startsWith(FREE_PRD_PREFIX) && '自由需求 · '}{prototype?.title || release.pageTitles?.[pageId] || documentTitles?.[pageId] || pageId}
                </h5>
                {prototype && <p className="m-0 break-words">
                    <span className="text-muted-foreground">原型 · {prototypeChangeLabels[prototype.kind]}</span>
                    {prototype.description && ` · ${prototype.description}`}
                </p>}
                {changes.length > 0 && <div className="space-y-1">
                    <p className="m-0 text-muted-foreground">{pageId.startsWith(FREE_PRD_PREFIX) ? 'PRD 事项' : '页面 PRD'}</p>
                    <ul className="list-disc space-y-1 pl-5">
                        {pageTopics?.length ? pageTopics.map(({ description, changes, kind }) => (
                            <li key={changes[0].id} className="break-words">{kind && `${prdGitChangeLabels[kind]} · `}{description}</li>
                        )) : changes.map((change) => (
                            <li key={change.id} className="break-words">
                                {prdGitChangeLabels[change.kind]} · {release.descriptions[change.id] || prdGitChangeTitle(change)}
                            </li>
                        ))}
                    </ul>
                </div>}
            </li>;
        })}
    </ul>;
}
