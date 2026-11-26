import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, File, Folder, FolderOpen } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { pagePrdUrl } from '../../../common/pagePrd';
import scenario from '../../../../docs/customizations/templates/write-page-prd-prompt.md?raw';
import { copyToClipboard } from '../../utils/clipboard';
import type { PrototypePageSegment } from '../sidebar/prototypePageGroups';
import type { PagePrdManagementProps } from './PagePrdManagement';

function listPages(nodes: readonly PrototypePageSegment[], parents: string[] = []): { id: string; title: string }[] {
    return nodes.flatMap((node) => {
        const title = [...parents, node.kind === 'page' ? node.page.title : node.title];
        return [
            ...(node.kind === 'page' ? [{ id: node.page.id, title: title.join(' / ') }] : []),
            ...listPages(node.children, title),
        ];
    });
}

function findSegment(nodes: readonly PrototypePageSegment[], key: string): PrototypePageSegment | undefined {
    for (const node of nodes) {
        if (node.key === key) return node;
        const match = findSegment(node.children, key);
        if (match) return match;
    }
}

export default function PagePrdPromptDialog({ scope, pages, onClose }: Pick<PagePrdManagementProps, 'scope' | 'pages'> & { onClose: () => void }) {
    const [checkedIds, setCheckedIds] = useState(() => new Set<string>());
    const [activeKey, setActiveKey] = useState<string>();
    const [collapsedKeys, setCollapsedKeys] = useState(() => new Set<string>());
    const options = listPages(pages);
    const targets = options.filter(({ id }) => checkedIds.has(id));
    const activeSegment = activeKey === undefined ? undefined : findSegment(pages, activeKey);
    const childPages = activeSegment ? listPages(activeSegment.children) : [];

    function updateChecked(ids: readonly string[], checked: boolean) {
        setCheckedIds((previous) => {
            const next = new Set(previous);
            for (const id of ids) {
                if (checked) next.add(id);
                else next.delete(id);
            }
            return next;
        });
    }

    function toggleBranch(node: PrototypePageSegment) {
        const next = new Set(collapsedKeys);
        if (!next.delete(node.key)) {
            next.add(node.key);
            if (activeKey !== undefined && findSegment(node.children, activeKey)) setActiveKey(undefined);
        }
        setCollapsedKeys(next);
    }

    async function copyPrompt() {
        const origin = window.location.origin;
        const prototype = `src/${scope.targetPath}`;
        const context = [
            `项目 ID：${scope.projectId}。原型路径：${prototype}/。`,
            `项目根目录可从 ${origin}/api/projects 返回的项目列表中按项目 ID 查找。原型路径相对于项目根目录。`,
        ];
        const entries = targets.map(({ id, title }) =>
            `- ${title}（页面 ID：${id}）\n  ${new URL(pagePrdUrl(scope, id), origin).href}`);
        try {
            await copyToClipboard([
                scenario.trim(), '## 项目与原型', context.join('\n'), '## 目标页面', entries.join('\n'),
            ].join('\n\n'));
            toast.success(`已复制 ${targets.length} 个页面的提示词`);
            onClose();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : '复制提示词失败');
        }
    }

    function renderTree(nodes: readonly PrototypePageSegment[], depth = 0): ReactNode {
        return (
            <ul role="list" className="m-0 list-none p-0">
                {nodes.map((node) => {
                    const page = node.kind === 'page' ? node.page : undefined;
                    const title = node.kind === 'page' ? node.page.title : node.title;
                    const hasChildren = node.children.length > 0;
                    const expanded = hasChildren && !collapsedKeys.has(node.key);
                    const active = node.key === activeKey;
                    const Icon = page ? File : expanded ? FolderOpen : Folder;
                    const indent = 4 + depth * 16;
                    return (
                        <li key={node.key}>
                            <div className="relative">
                                <button type="button" aria-pressed={active} title={title} onClick={() => setActiveKey(node.key)}
                                    className={cn('flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-md py-1 pr-3 text-left text-sm focus-visible:outline focus-visible:outline-offset-[-2px]',
                                        active ? 'bg-muted/70 font-medium' : 'hover:bg-muted/50')}
                                    style={{ paddingLeft: indent + 64 }}>
                                    <Icon aria-hidden="true" className={cn('size-3.5 shrink-0', page ? 'text-muted-foreground' : 'fill-blue-500/20 text-blue-600 dark:fill-blue-500/30 dark:text-blue-400')} />
                                    <span className="min-w-0 truncate">{title}</span>
                                </button>
                                <div className="pointer-events-none absolute inset-y-0 flex items-center gap-2" style={{ left: indent }}>
                                    {hasChildren ? (
                                        <button type="button" aria-label={`${expanded ? '折叠' : '展开'}${title}`} aria-expanded={expanded}
                                            className="pointer-events-auto grid size-6 place-items-center rounded text-muted-foreground hover:bg-muted focus-visible:outline"
                                            onClick={() => toggleBranch(node)}>
                                            {expanded ? <ChevronDown aria-hidden="true" className="size-3.5" /> : <ChevronRight aria-hidden="true" className="size-3.5" />}
                                        </button>
                                    ) : <span aria-hidden="true" className="size-6" />}
                                    {page && (
                                        <label className="pointer-events-auto grid size-6 cursor-pointer place-items-center">
                                            <input type="checkbox" aria-label={`勾选${title}`} checked={checkedIds.has(page.id)}
                                                className="size-4 cursor-pointer accent-primary"
                                                onChange={(event) => updateChecked([page.id], event.target.checked)} />
                                        </label>
                                    )}
                                </div>
                            </div>
                            {expanded && renderTree(node.children, depth + 1)}
                        </li>
                    );
                })}
            </ul>
        );
    }

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="w-[min(94vw,600px)] max-w-[600px] p-4 sm:p-6">
                <DialogHeader>
                    <DialogTitle>需求编写</DialogTitle>
                    <DialogDescription>勾选要编写或续写 PRD 的页面，复制提示词后交给本地 Agent。</DialogDescription>
                </DialogHeader>
                <div className="min-w-0 rounded-md border">
                    <div className="flex flex-wrap gap-x-5 gap-y-2 border-b px-3 py-2.5" role="group" aria-label="批量勾选页面">
                        <div className="flex flex-wrap gap-2">
                            <Button variant="outline" size="sm" disabled={!options.length}
                                onClick={() => setCheckedIds(new Set(options.map(({ id }) => id)))}>全选</Button>
                            <Button variant="outline" size="sm" disabled={!options.length}
                                onClick={() => setCheckedIds(new Set())}>全不选</Button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Button variant="outline" size="sm" disabled={!childPages.length}
                                onClick={() => updateChecked(childPages.map(({ id }) => id), true)}>选中当前项子级</Button>
                            <Button variant="outline" size="sm" disabled={!childPages.length}
                                onClick={() => updateChecked(childPages.map(({ id }) => id), false)}>不选当前项子级</Button>
                        </div>
                    </div>
                    <div className="max-h-[45vh] overflow-y-auto px-3 py-2">
                        {options.length === 0 && <p className="p-2 text-sm text-muted-foreground">当前原型暂无可选页面</p>}
                        {renderTree(pages)}
                    </div>
                </div>
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose}>取消</Button>
                    <Button type="button" disabled={!targets.length} onClick={() => void copyPrompt()}>复制 Prompt</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
