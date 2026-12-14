import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { execGit } from './managementApi.git.ts';
import { recordingHistory, recordingStamp } from './gitRecording.ts';
import { effectiveDiff } from './prdGitEffective.ts';
import archiver from 'archiver';
import { PRD_GIT_DIR, prdGitPageTitles, type PrdGitDraft, type PrdGitLedger, type PrdGitPage } from '../common/prdGit.ts';
import type { PagePrdRecords } from '../common/pagePrdRecords.ts';
import { buildExportHtmlStaticFiles, type ExportHtmlOptions } from './exportHtmlArchive.ts';
import { readJsonBody, sendFile, sendJson } from './http.ts';
import { isResolvedProjectPathSafe } from './managementApi.projectRegistry.ts';
import { PRD_GIT_DRAFT_MAX_AGE } from './prdGitDraftCleanup.ts';
import { diffPrdSnapshots } from './prdGitDiff.ts';
import { diffReleaseSource, readReleaseSource } from './prdGitSource.ts';
import { readReleaseRecord, releaseRecordTemplate } from './prdGitRecord.ts';
import { findInitialPrototypeCommit, PrdGitError, prdGitPrototypeDir, readReleaseDocuments, requireCleanReleaseHead, withReleaseWorktree } from './prdGitWorkspace.ts';

interface Context {
  projectRoot: string;
  sourceFile: string;
  prototypeId: string;
  targetPath: string;
  exportOptions: ExportHtmlOptions;
  attachment: (fileName: string) => string;
}

function currentPrdReferences(records: PagePrdRecords) {
  return Object.fromEntries(Object.entries(records).map(([pageId, { path, missing }]) => [pageId, { path, missing }]));
}

