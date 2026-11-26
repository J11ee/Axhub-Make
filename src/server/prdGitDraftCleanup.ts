import fs from 'node:fs';
import path from 'node:path';
import { getProjectExportsDir } from './projectCore/paths.ts';

const day = 24 * 60 * 60 * 1000;
export const PRD_GIT_DRAFT_MAX_AGE = 7 * day;
const draftIdPattern = /^[a-f0-9]{64}$/u;

function directoryNames(directory: string): string[] {
  try {
    return fs.readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

function isRealPath(realProjectRoot: string, projectRoot: string, candidate: string): boolean {
  const expected = path.join(realProjectRoot, path.relative(projectRoot, candidate));
  return path.relative(expected, fs.realpathSync.native(candidate)) === '';
}

function cleanProjectDrafts(projectRoot: string, cutoff: number): void {
  const prdGitDir = path.join(getProjectExportsDir(projectRoot), 'prd-git');
  let realProjectRoot: string;
  try {
    realProjectRoot = fs.realpathSync.native(projectRoot);
    if (!isRealPath(realProjectRoot, projectRoot, prdGitDir)) return;
  } catch {
    return;
  }

  for (const prototype of directoryNames(prdGitDir)) {
    const draftsDir = path.join(prdGitDir, prototype, 'drafts');
    for (const draftId of directoryNames(draftsDir)) {
      if (!draftIdPattern.test(draftId)) continue;
      const draftDir = path.join(draftsDir, draftId);
      const diffFile = path.join(draftDir, 'diff.json');
      try {
        if (!isRealPath(realProjectRoot, projectRoot, draftDir) || !fs.lstatSync(diffFile).isFile()) continue;
        const metadata = JSON.parse(fs.readFileSync(diffFile, 'utf8')) as { generatedAt?: unknown } | null;
        if (typeof metadata?.generatedAt !== 'string') continue;
        if (Date.parse(metadata.generatedAt) <= cutoff) {
          fs.rmSync(draftDir, { recursive: true, force: true });
        }
      } catch {
        // A missing, unreadable or malformed draft can be retried on the next sweep.
      }
    }
  }
}

export function startPrdGitDraftCleanup(listProjectRoots: () => string[]): () => void {
  const sweep = () => {
    const cutoff = Date.now() - PRD_GIT_DRAFT_MAX_AGE;
    for (const root of new Set(listProjectRoots().map((root) => path.resolve(root)))) {
      cleanProjectDrafts(root, cutoff);
    }
  };
  sweep();
  const timer = setInterval(sweep, day);
  timer.unref();
  return () => clearInterval(timer);
}
