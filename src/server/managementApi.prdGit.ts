import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import archiver from 'archiver';
import { PRD_GIT_DIR, prdGitPageTitles, type PrdGitDraft, type PrdGitLedger, type PrdGitPage, type PrdGitSummary } from '../common/prdGit.ts';
import type { PagePrdRecords } from '../common/pagePrdRecords.ts';
import { buildExportHtmlStaticFiles, type ExportHtmlOptions } from './exportHtmlArchive.ts';
import { readJsonBody, sendFile, sendJson } from './http.ts';
import { isResolvedProjectPathSafe } from './managementApi.projectRegistry.ts';
import { getProjectExportsDir } from './projectCore/paths.ts';
import { diffPrdSnapshots } from './prdGitDiff.ts';
import { createPrototypePagePrdStore } from './prototypePagePrds.ts';

interface Context {
  projectRoot: string;
  sourceFile: string;
  prototypeId: string;
  targetPath: string;
  pages?: PrdGitPage[];
  exportOptions: ExportHtmlOptions;
  attachment: (fileName: string) => string;
}

function readPageList(body: unknown, fallback: PrdGitPage[] | undefined) {
  const pages = (body as { pages?: unknown }).pages;
  if (!Array.isArray(pages)) return fallback;
  return pages.flatMap((page): PrdGitPage[] => {
    if (typeof page?.id !== 'string' || !page.id.trim() || typeof page.title !== 'string' || !page.title.trim()) return [];
    const group = typeof page.group === 'string' ? page.group.trim() : '';
    return [{ id: page.id.trim(), title: page.title.trim(), ...(group ? { group } : {}) }];
  });
}

function currentPrdReferences(records: PagePrdRecords) {
  return Object.fromEntries(Object.entries(records).map(([pageId, { path, missing }]) => [pageId, { path, missing }]));
}

const activePublishes = new Set<string>();
const validId = /^[a-f0-9]{64}$/u;

class PrdGitError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function readJson(file: string): unknown {
  if (!fs.existsSync(file)) return undefined;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function jsonText(value: unknown): string {
  return JSON.stringify(value, null, 2) + '\n';
}

function writeAtomic(file: string, value: unknown) {
  const pending = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(pending, jsonText(value), { flag: 'wx' });
    fs.renameSync(pending, file);
  } finally {
    fs.rmSync(pending, { force: true });
  }
}

function textSummary(value: unknown, ids: Set<string>, draftId: string): PrdGitSummary {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new PrdGitError('摘要格式无效');
  }
  const { id, summary, descriptions = {} } = value as Record<string, unknown>;
  if (id !== draftId || typeof summary !== 'string' || summary.length > 4000
    || typeof descriptions !== 'object' || descriptions === null || Array.isArray(descriptions)) {
    throw new PrdGitError('草稿无效或已过期，请重新生成摘要');
  }
  const entries = Object.entries(descriptions);
  if (entries.some(([key, text]) => !ids.has(key) || typeof text !== 'string' || text.length > 2000)) {
    throw new PrdGitError('摘要包含未知变更 ID 或文本过长');
  }
  return { summary: summary.trim(), descriptions: Object.fromEntries(entries.map(([key, value]) => [key, (value as string).trim()])) };
}

async function writeArchive(file: string, options: ExportHtmlOptions) {
  const files = await buildExportHtmlStaticFiles(options);
  const archive = archiver('zip', { zlib: { level: 6 } });
  const output = fs.createWriteStream(file, { flags: 'wx' });
  const completed = finished(output);
  archive.once('error', (error) => output.destroy(error));
  output.once('error', () => { archive.abort(); });
  archive.pipe(output);
  for (const item of files) archive.append(item.body, { name: item.path });
  await Promise.all([archive.finalize(), completed]);
}

