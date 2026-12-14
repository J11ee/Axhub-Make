import fs from 'node:fs';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRD_GIT_API, type PrdGitDraft, type PrdGitLedger } from '../../common/prdGit.ts';
import { writeRecording } from '../gitRecording.ts';
import { execGit } from '../managementApi.git.ts';
import { getProjectExportsDir } from '../projectCore/paths.ts';
import { diffPrdSnapshots } from '../prdGitDiff.ts';
import { cleanupProjectApiTestRoots, createTempRoot, initGitRepo, registerProject, scopeProjectApiUrl, startTestServer, writeJson, writeProjectMetadata } from './projects-api.helpers.ts';

const table = (...rows: string[]) => '# 表单字段\n\n| 字段 | 规则 |\n| --- | --- |\n' + rows.join('\n') + '\n';
const fieldRows = (count: number) => Array.from({ length: count }, (_, index) => `| 字段 ${index + 1} | 必填 |`);

function addedFieldNames({ changes }: Pick<PrdGitDraft, 'changes'>) {
  return changes.flatMap(({ kind, after }) => {
    const name = after?.cells?.[0];
    return kind === 'add' && name?.startsWith('字段 ') ? [name] : [];
  });
}

function agentRecord(draft: PrdGitDraft, summary = 'Agent 发布摘要') {
  const prefix = '输出模板：';
  const template = JSON.parse(draft.prompt.split('\n').find((line) => line.startsWith(prefix))!.slice(prefix.length));
  template.release.versionName = '正式版本';
  template.summary = summary;
  return template;
}

