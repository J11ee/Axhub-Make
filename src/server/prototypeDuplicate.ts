import fs from 'node:fs';
import path from 'node:path';

import { PRD_GIT_DIR } from '../common/prdGit.ts';
import { execGit } from './managementApi.git.ts';
import { enableAnnotationForCompletedPrototype } from './managementApi.prototypeAnnotation.ts';
import { isResolvedProjectPathSafe } from './managementApi.projectRegistry.ts';
import { resolveSourceFileFromMetadata } from './managementApi.resourceLookup.ts';
import { prdGitPrototypeDir, savePrdGitInitialState } from './prdGitInitialState.ts';
import { readReleaseDocuments } from './prdGitWorkspace.ts';
import { createPrototypePagePrdStore, relocateMarkdownLinks } from './prototypePagePrds.ts';
import { isPathInside, readPrototypeSidebarTitle, type ProjectMetadata } from './projectCore/index.ts';

type MetadataStore = {
  getMetadata: () => ProjectMetadata;
  saveMetadata: (metadata: ProjectMetadata) => ProjectMetadata;
};

const portablePath = (value: string) => value.split(path.sep).join('/');
const versionDirectories = new Set(['.git', '.git-versions', PRD_GIT_DIR]);

async function hasGitHistory(projectRoot: string, prototypeDir: string): Promise<boolean> {
  try {
    const { stdout } = await execGit([
      '--literal-pathspecs', 'log', '--all', '-1', '--format=%H', '--',
      portablePath(path.relative(projectRoot, prototypeDir)),
    ], projectRoot);
    return Boolean(stdout.trim());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/not a git repository/iu.test(message)) return false;
    if (/spawn git ENOENT|failed with ENOENT/iu.test(message)) {
      for (let dir = projectRoot; ; dir = path.dirname(dir)) {
        if (fs.existsSync(path.join(dir, '.git'))) break;
        if (dir === path.dirname(dir)) return false;
      }
      throw new Error('当前项目有 Git 记录，请恢复 Git 后再复制原型。', { cause: error });
    }
    throw new Error('无法核对副本的 Git 历史，请重试。', { cause: error });
  }
}