export async function handlePrdGit(req: IncomingMessage, res: ServerResponse, url: URL, context: Context) {
  const { projectRoot, sourceFile, prototypeId, targetPath, exportOptions, attachment } = context;
  const prototypeDir = path.dirname(sourceFile);
  const dir = path.join(prototypeDir, PRD_GIT_DIR, prototypeId);
  const filePath = path.join(dir, 'git.json');
  const packageDir = path.join(getProjectExportsDir(projectRoot), 'prd-git', prototypeId);
  const action = url.searchParams.get('action');
  const includeSource = url.searchParams.get('includeSource') === '1';
  const id = url.searchParams.get('id') ?? '';
  const lockKey = filePath.toLowerCase();
  try {
    if (![filePath, packageDir].every((file) => isResolvedProjectPathSafe(projectRoot, file))) {
      throw new PrdGitError('版本记录路径无效');
    }
    if (action === 'download' && req.method === 'GET') {
      if (activePublishes.has(lockKey)) throw new PrdGitError('当前原型正在打包，请稍后重试', 409);
      if (!validId.test(id)) throw new PrdGitError('导出编号无效');
      const artifact = path.join(packageDir, id + '.zip');
      if (!isResolvedProjectPathSafe(projectRoot, artifact) || !fs.existsSync(artifact)) {
        throw new PrdGitError('导出包不存在，请重新打开导出弹窗', 404);
      }
      res.setHeader('Content-Disposition', attachment(prototypeId + '-html.zip'));
      if (!sendFile(res, artifact, { cacheControl: 'no-store' })) {
        throw new PrdGitError('导出包不可读取', 404);
      }
      return;
    }

    const stored = readJson(filePath) as PrdGitLedger | undefined;
    if (stored !== undefined && (!stored || stored.schemaVersion !== 1 || stored.prototypeId !== prototypeId
      || !Array.isArray(stored.releases) || !stored.baseline || typeof stored.baseline !== 'object')) {
      throw new PrdGitError('正式版本记录格式或原型归属无效，请检查 ' + filePath);
    }
    const ledger: PrdGitLedger = stored ?? { schemaVersion: 1, prototypeId, baseline: {}, releases: [] };
    if (action === 'history' && req.method === 'GET') {
      const currentPrds = currentPrdReferences(createPrototypePagePrdStore(projectRoot, prototypeDir).list());
      sendJson(res, { filePath, releases: ledger.releases, currentPrds });
      return;
    }
    if (!((action === 'prepare' && req.method === 'POST') || (action === 'refresh' && req.method === 'GET')
      || (action === 'publish' && req.method === 'POST'))) {
      throw new PrdGitError('版本操作无效', 405);
    }
    if (action === 'publish' && validId.test(id) && ledger.releases.some((release) => release.id === id)
      && fs.existsSync(path.join(packageDir, id + '.zip'))) {
      sendJson(res, { id, releases: ledger.releases });
      return;
    }

    const snapshot: PagePrdRecords = Object.fromEntries(
      Object.entries(createPrototypePagePrdStore(projectRoot, prototypeDir).list()).sort(([a], [b]) => a.localeCompare(b)),
    );
    const missing = Object.values(snapshot).find((entry) => entry.missing);
    if (missing) throw new PrdGitError('已绑定的需求文件缺失：' + missing.path);
    const previousId = ledger.releases.at(-1)?.id ?? null;
    const draftId = createHash('sha256').update(JSON.stringify([previousId, snapshot, includeSource])).digest('hex');
    if (action !== 'prepare' && id !== draftId) {
      throw new PrdGitError('PRD 或发布基线已变动，请重新读取差异并确认', 409);
    }
    const first = previousId === null;
    const changes = first ? [] : diffPrdSnapshots(ledger.baseline, snapshot);
    const ids = new Set(changes.map((change) => change.id));
    const draftDir = path.join(dir, 'drafts', draftId);
    const diffFile = path.join(draftDir, 'diff.json');
    const summaryFile = path.join(draftDir, 'summary.json');
    if (![diffFile, summaryFile].every((file) => isResolvedProjectPathSafe(projectRoot, file))) {
      throw new PrdGitError('草稿路径无效');
    }
    if (action !== 'publish') {
      const docs = Object.fromEntries(Object.entries(snapshot).map(([pageId, record]) => [pageId, path.resolve(projectRoot, record.path)]));
      if (action === 'prepare' && (first || changes.length)) {
        fs.mkdirSync(draftDir, { recursive: true });
        writeAtomic(diffFile, { id: draftId, first, previousId, changes, pages: snapshot });
      }
      const draft: PrdGitDraft = {
        id: draftId, first, changes, filePath, releases: ledger.releases, currentPrds: currentPrdReferences(snapshot),
        prompt: (first || changes.length) ? [
          '为 Axhub Make 的本次页面 PRD 发布起草摘要，只使用给出的项目资料。',
          '项目根目录：' + projectRoot,
          '原型目录：' + prototypeDir,
          '已绑定 PRD（页面 ID 对应绝对路径）：',
          ...Object.entries(docs).map(([pageId, file]) => pageId + ' → ' + file),
          '正式发布记录（首发可能尚不存在）：' + filePath,
          '本次已保存快照与系统计算的差异：' + diffFile,
          '可在项目 Git 仓库中对相关 PRD 路径只读使用 git log、git diff。以正式发布基线和本次差异为准。',
          '用简体中文概括本次业务变化。严格按差异文件中的变更 ID 写简述，不更改类型、页面关联、定位或历史。首发只写整体摘要。',
          '只写入下列摘要文件，不修改 PRD、源码、正式发布记录，不执行 git add、git commit、git push。',
          '摘要输出路径：' + summaryFile,
          '输出严格 JSON，格式为 ' + JSON.stringify({ id: draftId, summary: '本次发布摘要', descriptions: Object.fromEntries(changes.map((change) => [change.id, '简述'])) }),
        ].join('\n') : '',
      };
      try {
        const candidate = readJson(summaryFile);
        if (candidate !== undefined) draft.agentSummary = textSummary(candidate, ids, draftId);
      } catch {
        draft.agentError = 'Agent 草稿无效，请检查 JSON、草稿 ID 和变更 ID 后刷新';
      }
      sendJson(res, draft);
      return;
    }

    if (activePublishes.has(lockKey)) throw new PrdGitError('当前原型正在打包，请稍后重试', 409);
    activePublishes.add(lockKey);
    try {
      const body = await readJsonBody(req);
      const summary = textSummary(body, ids, draftId);
      const pages = readPageList(body, context.pages);
      const recordsRelease = first || changes.length > 0;
      if (recordsRelease && !summary.summary) throw new PrdGitError('请填写发布摘要');
      fs.mkdirSync(packageDir, { recursive: true });
      const artifact = path.join(packageDir, draftId + '.zip');
      const pending = artifact + '.' + randomUUID() + '.tmp';
      const currentTitles = prdGitPageTitles(pages);
      const previousTitles = new Map(ledger.releases.flatMap((release) => Object.entries(release.pageTitles ?? {})));
      const affectedPages = new Set(first ? Object.keys(snapshot) : changes.map(({ pageId }) => pageId));
      const pageTitles = Object.fromEntries([...affectedPages].flatMap((pageId) => {
        const title = currentTitles.get(pageId) || previousTitles.get(pageId);
        return title ? [[pageId, title]] : [];
      }));
      const updated: PrdGitLedger = recordsRelease ? {
        ...ledger, baseline: snapshot,
        releases: [...ledger.releases, {
          id: draftId, previousId, publishedAt: new Date().toISOString(), first, changes, ...summary,
          ...(Object.keys(pageTitles).length ? { pageTitles } : {}),
        }],
      } : ledger;
      try {
        // The ZIP is complete before advancing the baseline. A failed ledger write can be retried with this same draft.
        await writeArchive(pending, { ...exportOptions, includeSource, prdGit: { ledger: updated, records: snapshot, targetPath, pages } });
        fs.renameSync(pending, artifact);
        if (recordsRelease) {
          fs.mkdirSync(dir, { recursive: true });
          try {
            writeAtomic(filePath, updated);
          } catch (error) {
            fs.rmSync(artifact, { force: true });
            throw error;
          }
        }
      } finally {
        fs.rmSync(pending, { force: true });
      }
      sendJson(res, { id: draftId, releases: updated.releases });
    } finally {
      activePublishes.delete(lockKey);
    }
  } catch (error) {
    sendJson(res, { error: error instanceof Error ? error.message : '版本操作失败' }, {
      status: error instanceof PrdGitError ? error.status : 500,
    });
  }
}
