import { useCallback, useEffect, useState } from 'react';
import { GitBranch } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogTrigger } from '@/components/ui/dialog';
import { PrototypeVersionDialogContent } from './PrototypeHistoryDialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import type { ItemData } from '../types';
import { apiService, type GitWorkspaceStatusResponse } from '../services/api';
import { requireProjectScope } from '../services/projectScope';
import { getGitTargetPath, type VersionManagerPreviewState } from './VersionManager';

export interface PrototypeVersionPopoverProps {
    projectId: string;
    item: ItemData | null;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onOpenRemoteRepositorySettings?: () => void;
    preview?: VersionManagerPreviewState;
}

export function resolveUncommittedChangeCount(status: (GitWorkspaceStatusResponse & { hasUncommitted?: boolean }) | null | undefined): number {
    if (!status) return 0;
    if (status.gitAvailable === false || status.isGitRepo === false) return 0;
    if (!status.hasChanges && !status.hasUncommitted) return 0;
    const rawCount = status.changedFilesCount ?? status.changeSummary?.totalFiles ?? 1;
    return Math.max(1, rawCount);
}

export function formatBadgeCount(count: number): string {
    if (count <= 0) return '';
    if (count > 99) return '99+';
    return String(count);
}

export default function PrototypeVersionPopover({
    projectId,
    item,
    open,
    onOpenChange,
    onOpenRemoteRepositorySettings,
    preview,
}: PrototypeVersionPopoverProps) {
    const targetPath = getGitTargetPath(item);

    const [workspaceStatus, setWorkspaceStatus] = useState<GitWorkspaceStatusResponse | null>(() => preview?.workspaceStatus || null);

    useEffect(() => {
        if (preview) {
            if (preview.workspaceStatus !== undefined) {
                setWorkspaceStatus(preview.workspaceStatus);
            }
            return;
        }
        if (!projectId || !targetPath) {
            setWorkspaceStatus(null);
            return;
        }
        const projectScope = requireProjectScope(projectId);
        let active = true;
        let loading = false;
        const loadStatus = async () => {
            if (loading) return;
            loading = true;
            try {
                const nextStatus = await apiService.getGitWorkspaceStatus({ path: targetPath }, projectScope);
                if (active) setWorkspaceStatus(nextStatus);
            } catch {
                if (active) setWorkspaceStatus(null);
            } finally {
                loading = false;
            }
        };
        void loadStatus();
        window.addEventListener('focus', loadStatus);
        return () => {
            active = false;
            window.removeEventListener('focus', loadStatus);
        };
    }, [projectId, targetPath, preview]);

    const handleWorkspaceStatusChange = useCallback((nextStatus: GitWorkspaceStatusResponse | null) => {
        if (nextStatus) setWorkspaceStatus(nextStatus);
    }, []);

    if (!item || !projectId) return null;

    const uncommittedCount = preview?.hasUncommitted !== undefined && !workspaceStatus
        ? (preview.hasUncommitted ? 1 : 0)
        : resolveUncommittedChangeCount(workspaceStatus);
    const badgeText = formatBadgeCount(uncommittedCount);

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <TooltipProvider>
                <Tooltip>
                    <TooltipTrigger asChild>
                        <DialogTrigger asChild>
                            <Button
                                type="button"
                                variant={open ? 'secondary' : 'ghost'}
                                size="sm"
                                className="ax-presentation-toolbar-compact-button h-8 rounded-md px-3 gap-1.5 text-[12px] font-medium [&_svg]:h-4 [&_svg]:w-4"
                                aria-label="版本"
                            >
                                <span className="relative inline-flex items-center justify-center">
                                    <GitBranch aria-hidden="true" />
                                    {uncommittedCount > 0 ? (
                                        <span
                                            data-uncommitted-badge
                                            className="absolute -top-1.5 -right-2 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-destructive px-1 text-[9px] font-medium leading-none text-destructive-foreground pointer-events-none"
                                            aria-label={`${badgeText} 项未提交变更`}
                                        >
                                            {badgeText}
                                        </span>
                                    ) : null}
                                </span>
                                <span className="ax-presentation-toolbar-label">版本</span>
                            </Button>
                        </DialogTrigger>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                        {uncommittedCount > 0 ? `版本（${badgeText} 项更改）` : '版本'}
                    </TooltipContent>
                </Tooltip>
            </TooltipProvider>
            <PrototypeVersionDialogContent
                projectId={projectId}
                item={item}
                open={open}
                onClose={() => onOpenChange(false)}
                onOpenRemoteRepositorySettings={onOpenRemoteRepositorySettings}
                preview={preview}
                onWorkspaceStatusChange={handleWorkspaceStatusChange}
            />
        </Dialog>
    );
}