export async function duplicatePrototype(projectRoot: string, prototypesDir: string, store: MetadataStore, sourceId: string) {
  let metadata = store.getMetadata();
  const source = metadata.resources.prototypes.find((entry) => entry.id === sourceId || entry.name === sourceId);
  const sourceDir = path.join(prototypesDir, sourceId);
  if (!source || !isResolvedProjectPathSafe(projectRoot, sourceDir) || !fs.lstatSync(sourceDir, { throwIfNoEntry: false })?.isDirectory()) {
    return null;
  }
  const records = Object.entries(createPrototypePagePrdStore(projectRoot, sourceDir).list());
  const missing = records.find(([, record]) => record.missing);
  if (missing) throw new Error(`需求文件不存在：${missing[1].path}`);

  const sidebarTitle = readPrototypeSidebarTitle(projectRoot, sourceId);
  const generatedTitle = sourceId.replace(/[-_]+/gu, ' ').replace(/\s+/gu, ' ').trim();
  const baseTitle = sidebarTitle && sidebarTitle !== sourceId && sidebarTitle !== generatedTitle
    ? sidebarTitle
    : source.title || sourceId;
  const standardLocation = portablePath(path.relative(projectRoot, prototypesDir)) === 'src/prototypes';
  const releaseSource = standardLocation ? await import('./prdGitSource.ts') : undefined;
  let id: string;
  let title: string;
  let targetDir: string;
  for (let number = 1; ; number += 1) {
    id = number === 1 ? `${sourceId}-copy` : `${sourceId}-copy${number}`;
    title = number === 1 ? `${baseTitle}（副本）` : `${baseTitle}（副本 ${number}）`;
    targetDir = path.join(prototypesDir, id);
    const isOccupied = () => metadata.resources.prototypes.some((entry) =>
      entry.id.toLowerCase() === id.toLowerCase() || entry.name.toLowerCase() === id.toLowerCase() || entry.title === title)
      || fs.lstatSync(targetDir, { throwIfNoEntry: false })
      || fs.lstatSync(prdGitPrototypeDir(projectRoot, id), { throwIfNoEntry: false });
    if (isOccupied() || await hasGitHistory(projectRoot, targetDir)) continue;
    metadata = store.getMetadata();
    if (isOccupied()) continue;
    fs.mkdirSync(targetDir);
    break;
  }

  let undoInitialState: (() => void) | undefined;
  try {
    fs.cpSync(sourceDir, targetDir, {
      recursive: true,
      force: false,
      errorOnExist: true,
      filter: (file) => {
        if (versionDirectories.has(path.basename(file).toLowerCase())) return false;
        if (fs.lstatSync(file).isSymbolicLink()) {
          throw new Error(`原型包含无法独立复制的符号链接：${portablePath(path.relative(sourceDir, file))}`);
        }
        return file !== path.join(sourceDir, '.page-prds.json') && file !== path.join(sourceDir, '.page-prds.json.tmp');
      },
    });
    const targetPrds = createPrototypePagePrdStore(projectRoot, targetDir);
    for (const [pageId, record] of records) {
      const sourceFile = path.resolve(projectRoot, record.path);
      if (isPathInside(sourceDir, sourceFile)) {
        const targetFile = path.join(targetDir, path.relative(sourceDir, sourceFile));
        targetPrds.bind(pageId, portablePath(path.relative(projectRoot, targetFile)));
      } else {
        const targetFile = path.join(targetDir, 'docs', 'page-prd', pageId, path.basename(sourceFile));
        fs.mkdirSync(path.dirname(targetFile), { recursive: true });
        const content = relocateMarkdownLinks(record.content, sourceFile, targetFile, projectRoot, (referencedFile) =>
          isPathInside(sourceDir, referencedFile)
            ? path.join(targetDir, path.relative(sourceDir, referencedFile))
            : referencedFile);
        fs.writeFileSync(targetFile, content, { flag: 'wx' });
        targetPrds.bind(pageId, portablePath(path.relative(projectRoot, targetFile)));
      }
    }

    const rebase = (value: string | undefined) => {
      if (!value) return undefined;
      const absolute = path.resolve(projectRoot, value);
      if (!isPathInside(sourceDir, absolute)) return undefined;
      const target = path.join(targetDir, path.relative(sourceDir, absolute));
      return path.isAbsolute(value) ? target : portablePath(path.relative(projectRoot, target));
    };
    let annotationEnabled = false;
    try {
      annotationEnabled = enableAnnotationForCompletedPrototype(projectRoot, metadata, id);
    } catch (error) {
      console.warn(`[Axhub] 副本 ${id} 无法自动启用 PRD 标注:`, error);
    }
    if (releaseSource) {
      const context = { project: { id: metadata.project.id, root: projectRoot }, metadata };
      const sourceEntry = resolveSourceFileFromMetadata(context, 'prototypes/' + sourceId);
      const entry = (sourceEntry && rebase(sourceEntry)) || resolveSourceFileFromMetadata(context, targetDir);
      const { records, documentTitles } = readReleaseDocuments(projectRoot, targetDir);
      const relativeDir = portablePath(path.relative(projectRoot, targetDir));
      const snapshot = {
        records,
        documentTitles,
        source: entry ? releaseSource.readReleaseSourceFromFiles(projectRoot, path.relative(projectRoot, entry), relativeDir) : undefined,
      };
      undoInitialState = savePrdGitInitialState(projectRoot, id, { kind: 'copy', snapshot });
    }
    store.saveMetadata({
      ...metadata,
      resources: {
        ...metadata.resources,
        prototypes: [...metadata.resources.prototypes, {
          ...source,
          id,
          name: id,
          title,
          clientUrl: `/prototypes/${encodeURIComponent(id)}`,
          filePath: rebase(source.filePath),
          absoluteFilePath: rebase(source.absoluteFilePath),
          specFilePath: rebase(source.specFilePath),
          updatedAt: new Date().toISOString(),
        }],
      },
      navigation: { ...metadata.navigation, prototypes: [...metadata.navigation.prototypes, id] },
    });
    return annotationEnabled ? { id, title } : { id, title, annotationEnabled: false as const };
  } catch (error) {
    undoInitialState?.();
    await fs.promises.rm(targetDir, { recursive: true, force: true });
    throw error;
  }
}