function releaseClient(root: string, origin: string, prototypeId: string) {
  const url = (action: string, params?: Record<string, string>) => scopeProjectApiUrl(root,
    origin + PRD_GIT_API + '?' + new URLSearchParams({ action, path: 'prototypes/' + prototypeId, ...params }));
  async function prepare(mode = 'summary'): Promise<PrdGitDraft> {
    const response = await fetch(url('prepare', { mode }), { method: 'POST' });
    const draft = await response.json();
    expect(response.status, JSON.stringify(draft)).toBe(200);
    return draft;
  }
  async function publish(draft: PrdGitDraft, mode = 'summary'): Promise<{ id: string; releases: PrdGitLedger['releases'] }> {
    const body = { id: draft.id, summary: '正式发布', recordId: '' };
    if (mode === 'summary') {
      const record = agentRecord(draft);
      writeJson(draft.recordPath!, record);
      body.recordId = record.release.id;
    }
    const response = await fetch(url('publish', { id: draft.id, mode }), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const result = await response.json();
    expect(response.status, JSON.stringify(result)).toBe(200);
    return result;
  }
  async function direct() {
    const draft = await prepare('direct');
    const result = await publish(draft, 'direct');
    const response = await fetch(url('download', { id: result.id }));
    expect(response.status).toBe(200);
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    expect(files['index.html']).toBeDefined();
    return { commitHash: draft.commitHash, ...result };
  }
  return { prepare, publish, direct, url };
}

afterEach(() => {
  vi.unstubAllEnvs();
  cleanupProjectApiTestRoots();
});

describe('page PRD release Git', () => {
  it('publishes all 14 fields of a blank prototype after multiple direct exports, including at the same commit', async () => {
    const root = createTempRoot('axhub-blank-release-');
    writeProjectMetadata(root, {
      resourceWriteTargets: { prototypes: { type: 'project-relative-path', path: 'src/prototypes' } },
    });
    fs.mkdirSync(path.join(root, 'src/prototypes'), { recursive: true });
    fs.writeFileSync(path.join(root, '.gitignore'), '.axhub/make/\n');
    await initGitRepo(root);
    vi.stubEnv('AXHUB_MAKE_PRD_GIT', '1');
    const server = await startTestServer(root);
    try {
      await registerProject(server.origin, root, path.basename(root));
      const created = await fetch(scopeProjectApiUrl(root, server.origin + '/api/prototypes/create-placeholder'), { method: 'POST' });
      const result = await created.json();
      expect(created.status, JSON.stringify(result)).toBe(201);
      const prototypeId: string = result.name;
      expect(fs.existsSync(path.join(getProjectExportsDir(root), 'prd-git', prototypeId))).toBe(false);
      const prototype = path.join(root, 'src/prototypes', prototypeId);
      fs.writeFileSync(path.join(prototype, 'index.tsx'), 'export default function Form() { return "Form"; }');
      writeJson(path.join(prototype, '.page-prds.json'), { default: `src/prototypes/${prototypeId}/form.md` });
      const client = releaseClient(root, server.origin, prototypeId);
      let directCommit: string | undefined;
      for (const count of [5, 8, 14]) {
        fs.writeFileSync(path.join(prototype, 'form.md'), table(...fieldRows(count)));
        await execGit(['add', '--', '.gitignore', `src/prototypes/${prototypeId}`], root);
        await execGit(['commit', '-m', `save ${count} fields`], root);
        const direct = await client.direct();
        expect(direct.releases).toEqual([]);
        directCommit = direct.commitHash;
      }
      const draft = await client.prepare();
      expect(draft).toMatchObject({ first: true, initialBaseline: 'empty', needsSummary: true, commitHash: directCommit,
        prototypeChanges: [{ pageId: 'default', kind: 'add' }] });
      expect(draft.comparisonCommitHash).toBeUndefined();
      expect(draft.prompt).toContain('差异比较基线：空状态');
      const { releases } = await client.publish(draft);
      expect(releases).toHaveLength(1);
      expect(addedFieldNames(releases[0])).toEqual(fieldRows(14).map((row) => row.split('|')[1].trim()));
      expect(await client.prepare()).toMatchObject({ needsSummary: false, changes: [], commitHash: directCommit });
    } finally {
      await server.close();
    }
  }, 60_000);

  it('publishes all fields of a copy from an empty baseline despite temporary exports and an old snapshot', async () => {
    const root = createTempRoot('axhub-copy-release-');
    const prototype = (id: string) => ({
      id, name: id, title: id, clientUrl: '/prototypes/' + id, filePath: `src/prototypes/${id}/index.tsx`,
    });
    const source = prototype('home');
    const deleted = prototype('home-copy');
    writeProjectMetadata(root, {
      resources: { prototypes: [source, deleted] },
      resourceWriteTargets: { prototypes: { type: 'project-relative-path', path: 'src/prototypes' } },
    });
    fs.writeFileSync(path.join(root, '.gitignore'), '.axhub/make/\n.prd-git/\n');
    await initGitRepo(root);
    fs.mkdirSync(path.dirname(path.join(root, source.filePath)), { recursive: true });
    fs.mkdirSync(path.dirname(path.join(root, deleted.filePath)), { recursive: true });
    fs.writeFileSync(path.join(root, source.filePath), 'export default function Home() { return null; }');
    fs.writeFileSync(path.join(root, deleted.filePath), 'export default function OldCopy() { return null; }');
    const sourceDoc = path.join(root, 'src/prototypes/home/form.md');
    fs.writeFileSync(sourceDoc, table(...fieldRows(9)));
    writeJson(path.join(root, 'src/prototypes/home/.page-prds.json'), { default: 'src/prototypes/home/form.md' });
    await execGit(['add', '.'], root);
    await execGit(['commit', '-m', 'add previous prototypes'], root);
    const initial = (await execGit(['rev-parse', 'HEAD'], root)).stdout;
    const releaseDir = path.join(getProjectExportsDir(root), 'prd-git');
    const lapsedRelease = path.join(releaseDir, 'home-copy2/git.json');
    const ledger = (prototypeId: string) => ({
      schemaVersion: 1, prototypeId, baseline: {}, lastPublishedCommitHash: initial,
      releases: [{ id: 'old-release', commitHash: initial }],
    });
    writeJson(path.join(releaseDir, 'home/git.json'), ledger('home'));
    writeJson(lapsedRelease, ledger('home-copy2'));
    vi.stubEnv('AXHUB_MAKE_PRD_GIT', '1');
    const server = await startTestServer(root);
    try {
      await registerProject(server.origin, root, path.basename(root));
      const url = (pathname: string) => scopeProjectApiUrl(root, server.origin + pathname);
      const erased = await fetch(url('/api/delete'), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: 'src/prototypes/home-copy' }),
      });
      expect(erased.status).toBe(200);
      await execGit(['add', '-u'], root);
      await execGit(['commit', '-m', 'remove previous copy'], root);

      fs.writeFileSync(sourceDoc, table(...fieldRows(10)));
      const response = await fetch(url('/api/prototypes/home/duplicate'), { method: 'POST' });
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ id: 'home-copy3' });
      const copyReleaseDir = path.join(releaseDir, 'home-copy3');
      expect(fs.existsSync(copyReleaseDir)).toBe(false);
      const release = (action: string, id: string) => url(PRD_GIT_API + '?' + new URLSearchParams({
        action, path: 'prototypes/' + id,
      }));
      expect(await (await fetch(release('history', 'home-copy3'))).json()).toMatchObject({ releases: [] });
      expect(await (await fetch(release('history', 'home'))).json()).toMatchObject({ releases: ledger('home').releases });
      expect(JSON.parse(fs.readFileSync(lapsedRelease, 'utf8'))).toEqual(ledger('home-copy2'));
      expect((await execGit(['log', '--format=%H', '--', 'src/prototypes/home-copy3'], root)).stdout).toBe('');

      fs.writeFileSync(sourceDoc, table(...fieldRows(20)));
      const targetDir = path.join(root, 'src/prototypes/home-copy3');
      fs.writeFileSync(path.join(targetDir, 'index.tsx'), 'export default function Home() { return "Edited copy"; }');
      const client = releaseClient(root, server.origin, 'home-copy3');
      for (const count of [12, 13, 14]) {
        fs.writeFileSync(path.join(targetDir, 'form.md'), table(...fieldRows(count)));
        await execGit(['add', '--', 'src/prototypes/home-copy3'], root);
        await execGit(['commit', '-m', `save copy with ${count} fields`], root);
        if (count < 14) expect((await client.direct()).releases).toEqual([]);
      }
      const oldSnapshot = path.join(copyReleaseDir, 'initial-v1.snapshot');
      fs.writeFileSync(oldSnapshot, 'old snapshot that can no longer be decoded');
      const draft = await client.prepare();
      expect(draft).toMatchObject({ first: true, initialBaseline: 'empty', releases: [],
        prototypeChanges: [{ pageId: 'default', kind: 'add' }] });
      expect(draft.comparisonCommitHash).toBeUndefined();
      expect(draft.prompt).toContain('差异比较基线：空状态');
      const { releases } = await client.publish(draft);
      expect(releases).toHaveLength(1);
      expect(addedFieldNames(releases[0])).toEqual(fieldRows(14).map((row) => row.split('|')[1].trim()));
      expect(fs.readFileSync(oldSnapshot, 'utf8')).toBe('old snapshot that can no longer be decoded');
    } finally {
      await server.close();
    }
  }, 60_000);

  it('keeps stable table rows on insert and compares unique field keys', () => {
    const page = (content: string) => ({ form: { path: 'form.md', content } });
    const original = page(table('| X | Required |', '| Y | Optional |'));
    const inserted = page(table('| A | New |', '| X | Required |', '| Y | Optional |'));
    expect(diffPrdSnapshots(original, inserted)).toMatchObject([{ kind: 'add', after: { cells: ['A', 'New'] } }]);
    expect(diffPrdSnapshots(inserted, original)).toMatchObject([{ kind: 'remove', location: '页面 PRD' }]);
    expect(diffPrdSnapshots(original, page(table('| X | Optional |', '| Y | Optional |'))))
      .toMatchObject([{ kind: 'modify', before: { cells: ['X', 'Required'] }, after: { cells: ['X', 'Optional'] } }]);
    expect(diffPrdSnapshots(page('# Guide\n\n- Parent\n  - Kept\n'), page('# Guide\n\n- Parent\n  - New\n  - Kept\n')))
      .toMatchObject([{ kind: 'add', after: { text: 'New' } }]);
  });

  it('recognizes whole-table insertion and ordered list renumbering', () => {
    const page = (content: string) => ({ form: { path: 'form.md', content } });
    const old = table('| X | Required |');
    const inserted = table('| B | New |') + '\n' + old.split('\n\n')[1];
    expect(diffPrdSnapshots(page(old), page(inserted))).toMatchObject([
      { kind: 'add', location: '表单字段 / 表头 1' },
      { kind: 'add', location: '表单字段 / 表格 1 / 表格行 1', after: { cells: ['B', 'New'] } },
    ]);
    expect(diffPrdSnapshots(page('1. A\n2. B'), page('3. A\n4. B'))).toMatchObject([
      { kind: 'modify', location: '有序列表起始编号 1', before: { text: '1.' }, after: { text: '3.' } },
    ]);
    expect(diffPrdSnapshots(page('| 值 | 字段 |\n| --- | --- |\n| 1 | A |'), page('| 值 | 字段 |\n| --- | --- |\n| 2 | A |')))
      .toMatchObject([{ kind: 'modify', before: { cells: ['1', 'A'] }, after: { cells: ['2', 'A'] } }]);
  });

  it('publishes an independent baseline, added and removed rows, and downloads the real ZIP', async () => {
    const root = createTempRoot('axhub-prd-git-');
    writeProjectMetadata(root, {
      resources: { prototypes: [{ id: 'home', name: 'home', title: 'Home', clientUrl: 'http://localhost:3000/home', filePath: 'src/prototypes/home/index.tsx' }] },
      resourceWriteTargets: { prototypes: { type: 'project-relative-path', path: 'src/prototypes' } },
    });
    fs.writeFileSync(path.join(root, '.gitignore'), '.axhub/make/\n.prd-git/\n');
    fs.writeFileSync(path.join(root, '.gitattributes'), '* text eol=lf\n');
    await initGitRepo(root);
    const prototype = path.join(root, 'src/prototypes/home');
    const entry = path.join(prototype, 'index.tsx');
    const doc = path.join(prototype, 'form.md');
    const manifest = path.join(getProjectExportsDir(root), 'prd-git/home/git.json');
    const legacyManifest = path.join(prototype, '.prd-git/home/git.json');
    const free = path.join(prototype, 'free.md');
    const directory = path.join(prototype, 'annotation-source.json');
    const original = table('| X | Required |');
    const withA = table('| A | Added |', '| X | Required |');
    const pageTitle = '审批流管理';
    const routeSource = (title: string, secondId: string) => 'const defineHashPageRoute = (pages) => pages; defineHashPageRoute('
      + JSON.stringify([{ id: 'form', title }, { id: secondId, title: secondId === 'settings' ? '设置' : '记录' }]) + ');';
    const home = (title: string, label: string, secondId = 'settings') => "/** @name 测试原型 */\nimport { shared } from '../../common/releaseShared';\n"
      + "import { routeLabel } from '../../common/useHashPage';\n"
      + routeSource(title, secondId) + ' export default function Home() { return ' + JSON.stringify(label) + ' + shared + routeLabel; }';
    const sharedPath = path.join(root, 'src/common/releaseShared.ts');
    const sharedRouter = path.join(root, 'src/common/useHashPage.ts');
    const committedRouter = "export const routeLabel = 'committed-router-label';";
    const dirtyRouter = "export const routeLabel = 'dirty-router-label';";
    const externalDoc = path.join(root, 'src/common/release-notes.md');
    fs.mkdirSync(path.dirname(sharedPath), { recursive: true });
    const committedShared = "export const shared = 'committed-shared-label';";
    const dirtyShared = "export const shared = 'dirty-shared-label';";
    fs.writeFileSync(sharedPath, committedShared);
    fs.writeFileSync(sharedRouter, committedRouter);
    fs.writeFileSync(externalDoc, '# 外部需求\n');
    writeJson(path.join(prototype, '.page-prds.json'), { form: 'src/prototypes/home/form.md', settings: 'src/common/release-notes.md' });
    writeJson(path.join(prototype, '.prd-git/copied/git.json'), { prototypeId: 'copied', private: 'copied data' });
    fs.writeFileSync(entry, home(pageTitle, 'Home'));
    fs.writeFileSync(doc, original);

    fs.writeFileSync(free, table('| Free | Original |'));
    const writeDirectory = (markdownPath: string) => writeJson(directory, {
      documents: { nodes: [{ id: 'free-doc', type: 'markdown', title: '自由需求', markdownPath }] },
    });
    writeDirectory('free.md');
    await execGit(['add', 'src'], root);
    await execGit(['commit', '-m', 'add home prototype'], root);
    const initialCommit = (await execGit(['rev-parse', 'HEAD'], root)).stdout.trim();
    const save = async (message: string) => {
      const result = await fetch(scopeProjectApiUrl(root, server.origin + '/api/git/workspace/commit'), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message, path: 'prototypes/home' }),
      });
      const resultBody = await result.text();
      expect(result.status, resultBody).toBe(200);
      return (await execGit(['rev-parse', 'HEAD'], root)).stdout.trim();
    };

    const server = await startTestServer(root);
    try {
      await registerProject(server.origin, root, path.basename(root));
      const makeUrl = (action: string, id = '', includeSource = true) => scopeProjectApiUrl(root,
        server.origin + PRD_GIT_API + '?' + new URLSearchParams({ action, path: 'prototypes/home', id, includeSource: includeSource ? '1' : '0' }));
      const prepare = async (includeSource = true): Promise<PrdGitDraft> => {
        const response = await fetch(makeUrl('prepare', '', includeSource), { method: 'POST' });
        const data = await response.json();
        expect(response.status, JSON.stringify(data)).toBe(200);
        return data;
      };
      const publish = (draft: PrdGitDraft, summary: string, includeSource = true, recordId = agentRecord(draft).release.id) =>
        fetch(makeUrl('publish', draft.id, includeSource), {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: draft.id, summary, recordId }),
        });
      const expectPublish = async (draft: PrdGitDraft, summary: string, includeSource = true, record = agentRecord(draft)) => {
        writeJson(draft.recordPath!, record);
        const response = await publish(draft, summary, includeSource);
        const data = await response.json();
        expect(response.status, JSON.stringify(data)).toBe(200);
        expect(data.id).toBe(draft.id);
        return data;
      };
      const readLedger = (): PrdGitLedger => JSON.parse(fs.readFileSync(manifest, 'utf8'));
      const download = async (id: string, includeSource = true) => {
        const response = await fetch(makeUrl('download', id, includeSource));
        expect(response.status).toBe(200);
        return unzipSync(new Uint8Array(await response.arrayBuffer()));
      };

      vi.stubEnv('AXHUB_MAKE_PRD_GIT', '');
      expect(await (await fetch(makeUrl('availability'))).json()).toEqual({ enabled: false });
      expect((await fetch(makeUrl('history'))).status).toBe(404);
      const normal = await fetch(scopeProjectApiUrl(root, server.origin + '/api/export-html?path=prototypes/home&includeSource=1'));
      expect(normal.status, normal.ok ? '' : await normal.text()).toBe(200);
      expect(Object.keys(unzipSync(new Uint8Array(await normal.arrayBuffer()))).some((file) => file.includes('.prd-git'))).toBe(false);
      const axureUrl = scopeProjectApiUrl(root, server.origin + '/api/axure-export-code?path=prototypes/home');
      const ordinaryAxure = await fetch(axureUrl);
      expect(ordinaryAxure.status).toBe(200);
      await ordinaryAxure.text();
      vi.stubEnv('AXHUB_MAKE_PRD_GIT', '1');

      expect((await fetch(scopeProjectApiUrl(root, server.origin + '/api/export-html?path=prototypes/home'))).status).toBe(409);
      const later = path.join(root, 'unrelated.txt');
      fs.writeFileSync(later, 'untracked outside the prototype');
      fs.writeFileSync(sharedRouter, dirtyRouter);
      fs.writeFileSync(sharedPath, dirtyShared);
      const directUrl = (action: string, id = '', includeSource = true) => makeUrl(action, id, includeSource) + '&mode=direct';
      const prepareDirect = async (includeSource = true): Promise<PrdGitDraft> => {
        const response = await fetch(directUrl('prepare', '', includeSource), { method: 'POST' });
        expect(response.status).toBe(200);
        return response.json();
      };
      const publishDirect = (draft: PrdGitDraft, includeSource = true) => fetch(directUrl('publish', draft.id, includeSource), {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: draft.id }),
      });
      const empty = await prepareDirect();
      expect(empty.releases).toEqual([]);
      const emptyResult = await publishDirect(empty);
      expect(emptyResult.status).toBe(200);
      const emptyZip = await download((await emptyResult.json()).id);
      expect(strFromU8(emptyZip['changes.md'])).toContain(empty.commitHash);
      expect(strFromU8(emptyZip['index.js'])).toContain('committed-router-label');
      expect(strFromU8(emptyZip['index.js'])).not.toContain('dirty-router-label');
      expect(strFromU8(emptyZip['index.js'])).toContain('committed-shared-label');
      expect(strFromU8(emptyZip['index.js'])).not.toContain('dirty-shared-label');
      expect(fs.readFileSync(sharedPath, 'utf8')).toBe(dirtyShared);
      fs.writeFileSync(sharedPath, committedShared);
      expect(fs.readFileSync(sharedRouter, 'utf8')).toBe(dirtyRouter);
      expect(fs.existsSync(path.join(path.dirname(manifest), 'drafts'))).toBe(false);
      expect(readLedger()).toMatchObject({ lastPublishedCommitHash: initialCommit, releases: [] });
      const firstDraft = await prepare();
      expect(firstDraft).toMatchObject({ first: true, initialBaseline: 'empty', changes: expect.arrayContaining([
        expect.objectContaining({ pageId: 'form', kind: 'add' }),
        expect.objectContaining({ pageId: 'document:free-doc', kind: 'add' }),
      ]) });
      expect(firstDraft.comparisonCommitHash).toBeUndefined();
      await execGit(['add', 'unrelated.txt'], root);
      const pendingFile = path.join(prototype, 'pending.md');
      fs.writeFileSync(pendingFile, 'untracked inside the prototype');
      const dirty = await fetch(makeUrl('prepare'), { method: 'POST' });
      expect(dirty.status).toBe(409);
      expect(await dirty.json()).toMatchObject({ error: expect.stringContaining('当前原型有未提交的变更') });
      await execGit(['add', '--', 'src/prototypes/home/pending.md'], root);
      expect((await fetch(makeUrl('prepare'), { method: 'POST' })).status).toBe(409);
      await execGit(['reset', 'HEAD', '--', 'src/prototypes/home/pending.md', 'unrelated.txt'], root);
      fs.unlinkSync(pendingFile);
      fs.writeFileSync(doc, withA);
      expect((await fetch(makeUrl('prepare'), { method: 'POST' })).status).toBe(409);
      fs.writeFileSync(doc, original);
      const legacyRelease = { id: 'legacy', previousId: null, first: true, publishedAt: '2025-01-01T00:00:00Z',
        summary: '旧发布', descriptions: {}, changes: [] };
      const legacyBaseline = {
        form: { path: 'src/prototypes/home/form.md', content: table('| X | Required |', '| Old legacy field | Previous |') },
        settings: { path: 'src/common/release-notes.md', content: '# 外部需求\n' },
        'document:free-doc': { path: 'src/prototypes/home/free.md', content: table('| Free | Original |') },
      };
      // Simulate an existing project that has only the old, non-Git ledger.
      fs.unlinkSync(manifest);
      writeJson(legacyManifest, { schemaVersion: 1, prototypeId: 'home', baseline: legacyBaseline, releases: [legacyRelease] });
      const first = await prepare();
      expect(first).toMatchObject({ first: false, needsSummary: true, changes: [{ pageId: 'form', kind: 'remove' }], prototypeChanges: [] });
      expect(first.releases).toEqual([legacyRelease]);
      const history = await (await fetch(makeUrl('history'))).json();
      expect(history.currentPrds.form).toEqual({ path: 'src/prototypes/home/form.md', missing: false });
      expect(first.currentPrds).toEqual(history.currentPrds);
      expect(first.prompt).toContain(first.commitHash);
      expect(first.prompt).toContain('JSON 的 summary 是完整发布摘要');
      expect(first.prompt).toContain('另写一句更短的摘要');
      expect(first.prompt).toContain('JSON 的 summary 保存到正式记录字段 historySummary');
      expect(first.prompt).toContain('该短摘要保存到正式记录字段 summary');
      expect(first.prompt).toContain('摘要较长时分成清楚的段落，内容较短时不要为了分段而凑段');
      expect(first.prompt).toContain(`记录文件 ID：${agentRecord(first).release.id}\n简短摘要：另写一句更短的摘要，供发布历史概览使用。`);
      expect(fs.existsSync(manifest)).toBe(false);
      const firstSummary = first.recordPath!;
      const missingRecord = await publish(first, '无磁盘记录');
      expect(missingRecord.status).toBe(400);
      expect(await missingRecord.json()).toMatchObject({ error: expect.stringContaining('未找到发布记录文件') });
      const corrupt = agentRecord(first);
      corrupt.details.pages.push({ pageId: 'unknown' });
      writeJson(firstSummary, corrupt);
      expect(await (await fetch(makeUrl('refresh', first.id))).json()).toHaveProperty('agentError');
      expect((await publish(first, '明细不匹配')).status).toBe(400);
      writeJson(firstSummary, agentRecord(first, ' \n '));
      const emptyDraft = await (await fetch(makeUrl('refresh', first.id))).json();
      expect(emptyDraft.agentError).toContain('无效');
      expect(emptyDraft).not.toHaveProperty('recordId');
      fs.writeFileSync(firstSummary, '\uFEFF' + JSON.stringify(agentRecord(first)));
      const agent = await (await fetch(makeUrl('refresh', first.id))).json();
      expect(agent.recordId).toBe(agentRecord(first).release.id);
      expect(agent).not.toHaveProperty('historySummary');
      const wrongId = await publish(first, '填写 ID 错误', true, 'wrong');
      expect(wrongId.status).toBe(400);
      expect(await wrongId.json()).toMatchObject({ error: expect.stringContaining('发布记录 ID 与本次发布不匹配') });

      fs.writeFileSync(entry, 'export default function (');
      expect((await publish(first, '未提交')).status).toBe(409);
      await save('broken build');
      expect((await publish(first, '提交已变化')).status).toBe(409);
      const broken = await prepare();
      writeJson(broken.recordPath!, agentRecord(broken));
      expect((await publish(broken, '构建失败')).status).toBe(500);
      expect((await publish(broken, '允许重试')).status).toBe(500);
      expect(fs.existsSync(manifest)).toBe(false);
      fs.writeFileSync(entry, home(pageTitle, 'Home repaired'));
      const initialPrdChange = table('| X | Revised before first release |');
      fs.writeFileSync(doc, initialPrdChange);
      await save('repair build');
      const validFirst = await prepare();
      expect(validFirst.changes).toMatchObject([
        { pageId: 'form', kind: 'modify', before: { cells: ['X', 'Required'] }, after: { cells: ['X', 'Revised before first release'] } },
        { pageId: 'form', kind: 'remove' },
      ]);
      expect(validFirst.prototypeChanges?.map(({ kind }) => kind)).toEqual(['edit', 'edit']);
      expect(validFirst.prompt).toContain('差异比较基线：旧版正式记录的 PRD 快照，原型源码以首次入库 Git 提交 ' + initialCommit);
      expect(validFirst.prompt).toContain('previousDocuments');
      const direct = await prepareDirect();
      expect(direct.recordPath).toBeUndefined();
      expect((await prepare()).id).not.toBe(validFirst.id);
      const firstRecord = agentRecord(validFirst);
      writeJson(validFirst.recordPath!, firstRecord);
      const refreshed = await (await fetch(makeUrl('refresh', validFirst.id))).json() as PrdGitDraft;
      expect(refreshed.recordId).toBe(firstRecord.release.id);
      await execGit(['add', 'unrelated.txt'], root);
      await expectPublish(validFirst, '首发摘要');
      const firstZip = await download(validFirst.id);
      expect(strFromU8(firstZip['changes.html'])).toContain('current-prd-2-form');
      expect(strFromU8(firstZip['changes.html'])).toContain('Revised before first release');
      expect((await execGit(['diff', '--cached', '--name-only'], root)).stdout.trim()).toBe('unrelated.txt');
      await execGit(['reset', 'HEAD', '--', 'unrelated.txt'], root);
      expect((await publish(validFirst, '重复提交')).status).toBe(409);
      expect(readLedger().releases).toMatchObject([legacyRelease, {
        first: false, historySummary: 'Agent 发布摘要', summary: '首发摘要', commitHash: validFirst.commitHash,
      }]);
      const firstExportedLedger = JSON.parse(strFromU8(firstZip['source/.prd-git/home/git.json'])) as PrdGitLedger;
      expect(firstExportedLedger.releases.at(-1)).toMatchObject({ historySummary: 'Agent 发布摘要', summary: '首发摘要' });
      const firstLedger = readLedger();
      const reexport = await publishDirect(await prepareDirect(false), false);
      expect(reexport.status).toBe(200);
      const reexportZip = await download((await reexport.json()).id, false);
      expect(JSON.parse(strFromU8(reexportZip['prd-git.json']))).toEqual(firstLedger.releases);
      expect(readLedger()).toEqual(firstLedger);
      writeJson(manifest, { ...firstLedger, lastPublishedCommitHash: undefined });
      fs.writeFileSync(sharedRouter, committedRouter);

      const otherFile = path.join(root, 'src/prototypes/other/index.tsx');
      fs.mkdirSync(path.dirname(otherFile), { recursive: true });
      fs.writeFileSync(otherFile, 'export default function Other() { return "Other"; }');
      fs.writeFileSync(entry, home(pageTitle, 'Home repaired').replace('{ return', '{\n // formatting test\n return'));
      fs.writeFileSync(doc, initialPrdChange + '\n');
      await execGit(['add', 'src'], root);
      await execGit(['commit', '-m', 'formatting and unrelated prototype'], root);
      expect(await prepare()).toMatchObject({ noChanges: true, needsSummary: false, changes: [], files: [] });
      fs.writeFileSync(externalDoc, '# 未保存的外部需求\n');
      expect((await fetch(makeUrl('prepare'), { method: 'POST' })).status).toBe(409);
      expect((await fetch(directUrl('prepare'), { method: 'POST' })).status).toBe(409);
      fs.writeFileSync(externalDoc, '# 外部需求\n');

      fs.writeFileSync(sharedPath, "export const shared = 'changed';");
      expect(await prepare()).toMatchObject({ noChanges: true, files: [] });
      await execGit(['add', 'src/common/releaseShared.ts'], root);
      expect(await prepare()).toMatchObject({ noChanges: true, files: [] });
      await execGit(['commit', '-m', 'shared code only'], root);
      const code = await prepare(false);
      expect(code).toMatchObject({ needsSummary: true, changes: [], files: ['src/common/releaseShared.ts'],
        previousCommitHash: validFirst.commitHash, prototypeChanges: [
          { pageId: 'form', title: pageTitle, kind: 'edit' }, { pageId: 'settings', title: '设置', kind: 'edit' },
        ] });
      await expectPublish(code, '仅代码', false);
      const portable = await download(code.id, false);
      expect(JSON.parse(strFromU8(portable['prd-git.json']))).toHaveLength(3);
      expect(Object.keys(portable).some((file) => file.startsWith('source/'))).toBe(false);
      expect(strFromU8(portable['changes.md'])).toContain('正式版本');

      fs.writeFileSync(free, table('| Free | Changed |', '| Free details | Added |'));
      await save('free PRD only');
      const freeDraft = await prepare();
      expect(freeDraft.previousCommitHash).toBe(code.commitHash);
      expect(freeDraft.changes).toHaveLength(2);
      expect(freeDraft.changes).toEqual(expect.arrayContaining([
        expect.objectContaining({ pageId: 'document:free-doc', kind: 'modify', after: expect.objectContaining({ cells: ['Free', 'Changed'] }) }),
        expect.objectContaining({ pageId: 'document:free-doc', kind: 'add', after: expect.objectContaining({ cells: ['Free details', 'Added'] }) }),
      ]));
      expect(freeDraft.prompt).toContain('属于同一业务事项的差异合并为一条');
      expect(freeDraft.prompt).toContain('每个 ID 必须在所属页面或文档内恰好使用一次');
      const changeIds = freeDraft.changes.map(({ id }) => id);
      const topic = { changeIds, description: '补充自由需求字段及配套说明。' };
      const freeRecord = agentRecord(freeDraft);
      const freeDocument = freeRecord.details.freeDocuments[0];
      for (const invalidIds of [[], [changeIds[0]], [changeIds[0], changeIds[0]], [...changeIds, 'unknown']]) {
        freeDocument.prd = [{ ...topic, changeIds: invalidIds }];
        writeJson(freeDraft.recordPath!, freeRecord);
        expect(await (await fetch(makeUrl('refresh', freeDraft.id))).json()).toHaveProperty('agentError');
      }
      freeDocument.prd = [topic];
      await expectPublish(freeDraft, '仅自由需求', true, freeRecord);
      expect(readLedger().releases.at(-1)).toMatchObject({ prdTopics: [topic] });
      const freeZip = await download(freeDraft.id);
      expect(strFromU8(freeZip['changes.md'])).toContain('###### 自由需求 PRD\n\n- ' + topic.description);

      fs.writeFileSync(doc, table('| A | Added |', '| X | Revised before first release |'));
      fs.writeFileSync(entry, home('发文审批', 'Home repaired', 'records'));
      fs.renameSync(free, path.join(prototype, 'renamed.md'));
      writeDirectory('renamed.md');
      await save('page PRD and document rename');
      const added = await prepare();
      expect(added.changes).toMatchObject([{ pageId: 'form', kind: 'add', after: { cells: ['A', 'Added'] } }]);
      expect(added.changes).toHaveLength(1);
      expect(added.prototypeChanges).toMatchObject([
        { pageId: 'form', title: '发文审批', kind: 'rename' },
        { pageId: 'settings', title: '设置', kind: 'remove' },
        { pageId: 'records', title: '记录', kind: 'add' },
      ]);
      expect(added.currentPrds?.['document:free-doc']?.path).toBe('src/prototypes/home/renamed.md');
      await expectPublish(added, '新增 A');
      const addedZip = await download(added.id);
      const addedHtml = strFromU8(addedZip['changes.html']);
      expect(addedHtml).toContain('href="./index.html#page=form"');
      expect(addedHtml).toContain('current-prd-5-form');
      expect(addedHtml).toContain('data-prd-git-row="add"');
      expect(addedHtml).toContain('current-prd-4-document:free-doc');
      expect(addedHtml).toContain('data-prd-git-row="modify"');
      expect(strFromU8(addedZip['index.html'])).toContain('window.__AXHUB_PRD_GIT__');

      const yRow = '| Y | Direct-only field |';
      const withY = initialPrdChange + yRow + '\n';
      fs.writeFileSync(doc, fs.readFileSync(doc, 'utf8') + yRow + '\n');
      await save('add Y for direct export');
      const skipped = await prepare();
      writeJson(skipped.recordPath!, agentRecord(skipped));
      const packed = await publishDirect(await prepareDirect(false), false);
      expect(packed.status).toBe(200);
      const directZip = await download((await packed.json()).id, false);
      expect(JSON.parse(strFromU8(directZip['prd-git.json']))).toEqual(readLedger().releases);
      expect(readLedger()).toMatchObject({ lastPublishedCommitHash: skipped.commitHash, releases: expect.arrayContaining([
        expect.objectContaining({ commitHash: added.commitHash }),
      ]) });
      expect(readLedger().releases.at(-1)?.commitHash).toBe(added.commitHash);
      const refreshedAfterDirect = await fetch(makeUrl('refresh', skipped.id));
      expect(refreshedAfterDirect.status).toBe(200);
      expect(await refreshedAfterDirect.json()).toMatchObject({ previousCommitHash: added.commitHash, recordId: agentRecord(skipped).release.id });
      expect(await prepare()).toMatchObject({ needsSummary: true, previousCommitHash: added.commitHash, commitHash: skipped.commitHash });

      fs.unlinkSync(path.join(prototype, 'renamed.md'));
      writeJson(directory, { documents: { nodes: [] } });
      const latestDirectCommit = await save('remove free PRD for second direct export');
      expect((await publishDirect(await prepareDirect())).status).toBe(200);
      expect(readLedger().lastPublishedCommitHash).toBe(latestDirectCommit);
      expect(readLedger().releases.at(-1)?.commitHash).toBe(added.commitHash);

      const validEntry = fs.readFileSync(entry, 'utf8');
      fs.writeFileSync(entry, validEntry + '\nexport const broken = ;');
      await save('broken direct export');
      const ledgerBeforeFailure = readLedger();
      expect((await publishDirect(await prepareDirect())).status).toBe(500);
      expect(readLedger()).toEqual(ledgerBeforeFailure);
      fs.writeFileSync(entry, validEntry);
      fs.writeFileSync(doc, withY);
      await save('remove A while retaining Y');
      const removed = await prepare();
      expect(removed.previousCommitHash).toBe(added.commitHash);
      expect(removed.prompt).toContain('差异比较基线：上次正式发布的 Git 提交 ' + added.commitHash);
      expect(removed.changes.filter(({ kind }) => kind === 'add')).toMatchObject([
        { pageId: 'form', after: { cells: ['Y', 'Direct-only field'] } },
      ]);
      expect(removed.changes.filter(({ kind }) => kind === 'remove')).toEqual(expect.arrayContaining([
        expect.objectContaining({ pageId: 'form', location: '页面 PRD', anchor: expect.any(Object) }),
        expect.objectContaining({ pageId: 'document:free-doc' }),
      ]));
      expect(removed.prototypeChanges).toEqual([]);
      await expectPublish(removed, '移除 A');
      const ledger = readLedger();
      expect(ledger.releases.at(-1)?.comparisonCommitHash).toBe(added.commitHash);
      const zip = await download(removed.id);
      const exportedLedger = JSON.parse(strFromU8(zip['source/.prd-git/home/git.json'])) as PrdGitLedger;
      expect(exportedLedger).toEqual({ schemaVersion: 1, prototypeId: 'home', releases: ledger.releases, baseline: {
        form: { path: 'src/prototypes/home/form.md', content: withY, missing: false },
        settings: { path: 'src/common/release-notes.md', content: '# 外部需求\n', missing: false },
      } });
      expect(JSON.parse(fs.readFileSync(legacyManifest, 'utf8')).baseline).toEqual(legacyBaseline);
      expect(strFromU8(zip['source/form.md'])).toBe(withY);
      expect(strFromU8(zip['changes.html'])).toContain('移除 A');
      expect(strFromU8(zip['changes.html'])).toContain('差异比较起点：' + added.commitHash);
      expect(ledger.releases.at(-1)?.changes.find((change) => change.pageId === 'form' && change.kind === 'remove')).not.toHaveProperty('before');
      expect(strFromU8(zip['changes.md'])).toContain(removed.commitHash);
      expect(strFromU8(zip['changes.md'])).toContain('移除 A');
      expect(strFromU8(zip['changes.md'])).not.toContain('Direct-only field');
      expect(strFromU8(zip['changes.md'])).toContain('旧版，未绑定 Git 提交');
      expect((await (await fetch(axureUrl)).text())).toContain('Home repaired');

      const unchanged = await prepare(false);
      expect(unchanged).toMatchObject({ needsSummary: false, changes: [], commitHash: removed.commitHash });
      expect((await publish(unchanged, '', false, 'duplicate')).status).toBe(409);
      expect(readLedger()).toEqual(ledger);
      await execGit(['checkout', '--detach', validFirst.commitHash], root);
      const olderRelease = await prepare();
      expect(olderRelease).toMatchObject({ needsSummary: true, commitHash: validFirst.commitHash, previousCommitHash: removed.commitHash });
      expect((await fs.promises.readFile(legacyManifest, 'utf8'))).toContain('旧发布');
      expect((await execGit(['worktree', 'list', '--porcelain'], root)).stdout.match(/^worktree /gm)).toHaveLength(1);
    } finally {
      await server.close();
    }
  }, 150000);
});