const activePublishes = new Set<string>();
const validId = /^[a-f0-9]{64}$/u;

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
  const dir = prdGitPrototypeDir(projectRoot, prototypeId);
  const filePath = path.join(dir, 'git.json');
  const legacyPath = path.join(prototypeDir, PRD_GIT_DIR, prototypeId, 'git.json');
  const relativePrototype = path.relative(projectRoot, prototypeDir).split(path.sep).join('/');
  const relativeEntry = path.relative(projectRoot, sourceFile);
  const action = url.searchParams.get('action');
  const includeSource = url.searchParams.get('includeSource') === '1';
  const id = url.searchParams.get('id') ?? '';
  const lockKey = filePath.toLowerCase();
  let availableBases: PrdGitDraft['bases'];
  const advancing = action === 'advance';
  const publishing = (action === 'publish' || advancing) && req.method === 'POST';
  if (publishing && activePublishes.has(lockKey)) {
    sendJson(res, { error: '当前原型正在打包，请稍后重试' }, { status: 409 });
    return;
  }
  if (publishing) activePublishes.add(lockKey);
  try {
    if (![filePath, legacyPath, dir].every((file) => isResolvedProjectPathSafe(projectRoot, file))) {
      throw new PrdGitError('版本记录路径无效');
    }
    if (action === 'download' && req.method === 'GET') {
      if (activePublishes.has(lockKey)) throw new PrdGitError('当前原型正在打包，请稍后重试', 409);
      if (!validId.test(id)) throw new PrdGitError('导出编号无效');
      const artifact = path.join(dir, id + '.zip');
      if (!isResolvedProjectPathSafe(projectRoot, artifact) || !fs.existsSync(artifact)) {
        throw new PrdGitError('导出包不存在，请重新打开导出弹窗', 404);
      }
      res.setHeader('Content-Disposition', attachment(prototypeId + '-html.zip'));
      if (!sendFile(res, artifact, { cacheControl: 'no-store' })) {
        throw new PrdGitError('导出包不可读取', 404);
      }
      return;
    }

    const stored = (readJson(filePath) ?? readJson(legacyPath)) as PrdGitLedger | undefined;
    if (stored !== undefined && (!stored || stored.schemaVersion !== 1 || stored.prototypeId !== prototypeId
      || !Array.isArray(stored.releases) || !stored.baseline || typeof stored.baseline !== 'object')) {
      throw new PrdGitError('正式版本记录格式或原型归属无效，请检查 ' + filePath);
    }
    const ledger: PrdGitLedger = stored ?? { schemaVersion: 1, prototypeId, baseline: {}, releases: [] };
    if (action === 'history' && req.method === 'GET') {
      const { records, documentTitles } = readReleaseDocuments(projectRoot, prototypeDir);
      sendJson(res, { filePath: fs.existsSync(filePath) || !stored ? filePath : legacyPath,
        releases: ledger.releases.map(release => ({ ...release, commits: ledger.scopes?.[release.id] })),
        currentPrds: currentPrdReferences(records), documentTitles });
      return;
    }
    if (!((action === 'prepare' && req.method === 'POST') || (action === 'refresh' && req.method === 'GET')
      || publishing)) {
      throw new PrdGitError('版本操作无效', 405);
    }
    const commitHash = await requireCleanReleaseHead(projectRoot, relativePrototype);
    const latest = ledger.releases.at(-1);
    const existingRelease = latest?.commitHash === commitHash ? latest : undefined;
    const alreadyReleased = Boolean(existingRelease);
    const previousId = latest?.id ?? null;
    const mode = url.searchParams.get('mode') ?? 'summary';
    if (mode !== 'summary' && mode !== 'direct') throw new PrdGitError('发布方式无效');
    const direct = mode === 'direct';
    const previousCommitHash = latest?.commitHash;
    const first = !latest;
    const selectedBase = url.searchParams.get('base') || undefined;
    const savedPreviousPrds = Boolean(latest && !previousCommitHash && !ledger.silentBase);
    const base = direct ? undefined : ledger.silentBase ?? previousCommitHash ?? selectedBase
      ?? (first ? undefined : await findInitialPrototypeCommit(projectRoot, commitHash, relativeEntry));
    const stamp = direct ? '' : recordingStamp(projectRoot);
    const readSnapshot = (commit: string) => withReleaseWorktree(projectRoot, commit, async (checkout) => ({
      ...readReleaseDocuments(checkout, path.join(checkout, relativePrototype)),
      source: await readReleaseSource(checkout, relativeEntry, relativePrototype, commit),
    }));
    const snapshot = await readSnapshot(commitHash);
    const extraPaths = Object.values(snapshot.records)
      .map(({ path }) => path).filter(file => !file.startsWith(relativePrototype + '/'));
    for (const file of snapshot.source.files.keys()) {
      if (!file.startsWith(relativePrototype + '/')) extraPaths.push(file);
    }
    const history = direct ? [] : await recordingHistory(projectRoot, prototypeId, commitHash, [relativePrototype, ...extraPaths]);
    const firstSource = first && !direct && extraPaths.length ? await findInitialPrototypeCommit(projectRoot, commitHash, relativeEntry) : undefined;
    if (firstSource) {
      const initialIndex = history.findIndex(row => row.hash === firstSource);
      if (initialIndex >= 0) history.splice(initialIndex + 1);
    }
    const bases = first && !ledger.silentBase && !direct ? history : undefined;
    availableBases = bases;
    if (selectedBase && !bases?.some(row => row.hash === selectedBase)) {
      throw new PrdGitError('首次比较起点已失效，请重新读取差异。', 409);
    }
    const lineage = base ? (await execGit(['rev-list', '--first-parent', commitHash], projectRoot)).stdout.trim().split(/\s+/u) : [];
    // A restored or detached older revision can still be compared to the published snapshot.
    const pendingHashes = base && new Set(lineage.includes(base) ? lineage.slice(0, lineage.indexOf(base))
      : (await execGit(['rev-list', '--first-parent', commitHash, '^' + base], projectRoot)
        .catch(() => { throw new PrdGitError('读取差异比较基线失败，请确认其提交仍在本项目 Git 中。', 409); })).stdout.trim().split(/\s+/u));
    const commits = history.filter(row => !pendingHashes || pendingHashes.has(row.hash)).reverse();
    const start = commits.findIndex(row => row.record);
    const steps = commits.slice(start < 0 ? commits.length : start);
    const comparisonCommitHash = (start < 0 ? commits.at(-1) : commits[start - 1])?.hash ?? base;
    const initialBaseline = first && !direct && !comparisonCommitHash ? 'empty' : undefined;
    const filtered = commits.some(row => !row.record);
    const mixed = steps.some(row => !row.record);
    if (filtered && savedPreviousPrds) throw new PrdGitError('旧版记录没有提交号，无法核对忽略范围。请恢复计入后再发布。', 409);
    const releaseId = existingRelease ? existingRelease.id
      : createHash('sha256').update(JSON.stringify([previousId, commitHash])).digest('hex');
    const contextId = createHash('sha256').update(JSON.stringify([releaseId, includeSource, previousCommitHash, comparisonCommitHash, initialBaseline, base, commits, stamp])).digest('hex');
    const directId = createHash('sha256').update(JSON.stringify([prototypeId, commitHash, previousId, includeSource, mode])).digest('hex');
    const draftId = direct ? directId : action === 'prepare'
      ? createHash('sha256').update(randomUUID()).digest('hex') : id;
    if (publishing && !direct && alreadyReleased) {
      throw new PrdGitError('该 Git 提交已发布，请从版本历史查看。', 409);
    }
    if (action !== 'prepare' && (!validId.test(id) || id !== draftId)) {
      throw new PrdGitError('Git 提交或发布基线已变更，请重新读取差异并确认。', 409);
    }

    let before: Pick<typeof snapshot, 'records' | 'documentTitles'> & { source?: typeof snapshot.source } = snapshot;
    if (!direct && !alreadyReleased) {
      if (!comparisonCommitHash) {
        before = { records: {}, documentTitles: {} };
      } else if (comparisonCommitHash && comparisonCommitHash !== commitHash) {
        before = await readSnapshot(comparisonCommitHash).catch((error: unknown) => {
          throw new PrdGitError('读取差异比较基线失败，请确认其提交仍在本项目 Git 中。' + (error instanceof Error ? ' ' + error.message : ''), 409);
        });
      }
      if (savedPreviousPrds) before = { ...before, records: ledger.baseline };
    }
    const snapshots = [];
    if (mixed) {
      for (const [index, step] of steps.entries()) {
        // Consecutive commits with the same flag contribute only their net difference.
        if (steps[index + 1]?.record === step.record) continue;
        const state = step.hash === steps.at(-1)?.hash ? snapshot : await readSnapshot(step.hash);
        snapshots.push({ ...step, ...state });
      }
    }
    const { changes, files, prototypeChanges } = direct ? { changes: [], files: [], prototypeChanges: [] }
      : mixed ? effectiveDiff(before, snapshots)
      : { changes: diffPrdSnapshots(before.records, snapshot.records), ...diffReleaseSource(before.source, snapshot.source) };
    const externalPrdPaths = [...new Set(Object.values(snapshot.records).map(({ path }) => path))]
      .filter((file) => !file.startsWith(relativePrototype + '/'));
    await requireCleanReleaseHead(projectRoot, relativePrototype, commitHash, externalPrdPaths);
    const missing = Object.values(snapshot.records).find((entry) => entry.missing);
    if (missing) throw new PrdGitError('提交中的需求文件缺失：' + missing.path);
    const prototypeName = snapshot.source.name ?? prototypeId;
    const noChanges = !direct && !alreadyReleased && (Boolean(comparisonCommitHash) || filtered)
      && changes.length === 0 && prototypeChanges.length === 0
      && (filtered || (files.length === 0 && before.source?.name === snapshot.source.name));
    const canAdvance = noChanges && commitHash !== (ledger.silentBase ?? previousCommitHash)
      && (filtered || !!selectedBase || commits.length > 0);
    const verifyScope = () => {
      if (!direct && stamp !== recordingStamp(projectRoot)) throw new PrdGitError('记录属性已变化，请重新读取差异。', 409);
    };
    verifyScope();
    const needsSummary = !direct && !alreadyReleased && !noChanges;
    const pages: PrdGitPage[] = [...snapshot.source.pages.values()].map(({ id, title, group }) => ({ id, title, group }));
    const currentTitles = prdGitPageTitles(pages);
    const previousTitles = new Map([
      ...ledger.releases.flatMap((release) => Object.entries(release.pageTitles ?? {})),
      ...prdGitPageTitles([...(before.source?.pages.values() ?? [])]),
    ]);
    for (const [key, title] of Object.entries(before.documentTitles)) snapshot.documentTitles[key] ??= title;
    const affectedPages = new Set([
      ...(initialBaseline ? [...pages.map(({ id }) => id), ...Object.keys(snapshot.records)] : []),
      ...changes.map(({ pageId }) => pageId), ...prototypeChanges.map(({ pageId }) => pageId),
    ]);
    const pageTitles = Object.fromEntries([...affectedPages].map((pageId) =>
      [pageId, snapshot.documentTitles[pageId] || currentTitles.get(pageId) || previousTitles.get(pageId) || pageId]));
    const changedDocumentFiles = changes.flatMap(({ pageId }) => [before.records[pageId]?.path, snapshot.records[pageId]?.path]
      .filter((file): file is string => !!file));
    const releaseFiles = [...new Set([...files, ...changedDocumentFiles])].sort();

    const draftDir = path.join(dir, 'drafts', draftId);
    const diffFile = path.join(draftDir, 'diff.json');
    const summaryFile = path.join(draftDir, 'summary.json');
    if (!direct && ![diffFile, summaryFile].every((file) => isResolvedProjectPathSafe(projectRoot, file))) {
      throw new PrdGitError('草稿路径无效');
    }
    const storedDraft = (direct || action === 'prepare' ? undefined : readJson(diffFile)) as
      { id?: string; generatedAt?: string; contextId?: string; prototypeId?: string } | undefined;
    if (!direct && action !== 'prepare' && (!storedDraft || storedDraft.prototypeId !== prototypeId
      || (storedDraft.contextId ?? storedDraft.id) !== contextId
      || Date.now() - Date.parse(storedDraft.generatedAt ?? '') >= PRD_GIT_DRAFT_MAX_AGE)) {
      throw new PrdGitError('草稿或发布基线已过期，请重新读取差异。', 409);
    }
    const preparedAt = storedDraft?.id === draftId && typeof storedDraft.generatedAt === 'string' ? storedDraft.generatedAt : undefined;
    const generatedAt = preparedAt ?? new Date().toISOString();
    const template = releaseRecordTemplate(draftId, prototypeId, prototypeName, generatedAt, commitHash,
      comparisonCommitHash, changes, prototypeChanges, pageTitles);
    if (advancing) {
      const body = await readJsonBody(req);
      if (!canAdvance || !preparedAt || body?.id !== draftId || body?.confirm !== true) {
        throw new PrdGitError('无法更新比较起点，请重新读取差异。', 409);
      }
      verifyScope();
      fs.mkdirSync(dir, { recursive: true });
      writeAtomic(filePath, { ...ledger, silentBase: commitHash,
        silentHistory: [...(ledger.silentHistory ?? []), { hash: commitHash, at: generatedAt }] });
      sendJson(res, { commitHash });
      return;
    }
    if (!publishing) {
      if (action === 'prepare' && (needsSummary || canAdvance)) {
        fs.mkdirSync(draftDir, { recursive: true });
        writeAtomic(diffFile, { id: draftId, contextId, first, prototypeId, prototypeName, generatedAt, previousId, commitHash, previousCommitHash,
          comparisonCommitHash, initialBaseline,
          changes, prototypeChanges, files: releaseFiles, pageTitles,
          ...(filtered ? { selectedSourceCommits: steps.filter(row => row.record).map(row => row.hash) }
            : { documents: snapshot.records }),
          previousDocumentPaths: Object.fromEntries(Object.entries(before.records).map(([key, { path }]) => [key, path])),
          ...(savedPreviousPrds ? { previousDocuments: before.records } : {}) });
      }
      const draft: PrdGitDraft = {
        id: draftId, first, commitHash, previousCommitHash, comparisonCommitHash, changes, files: releaseFiles, needsSummary, prototypeChanges,
        initialBaseline, commits, bases, canAdvance, prototypeId,
        ...(noChanges ? { noChanges } : {}),
        ...(needsSummary ? { recordPath: summaryFile } : {}),
        filePath, releases: ledger.releases, currentPrds: currentPrdReferences(snapshot.records),
        documentTitles: snapshot.documentTitles,
        prompt: needsSummary ? [
          '根据固定的 Git 提交和程序计算的实际差异，为当前 Axhub Make 原型起草简体中文 HTML 发布记录。',
          '项目根目录：' + projectRoot,
          '当前原型：' + prototypeName + '（' + prototypeId + '）',
          '本次 Git 提交：' + commitHash,
          '差异比较基线：' + (initialBaseline ? '空状态'
            : comparisonCommitHash !== previousCommitHash && !savedPreviousPrds ? '指定比较起点 ' + comparisonCommitHash
            : previousCommitHash ? '上次正式发布的 Git 提交 ' + previousCommitHash
            : '旧版正式记录的 PRD 快照，原型源码以首次入库 Git 提交 ' + comparisonCommitHash + ' 为起点'),
          '差异及本次 PRD 快照：' + diffFile,
          filtered ? '仅按 changes 中的前后片段、prototypeChanges 及其文件说明有效变化。原型只可逐个查看 selectedSourceCommits 中的 git show --first-parent -U0 对应文件差异，不可比较整个版本范围或概括最终快照。'
            : comparisonCommitHash
            ? '使用只读 git show 和 git diff 查看固定提交中列出的原型文件，说明用户可感知的功能或交互变化。'
            : '可以用只读 git show 查看本次固定提交的原型文件。按差异文件的 prototypeChanges 和 changes 说明变化。',
          '按页面归组。每页先写原型变化，再紧跟该页 PRD 变化。原型简述只写页面行为，PRD 简述只写需求文档的实际差异；独立 PRD 写入 freeDocuments。',
          (filtered ? '仅读取有效差异片段，' : '先阅读变更前后的 PRD，') + '把同一页或同一独立文档中属于同一业务事项的差异合并为一条。字段名与字段说明合写，新加的一节及其按钮占位项合写；独立变化的业务规则分别写，条数随实际变化决定。',
          '每条用一句简洁的话说明文档改了什么。只有名称或占位时，如实说明规则待补充。比如关联类型列及其显示说明合成「补充列表中关联类型列的说明」，交互说明标题和三个按钮占位合成「在交互说明中补充启用、禁用、流程设计三个按钮条目，具体操作规则待补充」。',
          filtered ? '移除项仅根据已选差异简述，禁止摘抄原文。' : '对移除的 PRD 条目，' + (savedPreviousPrds ? '读取差异文件 previousDocuments 中的基线 Markdown'
            : '按差异比较基线读取对应 Markdown') + '，并用前后锚点定位。连续删除项按旧文档顺序对应。只写业务简述，禁止摘抄或复原删除原文。',
          (initialBaseline && !filtered ? '首发概括交付范围。' : '') + '概括共用组件的变化和影响。忽略纯排版、注释及其他原型的改动。',
          '只写入以下路径，保留提交、源码、PRD 和正式发布记录。版本名称和摘要不能为空。',
          '摘要输出路径：' + summaryFile,
          '按此三段结构写入严格 JSON。保留版本身份、页面和分类，填写版本名称、摘要和原型简述。每个页面或独立文档的 prd 数组可以归并为较少的条目，每条填写 description 和 changeIds，将其对应的原始差异 ID 写入 changeIds。每个 ID 必须在所属页面或文档内恰好使用一次。',
          'JSON 的 summary 是完整发布摘要；按主题自然分段，段间空一行。摘要较长时分成清楚的段落，内容较短时不要为了分段而凑段。发布后 JSON 的 summary 保存到正式记录字段 historySummary。',
          '写入记录文件后，聊天中另写一句更短的摘要，供用户粘贴到发布弹窗确认或修改。该短摘要保存到正式记录字段 summary，不能原样复用 JSON 中的长摘要。逐项明细留在记录文件中。',
          '输出模板：' + JSON.stringify(template),
          '写入成功后，在聊天中按以下两项回复，方便分别粘贴到 Make 发布弹窗。',
          '记录文件 ID：' + template.release.id,
          '简短摘要：另写一句更短的摘要，供发布历史概览使用。',
        ].join('\n') : '',
      };
      if (needsSummary && fs.existsSync(summaryFile)) {
        try {
          readReleaseRecord(summaryFile, template, prototypeChanges);
          draft.recordId = template.release.id;
        } catch {
          draft.agentError = 'Agent 发布记录无效，请检查 JSON、原型、提交及变更明细后刷新。';
        }
      }
      sendJson(res, draft);
      return;
    }

    if (!direct && !needsSummary) throw new PrdGitError('相对正式发布比较基线，当前原型与 PRD 没有可登记的变化。', 409);
    const body = await readJsonBody(req).catch(() => { throw new PrdGitError('发布确认请求格式无效。'); });
    if ((!direct && !preparedAt) || body?.id !== draftId) throw new PrdGitError('发布准备已过期，请重新读取差异。', 409);
    const updated: PrdGitLedger = { ...ledger, lastPublishedCommitHash: commitHash };
    if (!direct) {
      if (typeof body.recordId !== 'string' || !body.recordId.trim()) throw new PrdGitError('请输入 Agent 回复的发布记录 ID。');
      if (body.recordId !== template.release.id) throw new PrdGitError('发布记录 ID 与本次发布不匹配，请核对粘贴的 ID。');
      if (!fs.existsSync(summaryFile)) throw new PrdGitError('未找到发布记录文件，请让 Agent 按提示词写入后再确认。');
      if (typeof body.summary !== 'string' || !body.summary.trim() || body.summary.length > 4000) {
        throw new PrdGitError('请输入 1 至 4000 字的发布摘要。');
      }
      let record: ReturnType<typeof readReleaseRecord>;
      try {
        record = readReleaseRecord(summaryFile, template, prototypeChanges);
      } catch (error) {
        if (error instanceof PrdGitError) throw error;
        throw new PrdGitError('发布记录文件不可读取或 JSON 格式无效，请重新生成。');
      }
      delete updated.silentBase;
      updated.scopes = { ...ledger.scopes, [releaseId]: commits.map(({ hash, message, record }) => ({ hash, message, record })) };
      updated.releases = [...ledger.releases, {
        id: releaseId, previousId, publishedAt: new Date().toISOString(), first, changes, comparisonCommitHash,
        ...record, historySummary: record.summary, summary: body.summary.trim(), prototypeName, commitHash, files: releaseFiles, pageTitles,
      }];
    }
    await requireCleanReleaseHead(projectRoot, relativePrototype, commitHash, externalPrdPaths);
    fs.mkdirSync(dir, { recursive: true });
    const artifactId = direct ? createHash('sha256').update(randomUUID()).digest('hex') : draftId;
    const artifact = path.join(dir, artifactId + '.zip');
    const pending = artifact + '.' + randomUUID() + '.tmp';
    try {
      await withReleaseWorktree(projectRoot, commitHash, async (checkout) => {
        const mediaRoot = exportOptions.mediaRoot && path.resolve(checkout, path.relative(projectRoot, exportOptions.mediaRoot));
        await writeArchive(pending, {
          ...exportOptions, projectRoot: checkout, sourceFile: path.join(checkout, relativeEntry), mediaRoot, includeSource,
          prdGit: { packageCommit: commitHash, ledger: updated, records: snapshot.pages, documents: snapshot.records, targetPath, pages },
        });
      }, true);
      await requireCleanReleaseHead(projectRoot, relativePrototype, commitHash, externalPrdPaths);
      verifyScope();
      fs.renameSync(pending, artifact);
      try {
        if (!direct || ledger.lastPublishedCommitHash !== commitHash) writeAtomic(filePath, updated);
      } catch (error) {
        fs.rmSync(artifact, { force: true });
        throw error;
      }
    } finally {
      fs.rmSync(pending, { force: true });
    }
    sendJson(res, { id: artifactId, releases: updated.releases });
  } catch (error) {
    sendJson(res, { error: error instanceof Error ? error.message : '版本操作失败', bases: availableBases }, {
      status: error instanceof PrdGitError ? error.status : 500,
    });
  } finally {
    if (publishing) activePublishes.delete(lockKey);
  }
}
