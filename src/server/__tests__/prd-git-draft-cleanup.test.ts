import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { getProjectExportsDir } from '../projectCore/paths.ts';
import { startPrdGitDraftCleanup } from '../prdGitDraftCleanup.ts';

describe('PRD Git draft cleanup', () => {
  it('sweeps all project roots at startup and daily, deleting only expired drafts', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'make-prd-git-cleanup-'));
    const firstRoot = path.join(temp, 'first');
    const secondRoot = path.join(temp, 'second');
    const roots = [firstRoot];
    const day = 86_400_000;
    const now = Date.parse('2026-11-24T00:00:00.000Z');
    const expired = new Date(now - 7 * day).toISOString();
    const recent = new Date(now - 6 * day).toISOString();
    const prototypeDir = path.join(getProjectExportsDir(firstRoot), 'prd-git', 'home');

    function writeDraft(projectRoot: string, id: string, generatedAt?: string): string {
      const dir = path.join(getProjectExportsDir(projectRoot), 'prd-git', 'home', 'drafts', id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'summary.json'), '{}');
      if (generatedAt !== undefined) fs.writeFileSync(path.join(dir, 'diff.json'), JSON.stringify({ generatedAt }));
      return dir;
    }

    vi.useFakeTimers();
    vi.setSystemTime(now);
    try {
      const oldDraft = writeDraft(firstRoot, 'a'.repeat(64), expired);
      const recentDraft = writeDraft(firstRoot, 'b'.repeat(64), recent);
      const noDiff = writeDraft(firstRoot, 'c'.repeat(64));
      const badDate = writeDraft(firstRoot, 'd'.repeat(64), 'invalid');
      const malformedDiff = writeDraft(firstRoot, 'e'.repeat(64));
      fs.writeFileSync(path.join(malformedDiff, 'diff.json'), '{');
      const nonDraft = writeDraft(firstRoot, 'manual', expired);
      const otherProjectDraft = writeDraft(secondRoot, 'f'.repeat(64), expired);
      const symlinkDraft = path.join(prototypeDir, 'drafts', '0'.repeat(64));
      fs.symlinkSync(otherProjectDraft, symlinkDraft, 'junction');
      const releaseLedger = path.join(prototypeDir, 'git.json');
      const releaseZip = path.join(prototypeDir, 'artifact.zip');
      fs.writeFileSync(releaseLedger, '{}');
      fs.writeFileSync(releaseZip, 'zip');

      const stop = startPrdGitDraftCleanup(() => roots);
      expect(fs.existsSync(oldDraft)).toBe(false);
      for (const file of [recentDraft, noDiff, badDate, malformedDiff, nonDraft, otherProjectDraft, symlinkDraft, releaseLedger, releaseZip]) {
        expect(fs.existsSync(file)).toBe(true);
      }

      roots.push(secondRoot);
      vi.advanceTimersByTime(day);
      expect(fs.existsSync(otherProjectDraft)).toBe(false);
      expect(fs.existsSync(recentDraft)).toBe(false);

      stop();
      const stoppedDraft = writeDraft(firstRoot, 'a'.repeat(64), expired);
      vi.advanceTimersByTime(day);
      expect(fs.existsSync(stoppedDraft)).toBe(true);
    } finally {
      vi.useRealTimers();
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });
});