const sampleRepo = process.env.AXHUB_TEST_DCOP;
it.each(sampleRepo ? ['synthetic', 'maoming'] : ['synthetic'])('filters interleaved commits, freezes the scope and advances without publishing (%s)', async (fixture) => {
  const root = createTempRoot('axhub-scope-');
  const real = fixture === 'maoming';
  const id = real ? 'maoming-document-flow' : 'sample';
  const dir = 'src/prototypes/' + id;
  if (real) {
    await execGit(['clone', '--no-hardlinks', '--no-checkout', sampleRepo!, '.'], root);
    await execGit(['checkout', '--detach', 'eeefa8c260084274547c71e9c5be1768735dd0ee'], root);
    fs.symlinkSync(path.join(sampleRepo!, 'node_modules'), path.join(root, 'node_modules'), 'junction');
    await execGit(['config', 'user.name', 'Test'], root);
    await execGit(['config', 'user.email', 'test@example.com'], root);
  } else {
    fs.writeFileSync(path.join(root, '.gitignore'), '.axhub/make/\n');
    writeJson(path.join(root, dir, '.page-prds.json'), { default: dir + '/form.md' });
    fs.writeFileSync(path.join(root, dir, 'index.tsx'), 'export default function Form() { return "Form"; }');
    fs.writeFileSync(path.join(root, dir, 'form.md'), '# Original\n');
    await initGitRepo(root);
  }
  writeProjectMetadata(root, {
    resources: { prototypes: [{ id, name: id, title: id, clientUrl: '/prototypes/' + id, filePath: dir + '/index.tsx' }] },
    resourceWriteTargets: { prototypes: { type: 'project-relative-path', path: 'src/prototypes' } },
  });
  const file = dir + (real ? '/docs/page-prd/address-book.md' : '/form.md');
  const head = async () => (await execGit(['rev-parse', 'HEAD'], root)).stdout.trim();
  const add = async (tag: string) => {
    fs.appendFileSync(path.join(root, file), '\n\n' + tag + '\n');
    await execGit(['add', file], root);
    await execGit(['commit', '-m', 'internal-' + tag], root);
    return head();
  };
  const base = await head();
  if (real) {
    // The original fixture imported this helper before it was tracked in Git.
    const helper = 'src/common/selectRow.ts';
    fs.copyFileSync(path.join(sampleRepo!, helper), path.join(root, helper));
    await execGit(['add', helper], root);
  }
  await add('FeatureOne');
  const ignore = await add('MetadataOnly');
  await add('FeatureTwo');
  vi.stubEnv('AXHUB_MAKE_PRD_GIT', '1');
  const server = await startTestServer(root);
  try {
    await registerProject(server.origin, root, path.basename(root));
    const client = releaseClient(root, server.origin, id);
    const prepare = async () => {
      const response = await fetch(client.url('prepare', { base }), { method: 'POST' });
      const data = await response.json();
      expect(response.status, JSON.stringify(data).slice(0, 500)).toBe(200);
      return data as PrdGitDraft;
    };
    const initial = await prepare();
    expect(initial.changes).toHaveLength(3);
    writeRecording(root, ignore, false);
    const stale = await fetch(client.url('refresh', { id: initial.id, base }));
    expect(stale.status).toBe(409);
    const draft = await prepare();
    expect(draft.commits?.map(row => row.record)).toEqual([true, false, true]);
    expect(draft.changes.map(item => item.after?.text)).toEqual(['FeatureOne', 'FeatureTwo']);
    const record = agentRecord(draft);
    writeJson(draft.recordPath!, record);
    const result = await fetch(client.url('publish', { id: draft.id, base }), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: draft.id, summary: 'Release', recordId: record.release.id }),
    });
    const data = await result.json();
    expect(result.status, JSON.stringify(data).slice(0, 500)).toBe(200);
    const zip = await fetch(client.url('download', { id: data.id }));
    const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    const html = strFromU8(files['changes.html']);
    expect(html).toContain('MetadataOnly');
    expect(html).not.toContain('internal-MetadataOnly');
    expect(html).toContain('<pre>MetadataOnly</pre>');
    expect(html).toMatch(/<pre data-prd-git-row="add"[^>]*>FeatureOne<\/pre>/u);
    const [released] = JSON.parse(strFromU8(files['prd-git.json']));
    expect(released.commits).toBeUndefined();
    expect(released.changes.map((item: { after: { text: string } }) => item.after.text)).toEqual(['FeatureOne', 'FeatureTwo']);
    expect(strFromU8(files['changes.md'])).toEqual(strFromU8(files['CHANGELOG.md']));
    expect(strFromU8(files['CHANGELOG.md'])).not.toContain('MetadataOnly');
    expect(strFromU8(files['prd-git.json'])).toContain('FeatureTwo');
    const history = await (await fetch(client.url('history'))).json();
    expect(history.releases[0].commits[1]).toMatchObject({ hash: ignore, record: false });
    const silent = await add('AnotherInternalEdit');
    writeRecording(root, silent, false);
    const next = await client.prepare();
    expect(next).toMatchObject({ canAdvance: true, needsSummary: false, changes: [] });
    const advance = await fetch(client.url('advance', { id: next.id }), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: next.id, confirm: true }),
    });
    expect(advance.status).toBe(200);
    await add('NextFeature');
    const final = await client.prepare();
    expect(final.releases).toHaveLength(1);
    expect(final.comparisonCommitHash).toBe(silent);
    expect(final.changes.map(row => row.after?.text)).toEqual(['NextFeature']);
  } finally {
    await server.close();
  }
}, 180000);
