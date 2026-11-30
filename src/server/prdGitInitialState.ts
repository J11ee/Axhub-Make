import fs from 'node:fs';
import path from 'node:path';
import { deserialize, serialize } from 'node:v8';
import type { PagePrdRecords } from '../common/pagePrdRecords.ts';
import { isResolvedProjectPathSafe } from './managementApi.projectRegistry.ts';
import { getProjectExportsDir } from './projectCore/paths.ts';
import type { readReleaseSource } from './prdGitSource.ts';
import { PrdGitError } from './prdGitWorkspace.ts';

export interface ReleaseComparisonState {
  records: PagePrdRecords;
  documentTitles: Record<string, string>;
  source?: Awaited<ReturnType<typeof readReleaseSource>>;
}

type InitialState = { kind: 'empty' } | { kind: 'copy'; snapshot: ReleaseComparisonState };
const fileName = 'initial-v1.snapshot';

export function prdGitPrototypeDir(projectRoot: string, prototypeId: string): string {
  return path.join(getProjectExportsDir(projectRoot), 'prd-git', prototypeId);
}

export function savePrdGitInitialState(projectRoot: string, prototypeId: string, state: InitialState): () => void {
  const dir = prdGitPrototypeDir(projectRoot, prototypeId);
  const file = path.join(dir, fileName);
  if (!isResolvedProjectPathSafe(projectRoot, dir)) throw new PrdGitError('首发基线目录无效');
  const content = serialize(state);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.mkdirSync(dir);
  const undo = () => {
    fs.rmSync(file, { force: true });
    fs.rmdirSync(dir);
  };
  try {
    fs.writeFileSync(file, content, { flag: 'wx' });
  } catch (error) {
    undo();
    throw error;
  }
  return undo;
}

export function readPrdGitInitialState(projectRoot: string, prototypeId: string): InitialState | undefined {
  const file = path.join(prdGitPrototypeDir(projectRoot, prototypeId), fileName);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  try {
    if (!stat.isFile() || !isResolvedProjectPathSafe(projectRoot, file)) throw new Error('首发基线路径无效');
    const state = deserialize(fs.readFileSync(file)) as InitialState;
    if (state?.kind === 'empty' || (state?.kind === 'copy' && state.snapshot?.records && state.snapshot.documentTitles)) return state;
  } catch (error) {
    throw new PrdGitError('无法读取原型首发基线。' + (error instanceof Error ? ' ' + error.message : ''), 409);
  }
  throw new PrdGitError('原型首发基线格式无效。', 409);
}
