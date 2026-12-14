import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import PrototypeVersionPopover, {
  formatBadgeCount,
  resolveUncommittedChangeCount,
} from './PrototypeVersionPopover';
import { getGitTargetPath } from './VersionManager';
import { apiService, type GitWorkspaceStatusResponse } from '../services/api';

describe('PrototypeVersionPopover uncommitted count logic', () => {
  it('updates the badge without refetching until the window regains focus', async () => {
    const windowEvents = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
    vi.stubGlobal('window', windowEvents);
    vi.stubGlobal('document', new EventTarget());
    const loadStatus = vi.spyOn(apiService, 'getGitWorkspaceStatus')
      .mockResolvedValueOnce({ hasChanges: true, changedFilesCount: 2 } as GitWorkspaceStatusResponse)
      .mockResolvedValueOnce({ hasChanges: true, changedFilesCount: 3 } as GitWorkspaceStatusResponse);
    let renderer: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        renderer = create(React.createElement(PrototypeVersionPopover, {
          projectId: 'project',
          item: { id: 'demo', name: 'demo', filePath: 'src/prototypes/demo/index.tsx' } as React.ComponentProps<typeof PrototypeVersionPopover>['item'],
          open: false,
          onOpenChange: vi.fn(),
        }));
      });
      expect(renderer?.root.findByProps({ 'data-uncommitted-badge': true }).children).toEqual(['2']);
      expect(loadStatus).toHaveBeenCalledOnce();

      await act(async () => {
        windowEvents.dispatchEvent(new Event('focus'));
      });
      expect(renderer?.root.findByProps({ 'data-uncommitted-badge': true }).children).toEqual(['3']);
      expect(loadStatus).toHaveBeenCalledTimes(2);
    } finally {
      act(() => renderer?.unmount());
      loadStatus.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('resolves zero uncommitted files when repo status is missing or clean', () => {
    expect(resolveUncommittedChangeCount(null)).toBe(0);
    expect(resolveUncommittedChangeCount(undefined)).toBe(0);
    expect(resolveUncommittedChangeCount({
      available: true,
      gitAvailable: false,
      isGitRepo: false,
    } as unknown as GitWorkspaceStatusResponse)).toBe(0);
    expect(resolveUncommittedChangeCount({
      available: true,
      gitAvailable: true,
      isGitRepo: true,
      hasChanges: false,
      hasUncommitted: false,
      changedFilesCount: 0,
    } as unknown as GitWorkspaceStatusResponse)).toBe(0);
  });

  it('resolves positive uncommitted files count when there are changes', () => {
    expect(resolveUncommittedChangeCount({
      available: true,
      gitAvailable: true,
      isGitRepo: true,
      hasChanges: true,
      changedFilesCount: 5,
    } as unknown as GitWorkspaceStatusResponse)).toBe(5);

    expect(resolveUncommittedChangeCount({
      available: true,
      gitAvailable: true,
      isGitRepo: true,
      hasChanges: true,
      changeSummary: { totalFiles: 3, groups: [] },
    } as unknown as GitWorkspaceStatusResponse)).toBe(3);

    expect(resolveUncommittedChangeCount({
      available: true,
      gitAvailable: true,
      isGitRepo: true,
      hasChanges: true,
    } as unknown as GitWorkspaceStatusResponse)).toBe(1);
  });

  it('formats badge count correctly capping at 99+', () => {
    expect(formatBadgeCount(0)).toBe('');
    expect(formatBadgeCount(-1)).toBe('');
    expect(formatBadgeCount(1)).toBe('1');
    expect(formatBadgeCount(5)).toBe('5');
    expect(formatBadgeCount(99)).toBe('99');
    expect(formatBadgeCount(100)).toBe('99+');
    expect(formatBadgeCount(120)).toBe('99+');
  });

  it('exports getGitTargetPath from VersionManager for prototype scope resolution', () => {
    expect(typeof getGitTargetPath).toBe('function');
    expect(getGitTargetPath({
      id: 'demo',
      name: 'demo',
      filePath: 'src/prototypes/demo/index.tsx',
    } as any)).toBe('prototypes/demo');
  });

  it('contains badge markup and live synchronization wiring in component source', () => {
    const popoverSource = readFileSync(resolve(__dirname, './PrototypeVersionPopover.tsx'), 'utf8');
    const versionManagerSource = readFileSync(resolve(__dirname, './VersionManager.tsx'), 'utf8');

    expect(popoverSource).toContain('<GitBranch aria-hidden="true" />');
    expect(popoverSource).toContain('data-uncommitted-badge');
    expect(popoverSource).toContain('bg-destructive');
    expect(popoverSource).toContain("if (count > 99) return '99+';");
    expect(popoverSource).toContain('onWorkspaceStatusChange={handleWorkspaceStatusChange}');
    expect(versionManagerSource).toContain('export function getGitTargetPath(');
    expect(versionManagerSource).toContain('onWorkspaceStatusChange?.(');
  });
});
