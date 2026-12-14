import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { apiService, type GitWorkspaceCommitSummary, type GitWorkspaceRecordingDetail } from '../services/api';
import { GitRecordingHistory } from './GitRecordingHistory';
import { VersionCommitRow } from './VersionCards';

function commit(number: number, options: Partial<GitWorkspaceCommitSummary> = {}): GitWorkspaceCommitSummary {
    const hash = number.toString(16).padStart(40, 'a');
    return {
        hash, shortHash: hash.slice(-7), message: `提交 ${number}`, author: '测试用户',
        date: '2026-12-14T12:00:00Z', timestamp: 1797249600000, record: false, ...options,
    };
}

describe('GitRecordingHistory', () => {
    let renderer: ReactTestRenderer;

    async function show(commits: GitWorkspaceCommitSummary[]) {
        vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
        vi.stubGlobal('document', new EventTarget());
        vi.spyOn(apiService, 'getGitRecordingHistory').mockResolvedValue({ projectId: 'project', commits });
        await act(async () => {
            renderer = create(React.createElement(GitRecordingHistory, { projectId: 'project', path: 'prototypes/demo' }));
        });
        return renderer.root;
    }

    afterEach(() => {
        act(() => renderer?.unmount());
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('paginates 20 commits and combines release and recording filters', async () => {
        const root = await show([
            commit(1, { recordingLocked: true, record: true }),
            commit(2, { recordingLocked: true, recordingUnknown: true }),
            ...Array.from({ length: 20 }, (_, index) => commit(index + 3)),
        ]);
        expect(root.findAllByType(VersionCommitRow)).toHaveLength(20);
        expect(root.findAllByType(Switch)).toHaveLength(18);
        const next = root.findAllByType(Button).find((button) => button.props.children === '下一页');
        await act(async () => next?.props.onClick());
        expect(root.findAllByType(VersionCommitRow)).toHaveLength(2);

        const [release, recorded] = root.findAllByType(Select);
        await act(async () => release.props.onValueChange('published'));
        expect(root.findAllByType(VersionCommitRow)).toHaveLength(2);
        expect(root.findAllByType(Switch)).toHaveLength(0);

        await act(async () => recorded.props.onValueChange('recorded'));
        expect(root.findAllByType(VersionCommitRow).map((row) => row.props.commit.message)).toEqual(['提交 1']);
        await act(async () => recorded.props.onValueChange('skipped'));
        expect(root.findAllByType(VersionCommitRow)).toHaveLength(0);
    });

    it('keeps the persisted state after an error and retries the same update', async () => {
        const entry = commit(1);
        const root = await show([entry]);
        const detail: GitWorkspaceRecordingDetail = {
            projectId: 'project',
            commit: { ...entry, record: true },
            changeSummary: { totalFiles: 0, groups: [] },
        };
        const update = vi.spyOn(apiService, 'setGitRecording')
            .mockRejectedValueOnce(new Error('保存设置失败'))
            .mockResolvedValueOnce(detail);

        await act(async () => root.findByType(Switch).props.onCheckedChange(true));
        expect(root.findByType(Switch).props.checked).toBe(false);
        expect(root.findByProps({ role: 'alert' }).children).toContain('保存设置失败');

        const retry = root.findAllByType(Button).find((button) => button.props.children === '重试保存');
        await act(async () => retry?.props.onClick());
        expect(root.findByType(Switch).props.checked).toBe(true);
        expect(update).toHaveBeenCalledTimes(2);
        expect(update).toHaveBeenLastCalledWith(entry.hash, true, { projectId: 'project' }, { path: 'prototypes/demo' });
    });
});
